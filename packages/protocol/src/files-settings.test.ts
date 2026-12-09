import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_FILES_EXCLUDE,
  FILES_EXCLUDE_MAX_ENTRIES,
  FILES_EXCLUDE_MAX_PATTERN_LENGTH,
  ProtocolValidationError,
  buildFilesExcludeOverrides,
  eventSchema,
  isValidFileExcludePattern,
  normalizeFileExcludePattern,
  parseRequest,
  parseResponse,
  parseWorkspaceFilesSettings,
  resolveEffectiveFilesExclude,
} from "./index.ts";

const defaults = [
  "**/.git",
  "**/.svn",
  "**/.hg",
  "**/.jj",
  "**/.DS_Store",
  "**/Thumbs.db",
];
const workspacePath = "/project";
const exclude = { "**/.git": false, "**/dist": true, tmp: false };
const settings = { workspacePath, exclude };

test("除外の既定値を保持し、明示的に無効にした既定値を除き、追加パターンを適用する", () => {
  assert.deepEqual(DEFAULT_FILES_EXCLUDE, defaults);
  assert.deepEqual(resolveEffectiveFilesExclude({}), defaults);
  assert.deepEqual(
    resolveEffectiveFilesExclude({
      ...exclude,
      "**/.svn": true,
      "build/**": true,
    }),
    [...defaults.slice(1), "**/dist", "build/**"],
  );
});

test("表示中の除外パターンから既定値との差分だけを保存する", () => {
  assert.deepEqual(buildFilesExcludeOverrides(defaults), {});
  assert.deepEqual(
    buildFilesExcludeOverrides([]),
    Object.fromEntries(defaults.map((pattern) => [pattern, false])),
  );
  const effective = [
    ...defaults.slice(1),
    " **\\dist ",
    "**/dist",
    " ",
    "!tmp",
    "bad\0",
    "build/**",
  ];
  const overrides = buildFilesExcludeOverrides(effective);
  assert.deepEqual(overrides, {
    "**/.git": false,
    "**/dist": true,
    "build/**": true,
  });
  assert.deepEqual(resolveEffectiveFilesExclude(overrides), [
    ...defaults.slice(1),
    "**/dist",
    "build/**",
  ]);
});

test("除外パターンの表記を正規化し、無効な入力を拒否する", () => {
  assert.equal(normalizeFileExcludePattern("  src\\**\\*.ts  "), "src/**/*.ts");
  for (const pattern of [
    "**/.hidden",
    "src\\**",
    "tmp/",
    "a?/[ab]/{c,d}",
    "a".repeat(FILES_EXCLUDE_MAX_PATTERN_LENGTH),
  ]) {
    assert.equal(isValidFileExcludePattern(pattern), true, pattern);
  }
  for (const pattern of [
    "",
    " ",
    " !tmp ",
    "a\0b",
    "a\rb",
    "a\nb",
    "a".repeat(FILES_EXCLUDE_MAX_PATTERN_LENGTH + 1),
  ]) {
    assert.equal(isValidFileExcludePattern(pattern), false, pattern);
  }
});

test("除外設定を取得・保存し変更イベントで受信できる", () => {
  const get = {
    kind: "request",
    operationId: "get",
    method: "workspace.files.get",
    params: { path: workspacePath },
  };
  const set = {
    kind: "request",
    operationId: "set",
    method: "workspace.files.set",
    params: { path: workspacePath, exclude },
  };
  assert.deepEqual(parseRequest(get), get);
  assert.deepEqual(parseRequest(set), set);
  assert.deepEqual(parseWorkspaceFilesSettings(settings), settings);
  for (const method of [
    "workspace.files.get",
    "workspace.files.set",
  ] as const) {
    assert.deepEqual(parseResponse(method, { ok: true, result: settings }), {
      ok: true,
      result: settings,
    });
  }
  const event = { type: "workspace.files.changed", workspacePath, settings };
  assert.deepEqual(eventSchema.parse(event), event);
});

test("除外設定の通信契約は無効な値や未正規化のパターンを拒否する", () => {
  const entries = Array.from(
    { length: FILES_EXCLUDE_MAX_ENTRIES },
    (_, index) => [`pattern-${index}`, true],
  );
  const maxExclude = Object.fromEntries(entries);
  assert.deepEqual(
    parseWorkspaceFilesSettings({ workspacePath, exclude: maxExclude }).exclude,
    maxExclude,
  );
  for (const invalid of [
    { "": true },
    { " ": true },
    { "!tmp": true },
    { "a\0b": true },
    { "a\rb": true },
    { "a\nb": true },
    { "src\\dist": true },
    { " tmp ": true },
    { ["a".repeat(FILES_EXCLUDE_MAX_PATTERN_LENGTH + 1)]: true },
    { ...maxExclude, overflow: true },
    { tmp: "true" },
    { tmp: { when: "*.ts" } },
    [],
    null,
    "tmp",
  ]) {
    const invalidSettings = { workspacePath, exclude: invalid };
    assert.throws(
      () => parseWorkspaceFilesSettings(invalidSettings),
      ProtocolValidationError,
    );
    assert.throws(
      () =>
        parseRequest({
          kind: "request",
          operationId: "set",
          method: "workspace.files.set",
          params: { path: workspacePath, exclude: invalid },
        }),
      ProtocolValidationError,
    );
    for (const method of [
      "workspace.files.get",
      "workspace.files.set",
    ] as const) {
      assert.throws(
        () => parseResponse(method, { ok: true, result: invalidSettings }),
        ProtocolValidationError,
      );
    }
    assert.throws(
      () =>
        eventSchema.parse({
          type: "workspace.files.changed",
          workspacePath,
          settings: invalidSettings,
        }),
      ProtocolValidationError,
    );
  }
  assert.throws(
    () =>
      parseRequest({
        kind: "request",
        operationId: "get",
        method: "workspace.files.get",
        params: { path: "relative" },
      }),
    ProtocolValidationError,
  );
});

test("有効なファイル名を除外パターンとして保持する", () => {
  const patterns = ["constructor", "prototype", "__proto__"];
  const expected = Object.fromEntries(
    patterns.map((pattern) => [pattern, true]),
  );
  const overrides = buildFilesExcludeOverrides([...defaults, ...patterns]);
  assert.deepEqual(overrides, expected);
  const parsed = parseWorkspaceFilesSettings({
    workspacePath,
    exclude: overrides,
  });
  assert.deepEqual(parsed.exclude, expected);
  assert.deepEqual(resolveEffectiveFilesExclude(parsed.exclude), [
    ...defaults,
    ...patterns,
  ]);
});
