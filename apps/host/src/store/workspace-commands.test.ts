import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { initializeSchema } from "./schema.ts";

test("既存データベースの作成後コマンドを保持し、削除前コマンドを空欄で追加する", () => {
  using database = new DatabaseSync(":memory:");
  database.exec(
    "CREATE TABLE worktree_settings(root_path TEXT PRIMARY KEY, setup_command TEXT NOT NULL); INSERT INTO worktree_settings VALUES('/project', 'make setup')",
  );
  initializeSchema(database);
  const row = database
    .prepare(
      "SELECT setup_command,remove_command FROM worktree_settings WHERE root_path=?",
    )
    .get("/project");
  assert.equal(row?.setup_command, "make setup");
  assert.equal(row?.remove_command, "");
});
