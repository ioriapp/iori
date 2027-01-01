import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { handleHook } from "./agy-ui-guard.mjs";

async function transcript(t, records) {
  const directory = await mkdtemp(join(tmpdir(), "iori-ui-guard-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "transcript.jsonl");
  await writeFile(
    path,
    records.map((record) => JSON.stringify(record)).join("\n"),
  );
  return path;
}

function user(content = "サイドバーの配置を見直してください。") {
  return { role: "user", content };
}

function proposal(content = "案A: サイドバーのレイアウトを変更します。") {
  return { role: "assistant", content };
}

function hookCall(name, args = {}) {
  return { role: "assistant", toolCall: { name, args } };
}

test("PreInvocation は UI 指摘へ最初の呼び出しだけ注入し、通常ターンは通す", async () => {
  const ui = await handleHook({
    hookEventName: "PreInvocation",
    invocationNum: 0,
    lastUserInput: "サイドバーの見た目を確認してください。",
  });
  assert.match(ui.injectSteps[0].systemMessage.systemMessage, /2〜3 製品/u);
  assert.deepEqual(
    await handleHook({
      hookEventName: "PreInvocation",
      invocationNum: 0,
      lastUserInput: "README の誤字を直してください。",
    }),
    {},
  );
  assert.deepEqual(
    await handleHook({
      hookEventName: "PreInvocation",
      invocationNum: 1,
      lastUserInput: "ボタンの配置を変えてください。",
    }),
    {},
  );
});

test("PreInvocation は直近ユーザーメッセージの画像添付でも注入する", async (t) => {
  const transcriptPath = await transcript(t, [
    user("内容を見てください。"),
    {
      role: "user",
      content: [
        { type: "text", text: "この画像を確認してください。" },
        { type: "image", mimeType: "image/png", data: "cG5n" },
      ],
    },
  ]);
  const result = await handleHook({
    hookEventName: "PreInvocation",
    invocationNum: 0,
    lastUserInput: "画像を確認してください。",
    transcriptPath,
  });
  assert.equal(result.injectSteps.length, 1);
});

test("PreToolUse は根拠なしの UI Worker 委譲を拒み、一次情報付きなら許可する", async () => {
  const call = (CommandLine) =>
    handleHook({
      hookEventName: "PreToolUse",
      toolCall: { args: { CommandLine } },
      cwd: process.cwd(),
    });
  assert.equal(
    (
      await call(
        'iori delegate --role "UI Worker" --body "メニューの配置を変更する"',
      )
    ).decision,
    "deny",
  );
  assert.equal(
    (
      await call(
        'iori delegate --role UI Worker --body "新しいボタンを追加し、E2Eテストも実施する"',
      )
    ).decision,
    "deny",
  );
  assert.deepEqual(
    await call(
      "iori delegate --role 'UI Worker' --body \"VS Code の公式資料と https://code.visualstudio.com を照合し、メニュー配置を変更する\"",
    ),
    {},
  );
  assert.deepEqual(
    await call(
      'iori delegate --role "UI Worker" --body "docs/design/ui.md の仕様に沿ってボタンの配置を変更する"',
    ),
    {},
  );
  assert.deepEqual(
    await call(
      'iori delegate --role "Worker" --body "サイドバーの配置を変更する"',
    ),
    {},
  );
});

test("PreToolUse は heredoc と --file の本文を調べ、テストだけと明示した委譲を許可する", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "iori-ui-delegate-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(
    join(directory, "request.md"),
    "サイドバーの見た目を変更する",
  );
  const call = (CommandLine) =>
    handleHook({
      hookEventName: "PreToolUse",
      toolCall: { args: { CommandLine } },
      cwd: directory,
    });
  assert.equal(
    (
      await call(
        "iori delegate --role \"UI Worker\" --body - <<'UI_REQUEST'\nボタンの配置を変更する\nUI_REQUEST",
      )
    ).decision,
    "deny",
  );
  assert.equal(
    (
      await call(
        'iori delegate --role "UI Worker" --body "$(cat <<\'UI_REQUEST\'\nボタンの配置を変更する\nUI_REQUEST\n)"',
      )
    ).decision,
    "deny",
  );
  assert.equal(
    (
      await handleHook({
        hookEventName: "PreToolUse",
        toolCall: {
          args: {
            CommandLine: 'iori delegate --role "UI Worker" --file request.md',
          },
        },
        cwd: directory,
      })
    ).decision,
    "deny",
  );
  assert.deepEqual(
    await call(
      'iori delegate --role "UI Worker" --body "UI E2Eテストのみを追加する"',
    ),
    {},
  );
  assert.deepEqual(
    await call(
      'iori delegate --role "UI Worker" --body "既存仕様どおりのバグ修正としてボタンのズレを直す"',
    ),
    {},
  );
});

