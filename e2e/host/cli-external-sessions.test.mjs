import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { devNull } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { piAgentDirectory } from "../../verification/cli/home.mjs";
import { linkGit, writeFakeCli } from "../../verification/host/environment.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import { stopTerminalDaemon } from "../../verification/terminal/daemon-process.mjs";

const sessionId = "claude-project";
const timestamp = 1_790_000_000; // Codex reports Unix seconds.

function cliEnvironment(root) {
  return {
    CLAUDE_CONFIG_DIR: join(root, "claude-home"),
    CODEX_HOME: join(root, "codex-home"),
  };
}

async function claudeSession(root, id, cwd, records, updatedAt) {
  const directory = join(
    cliEnvironment(root).CLAUDE_CONFIG_DIR,
    "projects",
    cwd.replace(/[^a-zA-Z0-9-]/gu, "-"),
  );
  await mkdir(directory, { recursive: true });
  const file = join(directory, id + ".jsonl");
  const rows = [{ type: "user", sessionId: id, cwd }, ...records];
  await writeFile(
    file,
    rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
  );
  await utimes(file, updatedAt, updatedAt);
}

async function prepareClaudeSessions(root) {
  const project = join(root, "project");
  await mkdir(project);
  await mkdir(cliEnvironment(root).CODEX_HOME);
  await claudeSession(
    root,
    sessionId,
    project,
    [{ type: "custom-title", customTitle: "Review Bearer secret-token-123" }],
    timestamp,
  );
  return cliEnvironment(root);
}

async function prepareClaude(root) {
  const environment = await prepareClaudeSessions(root);
  await writeFakeCli(
    join(root, "bin"),
    "claude",
    `import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("2.1.0 (Claude Code)");
} else if (process.stdin.isTTY && !args.includes("-p")) {
  const log = join(process.env.CLAUDE_CONFIG_DIR, "launches");
  await appendFile(log, "launch\\n");
  const count = (await readFile(log, "utf8")).trim().split("\\n").length;
  const resume = args.indexOf("--resume");
  console.log("CLAUDE_RUN_" + count + "=" + (resume < 0 ? "NEW" : args[resume + 1]) + ";");
  process.stdin.resume();
}
`,
  );
  return environment;
}

async function installCodex(root, threads) {
  await writeFakeCli(
    join(root, "bin"),
    "codex",
    `import { createInterface } from "node:readline";
if (process.argv[2] === "--version") {
  console.log("codex-cli 0.162.1");
} else if (process.argv[2] === "app-server") {
  const threads = ${JSON.stringify(threads)};
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method } = JSON.parse(line);
    if (id === undefined) continue;
    const result = method === "thread/list" ? { data: threads, nextCursor: null } : {};
    console.log(JSON.stringify({ id, result }));
  }
}
`,
  );
}

async function prepareProjects(dataRoot) {
  const environment = await prepareClaude(dataRoot);
  const project = join(dataRoot, "project");
  const linked = join(dataRoot, "linked");
  const removed = join(dataRoot, "removed");
  const other = join(dataRoot, "other");
  await mkdir(other);
  await linkGit(join(dataRoot, "bin"));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: project,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: devNull,
      },
    });
  git("init", "-b", "main");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.org",
    "commit",
    "--allow-empty",
    "-m",
    "initial",
  );
  git("worktree", "add", "-b", "linked", linked);
  await claudeSession(dataRoot, "deleted", removed, [], timestamp + 50);
  await claudeSession(
    dataRoot,
    "moved",
    removed,
    [{ relocatedCwd: linked }],
    timestamp + 30,
  );
  await installCodex(dataRoot, [
    {
      id: "temporary",
      cwd: project,
      updatedAt: timestamp + 60,
      ephemeral: true,
    },
    {
      id: "child",
      cwd: project,
      updatedAt: timestamp + 50,
      parentThreadId: "codex-project",
    },
    { id: "codex-project", cwd: project, updatedAt: timestamp + 40 },
    { id: "codex-other", cwd: other, updatedAt: timestamp + 20 },
  ]);
  return environment;
}

