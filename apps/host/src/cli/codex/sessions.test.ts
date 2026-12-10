import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { invocation, quoteShell } from "../shell-quoting.ts";
import { listCodexSessions } from "./sessions.ts";

test("Codex の thread/list でフォルダーを絞り、通常の会話と取得失敗を区別する", async (t) => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "iori-codex-sessions-")),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "alias");
  await symlink(root, cwd, "junction");
  const shell =
    process.platform === "win32"
      ? {
          id: "powershell",
          executable: "powershell.exe",
          label: "PowerShell",
          args: [],
        }
      : { id: "sh", executable: "/bin/sh", label: "sh", args: [] };
  const script = join(root, "codex.mjs");
  const command =
    invocation(process.execPath, shell) + " " + quoteShell(script, shell);
  const threads = [
    {
      id: "named",
      cwd: root,
      updatedAt: 1700100000,
      name: "  題名 ",
      preview: "本文",
      gitInfo: { branch: "topic" },
    },
    {
      id: "preview",
      cwd,
      updatedAt: 1700000000,
      name: " ",
      preview: " 本文 ",
    },
    { id: "temp", cwd, updatedAt: 1, ephemeral: true },
    { id: "child", cwd, updatedAt: 2, parentThreadId: "named" },
  ];
  await writeFile(
    script,
    `
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
assert.equal(process.argv[2], "app-server");
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await lines.next()).value);
const init = await receive();
assert.equal(init.method, "initialize");
console.log(JSON.stringify({ id: init.id, result: {} }));
assert.equal((await receive()).method, "initialized");
const list = await receive();
assert.equal(list.method, "thread/list");
if (!list.params.cwd) {
  console.log(JSON.stringify({ id: list.id, error: { code: -1, message: "failed" } }));
} else {
  assert.deepEqual(list.params.cwd, ${JSON.stringify([root, cwd])});
  assert.equal(list.params.archived, false);
  assert.deepEqual(list.params.modelProviders, []);
  assert.equal(list.params.limit, 12);
  console.log(JSON.stringify({ id: list.id, result: { data: ${JSON.stringify(threads)} } }));
}
`,
  );
  const result = await listCodexSessions({ shell, command, cwd, limit: 12 });
  assert.deepEqual(result, [
    {
      sessionId: "named",
      cwd: root,
      title: "題名",
      branch: "topic",
      updatedAt: 1700100000000,
    },
    {
      sessionId: "preview",
      cwd,
      title: "本文",
      branch: undefined,
      updatedAt: 1700000000000,
    },
  ]);
  await assert.rejects(listCodexSessions({ shell, command, limit: 12 }));
});
