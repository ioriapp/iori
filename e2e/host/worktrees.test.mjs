import { connectClient } from "../../verification/host/client.mjs";
import { holdCommand } from "./hold-command.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import {
  access,
  chmod,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { writeFakeCli } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import { stopTerminalDaemon } from "../../verification/terminal/daemon-process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import { registerResponseCli } from "../../verification/host/response-definition.mjs";

async function repository(root, refFormat) {
  await symlink(
    execFileSync("which", ["git"], { encoding: "utf8" }).trim(),
    join(root, "bin", "git"),
  );
  const path = join(root, "repository");
  await mkdir(path);
  const git = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git(
    path,
    "init",
    "-b",
    "main",
    ...(refFormat ? [`--ref-format=${refFormat}`] : []),
  );
  git(path, "config", "user.name", "Worktree E2E");
  git(path, "config", "user.email", "worktree@localhost");
  await writeFile(join(path, "base.txt"), "base\n");
  git(path, "add", ".");
  git(path, "commit", "-m", "initial");
  return {
    path,
    git,
    add(name) {
      const worktree = join(root, name);
      git(path, "worktree", "add", "-b", name, worktree);
      return worktree;
    },
  };
}

async function commit(git, path, name) {
  await writeFile(join(path, `${name}.txt`), `${name}\n`);
  git(path, "add", ".");
  execFileSync("git", ["-C", path, "commit", "-m", name], {
    stdio: "pipe",
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z",
      GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z",
    },
  });
}

const exists = (path) =>
  access(path).then(
    () => true,
    (error) => {
      if (error.code === "ENOENT") return false;
      throw error;
    },
  );
const create = (client, path, name, baseBranch = "main", setupCommand = "") =>
  client.request("worktrees.create", { path, name, baseBranch, setupCommand });
const remove = (client, preview, paths, branches = []) =>
  client.request("worktrees.remove", {
    previewId: preview.id,
    paths,
    branches,
  });

// Simulates a process surviving in the worktree that writes .local/evidence
// (or leaves a symlink) right after `git worktree remove` deletes the folder,
// before the Host checks what remains.
async function leaveResidualAfterGitRemoval(root, outside) {
  const gitPath = join(root, "bin", "git");
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const mkdir = execFileSync("which", ["mkdir"], { encoding: "utf8" }).trim();
  const ln = execFileSync("which", ["ln"], { encoding: "utf8" }).trim();
  await rm(gitPath);
  await writeFile(
    gitPath,
    `#!/bin/sh\n'${realGit}' "$@"\ncode=$?\nif [ "$code" -eq 0 ]; then\n  case "$*" in\n    *"worktree remove "*)\n      for last; do :; done\n      case "$last" in\n        *residual-link) '${ln}' -s '${outside}' "$last" ;;\n        *) '${mkdir}' -p "$last/.local/evidence" && printf 'record\\n' > "$last/.local/evidence/record.txt" ;;\n      esac\n      ;;\n  esac\nfi\nexit "$code"\n`,
  );
  await chmod(gitPath, 0o755);
}

// Deep paths make the real recursive deletion fail with ENAMETOOLONG, even
// when the Host runs as root. GNU rm can later remove them using relative IO.
async function injectDeepWorktree(root, when) {
  const gitPath = join(root, "bin", "git");
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const realRm = execFileSync("which", ["rm"], { encoding: "utf8" }).trim();
  const makeDeep = `const fs=require("node:fs");const path=require("node:path");fs.mkdirSync(process.argv[1],{recursive:true});process.chdir(process.argv[1]);for(let i=0;i<45;i++){const n=String(i).padStart(2,"0")+"x".repeat(98);fs.mkdirSync(n);process.chdir(n)}fs.writeFileSync("file","x")`;
  const gate = join(root, "writer-ready");
  if (when === "before") execFileSync("mkfifo", [gate]);
  const writer = `const fs=require("node:fs");fs.writeFileSync(process.argv[2],"ready\\n");setInterval(()=>{try{fs.writeFileSync(process.argv[1]+"/writing","x")}catch{}},0)`;
  await rm(gitPath);
  await writeFile(
    gitPath,
    `#!/bin/sh\ncase "$*" in\n  *"worktree remove "*)\n    for last; do :; done\n    ${when === "before" ? `'${process.execPath}' -e '${makeDeep}' "$last/deep"\n    '${process.execPath}' -e '${writer}' "$last" '${gate}' &\n    writer=$!\n    read -r ready < '${gate}'` : ""}\n    '${realGit}' "$@"\n    code=$?\n    ${when === "after" ? `'${process.execPath}' -e '${makeDeep}' "$last/deep"` : `kill "$writer"\n    wait "$writer" 2>/dev/null\n    '${realRm}' -rf "$last/deep"\n    printf '%s' "$code" > '${join(root, "git-removal-code")}'`}\n    exit "$code";;\nesac\nexec '${realGit}' "$@"\n`,
  );
  await chmod(gitPath, 0o755);
}

test("指定したブランチから日本語名のworktreeを作る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, git } = await repository(dataRoot);
    git(path, "branch", "browser");
    await commit(git, path, "main-only");
    stage("指定したブランチから作成する");
    const created = await create(client, path, "作業 feature", "browser");
    assert.equal(created.state, "created");
    assert.equal(created.branch, "作業-feature");
    assert.equal(
      git(created.path, "rev-parse", "HEAD"),
      git(path, "rev-parse", "browser"),
    );
  }));

test("ioriと外部のGitで作ったworktreeの作成日時をHostの再起動後も保つ", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { path, git, add } = await repository(dataRoot);
    const external = add("external-zeta");
    add("external-alpha");
    await create(client, path, "zeta");
    await create(client, path, "alpha");
    const dates = (folder) =>
      Object.fromEntries(
        folder.worktrees
          .filter((item) => !item.primary)
          .map((item) => [item.branch, item.createdAt]),
      );
    const { folder } = await client.request("folders.open", { path });
    const before = dates(folder);
    assert.ok(before["external-zeta"] > 0);
    assert.ok(before["external-zeta"] < before["external-alpha"]);
    assert.ok(before["external-alpha"] < before.zeta);
    assert.ok(before.zeta < before.alpha);

    await commit(git, external, "later");
    client = await restart();
    const { folders } = await client.request("folders.history");
    assert.deepEqual(dates(folders.find((item) => item.path === path)), before);
  }));

test("重複した名前のworktreeは上書きしない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path } = await repository(dataRoot);
    const created = await create(client, path, "作業 feature");
    assert.equal(created.state, "created");
    await writeFile(join(created.path, "keep.txt"), "keep");
    const conflict = await create(client, path, "作業 feature");
    assert.equal(conflict.error, "name_conflict");
    assert.equal(
      await readFile(join(created.path, "keep.txt"), "utf8"),
      "keep",
    );
  }));

test("空欄の名前で作成したworktreeにioriのブランチが付く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git } = await repository(dataRoot);
    const created = await create(client, path, "");
    assert.equal(created.state, "created");
    assert.match(created.branch, /^iori\/worktree-[0-9a-f]{8}$/u);
    assert.equal(git(created.path, "branch", "--show-current"), created.branch);
  }));

test("作成時の準備コマンドを保存し設定から変更できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path } = await repository(dataRoot);
    assert.equal(
      (await create(client, path, "task", "main", "echo first")).state,
      "created",
    );
    assert.equal(
      (await client.request("repository.git.settings", { path })).setupCommand,
      "echo first",
    );
    await client.request("repository.git.set", {
      path,
      setupCommand: "echo second",
    });
    assert.equal(
      (await client.request("worktrees.options", { path })).setupCommand,
      "echo second",
    );
  }));

test("準備コマンドが終わってからworktreeでCLIを起動する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path } = await repository(dataRoot);
    const cliId = await registerScriptedCli(client, dataRoot, {
      id: "muse-code",
      observeEnvironment: true,
    });
    const created = await create(
      client,
      path,
      "task",
      "main",
      'printf "%s\\n%s\\n%s" "$IORI_PORT" "$IORI_WORKTREE_PATH" "$IORI_ROOT_PATH" > .setup-env',
    );
    stage("準備付きでCLIを起動する");
    const { terminal: summary } = await client.request("cli.launch", {
      cliId,
      cwd: created.path,
      setupWorktree: true,
    });
    const terminal = await client.terminal(summary.id);
    await terminal.output("ACTOR_READY");
    assert.match(
      await terminal.output("ACTOR_LAUNCH_ENV:"),
      /ACTOR_LAUNCH_ENV:present/u,
    );
    const { folder } = await client.request("folders.open", { path });
    const port = folder.worktrees.find(
      (item) => item.path === created.path,
    ).port;
    assert.deepEqual(
      (await readFile(join(created.path, ".setup-env"), "utf8")).split("\n"),
      [String(port), created.path, path],
    );
    stage("最初の指示付きでOpenCodeを起動する");
    const opencodeId = await registerScriptedCli(client, dataRoot, {
      id: "opencode",
      observeEnvironment: true,
    });
    const { terminal: opencodeSummary } = await client.request("cli.launch", {
      cliId: opencodeId,
      cwd: created.path,
      setupWorktree: true,
      instruction: "最初の指示です",
    });
    const opencodeTerminal = await client.terminal(opencodeSummary.id, {
      cols: 500,
    });
    await opencodeTerminal.output("ACTOR_READY");
    const teamFilesOutput = await opencodeTerminal.output(
      "ACTOR_TEAM_FILES_DIRECTORY:",
    );
    const teamFilesDirectory = teamFilesOutput.match(
      /ACTOR_TEAM_FILES_DIRECTORY:(\S+)/u,
    )?.[1];
    assert.ok(teamFilesDirectory);
    const delivered = (await readdir(teamFilesDirectory)).filter(
      (name) => name !== "iori-worktree-ports.md",
    );
    assert.equal(delivered.length, 1);
    assert.match(
      await readFile(
        join(teamFilesDirectory, "iori-worktree-ports.md"),
        "utf8",
      ),
      new RegExp(`allocated ports ${port}-${port + 9} via`, "u"),
    );
    assert.equal(
      await readFile(join(teamFilesDirectory, delivered[0]), "utf8"),
      "最初の指示です",
    );
  }));

for (const setupWorktree of [false, true])
  test(`${setupWorktree ? "worktree 作成時" : "通常起動時"}、依頼のないチームは親の最初の入力を待ち、配信フォルダーのルールと起動時 hook の指示設定を用意する`, (t) =>
    runHostTest(t, async ({ client, dataRoot, stage }) => {
      const { path } = await repository(dataRoot);
      await writeFakeCli(
        join(dataRoot, "bin"),
        "agy",
        `
      if (process.argv.includes("--version")) {
        console.log("agy 1.0.0");
      } else {
        const { readFileSync } = process.getBuiltinModule("node:fs");
        const { join } = process.getBuiltinModule("node:path");
        const directory = process.env.IORI_TEAM_FILES_DIRECTORY;
        const added = process.argv.some((arg, index) => arg === directory && process.argv[index - 1] === "--add-dir");
        const text = added ? readFileSync(join(directory, "AGENTS.md"), "utf8") : "";
        console.log("FIRST_TURN:" + JSON.stringify({
          started: process.argv.includes("-i"),
          received: text.includes("TEAM_CONTEXT"),
          roleHook: !!process.env.IORI_CLI_HOOK_INSTRUCTION_FILE,
          portHook: !!process.env.IORI_CLI_HOOK_ENV_CONTEXT,
          ports: text.match(/allocated ports (\\d+-\\d+) via/u)?.[1]
        }));
        process.argv.push("--no-ready");
        import(${JSON.stringify(new URL("../../verification/host/scripted-cli.mjs", import.meta.url).href)});
      }`,
      );
      const team = await client.request("teams.create", {
        definition: {
          name: "Workspace rules",
          description: "",
          instruction: "TEAM_CONTEXT",
          parent: {
            id: "parent",
            cli: "antigravity",
            model: "",
            tools: [],
            minimum: "",
          },
          roles: [
            {
              id: "child",
              name: "Child",
              when: "",
              limit: "",
              reuse: false,
              split: false,
              instruction: "TEAM_CONTEXT",
              request: "",
              report: "",
              candidates: {
                high: [],
                low: [],
                medium: [
                  {
                    id: "worker",
                    cli: "antigravity",
                    model: "",
                    tools: [],
                    minimum: "",
                  },
                ],
              },
            },
          ],
        },
      });
      stage(setupWorktree ? "worktree を作成して親を起動する" : "親を起動する");
      const cwd = setupWorktree
        ? (await create(client, path, "task", "main", "echo setup")).path
        : path;
      const { terminal } = await client.request("team.launch", {
        teamId: team.saved.id,
        cwd,
        setupWorktree,
      });
      const pty = await client.terminal(terminal.id);
      const { output } = await pty.waitFor(({ output }) =>
        /FIRST_TURN:(\{[^\r\n]*\})/u.test(output),
      );
      const expectedRange = async (cwd) => {
        const { folder } = await client.request("folders.open", { path });
        const port =
          cwd === path
            ? folder.port
            : folder.worktrees.find((worktree) => worktree.path === cwd).port;
        return `${port}-${port + 9}`;
      };
      assert.deepEqual(
        JSON.parse(output.match(/FIRST_TURN:(\{[^\r\n]*\})/u)[1]),
        {
          started: false,
          received: true,
          roleHook: true,
          portHook: false,
          ports: await expectedRange(cwd),
        },
      );
      if (setupWorktree) return;
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      await pty.output("NO_READY_SCREEN");
      const result = await actorCommand(pty, "delegate-context", [
        "delegate",
        "--role",
        "Child",
        "--difficulty",
        "medium",
        "--title",
        "Context",
        "--worktree",
        "new",
        "--body",
        "Review this change",
      ]);
      const { child } = await events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === result.data.child &&
          event.child.terminalId,
      );
      const childPty = await client.terminal(child.terminalId);
      const { output: childOutput } = await childPty.waitFor(({ output }) =>
        /FIRST_TURN:(\{[^\r\n]*\})/u.test(output),
      );
      const reply = JSON.parse(
        childOutput.match(/FIRST_TURN:(\{[^\r\n]*\})/u)[1],
      );
      assert.deepEqual(reply, {
        started: true,
        received: true,
        roleHook: true,
        portHook: false,
        ports: await expectedRange(child.cwd),
      });
    }));

