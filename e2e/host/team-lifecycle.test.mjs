import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { stopTerminalDaemon } from "../../apps/host/src/terminal/daemon/launch.ts";
import {
  linkGit,
  quoteShellWord,
  writeFakeCli,
} from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import { registerLifecycleCli } from "../../verification/host/lifecycle-definition.mjs";
import { registerResponseCli } from "../../verification/host/response-definition.mjs";

async function setup(
  client,
  dataRoot,
  actions,
  limit = "",
  cwd = dataRoot,
  parentCli,
) {
  const scripted = !!parentCli;
  parentCli ??= await registerLifecycleCli(client, dataRoot, "parent");
  const candidates = [];
  for (const action of actions) {
    const cli =
      action === "trust"
        ? "muse-code"
        : action === "response"
          ? await registerResponseCli(client, dataRoot)
          : await registerLifecycleCli(client, dataRoot, action);
    candidates.push({ id: action, cli, model: "", tools: [], minimum: "" });
  }
  const team = await client.request("teams.create", {
    definition: {
      name: "Lifecycle",
      description: "",
      instruction: "",
      parent: {
        id: "parent",
        cli: parentCli,
        model: "",
        tools: [],
        minimum: "",
      },
      roles: [
        {
          id: "worker",
          name: "Worker",
          when: "",
          limit,
          reuse: true,
          split: false,
          instruction: "",
          request: "",
          report: "",
          candidates: { high: [], low: [], medium: candidates },
        },
      ],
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
    cwd,
  });
  const parent = await client.terminal(terminal.id);
  if (scripted) {
    const startup = await parent.output(/ACTOR_READY|NO_READY_SCREEN/u);
    if (startup.includes("ACTOR_READY")) {
      await parent.input("ENABLE_PASTE\r");
      await parent.output('ACTOR_INPUT:"ENABLE_PASTE"');
    }
  } else {
    await parent.output("LIFECYCLE_READY:startup");
    await parent.output("LIFECYCLE_PARENT_INPUT:");
  }
  return { parent, parentId: terminal.id, events };
}

test("追加したリポジトリのworktreeだけチーム起動時に信頼を渡す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await linkGit(join(dataRoot, "bin"));
    const repositories = [join(dataRoot, "trusted"), join(dataRoot, "other")];
    for (const root of repositories) {
      await mkdir(root);
      const git = (...args) => execFileSync("git", ["-C", root, ...args]);
      git("init", "-b", "main");
      git("config", "user.name", "Worktree E2E");
      git("config", "user.email", "worktree@localhost");
      await writeFile(join(root, "source.txt"), "initial");
      git("add", ".");
      git("commit", "-m", "initial");
    }
    const script = join(dataRoot, "trust-cli.mjs");
    await writeFile(
      script,
      'console.log("TRUST_ARGS:" + JSON.stringify(process.argv.slice(2))); process.stdin.resume();',
    );
    await client.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "muse-code",
        name: "Muse Code",
        command: { shell: `'${process.execPath}' '${script}'` },
      }),
    });
    await client.request("folders.open", { path: repositories[0] });
    const context = await setup(
      client,
      dataRoot,
      ["trust"],
      "",
      repositories[0],
    );
    for (const [id, repo, trusted] of [
      ["added", repositories[0], true],
      ["other", repositories[1], false],
    ]) {
      const result = await actorCommand(context.parent, id, [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "low",
        "--title",
        id,
        "--worktree",
        "new",
        "--repo",
        repo,
        "--body",
        "Do the work.",
      ]);
      const child = await childTerminal(client, context, result.data.child);
      const output = await child.output(/TRUST_ARGS:.+\r?\n/u);
      const args = JSON.parse(output.match(/TRUST_ARGS:(.+)\r?\n/u)[1]);
      assert.equal(args.includes("--trust-workspace"), trusted);
    }
    const { terminal } = await client.request("cli.launch", {
      cliId: "muse-code",
      cwd: repositories[0],
    });
    const output = await (
      await client.terminal(terminal.id)
    ).output(/TRUST_ARGS:.+\r?\n/u);
    assert.equal(
      JSON.parse(output.match(/TRUST_ARGS:(.+)\r?\n/u)[1]).includes(
        "--trust-workspace",
      ),
      false,
    );
    await client.request("folders.sidebar.remove", { path: repositories[0] });
    const nestedRepository = join(dataRoot, "nested");
    const nestedFolder = join(nestedRepository, "docs");
    await mkdir(nestedFolder, { recursive: true });
    const openedFolder = await client.request("folders.open", {
      path: nestedFolder,
    });
    assert.equal(openedFolder.folder.workspacePath, nestedFolder);
    const sidebar = await client.request("folders.history", {});
    assert.deepEqual(
      sidebar.folders
        .filter((folder) => folder.inSidebar)
        .map((folder) => folder.workspacePath),
      [nestedFolder],
    );
    const nestedGit = (...args) =>
      execFileSync("git", ["-C", nestedRepository, ...args]);
    nestedGit("init", "-b", "main");
    nestedGit("config", "user.name", "Worktree E2E");
    nestedGit("config", "user.email", "worktree@localhost");
    await writeFile(join(nestedRepository, "source.txt"), "nested repository");
    nestedGit("add", ".");
    nestedGit("commit", "-m", "initial");
    const nestedResult = await actorCommand(context.parent, "nested-folder", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Nested folder",
      "--worktree",
      "new",
      "--repo",
      nestedRepository,
      "--body",
      "Do the work.",
    ]);
    const nestedChild = await childTerminal(
      client,
      context,
      nestedResult.data.child,
    );
    const nestedOutput = await nestedChild.output(/TRUST_ARGS:.+\r?\n/u);
    assert.equal(
      JSON.parse(nestedOutput.match(/TRUST_ARGS:(.+)\r?\n/u)[1]).includes(
        "--trust-workspace",
      ),
      false,
    );
  }));

test("別のリポジトリへの委譲は指定先にworktreeを作る", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await linkGit(join(dataRoot, "bin"));
    const repositories = [join(dataRoot, "first"), join(dataRoot, "second")];
    for (const [index, root] of repositories.entries()) {
      await mkdir(root);
      const git = (...args) =>
        execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
      git("init", "-b", "main");
      git("config", "user.name", "Worktree E2E");
      git("config", "user.email", "worktree@localhost");
      await writeFile(join(root, "source.txt"), `repository ${index + 1}`);
      git("add", ".");
      git("commit", "-m", "initial");
    }
    const context = await setup(
      client,
      dataRoot,
      ["report-later"],
      "",
      repositories[0],
    );
    const result = await actorCommand(context.parent, "other-repository", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Other repository",
      "--worktree",
      "new",
      "--repo",
      repositories[1],
      "--body",
      "Do the work.",
    ]);
    const started = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === result.data.child &&
        event.child.terminalId,
    );
    const child = await client.terminal(started.child.terminalId);
    await child.output("LIFECYCLE_WORKING");
    const cwd = started.child.cwd;
    assert.ok(cwd);
    assert.equal(
      await readFile(join(cwd, "source.txt"), "utf8"),
      "repository 2",
    );
    const main = execFileSync(
      "git",
      ["-C", cwd, "rev-parse", "--git-common-dir"],
      { encoding: "utf8" },
    ).trim();
    assert.equal(resolve(main), join(repositories[1], ".git"));
  }));

