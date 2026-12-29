import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { configureDiffCache, handleDiffRead } from "./git-diff.ts";

test("Git 差分の再読み込みを中断しても同時に開いた別の読み手は最新の内容を取得できる", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "iori-diff-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  await configureDiffCache(join(home, "cache"));
  const root = join(home, "repo");
  execFileSync("git", ["init", "-q", "--object-format=sha1", root]);
  const gitDir = join(root, ".git");
  const repository = {
    root,
    gitDir,
    commonDir: gitDir,
    hashFormat: "sha1",
  } as const;
  const source = { kind: "change", area: "untracked", path: "draft" } as const;
  const open = (refresh = false, signal?: AbortSignal) =>
    handleDiffRead(
      repository,
      "git.diffOpen",
      { root, source, refresh, initialRowCount: 1 },
      signal,
    );
  const file = join(root, source.path);
  await writeFile(file, "before\n");
  assert.equal((await open()).initialRows?.[0]?.text, "before");
  await writeFile(file, "after\n");
  const controller = new AbortController();
  const refreshing = open(true, controller.signal);
  const concurrent = open();
  controller.abort();
  const [, result] = await Promise.all([
    assert.rejects(refreshing),
    concurrent,
  ]);
  assert.equal(result.initialRows?.[0]?.text, "after");
});