test("準備コマンドが終わってからworktreeでチームの親を起動する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path } = await repository(dataRoot);
    const created = await create(
      client,
      path,
      "task",
      "main",
      "printf '%s' \"$IORI_ROOT_PATH\" > .setup-root",
    );
    stage("準備付きでチームの親を起動する");
    await teamParent(client, dataRoot, created.path, { setupWorktree: true });
    assert.equal(
      await readFile(join(created.path, ".setup-root"), "utf8"),
      path,
    );
  }));

test("準備に失敗するとCLIを待機し、再実行とスキップを選べる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path } = await repository(dataRoot);
    const cliId = await registerScriptedCli(client, dataRoot);
    const created = await create(
      client,
      path,
      "task",
      "main",
      "printf x >> .attempts; printf 'SETUP_FAILED\\n'; exit 23",
    );
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: summary } = await client.request("cli.launch", {
      cliId,
      cwd: created.path,
      setupWorktree: true,
    });
    const terminal = await client.terminal(summary.id);
    stage("終了コードと出力を受け取り、CLIは起動しない");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === summary.id &&
        event.terminal.setup?.state === "failed" &&
        event.terminal.setup.exitCode === 23,
    );
    await terminal.output("SETUP_FAILED");
    assert.doesNotMatch(terminal.values.at(-1).output, /ACTOR_READY/u);
    stage("同じ場所で再実行し、その後スキップしてCLIを起動する");
    await client.request("terminal.setup", {
      terminalId: summary.id,
      action: "retry",
    });
    await terminal.waitFor(
      ({ output }) => (output.match(/SETUP_FAILED/gu) ?? []).length >= 2,
    );
    assert.equal(await readFile(join(created.path, ".attempts"), "utf8"), "xx");
    await client.request("terminal.setup", {
      terminalId: summary.id,
      action: "skip",
    });
    await terminal.output("ACTOR_READY");
  }));

for (const skip of [false, true])
  test(`OpenCode V2は準備の${skip ? "スキップ" : "完了"}後も指定Effortのセッションを一度だけ作成する`, (t) =>
    runHostTest(t, async ({ client, dataRoot, stage }) => {
      const { path } = await repository(dataRoot);
      const worktree = await create(
        client,
        path,
        "opencode",
        "main",
        skip ? "exit 23" : "echo prepared",
      );
      const log = join(dataRoot, "opencode-launches.jsonl");
      await writeFakeCli(
        join(dataRoot, "bin"),
        "opencode",
        String.raw`
        const { appendFileSync, readFileSync } = process.getBuiltinModule("node:fs");
        const args = process.argv.slice(2);
        const log = ${JSON.stringify(log)};
        const context = () => JSON.parse(process.env.OPENCODE_CONFIG_CONTENT).instructions.map(path=>readFileSync(path, "utf8")).find(text=>text.startsWith("This worktree"));
        if (args.includes("--version")) {
          console.log("opencode v2.4.4");
        } else if (args[0] === "api") {
          if (args[1] !== "session.create") process.exit(0);
          const model = JSON.parse(args[args.indexOf("--data") + 1]).model;
          appendFileSync(log, JSON.stringify({ cwd: process.cwd(), model, args, context: context() }) + "\n");
          console.log(JSON.stringify({ data: { id: "ses_test_max" } }));
        } else {
          appendFileSync(log, JSON.stringify({ args, context: context() }) + "\n");
          const count = readFileSync(log, "utf8").trim().split("\n").length;
          console.log("OPENCODE_LAUNCHED:" + count);
          process.stdin.resume();
          process.stdout.write("\u001b[?2004h\u001b[?25h");
        }
      `,
      );
      const { saved } = await client.request("teams.create", {
        definition: {
          name: "OpenCode",
          description: "",
          instruction: "",
          parent: {
            id: "parent",
            cli: "opencode",
            model: "opencode-go/deepseek-v4.1-flash",
            effort: "max",
            tools: [],
            minimum: "",
          },
          roles: [],
        },
      });
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      stage("指定したモデルとEffortのチームを起動する");
      const { terminal } = await client.request("team.launch", {
        teamId: saved.id,
        cwd: worktree.path,
        setupWorktree: true,
      });
      const pty = await client.terminal(terminal.id);
      if (skip) {
        await events.waitFor(
          (event) =>
            event.type === "terminal.updated" &&
            event.terminal.id === terminal.id &&
            event.terminal.setup?.state === "failed",
        );
        await client.request("terminal.setup", {
          terminalId: terminal.id,
          action: "skip",
        });
      }
      await pty.output("OPENCODE_LAUNCHED:");
      const launches = async () =>
        (await readFile(log, "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
      const [created, launched] = await launches();
      const { folder } = await client.request("folders.open", { path });
      const port = folder.worktrees.find(
        (item) => item.path === worktree.path,
      ).port;
      assert.match(
        created.context,
        new RegExp(`allocated ports ${port}-${port + 9} via`, "u"),
      );
      assert.equal(launched.context, created.context);
      assert.equal(created.cwd, worktree.path);
      assert.deepEqual(created.model, {
        providerID: "opencode-go",
        id: "deepseek-v4.1-flash",
        variant: "max",
      });
      assert.ok(created.args.includes("--standalone"));
      assert.deepEqual(launched.args, [
        "--standalone",
        "--session",
        "ses_test_max",
      ]);
      assert.equal((await launches()).length, 2);
      const db = new DatabaseSync(join(dataRoot, "iori-host/host.sqlite"), {
        readOnly: true,
      });
      try {
        const row = db
          .prepare("SELECT value FROM terminal_clis WHERE terminal_id = ?")
          .get(terminal.id);
        const cli = JSON.parse(row.value);
        assert.deepEqual(cli.session, { id: "ses_test_max" });
        assert.doesNotMatch(cli.command, /--session/u);
      } finally {
        db.close();
      }
      if (!skip) return;
      stage("保存したセッションを再開する");
      await stopTerminalDaemon(join(dataRoot, "iori-host"));
      await events.waitFor(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal.id === terminal.id &&
          event.terminal.cliResumePending,
      );
      const resumed = await client.terminal(terminal.id);
      await client.request("cli.resume", { terminalId: terminal.id });
      await resumed.output("OPENCODE_LAUNCHED:3");
      const all = await launches();
      assert.equal(all.length, 3);
      assert.equal(all[2].context, created.context);
      assert.deepEqual(all[2].args, [
        "--standalone",
        "--session",
        "ses_test_max",
      ]);
    }));

test("最初のコミットがないブランチのworktreeでも変更を確認して削除できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { git, add } = await repository(dataRoot);
    const worktree = add("task");
    git(worktree, "switch", "--orphan", "unborn");
    await writeFile(join(worktree, "draft.txt"), "draft\n");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].branch, "unborn");
    assert.deepEqual(preview.items[0].changes.paths, ["draft.txt"]);
    const result = await client.request("worktrees.remove", {
      previewId: preview.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.deepEqual(result.outcomes, [{ path: worktree, removed: true }]);
    assert.equal(await exists(worktree), false);
  }));

test("分離HEADの未保存コミットを削除前に知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const detached = add("detached");
    git(detached, "checkout", "--detach");
    await commit(git, detached, "one");
    await commit(git, detached, "two");
    const preview = await client.request("worktrees.preview", {
      path: detached,
    });
    assert.equal(preview.items[0].detachedCommits, 2);
  }));

test("未取り込みの変更とコミットを知らせ、ブランチを残して削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("task");
    await commit(git, worktree, "task");
    await writeFile(join(worktree, "task.txt"), "modified\n");
    for (const name of ["a.txt", "b.txt", "c.txt", "d.txt"])
      await writeFile(join(worktree, name), "new\n");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].commits, 1);
    assert.deepEqual(preview.items[0].changes, {
      files: 5,
      added: 1,
      removed: 1,
      paths: ["task.txt", "a.txt", "b.txt"],
      morePaths: 2,
    });
    assert.equal(preview.items[0].deleteBranch, false);
    assert.equal(
      (await remove(client, preview, [worktree])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(worktree), false);
    assert.equal(git(path, "branch", "--list", "task"), "task");
  }));

