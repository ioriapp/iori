import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFile,
  chmod,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import test from "node:test";
import { stopTerminalDaemon } from "../../verification/terminal/daemon-process.mjs";
import { linkGit, writeFakeCli } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import { registerScriptedCli } from "../../verification/host/scripted-definition.mjs";

async function registerExitCli(client, dataRoot) {
  const actor = join(dataRoot, "exit-cli.mjs");
  await writeFile(
    actor,
    'console.log("ACTOR_READY:" + crypto.randomUUID()); console.log("SCREEN_SAVED:" + crypto.randomUUID()); process.stdin.once("data", () => { console.log("ACTOR_INPUT"); process.exit(0); });\n',
  );
  const { cliId } = await client.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id: "exit-cli",
      name: "Exit CLI",
      command: { shell: `'${process.execPath}' '${actor}'` },
    }),
  });
  return cliId;
}

test("Bashの利用者設定が別のshellへ移る前からioriを使える", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("利用者設定でioriの場所を確認し、別のBashへ移る");
    const marker = join(dataRoot, "profile-command");
    await writeFile(
      join(dataRoot, "home", ".bash_profile"),
      `command -v iori > '${marker}' || :\nexec /bin/bash --noprofile --norc -i\n`,
    );
    await client.request("terminal.defaultShell.set", { shell: "bash" });
    const cliId = await registerExitCli(client, dataRoot);
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
    assert.match(await readFile(marker, "utf8"), /\/iori\s*$/u);
  }));

test("シェル統合の資材を書けなくてもCLIを起動できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("シェル統合の保存先を作れない状態にする");
    await writeFile(
      join(dataRoot, "iori-host", "shell-integration"),
      "blocked",
    );
    await client.request("terminal.defaultShell.set", { shell: "bash" });
    const cliId = await registerExitCli(client, dataRoot);
    stage("CLIを開く");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
  }));

test("準備の印のないBashで入力するとCLIの起動を取り消し、後の印でも起動しない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("Bashの入力準備の印を無効にする");
    const inputrc = join(dataRoot, "home", ".inputrc");
    await writeFile(inputrc, "set enable-bracketed-paste off\n");
    for (const file of [".bash_profile", ".bashrc"])
      await appendFile(
        join(dataRoot, "home", file),
        `if [ "${"$"}{INPUTRC-}" != '${inputrc}' ]; then export TERM=dumb; fi\nexport INPUTRC='${inputrc}'\nPS1='IORI_TEST_PROMPT# '\n`,
      );
    await client.request("terminal.defaultShell.set", { shell: "bash" });
    const cliId = await registerExitCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("CLIを開き、Bashのプロンプトに通常の文字を入力する");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("IORI_TEST_PROMPT# ");
    await terminal.input("T");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        !event.terminal.cli,
    );
    stage("後から準備の印が出たshellでも利用者のコマンドを実行できる");
    await writeFile(inputrc, "set enable-bracketed-paste on\n");
    await terminal.input("ERM=xterm-256color bash\r");
    await terminal.waitFor(
      ({ output }) =>
        output.includes("\u001b[?2004h") || output.includes("\u001b[?1034h"),
    );
    await terminal.input("printf '%s%s\\n' 'SHELL_' 'CONTINUES'\r");
    const output = await terminal.output("SHELL_CONTINUES");
    assert.doesNotMatch(output, /ACTOR_READY/u);
    const list = await client.request("terminal.list");
    assert.ok(!list.terminals.find((item) => item.id === created.id)?.cli);
  }));

test("会話IDのないCLIは再開で元のコマンドを起動する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("会話IDを送らないCLIを起動する");
    const cliId = await registerExitCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const first = await client.terminal(created.id);
    const { output } = await first.waitFor(({ output }) =>
      /ACTOR_READY:([a-f0-9-]+)\r?\n/u.test(output),
    );
    const firstStart = output.match(/ACTOR_READY:([a-f0-9-]+)\r?\n/u)[1];
    stage("専用のTerminalデーモンを停止し、再開を選ぶ");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.cliResumePending,
    );
    const resumed = await client.terminal(created.id);
    await client.request("cli.resume", { terminalId: created.id });
    stage("元のCLIが再び入力を受け付ける");
    await resumed.waitFor(({ output }) =>
      [...output.matchAll(/ACTOR_READY:([a-f0-9-]+)\r?\n/gu)].some(
        (match) => match[1] !== firstStart,
      ),
    );
  }));

