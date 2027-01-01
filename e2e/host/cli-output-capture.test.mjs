import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { writeFakeCli } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

const pad = "a".repeat(60);
const modelCount = 4000;
const temporaryDirectory = (dataRoot) => join(dataRoot, "tmp");
const prepareEnvironment = async (dataRoot) => {
  const directory = temporaryDirectory(dataRoot);
  await mkdir(directory, { recursive: true });
  return { TMPDIR: directory };
};

test("大量出力の直後に終了するCLIのモデル一覧と定義スクリプトを末尾まで読む", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      await writeFakeCli(
        join(dataRoot, "bin"),
        "pi",
        `const pad = "a".repeat(60);
const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write("1.12.0\\n");
  process.exit(0);
}
if (args[0] === "--help") {
  process.stdout.write("--thinking off, minimal, low, medium, high, xhigh, max\\n");
  process.exit(0);
}
if (args[0] === "--list-models") {
  const rows = [];
  for (let i = 0; i < ${modelCount}; i++)
    rows.push("provider-" + i + " model-" + i + "-" + pad + " 128K 32K no");
  rows.push("vercel-ai-gateway last-model 128K 32K no");
  process.stdout.write(rows.join("\\n") + "\\n");
  process.exit(0);
}
process.exit(1);
`,
      );
      stage(
        "300KBを超えるモデル一覧を書いて即時終了しても末尾のモデルまで取得する",
      );
      const catalog = await client.request("cli.models", { cliId: "pi" });
      assert.equal(catalog.error, undefined);
      assert.equal(catalog.models.length, modelCount + 1);
      assert.equal(catalog.models[0].name, `provider-0/model-0-${pad}`);
      assert.equal(catalog.models.at(-1).name, "vercel-ai-gateway/last-model");

      const cliId = "large-usage";
      const folder = join(dataRoot, "iori-host", "cli-definitions", cliId);
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, "definition.json"),
        JSON.stringify({
          schema: 1,
          id: cliId,
          name: "Large usage",
          command: "node",
          usage: { script: "usage.mjs" },
        }),
      );
      await writeFile(
        join(folder, "usage.mjs"),
        `const padding = "x".repeat(320_000);
process.stdout.write(JSON.stringify({ windows: [{ remaining: 42, minutes: 300 }], padding }));
process.exit(0);
`,
      );
      stage(
        "300KBを超える定義スクリプトのJSONを書いて即時終了しても末尾まで読む",
      );
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      await client.request("cli.list", {});
      const usage = await events.waitFor(
        (event) =>
          event.type === "cli.usage" && event.cliId === cliId && event.usage,
      );
      assert.deepEqual(usage.usage.windows, [{ remaining: 42, minutes: 300 }]);
    },
    { prepareEnvironment },
  ));

async function processAlive(pid) {
  if (process.platform === "linux") {
    try {
      const stat = await readFile(`/proc/${pid}/stat`, "utf8");
      const state = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0];
      return !["Z", "X"].includes(state);
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

async function waitForProcessExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (await processAlive(pid)) {
    if (Date.now() >= deadline)
      assert.fail(`台本CLI ${pid} が終了しませんでした`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitForPid(path) {
  for (;;) {
    const text = await readFile(path, "utf8").catch((error) => {
      if (error.code === "ENOENT") return "";
      throw error;
    });
    if (text.trim()) {
      const pid = Number(text);
      assert.ok(Number.isInteger(pid) && pid > 0);
      return pid;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test(
  "上限を超える出力は拒否し、子孫CLIと一時ファイルを残さない",
  { skip: process.platform === "win32" },
  (t) =>
    runHostTest(
      t,
      async ({ client, dataRoot, stage }) => {
        const pidFile = join(dataRoot, "overflow-pid");
        await writeFakeCli(
          join(dataRoot, "bin"),
          "pi",
          `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write("1.12.0\\n");
  process.exit(0);
}
if (args[0] === "--help") {
  process.stdout.write("--thinking off, minimal, low, medium, high, xhigh, max\\n");
  process.exit(0);
}
if (args[0] === "--list-models") {
  writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
  process.stdout.on("error", () => {});
  const chunk = "x".repeat(32 * 1024) + "\\n";
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    process.stdout.write(chunk);
    Atomics.wait(wait, 0, 0, 2);
  }
}
process.exit(1);
`,
        );
        let childPid;
        t.after(() => {
          if (childPid) {
            try {
              process.kill(childPid, "SIGKILL");
            } catch {}
          }
        });
        stage("MAX_FRAME_BYTESを超える出力を上限超過として拒否する");
        const result = await client.request("cli.models", { cliId: "pi" });
        assert.equal(result.error, "command_failed");
        assert.deepEqual(result.models, []);
        childPid = Number(await readFile(pidFile, "utf8"));
        assert.ok(Number.isInteger(childPid) && childPid > 0);
        stage("子孫の台本CLIが短時間で終了し、捕捉用の一時ファイルを残さない");
        await waitForProcessExit(childPid, 2000);
        assert.deepEqual(
          (await readdir(temporaryDirectory(dataRoot))).filter((name) =>
            name.startsWith("iori-shell-output-"),
          ),
          [],
        );
      },
      { prepareEnvironment },
    ),
);

test(
  "モデル一覧取得中にHostを停止すると子孫CLIも短時間で終了する",
  { skip: process.platform === "win32" },
  (t) =>
    runHostTest(
      t,
      async ({ client, dataRoot, stage, stop }) => {
        const pidFile = join(dataRoot, "stop-pid");
        await writeFakeCli(
          join(dataRoot, "bin"),
          "pi",
          `import { writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write("1.12.0\\n");
  process.exit(0);
}
if (args[0] === "--help") {
  process.stdout.write("--thinking off, minimal, low, medium, high, xhigh, max\\n");
  process.exit(0);
}
if (args[0] === "--list-models") {
  writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (;;) Atomics.wait(wait, 0, 0, 1000);
}
process.exit(1);
`,
        );
        let childPid;
        t.after(() => {
          if (childPid) {
            try {
              process.kill(childPid, "SIGKILL");
            } catch {}
          }
        });
        stage("モデル一覧取得を開始し、子孫の台本CLIが起動するまで待つ");
        const request = client
          .request("cli.models", { cliId: "pi" })
          .catch(() => undefined);
        childPid = await waitForPid(pidFile);
        stage("実行中にHostを停止すると子孫の台本CLIが短時間で終了する");
        await stop();
        await waitForProcessExit(childPid, 2000);
        await request;
      },
      { prepareEnvironment },
    ),
);
