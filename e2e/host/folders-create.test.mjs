import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