test("Hostの再起動とデーモンの停止後も再開待ちの画面に最後の出力が残る", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    stage("CLIが表示した画面を確認する");
    const cliId = await registerExitCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    const { output } = await terminal.waitFor(({ output }) =>
      /SCREEN_SAVED:([a-f0-9-]+)\r?\n/u.test(output),
    );
    const marker = output.match(/SCREEN_SAVED:([a-f0-9-]+)\r?\n/u)[0].trim();
    stage("Hostを再起動し、専用のTerminalデーモンを停止する");
    const restarted = await restart();
    const restartedEvents = await restarted.events();
    await restartedEvents.waitFor((event) => event.type === "snapshot");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await restartedEvents.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.cliResumePending,
    );
    stage("再開待ちの画面に最後の出力が残る");
    const restored = await restarted.terminal(created.id);
    await restored.output(marker);
  }));

test("再開待ちのCLIを閉じるとTerminalの一覧から消える", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("CLIを開き、専用のTerminalデーモンを停止する");
    const cliId = await registerExitCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.cliResumePending,
    );
    stage("再開せず閉じる");
    await client.request("terminal.close", { terminalId: created.id });
    const listed = await client.request("terminal.list");
    assert.equal(
      listed.terminals.some((item) => item.id === created.id),
      false,
    );
  }));

test("会話IDを持つCLIは再開で同じ会話IDを受け取る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("会話IDをhookで知らせるCLIを登録する");
    const actor = join(dataRoot, "session-cli.mjs");
    const hook = fileURLToPath(
      new URL("../../apps/host/src/cli/hook-script.mjs", import.meta.url),
    );
    await writeFile(
      actor,
      `import { spawn } from 'node:child_process';\nconst index = process.argv.indexOf('--resume');\nconst id = index < 0 ? 'session-one' : process.argv[index + 1];\nconst child = spawn(process.execPath, [${JSON.stringify(hook)}, 'SessionStart', '-'], { stdio: ['pipe', 'ignore', 'inherit'] });\nchild.stdin.end(JSON.stringify({ session_id: id, cwd: process.cwd(), source: index < 0 ? 'startup' : 'resume' }));\nawait new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error('hook failed'))); });\nconsole.log((index < 0 ? 'START:' : 'RESUME:') + id);\nprocess.stdin.resume();\n`,
    );
    const { cliId } = await client.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "session-cli",
        name: "Session CLI",
        command: { shell: `'${process.execPath}' '${actor}'` },
        resume: { args: ["--resume", "{sessionId}"] },
        hooks: {
          format: "claude-settings",
          file: join(dataRoot, "session-settings.json"),
          sessionId: "session_id",
          rules: [{ event: "SessionStart", state: "idle" }],
        },
      }),
    });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const first = await client.terminal(created.id);
    await first.output("START:session-one");
    stage("専用のTerminalデーモンの停止後にCLIを再開する");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.cliResumePending,
    );
    const resumed = await client.terminal(created.id);
    await client.request("cli.resume", { terminalId: created.id });
    stage("再開したCLIに同じ会話IDが渡る");
    await resumed.output("RESUME:session-one");
  }));

