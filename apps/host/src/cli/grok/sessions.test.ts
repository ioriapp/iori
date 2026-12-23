import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { invocation, quoteShell } from "../shell-quoting.ts";
import { code } from "./definition.ts";

// grok 2.0.15 [unified] の ACP v1 応答。会話 ID、フォルダー、題名、日時は置き換えた。
const initialized = {
  result: {
    protocolVersion: 1,
    agentCapabilities: {
      sessionCapabilities: { list: {}, resume: {}, close: {} },
    },
  },
};
const row = {
  sessionId: "5a08064a-8416-414c-8372-77ea21177c06",
  cwd: "/path/to/dir",
  title: "  題名  ",
  updatedAt: "2026-12-23T00:00:00.000+00:00",
  _meta: { "x.ai/session": {} },
};

async function grok(t: TestContext) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "iori-grok-sessions-")),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  const shell =
    process.platform === "win32"
      ? {
          id: "powershell",
          executable: "powershell.exe",
          label: "PowerShell",
          args: [],
        }
      : { id: "sh", executable: "/bin/sh", label: "sh", args: [] };
  const script = join(root, "grok.mjs");
  const log = join(root, "requests.json");
  const command =
    invocation(process.execPath, shell) + " " + quoteShell(script, shell);
  async function list(
    pages: { params: object; response: object | null }[],
    {
      cwd,
      limit = 10,
      init = initialized,
    }: { cwd?: string; limit?: number; init?: object } = {},
  ) {
    const replies = [init, ...pages.map((page) => page.response)];
    await writeFile(
      script,
      `
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const replies = ${JSON.stringify(replies)};
const requests = [];
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  requests.push(request);
  const reply = replies[requests.length - 1];
  if (!reply) break;
  console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...reply }));
}
writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), requests }));
if (!replies[requests.length - 1]) process.exit(1);
`,
    );
    try {
      return await code.listSessions!({ shell, command, cwd, limit });
    } finally {
      assert.deepEqual(JSON.parse(await readFile(log, "utf8")), {
        args: ["agent", "--no-leader", "stdio"],
        requests: [
          {
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: 1,
              clientInfo: { name: "iori", version: "1" },
            },
          },
          ...pages.map(({ params }, index) => ({
            jsonrpc: "2.0",
            id: index + 2,
            method: "session/list",
            params,
          })),
        ],
      });
    }
  }
  return { root, list };
}

test("Grok Build の全フォルダーから有効な会話の一覧だけを取得する", async (t) => {
  const { list } = await grok(t);
  const sessions = [
    null,
    { ...row, sessionId: "" },
    { ...row, cwd: "" },
    { ...row, updatedAt: "invalid" },
    { ...row, updatedAt: undefined },
    row,
    { ...row, sessionId: "untitled", title: " ", body: "本文" },
  ];
  const updatedAt = Date.UTC(2026, 11, 23);
  assert.deepEqual(
    await list([{ params: {}, response: { result: { sessions } } }]),
    [
      { sessionId: row.sessionId, cwd: row.cwd, title: "題名", updatedAt },
      { sessionId: "untitled", cwd: row.cwd, updatedAt },
    ],
  );
});

test("Grok Build の各ページで実際のフォルダーを指定し、件数の上限で止める", async (t) => {
  const { root, list } = await grok(t);
  const cwd = join(root, "alias");
  await symlink(root, cwd, "junction");
  const item = { ...row, cwd: root };
  const result = await list(
    [
      {
        params: { cwd: root },
        response: { result: { sessions: [item], nextCursor: "first" } },
      },
      {
        params: { cwd: root, cursor: "first" },
        response: {
          result: {
            sessions: [
              { ...item, sessionId: "second" },
              { ...item, sessionId: "third" },
            ],
            nextCursor: "next",
          },
        },
      },
    ],
    { cwd, limit: 2 },
  );
  assert.ok(result);
  assert.deepEqual(
    result.map((s) => s.sessionId),
    [row.sessionId, "second"],
  );
});

test("Grok Build が同じカーソルを再度返したら一覧の取得を終える", async (t) => {
  const { list } = await grok(t);
  const result = await list([
    {
      params: {},
      response: { result: { sessions: [], nextCursor: "repeat" } },
    },
    {
      params: { cursor: "repeat" },
      response: { result: { sessions: [row], nextCursor: "repeat" } },
    },
  ]);
  assert.ok(result);
  assert.deepEqual(
    result.map((s) => s.sessionId),
    [row.sessionId],
  );
});

test("一覧に未対応の Grok Build には session/list を送らず未対応を返す", async (t) => {
  const { list } = await grok(t);
  const init = { result: { protocolVersion: 1, agentCapabilities: {} } };
  assert.equal(await list([], { init }), undefined);
});

test("Grok Build の session/list がエラーを返したら取得に失敗する", async (t) => {
  const { list } = await grok(t);
  const error = { code: -32603, message: "failed" };
  await assert.rejects(
    list([{ params: {}, response: { error } }]),
    /session\/list failed/u,
  );
});

test("Grok Build が次のページを返す前に異常終了したら途中の一覧を返さない", async (t) => {
  const { list } = await grok(t);
  await assert.rejects(
    list([
      {
        params: {},
        response: { result: { sessions: [row], nextCursor: "next" } },
      },
      { params: { cursor: "next" }, response: null },
    ]),
    /session\/list failed/u,
  );
});
