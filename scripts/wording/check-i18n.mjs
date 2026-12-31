import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import ts from "typescript";
import { findTerms, readTerms } from "./terms.mjs";

const file = "apps/client/src/i18n.ts";

// 行の折り返しや並べ替えを無視し、キーと訳文の組み合わせを比較する。
function japanese(source) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const dictionary = ast.statements
    .filter(ts.isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find(({ name }) => name.text === "japanese")?.initializer;
  if (!dictionary || !ts.isObjectLiteralExpression(dictionary)) {
    throw new Error(`${file} の japanese を読み取れません。`);
  }
  const entries = new Map();
  for (const property of dictionary.properties) {
    if (
      !ts.isPropertyAssignment(property) ||
      !property.name.text ||
      !ts.isStringLiteralLike(property.initializer)
    ) {
      throw new Error(`訳文を読み取れません。 ${property.getText(ast)}`);
    }
    entries.set(property.name.text, property.initializer.text);
  }
  return entries;
}

// 否定形の検査では、キーと訳文の両方が一致するときだけ除く。
const exceptions = new Map([
  // 確認ボタン・メニューの操作・設定の選択肢
  ["Don't save", "保存しない"],
  ["Never delete automatically", "自動削除しない"],
  ["Do not connect", "接続しない"],
  ["Hide from pickers", "選択肢に表示しない"],
  ["Don't receive", "受け取らない"],
  // 状態やエラーの表示
  ["Do not reuse", "しない"],
  ["No files to display", "表示するファイルはありません"],
  ["No items to display", "表示する項目はありません"],
  ["No staged changes", "ステージ済みの変更がありません"],
  ["File not found", "ファイルが見つかりません"],
  ["Message not found", "メッセージが見つかりません"],
  ["Attachment not found", "添付ファイルが見つかりません"],
  ["Permission denied", "権限がありません"],
  ["This format cannot be displayed", "この形式は表示できません"],
  ["Unreadable", "読み取れません"],
  ["Could not verify", "確認できません"],
  ["No available candidate", "使える候補がありません"],
  ["Not found on this Host", "このHostにCLIが見つかりません"],
  ["Not found in this CLI's model list", "このCLIのモデル一覧に見つかりません"],
  ["{cli} usage limits are unavailable", "{cli}の利用枠を取得できません"],
  ["No matching records", "条件に合う記録はありません"],
  ["No plan yet", "Planはまだありません"],
  ["No agents yet", "子への委譲はまだありません"],
  ["No team conversation", "Teamを使った会話はありません"],
  ["No matching recent folders", "一致する最近使ったフォルダーはありません"],
  ["No matching folders", "一致するフォルダーはありません"],
  ["No forwarded ports", "転送されたポートはありません"],
  ["No CLIs registered", "登録済みのCLIはありません"],
]);

export function checkTranslations(before, after, glossary) {
  return checkEntries(after, glossary, japanese(before));
}

export function checkAllTranslations(source, glossary) {
  return checkEntries(source, glossary);
}

// コマンド（iori preview など）と実行ファイル名（iori-web）は製品名と区別する。
function hasExtraSpace(text) {
  return (
    /(?:\b(?:Host|WebUI|Client|Terminal|iori)|\{(?:name|hostName)\}) +(?:の|を|が|は|に|で|と|から|へ|も)/u.test(
      text,
    ) ||
    /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}] +(?:Host|WebUI|Client|Terminal|iori(?!-| [a-z]))\b/u.test(
      text,
    )
  );
}

function checkEntries(source, glossary, previous) {
  const terms = readTerms(glossary);
  const entries = [];
  const errors = [];
  for (const [key, text] of japanese(source)) {
    if (previous?.get(key) === text) continue;
    const pair = `${JSON.stringify(key)} → ${JSON.stringify(text)}`;
    entries.push(pair);
    for (const { banned, use } of findTerms(`${key}\n${text}`, terms)) {
      errors.push(`${pair}（${banned} → ${use}）`);
    }
    const label = text.trim();
    if (label === "開発") {
      errors.push(`${pair}（開発 → 開発バージョン）`);
    }
    if (hasExtraSpace(text)) {
      errors.push(
        `${pair}（日本語と製品名や名前の間の半角スペースを削除してください）`,
      );
    }
    if (
      Array.from(label).length <= 20 &&
      /(?:ない|ません)$/u.test(label) &&
      exceptions.get(key) !== text
    ) {
      errors.push(`${pair}（短いラベルが否定形で終わっています）`);
    }
  }
  return { entries, errors };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      all: { type: "boolean" },
      base: { type: "string", default: "HEAD" },
      report: { type: "boolean" },
    },
  });
  const source = readFileSync(file, "utf8");
  const glossary = readFileSync("docs/design/wording.md", "utf8");
  const { entries, errors } = values.all
    ? checkAllTranslations(source, glossary)
    : checkTranslations(
        execFileSync(
          "git",
          ["show", "--end-of-options", `${values.base}:${file}`, "--"],
          { encoding: "utf8" },
        ),
        source,
        glossary,
      );
  if (values.report) {
    for (const entry of entries) console.log(entry);
  }
  for (const error of errors) console.error(error);
  if (errors.length) process.exitCode = 1;
}
