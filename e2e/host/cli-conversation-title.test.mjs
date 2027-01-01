import assert from "node:assert/strict";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { quoteShellWord } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

const hookModule = new URL(
  "../../verification/host/send-hook.mjs",
  import.meta.url,
).href;

async function registerSilentCli(client, dataRoot) {
  const actor = join(dataRoot, "silent-cli.mjs");
  await writeFile(
    actor,
    `import { createInterface } from "node:readline";
import { hook } from ${JSON.stringify(hookModule)};
if (process.argv.includes("--version") || process.argv.includes("--help")) {
  console.log("silent-cli 1.0.0");
  process.exit(0);
}
process.stdin.setRawMode(true);
const lines = createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]();
process.stdout.write("SILENT_READY\\r\\n");
let queue = Promise.resolve();
const send = (task) => { queue = queue.then(task).catch((error) => console.error("SILENT_ERROR:" + error.message)); return queue; };
for await (let line of lines) {
  line = line.trim();
  if (!line) continue;
  if (line === "OSC_GENERIC") {
    process.stdout.write("\\x1b]2;Silent CLI\\x07OSC_GENERIC_SENT\\r\\n");
    continue;
  }
  if (line === "OSC_GENERIC_ID") {
    process.stdout.write("\\x1b]2;silent-cli\\x07OSC_GENERIC_ID_SENT\\r\\n");
    continue;
  }
  if (line === "OSC_NAMED") {
    process.stdout.write("\\x1b]2;Named by CLI\\x07OSC_NAMED_SENT\\r\\n");
    continue;
  }
  if (line.startsWith("OSC:")) {
    const value = line.slice(4);
    process.stdout.write("\\x1b]2;" + value + "\\x07OSC_SENT:" + value + "\\r\\n");
    continue;
  }
  const match = line.indexOf('{"hook":');
  if (match !== -1) {
    line = line.slice(match);
  }
  if (!line.startsWith("{")) continue;
  const step = JSON.parse(line);
  await send(async () => {
    if (step.hook === "prompt") {
      await hook("UserPromptSubmit", {
        session_id: "silent-session",
        cwd: process.cwd(),
        prompt: step.prompt,
      });
    } else if (step.hook === "stop") {
      await hook("Stop", { session_id: "silent-session", cwd: process.cwd() });
    }
    process.stdout.write(\`HOOK_SENT:\${step.id}\\r\\n\`);
  });
}
`,
  );
  const command = `${quoteShellWord(process.execPath)} ${quoteShellWord(actor)}`;
  const { cliId } = await client.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id: "silent-cli",
      name: "Silent CLI",
      command: { shell: command },
      hooks: {
        format: "claude-settings",
        file: join(dataRoot, "silent-settings.json"),
        sessionId: "session_id",
        rules: [
          { event: "SessionStart", state: "idle" },
          { event: "UserPromptSubmit", state: "active" },
          { event: "Stop", state: "done" },
        ],
      },
    }),
  });
  if (!cliId) throw new Error("台本CLIを登録できません");
  return cliId;
}

const titleOf = async (client, id) =>
  (await client.request("terminal.list")).terminals.find(
    (terminal) => terminal.id === id,
  )?.title;

const snapshotTitle = (terminal) =>
  terminal.values.find(({ frame }) => frame.kind === "terminal.snapshot")?.frame
    .terminal.title;

async function appendBashSetting(root, line) {
  for (const file of [".bash_profile", ".bashrc"])
    await appendFile(join(root, "home", file), `${line}\n`);
}