test("確認後に増えた変更は再確認し、減っただけなら削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const worktree = add("recheck");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    await writeFile(join(worktree, "new.txt"), "new\n");
    const result = await client.request("worktrees.remove", {
      previewId: preview.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.equal(await exists(worktree), true);
    assert.deepEqual(result.outcomes, []);
    assert.equal(result.preview.items[0].changes.files, 1);
    await rm(join(worktree, "new.txt"));
    await writeFile(join(worktree, "replacement.txt"), "replacement\n");
    const replacement = await client.request("worktrees.remove", {
      previewId: result.preview.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.equal(replacement.preview.items[0].changes.files, 1);
    assert.equal(await exists(worktree), true);
    await rm(join(worktree, "replacement.txt"));
    const confirmed = await client.request("worktrees.remove", {
      previewId: replacement.preview.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.equal(confirmed.outcomes[0].removed, true);
    assert.equal(await exists(worktree), false);

    const sameFile = add("same-file");
    await writeFile(join(sameFile, "draft.txt"), "first\n");
    const sameFilePreview = await client.request("worktrees.preview", {
      path: sameFile,
    });
    await writeFile(join(sameFile, "draft.txt"), "first\nsecond\n");
    const sameFileResult = await client.request("worktrees.remove", {
      previewId: sameFilePreview.id,
      paths: [sameFile],
      branches: [],
      recheck: true,
    });
    assert.equal(sameFileResult.outcomes[0].removed, true);
  }));

test("初回と再確認で変更なしと判定した直後に増えたファイルは削除せずに知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const initial = add("initial");
    const refreshed = add("refreshed");
    // Write after Git has counted the untracked files for the dialog.
    const gitPath = join(dataRoot, "bin", "git");
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    await rm(gitPath);
    await writeFile(
      gitPath,
      `#!/bin/sh
'${realGit}' "$@" || exit $?
case "$*" in *"ls-files --others"*) : >> draft.txt ;; esac
`,
    );
    await chmod(gitPath, 0o755);
    const recheck = (path, previewId) =>
      client.request("worktrees.remove", {
        previewId,
        paths: [path],
        branches: [],
        recheck: true,
      });
    const first = await client.request("worktrees.preview", { path: initial });
    const next = await recheck(refreshed, "unknown");
    for (const preview of [first, next.preview]) {
      const [item] = preview.items;
      assert.equal(item.changes.files, 0);
      const result = await recheck(item.path, preview.id);
      assert.deepEqual(result.outcomes, []);
      assert.deepEqual(result.preview.items[0].changes.paths, ["draft.txt"]);
      assert.equal(await exists(join(item.path, "draft.txt")), true);
    }
  }));

test("確認を記憶していない時は削除せず新しい確認を返す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const worktree = add("unknown-preview");
    const result = await client.request("worktrees.remove", {
      previewId: "unknown",
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.deepEqual(result.outcomes, []);
    assert.equal(result.preview.items[0].path, worktree);
    assert.equal(await exists(worktree), true);
  }));

test("キャンセルが続いても古い削除候補を解放し、失効した確認で削除しない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const worktree = add("old-preview");
    const first = await client.request("worktrees.preview", { path: worktree });
    for (let i = 0; i < 64; i++)
      await client.request("worktrees.preview", { path: worktree });
    const result = await client.request("worktrees.remove", {
      previewId: first.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.deepEqual(result.outcomes, []);
    assert.equal(result.preview.items[0].path, worktree);
    assert.equal(await exists(worktree), true);
  }));

test("入力待ちのシェルで確認後に始まったコマンドを停止せず再確認する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("shell-work");
    await commit(git, worktree, "work");
    git(path, "merge", "--ff-only", "shell-work");
    const { terminal } = await client.request("terminal.create", {
      cwd: worktree,
    });
    const view = await client.terminal(terminal.id);
    await view.input("printf '%s%s\\n' 'IDLE_' 'SHELL'\r");
    await view.output("IDLE_SHELL");
    const idle = await client.request("worktrees.cleanup", { path });
    assert.equal(idle.items[0].path, worktree);
    assert.equal(idle.working, undefined);
    await view.input(
      `node -e "console.log('COMMAND_' + 'READY'); process.stdin.resume()"\r`,
    );
    await view.output("COMMAND_READY");
    const result = await client.request("worktrees.remove", {
      previewId: idle.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.deepEqual(result.outcomes, []);
    assert.equal(result.preview.working[0].id, terminal.id);
    assert.equal(result.preview.items[0].working[0].state, "running");
    assert.deepEqual(
      (await client.request("worktrees.cleanup", { path })).items,
      [],
    );
    assert.equal(await exists(worktree), true);
  }));

test("確認後に始まったCLIの作業は停止せず再確認する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("new-work");
    await commit(git, worktree, "new-work");
    git(path, "merge", "--ff-only", "new-work");
    const cliId = await registerScriptedCli(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal: summary } = await client.request("cli.launch", {
      cliId,
      cwd: worktree,
    });
    const terminal = await client.terminal(summary.id);
    await terminal.output("ACTOR_READY");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    await terminal.input(
      JSON.stringify({ id: "start", hook: "UserPromptSubmit" }) + "\r",
    );
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === summary.id &&
        event.terminal.cliStatus?.state === "active",
    );
    const result = await client.request("worktrees.remove", {
      previewId: preview.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.equal(
      result.preview.working.some((work) => work.id === summary.id),
      true,
    );
    const legacy = await client.request("worktrees.cleanup", { path });
    assert.deepEqual(legacy.items, []);
    const cleanup = await client.request("worktrees.cleanup", {
      path,
      includeAll: true,
    });
    assert.deepEqual(
      cleanup.items.map((item) => item.path),
      [worktree],
    );
    assert.deepEqual(cleanup.items[0].working, result.preview.working);
    assert.deepEqual(result.preview.items[0].working, result.preview.working);
    assert.equal(await exists(worktree), true);
    await terminal.output("ACTOR_HOOK:start");
  }));

test("削除するブランチのcommitが入れ替わった時は再確認する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add, git } = await repository(dataRoot);
    const worktree = add("changed-commit");
    await commit(git, worktree, "first");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    git(worktree, "reset", "--hard", "HEAD^");
    await commit(git, worktree, "second");
    const result = await client.request("worktrees.remove", {
      previewId: preview.id,
      paths: [worktree],
      branches: ["changed-commit"],
      recheck: true,
    });
    assert.equal(result.preview.items[0].commits, 1);
    assert.equal(await exists(worktree), true);
  }));

test("選択した未取り込みブランチをworktreeと一緒に削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("task");
    await commit(git, worktree, "task");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].commits, 1);
    assert.equal(
      (await remove(client, preview, [worktree], ["task"])).outcomes[0].removed,
      true,
    );
    assert.equal(git(path, "branch", "--list", "task"), "");
  }));

test("取り込み済みのworktreeを変更の有無にかかわらず一覧にし、選択したものだけを削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const merged = add("merged");
    const dirty = add("dirty");
    const untracked = add("untracked");
    const unmerged = add("unmerged");
    for (const [worktree, name] of [
      [merged, "merged"],
      [dirty, "dirty"],
      [untracked, "untracked"],
      [unmerged, "unmerged"],
    ])
      await commit(git, worktree, name);
    git(path, "merge", "--no-ff", "merged", "-m", "merge");
    git(path, "merge", "--squash", "dirty");
    git(path, "commit", "-m", "squash");
    git(path, "merge", "--no-ff", "untracked", "-m", "merge untracked");
    await writeFile(join(dirty, "dirty.txt"), "staged change\n");
    git(dirty, "add", "dirty.txt");
    await writeFile(join(dirty, "dirty.txt"), "dirty\n");
    await mkdir(join(untracked, ".local/evidence"), { recursive: true });
    for (const name of [
      ".local/evidence/a.txt",
      ".local/evidence/b.txt",
      "a",
      "b",
      "c",
    ])
      await writeFile(join(untracked, name), "new\n");
    const legacy = await client.request("worktrees.cleanup", { path });
    assert.deepEqual(
      legacy.items.map((item) => item.path),
      [merged],
    );
    const preview = await client.request("worktrees.cleanup", {
      path,
      includeAll: true,
    });
    assert.deepEqual(
      preview.items.map((item) => item.path),
      [merged, dirty, untracked],
    );
    assert.deepEqual(
      preview.items.find((item) => item.path === dirty).changes,
      {
        files: 1,
        added: 2,
        removed: 2,
        paths: ["dirty.txt"],
      },
    );
    assert.deepEqual(
      preview.items.find((item) => item.path === untracked).changes,
      {
        files: 5,
        added: 0,
        removed: 0,
        paths: [".local/", "a", "b"],
        morePaths: 1,
      },
    );
    const result = await client.request("worktrees.remove", {
      previewId: preview.id,
      paths: [merged, untracked],
      branches: [],
      recheck: true,
    });
    assert.deepEqual(
      result.outcomes
        .filter((item) => item.removed)
        .map((item) => item.path)
        .sort(),
      [merged, untracked].sort(),
    );
    assert.equal(await exists(untracked), false);
    assert.equal(git(path, "branch", "--list", "merged"), "");
    assert.equal(await exists(dirty), true);
    assert.equal(await exists(unmerged), true);
  }));

test("fetch失敗や削除できない候補があっても他の片付けを続ける", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const locked = add("locked");
    const clean = add("clean");
    const prunable = add("prunable");
    for (const [worktree, name] of [
      [locked, "locked"],
      [clean, "clean"],
    ]) {
      await commit(git, worktree, name);
      git(path, "merge", "--no-ff", name, "-m", `merge ${name}`);
    }
    await rm(prunable, { recursive: true });
    git(path, "remote", "add", "origin", join(dataRoot, "missing.git"));
    git(path, "worktree", "lock", "--reason", "independent lock", locked);
    const preview = await client.request("worktrees.cleanup", { path });
    assert.equal(preview.fetchFailed, true);
    assert.deepEqual(
      preview.items.map((item) => item.path).sort(),
      [locked, clean].sort(),
    );
    const result = await remove(client, preview, [locked, clean]);
    assert.equal(
      result.outcomes.find((item) => item.path === clean).removed,
      true,
    );
    const failed = result.outcomes.find((item) => item.path === locked);
    assert.equal(failed.removed, false);
    assert.match(failed.error, /independent lock/u);
    assert.equal(await exists(locked), true);
  }));

test("空白やインデントだけが異なるコミットを取り込み済みとせず、同じ内容のrebaseは候補にする", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const literal = add("literal");
    const indent = add("indent");
    const copied = add("copied");
    const change = async (cwd, name, text) => {
      await writeFile(join(cwd, name), text);
      git(cwd, "add", name);
      git(cwd, "commit", "-m", name);
    };
    await change(literal, "value.py", 'value = "a b"\n');
    await change(indent, "list.yml", "key:\n    - item\n");
    await change(path, "value.py", 'value = "ab"\n');
    await change(path, "list.yml", "key:\n  - item\n");
    await commit(git, copied, "copied");
    git(path, "branch", "rebased", "copied");
    git(path, "rebase", "main", "rebased");
    git(path, "switch", "main");
    git(path, "merge", "--ff-only", "rebased");
    const cleanup = await client.request("worktrees.cleanup", {
      path,
      includeAll: true,
    });
    assert.deepEqual(
      cleanup.items.map((item) => item.path),
      [copied],
    );
  }));

test("cherry-pick後に同じ行を編集しても取り込み済みとして片付ける", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("picked");
    await commit(git, worktree, "picked");
    git(path, "cherry-pick", git(worktree, "rev-parse", "HEAD"));
    await writeFile(join(path, "picked.txt"), "main edited the line\n");
    git(path, "add", ".");
    git(path, "commit", "-m", "edit after cherry-pick");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].merged, true);
    assert.equal(preview.items[0].deleteBranch, true);
    assert.equal(
      (await remove(client, preview, [worktree])).outcomes[0].removed,
      true,
    );
    assert.equal(git(path, "branch", "--list", "picked"), "");
  }));

test("mainをmergeした枝もcherry-pick後に同じ行を編集していれば取り込み済みとする", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("merge-main");
    await commit(git, worktree, "picked");
    const picked = git(worktree, "rev-parse", "HEAD");
    await commit(git, path, "main-before-merge");
    git(worktree, "merge", "--no-ff", "main", "-m", "merge main");
    git(path, "cherry-pick", picked);
    await writeFile(join(path, "picked.txt"), "main edited the line\n");
    git(path, "add", ".");
    git(path, "commit", "-m", "edit after cherry-pick");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].merged, true);
    assert.equal(preview.items[0].deleteBranch, true);
  }));

test("mergeコミットだけの新しい内容は未取り込みとして知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("merge-extra");
    await writeFile(
      join(worktree, ".gitattributes"),
      "merge-only.txt diff=fixture\n",
    );
    await commit(git, worktree, "picked");
    const picked = git(worktree, "rev-parse", "HEAD");
    await commit(git, path, "main-before-merge");
    git(worktree, "merge", "--no-ff", "--no-commit", "main");
    await commit(git, worktree, "merge-only");
    git(path, "cherry-pick", picked);
    await writeFile(
      join(worktree, "textconv.sh"),
      ': > textconv-called\ncat "$1"\n',
    );
    git(path, "config", "diff.fixture.textconv", "sh ./textconv.sh");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].merged, false);
    assert.equal(preview.items[0].deleteBranch, false);
    assert.equal(await exists(join(worktree, "textconv-called")), false);
  }));

