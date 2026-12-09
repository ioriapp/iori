import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import {
  writeFakeCli,
  quoteShellWord,
} from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import { stopTerminalDaemon } from "../../verification/terminal/daemon-process.mjs";

const version = "grok 2.0.15 (example, public 1.0.106) [unified]";
const legacyVersion = "2026.04.01";
const reset = "2026-12-31T00:00:00Z";
const home = (dataRoot) => join(dataRoot, "grok-home");
const hookFile = (dataRoot) => join(home(dataRoot), "hooks", "iori.json");
const prepareEnvironment = (dataRoot) => ({ GROK_HOME: home(dataRoot) });

async function installLegacy(dataRoot) {
  await writeFakeCli(
    join(dataRoot, "bin"),
    "cursor-agent",
    `if (process.argv[2] === "--version") console.log(${JSON.stringify(legacyVersion)});\n`,
  );
}

async function installGrok(dataRoot, command = "grok") {
  await writeFakeCli(
    join(dataRoot, "bin"),
    command,
    `import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log(${JSON.stringify(version)});
} else if (args[0] === "models") {
  console.log("Available models:\\n  * grok-4.7 (default)\\n  - grok-4.6");
} else if (args[0] === "usage" && args[1] === "--json") {
  const usedPercent = Number(await readFile(${JSON.stringify(join(dataRoot, "used-percent"))}, "utf8"));
  console.log(JSON.stringify({ status: "ok", period: "weekly", usedPercent, resetsAt: ${JSON.stringify(reset)} }));
} else {
  const settings = JSON.parse(await readFile(${JSON.stringify(hookFile(dataRoot))}, "utf8"));
  const resume = args.indexOf("--resume");
  const sessionId = resume < 0 ? "main-conversation" : args[resume + 1];
  async function hook(event, payload = {}) {
    for (const group of settings.hooks[event]) {
      for (const entry of group.hooks) {
        const child = spawn(entry.command, { shell: true, stdio: ["pipe", "pipe", "inherit"] });
        let output = "";
        child.stdout.on("data", (chunk) => { output += chunk; });
        const exited = new Promise((resolve, reject) => {
          child.once("error", reject);
          child.once("close", (code) => code === 0 ? resolve() : reject(new Error("hook failed")));
        });
        child.stdin.end(JSON.stringify({ hook_event_name: event, sessionId, cwd: process.cwd(), ...payload }));
        await exited;
        console.log("HOOK_REPLY:" + event + ":" + JSON.stringify(output));
      }
    }
  }
  process.stdin.setRawMode(true);
  const lines = createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]();
  await hook("SessionStart");
  console.log((resume < 0 ? "START:" : "RESUME:") + sessionId);
  for await (const line of { [Symbol.asyncIterator]: () => lines }) {
    const { event, payload } = JSON.parse(line);
    await hook(event, payload);
    console.log("HOOK_DONE:" + event);
  }
}
`,
  );
  await writeFile(join(dataRoot, "used-percent"), "25");
}

async function detected(client) {
  const { clis } = await client.request("cli.list");
  return clis.filter(({ id }) => id === "cursor" || id === "grok");
}

test("旧 Cursor CLI だけの環境では Grok Build を表示しない", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot }) => {
      await installLegacy(dataRoot);
      assert.deepEqual(
        (await detected(client)).map(({ id }) => id),
        ["cursor"],
      );
    },
    { prepareEnvironment },
  ));

test("移行済み Cursor CLI は初回から Grok Build としてモデルと利用枠を取得し、旧版に戻すと再分類する", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      await installGrok(dataRoot, "cursor-agent");
      await mkdir(join(home(dataRoot), "agent-host"), { recursive: true });
      await writeFile(
        join(home(dataRoot), "agent-host", "models_cache.json"),
        JSON.stringify({
          models: {
            latest: {
              name: "grok-4.7",
              parameterDefinitions: [
                {
                  id: "reasoning_effort",
                  parameterType: {
                    enumParameter: {
                      values: [{ value: "low" }, { value: "high" }],
                    },
                  },
                },
              ],
            },
          },
        }),
      );
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      stage("初回の一覧とモデル候補を取得する");
      const clis = await detected(client);
      assert.deepEqual(
        clis.map(({ id, version }) => ({ id, version })),
        [{ id: "grok", version: "2.0.15" }],
      );
      const models = await client.request("cli.models", { cliId: "grok" });
      assert.deepEqual(models.models, [
        { name: "grok-4.7", efforts: ["low", "high"] },
        { name: "grok-4.6", efforts: [] },
      ]);

      stage("利用枠とリセット時刻を取得し、再取得する");
      const usage = await events.waitFor(
        (event) =>
          event.type === "cli.usage" && event.cliId === "grok" && event.usage,
      );
      assert.deepEqual(usage.usage.windows, [
        { remaining: 75, minutes: 10080, resetsAt: Date.parse(reset) },
      ]);
      await writeFile(join(dataRoot, "used-percent"), "40");
      await client.request("cli.usage.refresh", { cliId: "grok" });
      const refreshed = await events.waitFor(
        (event) =>
          event.type === "cli.usage" &&
          event.cliId === "grok" &&
          event.usage?.windows[0].remaining === 60,
      );
      assert.deepEqual(refreshed.usage.windows, [
        { remaining: 60, minutes: 10080, resetsAt: Date.parse(reset) },
      ]);
      assert.deepEqual((await detected(client))[0].usage, refreshed.usage);

      stage("旧 Cursor CLI に戻して一覧を取得する");
      await installLegacy(dataRoot);
      assert.deepEqual(
        (await detected(client)).map(({ id }) => id),
        ["cursor"],
      );
    },
    { prepareEnvironment },
  ));