test("委譲時の最初のterminal.createdと再開時のterminal.updatedに子の識別が入る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["report-later"]);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("新規委譲時の最初のterminal.createdに子のIDが入る");
    const task = await delegate(context, "identified");
    const started = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === task.child &&
        event.child.terminalId,
    );
    const terminalId = started.child.terminalId;
    const created = events.values.find(
      (event) =>
        event.type === "terminal.created" && event.terminal.id === terminalId,
    );
    assert.ok(created, "子のterminal.createdがある");
    assert.equal(created.terminal.teamChild, task.child);
    const child = await client.terminal(terminalId);
    await child.output("LIFECYCLE_WORKING");

    stage("停止後にsendで再開したときのterminal.updatedにも子のIDが入る");
    await actorCommand(context.parent, "stop", ["stop", task.child]);
    const resumedEvents = await client.events();
    await resumedEvents.waitFor((event) => event.type === "snapshot");
    await actorCommand(context.parent, "resume", [
      "send",
      task.child,
      "--kind",
      "request",
      "--body",
      "Resume the work.",
    ]);
    await resumedEvents.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === task.child &&
        event.child.state === "running",
    );
    const updates = resumedEvents.values.filter(
      (event) =>
        event.type === "terminal.updated" && event.terminal.id === terminalId,
    );
    assert.ok(updates.length > 0, "再開時のterminal.updatedがある");
    for (const update of updates)
      assert.equal(update.terminal.teamChild, task.child);
  }));

test("子のworktree作成中は独立したworktreeを公開せず、保存後に公開する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    await linkGit(join(dataRoot, "bin"));
    const repo = join(dataRoot, "repo");
    const existing = join(dataRoot, "existing");
    await mkdir(repo);
    const git = (...args) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Worktree E2E");
    git("config", "user.email", "worktree@localhost");
    await writeFile(join(repo, "source.txt"), "initial");
    git("add", ".");
    git("commit", "-m", "initial");
    git("worktree", "add", "-b", "existing", existing);
    const watcherEvents = await client.events();
    await watcherEvents.waitFor((event) => event.type === "snapshot");
    await client.request("folders.open", { path: repo });
    // 既存worktreeの比較結果が届いた時点で監視の開始が終わっている。
    await watcherEvents.waitFor(
      (event) =>
        event.type === "worktrees.changed" &&
        event.worktrees.length === 2 &&
        event.worktrees.some(
          (worktree) => !worktree.primary && worktree.merged !== undefined,
        ),
    );
    const context = await setup(client, dataRoot, ["report-later"], "", repo);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    let socket;
    try {
      await writeFile(
        join(repo, ".git", "hooks", "post-checkout"),
        `#!${process.execPath}
require("node:net").connect(${server.address().port}, "127.0.0.1").resume();
`,
        { mode: 0o755 },
      );
      const connected = once(server, "connection", { signal: t.signal });
      stage(
        "子のworktree作成中に監視の走査が届いても新しいworktreeを一覧へ出さない",
      );
      const task = await delegate(context, "created", "Do the work.", "new");
      [socket] = await connected;
      t.signal.addEventListener("abort", () => socket.destroy(), {
        once: true,
      });
      const visible = await events.waitFor(
        (event) => event.type === "worktrees.changed",
      );
      assert.deepEqual(
        visible.worktrees.map((worktree) => worktree.path).sort(),
        [existing, repo].sort(),
      );
      socket.end();
      const saved = await events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === task.child &&
          event.child.cwd !== undefined,
      );
      const cwd = saved.child.cwd;
      assert.ok(cwd);
      const beforeSave = events.values.slice(0, events.values.indexOf(saved));
      assert.equal(
        beforeSave.some(
          (event) =>
            event.type === "worktrees.changed" &&
            event.worktrees.some((worktree) => worktree.path === cwd),
        ),
        false,
        "子の保存前に新しいworktreeを一覧へ出さない",
      );
      await events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === task.child &&
          event.child.terminalId !== undefined,
      );
      assert.equal(
        events.values.some(
          (event) =>
            event.type === "worktrees.changed" &&
            event.worktrees.some((worktree) => worktree.path === cwd),
        ),
        true,
        "保存後に新しいworktreeを一覧へ出す",
      );
    } finally {
      socket?.end();
      server.close();
    }
  }));

test("委譲で子のために作成したworktreeだけをteams.childrenで区別できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await linkGit(join(dataRoot, "bin"));
    const root = join(dataRoot, "repo");
    const feature = join(dataRoot, "feature");
    const existing = join(dataRoot, "existing");
    await mkdir(root);
    const git = (...args) =>
      execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git(
      "-c",
      "user.name=Worktree E2E",
      "-c",
      "user.email=worktree@localhost",
      "commit",
      "--allow-empty",
      "-m",
      "initial",
    );
    git("worktree", "add", "-b", "feature", feature);
    git("worktree", "add", "-b", "existing", existing);

    const context = await setup(
      client,
      dataRoot,
      ["report-later"],
      "",
      feature,
    );
    const delegations = [];
    for (const worktree of ["new", "main", "existing"]) {
      const { child } = await delegate(
        context,
        worktree,
        "Do the work.",
        worktree,
      );
      await childTerminal(client, context, child);
      delegations.push({ worktree, child });
    }

    const { children } = await client.request("teams.children", {
      cwd: feature,
    });
    assert.deepEqual(
      Object.fromEntries(
        delegations.map(({ worktree, child }) => [
          worktree,
          children.find((entry) => entry.id === child)?.createdWorktree,
        ]),
      ),
      { new: true, main: false, existing: false },
    );
  }));

test("子のworktree作成中にも別の子が親のフォルダーで起動する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    await linkGit(join(dataRoot, "bin"));
    const repo = join(dataRoot, "repo");
    await mkdir(repo);
    const git = (...args) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git(
      "-c",
      "user.name=Worktree E2E",
      "-c",
      "user.email=worktree@localhost",
      "commit",
      "--allow-empty",
      "-m",
      "initial",
    );
    const context = await setup(client, dataRoot, ["report-later"], "", repo);
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      await writeFile(
        join(repo, ".git", "hooks", "post-checkout"),
        `#!${process.execPath}
require("node:net").connect(${server.address().port}, "127.0.0.1").resume();
`,
        { mode: 0o755 },
      );
      const connected = once(server, "connection", { signal: t.signal });
      const slow = await delegate(
        context,
        "slow",
        "Check the worktree.",
        "new",
      );
      const [socket] = await connected;
      t.signal.addEventListener("abort", () => socket.destroy(), {
        once: true,
      });
      try {
        stage("Git のフックが終了する前に別の子が最初の依頼を受け取る");
        const fast = await delegate(context, "fast");
        const child = await childTerminal(client, context, fast.child);
        await child.output("LIFECYCLE_WORKING");
      } finally {
        socket.end();
      }
      await (
        await childTerminal(client, context, slow.child)
      ).output("LIFECYCLE_WORKING");
    } finally {
      server.close();
    }
  }));

test("存在しないworktree名での委譲は使えるフォルダー名を示す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await linkGit(join(dataRoot, "bin"));
    const root = join(dataRoot, "repo");
    await mkdir(root);
    const git = (...args) =>
      execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Worktree E2E");
    git("config", "user.email", "worktree@localhost");
    await writeFile(join(root, "source.txt"), "hello");
    git("add", ".");
    git("commit", "-m", "initial");
    git("worktree", "add", "-b", "alpha", join(dataRoot, "wt-alpha"));
    const context = await setup(client, dataRoot, ["report-later"], "", root);
    const result = await actorCommand(context.parent, "missing-worktree", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Missing worktree",
      "--worktree",
      "no-such-wt",
      "--body",
      "Do the work.",
    ]);
    const failed = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === result.data.child &&
        event.child.state !== "waiting" &&
        event.child.state !== "starting" &&
        event.child.state !== "queued",
    );
    // The failure notice is still being typed into the parent; wait until it
    // is submitted so the next command does not join the same line.
    await context.parent.output("wt-alpha");
    const tasksResult = await actorCommand(context.parent, "tasks-failed", [
      "tasks",
    ]);
    assert.match(JSON.stringify({ failed, tasksResult }), /wt-alpha/);
  }));