test("Claude Code・Codex の実在するフォルダーと会話を更新順に表示し、フォルダーで絞り込める", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      const project = join(dataRoot, "project");
      const linked = join(dataRoot, "linked");
      const other = join(dataRoot, "other");
      stage("CLI のフォルダー候補を選んでサイドバーへ追加する");
      const { folders } = await client.request("folders.suggestions");
      assert.deepEqual(
        folders.map(({ path }) => path),
        [project, linked, other],
      );
      assert.deepEqual(folders[0].cliIds.toSorted(), ["claude", "codex"]);
      assert.ok(!folders[0].inSidebar);
      await client.request("folders.open", { path: folders[0].path });
      const updated = await client.request("folders.suggestions");
      assert.equal(
        updated.folders.find(({ path }) => path === project)?.inSidebar,
        true,
      );

      stage(
        "移動後の会話と秘密を伏せたタイトルを確認し、開いたフォルダーで絞り込む",
      );
      const { sessions } = await client.request("cli.sessions.list");
      assert.deepEqual(
        sessions.map(({ cliId, sessionId, cwd }) => [cliId, sessionId, cwd]),
        [
          ["codex", "codex-project", project],
          ["claude", "moved", linked],
          ["codex", "codex-other", other],
          ["claude", sessionId, project],
        ],
      );
      assert.equal(sessions[0].updatedAt, (timestamp + 40) * 1000);
      assert.equal(
        sessions.find((row) => row.sessionId === sessionId).title,
        "Review Bearer [redacted]",
      );
      const filtered = await client.request("cli.sessions.list", {
        cwd: project,
      });
      assert.deepEqual(
        filtered.sessions.map((row) => row.sessionId),
        ["codex-project", sessionId],
      );
    },
    { prepareEnvironment: prepareProjects },
  ));

async function expectClaudeResume(client, terminalId, launchNumber) {
  const terminal = await client.terminal(terminalId);
  const prefix = `CLAUDE_RUN_${launchNumber}=`;
  const launch = new RegExp(prefix + "([^;]*);", "u");
  const output = await terminal.output(launch);
  assert.equal(output.match(launch)[1], sessionId);
}

test("外部の会話を同じ Terminal で開き、Host 再起動後もタブを開く前に再開できる", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, restart, stage }) => {
      const cwd = join(dataRoot, "project");
      const params = { cliId: "claude", sessionId, cwd };
      const session = async (client) => {
        const { sessions } = await client.request("cli.sessions.list", { cwd });
        return sessions.find(
          (row) => row.cliId === params.cliId && row.sessionId === sessionId,
        );
      };

      stage("会話を指定して起動し、同じ会話を選び直す");
      const { terminal } = await client.request("cli.launch", params);
      await expectClaudeResume(client, terminal.id, 1);
      assert.equal(
        await terminalTitle(client, terminal.id),
        "Review Bearer [redacted]",
      );
      assert.equal((await session(client)).openTerminalId, terminal.id);
      const again = await client.request("cli.launch", params);
      assert.equal(again.terminal.id, terminal.id);
      const { terminals } = await client.request("terminal.list");
      assert.deepEqual(
        terminals.map(({ id }) => id),
        [terminal.id],
      );

      stage("再開待ちの会話をタブを開く前に再開する");
      const restarted = await restart({
        whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
      });
      const pending = await session(restarted);
      assert.equal(pending.openTerminalId, terminal.id);
      assert.equal(pending.resumePending, true);
      const resumed = await restarted.request("cli.launch", params);
      assert.equal(resumed.terminal.id, terminal.id);
      await expectClaudeResume(restarted, terminal.id, 2);
      assert.equal(
        await terminalTitle(restarted, terminal.id),
        "Review Bearer [redacted]",
      );
    },
    { prepareEnvironment: prepareClaude },
  ));

async function installResumeCli(root, command, version, agent = "") {
  await writeFakeCli(
    join(root, "bin"),
    command,
    `import { appendFile, readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log(${JSON.stringify(version)});
} else if (process.stdin.isTTY) {
  const log = ${JSON.stringify(join(root, "launches.jsonl"))};
  await appendFile(log, JSON.stringify(args) + "\\n");
  const count = (await readFile(log, "utf8")).trim().split("\\n").length;
  console.log("RUN_" + count + "=" + args.join(" "));
  process.stdin.resume();
} else {
  ${agent}
}
`,
  );
}

async function expectResume(client, root, params, expected, count = 1) {
  const { terminal } = await client.request("cli.launch", params);
  const stream = await client.terminal(terminal.id);
  await stream.output(`RUN_${count}=`);
  const log = await readFile(join(root, "launches.jsonl"), "utf8");
  const args = JSON.parse(log.trim().split("\n")[count - 1]);
  const start = args.indexOf(expected[0]);
  assert.deepEqual(args.slice(start, start + expected.length), expected);
  return terminal.id;
}

async function terminalTitle(client, id) {
  return (await client.request("terminal.list")).terminals.find(
    (terminal) => terminal.id === id,
  )?.title;
}

async function expectHistory(client, cwd, cliId, conversations) {
  const { folders } = await client.request("folders.suggestions");
  assert.deepEqual(
    folders.map(({ path, cliIds }) => [path, cliIds]),
    [[cwd, [cliId]]],
  );
  const { sessions } = await client.request("cli.sessions.list", { cwd });
  assert.deepEqual(
    sessions.map(({ cliId, sessionId, title }) => [cliId, sessionId, title]),
    conversations.map(([id, title]) => [cliId, id, title]),
  );
}