test("起動時の指示から会話題名を付け、汎用名のOSCで潰さず再起動後も保つ", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const cliId = await registerSilentCli(client, dataRoot);
    stage("最初の指示の見出しから会話題名を付ける");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
      instruction: "# Implement resumable sessions\n\nMore context",
    });
    const updated = await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.title === "Implement resumable sessions",
    );
    assert.equal(updated.terminal.title, "Implement resumable sessions");
    const terminal = await client.terminal(created.id);
    await terminal.output("SILENT_READY");
    assert.equal(snapshotTitle(terminal), "Implement resumable sessions");

    stage("汎用名のOSCでは潰さず、具体的なOSCには更新する");
    await terminal.input("OSC_GENERIC\r");
    await terminal.output("OSC_GENERIC_SENT");
    assert.equal(
      await titleOf(client, created.id),
      "Implement resumable sessions",
    );
    const named = events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.title === "Named by CLI",
    );
    await terminal.input("OSC_NAMED\r");
    await named;
    await terminal.input("OSC_GENERIC_ID\r");
    await terminal.output("OSC_GENERIC_ID_SENT");
    assert.equal(await titleOf(client, created.id), "Named by CLI");

    stage("Host再起動後も一覧とスナップショットの題名を保つ");
    const restarted = await restart();
    assert.equal(await titleOf(restarted, created.id), "Named by CLI");
    const reopened = await restarted.terminal(created.id);
    assert.equal(snapshotTitle(reopened), "Named by CLI");
  }));

test("UserPromptSubmitの依頼文から会話題名を付け、次の依頼や汎用名のOSCで変えない", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const cliId = await registerSilentCli(client, dataRoot);
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    assert.equal(created.title, "Silent CLI");
    const terminal = await client.terminal(created.id);
    await terminal.output("SILENT_READY");
    const prompt = (id, body) =>
      JSON.stringify({ hook: "prompt", id, prompt: body }) + "\r";

    stage("最初の依頼文から会話題名を付ける");
    const first = events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.title === "Fix the login flow",
    );
    await terminal.input(prompt("first", "Fix the login flow\nwith details"));
    await first;
    await terminal.output("HOOK_SENT:first");

    stage("次の依頼や汎用名のOSCで具体的な題名を変えない");
    await terminal.input(prompt("second", "Second request"));
    await terminal.output("HOOK_SENT:second");
    assert.equal(await titleOf(client, created.id), "Fix the login flow");
    await terminal.input("OSC_GENERIC\r");
    await terminal.output("OSC_GENERIC_SENT");
    assert.equal(await titleOf(client, created.id), "Fix the login flow");

    stage("Host再起動後も一覧とスナップショットの題名を保つ");
    const restarted = await restart();
    assert.equal(await titleOf(restarted, created.id), "Fix the login flow");
    const reopened = await restarted.terminal(created.id);
    assert.equal(snapshotTitle(reopened), "Fix the login flow");
  }));

test("素のTerminalは空のOSCでシェル名へ戻る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await client.request("terminal.defaultShell.set", { shell: "bash" });
    const listed = await client.request("terminal.list");
    const shellLabel = listed.shells.find(({ id }) => id === "bash").label;
    stage("素のTerminalで題名を付けてから空のOSCを出す");
    const { terminal: created } = await client.request("terminal.create", {
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.input("printf '\\033]0;vim foo\\007'\r");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.title === "vim foo",
    );
    await terminal.input(
      "printf '\\033]0;\\007'; printf 'EMPTY_OSC_DONE\\n'\r",
    );
    await terminal.output("EMPTY_OSC_DONE");
    assert.equal(await titleOf(client, created.id), shellLabel);
  }));

test("シェルがCLI起動前に出したプロンプトOSCでHost再起動後に自動題名が消えない", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, restart, stage }) => {
      await client.request("terminal.defaultShell.set", { shell: "bash" });
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      const cliId = await registerSilentCli(client, dataRoot);
      stage("プロンプトOSCを出すBashで指示つきCLIを起動する");
      const { terminal: created } = await client.request("cli.launch", {
        cliId,
        cwd: dataRoot,
        instruction: "# Implement resumable sessions\n\nMore context",
      });
      await events.waitFor(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal.id === created.id &&
          event.terminal.title === "Implement resumable sessions",
      );
      const terminal = await client.terminal(created.id);
      await terminal.output("SILENT_READY");
      assert.equal(
        await titleOf(client, created.id),
        "Implement resumable sessions",
      );

      stage("Hostを再起動すると過去のプロンプトOSCで保存済みの題名が戻らない");
      const restarted = await restart();
      assert.equal(
        await titleOf(restarted, created.id),
        "Implement resumable sessions",
      );
      const reopened = await restarted.terminal(created.id);
      assert.equal(snapshotTitle(reopened), "Implement resumable sessions");
    },
    {
      async prepareEnvironment(root) {
        await appendBashSetting(
          root,
          "PS1='\\[\\e]0;user@host: ~/dir\\a\\]user@host: \\w\\$ '",
        );
      },
    },
  ));