async function delegate(
  context,
  id,
  body = "Do the work.",
  worktree = "parent",
) {
  const result = await actorCommand(context.parent, id, [
    "delegate",
    "--role",
    "Worker",
    "--difficulty",
    "low",
    "--title",
    id,
    "--worktree",
    worktree,
    "--body",
    body,
  ]);
  return result.data;
}
async function childTerminal(client, context, id) {
  const event = await context.events.waitFor(
    (e) =>
      e.type === "teams.child.updated" &&
      e.child.id === id &&
      e.child.terminalId,
  );
  return client.terminal(event.child.terminalId);
}

test("指示ファイルの引数の無い CLI の子は、最初の文で指示ファイルと依頼を受け取る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["capture-initial"]);
    stage("指示ファイルの引数が無いCLIへ委譲する");
    const task = await delegate(context, "initial", "Do the delegated work.");
    const child = await childTerminal(client, context, task.child);
    const { output } = await child.waitFor(({ output }) =>
      /LIFECYCLE_INITIAL:("[^\r\n]+")\r?\n/u.test(output),
    );
    const initial = JSON.parse(
      output.match(/LIFECYCLE_INITIAL:("[^\r\n]+")\r?\n/u)[1],
    );
    const match = initial.match(
      /^Read (.+) and follow its instructions\. Then open the file (.+) with your file-reading tool \(it is a normal file, not an iori command\) and follow the delegated request\.$/u,
    );
    assert.ok(match, `子の最初の文: ${initial}`);
    assert.match(await readFile(match[1], "utf8"), /iori report/u);
    assert.match(await readFile(match[2], "utf8"), /Do the delegated work\./u);
  }));

test("受け入れた子を一覧とデーモンから回収し、親とRecordsから最後の画面を読める", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const context = await setup(client, dataRoot, ["response"]);
    const task = await delegate(context, "review", "AUTO_REPORT_COMPLETED");
    const worker = await childTerminal(client, context, task.child);
    await worker.output("RESPONSE_TURN_DONE:1");
    const { child } = await context.events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === task.child &&
        e.child.state === "reported",
    );
    await context.parent.output(/LIFECYCLE_PARENT_INPUT:.*reported\./u);
    await actorCommand(context.parent, "accept", [
      "finish",
      task.child,
      "--decision",
      "accept",
      "--reason",
      "Verified",
      "--worktree",
      "keep",
    ]);
    const { terminals } = await client.request("terminal.list");
    assert.deepEqual(
      terminals.map((item) => item.id),
      [context.parentId],
    );
    const screen = await actorCommand(context.parent, "screen", [
      "screen",
      task.child,
    ]);
    assert.ok(
      screen.data.lines.some((line) => line.includes("RESPONSE_TURN_DONE:1")),
    );

    stage("検証用デーモンの終了時に返る画面には親だけが残る");
    let screens;
    const restarted = await restart({
      whileStopped: async () => {
        screens = await stopTerminalDaemon(join(dataRoot, "iori-host"));
      },
    });
    assert.deepEqual(
      screens.map((item) => item.id),
      [context.parentId],
    );
    stage("再起動後もRecordsからCLIの表示名と最後の画面を確認する");
    const { tasks } = await restarted.request("teams.records");
    const record = tasks.find((item) => item.id === task.task);
    assert.equal(record.agents[0].candidate.cliName, "Response CLI");
    const history = await restarted.request("teams.task.history", {
      taskId: record.id,
    });
    assert.equal(history.childTerminalId, child.terminalId);
    assert.equal(history.childScreenArchived, true);
    const saved = await restarted.request("terminal.finalScreen", {
      terminalId: history.childTerminalId,
    });
    assert.match(saved.snapshotAnsi, /RESPONSE_TURN_DONE:1/u);
  }));

test("親を閉じる確認中に子が増えたら再確認し、全員の停止後もRecordsと画面が残る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["report-later"]);
    const start = async (name) => {
      const task = await delegate(context, name);
      const child = await childTerminal(client, context, task.child);
      await child.output("LIFECYCLE_WORKING");
      return task;
    };
    const close = (confirmedIds) =>
      client.request("terminal.close", {
        terminalId: context.parentId,
        confirm: !!confirmedIds,
        confirmedIds,
      });
    const first = await start("first");
    const initial = await close();
    assert.equal(initial.confirmationRequired, true);
    assert.equal(initial.isTeamParent, true);
    assert.deepEqual(
      initial.workingChildren.map((item) => item.id),
      [first.child],
    );
    const next = await start("second");
    const updated = await close(initial.workingChildren.map((item) => item.id));
    assert.equal(updated.confirmationRequired, true);
    const ids = updated.workingChildren.map((item) => item.id);
    assert.deepEqual(ids, [first.child, next.child]);
    const { children } = await client.request("teams.children");
    assert.deepEqual(children.map((child) => child.id).sort(), [...ids].sort());
    for (const child of children) assert.equal(child.state, "running");

    stage("両方の子の停止を知らせてから最後の画面を公開する");
    assert.deepEqual(await close(ids), { terminalId: context.parentId });
    const { events } = context;
    const archived = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.finalScreenAvailable,
    );
    const stopped = events.values
      .slice(0, events.values.indexOf(archived))
      .filter(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.state === "stopped",
      );
    for (const id of ids)
      assert.ok(stopped.some(({ child }) => child.id === id));
    assert.deepEqual((await client.request("terminal.list")).terminals, []);
    const { tasks } = await client.request("teams.records");
    for (const task of [first, next]) {
      const record = tasks.find((item) => item.id === task.task);
      assert.equal(record.parentTerminalId, undefined);
      const history = await client.request("teams.task.history", {
        taskId: record.id,
      });
      assert.equal(history.childScreenArchived, true);
      const screen = await client.request("terminal.finalScreen", {
        terminalId: history.childTerminalId,
      });
      assert.match(screen.snapshotAnsi, /LIFECYCLE_WORKING/u);
    }
  }));

test("親の停止で上限待ちの子から待機情報が消える", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const context = await setup(client, dataRoot, ["report-later"], "1");
    const first = await delegate(context, "first", "AUTO_REPORT_COMPLETED");
    const child = await childTerminal(client, context, first.child);
    await child.output("LIFECYCLE_WORKING");
    const queued = await delegate(context, "queued");
    assert.equal(queued.waiting, "capacity");
    await actorCommand(context.parent, "stop", ["stop", queued.child]);
    const tasks = await actorCommand(context.parent, "tasks", ["tasks"]);
    const stopped = tasks.data.children.find(
      (entry) => entry.child === queued.child,
    );
    assert.equal(stopped.state, "stopped");
    assert.equal(stopped.stoppedBy, "parent");
    assert.equal(stopped.waiting, undefined);
    assert.equal(stopped.waitingReasons, undefined);
  }));

test("親が終了すると上限待ちを取り消し、動いている子は続く", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["report-later"], "1");
    stage("動作中の子と上限待ちの子を作る");
    const first = await delegate(context, "first", "AUTO_REPORT_COMPLETED");
    const child = await childTerminal(client, context, first.child);
    await child.output("LIFECYCLE_WORKING");
    const second = await delegate(context, "second");
    assert.equal(second.waiting, "capacity");
    stage("親CLIを終了し未起動の子が停止する");
    await context.parent.input("EXIT_NOW\r");
    await context.events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === second.child &&
        e.child.state === "stopped" &&
        e.child.stoppedBy === "parent_exit",
    );
    stage("動作中の子は報告できる");
    await writeFile(join(dataRoot, "release"), "done");
    await context.events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "reported",
    );
  }));