test("Stop は未調査の UI 提案を続け、当ターンまたは直前ターンの調査と例外状態を許可する", async (t) => {
  const plainPath = await transcript(t, [user(), proposal()]);
  const base = {
    hookEventName: "Stop",
    lastUserInput: "サイドバーの配置を見直してください。",
    terminationReason: "NO_TOOL_CALL",
    transcriptPath: plainPath,
  };
  const blocked = await handleHook(base);
  assert.equal(blocked.decision, "continue");
  assert.match(blocked.reason, /search_web/u);

  const currentResearch = await transcript(t, [
    user("前の相談"),
    proposal("前の回答"),
    user(),
    hookCall("search_web", { query: "sidebar design" }),
    proposal(),
  ]);
  assert.deepEqual(
    await handleHook({ ...base, transcriptPath: currentResearch }),
    {},
  );

  const priorResearch = await transcript(t, [
    user("前の UI 相談"),
    hookCall("search_web", { query: "button design" }),
    proposal("調査しました。"),
    user(),
    proposal(),
  ]);
  assert.deepEqual(
    await handleHook({ ...base, transcriptPath: priorResearch }),
    {},
  );

  const productDesigner = await transcript(t, [
    user(),
    hookCall("run_command", {
      CommandLine:
        'iori delegate --role "Product Designer" --body "既存製品を調査する"',
    }),
    proposal(),
  ]);
  assert.deepEqual(
    await handleHook({ ...base, transcriptPath: productDesigner }),
    {},
  );
  assert.deepEqual(await handleHook({ ...base, continuationActive: true }), {});
  assert.deepEqual(
    await handleHook({
      ...base,
      lastUserInput: "テスト結果を確認してください。",
    }),
    {},
  );
});

test("壊れた入力と transcript の欠損時は {} を返す", async () => {
  assert.deepEqual(
    await handleHook({
      hookEventName: "Stop",
      lastUserInput: "ボタンの配置を変えてください。",
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: "/path/that/does/not/exist.jsonl",
    }),
    {},
  );
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./agy-ui-guard.mjs", import.meta.url))],
    { input: "{", encoding: "utf8" },
  );
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), {});
});

test("実 Antigravity CLI の transcript スキーマ（USER_EXPLICIT/PLANNER_RESPONSE/GENERIC/media）を正しく判定する", async (t) => {
  const mediaOnly = await transcript(t, [
    {
      step_index: 1,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content: "ここを見てください",
      media: [{ mime_type: "image/png" }],
    },
    {
      step_index: 2,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      content: "案A を推奨します。",
    },
    {
      step_index: 3,
      source: "MODEL",
      type: "GENERIC",
      content: "tool output",
    },
  ]);

  const pre = await handleHook({
    hookEventName: "PreInvocation",
    invocationNum: 0,
    lastUserInput: "ここを見てください",
    transcriptPath: mediaOnly,
  });
  assert.equal(pre.injectSteps?.length, 1);

  const stopped = await handleHook({
    hookEventName: "Stop",
    lastUserInput: "ここを見てください",
    terminationReason: "NO_TOOL_CALL",
    continuationActive: false,
    transcriptPath: mediaOnly,
  });
  assert.equal(stopped.decision, "continue");

  const withSearch = await transcript(t, [
    {
      step_index: 1,
      source: "USER_EXPLICIT",
      type: "USER_INPUT",
      content: "ここを見てください",
      media: [{ mime_type: "image/png" }],
    },
    {
      step_index: 2,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      tool_calls: [{ name: "search_web", args: { query: "GitHub Primer" } }],
    },
    {
      step_index: 3,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      content: "案A を推奨します。",
    },
  ]);
  assert.deepEqual(
    await handleHook({
      hookEventName: "Stop",
      lastUserInput: "ここを見てください",
      terminationReason: "NO_TOOL_CALL",
      continuationActive: false,
      transcriptPath: withSearch,
    }),
    {},
  );
});

