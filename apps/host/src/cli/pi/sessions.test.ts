import assert from "node:assert/strict";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { listPiSessions } from "./sessions.ts";

async function fixture(t: TestContext) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "iori-pi-sessions-")),
  );
  const keys = ["PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR"];
  const previous = keys.map((key) => process.env[key]);
  process.env.PI_CODING_AGENT_DIR = root;
  process.env.PI_CODING_AGENT_SESSION_DIR = "";
  t.after(async () => {
    for (const [i, key] of keys.entries()) {
      const value = previous[i];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

// Pi 1.7.0 SessionManager (v3). Vary the folder, times and content per case.
const timestamp = "2026-12-23T07:56:20.207Z";
function header(id: string, cwd: string) {
  return { type: "session", version: 3, id, timestamp, cwd };
}
const first = {
  type: "message",
  id: "da1495dd",
  parentId: null,
  timestamp,
  message: {
    role: "user",
    content: [
      { type: "text", text: "最初の依頼" },
      { type: "text", text: "の続き" },
    ],
    timestamp: 1798012580207,
  },
};
const named = {
  type: "session_info",
  id: "51ebe10f",
  parentId: first.id,
  timestamp,
  name: "作業の名前",
};
const next = {
  type: "message",
  id: "0a5fb86b",
  parentId: named.id,
  timestamp,
  message: { role: "user", content: "次の依頼", timestamp: 1798012580207 },
};
const cleared = {
  type: "session_info",
  id: "2d085c85",
  parentId: next.id,
  timestamp,
  name: "",
};

async function write(file: string, ...rows: unknown[]) {
  await writeFile(
    file,
    rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
  );
}

test("Pi の大きな履歴の先頭と末尾から会話名を読み、解除後は最初の発言を使う", async (t) => {
  const cwd = await fixture(t);
  assert.deepEqual(await listPiSessions({ limit: 20 }), []);
  const dir = join(cwd, "sessions", "--project--");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "work.jsonl");
  const large = {
    ...next,
    message: { ...next.message, content: "x".repeat(70000) },
  };
  await write(
    file,
    { ...header("work", cwd), parentSession: join(dir, "source.jsonl") },
    first,
    large,
    { ...next, message: { ...next.message, timestamp: 1798012599999 } },
    large,
    { ...named, name: "  作業の名前  ", timestamp: "2026-12-25T00:00:00Z" },
    { ...next, timestamp: "2026-12-24T00:00:00Z" },
  );
  const row = {
    sessionId: "work",
    sessionFile: file,
    cwd,
    title: "作業の名前",
    updatedAt: first.message.timestamp,
  };
  assert.deepEqual(await listPiSessions({ limit: 20 }), [row]);
  await appendFile(file, "broken {\n" + JSON.stringify(cleared));
  assert.deepEqual(await listPiSessions({ limit: 20 }), [
    { ...row, title: "最初の依頼 の続き" },
  ]);
});

test("Pi は settings.json の sessionDir を使い、環境変数の保存先を優先する", async (t) => {
  const root = await fixture(t);
  const configured = join(root, "configured");
  const override = join(root, "override");
  await write(join(root, "settings.json"), { sessionDir: configured });
  for (const dir of [configured, override]) {
    await mkdir(dir);
    await write(join(dir, "work.jsonl"), header("work", root), first);
  }
  const files = async () =>
    (await listPiSessions({ limit: 20 })).map((row) => row.sessionFile);
  assert.deepEqual(await files(), [join(configured, "work.jsonl")]);
  process.env.PI_CODING_AGENT_SESSION_DIR = override;
  assert.deepEqual(await files(), [join(override, "work.jsonl")]);
});

test("Pi の指定保存先直下で発言、ヘッダー、ファイルの順に更新日時を求める", async (t) => {
  const root = await fixture(t);
  const dir = join(root, "custom");
  await mkdir(dir);
  process.env.PI_CODING_AGENT_SESSION_DIR = dir;
  const empty = join(dir, "empty.jsonl");
  await write(empty, header("empty", root));
  const assistant = JSON.parse(
    await readFile(
      new URL("./session-tokens.fixture.jsonl", import.meta.url),
      "utf8",
    ),
  );
  const conversation = join(dir, "conversation.jsonl");
  await write(
    conversation,
    header("conversation", root),
    {
      ...assistant,
      timestamp: "2026-12-24T00:00:00Z",
      message: { ...assistant.message, timestamp: null },
    },
    next,
  );
  const undated = {
    ...next,
    timestamp: "invalid",
    message: { role: "user", content: next.message.content },
  };
  const created = join(dir, "created.jsonl");
  await write(created, header("created", root), undated);
  const modified = join(dir, "modified.jsonl");
  await write(
    modified,
    { ...header("modified", root), timestamp: undefined },
    undated,
  );
  await utimes(modified, 100, 100);
  await utimes(conversation, 90, 90);
  const rows = await listPiSessions({ limit: 20 });
  assert.deepEqual(
    rows.map(({ sessionId, title, updatedAt }) => [
      sessionId,
      title,
      updatedAt,
    ]),
    [
      ["conversation", "次の依頼", Date.parse("2026-12-24T00:00:00Z")],
      ["created", "次の依頼", Date.parse(timestamp)],
      ["modified", "次の依頼", 100000],
    ],
  );
  assert.deepEqual(await listPiSessions({ limit: 1 }), [rows[0]]);
});

test("Pi は保存先の名前に依存せず作業フォルダーの実体で絞り、重複 ID を除く", async (t) => {
  const root = await fixture(t);
  const cwd = join(root, "a-b");
  const other = join(root, "a", "b");
  const alias = join(root, "alias");
  const sessions = join(root, "sessions");
  const dir = join(sessions, "--a-b--");
  await mkdir(cwd);
  await mkdir(other, { recursive: true });
  await mkdir(dir, { recursive: true });
  await symlink(cwd, alias, "junction");
  const file = join(dir, "work.jsonl");
  await write(file, header("work", alias), first);
  await write(join(dir, "elsewhere.jsonl"), header("elsewhere", other), first);
  await write(join(dir, "copy.jsonl"), header("duplicate", cwd), next);
  await write(join(sessions, "copy.jsonl"), header("duplicate", other), next);
  const expected = [
    {
      sessionId: "work",
      sessionFile: file,
      cwd,
      title: "最初の依頼 の続き",
      updatedAt: first.message.timestamp,
    },
  ];
  assert.deepEqual(await listPiSessions({ cwd, limit: 20 }), expected);
  assert.deepEqual(await listPiSessions({ cwd: alias, limit: 20 }), expected);
});