async function noticeTeam(client, dataRoot, readiness = "hook") {
  const promptArgument = readiness !== "hook";
  const cli = await registerScriptedCli(client, dataRoot, {
    resumable: true,
    waiting: true,
    capturePrompts: true,
    promptArgument,
    noReady: promptArgument,
  });
  const definition = JSON.parse(
    await readFile(
      join(dataRoot, "iori-host", "cli-definitions", cli, "definition.json"),
      "utf8",
    ),
  );
  // The parent can exit while waiting for approval and signal input readiness
  // separately from SessionStart on resume.
  const actor = join(dataRoot, "parent.mjs");
  const scripted = new URL(
    "../../verification/host/scripted-cli.mjs",
    import.meta.url,
  );
  await writeFile(
    actor,
    `
    import { connect } from "node:net";
    import { setTimeout as delay } from "node:timers/promises";
    if (process.argv.includes("--no-ready") && !process.argv.includes("--prompt")) {
      process.stdin.setRawMode(true);
      const earlyInput = () => console.log("EARLY_INPUT");
      process.stdin.on("data", earlyInput);
      console.log("Loading...");
      await delay(1500);
      process.stdin.pause();
      process.stdin.off("data", earlyInput);
      console.log("PARENT_RESUMED");
      if (${readiness === "paste"}) process.stdout.write("\\x1b[?2004h");
    }
    process.stdin.on("data", chunk => {
      const exitPort = /^EXIT_ON_CLOSE:(\\d+)/.exec(chunk.toString());
      if (exitPort) connect(Number(exitPort[1]), "127.0.0.1").on("end", () => process.exit(0));
      if (chunk.toString().trim() === "EXIT_NOW") process.exit(0);
      if (chunk.toString().trim() === "ENABLE_PASTE") process.stdout.write("\\x1b[?2004h");
    });
    if (process.argv.includes("--resume")) console.log("PARENT_RESUMED");
    await import(${JSON.stringify(scripted.href)});
  `,
  );
  definition.command.shell = [
    process.execPath,
    actor,
    "--capture-prompts",
    ...(promptArgument ? ["--no-ready"] : []),
  ]
    .map(quoteShellWord)
    .join(" ");
  if (!promptArgument) definition.launch.initialPrompt = { mode: "paste" };
  await client.request("cli.definition.save", {
    definition: JSON.stringify(definition),
  });
  return setup(client, dataRoot, ["response"], "", dataRoot, cli);
}

async function antigravityTeam(
  client,
  dataRoot,
  { login = false, osc = true } = {},
) {
  const scripted = new URL(
    "../../verification/host/scripted-cli.mjs",
    import.meta.url,
  );
  const hooks = new URL(
    "../../verification/host/send-hook.mjs",
    import.meta.url,
  );
  await writeFakeCli(
    join(dataRoot, "bin"),
    "agy",
    `
    if (process.argv.includes("--version") || process.argv.includes("models")) {
      console.log("agy 1.0.0");
      process.exit(0);
    }
    const index = process.argv.indexOf("--conversation");
    const idle = ${osc} ? "\\x1b]7501;state=idle:app=antigravity\\x07" : "";
    if (index === -1) {
      const { hook } = await import(${JSON.stringify(hooks.href)});
      await hook("SessionStart", { conversationId: "parent-session" });
    } else {
      console.log("RESUMED:" + process.argv[index + 1]);
      process.stdout.write("\\x1b[?2004h");
      if (${login}) {
        process.stdin.setRawMode(true);
        console.log("\\x1b]7501;state=blocked:kind=auth\\x07Select login method:");
        let answer = "";
        for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
          answer += chunk;
          if (answer.endsWith("1\\r")) break;
        }
        console.log("LOGIN_INPUT:" + JSON.stringify(answer));
      }
      process.stdout.write(idle);
    }
    process.stdin.on("data", chunk => {
      if (chunk.toString() === "\\x1b[I") console.log("\\x1b[?2004h" + idle + "PASTE_READY");
      if (chunk.toString().trim() === "APPROVAL")
        process.stdout.write("\\x1b]7501;state=blocked:kind=permission:app=antigravity\\x07");
    });
    process.argv.push("--no-ready", "--capture-prompts");
    await import(${JSON.stringify(scripted.href)});
    `,
  );
  return setup(client, dataRoot, ["response"], "", dataRoot, "antigravity");
}

async function noticeWorker(client, context, title) {
  const { child } = await delegate(context, title, "AUTO_INTERRUPT");
  const terminal = await childTerminal(client, context, child);
  await terminal.output("RESPONSE_ACTIVE");
  return { child, terminal };
}

async function waitForApproval(parent, id) {
  await parent.input(
    JSON.stringify({
      id,
      hook: "PermissionRequest",
      payload: { tool_name: "Bash" },
    }) + "\r",
  );
  await parent.output(`ACTOR_HOOK:${id}`);
}

async function exitParent(client, context) {
  const events = await client.events();
  await events.waitFor((e) => e.type === "snapshot");
  await context.parent.input("EXIT_NOW\r");
  await events.waitFor(
    (e) =>
      e.type === "terminal.updated" &&
      e.terminal.id === context.parentId &&
      e.terminal.cliResumePending,
  );
}

async function resumeParent(client, terminalId) {
  await client.request("cli.resume", { terminalId });
  const parent = await client.terminal(terminalId);
  await parent.output(/PARENT_RESUMED[\s\S]*ACTOR_READY/u);
  return parent;
}

async function assertSingleNotice(parent, result) {
  const output = await parent.output(`ACTOR_RESULT:${result}:`);
  assert.equal(
    output
      .split("PARENT_RESUMED")
      .at(-1)
      .match(/ACTOR_INPUT:.*\[iori\]/gu)?.length,
    1,
  );
}

test("親の停止中の報告と質問を再開時に一度だけまとめ、配送済みと旧形式の知らせを除く", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const context = await noticeTeam(client, dataRoot);
    const first = await noticeWorker(client, context, "first");
    const second = await noticeWorker(client, context, "second");
    const delivered = await noticeWorker(client, context, "delivered");
    const legacy = await noticeWorker(client, context, "legacy");
    await actorCommand(delivered.terminal, "before", [
      "report",
      "--body",
      "Already delivered.",
    ]);
    await context.parent.output(/ACTOR_INPUT:.*delivered.*reported/u);
    stage("親CLIを終了後に子が報告と質問を送る");
    await exitParent(client, context);
    await actorCommand(first.terminal, "report", [
      "report",
      "--body",
      "Completed the work.",
    ]);
    await actorCommand(second.terminal, "ask", [
      "ask",
      "--body",
      "May I finish?",
    ]);
    stage("未配送の記録だけがある旧形式の子を加え、Hostを再起動する");
    const restarted = await restart({
      whileStopped() {
        const db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
        try {
          db.prepare(
            "UPDATE team_children SET value_json = json_set(value_json, '$.parentNoticePending', json('true')) WHERE id = ?",
          ).run(legacy.child);
        } finally {
          db.close();
        }
      },
    });
    stage("再開した親が未確認の子2件の知らせを1行で受け取る");
    const parent = await resumeParent(restarted, context.parentId);
    await parent.input("ENABLE_PASTE\r");
    stage("2件のまとめ通知の受信");
    await parent.output(
      /ACTOR_INPUT:.*\[iori\] 2 children have pending updates\. Run iori tasks and iori read to check\./u,
    );
    const tasks = await actorCommand(parent, "tasks", ["tasks"]);
    assert.deepEqual(
      tasks.data.children
        .filter((c) => c.parentNoticePending)
        .map((c) => c.child),
      [legacy.child],
    );
    const report = await actorCommand(parent, "read", ["read", first.child]);
    assert.match(JSON.stringify(report), /Completed the work\./u);
    const question = await actorCommand(parent, "question", [
      "read",
      second.child,
    ]);
    assert.match(JSON.stringify(question), /May I finish\?/u);
    await delegate({ ...context, parent }, "after-resume", "AUTO_INTERRUPT");
    const acknowledged = await actorCommand(parent, "acknowledged", ["tasks"]);
    assert.ok(acknowledged.data.children.every((c) => !c.parentNoticePending));
    await assertSingleNotice(parent, "acknowledged");
  }));