test("iori 通知・通常の不具合修正・docs/design 閲覧・read_url_content を誤検知せず、localhost や Claude/Codex 単独を外部根拠にしない", async (t) => {
  assert.deepEqual(
    await handleHook({
      hookEventName: "PreInvocation",
      invocationNum: 0,
      lastUserInput:
        '[iori] UI Worker "Boardのレイアウト実装" reported. Run iori tasks and iori read to check.',
    }),
    {},
  );

  const ioriNoticePath = await transcript(t, [
    user('[iori] UI Reviewer "Board" reported.'),
    proposal("案A の実装結果を確認しました。"),
  ]);
  assert.deepEqual(
    await handleHook({
      hookEventName: "Stop",
      lastUserInput: '[iori] UI Reviewer "Board" reported.',
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: ioriNoticePath,
    }),
    {},
  );

  const readDesignPath = await transcript(t, [
    user("Board のボタン配置を確認してください。"),
    hookCall("read_file", { Path: "/repo/docs/design/board.md" }),
    proposal("案A: 設計どおりにボタンを配置します。"),
  ]);
  assert.deepEqual(
    await handleHook({
      hookEventName: "Stop",
      lastUserInput: "Board のボタン配置を確認してください。",
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: readDesignPath,
    }),
    {},
  );

  const readUrlPath = await transcript(t, [
    user("Board の配置を改善したい"),
    hookCall("read_url_content", { Url: "https://primer.style/components" }),
    proposal("案A を推奨します。"),
  ]);
  assert.deepEqual(
    await handleHook({
      hookEventName: "Stop",
      lastUserInput: "Board の配置を改善したい",
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: readUrlPath,
    }),
    {},
  );

  const bugInvestigationPath = await transcript(t, [
    user("画面が固まる原因を調べてください。"),
    {
      role: "assistant",
      content: "画面が固まる原因は再描画の無限ループでした。",
    },
  ]);
  assert.deepEqual(
    await handleHook({
      hookEventName: "Stop",
      lastUserInput: "画面が固まる原因を調べてください。",
      terminationReason: "NO_TOOL_CALL",
      transcriptPath: bugInvestigationPath,
    }),
    {},
  );

  const call = (CommandLine) =>
    handleHook({
      hookEventName: "PreToolUse",
      toolCall: { args: { CommandLine } },
      cwd: process.cwd(),
    });
  assert.deepEqual(
    await call(
      'iori delegate --role "UI Worker" --body "ボタンを押すと保存に失敗する不具合を修正する"',
    ),
    {},
  );
  assert.deepEqual(
    await call(
      'iori delegate --role "UI Worker" --body "エラー時に画面が固まる問題を修正する"',
    ),
    {},
  );
  assert.equal(
    (
      await call(
        'iori delegate --role "UI Worker" --body "Claude Code の行のボタン配置を変更する"',
      )
    ).decision,
    "deny",
  );
  assert.equal(
    (
      await call(
        'iori delegate --role "UI Worker" --body "Codex の行のボタン配置を変更する"',
      )
    ).decision,
    "deny",
  );
  assert.equal(
    (
      await call(
        'iori delegate --role "UI Worker" --body "http://localhost:10380/ のボタン配置を変更する"',
      )
    ).decision,
    "deny",
  );
});