async function teamParent(
  client,
  root,
  cwd,
  { reuse = false, ...launch } = {},
  observePids = false,
) {
  const parentCli = await registerScriptedCli(client, root, { noReady: true });
  const childCli = await registerResponseCli(client, root);
  if (observePids) {
    for (const [id, script, args] of [
      [parentCli, "scripted-cli.mjs", " --no-ready"],
      [childCli, "response-cli.mjs", ""],
    ]) {
      const scriptPath = fileURLToPath(
        new URL(`../../verification/host/${script}`, import.meta.url),
      );
      const command = `printf '%s %s\\n' "$PWD" "$$" >> '${join(root, "cli-pids")}'; exec '${process.execPath}' '${scriptPath}'${args}`;
      await client.request("cli.definition.save", {
        definition: JSON.stringify({
          schema: 1,
          id,
          name: id,
          command: { shell: command },
          ...(id === childCli
            ? {
                hooks: {
                  format: "claude-settings",
                  file: join(root, "response-settings.json"),
                  sessionId: "session_id",
                  rules: [
                    { event: "SessionStart", state: "idle" },
                    { event: "UserPromptSubmit", state: "active" },
                    { event: "Stop", state: "done" },
                  ],
                },
              }
            : {}),
        }),
      });
    }
  }
  const candidate = {
    id: "candidate",
    cli: childCli,
    model: "",
    tools: [],
    minimum: "",
  };
  const team = await client.request("teams.create", {
    definition: {
      name: "Worktree removal",
      description: "",
      instruction: "",
      parent: { ...candidate, id: "parent", cli: parentCli },
      roles: [
        {
          id: "worker",
          name: "Worker",
          when: "",
          limit: "",
          reuse,
          split: false,
          instruction: "",
          request: "",
          report: "",
          candidates: { high: [], medium: [candidate], low: [] },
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
  const { terminal: summary } = await client.request("team.launch", {
    teamId: team.saved.id,
    cwd,
    ...launch,
  });
  const parent = await client.terminal(summary.id);
  await parent.output("NO_READY_SCREEN");
  await parent.output("INITIAL_REQUEST_RECEIVED:");
  return {
    parent,
    parentId: summary.id,
    events,
    async delegate(title, worktree = "new", repo) {
      const result = await actorCommand(parent, title, [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "low",
        "--title",
        title,
        "--worktree",
        worktree,
        ...(repo ? ["--repo", repo] : []),
        "--body",
        "AUTO_REPORT_COMPLETED",
      ]);
      const child = (
        await events.waitFor(
          (event) =>
            event.type === "teams.child.updated" &&
            event.child.id === result.data.child &&
            event.child.terminalId,
        )
      ).child;
      const terminal = await client.terminal(child.terminalId);
      await terminal.output("RESPONSE_TURN_DONE:1");
      await events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === child.id &&
          event.child.state === "reported",
      );
      return child;
    },
  };
}

test("worktree の作成直後に Host が停止しても、親は再起動後に子の worktree を削除できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { path } = await repository(dataRoot);
    const team = await teamParent(client, dataRoot, path);
    // Git has registered the worktree when this hook runs, but worktree add
    // has not yet returned to the Host.
    const server = createServer();
    t.after(() => server.close());
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const hook = join(path, ".git", "hooks", "post-checkout");
    await writeFile(
      hook,
      `#!${process.execPath}
const socket = require("node:net").connect(${server.address().port}, "127.0.0.1");
socket.on("connect", () => socket.write(process.cwd()));
`,
      { mode: 0o755 },
    );
    const connected = once(server, "connection");
    const delegated = await actorCommand(team.parent, "interrupted", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "interrupted",
      "--worktree",
      "new",
      "--body",
      "Check the worktree.",
    ]);
    const [socket] = await connected;
    t.after(() => socket.destroy());
    const [buffer] = await once(socket, "data");
    const cwd = buffer.toString();
    assert.ok(await exists(cwd));
    const reconnected = await restart({
      interrupt: true,
      whileStopped: () => socket.end(),
    });
    await actorCommand(
      await reconnected.terminal(team.parentId),
      "remove-recovered",
      [
        "finish",
        delegated.data.child,
        "--decision",
        "reject",
        "--reason",
        "interrupted",
        "--worktree",
        "remove",
      ],
    );
    assert.equal(await exists(cwd), false);
    assert.ok(await exists(path));
  }));

test("タスクの終了を保存できない場合は子を終了済みにせず再試行できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path } = await repository(dataRoot);
    const team = await teamParent(client, dataRoot, path);
    const child = await team.delegate("atomic", "parent");
    using db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
    db.exec(`CREATE TRIGGER refuse_decision BEFORE INSERT ON team_tasks
      WHEN json_extract(NEW.value_json, '$.decision') IS NOT NULL
      BEGIN SELECT RAISE(ABORT, 'cannot save task'); END`);
    const command = [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "verified",
      "--worktree",
      "keep",
    ];
    await assert.rejects(actorCommand(team.parent, "failed-decision", command));
    const state = db
      .prepare(
        "SELECT json_extract(value_json, '$.state') AS state FROM team_children WHERE id = ?",
      )
      .get(child.id).state;
    assert.notEqual(state, "finished");
    db.exec("DROP TRIGGER refuse_decision");
    await actorCommand(team.parent, "retry-decision", command);
    assert.equal(
      (await client.request("teams.children", { cwd: path })).children.find(
        (row) => row.id === child.id,
      ).state,
      "finished",
    );
  }));

test("親の削除では専用の子worktreeを削除し、既存のworktreeは残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("parent");
    const existing = add("existing");
    const team = await teamParent(client, dataRoot, parentPath);
    stage("専用と既存のworktreeへ子を委譲する");
    const owned = await team.delegate("owned");
    const borrowed = await team.delegate("borrowed", "existing");
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const item = preview.items[0];
    assert.equal(
      item.children.find((child) => child.id === owned.id).remove,
      true,
    );
    assert.equal(
      item.children.find((child) => child.id === borrowed.id).remove,
      false,
    );
    stage("親と専用の子を削除し、既存のworktreeを残す");
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(owned.cwd), false);
    assert.equal(await exists(existing), true);
    assert.equal(
      git(path, "rev-parse", "--verify", "refs/heads/existing"),
      git(existing, "rev-parse", "HEAD"),
    );
  }));

for (const selected of ["子", "親"]) {
  test(`別のリポジトリに同名ブランチがあるとき、選択した${selected}のブランチだけを削除する`, (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { path, git, add } = await repository(dataRoot);
      const other = join(dataRoot, "other");
      git(path, "clone", path, other);
      git(other, "config", "user.name", "Worktree E2E");
      git(other, "config", "user.email", "worktree@localhost");
      const parent = add("feature");
      const team = await teamParent(client, dataRoot, parent);
      const child = await team.delegate("child", "new", other);
      git(child.cwd, "branch", "-m", "feature");
      await commit(git, parent, "parent-change");
      await commit(git, child.cwd, "child-change");
      const preview = await client.request("worktrees.preview", {
        path: parent,
      });
      const deleteChild = selected === "子";
      // A new commit on the branch being kept does not require reconfirmation.
      if (!deleteChild) await commit(git, child.cwd, "keep");
      const result = await client.request("worktrees.remove", {
        previewId: preview.id,
        paths: [parent],
        branches: ["feature"],
        branchPaths: [deleteChild ? child.cwd : parent],
        recheck: true,
      });
      assert.deepEqual(result.outcomes, [
        { path: child.cwd, removed: true },
        { path: parent, removed: true },
      ]);
      assert.equal(
        git(path, "branch", "--list", "feature"),
        deleteChild ? "feature" : "",
      );
      assert.equal(
        git(other, "branch", "--list", "feature"),
        deleteChild ? "" : "feature",
      );
    }));
}

test("Gitから削除された子のフォルダーが残っていても親のworktreeを削除できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child");
    stage("外部Gitで子を削除し、無視されたファイルを残す");
    await writeFile(join(path, ".git", "info", "exclude"), ".local/\n");
    git(path, "worktree", "remove", child.cwd);
    const remaining = join(child.cwd, ".local", "cli-check", "result.txt");
    await mkdir(join(child.cwd, ".local", "cli-check"), { recursive: true });
    await writeFile(remaining, "keep");
    stage("子を削除対象にせず親を削除する");
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    assert.equal(
      preview.items[0].children.find((item) => item.id === child.id).remove,
      false,
    );
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await readFile(remaining, "utf8"), "keep");
  }));

test("親のworktreeを削除してもRecordsに差し戻し本文と最後の画面を残し、別の会話のファイルを保つ", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const { add } = await repository(dataRoot);
    const parentPath = add("parent");
    const keptPath = add("kept");
    const team = await teamParent(client, dataRoot, parentPath, {
      reuse: true,
    });
    const child = await team.delegate("removed-child");
    const borrowed = await team.delegate("borrowed-child", "kept");
    const keptTeam = await teamParent(client, dataRoot, keptPath);
    const keptChild = await keptTeam.delegate("kept-child", "parent");
    const keptFiles = new Map();
    for (const id of [keptChild.conversation, keptChild.id]) {
      const directory = join(dataRoot, "iori-host", "team-files", id);
      const files = await readdir(directory);
      assert.ok(files.length > 0);
      for (const file of files) {
        const path = join(directory, file);
        keptFiles.set(path, await readFile(path, "utf8"));
      }
    }
    const revision = "Review these files again.";
    await actorCommand(team.parent, "revise", [
      "send",
      child.id,
      "--kind",
      "revise",
      "--body",
      revision,
    ]);
    await (
      await client.terminal(child.terminalId)
    ).output("RESPONSE_TURN_DONE:2");
    stage("親のworktreeを削除しても別の会話は残る");
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(keptPath), true);
    for (const [path, body] of keptFiles)
      assert.equal(await readFile(path, "utf8"), body);

    stage("再起動後、親の会話の記録から差し戻しと子の最後の画面を読む");
    const restarted = await restart();
    const { tasks } = await restarted.request("teams.records");
    const records = tasks.filter(
      (task) => task.conversation === child.conversation,
    );
    assert.deepEqual(
      records.map((task) => task.agents[0].id).sort(),
      [child.id, borrowed.id].sort(),
    );
    const record = records.find((task) => task.agents[0].id === child.id);
    assert.equal(record.parentTerminalId, undefined);
    assert.equal(record.revisions, 1);
    const history = await restarted.request("teams.task.history", {
      taskId: record.id,
    });
    assert.equal(
      history.events.find((event) => event.kind === "Revise").body,
      revision,
    );
    assert.equal(history.childScreenArchived, true);
    assert.equal(history.childTerminalId, child.terminalId);
    const screen = await restarted.request("terminal.finalScreen", {
      terminalId: history.childTerminalId,
    });
    assert.match(screen.snapshotAnsi, /RESPONSE_TURN_DONE:2/u);
  }));

test("削除中のworktreeへの委譲だけを断り、別のworktreeでは子を起動できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, add } = await repository(dataRoot);
    const target = add("removing");
    const other = add("other");
    const team = await teamParent(client, dataRoot, path);
    const hold = await holdCommand(t);
    await client.request("workspace.commands.set", {
      path,
      removeCommand: `'${process.execPath}' -e 'require("node:net").connect(${hold.port}, "127.0.0.1")'`,
    });
    const preview = await client.request("worktrees.preview", { path: target });
    const removing = remove(client, preview, [target]);
    try {
      await hold.blocked;
      await assert.rejects(
        actorCommand(team.parent, "blocked", [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "low",
          "--title",
          "blocked",
          "--worktree",
          "removing",
          "--body",
          "Check files",
        ]),
      );
      const line = /ACTOR_RESULT:blocked:(.+)\r?\n/u;
      const output = await team.parent.output(line);
      assert.match(JSON.parse(output.match(line)[1]).text, /being removed/u);
      assert.equal((await team.delegate("allowed", "other")).cwd, other);
    } finally {
      hold.release();
      await removing;
    }
  }));

test("別の会話の子がいるworktreeの削除に失敗したら再開でき、成功後も親と子の記録を残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, add, git } = await repository(dataRoot);
    const target = add("borrowed");
    const team = await teamParent(client, dataRoot, path, { reuse: true });
    const child = await team.delegate("borrowed-task", "borrowed");
    const sibling = await team.delegate("other-task", "parent");
    const removeTarget = async () => {
      const preview = await client.request("worktrees.preview", {
        path: target,
      });
      return (await remove(client, preview, [target])).outcomes[0];
    };
    const members = async () =>
      (
        await client.request("teams.children", {
          conversation: child.conversation,
        })
      ).children;
    git(path, "worktree", "lock", "--reason", "in use", target);
    const failed = await removeTarget();
    assert.equal(failed.removed, false);
    assert.equal(failed.locked.reason, "in use");
    const stopped = (await members()).find((item) => item.id === child.id);
    assert.equal(stopped.state, "stopped");
    assert.ok(!stopped.worktreeRemoved);
    stage("同じ子に依頼し、同じTerminalで再開する");
    const resumedEvents = await client.events();
    await resumedEvents.waitFor((event) => event.type === "snapshot");
    await actorCommand(team.parent, "resume", [
      "send",
      child.id,
      "--kind",
      "request",
      "--body",
      "Continue in the worktree.",
    ]);
    await resumedEvents.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === child.id &&
        event.child.state === "running",
    );
    const worker = await client.terminal(child.terminalId);
    await worker.output("RESPONSE_READY:resume");
    await worker.output("Continue in the worktree.");
    git(path, "worktree", "unlock", target);
    stage("子だけのworktreeを削除している間も親はタスクを確認できる");
    const hold = await holdCommand(t);
    await client.request("workspace.commands.set", {
      path,
      removeCommand: `'${process.execPath}' -e 'require("node:net").connect(${hold.port}, "127.0.0.1")'`,
    });
    const removing = removeTarget();
    try {
      await hold.blocked;
      await actorCommand(team.parent, "during-removal", ["tasks"]);
    } finally {
      hold.release();
    }
    stage("削除後は対象の子だけが停止し、親は別の子と作業を続けられる");
    assert.equal((await removing).removed, true);
    const children = await members();
    const removed = children.find((item) => item.id === child.id);
    assert.equal(removed.worktreeRemoved, true);
    assert.equal(removed.state, "stopped");
    assert.equal(removed.finalScreenAvailable, true);
    assert.equal(
      children.find((item) => item.id === sibling.id).state,
      "reported",
    );
    const { terminals } = await client.request("terminal.list");
    assert.deepEqual(
      terminals.map((item) => item.id).sort(),
      [team.parentId, sibling.terminalId].sort(),
    );
    const screen = await client.request("terminal.finalScreen", {
      terminalId: removed.terminalId,
    });
    assert.match(screen.snapshotAnsi, /Continue in the worktree\./u);
    await actorCommand(team.parent, "after-removal", ["tasks"]);
  }));

