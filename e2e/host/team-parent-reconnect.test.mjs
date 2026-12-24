import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { stopTerminalDaemon } from "../../apps/host/src/terminal/daemon/launch.ts";
import { quoteShellWord } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";

async function launchParent(client, dataRoot, parentCli) {
  const cli =
    parentCli ??
    (await registerScriptedCli(client, dataRoot, { resumable: true }));
  const candidate = { id: "parent", cli, model: "", tools: [], minimum: "" };
  const team = await client.request("teams.create", {
    definition: {
      name: "Reconnect",
      description: "",
      instruction: "KEEP_TEAM_INSTRUCTIONS",
      parent: candidate,
      roles: parentCli
        ? [
            {
              id: "worker",
              name: "Worker",
              when: "",
              limit: "",
              reuse: true,
              split: false,
              instruction: "",
              request: "",
              report: "",
              candidates: {
                high: [],
                low: [],
                medium: [{ ...candidate, id: "worker-cli" }],
              },
            },
          ]
        : [],
    },
  });
  await client.request("teams.settings", {
    defaultTeam: team.saved.id,
    limits: {},
  });
  const { terminal } = await client.request("team.launch", {
    teamId: team.saved.id,
    cwd: dataRoot,
  });
  const pty = await client.terminal(terminal.id);
  const startup = await readyStartup(pty);
  await actorCommand(pty, "before-loss", ["tasks"]);
  return { id: terminal.id, startup };
}

async function readyStartup(pty, previous) {
  const { output } = await pty.waitFor(({ output }) =>
    [...output.matchAll(/ACTOR_START:([^\r\n]+)\r?\n/gu)].some(
      ([, startup]) => startup !== previous,
    ),
  );
  return [...output.matchAll(/ACTOR_START:([^\r\n]+)\r?\n/gu)]
    .map(([, startup]) => startup)
    .find((startup) => startup !== previous);
}

test("デーモンと繋ぎ直した後も親をチームの指示とコマンドで再開できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("チームの親からiori tasksを実行する");
    const parent = await launchParent(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("検証専用のデーモンを停止してHostの繋ぎ直しを待つ");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === parent.id &&
        event.terminal.cliResumePending,
    );
    stage("再開した台本CLIが新しい入力を受け付ける");
    const pty = await client.terminal(parent.id);
    await client.request("cli.resume", { terminalId: parent.id });
    const startup = await readyStartup(pty, parent.startup);
    stage("再開した親からiori tasksを実行する");
    await actorCommand(pty, "after-loss", ["tasks"]);
    const output = await pty.output(
      new RegExp(`ACTOR_INSTRUCTIONS:${startup}:[^\\n]*\\n`, "u"),
    );
    assert.ok(
      output
        .slice(output.indexOf(`ACTOR_INSTRUCTIONS:${startup}:`))
        .includes("KEEP_TEAM_INSTRUCTIONS"),
    );
  }));

test("繋ぎ直し後のシェルが残っていてもHost再起動後に親をチームとして再開できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    stage("チームの親からiori tasksを実行する");
    const parent = await launchParent(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("検証専用のデーモンを停止してHostの繋ぎ直しを待つ");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === parent.id &&
        event.terminal.cliResumePending,
    );
    stage("親の画面を開いて再開前のシェルを起動する");
    const shell = await client.terminal(parent.id);
    await shell.input(
      process.platform === "win32"
        ? "[Console]::WriteLine('SURVIVING_' + 'SHELL')\r"
        : "printf '%s%s\\n' 'SURVIVING_' 'SHELL'\r",
    );
    await shell.output("SURVIVING_SHELL");
    stage("シェルを残してHostを再起動する");
    const restarted = await restart();
    const pty = await restarted.terminal(parent.id);
    await restarted.request("cli.resume", { terminalId: parent.id });
    stage("再開した台本CLIが新しい入力を受け付ける");
    const startup = await readyStartup(pty, parent.startup);
    stage("Host再起動後の親からiori tasksを実行する");
    await actorCommand(pty, "after-host-restart", ["tasks"]);
    const output = await pty.output(
      new RegExp(`ACTOR_INSTRUCTIONS:${startup}:[^\\n]*\\n`, "u"),
    );
    assert.ok(
      output
        .slice(output.indexOf(`ACTOR_INSTRUCTIONS:${startup}:`))
        .includes("KEEP_TEAM_INSTRUCTIONS"),
    );
  }));

