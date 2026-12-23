import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { code } from "./definition.ts";

const columns = `(
  id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_updated INTEGER,
  time_created INTEGER, parent_id TEXT, time_archived INTEGER, workspace_id TEXT
)`;

async function fixture(t: TestContext, file = "opencode.db") {
  const root = await mkdtemp(join(tmpdir(), "iori-opencode-sessions-"));
  t.mock.property(process, "env", { ...process.env, XDG_DATA_HOME: root });
  delete process.env.OPENCODE_DB;
  const data = join(root, "opencode");
  await mkdir(data);
  const path = join(data, file);
  const database = new DatabaseSync(path);
  t.after(async () => {
    database.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, data, path, database };
}

function list(version?: string, cwd?: string, limit = 10) {
  return code.listSessions!({
    shell: { id: "sh", executable: "/bin/sh", label: "sh", args: [] },
    command: "opencode",
    version,
    cwd,
    limit,
  });
}

test("OpenCode のバージョンに対応する表からローカルの未アーカイブの親会話だけを取得する", async (t) => {
  const { database, root } = await fixture(t);
  for (const table of ["session", "session_v2"]) {
    database.exec(`CREATE TABLE ${table} ${columns}`);
    database
      .prepare(
        `
      INSERT INTO ${table} VALUES
        (?, ?, '  題名  ', 20, 10, NULL, NULL, NULL),
        ('child', ?, '子', 30, 10, 'parent', NULL, NULL),
        ('archived', ?, '履歴', 40, 10, NULL, 50, NULL),
        ('remote', ?, '別環境', 50, 10, NULL, NULL, 'workspace')
    `,
      )
      .run(table, root, root, root, root);
  }
  assert.deepEqual(await list("1.19.6"), [
    { sessionId: "session", cwd: root, title: "題名", updatedAt: 20 },
  ]);
  assert.deepEqual(await list("2.4.4"), [
    { sessionId: "session_v2", cwd: root, title: "題名", updatedAt: 20 },
  ]);
  assert.equal(await list(), undefined);
});

test("OpenCode が WAL に書き込んだ直後の会話も取得する", async (t) => {
  const { database, root } = await fixture(t);
  database.exec(`
    CREATE TABLE session_v2 ${columns};
    PRAGMA journal_mode = WAL;
    PRAGMA wal_autocheckpoint = 0;
  `);
  database
    .prepare(
      "INSERT INTO session_v2 (id, directory, title, time_created) VALUES ('recent', ?, ' ', 10)",
    )
    .run(root);
  assert.deepEqual(await list("2.4.4"), [
    { sessionId: "recent", cwd: root, updatedAt: 10 },
  ]);
});

test("OpenCode の会話をリンク先が同じフォルダーに絞り込み、更新順に指定件数まで取得する", async (t) => {
  const { database, root, data } = await fixture(t);
  const alias = join(root, "alias");
  await symlink(data, alias, "junction");
  database.exec(`CREATE TABLE session ${columns}`);
  database
    .prepare(
      `
    INSERT INTO session (id, directory, time_updated) VALUES
      ('other', ?, 40), ('old', ?, 10), ('first', ?, 20), ('second', ?, 20)
  `,
    )
    .run(root, data, data + sep, alias);
  const rows = await list("1.19.6", data, 2);
  assert.deepEqual(
    rows?.map((row) => row.sessionId),
    ["second", "first"],
  );
});

test("OPENCODE_DB の相対パスは XDG_DATA_HOME 配下の opencode から解決し、絶対パスはそのまま使う", async (t) => {
  const { database, path, root } = await fixture(t, "custom.db");
  database.exec(`CREATE TABLE session ${columns}`);
  database
    .prepare(
      "INSERT INTO session (id, directory, time_updated) VALUES ('custom', ?, 10)",
    )
    .run(root);
  const expected = [{ sessionId: "custom", cwd: root, updatedAt: 10 }];
  assert.deepEqual(await list("1.19.6"), []);
  process.env.OPENCODE_DB = "custom.db";
  assert.deepEqual(await list("1.19.6"), expected);
  process.env.OPENCODE_DB = path;
  assert.deepEqual(await list("1.19.6"), expected);
  process.env.OPENCODE_DB = ":memory:";
  assert.deepEqual(await list("1.19.6"), []);
});

test("OpenCode V2 の表や必須列がない場合は V1 の表を使わず取得に失敗する", async (t) => {
  const { database } = await fixture(t);
  database.exec(`CREATE TABLE session ${columns}`);
  await assert.rejects(list("2.4.4"), /no such table: session_v2/u);
  database.exec("CREATE TABLE session_v2 (id TEXT)");
  await assert.rejects(list("2.4.4"), /no such column/u);
});