const piHome = (root) => piAgentDirectory(join(root, "cli-home"));

test("Pi の最近の会話を履歴ファイルで開き、Host 再起動後も同じファイルで再開する", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, restart, stage }) => {
      const cwd = join(dataRoot, "project");
      await mkdir(cwd);
      const directory = join(piHome(dataRoot), "sessions", "--project--");
      await mkdir(directory, { recursive: true });
      const file = join(directory, "review.jsonl");
      const params = { cliId: "pi", sessionId: "pi-review", cwd };
      const title = "Release review";
      const rows = [
        { type: "session", version: 3, id: params.sessionId, cwd },
        {
          type: "message",
          message: { role: "user", content: "Check the changes" },
        },
        { type: "session_info", name: title },
      ];
      await writeFile(
        file,
        rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
      );
      stage("Pi のフォルダー候補と会話を取得して再開する");
      await expectHistory(client, cwd, "pi", [[params.sessionId, title]]);
      const args = ["--session", file];
      const id = await expectResume(client, dataRoot, params, args);
      assert.equal(await terminalTitle(client, id), title);

      stage("Terminal デーモンを停止し、Host の再起動後に再開待ちの会話を開く");
      const restarted = await restart({
        whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
      });
      const { sessions } = await restarted.request("cli.sessions.list", {
        cwd,
      });
      const pending = sessions.find(
        (row) => row.sessionId === params.sessionId,
      );
      assert.equal(pending.openTerminalId, id);
      assert.equal(pending.resumePending, true);
      assert.equal(
        await expectResume(restarted, dataRoot, params, args, 2),
        id,
      );
      assert.equal(await terminalTitle(restarted, id), title);
    },
    {
      async prepareEnvironment(root) {
        await installResumeCli(root, "pi", "1.7.0");
        return {
          PI_CODING_AGENT_DIR: piHome(root),
          PI_CODING_AGENT_SESSION_DIR: "",
        };
      },
    },
  ));

test("OpenCode 2 のローカルの親会話だけを表示して再開し、一覧取得後に削除した会話は起動しない", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      const cwd = join(dataRoot, "project");
      await mkdir(cwd);
      using db = new DatabaseSync(join(dataRoot, "opencode.db"));
      db.exec(`CREATE TABLE session_v2 (
        id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_updated INTEGER,
        time_created INTEGER, parent_id TEXT, time_archived INTEGER, workspace_id TEXT
      )`);
      db.prepare(
        `INSERT INTO session_v2 VALUES
        ('parent', ?, 'Search changes', 20, 10, NULL, NULL, NULL),
        ('stale', ?, 'Old task', 15, 10, NULL, NULL, NULL),
        ('child', ?, 'Child', 30, 10, 'parent', NULL, NULL),
        ('archived', ?, 'Archived', 40, 10, NULL, 50, NULL),
        ('remote', ?, 'Remote', 50, 10, NULL, NULL, 'workspace')
      `,
      ).run(cwd, cwd, cwd, cwd, cwd);

      stage("一覧からローカルの親会話を選んで再開する");
      await expectHistory(client, cwd, "opencode", [
        ["parent", "Search changes"],
        ["stale", "Old task"],
      ]);
      const openCodeId = await expectResume(
        client,
        dataRoot,
        { cliId: "opencode", cwd, sessionId: "parent" },
        ["--standalone", "--session", "parent"],
      );
      assert.equal(await terminalTitle(client, openCodeId), "Search changes");

      stage("未起動の会話を削除してから一覧にあった ID を指定する");
      db.exec("DELETE FROM session_v2 WHERE id = 'stale'");
      await assert.rejects(
        client.request("cli.launch", {
          cliId: "opencode",
          cwd,
          sessionId: "stale",
        }),
        /invalid_request/u,
      );
    },
    {
      async prepareEnvironment(root) {
        await installResumeCli(root, "opencode", "2.4.4");
        return { OPENCODE_DB: join(root, "opencode.db") };
      },
    },
  ));