test("受け入れただけで未取り込みの子のブランチは削除せずに残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child");
    await commit(git, child.cwd, "child");
    await commit(git, path, "main-moved");
    const branch = git(child.cwd, "branch", "--show-current");
    await actorCommand(team.parent, "finish", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "keep",
    ]);
    stage("子の未取り込みを知らせ、ブランチを保持する");
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const childItem = preview.items[0].worktrees.find(
      (item) => item.path === child.cwd,
    );
    assert.equal(childItem.merged, false);
    assert.equal(childItem.deleteBranch, false);
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(child.cwd), false);
    assert.equal(git(path, "branch", "--list", branch), branch);
  }));

test("別のworktreeにコミットしても取り込み済みの表示を保つ", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const kept = add("kept");
    const changed = add("changed");
    for (const tree of [kept, changed]) {
      await commit(git, tree, basename(tree));
      git(path, "merge", "--no-ff", basename(tree), "-m", "merge");
    }
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await client.request("folders.open", { path });
    const merged = (event, tree) =>
      event.worktrees.find((item) => item.path === tree)?.merged;
    const both = await events.waitFor(
      (event) =>
        event.type === "worktrees.changed" &&
        merged(event, kept) &&
        merged(event, changed),
    );
    await commit(git, changed, "new");
    const start = events.values.indexOf(both);
    await events.waitFor(
      (event) =>
        events.values.indexOf(event) > start &&
        event.type === "worktrees.changed" &&
        merged(event, changed) === false,
    );
    for (const event of events.values.slice(start))
      if (event.type === "worktrees.changed")
        assert.equal(merged(event, kept), true);
  }));

test("起動時にGitを読めなかったリポジトリの監視を履歴取得で再開する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { path, add } = await repository(dataRoot);
    await client.request("folders.open", { path });
    const gitPath = join(dataRoot, "bin", "git");
    client = await restart({ whileStopped: () => rm(gitPath) });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const first = add("during-outage");
    await symlink(
      execFileSync("which", ["git"], { encoding: "utf8" }).trim(),
      gitPath,
    );
    await client.request("folders.history");
    const added = (tree) =>
      events.waitFor(
        (event) =>
          event.type === "worktrees.changed" &&
          event.worktrees.some((item) => item.path === tree),
      );
    await added(first);
    await added(add("after-recovery"));
  }));

test("外部Gitのworktree追加と削除を接続中のClientへ知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, git, add } = await repository(dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await client.request("folders.open", { path });
    stage("外部からの追加を受け取る");
    const worktree = add("external");
    const added = await events.waitFor(
      (event) =>
        event.type === "worktrees.changed" &&
        event.repositoryPath === path &&
        event.worktrees.some((item) => item.path === worktree),
    );
    const addedIndex = events.values.indexOf(added);
    stage("外部からの削除を受け取る");
    git(path, "worktree", "remove", worktree);
    await events.waitFor(
      (event) =>
        events.values.indexOf(event) > addedIndex &&
        event.type === "worktrees.changed" &&
        event.repositoryPath === path &&
        !event.worktrees.some((item) => item.path === worktree),
    );
  }));

// reftable needs Git 2.45 or later; older Git in CI cannot create one.
const hasReftable = (() => {
  const path = mkdtempSync(join(tmpdir(), "iori-reftable-"));
  try {
    execFileSync("git", ["init", "-q", "--ref-format=reftable", path], {
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  } finally {
    rmSync(path, { recursive: true, force: true });
  }
})();

test(
  "reftableの参照変更で取り込み済みの表示を更新する",
  { skip: !hasReftable },
  (t) =>
    runHostTest(t, async ({ client, dataRoot, stage }) => {
      const { path, git, add } = await repository(dataRoot, "reftable");
      const base = git(path, "rev-parse", "HEAD");
      const worktree = add("task");
      await writeFile(
        join(path, ".git", "worktrees", "task", "iori-base-commit"),
        base,
      );
      await commit(git, worktree, "task");
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      await client.request("folders.open", { path });
      await events.waitFor(
        (event) =>
          event.type === "worktrees.changed" &&
          event.worktrees.some(
            (item) => item.path === worktree && item.merged === false,
          ),
      );
      stage("監視を始めて外部のworktree追加を受け取る");
      const marker = add("marker");
      const added = await events.waitFor(
        (event) =>
          event.type === "worktrees.changed" &&
          event.worktrees.some((item) => item.path === marker),
      );
      const addedIndex = events.values.indexOf(added);
      stage("参照だけの更新で取り込み済みになる");
      git(path, "cherry-pick", git(worktree, "rev-parse", "HEAD"));
      await events.waitFor(
        (event) =>
          events.values.indexOf(event) > addedIndex &&
          event.type === "worktrees.changed" &&
          event.worktrees.some((item) => item.path === worktree && item.merged),
      );
    }),
);

test("サイドバーから外した履歴を読む時にGitを起動しない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path } = await repository(dataRoot);
    await client.request("folders.open", { path });
    await client.request("folders.sidebar.remove", { path });
    const executable = execFileSync("which", ["git"], {
      encoding: "utf8",
    }).trim();
    const log = join(dataRoot, "git-invocations");
    const gitPath = join(dataRoot, "bin", "git");
    await rm(gitPath);
    await writeFile(
      gitPath,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${executable}' "$@"\n`,
    );
    await chmod(gitPath, 0o755);
    const history = await client.request("folders.history", {});
    assert.equal(
      history.folders.find((folder) => folder.path === path).inSidebar,
      false,
    );
    assert.equal(
      await readFile(log, "utf8").catch((error) =>
        error.code === "ENOENT" ? "" : Promise.reject(error),
      ),
      "",
    );
  }));

test("worktreeの削除でその場所のTerminalを閉じる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const worktree = add("task");
    const { terminal } = await client.request("terminal.create", {
      cwd: worktree,
    });
    const view = await client.terminal(terminal.id);
    await view.input("printf '%s%s\\n' 'BEFORE_' 'REMOVAL'\r");
    await view.output("BEFORE_REMOVAL");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.ok(
      preview.items[0].terminals.some((item) => item.id === terminal.id),
    );
    assert.equal(
      (await remove(client, preview, [worktree])).outcomes[0].removed,
      true,
    );
    assert.ok(
      !(await client.request("terminal.list")).terminals.some(
        (item) => item.id === terminal.id,
      ),
    );
  }));

test("複数の子が使うworktreeは親を削除しても残す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const first = await team.delegate("first");
    const second = await team.delegate("second", basename(first.cwd));
    assert.equal(second.cwd, first.cwd);
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    assert.equal(
      preview.items[0].children.find((child) => child.id === first.id).remove,
      false,
    );
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(first.cwd), true);
  }));

test("子のコミットをcherry-pickして編集した後は子のブランチも片付ける", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child");
    await commit(git, child.cwd, "child");
    const branch = git(child.cwd, "branch", "--show-current");
    git(path, "cherry-pick", git(child.cwd, "rev-parse", "HEAD"));
    await writeFile(join(path, "child.txt"), "main edited the line\n");
    git(path, "add", ".");
    git(path, "commit", "-m", "edit after cherry-pick");
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const item = preview.items[0].worktrees.find(
      (entry) => entry.path === child.cwd,
    );
    assert.equal(item.merged, true);
    assert.equal(item.deleteBranch, true);
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(child.cwd), false);
    assert.equal(git(path, "branch", "--list", branch), "");
  }));

test("受け入れた子とmainが似た別の変更をしても取り込み済みにしない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const lines = Array.from(
      { length: 40 },
      (_, index) => `line ${index + 1}\n`,
    ).join("");
    await writeFile(join(path, "lines.txt"), lines);
    git(path, "add", ".");
    git(path, "commit", "-m", "lines");
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child");
    await writeFile(
      join(child.cwd, "lines.txt"),
      lines.replace("line 20\n", "child twenty\n"),
    );
    git(child.cwd, "add", ".");
    git(
      child.cwd,
      "commit",
      "--author=Child <child@localhost>",
      "-m",
      "change twenty",
    );
    await writeFile(
      join(path, "lines.txt"),
      lines.replace("line 20\n", "main twenty\n"),
    );
    git(path, "add", ".");
    git(path, "commit", "-m", "change twenty");
    await actorCommand(team.parent, "finish", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "keep",
    ]);
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const item = preview.items[0].worktrees.find(
      (entry) => entry.path === child.cwd,
    );
    assert.equal(item.merged, false);
    assert.equal(item.deleteBranch, false);
    const cleanup = await client.request("worktrees.cleanup", { path });
    assert.equal(
      cleanup.items.some((entry) => entry.path === child.cwd),
      false,
    );
  }));

test("同じ作者が同じ秒に同じファイルを変えた別のcommitを取り込みと誤らない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const lines = Array.from(
      { length: 40 },
      (_, index) => `line ${index + 1}\n`,
    ).join("");
    await writeFile(join(path, "lines.txt"), lines);
    git(path, "add", ".");
    git(path, "commit", "-m", "lines");
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child");
    const branch = git(child.cwd, "branch", "--show-current");
    for (const [cwd, line, message] of [
      [child.cwd, 20, "child change"],
      [path, 35, "main change"],
    ]) {
      await writeFile(
        join(cwd, "lines.txt"),
        lines.replace(`line ${line}\n`, `${message}\n`),
      );
      git(cwd, "add", ".");
      execFileSync("git", ["-C", cwd, "commit", "-m", message], {
        stdio: "pipe",
        env: { ...process.env, GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z" },
      });
    }
    await actorCommand(team.parent, "finish", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "keep",
    ]);
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const item = preview.items[0].worktrees.find(
      (entry) => entry.path === child.cwd,
    );
    assert.equal(item.merged, false);
    assert.equal(item.deleteBranch, false);
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(git(path, "branch", "--list", branch), branch);
  }));

test("受け入れた子をcherry-pickすると取り込み済みになる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child");
    await commit(git, child.cwd, "child");
    git(path, "cherry-pick", git(child.cwd, "rev-parse", "HEAD"));
    await actorCommand(team.parent, "finish", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "keep",
    ]);
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const item = preview.items[0].worktrees.find(
      (entry) => entry.path === child.cwd,
    );
    assert.equal(item.merged, true);
    assert.equal(item.deleteBranch, true);
  }));

test("親が競合を解決して取り込み受け入れた子も片付ける", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const lines = Array.from(
      { length: 10 },
      (_, index) => `line ${index + 1}\n`,
    ).join("");
    await writeFile(join(path, "lines.txt"), lines);
    git(path, "add", ".");
    git(path, "commit", "-m", "lines");
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child");
    const branch = git(child.cwd, "branch", "--show-current");
    await writeFile(
      join(child.cwd, "lines.txt"),
      lines.replace("line 5\n", "child five\n"),
    );
    git(child.cwd, "add", ".");
    git(child.cwd, "commit", "-m", "child five");
    await writeFile(
      join(parentPath, "lines.txt"),
      lines.replace("line 5\n", "parent five\n"),
    );
    git(parentPath, "add", ".");
    execFileSync("git", ["-C", parentPath, "commit", "-m", "parent five"], {
      stdio: "pipe",
      env: { ...process.env, GIT_AUTHOR_DATE: "2020-01-01T00:00:00Z" },
    });
    assert.throws(() =>
      git(parentPath, "cherry-pick", git(child.cwd, "rev-parse", "HEAD")),
    );
    await writeFile(
      join(parentPath, "lines.txt"),
      lines.replace("line 5\n", "parent resolved five\n"),
    );
    git(parentPath, "add", ".");
    git(parentPath, "commit", "--no-edit");
    git(path, "merge", "--no-ff", "parent", "-m", "merge parent");
    await actorCommand(team.parent, "finish", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "keep",
    ]);
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const item = preview.items[0].worktrees.find(
      (entry) => entry.path === child.cwd,
    );
    assert.equal(item.merged, true);
    assert.equal(item.deleteBranch, true);
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(child.cwd), false);
    assert.equal(git(path, "branch", "--list", branch), "");
  }));