test("保存した起動引数をCLIの新規起動と再開に渡す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("引数を表示するCLIを登録し、引用符付きの起動引数を保存する");
    const actor = join(dataRoot, "bin", "args-cli");
    await writeFile(
      actor,
      '#!/usr/bin/env node\nconsole.log("ARGS:" + crypto.randomUUID() + ":" + JSON.stringify(process.argv.slice(2))); process.stdin.resume();\n',
    );
    await chmod(actor, 0o755);
    const { cliId } = await client.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "args-cli",
        name: "Arguments CLI",
        command: "args-cli",
      }),
    });
    await client.request("cli.arguments.set", {
      cliId,
      arguments: '--model "two words"',
    });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("新規起動したCLIが引数を受け取る");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const first = await client.terminal(created.id);
    const { output } = await first.waitFor(({ output }) =>
      /ARGS:([a-f0-9-]+):\["--model","two words"\]\r?\n/u.test(output),
    );
    const firstStart = output.match(
      /ARGS:([a-f0-9-]+):\["--model","two words"\]\r?\n/u,
    )[1];
    stage("専用のTerminalデーモンを停止し、再開する");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.cliResumePending,
    );
    const resumed = await client.terminal(created.id);
    await client.request("cli.resume", { terminalId: created.id });
    stage("再開したCLIも同じ引数を受け取る");
    await resumed.waitFor(({ output }) =>
      [
        ...output.matchAll(
          /ARGS:([a-f0-9-]+):\["--model","two words"\]\r?\n/gu,
        ),
      ].some((match) => match[1] !== firstStart),
    );
  }));

test("CLIの定義を削除しても実行中のCLIを使い続けられる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("CLIを開く");
    const cliId = await registerExitCli(client, dataRoot);
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
    stage("定義を削除し、開いたCLIに入力する");
    await client.request("cli.definition.remove", { cliId });
    await terminal.input("continue\r");
    await terminal.output("ACTOR_INPUT");
  }));

test("CLIの起動後もshellの履歴に素の起動コマンドが残る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("BashでCLIを開く");
    await client.request("terminal.defaultShell.set", { shell: "bash" });
    const cliId = await registerExitCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
    stage("CLIを終了し、履歴の直前のコマンドを呼び戻す");
    await terminal.resize(240, 24);
    await terminal.input("exit\r");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        !event.terminal.cli,
    );
    const prompt = await terminal.waitFor(({ output }) =>
      /ACTOR_INPUT\r?\n[^\n]*[#$] $/u.test(stripVTControlCharacters(output)),
    );
    const before = prompt.output.length;
    await terminal.input("\u001b[A");
    const command = `'${process.execPath}' '${join(dataRoot, "exit-cli.mjs")}'`;
    const { output } = await terminal.waitFor(({ output }) =>
      output.slice(before).includes(command),
    );
    assert.doesNotMatch(output, /printf/u);
    assert.equal(
      output
        .slice(before)
        .replace(/\u001b\[[0-?]*[ -/]*[@-~]/gu, "")
        .replace(/[\r\b]/gu, "")
        .trim(),
      command,
    );
  }));

test("CLIのhookに応じて応答中と完了を知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("hook付きの台本CLIを起動する");
    const cliId = await registerScriptedCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
    stage("CLIの依頼開始で応答中を知らせる");
    await terminal.input(
      JSON.stringify({ id: "start", hook: "UserPromptSubmit" }) + "\r",
    );
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.cliStatus?.state === "active",
    );
    await terminal.output("ACTOR_HOOK:start");
    stage("CLIの応答終了で完了を知らせる");
    await terminal.input(JSON.stringify({ id: "stop", hook: "Stop" }) + "\r");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        event.terminal.cliStatus?.state === "done",
    );
  }));

test("承認待ちのhookから秘密を伏せた要約を知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const actor = fileURLToPath(
      new URL("../../verification/host/scripted-cli.mjs", import.meta.url),
    );
    await client.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "claude",
        name: "Claude Code",
        command: { shell: `'${process.execPath}' '${actor}'` },
      }),
    });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: created } = await client.request("cli.launch", {
      cliId: "claude",
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
    const command = `echo token=private-value ${"long ".repeat(1500)}`;
    await terminal.input(
      JSON.stringify({
        id: "approval",
        hook: "PermissionRequest",
        payload: { tool_name: "Bash", tool_input: { command } },
      }) + "\r",
    );
    const event = await events.waitFor(
      (item) =>
        item.type === "terminal.updated" &&
        item.terminal.id === created.id &&
        item.terminal.cliStatus?.state === "waiting",
    );
    const attention = event.terminal.cliStatus.attention;
    assert.equal(attention.kind, "approval");
    assert.equal(attention.tool, "Bash");
    assert.match(attention.summary, /token=\[redacted\]/u);
    assert.doesNotMatch(attention.summary, /private-value/u);
    assert.ok(attention.summary.length < command.length);
  }));

