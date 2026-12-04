import assert from "node:assert/strict";
import test from "node:test";
import { EditorSelection, EditorState } from "@codemirror/state";
import { SearchQuery } from "@codemirror/search";
import { translator } from "../i18n.ts";
import {
  INITIAL_HISTORY_CURSOR,
  MAX_FIND_HISTORY,
  adjustScrollTopForTopSpace,
  computeSearchMatchSummary,
  formatMatchSummary,
  getSessionFindHistory,
  getSessionReplaceHistory,
  navigateHistory,
  pushHistory,
  pushSessionFindHistory,
  pushSessionReplaceHistory,
  resetSessionFindHistories,
  resolveFindPanelKeyAction,
} from "./editor-find.ts";

test("pushHistory は空文字を除外し直近優先で重複排除し上限50件に保つ", () => {
  assert.deepEqual(pushHistory([], ""), []);
  assert.deepEqual(pushHistory(["alpha"], ""), ["alpha"]);

  let entries: string[] = [];
  entries = pushHistory(entries, "alpha");
  entries = pushHistory(entries, "beta");
  entries = pushHistory(entries, "alpha");
  assert.deepEqual(entries, ["alpha", "beta"]);

  let capped: string[] = [];
  for (let i = 1; i <= MAX_FIND_HISTORY + 10; i += 1) {
    capped = pushHistory(capped, `item-${i}`);
  }
  assert.equal(capped.length, MAX_FIND_HISTORY);
  assert.equal(capped[0], `item-${MAX_FIND_HISTORY + 10}`);
  assert.equal(capped[MAX_FIND_HISTORY - 1], "item-11");
});

test("navigateHistory は ArrowUp/ArrowDown で下書きを退避・復元しつつ履歴を順送りする", () => {
  const entries = ["newest", "middle", "oldest"];

  // ArrowDown at draft does nothing.
  const atDraft = navigateHistory(
    entries,
    INITIAL_HISTORY_CURSOR,
    "next",
    "typing",
  );
  assert.equal(atDraft.changed, false);
  assert.equal(atDraft.value, "typing");

  // ArrowUp saves draft and selects newest.
  const step1 = navigateHistory(
    entries,
    INITIAL_HISTORY_CURSOR,
    "prev",
    "typing",
  );
  assert.equal(step1.changed, true);
  assert.equal(step1.value, "newest");
  assert.equal(step1.cursor.index, 0);
  assert.equal(step1.cursor.draft, "typing");

  // ArrowUp again selects middle, then oldest, then clamps.
  const step2 = navigateHistory(entries, step1.cursor, "prev", step1.value);
  assert.equal(step2.value, "middle");
  const step3 = navigateHistory(entries, step2.cursor, "prev", step2.value);
  assert.equal(step3.value, "oldest");
  const step4 = navigateHistory(entries, step3.cursor, "prev", step3.value);
  assert.equal(step4.changed, false);
  assert.equal(step4.value, "oldest");

  // ArrowDown steps back through middle -> newest -> restores draft.
  const back1 = navigateHistory(entries, step3.cursor, "next", step3.value);
  assert.equal(back1.value, "middle");
  const back2 = navigateHistory(entries, back1.cursor, "next", back1.value);
  assert.equal(back2.value, "newest");
  const back3 = navigateHistory(entries, back2.cursor, "next", back2.value);
  assert.equal(back3.changed, true);
  assert.equal(back3.value, "typing");
  assert.equal(back3.cursor.index, -1);
});

test("セッション内の検索履歴と置換履歴は独立して保持される", () => {
  resetSessionFindHistories();
  pushSessionFindHistory("foo");
  pushSessionFindHistory("bar");
  pushSessionReplaceHistory("baz");

  assert.deepEqual(getSessionFindHistory(), ["bar", "foo"]);
  assert.deepEqual(getSessionReplaceHistory(), ["baz"]);
  resetSessionFindHistories();
});