for (const { title, recovery, readiness } of [
  { title: "新しいPTY", recovery: false, readiness: "paste" },
  { title: "復旧シェル", recovery: true, readiness: "paste" },
  { title: "準備完了の合図なし", recovery: false, readiness: "none" },
]) {
  test(`起動通知のない親の再開時は貼り付けが可能になるまで知らせを保留する（${title}）`, (t) =>
    runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
      const context = await noticeTeam(client, dataRoot, readiness);
      const terminalId = context.parentId;
      if (recovery) {
        stage("復旧シェルで親を起動する");
        client = await restart({
          whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
        });
        context.parent = await client.terminal(terminalId);
        await client.request("cli.resume", { terminalId });
        await context.parent.output(/PARENT_RESUMED[\s\S]*NO_READY_SCREEN/u);
        context.events = await client.events();
        await context.events.waitFor((e) => e.type === "snapshot");
      }
      const worker = await noticeWorker(client, context, "first");
      await exitParent(client, context);
      await actorCommand(worker.terminal, "report", [
        "report",
        "--body",
        "Done.",
      ]);
      stage(
        "最初の依頼を引数で受け取る親を再開し、起動画面と入力の順序を確認する",
      );
      const before = recovery ? context.parent.values.at(-1).output : "";
      await client.request("cli.resume", { terminalId });
      const parent = recovery
        ? context.parent
        : await client.terminal(terminalId);
      const { output } = await parent.waitFor(({ output }) =>
        /Loading\.\.\.[\s\S]*PARENT_RESUMED[\s\S]*NO_READY_SCREEN/u.test(
          output.slice(before.length),
        ),
      );
      assert.doesNotMatch(
        output.slice(before.length, output.lastIndexOf("NO_READY_SCREEN")),
        /EARLY_INPUT|pending updates/u,
      );
      if (readiness === "paste") {
        await parent.output(
          /ACTOR_INPUT:.*\[iori\] 1 child has pending updates\./u,
        );
      }
      const tasks = await actorCommand(parent, "tasks", ["tasks"]);
      assert.equal(
        tasks.data.children[0].parentNoticePending,
        readiness === "paste" ? undefined : true,
      );
      if (readiness === "paste") await assertSingleNotice(parent, "tasks");
    }));
}

test("Hostの停止中に親がシェルに戻っても再開時に未配送の報告が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const context = await noticeTeam(client, dataRoot);
    stage("復旧したシェルで親を再開し、承認待ち中に子が報告する");
    client = await restart({
      whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
    });
    const parent = await client.terminal(context.parentId);
    await client.request("cli.resume", { terminalId: context.parentId });
    await parent.output(/PARENT_RESUMED[\s\S]*ACTOR_READY/u);
    const events = await client.events();
    await events.waitFor((e) => e.type === "snapshot");
    const worker = await noticeWorker(client, { parent, events }, "first");
    await waitForApproval(parent, "before");
    await actorCommand(worker.terminal, "report", [
      "report",
      "--body",
      "Done.",
    ]);
    stage("Hostだけを停止してから親CLIを終了する");
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const connected = once(server, "connection", { signal: t.signal });
    await parent.input(`EXIT_ON_CLOSE:${server.address().port}\r`);
    const [socket] = await connected;
    t.after(() => socket.destroy());
    const restarted = await restart({
      whileStopped: async () => {
        socket.end();
        await once(socket, "close");
      },
    });
    stage("親を再開して未配送だった報告の知らせを受け取る");
    const resumed = await restarted.terminal(context.parentId);
    const before = await resumed.output("");
    await restarted.request("cli.resume", { terminalId: context.parentId });
    await resumed.waitFor(({ output }) =>
      output.slice(before.length).includes("ACTOR_READY"),
    );
    await resumed.input("ENABLE_PASTE\r");
    await resumed.output(
      /ACTOR_INPUT:.*\[iori\] 1 child has pending updates\./u,
    );
    const tasks = await actorCommand(resumed, "tasks", ["tasks"]);
    assert.equal(tasks.data.children[0].parentNoticePending, undefined);
  }));

test("親の承認待ち中にHostを再起動しても報告が届くと未配送の記録が消える", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const context = await noticeTeam(client, dataRoot);
    const worker = await noticeWorker(client, context, "first");
    await waitForApproval(context.parent, "before");
    await actorCommand(worker.terminal, "report", [
      "report",
      "--body",
      "Done.",
    ]);
    stage("デーモンを残してHostを再起動し、親の承認待ちを解除する");
    const parent = await (await restart()).terminal(context.parentId);
    await parent.input('{"id":"approved","hook":"UserPromptSubmit"}\r');
    await parent.output(/ACTOR_INPUT:.*first.*reported/u);
    const tasks = await actorCommand(parent, "tasks", ["tasks"]);
    assert.equal(tasks.data.children[0].parentNoticePending, undefined);
  }));

test("デーモン停止後に親を再開すると書き込み前の報告だけを一度知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const context = await noticeTeam(client, dataRoot);
    const delivered = await noticeWorker(client, context, "delivered");
    const pending = await noticeWorker(client, context, "pending");
    await actorCommand(delivered.terminal, "first", [
      "report",
      "--body",
      "Delivered.",
    ]);
    await context.parent.output(/ACTOR_INPUT:.*delivered.*reported/u);
    await waitForApproval(context.parent, "before");
    await actorCommand(pending.terminal, "second", [
      "report",
      "--body",
      "Pending.",
    ]);
    stage("親の承認待ち中にHostとデーモンを停止してから再開する");
    const restarted = await restart({
      whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
    });
    const parent = await resumeParent(restarted, context.parentId);
    await parent.input("ENABLE_PASTE\r");
    stage("書き込み前の子1件についてまとめた知らせを受け取る");
    await parent.output(
      /ACTOR_INPUT:.*\[iori\] 1 child has pending updates\./u,
    );
    const tasks = await actorCommand(parent, "tasks", ["tasks"]);
    assert.ok(tasks.data.children.every((c) => !c.parentNoticePending));
    await assertSingleNotice(parent, "tasks");
  }));

test("Claude Codeの親を再開すると確認画面には入力せずSessionStart後に報告を一度だけ届ける", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const scripted = new URL(
      "../../verification/host/scripted-cli.mjs",
      import.meta.url,
    );
    await writeFakeCli(
      join(dataRoot, "bin"),
      "claude",
      `
      if (process.argv.includes("--resume")) {
        process.stdin.setRawMode(true);
        console.log("\\x1b[?2004hPARENT_RESUMED:Trust this folder?");
        let answer = "";
        for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
          answer += chunk;
          if (answer.endsWith("y\\r")) break;
        }
        console.log("TRUST_INPUT:" + JSON.stringify(answer));
      }
      process.argv.push("--capture-prompts");
      await import(${JSON.stringify(scripted.href)});
      `,
    );
    const context = await setup(
      client,
      dataRoot,
      ["response"],
      "",
      dataRoot,
      "claude",
    );
    const worker = await noticeWorker(client, context, "pending");
    await waitForApproval(context.parent, "before");
    await actorCommand(worker.terminal, "report", [
      "report",
      "--body",
      "Done.",
    ]);

    stage("未配送の報告を残してデーモンを停止し、親を再開する");
    const restarted = await restart({
      whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
    });
    const terminalId = context.parentId;
    await restarted.request("cli.resume", { terminalId });
    const parent = await restarted.terminal(terminalId);
    await parent.output("Trust this folder?");
    const { terminals } = await restarted.request("terminal.list", {});
    assert.equal(
      terminals.find((t) => t.id === terminalId).pendingNotifications?.items
        .length,
      1,
    );

    stage("確認画面にはユーザーの回答だけが届き、会話開始後に報告が届く");
    await parent.input("y\r");
    const output = await parent.output(/TRUST_INPUT:.*\r?\n/u);
    assert.match(output, /TRUST_INPUT:"y\\r"/u);
    await parent.output(
      /ACTOR_INPUT:.*\[iori\] 1 child has pending updates\./u,
    );
    await actorCommand(parent, "tasks", ["tasks"]);
    await assertSingleNotice(parent, "tasks");
  }));