test("Grok Build と旧 Cursor CLI が共存し、承認待ちと完了を知らせて同じ会話を再開する", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      await installLegacy(dataRoot);
      await installGrok(dataRoot);
      assert.deepEqual(
        (await detected(client)).map(({ id }) => id),
        ["cursor", "grok"],
      );
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      stage("Grok Build を起動し、設置された hook から起動状態を知らせる");
      const { terminal: created } = await client.request("cli.launch", {
        cliId: "grok",
        cwd: dataRoot,
      });
      const terminal = await client.terminal(created.id);
      await terminal.output("START:main-conversation");
      const status = (predicate) =>
        events.waitFor(
          (event) =>
            event.type === "terminal.updated" &&
            event.terminal.id === created.id &&
            predicate(event.terminal.cliStatus),
        );
      await status((value) => value?.state === "idle");
      const send = async (event, payload = {}) => {
        await terminal.input(JSON.stringify({ event, payload }) + "\r");
        await terminal.output("HOOK_DONE:" + event);
      };
      stage("依頼とツール実行を知らせ、承認待ちの要約を受け取る");
      await send("UserPromptSubmit");
      await status((value) => value?.state === "active");
      await send("PreToolUse", {
        toolName: "Shell",
        toolInput: { command: "git status" },
        toolUseId: "one",
      });
      await status((value) => value?.activity?.tool === "Shell");
      await send("Notification", { notificationType: "permission_prompt" });
      const waiting = await status((value) => value?.state === "waiting");
      assert.deepEqual(waiting.terminal.cliStatus.attention, {
        kind: "approval",
        tool: "Shell",
        summary: "git status",
      });
      assert.match(
        await terminal.output("HOOK_REPLY:Notification:"),
        /HOOK_REPLY:Notification:""/u,
      );

      stage(
        "サブエージェントの完了は主会話に反映せず、主会話自身の完了を知らせる",
      );
      await send("Stop", {
        subagentType: "worker",
        sessionId: "child-conversation",
        reason: "end_turn",
      });
      const listed = await client.request("terminal.list");
      assert.equal(
        listed.terminals.find(({ id }) => id === created.id).cliStatus.state,
        "waiting",
      );
      await send("Stop", {
        reason: "end_turn",
        lastAssistantMessage: "Main done",
      });
      const done = await status((value) => value?.state === "done");
      assert.equal(done.terminal.cliStatus.response, "Main done");

      stage("Terminal デーモンの停止後に同じ会話を再開する");
      await stopTerminalDaemon(join(dataRoot, "iori-host"));
      await events.waitFor(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal.id === created.id &&
          event.terminal.cliResumePending,
      );
      const resumed = await client.terminal(created.id);
      await client.request("cli.resume", { terminalId: created.id });
      await resumed.output("RESUME:main-conversation");
    },
    { prepareEnvironment },
  ));

test("旧 Grok Build の hook 記録を片付け、起動時に新しい hook を設置する", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      const record = join(dataRoot, "iori-host", "cli-definition-hooks.json");
      stage("一覧を取得すると旧 hook と記録が片付く");
      assert.deepEqual(
        (await detected(client)).map(({ id }) => id),
        ["grok"],
      );
      await assert.rejects(readFile(record), { code: "ENOENT" });
      await assert.rejects(readFile(hookFile(dataRoot)), { code: "ENOENT" });
      stage("新しい hook で起動する");
      const { terminal: created } = await client.request("cli.launch", {
        cliId: "grok",
        cwd: dataRoot,
      });
      const terminal = await client.terminal(created.id);
      await terminal.output("START:main-conversation");
      assert.ok(
        JSON.parse(await readFile(hookFile(dataRoot), "utf8")).hooks
          .SessionStart,
      );
      await assert.rejects(readFile(record), { code: "ENOENT" });
    },
    {
      prepareEnvironment: async (dataRoot) => {
        await installGrok(dataRoot);
        await mkdir(join(home(dataRoot), "hooks"), { recursive: true });
        const command = `node ${quoteShellWord(join(dataRoot, "home", ".iori", "hooks", "iori-cli-hook.mjs"))} - - grok`;
        await writeFile(
          hookFile(dataRoot),
          JSON.stringify({
            hooks: {
              SessionStart: [{ hooks: [{ type: "command", command }] }],
            },
          }),
        );
        await mkdir(join(dataRoot, "iori-host"), { recursive: true });
        await writeFile(
          join(dataRoot, "iori-host", "cli-definition-hooks.json"),
          JSON.stringify({ grok: { file: hookFile(dataRoot), own: {} } }),
        );
        return prepareEnvironment(dataRoot);
      },
    },
  ));