test("Grok Build の最近の会話を再開でき、非表示中はフォルダー候補と会話の取得で Grok Build を起動しない", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage }) => {
      const cwd = join(dataRoot, "project");
      await mkdir(cwd);
      const cliId = "grok";
      const conversations = [["grok-review", "Review changes"]];
      stage("Grok Build のフォルダー候補と会話を取得する");
      await expectHistory(client, cwd, cliId, conversations);
      const log = join(dataRoot, "grok-agent.log");
      const before = await readFile(log, "utf8");

      stage("非表示中は一覧から除外し、ACP での問い合わせも行わない");
      await client.request("cli.hidden.set", { cliId, hidden: true });
      assert.deepEqual(
        (await client.request("folders.suggestions")).folders,
        [],
      );
      assert.deepEqual(
        (await client.request("cli.sessions.list", { cwd })).sessions,
        [],
      );
      assert.equal(await readFile(log, "utf8"), before);

      stage("再表示した会話を Grok Build で再開する");
      await client.request("cli.hidden.set", { cliId, hidden: false });
      await expectHistory(client, cwd, cliId, conversations);
      const grokId = await expectResume(
        client,
        dataRoot,
        { cliId, cwd, sessionId: "grok-review" },
        ["--resume", "grok-review"],
      );
      assert.equal(await terminalTitle(client, grokId), "Review changes");
    },
    {
      async prepareEnvironment(root) {
        const session = {
          sessionId: "grok-review",
          cwd: join(root, "project"),
          title: "Review changes",
          updatedAt: "2026-12-23T00:00:00Z",
        };
        await installResumeCli(
          root,
          "grok",
          "grok 2.0.15 [unified]",
          `if (args.join(" ") === "agent --no-leader stdio") {
    await appendFile(${JSON.stringify(join(root, "grok-agent.log"))}, "agent\\n");
    for await (const line of createInterface({ input: process.stdin })) {
      const { id, method } = JSON.parse(line);
      if (id === undefined) continue;
      const result = method === "initialize"
        ? { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { list: {} } } }
        : method === "session/list" ? { sessions: [${JSON.stringify(session)}] } : {};
      console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
    }
  }`,
        );
      },
    },
  ));

test("終了した子のClaude Codeの会話は外部会話に表示せず単独でも再開しない", (t) =>
  runHostTest(
    t,
    async ({ client, dataRoot, stage, restart }) => {
      const cwd = join(dataRoot, "project");
      const cli = await registerScriptedCli(client, dataRoot, {
        capturePrompts: true,
      });
      const candidate = {
        id: "parent",
        cli,
        model: "",
        tools: [],
        minimum: "",
      };
      const { saved } = await client.request("teams.create", {
        definition: {
          name: "Session team",
          description: "",
          instruction: "",
          parent: candidate,
          roles: [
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
                medium: [{ ...candidate, id: "worker-cli", cli: "claude" }],
              },
            },
          ],
        },
      });
      const { terminal } = await client.request("team.launch", {
        teamId: saved.id,
        cwd,
      });
      const parent = await client.terminal(terminal.id);
      await parent.output("ACTOR_PROMPT:");
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      stage("Claude Codeの子に委譲する");
      const { data } = await actorCommand(parent, "delegate", [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--title",
        "Check files",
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
      stage("台本CLIのセッションIDを取得する");
      const worker = await client.terminal(child.terminalId);
      const output = await worker.output(/RESPONSE_SESSION:[a-f0-9-]+\r?\n/u);
      stage("子の報告を親が受け入れる");
      await actorCommand(worker, "report", ["report", "--body", "Checked."]);
      const childSession = output.match(/RESPONSE_SESSION:([a-f0-9-]+)/u)[1];
      await claudeSession(dataRoot, childSession, cwd, [], timestamp + 10);
      await parent.output(/ACTOR_INPUT:.*reported\./u);
      await actorCommand(parent, "accept", [
        "finish",
        child.id,
        "--decision",
        "accept",
        "--reason",
        "Verified",
        "--worktree",
        "keep",
      ]);
      const { terminals } = await client.request("terminal.list");
      assert.ok(!terminals.some((item) => item.id === child.terminalId));
      stage("再起動後も同じフォルダーの外部会話だけを表示する");
      const restarted = await restart();
      const { sessions } = await restarted.request("cli.sessions.list", {
        cwd,
      });
      assert.deepEqual(
        sessions.map((item) => item.sessionId),
        [sessionId],
      );
      await assert.rejects(
        restarted.request("cli.launch", {
          cliId: "claude",
          sessionId: childSession,
          cwd,
        }),
        /invalid_request/u,
      );
    },
    {
      async prepareEnvironment(root) {
        const env = await prepareClaudeSessions(root);
        const script = new URL(
          "../../verification/host/response-cli.mjs",
          import.meta.url,
        );
        await writeFakeCli(
          join(root, "bin"),
          "claude",
          `if(process.argv.includes("--version")) console.log("2.1.0 (Claude Code)");
else if(process.stdin.isTTY && !process.argv.includes("-p")) await import(${JSON.stringify(script.href)});`,
        );
        return env;
      },
    },
  ));
