import assert from "node:assert/strict";
import test from "node:test";
import { summarizeStatusPaths } from "./worktree-removal.ts";

test("名前変更とコピーは変更先だけを数え、削除後に未追跡になった同じパスは1件にまとめる", () => {
  const status = [
    "R  new name.txt",
    "old name.txt",
    " C copy.txt",
    "source.txt",
    "D  draft.txt",
    "?? draft.txt",
    "",
  ].join("\0");
  assert.deepEqual(summarizeStatusPaths(status), {
    paths: ["new name.txt", "copy.txt", "draft.txt"],
  });
});
