import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { HostStore } from "../store.ts";

test("workspace file overrides persist independently and replay does not overwrite newer settings", async (t) => {
  const folder = await realpath(
    await mkdtemp(join(tmpdir(), "iori-files-settings-")),
  );
  t.after(() => rm(folder, { recursive: true, force: true }));
  const databasePath = join(folder, "host.sqlite");
  const workspacePath = join(folder, "project");
  const other = join(folder, "other");
  const operation = { clientPublicKey: "client", operationId: "first" };
  const exclude = { "**/.git": false, dist: true };
  const store = new HostStore(databasePath);
  try {
    assert.deepEqual(store.workspaceFiles(workspacePath), {});
    const saved = store.saveWorkspaceFiles(operation, workspacePath, exclude);
    assert.deepEqual(saved, {
      response: { ok: true, result: { workspacePath, exclude } },
      changed: true,
    });
    store.saveWorkspaceFiles(
      { ...operation, operationId: "second" },
      workspacePath,
      {},
    );
    assert.deepEqual(
      store.saveWorkspaceFiles(operation, workspacePath, exclude),
      { response: saved.response },
    );
    assert.deepEqual(store.workspaceFiles(workspacePath), {});
    store.saveWorkspaceFiles(
      { ...operation, operationId: "third" },
      workspacePath,
      exclude,
    );
    assert.deepEqual(store.workspaceFiles(other), {});
  } finally {
    store.close();
  }
  const reopened = new HostStore(databasePath);
  try {
    assert.deepEqual(reopened.workspaceFiles(workspacePath), exclude);
    using database = new DatabaseSync(databasePath);
    for (const value of ["not json", '{"dist": "true"}']) {
      database
        .prepare("UPDATE workspace_files_settings SET exclude_json = ?")
        .run(value);
      assert.deepEqual(reopened.workspaceFiles(workspacePath), {});
    }
  } finally {
    reopened.close();
  }
});
