import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkAllTranslations, checkTranslations } from "./check-i18n.mjs";

const glossary = readFileSync("docs/design/wording.md", "utf8");
const empty = "const japanese: Record<string, string> = {};";

test("--all は比較元なしで日本語の全訳文の用語と短い否定形を検査する", () => {
  const source = `const japanese = {
    Folder: "フォルダ",
    "No matching folders": "一致するフォルダーはありません",
    "Hide from pickers": "表示しない",
    Undo: "元に戻す",
  };
  const english = { Folder: "Folder" };`;
  assert.deepEqual(checkAllTranslations(source, glossary), {
    entries: [
      '"Folder" → "フォルダ"',
      '"No matching folders" → "一致するフォルダーはありません"',
      '"Hide from pickers" → "表示しない"',
      '"Undo" → "元に戻す"',
    ],
    errors: [
      '"Folder" → "フォルダ"（フォルダ → フォルダー）',
      '"Hide from pickers" → "表示しない"（短いラベルが否定形で終わっています）',
    ],
  });
});

test("日本語の追加と変更だけを、英語キーと訳文の組で表示する", () => {
  const before = `const japanese: Record<string, string> = {
    Move: "移動",
    "files.Rename": "変更",
    Delete: "削除",
    "Hide from pickers": "選択肢に表示しない",
  };`;
  const after = `const japanese: Record<string, string> = {
    "Hide from pickers": "選択肢に表示しない",
    "files.Rename":
      "名前の変更",
    "Move":
      "移動",
    Snippets: "スニペット",
    "Name\\nValue": "名前\\n値",
  };
  const english: Record<string, string> = { "files.Rename": "Rename" };`;
  assert.deepEqual(checkTranslations(before, after, glossary), {
    entries: [
      '"files.Rename" → "名前の変更"',
      '"Snippets" → "スニペット"',
      '"Name\\nValue" → "名前\\n値"',
    ],
    errors: [],
  });
});

test("文書の用語に違反する訳文に修正候補を示し、CLI の引数は許可する", () => {
  const after = `const japanese = {
    Folder: "フォルダ",
    "Folder name": "フォルダー名",
    "Startup arguments": "起動時の引数",
  };`;
  assert.deepEqual(checkTranslations(empty, after, glossary).errors, [
    '"Folder" → "フォルダ"（フォルダ → フォルダー）',
  ]);
});

test("20文字以下の否定形のラベルを検出し、操作名や句点で終わる文は除く", () => {
  const after = `const japanese = {
    "No arguments": "引数を使わない",
    Disable: "表示しない",
    Unavailable: "使用できません",
    Placeholder: "プレースホルダー",
    Close: "閉じる",
    Undo: "元に戻す",
    "Could not save.": "保存できませんでした。",
    "Cannot save.": "保存できません。",
    Short: "指定のフォルダーでは自動保存を使用しない",
    Long: "指定のフォルダーでは自動保存を使用しません",
  };`;
  const { errors } = checkTranslations(empty, after, glossary);
  assert.deepEqual(
    errors.map((error) => error.split(" → ")[0]),
    ['"No arguments"', '"Disable"', '"Unavailable"', '"Short"'],
  );
});

test("否定形の例外はキーと訳文が一致する場合に限る", () => {
  const after = `const japanese = {
    "Don't save": "保存しない",
    "No items to display": "表示しない",
    "Disable saving": "保存しない",
  };`;
  const { errors } = checkTranslations(empty, after, glossary);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /No items to display/);
  assert.match(errors[1], /Disable saving/);
});