test("dashと同じ実体の既定shellでCLIを開き、終了後に同じshellを使う", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("dashと同じ実体のshellを既定にする");
    const list = await client.request("terminal.list");
    const dash = await realpath(join(dataRoot, "bin", "dash"));
    const candidates = await Promise.all(
      list.shells.map(async (item) => ({
        ...item,
        executable: await realpath(join(dataRoot, "bin", item.id)).catch(
          () => undefined,
        ),
      })),
    );
    const shell = candidates.find((item) => item.executable === dash);
    assert.ok(shell, "dashの実体がshell一覧にある");
    await client.request("terminal.defaultShell.set", { shell: shell.id });
    const cliId = await registerExitCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("台本のCLIを既定shellで起動する");
    const { terminal: created } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const terminal = await client.terminal(created.id);
    await terminal.output("ACTOR_READY");
    stage("CLI終了後に同じTerminalのshellでコマンドを実行する");
    await terminal.input("exit\r");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === created.id &&
        !event.terminal.cli,
    );
    await terminal.input("printf '%s%s\\n' 'DASH_' 'CONTINUES'\r");
    await terminal.output("DASH_CONTINUES");
  }));

test("AntigravityのOSC 7501でコマンド承認はAttentionに表示し、Approve planでは承認待ちを残さない", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      stage("Antigravityの定義のコマンドを台本CLIに差し替えて起動する");
      const actor = join(dataRoot, "agy-osc-cli.mjs");
      const approvalMessage =
        "Approve Bash: curl -sI https://example.com?token=private-value";
      await writeFile(
        actor,
        [
          'import { createInterface } from "node:readline";',
          'console.log("ACTOR_OSC7501:" + (process.env.AGY_CLI_OSC7501 ?? ""));',
          'console.log("ACTOR_READY");',
          "const lines = createInterface({ input: process.stdin, terminal: false });",
          "for await (const raw of lines) {",
          "  const line = raw.trim();",
          '  if (line === "block" || line === "plan") {',
          `    const message = line === "plan" ? "Approve plan" : ${JSON.stringify(approvalMessage)};`,
          '    const encoded = Buffer.from(message, "utf8").toString("base64");',
          '    process.stdout.write("\\u001b]7501;state=blocked:kind=permission:app=antigravity:msg=" + encoded + "\\u0007");',
          '    console.log(line === "plan" ? "ACTOR_PLAN" : "ACTOR_BLOCKED");',
          '  } else if (line === "work") {',
          '    process.stdout.write("\\u001b]7501;state=working:app=antigravity\\u0007");',
          '    console.log("ACTOR_WORKING");',
          "  }",
          "}",
        ].join("\n") + "\n",
      );
      await client.request("cli.definition.save", {
        definition: JSON.stringify({
          schema: 1,
          id: "antigravity",
          name: "Antigravity CLI",
          command: { shell: `'${process.execPath}' '${actor}'` },
        }),
      });
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      const launch = async () => {
        const { terminal } = await client.request("cli.launch", {
          cliId: "antigravity",
          cwd: dataRoot,
        });
        return terminal;
      };
      const waitForApproval = (id) =>
        events.waitFor(
          (event) =>
            event.type === "terminal.updated" &&
            event.terminal.id === id &&
            event.terminal.cliStatus?.state === "waiting",
        );
      const status = async (id) => {
        const { terminals } = await client.request("terminal.list");
        return terminals.find((item) => item.id === id).cliStatus;
      };
      const created = await launch();
      const terminal = await client.terminal(created.id);
      const { output } = await terminal.waitFor(
        ({ output }) =>
          output.includes("ACTOR_READY") &&
          /ACTOR_OSC7501:[^\r\n]+\r?\n/u.test(output),
      );
      assert.match(output, /ACTOR_OSC7501:on\r?\n/u);
      stage("コマンドの承認待ちをAttentionに表示する");
      await terminal.input("block\r");
      await terminal.output("ACTOR_BLOCKED");
      const waiting = await waitForApproval(created.id);
      assert.equal(waiting.terminal.cliStatus.attention?.kind, "approval");
      assert.match(
        waiting.terminal.cliStatus.attention?.summary ?? "",
        /Approve Bash: curl/u,
      );
      assert.match(
        waiting.terminal.cliStatus.attention?.summary ?? "",
        /token=\[redacted\]/u,
      );
      assert.doesNotMatch(
        waiting.terminal.cliStatus.attention?.summary ?? "",
        /private-value/u,
      );
      stage("作業を再開すると承認待ちが解除される");
      await terminal.input("work\r");
      await terminal.output("ACTOR_WORKING");
      const active = await events.waitFor(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal.id === created.id &&
          event.terminal.cliStatus?.state === "active",
      );
      assert.equal(active.terminal.cliStatus.attention, undefined);

      stage("Approve planを受け取っても元の状態を維持する");
      await terminal.input("plan\r");
      await terminal.output("ACTOR_PLAN");
      // 承認待ちの表示には遅延があるため、後から送った別のTerminalの承認を待つ。
      const other = await launch();
      const command = await client.terminal(other.id);
      await command.output("ACTOR_READY");
      await command.input("block\r");
      const approval = await waitForApproval(other.id);
      assert.equal(approval.terminal.cliStatus.attention?.kind, "approval");
      assert.equal((await status(created.id)).state, "active");

      stage("コマンドの承認待ちの直後にApprove planを受け取ると待機中に戻る");
      await command.input("plan\r");
      await command.output("ACTOR_PLAN");
      const idle = await status(other.id);
      assert.equal(idle.state, "idle");
      assert.equal(idle.attention, undefined);
    },
    { environment: { AGY_CLI_OSC7501: "off" } },
  ));

