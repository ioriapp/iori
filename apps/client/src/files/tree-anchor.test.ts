import assert from "node:assert/strict";
import { test } from "node:test";
import {
  captureAnchor,
  captureTarget,
  resolveTarget,
  restoreScroll,
  treeRowOf,
  isCurrentGeneration,
} from "./tree-anchor.ts";

const rows =
  (...paths: string[]) =>
  (path: string) => {
    const index = paths.indexOf(path);
    return index < 0 ? undefined : index;
  };
const siblings = rows("dir/a", "dir/b", "dir/c");

test("上の行が増減しても同じパスと行内の位置を復元する", () => {
  const anchor = captureAnchor(
    { index: 2, offsetInRow: 7, logicalTop: 63 },
    captureTarget(2, "dir/b", 1, (index) => ["dir/a", "dir/b", "dir/c"][index]),
  )!;
  assert.deepEqual(
    restoreScroll(anchor, rows("dir", "new", "dir/a", "dir/b"), 4, 28, 1),
    { index: 3, align: "start", offsetInRow: 7, key: 1 },
  );
  assert.deepEqual(restoreScroll(anchor, rows("dir", "dir/b"), 2, 28, 2), {
    index: 1,
    align: "start",
    offsetInRow: 7,
    key: 2,
  });
  assert.equal(restoreScroll(anchor, rows("dir/b"), 1, 4, 3).offsetInRow, 3);
});

test("最上部ではスクロール位置の復元を要求しない", () => {
  assert.equal(
    captureAnchor(
      { index: 0, offsetInRow: 0, logicalTop: 0 },
      captureTarget(0, "a", 0, () => undefined),
    ),
    undefined,
  );
});

test("対象がなくなれば直前の兄弟、直後の兄弟、親、範囲内の行の順に復元する", () => {
  const target = captureTarget(
    4,
    "dir/b",
    siblings("dir/b")!,
    (index) => ["dir/a", "dir/b", "dir/c"][index],
  );
  assert.equal(resolveTarget(target, rows("dir", "dir/a", "dir/c"), 3), 1);
  assert.equal(resolveTarget(target, rows("dir", "dir/c"), 2), 1);
  assert.equal(resolveTarget(target, rows("dir"), 1), 0);
  assert.equal(resolveTarget(target, rows("x", "y"), 2), 1);
  assert.equal(resolveTarget(target, rows(), 0), 0);
});

test("展開済みフォルダーの位置や子の件数が変われば平坦化した行番号も追従する", () => {
  const positions = new Map([
    ["a", 0],
    ["b", 1],
    ["b/sub", 0],
    ["b/sub/file", 2],
  ]);
  const children = (parent: string) =>
    parent === ""
      ? ([
          [0, "a"],
          [positions.get("b")!, "b"],
        ] as const)
      : parent === "b"
        ? ([[0, "b/sub"]] as const)
        : [];
  let aSize = 3;
  const size = (path: string) => (path === "a" ? aSize : 3);
  assert.equal(treeRowOf("b", positions, children, size), 4);
  assert.equal(treeRowOf("b/sub/file", positions, children, size), 8);
  positions.set("b", 2);
  aSize = 4;
  assert.equal(treeRowOf("b", positions, children, size), 6);
  assert.equal(treeRowOf("b/sub/file", positions, children, size), 10);
  assert.equal(treeRowOf("a/file", positions, children, size), undefined);
  assert.equal(
    treeRowOf("b/sub/file", positions, () => [], size),
    undefined,
  );
});

test("新しい再取得やユーザー操作の後は古い世代の補正を拒否する", () => {
  let generation = 1;
  const captured = generation;
  assert.equal(isCurrentGeneration(captured, generation), true);
  generation += 1; // refresh
  assert.equal(isCurrentGeneration(captured, generation), false);
  const next = generation;
  generation += 1; // user interaction
  assert.equal(isCurrentGeneration(next, generation), false);
});
