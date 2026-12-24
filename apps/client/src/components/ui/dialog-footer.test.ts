import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

test("DialogFooter はボタンの幅に合わせて md から横に並べる", () => {
  const source = readFileSync(new URL("./dialog.tsx", import.meta.url), "utf8");
  const footer = source.match(/<div\s+data-slot="dialog-footer"[^>]*>/u)?.[0];
  assert.ok(footer);
  assert.match(footer, /[\s"]md:flex-row[\s"]/u);
  assert.doesNotMatch(footer, /[\s"]sm:flex-row[\s"]/u);
});

test("各ダイアログで DialogFooter の並びを sm から切り替えない", () => {
  const root = resolve(import.meta.dirname, "../..");
  const overrides = globSync("**/*.tsx", { cwd: root }).filter((file) => {
    const source = readFileSync(join(root, file), "utf8");
    return /<DialogFooter\b[^>]*\bsm:flex-(?:row|col)\b/u.test(source);
  });
  assert.deepEqual(overrides, []);
});
