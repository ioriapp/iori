import assert from "node:assert/strict";
import test from "node:test";
import { compileFilesExcludeMatcher } from "./files-exclude.ts";

test("glob patterns match root-relative paths and excluded ancestors", () => {
  const cases: [string, string[], string[]][] = [
    [".codex", [".codex", ".codex/config"], ["src/.codex"]],
    ["dist", ["dist", "dist/a"], ["a/dist", "dist2"]],
    [
      "src/generated",
      ["src/generated", "src/generated/a.ts"],
      ["generated", "other/src/generated", "src/generated2"],
    ],
    ["**/dist", ["dist", "a/dist", "a/b/dist/a"], ["dist2", "a/dis"]],
    [
      "src/**/*.gen.ts",
      ["src/a.gen.ts", "src/x/y/a.gen.ts"],
      ["src/x/a.ts", "other/src/a.gen.ts"],
    ],
    [
      "*.log",
      [".hidden.log", "app.log", ".log"],
      ["src/app.log", "app.log.txt"],
    ],
    ["a?.ts", ["ab.ts", "a1.ts"], ["a.ts", "abc.ts", "a/b.ts"]],
    ["[abc].ts", ["a.ts", "b.ts"], ["d.ts", "ab.ts"]],
    ["[a-z].ts", ["a.ts", "z.ts"], ["A.ts", "0.ts"]],
    ["[!a-z].ts", ["A.ts", "0.ts"], ["a.ts", "z.ts"]],
    ["[^a-z].ts", ["A.ts", "0.ts"], ["a.ts", "z.ts"]],
    [
      "{src,lib}/generated",
      ["src/generated", "lib/generated/a"],
      ["other/generated"],
    ],
    [
      "{src,{lib,test}}/generated",
      ["src/generated", "lib/generated/a", "test/generated"],
      ["other/generated"],
    ],
    ["{src/a,lib/b}.ts", ["src/a.ts", "lib/b.ts"], ["src/b.ts"]],
    ["build/", ["build", "build/a"], ["a/build", "builder"]],
    ["!dist", [], ["dist", "!dist"]],
  ];
  for (const [pattern, matching, missing] of cases) {
    const matcher = compileFilesExcludeMatcher([pattern], {
      caseSensitive: true,
    });
    for (const path of matching) {
      assert.equal(matcher.isExcludedPath(path), true, `${pattern}: ${path}`);
      const slash = path.lastIndexOf("/");
      assert.equal(
        matcher.isExcludedEntry(
          slash < 0 ? "" : path.slice(0, slash),
          path.slice(slash + 1),
        ),
        true,
      );
    }
    for (const path of missing)
      assert.equal(matcher.isExcludedPath(path), false, `${pattern}: ${path}`);
  }
});

test("case sensitivity follows the selected option", () => {
  for (const caseSensitive of [false, true]) {
    const matcher = compileFilesExcludeMatcher(["**/DIST", "src/[A-Z].ts"], {
      caseSensitive,
    });
    assert.equal(matcher.isExcludedPath("a/dist/file"), !caseSensitive);
    assert.equal(matcher.isExcludedPath("src/a.ts"), !caseSensitive);
    assert.equal(matcher.isExcludedPath("src/A.ts"), true);
  }
});

test("wildcard matching and brace expansion are bounded for pathological patterns", () => {
  const matcher = compileFilesExcludeMatcher([
    "*a".repeat(200) + "b",
    "**/".repeat(100) + "missing",
  ]);
  assert.equal(matcher.isExcludedPath("a".repeat(250)), false);
  assert.equal(matcher.isExcludedPath("a/".repeat(100) + "other"), false);
  const excessive = "{a,b}".repeat(100);
  const braces = compileFilesExcludeMatcher([excessive]);
  assert.equal(braces.isExcludedPath("a".repeat(100)), false);
  assert.equal(braces.isExcludedPath(excessive), true);
});
