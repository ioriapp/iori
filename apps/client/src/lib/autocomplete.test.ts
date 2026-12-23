import assert from "node:assert/strict";
import test from "node:test";
import { autocompleteMatches } from "./autocomplete.ts";

const aliases = ["app", "app-dev", "app-sub", "db"];

test("完全一致する候補があっても他の部分一致候補を表示する", () => {
  assert.deepEqual(autocompleteMatches(aliases, "APP"), {
    matches: ["app", "app-dev", "app-sub"],
    shouldShow: true,
  });
});

test("前後の空白と大文字小文字を無視して唯一の候補に完全一致すると一覧を閉じる", () => {
  const families = ["Noto Sans", "Noto Sans JP"];
  assert.deepEqual(autocompleteMatches(families, " noto sans JP "), {
    matches: ["Noto Sans JP"],
    shouldShow: false,
  });
});

test("名前の途中に部分一致する候補が1件だけでも表示する", () => {
  assert.deepEqual(autocompleteMatches(aliases, "dev"), {
    matches: ["app-dev"],
    shouldShow: true,
  });
});

test("入力が空ならすべての候補を表示する", () => {
  assert.deepEqual(autocompleteMatches(aliases, ""), {
    matches: aliases,
    shouldShow: true,
  });
});

test("一致する候補がなければ一覧を閉じる", () => {
  assert.deepEqual(autocompleteMatches(aliases, "missing"), {
    matches: [],
    shouldShow: false,
  });
});
