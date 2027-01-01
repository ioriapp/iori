import assert from "node:assert/strict";
import test from "node:test";
import { translator } from "./i18n.ts";
import { boardTranslator } from "./teams/board-i18n.ts";

test("日本語の状態とラベルは Board と共通の翻訳で一致する", () => {
  const language = "ja-JP";
  const translate = translator(language);
  const board = boardTranslator(translate, language);
  const labels = {
    Connected: "接続済み",
    Disconnected: "未接続",
    Idle: "待機中",
    Exited: "終了",
    Running: "実行中",
    Starting: "起動中",
    Waiting: "待機中",
    Approval: "承認待ち",
    Question: "質問",
    Reported: "報告済み",
    "Not responding": "応答なし",
    Finished: "完了",
    Done: "完了",
    Pending: "判定待ち",
    Accepted: "承認済み",
    Rejected: "不採用",
    Cancelled: "キャンセル",
    Stopped: "停止",
    Failed: "失敗",
    Revisions: "差し戻し",
    Added: "追加",
    "No candidate": "候補なし",
    Candidate: "候補",
    Tasks: "タスク",
    Version: "バージョン",
    Difficulty: "難易度",
    High: "高",
    Medium: "中",
    Low: "低",
    Delegated: "委譲",
    Revise: "差し戻し",
    Handoff: "引き継ぎ",
    You: "あなた",
    Report: "報告",
    Goal: "目標",
    Activity: "履歴",
    Tokens: "トークン",
    "{value1} notification": "通知 {value1}件",
    "{value1} notifications": "通知 {value1}件",
  };
  for (const [key, expected] of Object.entries(labels)) {
    assert.equal(translate(key), expected, key);
    assert.equal(board(key), expected, key);
  }
  for (const name of [
    "Board",
    "Records",
    "Attention",
    "Orchestrator",
    "Plan",
    "Agents",
    "Team",
  ]) {
    assert.equal(board(name), name);
  }
});

test("空白は翻訳せず、Issue の作成者と日付は文全体を翻訳する", () => {
  const key = "{author} opened on {date}";
  const japanese = translator("ja");
  assert.equal(japanese(""), "");
  assert.equal(japanese(" "), " ");
  assert.equal(japanese(key), "{author}が{date}に作成");
  assert.equal(translator("en")(key), key);
});

test("Files・Git・PRで同じ英語のラベルを用途に応じて訳し分ける", () => {
  const ja = translator("ja");
  const en = translator("en");
  for (const [key, english, japanese] of [
    ["files.Rename", "Rename", "名前の変更"],
    ["git.Copied", "Copied", "コピー"],
    ["pr.Files", "Files", "変更ファイル"],
  ]) {
    assert.equal(en(key), english);
    assert.equal(ja(key), japanese);
  }
  assert.equal(ja("Copied"), "コピーしました");
  assert.equal(ja("Files"), "Files");
});

test("Boardの出来事ベース履歴の翻訳キーが日英で揃い、旧キーは削除されている", () => {
  const ja = translator("ja");
  const en = translator("en");
  const entries = [
    ["board.activity.started", "開始", "Started"],
    ["board.activity.progressUpdated", "進捗を更新", "Progress updated"],
    ["board.activity.updated", "更新", "Updated"],
    ["board.activity.reset", "未着手に戻す", "Moved to waiting"],
    ["board.activity.goalSet", "目標を設定", "Goal set"],
    ["board.activity.goalUpdated", "目標を変更", "Goal updated"],
  ];
  for (const [key, expectedJa, expectedEn] of entries) {
    assert.equal(ja(key), expectedJa, key);
    assert.equal(en(key), expectedEn, key);
  }
  assert.equal(ja("Started when delegated"), "Started when delegated");
});

test("未読ピルのaria-labelは表示文字を先頭に含み、旧キーは削除されている", () => {
  const ja = translator("ja");
  const en = translator("en");
  for (const [key, expectedJa, expectedEn] of [
    ["{count} unread above", "未読 4（上へ移動）", "4 unread above"],
    ["{count} unread below", "未読 4（下へ移動）", "4 unread below"],
  ]) {
    const labelJa = ja(key).replace("{count}", "4");
    const labelEn = en(key).replace("{count}", "4");
    assert.equal(labelJa, expectedJa, key);
    assert.equal(labelEn, expectedEn, key);
    assert.ok(labelJa.startsWith(ja("{count} unread").replace("{count}", "4")));
    assert.ok(labelEn.startsWith(en("{count} unread").replace("{count}", "4")));
  }
  assert.equal(ja("Unread above"), "Unread above");
  assert.equal(ja("Unread below"), "Unread below");
});
