import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import {
  DEFAULT_FILES_EXCLUDE,
  FILES_EXCLUDE_MAX_ENTRIES,
  FILES_EXCLUDE_MAX_PATTERN_LENGTH,
  buildFilesExcludeOverrides,
} from "@iori/protocol";
import { translator } from "./i18n.ts";

const srcRoot = path.dirname(fileURLToPath(import.meta.url));

Object.assign(globalThis, {
  window: Object.assign(globalThis, {
    addEventListener() {},
    removeEventListener() {},
  }),
});

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "#native-platform") {
      return next(
        pathToFileURL(path.join(srcRoot, "native-platform-tauri.ts")).href,
        context,
      );
    }
    let base: string | undefined;
    if (specifier.startsWith("@/")) {
      base = path.join(srcRoot, specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith(pathToFileURL(srcRoot).href) &&
      !path.extname(specifier)
    ) {
      base = path.resolve(
        path.dirname(fileURLToPath(context.parentURL)),
        specifier,
      );
    }
    if (base) {
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
        if (existsSync(candidate)) {
          return next(pathToFileURL(candidate).href, context);
        }
      }
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith(".tsx")) {
      const filePath = fileURLToPath(url);
      const source = readFileSync(filePath, "utf8");
      const { outputText } = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    }
    return next(url, context);
  },
});

const {
  formatExcludeValidationError,
  isDefaultExcludePatterns,
  patternsEqual,
  validateExcludePatternInput,
} = await import("./WorkspaceFilesSettings.tsx");

test("除外パターンの正規化・追加・編集・重複検証を行う", () => {
  const existing = [...DEFAULT_FILES_EXCLUDE];

  const added = validateExcludePatternInput("  dist\\**  ", existing);
  assert.deepEqual(added, {
    ok: true,
    pattern: "dist/**",
    nextPatterns: [...existing, "dist/**"],
  });

  const duplicate = validateExcludePatternInput(" **\\.git ", existing);
  assert.deepEqual(duplicate, { ok: false, error: { code: "duplicate" } });

  const sameOnEdit = validateExcludePatternInput(" **\\.git ", existing, 0);
  assert.deepEqual(sameOnEdit, {
    ok: true,
    pattern: "**/.git",
    nextPatterns: existing,
  });

  const conflictOnEdit = validateExcludePatternInput("**/.svn", existing, 0);
  assert.deepEqual(conflictOnEdit, {
    ok: false,
    error: { code: "duplicate" },
  });

  const replaced = validateExcludePatternInput("build/**", existing, 1);
  assert.equal(replaced.ok, true);
  if (replaced.ok) {
    assert.equal(replaced.nextPatterns[1], "build/**");
    assert.deepEqual(buildFilesExcludeOverrides(replaced.nextPatterns), {
      "**/.svn": false,
      "build/**": true,
    });
  }
});

test("空欄・否定パターン・制御文字・長さ上限・件数上限を拒否し案内文を返す", () => {
  const ja = translator("ja");
  const en = translator("en");

  const empty = validateExcludePatternInput("   ", DEFAULT_FILES_EXCLUDE);
  assert.deepEqual(empty, { ok: false, error: { code: "empty" } });
  if (!empty.ok) {
    assert.equal(
      formatExcludeValidationError(empty.error, ja),
      "除外パターンを入力してください。",
    );
  }

  const negated = validateExcludePatternInput(" !tmp ", DEFAULT_FILES_EXCLUDE);
  assert.deepEqual(negated, { ok: false, error: { code: "negated" } });
  if (!negated.ok) {
    assert.match(
      formatExcludeValidationError(negated.error, ja),
      /否定パターン/,
    );
    assert.match(formatExcludeValidationError(negated.error, en), /!/);
  }

  for (const raw of ["a\0b", "a\nb", "a\rb"]) {
    const res = validateExcludePatternInput(raw, DEFAULT_FILES_EXCLUDE);
    assert.deepEqual(res, { ok: false, error: { code: "control_chars" } });
  }

  const tooLong = validateExcludePatternInput(
    "a".repeat(FILES_EXCLUDE_MAX_PATTERN_LENGTH + 1),
    DEFAULT_FILES_EXCLUDE,
  );
  assert.deepEqual(tooLong, {
    ok: false,
    error: { code: "too_long", max: FILES_EXCLUDE_MAX_PATTERN_LENGTH },
  });
  if (!tooLong.ok) {
    assert.equal(
      formatExcludeValidationError(tooLong.error, ja),
      `${FILES_EXCLUDE_MAX_PATTERN_LENGTH}文字以内の除外パターンを入力してください。`,
    );
  }

  const full = Array.from(
    { length: FILES_EXCLUDE_MAX_ENTRIES },
    (_, i) => `pattern-${i}`,
  );
  const tooMany = validateExcludePatternInput("overflow", full);
  assert.deepEqual(tooMany, {
    ok: false,
    error: { code: "too_many", max: FILES_EXCLUDE_MAX_ENTRIES },
  });
  if (!tooMany.ok) {
    assert.equal(
      formatExcludeValidationError(tooMany.error, ja),
      `除外パターンは最大${FILES_EXCLUDE_MAX_ENTRIES}件まで設定できます。`,
    );
  }
});

test("既定値一致判定と配列比較が正しく動作する", () => {
  assert.equal(isDefaultExcludePatterns([...DEFAULT_FILES_EXCLUDE]), true);
  assert.equal(
    isDefaultExcludePatterns([...DEFAULT_FILES_EXCLUDE, "**/dist"]),
    false,
  );
  assert.equal(
    isDefaultExcludePatterns([...DEFAULT_FILES_EXCLUDE].reverse()),
    false,
  );
  assert.equal(patternsEqual(["a", "b"], ["a", "b"]), true);
  assert.equal(patternsEqual(["a"], ["a", "b"]), false);
});