test("computeSearchMatchSummary は一致件数・選択中番号・オプション・上限1000+・不正正規表現を正しく判定する", () => {
  const doc = "foo Foo foobar\nfoo bar foo";
  const baseState = EditorState.create({ doc });

  // Empty query
  assert.deepEqual(
    computeSearchMatchSummary(baseState, new SearchQuery({ search: "" })),
    { kind: "empty" },
  );

  // Invalid regex
  const invalidSummary = computeSearchMatchSummary(
    baseState,
    new SearchQuery({ search: "[unterminated", regexp: true }),
  );
  assert.deepEqual(invalidSummary, { kind: "invalid" });
  assert.equal(
    formatMatchSummary(invalidSummary, {
      noMatches: "一致なし",
      invalidRegex: "無効な正規表現",
    }),
    "無効な正規表現",
  );

  // Case-insensitive match count (foo, Foo, foo(bar), foo, foo = 5)
  const insensitive = new SearchQuery({ search: "foo", caseSensitive: false });
  assert.deepEqual(computeSearchMatchSummary(baseState, insensitive), {
    kind: "ok",
    total: 5,
    capped: false,
    current: 1, // cursor at 0 overlaps first "foo" (0..3)
  });

  // Exact selection on 4th match (second line first "foo" at 15..18)
  const selectedFourth = EditorState.create({
    doc,
    selection: EditorSelection.range(15, 18),
  });
  const fourthSummary = computeSearchMatchSummary(selectedFourth, insensitive);
  assert.deepEqual(fourthSummary, {
    kind: "ok",
    total: 5,
    capped: false,
    current: 4,
  });
  assert.equal(
    formatMatchSummary(fourthSummary, {
      noMatches: "No matches",
      invalidRegex: "Invalid regex",
    }),
    "4 / 5",
  );

  // Case-sensitive + whole word ("foo" at 0..3, 15..18, 23..26 = 3)
  const wholeWordQuery = new SearchQuery({
    search: "foo",
    caseSensitive: true,
    wholeWord: true,
  });
  assert.deepEqual(computeSearchMatchSummary(selectedFourth, wholeWordQuery), {
    kind: "ok",
    total: 3,
    capped: false,
    current: 2,
  });

  // No matches
  const noMatch = computeSearchMatchSummary(
    baseState,
    new SearchQuery({ search: "zzz" }),
  );
  assert.deepEqual(noMatch, {
    kind: "ok",
    total: 0,
    capped: false,
    current: 0,
  });
  assert.equal(
    formatMatchSummary(noMatch, {
      noMatches: "No matches",
      invalidRegex: "Invalid regex",
    }),
    "No matches",
  );

  // Cursor outside any match -> current is 0, formatted as "? / N"
  const outsideMatchState = EditorState.create({
    doc,
    selection: EditorSelection.cursor(20), // inside "bar" on second line
  });
  const outsideSummary = computeSearchMatchSummary(
    outsideMatchState,
    insensitive,
  );
  assert.deepEqual(outsideSummary, {
    kind: "ok",
    total: 5,
    capped: false,
    current: 0,
  });
  assert.equal(
    formatMatchSummary(outsideSummary, {
      noMatches: "No matches",
      invalidRegex: "Invalid regular expression",
    }),
    "? / 5",
  );
  assert.equal(
    formatMatchSummary(
      { kind: "ok", total: 120, capped: false, current: 0 },
      { noMatches: "No matches", invalidRegex: "Invalid regular expression" },
    ),
    "? / 120",
  );

  // Cap at 1000+
  const largeDoc = "a ".repeat(1200);
  const largeState = EditorState.create({ doc: largeDoc });
  const capped = computeSearchMatchSummary(
    largeState,
    new SearchQuery({ search: "a" }),
  );
  assert.deepEqual(capped, {
    kind: "ok",
    total: 1000,
    capped: true,
    current: 1,
  });
  assert.equal(
    formatMatchSummary(capped, {
      noMatches: "No matches",
      invalidRegex: "Invalid regex",
    }),
    "1 / 1000+",
  );
});

