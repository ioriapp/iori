import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  realpath,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { listClaudeSessions } from "./sessions.ts";

test("Claude 会話の移動先、タイトル、ブランチを JSONL の先頭と末尾から読む", async (t) => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "iori-claude-sessions-")),
  );
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  assert.deepEqual(await listClaudeSessions({ limit: 20 }), []);
  const project = join(root, "projects", "opaque");
  const moved = join(root, "worktree");
  await mkdir(join(project, "subagents"), { recursive: true });
  await mkdir(moved);
  const write = async (name: string, rows: unknown[], seconds: number) => {
    const path = join(project, name + ".jsonl");
    await writeFile(
      path,
      rows
        .map((r) => (typeof r === "string" ? r : JSON.stringify(r)))
        .join("\n"),
    );
    await utimes(path, seconds, seconds);
  };
  const header = { sessionId: "explicit-id", cwd: root, gitBranch: "old" };
  await write(
    "large",
    [
      header,
      { type: "custom-title", customTitle: "以前の題名" },
      { type: "user", message: { content: "最初の依頼" } },
      { value: "x".repeat(70_000) },
      { value: "y".repeat(70_000) },
      { relocatedCwd: moved, gitBranch: "topic" },
      { type: "summary", summary: "要約" },
      { customTitle: "新しい題名" },
    ],
    100,
  );
  await write(
    "summary",
    [
      { cwd: root, type: "user", message: { content: "本文" } },
      "broken {",
      { type: "summary", summary: "要約の題名" },
    ],
    90,
  );
  await write(
    "first-user",
    [
      {
        cwd: root,
        type: "user",
        isMeta: true,
        message: { content: "内部情報" },
      },
      {
        type: "user",
        message: { content: "<ide_opened_file>path</ide_opened_file>" },
      },
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", content: "無視" },
            {
              type: "text",
              text: "<command-name>/start</command-name> 本文の題名",
            },
          ],
        },
      },
    ],
    80,
  );
  await write("sidechain", [{ cwd: root, isSidechain: true }], 120);
  await write("missing-cwd", [{ input: { cwd: root } }], 120);
  await write("subagents/agent", [{ cwd: root }], 120);
  const rows = await listClaudeSessions({ limit: 20 });
  assert.deepEqual(
    rows.map(({ sessionId, cwd, title, updatedAt }) => [
      sessionId,
      cwd,
      title,
      updatedAt,
    ]),
    [
      ["explicit-id", moved, "新しい題名", 100000],
      ["summary", root, "要約の題名", 90000],
      ["first-user", root, "本文の題名", 80000],
    ],
  );
  assert.equal(rows[0]?.branch, "topic");
  assert.deepEqual(await listClaudeSessions({ cwd: root, limit: 1 }), [
    rows[1],
  ]);
});