async function assertPendingNotice(client, terminalId) {
  const { terminals } = await client.request("terminal.list", {});
  const parent = terminals.find((terminal) => terminal.id === terminalId);
  assert.equal(parent.pendingNotifications?.items.length, 1);
}

function saveLegacyAntigravity(dataRoot, terminalId, status) {
  const db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
  try {
    const saved = JSON.parse(
      db
        .prepare("SELECT value FROM terminal_clis WHERE terminal_id = ?")
        .get(terminalId).value,
    );
    saved.runtime.ready = false;
    saved.runtime.status = status && { state: status };
    delete saved.runtime.userInputSinceActivity;
    db.prepare("UPDATE terminal_clis SET value = ? WHERE terminal_id = ?").run(
      JSON.stringify(saved),
      terminalId,
    );
  } finally {
    db.close();
  }
}

for (const restartDuringLogin of [false, true]) {
  test(`Antigravityの親を再開するとサインイン画面には入力せず完了後に報告を一度だけ届ける${restartDuringLogin ? "（サインイン中にHostを再起動）" : ""}`, (t) =>
    runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
      const context = await antigravityTeam(client, dataRoot, { login: true });
      const worker = await noticeWorker(client, context, "pending");
      await actorCommand(worker.terminal, "report", [
        "report",
        "--body",
        "Done.",
      ]);
      stage("未配送の報告がある親を再開し、サインイン中は1件保留する");
      let restarted = await restart({
        whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
      });
      const terminalId = context.parentId;
      await restarted.request("cli.resume", { terminalId });
      let parent = await restarted.terminal(terminalId);
      await parent.output("Select login method:");
      if (restartDuringLogin) {
        stage("サインイン待ちのまま古いidle状態でHostを再起動する");
        restarted = await restart({
          whileStopped: () =>
            saveLegacyAntigravity(dataRoot, terminalId, "idle"),
        });
        parent = await restarted.terminal(terminalId);
      }
      await assertPendingNotice(restarted, terminalId);
      stage("サインイン画面にはユーザーの入力だけが届き、完了後に報告が届く");
      await parent.input("1\r");
      const output = await parent.output(/LOGIN_INPUT:.*\r?\n/u);
      assert.match(output, /LOGIN_INPUT:"1\\r"/u);
      await parent.output(
        /ACTOR_INPUT:.*\[iori\] 1 child has pending updates\./u,
      );
      await actorCommand(parent, "tasks", ["tasks"]);
      await assertSingleNotice(parent, "tasks");
    }));
}

for (const { osc, status, source } of [
  {
    osc: true,
    status: undefined,
    source: "OSC 7501がidle・状態未設定・未入力",
  },
  { osc: false, status: "idle", source: "OSC 7501なし・保存状態がidle" },
]) {
  test(`Host再起動時に旧版が準備未完了で保存したAntigravityの親へ保留中の報告を届ける（${source}）`, (t) =>
    runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
      const context = await antigravityTeam(client, dataRoot, { osc });
      const worker = await noticeWorker(client, context, "pending");
      await context.parent.input("\x1b[I");
      await context.parent.output("PASTE_READY");
      // Hold the report without replacing the daemon's latest OSC 7501.
      await context.parent.input(
        JSON.stringify({
          id: "hold",
          hook: "PreToolUse",
          payload: { toolCall: { name: "ask_permission" } },
        }) + "\r",
      );
      await context.parent.output("ACTOR_HOOK:hold");
      await actorCommand(worker.terminal, "report", [
        "report",
        "--body",
        "Done.",
      ]);
      stage(
        "デーモンを残し、保留中の報告がある旧版の保存状態でHostを再起動する",
      );
      await assertPendingNotice(client, context.parentId);
      const restarted = await restart({
        whileStopped: () =>
          saveLegacyAntigravity(dataRoot, context.parentId, status),
      });
      stage("入力やフックを待たずに報告が届く");
      const parent = await restarted.terminal(context.parentId);
      await parent.output(/ACTOR_INPUT:.*pending.*reported/u);
    }));
}

test("Antigravityの親を復旧シェルから再開するとSessionStartなしでも承認待ちと入力中は保留して順に届ける", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const { parentId } = await antigravityTeam(client, dataRoot);
    client = await restart({
      whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
    });
    const parent = await client.terminal(parentId);
    await client.request("cli.resume", { terminalId: parentId });
    await parent.output(/RESUMED:parent-session[\s\S]*NO_READY_SCREEN/u);
    const events = await client.events();
    await events.waitFor((e) => e.type === "snapshot");
    const first = await noticeWorker(client, { parent, events }, "first");
    const second = await noticeWorker(client, { parent, events }, "second");
    stage("承認待ちの報告を主会話の処理再開後に受け取る");
    await parent.input("APPROVAL\r");
    await parent.output('ACTOR_INPUT:"APPROVAL"');
    await actorCommand(first.terminal, "report", ["report", "--body", "One."]);
    await events.waitFor(
      (e) =>
        e.type === "terminal.updated" &&
        e.terminal.id === parentId &&
        e.terminal.pendingNotifications?.canSendNow === false,
    );
    for (const hook of ["PreInvocation", "Stop"]) {
      await parent.input(
        JSON.stringify({
          id: hook,
          hook,
          payload: { conversationId: "parent-session" },
        }) + "\r",
      );
      await parent.output(`ACTOR_HOOK:${hook}`);
    }
    await parent.output(/ACTOR_INPUT:.*first.*reported/u);
    stage("入力中の報告はEnter後に受け取り、順序と重複がないことを確認する");
    await parent.input("draft");
    await actorCommand(second.terminal, "report", ["report", "--body", "Two."]);
    await parent.input("\r");
    const output = await parent.output(/ACTOR_INPUT:.*second.*reported/u);
    assert.deepEqual(
      [...output.matchAll(/ACTOR_INPUT:.*(first|second|draft)/gu)].map(
        (match) => match[1],
      ),
      ["first", "draft", "second"],
    );
  }));

test("今すぐ送信が貼り付け準備前に失敗しても書きかけの入力を保護する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await antigravityTeam(client, dataRoot);
    const { parent, parentId } = context;
    const worker = await noticeWorker(client, context, "pending");
    await parent.input("draft");
    await actorCommand(worker.terminal, "report", [
      "report",
      "--body",
      "Done.",
    ]);
    assert.deepEqual(
      await client.request("terminal.notifications.send", {
        terminalId: parentId,
      }),
      { sent: false, remaining: 1 },
    );
    stage("フォーカス復帰で貼り付けが有効になっても書きかけの送信を待つ");
    await parent.input("\x1b[I");
    await parent.output("PASTE_READY");
    const { terminals } = await client.request("terminal.list", {});
    assert.equal(
      terminals.find((t) => t.id === parentId).pendingNotifications?.items
        .length,
      1,
    );
    await parent.input("\r");
    await parent.output(
      /ACTOR_INPUT:"draft.*\r?\n[\s\S]*ACTOR_INPUT:.*pending.*reported/u,
    );
  }));