test("resolveFindPanelKeyAction は置換展開時の Tab 1回移動・Shift+Tab復帰・ショートカット・IME保護を正しく判定する", () => {
  const key = (
    k: string,
    overrides: Partial<{
      shiftKey: boolean;
      ctrlKey: boolean;
      metaKey: boolean;
      altKey: boolean;
      isComposing: boolean;
      keyCode: number;
    }> = {},
  ) => ({
    key: k,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...overrides,
  });

  // Tab in find input when replace is open -> jumps directly to replace input
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("Tab"), {
      replaceOpen: true,
      canReplace: true,
    }),
    { type: "focus-replace" },
  );

  // Tab in find input when replace is closed or read-only -> natural Tab order
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("Tab"), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "none" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("Tab"), {
      replaceOpen: true,
      canReplace: false,
    }),
    { type: "none" },
  );

  // Shift+Tab in replace input -> jumps directly back to find input
  assert.deepEqual(
    resolveFindPanelKeyAction("replace", key("Tab", { shiftKey: true }), {
      replaceOpen: true,
      canReplace: true,
    }),
    { type: "focus-find" },
  );

  // Tab without Shift in replace input -> natural Tab to Replace / Replace all buttons
  assert.deepEqual(
    resolveFindPanelKeyAction("replace", key("Tab"), {
      replaceOpen: true,
      canReplace: true,
    }),
    { type: "none" },
  );

  // Enter / Shift+Enter / Ctrl+Alt+Enter / Escape
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("Enter"), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "find-next" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("Enter", { shiftKey: true }), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "find-previous" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("replace", key("Enter"), {
      replaceOpen: true,
      canReplace: true,
    }),
    { type: "replace-next" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction(
      "replace",
      key("Enter", { ctrlKey: true, altKey: true }),
      { replaceOpen: true, canReplace: true },
    ),
    { type: "replace-all" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("Escape"), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "close" },
  );

  // ArrowUp / ArrowDown inline history
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("ArrowUp"), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "history-prev" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("replace", key("ArrowDown"), {
      replaceOpen: true,
      canReplace: true,
    }),
    { type: "history-next" },
  );

  // Option shortcuts Alt+C / Alt+W / Alt+R
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("c", { altKey: true }), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "toggle-case" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("w", { altKey: true }), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "toggle-word" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("r", { altKey: true }), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "toggle-regex" },
  );

  // Mod+F / Mod+H inside panel
  assert.deepEqual(
    resolveFindPanelKeyAction("replace", key("f", { ctrlKey: true }), {
      replaceOpen: true,
      canReplace: true,
    }),
    { type: "open-find" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("h", { metaKey: true }), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "open-replace" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("h", { ctrlKey: true }), {
      replaceOpen: false,
      canReplace: false,
    }),
    { type: "open-find" },
  );
  // Ctrl+Shift+F must pass through for workspace search
  assert.deepEqual(
    resolveFindPanelKeyAction(
      "find",
      key("f", { ctrlKey: true, shiftKey: true }),
      { replaceOpen: false, canReplace: true },
    ),
    { type: "none" },
  );

  // IME composing must not hijack Enter / ArrowUp / ArrowDown
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("Enter", { isComposing: true }), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "none" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("find", key("ArrowUp", { keyCode: 229 }), {
      replaceOpen: false,
      canReplace: true,
    }),
    { type: "none" },
  );
  assert.deepEqual(
    resolveFindPanelKeyAction("replace", key("Enter", { keyCode: 229 }), {
      replaceOpen: true,
      canReplace: true,
    }),
    { type: "none" },
  );
});

test("検索/置換・操作メニュー翻訳キーが日英で解決され既存の Replace は維持される", () => {
  const ja = translator("ja-JP");
  const en = translator("en-US");

  assert.equal(en("editor.replace"), "Replace");
  assert.equal(ja("editor.replace"), "置換");
  assert.equal(en("Replace all"), "Replace all");
  assert.equal(ja("Replace all"), "すべて置換");
  assert.equal(en("Toggle replace"), "Toggle replace");
  assert.equal(ja("Toggle replace"), "置換を切り替え");
  assert.equal(en("Match whole word"), "Match whole word");
  assert.equal(ja("Match whole word"), "単語単位で検索");
  assert.equal(en("Use regular expression"), "Use regular expression");
  assert.equal(ja("Use regular expression"), "正規表現を使用");
  assert.equal(en("Invalid regular expression"), "Invalid regular expression");
  assert.equal(ja("Invalid regular expression"), "無効な正規表現");
  assert.equal(en("More actions"), "More actions");
  assert.equal(ja("More actions"), "その他の操作");

  // Existing upload conflict key must remain untouched
  assert.equal(ja("Replace"), "置き換える");
});

test("adjustScrollTopForTopSpace は最上部(0)では0を維持し、途中行では差分分だけスクロール位置を補正する", () => {
  // At scrollTop === 0: keep 0 so line 1 stays pushed below the find panel.
  assert.equal(adjustScrollTopForTopSpace(0, 0, 56), 0);
  assert.equal(adjustScrollTopForTopSpace(0, 56, 96), 0);
  assert.equal(adjustScrollTopForTopSpace(0, 96, 0), 0);

  // When scrolled down: shift by (next - prev) to prevent layout jump.
  assert.equal(adjustScrollTopForTopSpace(200, 0, 56), 256);
  assert.equal(adjustScrollTopForTopSpace(256, 56, 96), 296);
  assert.equal(adjustScrollTopForTopSpace(296, 96, 0), 200);

  // Clamp at 0 when closing a clearance larger than the current scroll offset.
  assert.equal(adjustScrollTopForTopSpace(20, 56, 0), 0);

  // No-op when clearance does not change, and sanitize negative inputs.
  assert.equal(adjustScrollTopForTopSpace(120, 48, 48), 120);
  assert.equal(adjustScrollTopForTopSpace(-10, 0, 50), 0);
  assert.equal(adjustScrollTopForTopSpace(100, -20, 40), 140);
  assert.equal(adjustScrollTopForTopSpace(100, 40, -10), 60);
});