test("シェルがCLI起動時にコマンド名のOSCを出してもUserPromptSubmitで自動題名が付く", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      await client.request("terminal.defaultShell.set", { shell: "bash" });
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      const cliId = await registerSilentCli(client, dataRoot);
      stage("コマンド実行時にOSCを出すBashでCLIを起動する");
      const { terminal: created } = await client.request("cli.launch", {
        cliId,
        cwd: dataRoot,
      });
      assert.equal(created.title, "Silent CLI");
      const terminal = await client.terminal(created.id);
      await terminal.output("SILENT_READY");
      assert.equal(await titleOf(client, created.id), "Silent CLI");

      stage("依頼文から自動題名を付ける");
      const titled = events.waitFor(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal.id === created.id &&
          event.terminal.title === "Fix the login flow",
      );
      await terminal.input(
        JSON.stringify({
          hook: "prompt",
          id: "first",
          prompt: "Fix the login flow\nwith details",
        }) + "\r",
      );
      await titled;
      await terminal.output("HOOK_SENT:first");
    },
    {
      async prepareEnvironment(root) {
        await appendBashSetting(
          root,
          `trap 'printf "\\033]2;%s\\007" "$BASH_COMMAND"' DEBUG`,
        );
      },
    },
  ));

test("実物相当のπ - フォルダーやフォルダー名のOSCでも自動題名を維持・付与する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const repo = join(dataRoot, "my-repo");
    await mkdir(repo);
    const cliId = await registerSilentCli(client, dataRoot);
    const sendOsc = async (terminal, value) => {
      await terminal.input("OSC:" + value + "\r");
      await terminal.output("OSC_SENT:" + value);
    };

    stage("起動時の指示から付けた題名をPiとCodexの既定OSCで潰さない");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: repo,
      instruction: "# Implement resumable sessions\n\nMore context",
    });
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.title === "Implement resumable sessions",
    );
    const terminal = await client.terminal(created.id);
    await terminal.output("SILENT_READY");
    for (const value of [
      "π - my-repo",
      "my-repo",
      "π - " + repo,
      "~/my-repo",
      "Silent CLI: my-repo",
      "silent-cli - my-repo",
      "user@host: ~/my-repo",
    ]) {
      await sendOsc(terminal, value);
      assert.equal(
        await titleOf(client, created.id),
        "Implement resumable sessions",
        value,
      );
    }
    const named = events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.title === "π - Fix login bug",
    );
    await sendOsc(terminal, "π - Fix login bug");
    await named;
    assert.equal(await titleOf(client, created.id), "π - Fix login bug");

    stage("フォルダー名OSCのあとでも依頼文から自動題名を付ける");
    const { terminal: second } = await client.request("cli.launch", {
      cliId,
      cwd: repo,
    });
    assert.equal(second.title, "Silent CLI");
    const secondTerminal = await client.terminal(second.id);
    await secondTerminal.output("SILENT_READY");
    await sendOsc(secondTerminal, "π - my-repo");
    await sendOsc(secondTerminal, "my-repo");
    assert.equal(await titleOf(client, second.id), "Silent CLI");
    const titled = events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === second.id &&
        event.terminal.title === "Fix the login flow",
    );
    await secondTerminal.input(
      JSON.stringify({
        hook: "prompt",
        id: "second",
        prompt: "Fix the login flow\nwith details",
      }) + "\r",
    );
    await titled;
    await secondTerminal.output("HOOK_SENT:second");
    await sendOsc(secondTerminal, "π - my-repo");
    assert.equal(await titleOf(client, second.id), "Fix the login flow");
  }));