test("親の再開時に復旧シェルの状態を引き継がず新しい経路でチームコマンドを実行できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("チームの親からiori tasksを実行する");
    const parent = await launchParent(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("検証専用のデーモンを停止してHostの繋ぎ直しを待つ");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === parent.id &&
        event.terminal.cliResumePending,
    );
    stage("親の再開前のシェルに利用者の状態を設定する");
    const pty = await client.terminal(parent.id);
    await pty.input(
      process.platform === "win32"
        ? "$env:IORI_TEST_SHELL_STATE='preserved'; [Console]::WriteLine('SHELL_' + 'PREPARED')\r"
        : "export IORI_TEST_SHELL_STATE=preserved; printf '%s%s\\n' 'SHELL_' 'PREPARED'\r",
    );
    await pty.output("SHELL_PREPARED");
    stage("新しい経路で親を再開する");
    await client.request("cli.resume", { terminalId: parent.id });
    await readyStartup(pty, parent.startup);
    await actorCommand(pty, "new-route", ["tasks"]);
    const output = await pty.output("ACTOR_RESULT:new-route:");
    assert.match(output, /ACTOR_SHELL_STATE:\r?\n/u);
    assert.ok(!output.includes("ACTOR_SHELL_STATE:preserved"));
  }));

test("最初の指示を引数で受けるCLIの親は、再開の時に指示を受け直さない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("最初の指示を引数で受けるCLIでチームの親を始める");
    const cli = await registerScriptedCli(client, dataRoot, {
      promptArgument: true,
    });
    const team = await client.request("teams.create", {
      definition: {
        name: "Prompt argument",
        description: "",
        instruction: "",
        parent: { id: "parent", cli, model: "", tools: [], minimum: "" },
        roles: [],
      },
    });
    await client.request("teams.settings", {
      defaultTeam: team.saved.id,
      limits: {},
    });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal } = await client.request("team.launch", {
      teamId: team.saved.id,
      cwd: dataRoot,
    });
    let pty = await client.terminal(terminal.id);
    const startup = await readyStartup(pty);
    const argument = async (id) => {
      const prefix = `ACTOR_PROMPT_ARGUMENT:${id}:`;
      const { output } = await pty.waitFor(({ output }) =>
        new RegExp(`${prefix}[^\\r\\n]*\\r?\\n`, "u").test(output),
      );
      const start = output.indexOf(prefix) + prefix.length;
      const end = output.indexOf("\n", start);
      return JSON.parse(output.slice(start, end).trim());
    };
    stage("最初の起動は指示のファイルを読む指示を引数で受け取る");
    assert.match(
      await argument(startup),
      /^Read .+ and follow its instructions\.$/u,
    );
    await actorCommand(pty, "before-loss", ["tasks"]);
    stage("検証専用のデーモンを停止してHostの繋ぎ直しを待つ");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === terminal.id &&
        event.terminal.cliResumePending,
    );
    stage("再開した起動は指示を引数で受け取らない");
    pty = await client.terminal(terminal.id);
    await client.request("cli.resume", { terminalId: terminal.id });
    const resumed = await readyStartup(pty, startup);
    assert.equal(await argument(resumed), null);
  }));

