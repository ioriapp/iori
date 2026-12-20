import assert from "node:assert/strict";
import { mkdir, readFile, rmdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { linkGit } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

test("作成したフォルダーのパスをそのままGitでないワークスペースとして開ける", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await linkGit(join(dataRoot, "bin"));
    const created = await client.request("folders.create", {
      parentPath: dataRoot,
      name: "new project",
    });
    assert.equal(created.path, join(dataRoot, "new project"));
    const { folder } = await client.request("folders.open", {
      path: created.path,
    });
    assert.equal(folder.workspacePath, created.path);
    assert.equal(folder.kind, "folder");
  }));

test("同名のフォルダーやファイルがあれば作成を拒否し、既存の内容を保つ", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const file = join(dataRoot, "existing-file");
    await mkdir(join(dataRoot, "existing-folder"));
    await writeFile(file, "original content");
    for (const name of ["existing-folder", "existing-file"]) {
      await assert.rejects(
        client.request("folders.create", { parentPath: dataRoot, name }),
        /\(already_exists\)/u,
      );
    }
    assert.equal(await readFile(file, "utf8"), "original content");
  }));

test("親のパスが存在しない場合とファイルの場合に、それぞれの理由で作成を拒否する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const missing = join(dataRoot, "missing");
    await assert.rejects(
      client.request("folders.create", { parentPath: missing, name: "child" }),
      /\(path_not_found\)/u,
    );
    await assert.rejects(stat(missing), { code: "ENOENT" });

    const file = join(dataRoot, "file");
    await writeFile(file, "parent file");
    await assert.rejects(
      client.request("folders.create", { parentPath: file, name: "child" }),
      /\(not_a_directory\)/u,
    );
    assert.equal(await readFile(file, "utf8"), "parent file");
  }));

test("ポートが5000枠埋まると、実在・登録中・稼働中の予約を保ち削除済みの枠を再利用する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const present = join(dataRoot, "present");
    const sidebar = join(dataRoot, "sidebar");
    const running = join(dataRoot, "running");
    const saved = new Map();
    for (const path of [present, sidebar, running]) {
      await mkdir(path);
      const { folder } = await client.request("folders.open", { path });
      saved.set(path, folder.port);
      if (path !== sidebar)
        await client.request("folders.sidebar.remove", { path });
    }
    await client.request("terminal.create", { cwd: running });
    const file = join(dataRoot, "iori-host", "host.sqlite");
    client = await restart({
      whileStopped: async () => {
        await rmdir(sidebar);
        await rmdir(running);
        using db = new DatabaseSync(file);
        db.exec("BEGIN");
        const insert = db.prepare(
          "INSERT OR IGNORE INTO worktree_ports VALUES (?, ?, ?)",
        );
        for (let port = 10000; port <= 59990; port += 10) {
          const path = join(dataRoot, String(port));
          insert.run(path, path, port);
        }
        db.exec("COMMIT");
      },
    });
    const { folder } = await client.request("folders.open", { path: dataRoot });
    assert.ok(folder.port);
    using db = new DatabaseSync(file, { readOnly: true });
    const lookup = db.prepare(
      "SELECT base_port FROM worktree_ports WHERE worktree_path = ?",
    );
    assert.equal(lookup.get(dataRoot).base_port, folder.port);
    for (const [path, port] of saved)
      assert.equal(lookup.get(path)?.base_port, port);
  }));
