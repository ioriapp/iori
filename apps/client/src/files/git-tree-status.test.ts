import assert from "node:assert/strict";
import { test } from "node:test";
import type { GitChangeEntry, GitChangeKind } from "@iori/protocol";
import { buildGitTreeStatus, gitStatusLetter } from "./git-tree-status.ts";

function change(path: string, kind: GitChangeKind): GitChangeEntry {
  return { area: "unstaged", path, absolutePath: "/work/" + path, kind };
}

test("同じパスの変更はステージの順序にかかわらず優先度が高い状態を表示する", () => {
  const kinds: GitChangeKind[] = [
    "conflict",
    "deleted",
    "modified",
    "typechange",
    "renamed",
    "copied",
    "added",
    "untracked",
  ];
  for (const [i, higher] of kinds.entries()) {
    for (const lower of kinds.slice(i + 1)) {
      const entries = [change("readme", higher), change("readme", lower)];
      entries[0]!.area = "staged";
      for (const ordered of [entries, [...entries].reverse()]) {
        assert.equal(
          buildGitTreeStatus(ordered).fileStatus.get("readme"),
          higher,
        );
      }
    }
  }
  assert.deepEqual(kinds.map(gitStatusLetter), [
    "!",
    "D",
    "M",
    "T",
    "R",
    "C",
    "A",
    "U",
  ]);
});

test("変更されたファイルの祖先フォルダーだけにインジケーター対象を登録する", () => {
  const { fileStatus, modifiedDirs } = buildGitTreeStatus([
    change("src/app/view.ts", "modified"),
    change("src/lib/util.ts", "added"),
    change("docs.md", "deleted"),
  ]);
  assert.deepEqual(modifiedDirs, new Set(["", "src", "src/app", "src/lib"]));
  assert.deepEqual(
    new Set(fileStatus.keys()),
    new Set(["src/app/view.ts", "src/lib/util.ts", "docs.md"]),
  );
});