async function exitResumedParent({ client, dataRoot, stage }, code) {
  const actor = join(dataRoot, "resumed-parent.mjs");
  const oldHook = join(dataRoot, "old-hook");
  const scripted = new URL(
    "../../verification/host/scripted-cli.mjs",
    import.meta.url,
  );
  await writeFile(
    actor,
    `
    import { writeFileSync } from "node:fs";
    process.stdin.on("data", chunk => {
      if (chunk.toString().trim() === "EXIT_NOW") {
        writeFileSync(${JSON.stringify(oldHook)}, process.env.IORI_CLI_HOOK_URL, { mode: 0o600 });
        process.exit(${code});
      }
    });
    await import(${JSON.stringify(scripted.href)});
  `,
  );
  const { cliId } = await client.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id: "resumed-parent",
      name: "Resumed parent",
      command: {
        shell: [process.execPath, actor, "--capture-prompts"]
          .map(quoteShellWord)
          .join(" "),
      },
      launch: { instructionFile: ["--instruction", "{instructionFile}"] },
      resume: { args: ["--resume", "{sessionId}"] },
      hooks: {
        format: "claude-settings",
        file: join(dataRoot, "resumed-settings.json"),
        sessionId: "session_id",
        rules: [{ event: "SessionStart", state: "idle" }],
      },
    }),
  });
  const parent = await launchParent(client, dataRoot, cliId);
  const pending = async () => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    return () =>
      events.waitFor(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal.id === parent.id &&
          event.terminal.cliResumePending,
      );
  };
  stage("デーモンを停止し、親の画面を開いて再開する");
  const disconnected = await pending();
  await stopTerminalDaemon(join(dataRoot, "iori-host"));
  await disconnected();
  const pty = await client.terminal(parent.id);
  const resume = () => client.request("cli.resume", { terminalId: parent.id });
  await resume();
  const first = await readyStartup(pty, parent.startup);
  stage("親が子に委譲してシェルへ戻る");
  const events = await client.events();
  await events.waitFor((event) => event.type === "snapshot");
  const { data } = await actorCommand(pty, "delegate", [
    "delegate",
    "--role",
    "Worker",
    "--difficulty",
    "medium",
    "--title",
    "Package",
    "--worktree",
    "parent",
    "--body",
    "Check the files.",
  ]);
  const { child } = await events.waitFor(
    (event) =>
      event.type === "teams.child.updated" &&
      event.child.id === data.child &&
      event.child.state === "running",
  );
  const worker = await client.terminal(child.terminalId);
  await worker.output("ACTOR_PROMPT:");
  const exited = await pending();
  await pty.input("EXIT_NOW\r");
  await exited();
  return { pty, worker, oldHook, resume, parent, first };
}

for (const code of [0, 1]) {
  test(`親の終了後に再開すると新しいフックで子の報告を受け取る（終了コード ${code}）`, (t) =>
    runHostTest(t, async (context) => {
      const { pty, worker, oldHook, resume, parent, first } =
        await exitResumedParent(context, code);
      context.stage(
        "2回目の再開で新しいSessionStartが届き、古いフックを拒否する",
      );
      await resume();
      await pty.waitFor(({ output }) =>
        [...output.matchAll(/ACTOR_START:([^\r\n]+)\r?\n/gu)].some(
          ([, id]) => id !== first && id !== parent.startup,
        ),
      );
      const old = await fetch(await readFile(oldHook, "utf8"), {
        method: "POST",
        body: JSON.stringify({ hook_event_name: "SessionStart" }),
      });
      assert.equal(old.status, 404);
      await actorCommand(pty, "resumed", ["tasks"]);
      const { terminals } = await context.client.request("terminal.list");
      assert.equal(
        terminals.find((item) => item.id === parent.id).cliStatus?.state,
        "idle",
      );
      context.stage("再開後の親に子の新しい報告が届く");
      await actorCommand(worker, "report", [
        "report",
        "--body",
        "Package verified.",
      ]);
      await pty.output(/ACTOR_INPUT:.*Package.*reported\./u);
    }));
}

test("親の終了後に別コマンドが動いているシェルを再開で停止しない", (t) =>
  runHostTest(t, async (context) => {
    const { pty, resume } = await exitResumedParent(context, 0);
    context.stage(
      "使用中のシェルで再開を拒否し、別コマンドへの入力を続けられる",
    );
    await pty.input(
      `node -e "console.log('BUSY_'+'READY'); process.stdin.once('data',()=>{console.log('BUSY_'+'DONE');process.exit()})"\r`,
    );
    await pty.output("BUSY_READY");
    await assert.rejects(resume(), /invalid_request/u);
    await pty.input("finish\r");
    await pty.output("BUSY_DONE");
  }));