test("Antigravityの親を直接再開するとSessionStartなしで未配送の報告をまとめて知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const context = await antigravityTeam(client, dataRoot);
    const worker = await noticeWorker(client, context, "pending");
    await actorCommand(worker.terminal, "report", [
      "report",
      "--body",
      "Done.",
    ]);
    stage("貼り付けが有効になる前にデーモンを停止し、シェルを開かずに再開する");
    const restarted = await restart({
      whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
    });
    await restarted.request("cli.resume", { terminalId: context.parentId });
    const parent = await restarted.terminal(context.parentId);
    await parent.output("RESUMED:parent-session");
    stage("貼り付けが有効になるとまとめ通知が届く");
    await parent.output(
      /ACTOR_INPUT:.*\[iori\] 1 child has pending updates\./u,
    );
  }));

test("親の終了前に書き込めなかった報告は再開直後の承認待ちが終わるまで送らない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await noticeTeam(client, dataRoot);
    const worker = await noticeWorker(client, context, "first");
    await waitForApproval(context.parent, "before");
    await actorCommand(worker.terminal, "report", [
      "report",
      "--body",
      "Done.",
    ]);
    await exitParent(client, context);
    stage("親を再開し、貼り付けの準備が整う前に承認待ちにする");
    const parent = await resumeParent(client, context.parentId);
    await waitForApproval(parent, "after");
    await parent.input("ENABLE_PASTE\r");
    const waiting = await parent.output(
      /PARENT_RESUMED[\s\S]*ACTOR_INPUT:"ENABLE_PASTE"/u,
    );
    assert.doesNotMatch(waiting, /pending updates|first.*reported/u);
    stage("承認待ち解除後にまとめた知らせを受け取る");
    await parent.input('{"id":"approved","hook":"UserPromptSubmit"}\r');
    await parent.output(
      /ACTOR_INPUT:.*\[iori\] 1 child has pending updates\./u,
    );
    const tasks = await actorCommand(parent, "tasks", ["tasks"]);
    assert.equal(tasks.data.children[0].parentNoticePending, undefined);
  }));

test("承認待ちの回答は停止後も残り、再開時に届く", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["approval"]);
    const first = await delegate(context, "first");
    const child = await childTerminal(client, context, first.child);
    await child.output("LIFECYCLE_APPROVAL");
    const terminalId = (
      await client.request("teams.children", {})
    ).children.find((entry) => entry.id === first.child).terminalId;
    await context.events.waitFor(
      (e) =>
        e.type === "terminal.updated" &&
        e.terminal.id === terminalId &&
        e.terminal.cliStatus?.state === "waiting",
    );
    stage("承認待ちの子へ回答を送り、停止する");
    await actorCommand(context.parent, "answer", [
      "send",
      first.child,
      "--kind",
      "answer",
      "--body",
      "First answer.",
    ]);
    await actorCommand(context.parent, "stop", ["stop", first.child]);
    const pending = await actorCommand(context.parent, "pending", ["tasks"]);
    assert.equal(
      pending.data.children.find((entry) => entry.child === first.child)
        .pendingMessages,
      1,
    );
    stage("再開時に保留中の回答と次の回答が届く");
    const resumedEvents = await client.events();
    await resumedEvents.waitFor((e) => e.type === "snapshot");
    await actorCommand(context.parent, "resume", [
      "send",
      first.child,
      "--kind",
      "answer",
      "--body",
      "Second answer.",
    ]);
    await resumedEvents.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "running",
    );
    const { output } = await client.terminalUntil(terminalId, ({ output }) =>
      output.includes("LIFECYCLE_DONE:2"),
    );
    assert.match(output, /First answer\./u);
    assert.match(output, /Second answer\./u);
    assert.ok(
      output.indexOf("First answer.") < output.indexOf("Second answer."),
    );
  }));

test("CLIの失敗後に直接入力すると作業中に戻り次の失敗も知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["failure"]);
    const first = await delegate(context, "first");
    const child = await childTerminal(client, context, first.child);
    await context.events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "failed",
    );
    await context.parent.output("failed:");
    stage("利用者が子に直接入力する");
    const retryEvents = await client.events();
    await retryEvents.waitFor((e) => e.type === "snapshot");
    await child.input("Try again.\r");
    await retryEvents.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "running",
    );
    await retryEvents.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "failed",
    );
    await child.output("LIFECYCLE_FAILED:2");
    await context.parent.waitFor(
      ({ output }) => (output.match(/failed:/gu) ?? []).length >= 2,
    );
  }));

test("候補のCLIの失敗を次の候補への続行案内とともに親へ知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["failure", "response"]);
    stage("子のCLIが失敗し親が続行の案内を受け取る");
    const first = await delegate(context, "first");
    const notice = await context.parent.output(
      `delegate again with --continue ${first.task}`,
    );
    assert.match(notice, /Model unavailable/u);
  }));

test("実行中のタスクを続行すると前の子を停止して新しい子だけが動く", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["report-later"]);
    const first = await delegate(context, "first", "Original work.");
    const previous = await childTerminal(client, context, first.child);
    await previous.output("LIFECYCLE_WORKING");
    stage("実行中のタスクを新しい子へ引き継ぐ");
    const next = await actorCommand(context.parent, "continue-running", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Continue",
      "--worktree",
      "parent",
      "--continue",
      first.task,
      "--body",
      "Continue the work.",
    ]);
    assert.equal(next.data.task, first.task);
    assert.notEqual(next.data.child, first.child);
    const child = await childTerminal(client, context, next.data.child);
    const output = await child.output("LIFECYCLE_WORKING");
    assert.match(output, /Continue the work\./u);
    assert.match(output, /About the previous worker/u);
    assert.match(output, /iori read --list/u);
    const tasks = await actorCommand(context.parent, "continued-tasks", [
      "tasks",
    ]);
    const children = tasks.data.children.filter(
      (entry) => entry.task === first.task,
    );
    assert.equal(
      children.find((entry) => entry.child === first.child).state,
      "stopped",
    );
    assert.deepEqual(
      children
        .filter((entry) => !["finished", "stopped"].includes(entry.state))
        .map((entry) => entry.child),
      [next.data.child],
    );
    const previousChild = (
      await client.request("teams.children", {})
    ).children.find((entry) => entry.id === first.child);
    const { terminals } = await client.request("terminal.list");
    const parentTerminal = terminals.find(
      (entry) => entry.id === context.parentId,
    );
    assert.equal(parentTerminal.teamName, "Lifecycle");
    const terminal = terminals.find(
      (entry) => entry.id === previousChild.terminalId,
    );
    assert.equal(terminal.teamName, undefined);
    assert.equal(terminal.state, "error");
  }));

test("失敗した候補の次の候補へ依頼と失敗理由を引き継ぐ", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot, ["failure", "response"], "1");
    stage("最初の候補が失敗する");
    const first = await delegate(
      context,
      "first",
      "Original work. AUTO_REPORT_COMPLETED",
    );
    await context.events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "failed",
    );
    await context.parent.output("Model unavailable");
    stage("同じ仕事を続行し次の候補が元の依頼を読む");
    const next = await actorCommand(context.parent, "continue", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Continue",
      "--worktree",
      "parent",
      "--continue",
      first.task,
      "--body",
      "Continue the work. AUTO_REPORT_COMPLETED",
    ]);
    assert.equal(next.data.task, first.task);
    await context.events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "stopped" &&
        e.child.stoppedBy === "parent",
    );
    const child = await childTerminal(client, context, next.data.child);
    const output = await child.output("RESPONSE_TURN_DONE:1");
    const request = JSON.parse(output.match(/RESPONSE_BODY:(.+)\r?\n/u)[1]);
    assert.match(request, /Continue the work\./u);
    assert.match(request, /Model unavailable/u);
    assert.match(request, /iori read --list/u);
    const listed = await actorCommand(context.parent, "list", [
      "read",
      first.child,
      "--list",
    ]);
    const original = listed.data.events.find(
      (entry) => entry.kind === "delegated",
    );
    assert.ok(original, "delegated event in task history");
    const originalMsg = await actorCommand(context.parent, "orig", [
      "read",
      first.child,
      "--message",
      original.eventId,
    ]);
    assert.match(originalMsg.data.text, /Original work\./u);
    await context.events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === next.data.child &&
        e.child.state === "reported",
    );
    const report = await actorCommand(context.parent, "read", [
      "read",
      next.data.child,
    ]);
    assert.match(JSON.stringify(report), /Completed the work\./u);
  }));

