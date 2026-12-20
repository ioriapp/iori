import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { linkGit } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

test("フォルダーを開いた後のgit initを通知する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    await linkGit(join(dataRoot, "bin"));
    const path = join(dataRoot, "folder");
    await mkdir(path);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const opened = await client.request("folders.open", { path });
    assert.equal(opened.folder.kind, "folder");
    const openedEvent = await events.waitFor(
      (event) => event.type === "folders.changed",
    );
    const openedIndex = events.values.indexOf(openedEvent);
    stage("git init後の変更通知を受け取る");
    execFileSync("git", ["init", "-q", path]);
    await events.waitFor(
      (event) =>
        events.values.indexOf(event) > openedIndex &&
        event.type === "folders.changed",
    );
    const history = await client.request("folders.history", {});
    const folder = history.folders.find((item) => item.path === path);
    assert.equal(folder.kind, "git");
    assert.equal(folder.inSidebar, true);
    assert.ok(folder.worktrees.some((worktree) => worktree.path === path));
  }));

test("Host停止中にgit initしたフォルダーを履歴から認識する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    await linkGit(join(dataRoot, "bin"));
    const path = join(dataRoot, "folder");
    await mkdir(path);
    await client.request("folders.open", { path });
    client = await restart({
      whileStopped: () => execFileSync("git", ["init", "-q", path]),
    });
    const events = await client.events();
    await events.waitFor(
      (event) =>
        event.type === "folders.changed" ||
        (event.type === "snapshot" &&
          event.folders.some(
            (item) => item.path === path && item.kind === "git",
          )),
    );
    const history = await client.request("folders.history", {});
    const folder = history.folders.find((item) => item.path === path);
    assert.equal(folder.kind, "git");
    assert.equal(folder.inSidebar, true);
    assert.ok(folder.worktrees.some((worktree) => worktree.path === path));
  }));

test("初回のsnapshotに一覧を含め、大きい一覧は個別に取得できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    await client.request("folders.open", { path: dataRoot });
    const { terminal } = await client.request("terminal.create", {
      cwd: dataRoot,
    });
    const snapshot = async () =>
      (await client.events()).waitFor((event) => event.type === "snapshot");
    const first = await snapshot();
    assert.ok(first.instanceId);
    assert.equal(first.instanceId, first.host.instanceId);
    assert.deepEqual(
      first.folders,
      (await client.request("folders.history")).folders,
    );
    assert.deepEqual(
      first.terminals.map((item) => item.id),
      [terminal.id],
    );
    client = await restart({
      whileStopped: () => {
        const db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
        try {
          const insert = db.prepare(
            "INSERT INTO folder_history VALUES (?, ?, 'folder', 1)",
          );
          db.exec("BEGIN");
          for (let i = 0; i < 1500; i++) {
            const path = join(dataRoot, "a".repeat(180) + i);
            insert.run(path, path);
          }
          db.exec("COMMIT");
        } finally {
          db.close();
        }
      },
    });
    const next = await snapshot();
    assert.equal(next.folders, undefined);
    assert.deepEqual(
      next.terminals.map((item) => item.id),
      [terminal.id],
    );
    assert.equal(
      (await client.request("folders.history")).folders.length,
      1501,
    );
    assert.equal(
      (await client.request("terminal.list")).terminals[0].id,
      terminal.id,
    );
  }));

test("Terminal一覧が大きくても初回のsnapshotにフォルダー一覧を含める", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    await client.request("folders.open", { path: dataRoot });
    const count = 1024;
    client = await restart({
      whileStopped: () => {
        using db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
        const insert = db.prepare(
          `INSERT INTO terminals
            (id, shell, cwd, title, state, exit_code, cols, rows, last_desktop_cols, last_desktop_rows, created_at)
           VALUES (?, 'bash', ?, ?, 'exited', 0, 80, 24, 80, 24, ?)`,
        );
        db.exec("BEGIN");
        for (let i = 0; i < count; i++)
          insert.run(`terminal-${i}`, dataRoot, "作業".repeat(90), i);
        db.exec("COMMIT");
      },
    });
    const events = await client.events();
    const snapshot = await events.waitFor((event) => event.type === "snapshot");
    assert.deepEqual(
      snapshot.folders,
      (await client.request("folders.history")).folders,
    );
    assert.equal(snapshot.terminals, undefined);
    const { terminals } = await client.request("terminal.list");
    assert.equal(terminals.length, count);
    assert.ok(Buffer.byteLength(JSON.stringify(terminals)) > 512 * 1024);
  }));