test("背景削除中の親子を通知と履歴に示し、完了後に消す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, add } = await repository(dataRoot);
    const parentPath = add("pending-parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("pending child");
    await client.request("folders.open", { path });
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    // Both Git removals wait until the gate file exists. A FIFO read by two
    // processes can close between the two writes and fail with EPIPE.
    const gate = join(dataRoot, "removal-gate");
    const gitPath = join(dataRoot, "bin", "git");
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    await rm(gitPath);
    await writeFile(
      gitPath,
      `#!/bin/sh\ncase "$*" in *"worktree remove"*) while [ ! -e '${gate}' ]; do sleep 0.05; done;; esac\nexec '${realGit}' "$@"\n`,
    );
    await chmod(gitPath, 0o755);
    stage("親子の削除中を通知と履歴から読む");
    const removal = remove(client, preview, [parentPath]);
    const pendingEvent = await team.events.waitFor(
      (event) =>
        event.type === "worktrees.changed" &&
        [parentPath, child.cwd].every((p) =>
          event.worktrees.some((item) => item.path === p && item.removing),
        ),
    );
    const history = await client.request("folders.history", {});
    const worktrees = history.folders.find(
      (folder) => folder.path === path,
    ).worktrees;
    assert.ok(
      [parentPath, child.cwd].every((p) =>
        worktrees.some((item) => item.path === p && item.removing),
      ),
    );
    // Each worktree invokes Git separately; release both removals.
    await writeFile(gate, "");
    assert.ok((await removal).outcomes.every((item) => item.removed));
    await team.events.waitFor(
      (event) =>
        team.events.values.indexOf(event) >
          team.events.values.indexOf(pendingEvent) &&
        event.type === "worktrees.changed" &&
        [parentPath, child.cwd].every(
          (p) => !event.worktrees.some((item) => item.path === p),
        ),
    );
    const done = await client.request("folders.history", {});
    assert.ok(
      [parentPath, child.cwd].every(
        (p) =>
          !done.folders
            .find((folder) => folder.path === path)
            .worktrees.some((item) => item.path === p),
      ),
    );
  }));

test("Gitのlock理由と停止したCLIの有無を失敗結果に返す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, git, add } = await repository(dataRoot);
    const locked = add("locked-busy");
    const withoutReason = add("locked-no-reason");
    const cliId = await registerScriptedCli(client, dataRoot);
    const { terminal: summary } = await client.request("cli.launch", {
      cliId,
      cwd: locked,
    });
    await (await client.terminal(summary.id)).output("ACTOR_READY");
    git(path, "worktree", "lock", "--reason", "busy", locked);
    git(path, "worktree", "lock", withoutReason);
    await client.request("folders.open", { path });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("CLIを停止してlockで失敗する");
    const preview = await client.request("worktrees.preview", { path: locked });
    const failed = (await remove(client, preview, [locked])).outcomes[0];
    assert.equal(failed.removed, false);
    assert.deepEqual(failed.locked, { reason: "busy" });
    assert.equal(failed.stopped, true);
    const pendingEvent = await events.waitFor(
      (event) =>
        event.type === "worktrees.changed" &&
        event.worktrees.some((item) => item.path === locked && item.removing),
    );
    await events.waitFor(
      (event) =>
        events.values.indexOf(event) > events.values.indexOf(pendingEvent) &&
        event.type === "worktrees.changed" &&
        event.worktrees.some((item) => item.path === locked && !item.removing),
    );
    const history = await client.request("folders.history", {});
    assert.ok(
      !history.folders
        .find((folder) => folder.path === path)
        .worktrees.find((item) => item.path === locked).removing,
    );
    stage("理由と停止対象のないlockで失敗する");
    const noReasonPreview = await client.request("worktrees.preview", {
      path: withoutReason,
    });
    const noReason = (await remove(client, noReasonPreview, [withoutReason]))
      .outcomes[0];
    assert.equal(noReason.removed, false);
    assert.deepEqual(noReason.locked, {});
    assert.equal(noReason.stopped, undefined);
  }));

test("Gitで消した直後に残ったフォルダーとsymlinkを中身ごと消す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, add } = await repository(dataRoot);
    const folder = add("residual-folder");
    const link = add("residual-link");
    const outside = join(dataRoot, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "keep.txt"), "keep\n");
    await leaveResidualAfterGitRemoval(dataRoot, outside);
    stage("残ったフォルダーを消す");
    const folderPreview = await client.request("worktrees.preview", {
      path: folder,
    });
    assert.equal(
      (await remove(client, folderPreview, [folder])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(folder), false);
    stage("残ったsymlinkはリンク先を消さずに消す");
    const linkPreview = await client.request("worktrees.preview", {
      path: link,
    });
    assert.equal(
      (await remove(client, linkPreview, [link])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(link), false);
    assert.equal(await readFile(join(outside, "keep.txt"), "utf8"), "keep\n");
    assert.equal(await exists(path), true);
  }));

test("finish --worktree removeでGitの直後に残ったフォルダーも消す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, add } = await repository(dataRoot);
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("residual child");
    const outside = join(dataRoot, "outside");
    await mkdir(outside);
    await leaveResidualAfterGitRemoval(dataRoot, outside);
    stage("子のworktreeをfinishで消す");
    await actorCommand(team.parent, "finish", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "remove",
    ]);
    assert.equal(await exists(child.cwd), false);
    assert.equal(await exists(path), true);
  }));

test("残ったフォルダーの削除失敗後も同じfinishでやり直せる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, add } = await repository(dataRoot);
    const team = await teamParent(client, dataRoot, add("parent"));
    const child = await team.delegate("retry residual child");
    await injectDeepWorktree(dataRoot, "after");
    const command = [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "remove",
    ];
    stage("残存フォルダーを削除できずfinishが失敗する");
    await assert.rejects(actorCommand(team.parent, "finish-failed", command));
    assert.equal(await exists(child.cwd), true);
    execFileSync("rm", ["-rf", join(child.cwd, "deep")]);
    stage("原因を取り除き同じfinishを再試行する");
    await actorCommand(team.parent, "finish-retry", command);
    assert.equal(await exists(child.cwd), false);
    await team.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === child.id &&
        event.child.state === "finished",
    );
    assert.equal(await exists(path), true);
  }));

test("Gitの削除が失敗しても管理情報が無ければフォルダーを残さない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { path, add } = await repository(dataRoot);
    const sidebar = add("git-fails");
    const team = await teamParent(client, dataRoot, add("parent"));
    const child = await team.delegate("git fails child");
    await injectDeepWorktree(dataRoot, "before");
    stage("Gitが削除中に失敗するサイドバーのworktreeを消す");
    const preview = await client.request("worktrees.preview", {
      path: sidebar,
    });
    assert.equal(
      (await remove(client, preview, [sidebar])).outcomes[0].removed,
      true,
    );
    assert.notEqual(
      await readFile(join(dataRoot, "git-removal-code"), "utf8"),
      "0",
    );
    assert.equal(await exists(sidebar), false);
    await rm(join(dataRoot, "git-removal-code"));
    stage("Gitが削除中に失敗する子のworktreeをfinishで消す");
    await actorCommand(team.parent, "finish-git-fails", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "remove",
      "--discard",
    ]);
    assert.notEqual(
      await readFile(join(dataRoot, "git-removal-code"), "utf8"),
      "0",
    );
    assert.equal(await exists(child.cwd), false);
    assert.equal(await exists(path), true);
  }));

// A deletion request must never turn an ordinary repository folder into a worktree.
test("未登録のサブフォルダーを削除要求に渡してもファイルを残す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, add } = await repository(dataRoot);
    for (const root of [path, add("registered")]) {
      const folder = join(root, "ordinary");
      await mkdir(folder);
      await writeFile(join(folder, "keep.txt"), "keep\n");
      const preview = await client
        .request("worktrees.preview", { path: folder })
        .catch(() => undefined);
      if (preview) await remove(client, preview, [folder]);
      assert.equal(await readFile(join(folder, "keep.txt"), "utf8"), "keep\n");
      assert.equal(preview, undefined);
    }
  }));

test("子のTerminalがコマンド実行中なら残し入力待ちなら親と削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const parentPath = add("parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("owned");
    const { terminal } = await client.request("terminal.create", {
      cwd: child.cwd,
    });
    const view = await client.terminal(terminal.id);
    await view.input(
      "node -e \"console.log('BUSY_' + 'CHILD');setInterval(()=>{},1000)\"\r",
    );
    await view.output("BUSY_CHILD");
    const busy = await client.request("worktrees.preview", {
      path: parentPath,
    });
    assert.equal(
      busy.items[0].children.find((item) => item.id === child.id).remove,
      false,
    );
    await view.input("\u0003");
    await view.input("printf '%s%s\\n' 'IDLE_' 'CHILD'\r");
    await view.output("IDLE_CHILD");
    const idle = await client.request("worktrees.preview", {
      path: parentPath,
    });
    assert.equal(
      idle.items[0].children.find((item) => item.id === child.id).remove,
      true,
    );
    assert.equal(
      (await remove(client, idle, [parentPath])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(child.cwd), false);
    assert.equal(
      (await client.request("terminal.list")).terminals.some(
        (item) => item.id === terminal.id,
      ),
      false,
    );
  }));

test("squash済みで変更のないworktreeを片付ける", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("squashed");
    await commit(git, worktree, "squashed");
    git(path, "merge", "--squash", "squashed");
    git(path, "commit", "-m", "squash");
    const preview = await client.request("worktrees.cleanup", { path });
    assert.deepEqual(
      preview.items.map((item) => item.path),
      [worktree],
    );
    assert.equal(preview.items[0].merged, true);
    assert.equal(
      (await remove(client, preview, [worktree])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(worktree), false);
    assert.equal(git(path, "branch", "--list", "squashed"), "");
  }));

test("rebaseの途中で作ったcommitと元のブランチを知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("rebasing");
    await commit(git, worktree, "first");
    await writeFile(join(worktree, "base.txt"), "branch\n");
    git(worktree, "add", ".");
    git(worktree, "commit", "-m", "conflict");
    await writeFile(join(path, "base.txt"), "main\n");
    git(path, "add", ".");
    git(path, "commit", "-m", "main conflict");
    assert.throws(() => git(worktree, "rebase", "main"));
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].rebasingBranch, "rebasing");
    assert.equal(preview.items[0].detachedCommits, 1);
  }));

test("commitのないブランチをworktreeと一緒に削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("empty");
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    assert.equal(preview.items[0].deleteBranch, true);
    assert.equal(
      (await remove(client, preview, [worktree])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(worktree), false);
    assert.equal(git(path, "branch", "--list", "empty"), "");
  }));

test("親子の削除失敗後に子だけを選び、親と他の子を残す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("retry-parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const locked = await team.delegate("locked child");
    const other = await team.delegate("other child");
    git(path, "worktree", "lock", "--reason", "retry lock", locked.cwd);
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    const failed = await remove(client, preview, [parentPath]);
    assert.ok(failed.outcomes.some((item) => !item.removed));
    assert.equal(await exists(parentPath), true);
    assert.equal(await exists(locked.cwd), true);
    assert.equal(await exists(other.cwd), true);
    git(path, "worktree", "unlock", locked.cwd);
    const retry = await client.request("worktrees.preview", {
      path: locked.cwd,
    });
    assert.equal(
      (await remove(client, retry, [locked.cwd])).outcomes[0].removed,
      true,
    );
    assert.equal(await exists(locked.cwd), false);
    assert.equal(await exists(parentPath), true);
    assert.equal(await exists(other.cwd), true);
  }));

test("取り込み済みの親子を一つの候補にまとめ、空の子も削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("group-parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("merged child");
    const empty = await team.delegate("empty child");
    await commit(git, child.cwd, "child");
    git(
      parentPath,
      "merge",
      "--no-ff",
      git(child.cwd, "branch", "--show-current"),
      "-m",
      "merge child",
    );
    git(path, "merge", "--no-ff", "group-parent", "-m", "merge parent");
    const preview = await client.request("worktrees.cleanup", { path });
    assert.deepEqual(
      preview.items.map((item) => item.path),
      [parentPath],
    );
    assert.deepEqual(
      preview.items[0].worktrees.map((item) => item.path).sort(),
      [child.cwd, empty.cwd].sort(),
    );
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    for (const target of [parentPath, child.cwd, empty.cwd])
      assert.equal(await exists(target), false);
  }));