test("再開時に不要になったフックの環境変数を復旧シェルから引き継がない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    await writeFakeCli(
      join(dataRoot, "bin"),
      "grok",
      `
      if (process.argv.includes("--version")) console.log("grok 2.0.15 (example, public 1.0.106) [unified]");
      else if (process.stdin.isTTY) {
        console.log("COMMAND_SESSION:" + process.env.IORI_COMMAND_SESSION);
        console.log("CONTEXT:" + Boolean(process.env.IORI_CLI_HOOK_ENV_CONTEXT));
        process.stdin.resume();
      }`,
    );
    const cliId = "grok";
    const setRules = (args) =>
      client.request("cli.arguments.set", { cliId, arguments: args });
    await setRules("--rules custom");
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal } = await client.request("cli.launch", {
      cliId,
      cwd: dataRoot,
    });
    const initial = await (
      await client.terminal(terminal.id)
    ).output("CONTEXT:true");
    const session = /COMMAND_SESSION:([a-f0-9-]+)/u;
    const previous = initial.match(session)?.[1];
    assert.ok(previous);
    stage("ユーザーの --rules がある状態で復旧シェルを開く");
    await stopTerminalDaemon(join(dataRoot, "iori-host"));
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === terminal.id &&
        event.terminal.cliResumePending,
    );
    const shell = await client.terminal(terminal.id);
    await shell.input(
      `node -e "const env = process.env; console.log('CLI_'+'ENV:'+Boolean(env.IORI_COMMAND_SESSION || env.IORI_COMMAND_AUTH || env.IORI_CLI_HOOK_ENV_CONTEXT || env.IORI_CLI_HOOK_URL))"\r`,
    );
    const before = await shell.output(/CLI_ENV:(true|false)/u);
    assert.match(before, /CLI_ENV:false/u);
    stage(
      "--rules を削除すると再開した CLI に以前のフックの環境変数が残らない",
    );
    await setRules("");
    await client.request("cli.resume", { terminalId: terminal.id });
    const { output } = await shell.waitFor(({ output }) =>
      /CONTEXT:(true|false)/u.test(output.slice(before.length)),
    );
    const current = output.slice(before.length).match(session)?.[1];
    assert.ok(current);
    assert.notEqual(current, previous);
    assert.match(output.slice(before.length), /CONTEXT:false/u);
  }));