test("OpenCode V2の再開は保留中の依頼を一つのpromptで渡し貼り付けない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("本物のPTYとhookを使うOpenCode V2の台本を用意する");
    const script = join(dataRoot, "opencode.mjs");
    const hook = fileURLToPath(
      new URL("../../apps/host/src/cli/hook-script.mjs", import.meta.url),
    );
    await writeFile(
      script,
      `
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log("opencode v2.2.6");
} else {
  process.stdin.setRawMode(true);
  let input = "";
  process.stdin.on("data", data => {
    input += data;
    const check = input.indexOf("CHECK_INPUT");
    if (check >= 0) {
      console.log("OPENCODE_INPUT:" + JSON.stringify(input.slice(0, check)));
      input = "";
    }
  });
  const resume = args.includes("--session");
  const prompt = args[args.indexOf("--prompt") + 1];
  const files = resume
    ? prompt.match(/Open the files (.+?) with your file-reading tool/u)[1].split(" and ")
    : [];
  const hook = (event, extra = {}) => execFileSync(process.execPath, [${JSON.stringify(hook)}, event, "-"], {
    input: JSON.stringify({iori_cli: "opencode", sessionID: "session-child", ...extra}),
  });
  hook("session.status", {status: {type: "busy"}});
  if (!resume) hook("permission.asked", {id: "approval", permission: "bash"});
  process.stdout.write("\\x1b[?2004h\\x1b[?25h".replaceAll("\\x1b", "\u001b"));
  console.log((resume ? "OPENCODE_RESUME:" : "OPENCODE_START:") + JSON.stringify({args, bodies: files.map(file => readFileSync(file, "utf8"))}));
}
`,
    );
    await client.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: "opencode",
        name: "OpenCode",
        command: { shell: `'${process.execPath}' '${script}'` },
        version: { args: ["--version"] },
        launch: {
          initialPrompt: { mode: "argument", args: ["--prompt", "{prompt}"] },
        },
        resume: { args: ["--session", "{sessionId}"] },
      }),
    });
    // Keep the usual parent actor; only the worker candidate uses OpenCode.
    const parentCli = await registerLifecycleCli(client, dataRoot, "parent");
    const candidate = {
      id: "opencode-worker",
      cli: "opencode",
      model: "",
      tools: [],
      minimum: "",
    };
    const team = await client.request("teams.create", {
      definition: {
        name: "OpenCode resume",
        description: "",
        instruction: "",
        parent: { ...candidate, id: "parent", cli: parentCli },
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
            candidates: { high: [], low: [], medium: [candidate] },
          },
        ],
      },
    });
    await client.request("teams.settings", {
      defaultTeam: team.saved.id,
      limits: {},
    });
    const events = await client.events();
    await events.waitFor((e) => e.type === "snapshot");
    const { terminal } = await client.request("team.launch", {
      teamId: team.saved.id,
      cwd: dataRoot,
    });
    const parent = await client.terminal(terminal.id);
    await parent.output("LIFECYCLE_PARENT_INPUT:");
    const context = { parent, events };
    const first = await delegate(context, "first");
    const child = await childTerminal(client, context, first.child);
    await child.output("OPENCODE_START:");
    stage("承認待ちの依頼を残して止める");
    await actorCommand(parent, "first-message", [
      "send",
      first.child,
      "--kind",
      "answer",
      "--body",
      "First answer.",
    ]);
    await actorCommand(parent, "stop", ["stop", first.child]);
    const pending = await actorCommand(parent, "pending", ["tasks"]);
    assert.equal(
      pending.data.children.find((entry) => entry.child === first.child)
        .pendingMessages,
      1,
    );
    stage("再開の一つのpromptに手引きと履歴と依頼が順に入る");
    const resumedEvents = await client.events();
    await resumedEvents.waitFor((e) => e.type === "snapshot");
    await actorCommand(parent, "resume", [
      "send",
      first.child,
      "--kind",
      "request",
      "--body",
      "Second request.",
    ]);
    await resumedEvents.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === first.child &&
        e.child.state === "running",
    );
    const terminalId = (
      await client.request("teams.children", {})
    ).children.find((entry) => entry.id === first.child).terminalId;
    const resumedChild = await client.terminal(terminalId);
    const output = await resumedChild.output(/OPENCODE_RESUME:.+\r?\n/u);
    const resumed = JSON.parse(output.match(/OPENCODE_RESUME:(.+)\r?\n/u)[1]);
    assert.equal(resumed.args.filter((arg) => arg === "--prompt").length, 1);
    assert.equal(
      resumed.args[resumed.args.indexOf("--session") + 1],
      "session-child",
    );
    assert.ok(resumed.args.includes("--standalone"));
    const prompt = resumed.args[resumed.args.indexOf("--prompt") + 1];
    assert.doesNotMatch(prompt, /Read .+ and follow its instructions\./u);
    assert.match(
      prompt,
      /The original request and previous parent messages are now available at/u,
    );
    assert.deepEqual(resumed.bodies, ["First answer.", "Second request."]);
    stage("再開時にPTYへ貼り付けず未配送の記録が消える");
    await resumedChild.input("CHECK_INPUT\r");
    await resumedChild.output('OPENCODE_INPUT:""');
    const delivered = await actorCommand(parent, "delivered", ["tasks"]);
    assert.equal(
      delivered.data.children.find((entry) => entry.child === first.child)
        .pendingMessages,
      undefined,
    );
  }));

test("コミット0件のリポジトリでdelegate --worktree newは子を作らず理由を返す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    await linkGit(join(dataRoot, "bin"));
    const empty = join(dataRoot, "empty");
    const otherEmpty = join(dataRoot, "other-empty");
    await mkdir(empty);
    await mkdir(otherEmpty);
    execFileSync("git", ["-C", empty, "init", "-b", "main"], { stdio: "pipe" });
    execFileSync("git", ["-C", otherEmpty, "init", "-b", "main"], {
      stdio: "pipe",
    });
    const context = await setup(client, dataRoot, ["report-later"], "", empty);
    const expected =
      "This repository has no commits yet, so a new worktree cannot be created. Use --worktree parent, or make the first commit and try again.";
    const runDelegate = async (id, extraArgs = []) => {
      await context.parent.input(
        JSON.stringify({
          id,
          command: [
            "delegate",
            "--role",
            "Worker",
            "--difficulty",
            "low",
            "--title",
            id,
            "--worktree",
            "new",
            ...extraArgs,
            "--body",
            "Do the work.",
          ],
        }) + "\r",
      );
      const prefix = `ACTOR_RESULT:${id}:`;
      const { output } = await context.parent.waitFor(({ output }) => {
        const start = output.indexOf(prefix);
        return start !== -1 && output.indexOf("\n", start) !== -1;
      });
      const start = output.indexOf(prefix) + prefix.length;
      return JSON.parse(output.slice(start, output.indexOf("\n", start)));
    };
    stage("現在のリポジトリがコミット0件の時");
    const selfFailure = await runDelegate("empty-self");
    assert.equal(selfFailure.ok, false);
    assert.equal(selfFailure.text, expected);
    stage("--repoで別のコミット0件のリポジトリを指定した時");
    const repoFailure = await runDelegate("empty-repo", ["--repo", otherEmpty]);
    assert.equal(repoFailure.ok, false);
    assert.equal(repoFailure.text, expected);
    assert.deepEqual((await client.request("teams.children", {})).children, []);
  }));