test("取り込み済みのworktreeの削除候補に作業中の子を表示し、終了後は表示しない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("parent");
    await commit(git, parentPath, "parent");
    git(path, "merge", "--no-ff", "parent", "-m", "merge parent");
    const team = await teamParent(client, dataRoot, parentPath);
    const child = await team.delegate("child", "parent");
    const terminal = await client.terminal(child.terminalId);
    await terminal.input("AUTO_INTERRUPT\r");
    await terminal.output("RESPONSE_ACTIVE");
    await team.events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === child.terminalId &&
        event.terminal.cliStatus?.state === "active",
    );
    const legacy = await client.request("worktrees.cleanup", { path });
    assert.deepEqual(legacy.items, []);
    const working = await client.request("worktrees.cleanup", {
      path,
      includeAll: true,
    });
    assert.deepEqual(
      working.items.map((item) => item.path),
      [parentPath],
    );
    assert.deepEqual(working.items[0].working, [
      { id: child.id, name: child.title, state: "running" },
    ]);
    assert.deepEqual(working.working, working.items[0].working);
    await actorCommand(team.parent, "finish", [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "verified",
      "--worktree",
      "keep",
    ]);
    const finished = await client.request("worktrees.cleanup", {
      path,
      includeAll: true,
    });
    assert.deepEqual(
      finished.items.map((item) => item.path),
      [parentPath],
    );
    assert.equal(finished.items[0].working, undefined);
  }));

test("親のworktree削除で親子のCLIプロセスを停止する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { add } = await repository(dataRoot);
    const parentPath = add("process-parent");
    const existing = add("process-existing");
    const team = await teamParent(client, dataRoot, parentPath, {}, true);
    const child = await team.delegate("process child");
    await team.delegate("shared child", basename(child.cwd));
    await team.delegate("existing child", "process-existing");
    const entries = (await readFile(join(dataRoot, "cli-pids"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => {
        const separator = line.lastIndexOf(" ");
        return [line.slice(0, separator), Number(line.slice(separator + 1))];
      });
    const pids = entries
      .filter(([cwd]) => [parentPath, child.cwd, existing].includes(cwd))
      .map(([, pid]) => pid);
    assert.equal(pids.length, 4);
    for (const pid of pids) {
      assert.ok(pid);
      process.kill(pid, 0);
    }
    const preview = await client.request("worktrees.preview", {
      path: parentPath,
    });
    assert.equal(
      (await remove(client, preview, [parentPath])).outcomes[0].removed,
      true,
    );
    for (const pid of pids)
      assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
    assert.equal(await exists(existing), true);
  }));

for (const [scenario, command] of [
  ["マージした子のブランチも削除する", ["merge", "--no-edit"]],
  ["cherry-pickした子のブランチも削除する", ["cherry-pick"]],
  ["取り込んでいない子のブランチは残す", undefined],
]) {
  test(`finish --worktree removeは親の作業ブランチに${scenario}`, (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { path, git, add } = await repository(dataRoot);
      git(path, "update-ref", "refs/remotes/origin/main", "main");
      const parentPath = add("feature");
      const team = await teamParent(client, dataRoot, parentPath);
      const child = await team.delegate("child");
      const branch = git(child.cwd, "branch", "--show-current");
      await commit(git, child.cwd, "child-change");
      await commit(git, parentPath, "parent-change");
      if (command) git(parentPath, ...command, branch);

      const result = await actorCommand(team.parent, "finish", [
        "finish",
        child.id,
        "--decision",
        "accept",
        "--reason",
        "accepted",
        "--worktree",
        "remove",
      ]);
      assert.equal(await exists(child.cwd), false);
      assert.equal(
        git(path, "branch", "--list", branch),
        command ? "" : branch,
      );
      if (!command)
        assert.match(result.text, /kept because it has unmerged commits/);
    }));
}

test("finish --worktree removeはmainへの取り込みや--discardの指定に応じて子のブランチを削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const parentPath = add("finish-branch-parent");
    const team = await teamParent(client, dataRoot, parentPath);

    // 1. 取り込み済みの子を accept + --worktree remove → ブランチが消える
    const mergedChild = await team.delegate("merged finish child");
    const mergedBranch = git(mergedChild.cwd, "branch", "--show-current");
    await commit(git, mergedChild.cwd, "merged-change");
    git(path, "merge", "--no-ff", mergedBranch, "-m", "merge child");
    const mergedResult = await actorCommand(team.parent, "finish-merged", [
      "finish",
      mergedChild.id,
      "--decision",
      "accept",
      "--reason",
      "merged",
      "--worktree",
      "remove",
    ]);
    assert.equal(await exists(mergedChild.cwd), false);
    assert.equal(git(path, "branch", "--list", mergedBranch), "");
    assert.match(mergedResult.text, /deleted/i);

    // 2. 作ってからのコミットが無い子を reject + --worktree remove → ブランチが消える
    const emptyChild = await team.delegate("empty finish child");
    const emptyBranch = git(emptyChild.cwd, "branch", "--show-current");
    const emptyResult = await actorCommand(team.parent, "finish-empty", [
      "finish",
      emptyChild.id,
      "--decision",
      "reject",
      "--reason",
      "no changes",
      "--worktree",
      "remove",
    ]);
    assert.equal(await exists(emptyChild.cwd), false);
    assert.equal(git(path, "branch", "--list", emptyBranch), "");
    assert.match(emptyResult.text, /deleted/i);

    // 3a. 取り込まれていないコミットのある子を reject + --worktree remove（--discard 無し）→ ブランチが残る
    const unmergedChild = await team.delegate("unmerged finish child");
    const unmergedBranch = git(unmergedChild.cwd, "branch", "--show-current");
    await commit(git, unmergedChild.cwd, "unmerged-change");
    const keptResult = await actorCommand(team.parent, "finish-kept", [
      "finish",
      unmergedChild.id,
      "--decision",
      "reject",
      "--reason",
      "not merged",
      "--worktree",
      "remove",
    ]);
    assert.equal(await exists(unmergedChild.cwd), false);
    assert.equal(git(path, "branch", "--list", unmergedBranch), unmergedBranch);
    assert.match(keptResult.text, /kept/i);

    // 3b. 同じ状態で --discard を付けると消える
    const discardedChild = await team.delegate("discarded finish child");
    const discardedBranch = git(discardedChild.cwd, "branch", "--show-current");
    await commit(git, discardedChild.cwd, "discarded-change");
    const discardedResult = await actorCommand(
      team.parent,
      "finish-discarded",
      [
        "finish",
        discardedChild.id,
        "--decision",
        "reject",
        "--reason",
        "discarded",
        "--worktree",
        "remove",
        "--discard",
      ],
    );
    assert.equal(await exists(discardedChild.cwd), false);
    assert.equal(git(path, "branch", "--list", discardedBranch), "");
    assert.match(discardedResult.text, /deleted \(was [0-9a-f]+\)/);
  }));

test("finish --worktree remove --discard は子が切り替えた先のユーザーのブランチを削除しない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    git(path, "switch", "-c", "user-feature");
    await commit(git, path, "user-work");
    git(path, "switch", "-");
    const parentPath = add("finish-switched-parent");
    const team = await teamParent(client, dataRoot, parentPath);

    const child = await team.delegate("switched branch child");
    git(child.cwd, "switch", "user-feature");

    const result = await actorCommand(team.parent, "finish-switched", [
      "finish",
      child.id,
      "--decision",
      "reject",
      "--reason",
      "switched branch",
      "--worktree",
      "remove",
      "--discard",
    ]);
    assert.equal(await exists(child.cwd), false);
    assert.equal(git(path, "branch", "--list", "user-feature"), "user-feature");
    assert.match(result.text, /not the branch iori created/);
  }));

test("コミット0件のリポジトリでworktrees.optionsはnoCommitsを返しコミット後は返さない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await symlink(
      execFileSync("which", ["git"], { encoding: "utf8" }).trim(),
      join(dataRoot, "bin", "git"),
    );
    const path = join(dataRoot, "empty-repository");
    await mkdir(path);
    const git = (...args) =>
      execFileSync("git", ["-C", path, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Worktree E2E");
    git("config", "user.email", "worktree@localhost");
    const empty = await client.request("worktrees.options", { path });
    assert.equal(empty.noCommits, true);
    await writeFile(join(path, "base.txt"), "base\n");
    git("add", ".");
    git("commit", "-m", "initial");
    const committed = await client.request("worktrees.options", { path });
    assert.equal(Object.hasOwn(committed, "noCommits"), false);
  }));

test("ワークスペースの実行コマンドを共有し、Git の設定変更を通知する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, add } = await repository(dataRoot);
    const worktree = add("settings");
    const commands = [
      {
        id: "dev",
        name: "Dev",
        command:
          'printf "%s|%s|%s\\n" "$IORI_PORT" "$IORI_WORKTREE_PATH" "$IORI_ROOT_PATH"',
      },
    ];
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const settings = await client.request("workspace.commands.set", {
      path: worktree,
      commands,
      setupCommand: "make setup",
      removeCommand: "make clean",
    });
    assert.deepEqual(settings, {
      workspacePath: path,
      isGit: true,
      commands,
      setupCommand: "make setup",
      removeCommand: "make clean",
    });
    assert.deepEqual(
      (
        await events.waitFor(
          (event) =>
            event.type === "workspace.commands.changed" &&
            event.workspacePath === path,
        )
      ).settings,
      settings,
    );
    assert.deepEqual(
      await client.request("workspace.commands.get", { path }),
      settings,
    );
    assert.equal(
      (await client.request("repository.git.settings", { path })).setupCommand,
      "make setup",
    );
    await client.request("repository.git.set", {
      path,
      setupCommand: "make init",
    });
    assert.equal(
      (await client.request("workspace.commands.get", { path: worktree }))
        .setupCommand,
      "make init",
    );
    const folder = join(dataRoot, "plain");
    await mkdir(folder);
    const plain = await client.request("workspace.commands.set", {
      path: folder,
      commands,
      setupCommand: "unused",
      removeCommand: "unused",
    });
    assert.deepEqual(plain, {
      workspacePath: folder,
      isGit: false,
      commands,
      setupCommand: "",
      removeCommand: "",
    });
    assert.deepEqual(
      await client.request("workspace.commands.get", { path: folder }),
      plain,
    );
    const opened = await client.request("folders.open", { path: folder });
    const { terminal } = await client.request("workspace.commands.run", {
      cwd: folder,
      commandId: "dev",
    });
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === terminal.id &&
        event.terminal.runCommand?.state === "exited",
    );
    const saved = (await client.request("terminal.list")).terminals.find(
      (item) => item.id === terminal.id,
    );
    assert.equal(saved.runCommand.exitCode, 0);
    await (
      await client.terminal(terminal.id, { cols: 500 })
    ).output([opened.folder.port, folder, folder].join("|"));
  }));

test("履歴の優先取得は別のリポジトリを待たず、履歴順とポートの割り当てを変更しない", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const { path, add } = await repository(dataRoot);
    const other = join(dataRoot, "other");
    execFileSync("git", ["init", "-q", other]);
    const { folder } = await client.request("folders.open", { path });
    const { folder: recent } = await client.request("folders.open", {
      path: other,
    });
    const linked = join(dataRoot, "linked");
    const hold = await holdCommand(t);
    const gitPath = join(dataRoot, "bin", "git");
    const git = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    try {
      client = await restart({
        whileStopped: async () => {
          add("linked");
          await rm(gitPath);
          await writeFile(
            gitPath,
            `#!/bin/sh
if [ "$2" = '${other}' ] && [ "$4" = "--show-toplevel" ]; then
  '${process.execPath}' -e 'require("node:net").connect(${hold.port}, "127.0.0.1")'
fi
exec '${git}' "$@"
`,
            { mode: 0o755 },
          );
        },
      });
      await hold.blocked;
      stage(
        "ほかのリポジトリの検証を待たず、停止中に追加したworktreeを取得する",
      );
      const events = await client.events();
      await events.waitFor((event) =>
        event.type === "snapshot"
          ? event.folders.some((item) =>
              item.worktrees?.some((tree) => tree.path === linked),
            )
          : event.type === "worktrees.changed" &&
            event.worktrees.some((tree) => tree.path === linked),
      );
      const priority = (priorityPath) =>
        client.request("folders.history", { priorityPath });
      const partial = await priority(linked);
      assert.equal(partial.partial, true);
      assert.deepEqual(
        partial.folders.map((item) => item.path),
        [path],
      );
      assert.equal(partial.folders[0].port, folder.port);
      assert.equal(partial.folders[0].openedAt, folder.openedAt);
      assert.deepEqual(await priority(dataRoot), {
        folders: [],
        partial: true,
      });
      const full = await client.request("folders.history");
      assert.equal(full.partial, undefined);
      assert.deepEqual(
        full.folders.map(({ path, openedAt }) => [path, openedAt]),
        [
          [other, recent.openedAt],
          [path, folder.openedAt],
        ],
      );
      assert.ok(
        full.folders[1].worktrees.find((item) => item.path === linked).port,
      );
      assert.equal(
        partial.folders[0].worktrees.find((item) => item.path === linked).port,
        full.folders[1].worktrees.find((item) => item.path === linked).port,
      );
    } finally {
      hold.release();
    }
  }));