for (const changeWorkspace of [false, true]) {
  test(
    changeWorkspace
      ? "復旧シェル起動後に作業フォルダーの環境が変わっても再開したCLIのフックが届く"
      : "復旧シェルの別コマンドを保護し、終了後に再開したCLIのフックが届く",
    (t) =>
      runHostTest(t, async ({ client, dataRoot, stage }) => {
        const cwd = join(dataRoot, "folder");
        await mkdir(cwd);
        if (changeWorkspace) await linkGit(join(dataRoot, "bin"));
        const cliId = await registerScriptedCli(client, dataRoot, {
          resumable: true,
        });
        const events = await client.events();
        await events.waitFor((event) => event.type === "snapshot");
        const { terminal } = await client.request("cli.launch", { cliId, cwd });
        const initial = await client.terminal(terminal.id);
        await initial.output("ACTOR_READY");
        stage("専用のデーモンを停止して復旧シェルを開く");
        await stopTerminalDaemon(join(dataRoot, "iori-host"));
        await events.waitFor(
          (event) =>
            event.type === "terminal.updated" &&
            event.terminal.id === terminal.id &&
            event.terminal.cliResumePending,
        );
        const shell = await client.terminal(terminal.id);
        const resume = () =>
          client.request("cli.resume", { terminalId: terminal.id });
        if (changeWorkspace) {
          stage("親フォルダーでGitを初期化してworktreeの場所を変える");
          execFileSync("git", ["init", "--quiet", dataRoot]);
        } else {
          stage("実行中の別コマンドへ再開コマンドを送らない");
          await shell.input(
            `node -e "console.log('BUSY_'+'READY'); process.stdin.once('data',()=>{console.log('BUSY_'+'DONE');process.exit()})"\r`,
          );
          await shell.output("BUSY_READY");
          await assert.rejects(resume(), /invalid_request/u);
          await shell.input("finish\r");
          await shell.output("BUSY_DONE");
        }
        await shell.input(
          process.platform === "win32"
            ? "$env:IORI_TEST_SHELL_STATE='recovery'; [Console]::WriteLine('SHELL_' + 'READY')\r"
            : "export IORI_TEST_SHELL_STATE=recovery; printf '%s%s\\n' 'SHELL_' 'READY'\r",
        );
        const before = await shell.output("SHELL_READY");
        stage("再開したCLIのSessionStartとStopがHostへ届く");
        const resumed = await client.events();
        await resumed.waitFor((event) => event.type === "snapshot");
        await resume();
        const { output } = await shell.waitFor(({ output }) =>
          /ACTOR_SHELL_STATE:[^\r\n]*\r?\n/u.test(output.slice(before.length)),
        );
        assert.equal(
          output.slice(before.length).includes("ACTOR_SHELL_STATE:recovery"),
          false,
        );
        const status = (state) =>
          resumed.waitFor(
            (event) =>
              event.type === "terminal.updated" &&
              event.terminal.id === terminal.id &&
              event.terminal.cliStatus?.state === state,
          );
        await status("idle");
        await shell.input(JSON.stringify({ id: "stop", hook: "Stop" }) + "\r");
        await status("done");
      }),
  );
}

test("既定のシェルで使える引用符を含む起動時の引数を保存できる", (t) =>
  runHostTest(t, async ({ client }) => {
    const { shells } = await client.request("terminal.list");
    const samples = {
      bash: "--x $'it\\'s'",
      zsh: "--x $'it\\'s'",
      "git-bash": "--x 'a'\\''b'",
      cmd: "--x it's",
      powershell: "--x 'it''s'",
      fish: "--x 'it\\'s'",
    };
    for (const { id } of shells) {
      const args = samples[id];
      if (!args) continue;
      await client.request("terminal.defaultShell.set", { shell: id });
      const saved = await client.request("cli.arguments.set", {
        cliId: "codex",
        arguments: args,
      });
      assert.equal(saved.arguments, args);
    }
  }));

test("閉じていない引用符を含む起動時の引数を保存しない", (t) =>
  runHostTest(t, async ({ client }) => {
    const { defaultShell } = await client.request("terminal.list");
    for (const args of defaultShell === "cmd"
      ? ['--name "open']
      : ['--name "open', "--name 'open"]) {
      await assert.rejects(
        client.request("cli.arguments.set", {
          cliId: "codex",
          arguments: args,
        }),
        /unclosed_quote/u,
      );
    }
    await client.request("cli.arguments.set", {
      cliId: "codex",
      arguments: '--name "two words"',
    });
  }));