test("ポート割り当てを再起動後も保持し、実行コマンドを同じタブで停止・再実行する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { path, add, git } = await repository(dataRoot);
    const cwd = add("run");
    const external = add("external");
    const set = (command) =>
      client.request("workspace.commands.set", {
        path,
        commands: command ? [{ id: "run", name: "Run", command }] : [],
      });
    const run = () =>
      client.request("workspace.commands.run", { cwd, commandId: "run" });
    const opened = await client.request("folders.open", { path });
    const port = opened.folder.worktrees.find((item) => item.path === cwd).port;
    const ports = [
      opened.folder.port,
      ...opened.folder.worktrees
        .filter((item) => item.path !== path)
        .map((item) => item.port),
    ];
    assert.equal(new Set(ports).size, ports.length);
    const expected = [port, cwd, path].join("|");
    const print =
      'printf "%s|%s|%s\\n" "$IORI_PORT" "$IORI_WORKTREE_PATH" "$IORI_ROOT_PATH"';
    const shell = await client.request("terminal.create", { cwd });
    const view = await client.terminal(shell.terminal.id, { cols: 500 });
    await view.input(print + "\r");
    await view.output(expected);
    await set(print + "; read -r line");
    const [first, second] = await Promise.all([run(), run()]);
    assert.equal(first.terminal.id, second.terminal.id);
    assert.equal(first.terminal.runCommand.state, "running");
    const terminalId = first.terminal.id;
    await (await client.terminal(terminalId, { cols: 500 })).output(expected);
    client = await restart({
      whileStopped: () => git(path, "worktree", "remove", external),
    });
    const changes = await client.events();
    await changes.waitFor((event) => {
      const trees =
        event.type === "snapshot"
          ? event.folders?.find((item) => item.workspacePath === path)
              ?.worktrees
          : event.type === "worktrees.changed" && event.worktrees;
      return trees && !trees.some((tree) => tree.path === external);
    });
    const folder = (await client.request("folders.history")).folders.find(
      (folder) => folder.workspacePath === path,
    );
    assert.equal(folder.worktrees.find((item) => item.path === cwd).port, port);
    assert.ok(!folder.worktrees.some((item) => item.path === external));
    assert.equal((await run()).terminal.id, terminalId);
    const liveRestart = await client.request("workspace.commands.restart", {
      terminalId,
    });
    assert.equal(liveRestart.terminal.id, terminalId);
    assert.equal(liveRestart.terminal.runCommand.state, "running");
    const stopped = await client.request("workspace.commands.stop", {
      terminalId,
    });
    assert.equal(stopped.terminal.runCommand.state, "exited");
    assert.equal(stopped.terminal.runCommand.exitCode, undefined);
    assert.equal(typeof stopped.terminal.exitCode, "number");
    await (await client.terminal(terminalId, { cols: 500 })).output(expected);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await set("printf 'RESTARTED\\n'; exit 23");
    assert.equal((await run()).terminal.id, terminalId);
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === terminalId &&
        event.terminal.runCommand?.exitCode === 23,
    );
    await (await client.terminal(terminalId)).output("RESTARTED");
    await set(null);
    const rerun = await client.request("workspace.commands.restart", {
      terminalId,
    });
    assert.equal(
      rerun.terminal.runCommand.command,
      "printf 'RESTARTED\\n'; exit 23",
    );
    assert.equal(rerun.terminal.id, terminalId);
  }));

test("削除前コマンドで後続の候補に増えたファイルは再確認し、同じパスの追記ならそのまま削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const clean = add("clean");
    const worktree = add("draft");
    for (const cwd of [clean, worktree]) {
      await commit(git, cwd, basename(cwd));
      git(path, "merge", "--no-ff", basename(cwd), "-m", "merge");
    }
    await client.request("workspace.commands.set", {
      path,
      removeCommand: 'echo new >> "$IORI_ROOT_PATH/../draft/new.txt"',
    });
    const preview = await client.request("worktrees.cleanup", { path });
    const confirm = ({ id, items }) =>
      client.request("worktrees.remove", {
        previewId: id,
        paths: items.map((item) => item.path),
        branches: [],
        recheck: true,
      });
    const changed = await confirm(preview);
    assert.deepEqual(changed.outcomes, [{ path: clean, removed: true }]);
    assert.deepEqual(
      changed.preview.items.map((item) => item.path),
      [worktree],
    );
    assert.deepEqual(changed.preview.items[0].changes.paths, ["new.txt"]);
    assert.equal(
      await readFile(join(worktree, "new.txt"), "utf8"),
      "new\nnew\n",
    );
    assert.equal((await confirm(changed.preview)).outcomes[0].removed, true);
    assert.equal(await exists(worktree), false);
  }));

test("削除前コマンドで退避コミットが増えたらブランチとworktreeを保持する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, git, add } = await repository(dataRoot);
    const worktree = add("backup");
    await client.request("workspace.commands.set", {
      path,
      removeCommand:
        "echo saved > saved.txt && git add saved.txt && git commit -m backup",
    });
    const preview = await client.request("worktrees.preview", {
      path: worktree,
    });
    const result = await client.request("worktrees.remove", {
      previewId: preview.id,
      paths: [worktree],
      branches: [],
      recheck: true,
    });
    assert.deepEqual(result.outcomes, []);
    assert.equal(result.preview.items[0].deleteBranch, false);
    assert.equal(result.preview.items[0].commits, 1);
    assert.equal(git(path, "show", "backup:saved.txt"), "saved");
    assert.equal(await exists(worktree), true);
  }));

test("削除前コマンドは対話シェルで実行し、失敗時は worktree を保持して再試行できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, add } = await repository(dataRoot);
    const first = add("first");
    const second = add("second");
    await client.request("terminal.defaultShell.set", { shell: "bash" });
    const opened = await client.request("folders.open", { path });
    const port = opened.folder.worktrees.find(
      (item) => item.path === first,
    ).port;
    const command =
      'printf "%s|%s|%s" "$IORI_PORT" "$IORI_WORKTREE_PATH" "$IORI_ROOT_PATH" >&2; exit 37';
    await client.request("workspace.commands.set", {
      path,
      removeCommand: command,
    });
    const preview = await client.request("worktrees.preview", { path: first });
    assert.equal(preview.items[0].removeCommand, command);
    const failed = (await remove(client, preview, [first])).outcomes[0];
    assert.equal(failed.removed, false);
    assert.equal(failed.removeCommandFailed.exitCode, 37);
    assert.ok(
      failed.removeCommandFailed.output.includes([port, first, path].join("|")),
    );
    assert.equal(await exists(first), true);
    const retained = await client.request("folders.open", { path });
    assert.equal(
      retained.folder.worktrees.find((item) => item.path === first).port,
      port,
    );
    const retry = await client.request("worktrees.preview", { path: first });
    const skipped = await client.request("worktrees.remove", {
      previewId: retry.id,
      paths: [first],
      branches: [],
      skipRemoveCommand: true,
    });
    assert.equal(skipped.outcomes[0].removed, true);
    assert.equal(await exists(first), false);
    await client.request("workspace.commands.set", {
      path,
      removeCommand:
        'case "$-" in *i*) pwd > "$IORI_ROOT_PATH/removed-path";; *) exit 42;; esac',
    });
    const success = await client.request("worktrees.preview", { path: second });
    assert.equal(
      (await remove(client, success, [second])).outcomes[0].removed,
      true,
    );
    assert.equal(
      (await readFile(join(path, "removed-path"), "utf8")).trim(),
      second,
    );
    assert.equal(await exists(second), false);
    assert.equal(failed.error, undefined);
  }));

test("finish の削除前コマンドが失敗したら子の worktree を保持し、明示したスキップで削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { path, add } = await repository(dataRoot);
    const team = await teamParent(client, dataRoot, add("parent"));
    const child = await team.delegate("remove hook");
    await client.request("workspace.commands.set", {
      path,
      removeCommand:
        "printf DISCARD_ME; printf %05000d 0; printf blocked; exit 13",
    });
    const command = [
      "finish",
      child.id,
      "--decision",
      "accept",
      "--reason",
      "accepted",
      "--worktree",
      "remove",
    ];
    await assert.rejects(actorCommand(team.parent, "finish-blocked", command));
    const resultLine = /ACTOR_RESULT:finish-blocked:(.+)\r?\n/u;
    const output = await team.parent.output(resultLine);
    const { text } = JSON.parse(output.match(resultLine)[1]);
    assert.match(
      text,
      /^Worktree removal command failed \(exit 13\)\.\n.*blocked/su,
    );
    assert.ok(Buffer.byteLength(text.split("\n").slice(1).join("\n")) <= 4096);
    assert.doesNotMatch(text, /DISCARD_ME/u);
    assert.equal(await exists(child.cwd), true);
    const { children } = await client.request("teams.children", {
      conversation: child.conversation,
    });
    const stopped = children.find((item) => item.id === child.id);
    assert.equal(stopped.state, "stopped");
    assert.ok(!stopped.finalScreenAvailable);
    const { terminals } = await client.request("terminal.list");
    assert.ok(terminals.some((item) => item.id === child.terminalId));
    await actorCommand(team.parent, "finish-skip", [
      ...command,
      "--skip-remove-command",
    ]);
    assert.equal(await exists(child.cwd), false);
  }));

test("再起動直後も複数のClientがマージ判定を待たずに一覧を取得し、削除時は最新の状態を確認する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const { path, git, add } = await repository(dataRoot);
    const linked = add("picked");
    await commit(git, linked, "picked");
    git(path, "cherry-pick", git(linked, "rev-parse", "HEAD"));
    const { folder } = await client.request("folders.open", { path });
    const listing = await holdCommand(t);
    const hold = await holdCommand(t);
    const log = join(dataRoot, "git-list");
    const gitPath = join(dataRoot, "bin", "git");
    const executable = execFileSync("which", ["git"], {
      encoding: "utf8",
    }).trim();
    let second, events;
    try {
      stage("Gitのマージ判定を保留する");
      client = await restart({
        whileStopped: async () => {
          await rm(gitPath);
          await writeFile(
            gitPath,
            `#!/bin/sh
case "$*" in
  *"rev-list --count"*) '${process.execPath}' -e 'require("node:net").connect(${hold.port}, "127.0.0.1")' ;;
  *"worktree list"*) echo list >> '${log}'
    '${process.execPath}' -e 'require("node:net").connect(${listing.port}, "127.0.0.1").on("error",()=>{})' ;;
esac
exec '${executable}' "$@"
`,
            { mode: 0o755 },
          );
        },
      });
      await listing.blocked;
      second = await connectClient(dataRoot);
      events = await client.events();
      const snapshot = await events.waitFor(
        (event) => event.type === "snapshot",
      );
      const tree = (folder) =>
        folder.worktrees.find((item) => item.path === linked);
      assert.deepEqual(tree(snapshot.folders[0]), tree(folder));
      assert.equal(tree(snapshot.folders[0]).merged, undefined);
      assert.deepEqual(
        (await client.request("folders.history")).folders,
        snapshot.folders,
      );
      listing.release();
      await hold.blocked;
      stage("複数のClientが同時に取得する");

      const results = await Promise.all(
        [client, second, client, second].map((connection) =>
          connection.request("folders.history"),
        ),
      );
      for (const result of results)
        assert.deepEqual(result.folders, snapshot.folders);
      assert.equal(await readFile(log, "utf8"), "list\n");
    } finally {
      listing.release();
      await rm(gitPath);
      await symlink(executable, gitPath);
      hold.release();
      await second?.close();
    }
    stage("マージ結果の通知後に追加のコミットを作り、削除時の判定を確認する");
    await events.waitFor(
      (event) =>
        event.type === "worktrees.changed" &&
        event.worktrees.some((tree) => tree.path === linked && tree.merged),
    );
    await commit(git, linked, "new");
    const preview = await client.request("worktrees.preview", { path: linked });
    assert.equal(preview.items[0].merged, false);
    assert.equal(preview.items[0].deleteBranch, false);
    assert.ok((await remove(client, preview, [linked])).outcomes[0].removed);
    assert.equal(git(path, "branch", "--list", "picked"), "picked");
    assert.ok(
      !(await client.request("folders.history")).folders[0].worktrees.some(
        (tree) => tree.path === linked,
      ),
    );
    const created = await create(client, path, "fresh");
    assert.ok(
      (await client.request("folders.history")).folders[0].worktrees.some(
        (tree) => tree.path === created.path,
      ),
    );
  }));
