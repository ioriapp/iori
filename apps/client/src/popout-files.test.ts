import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import ts from "typescript";
import { canClearSentComments } from "./git/diff-review.ts";
import { DEFAULT_READING_VIEW_PREFERENCES } from "./reading/view-preferences.ts";
import type {
  MainToPopoutMessage,
  PopoutFilesPayload,
  PopoutToMainMessage,
  SavedPopoutFilesState,
} from "./popout-files.ts";
import type { OpenFile } from "./workspace-panel.tsx";

// popout-files.ts uses workspace-panel.tsx, which Node cannot load by itself.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith(".tsx")) return next(url, context);
    const { outputText } = ts.transpileModule(
      readFileSync(new URL(url), "utf8"),
      {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      },
    );
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const {
  isPopoutFilesTab,
  samePopoutTarget,
  mergePopoutViewStateIntoViews,
  parseMainToPopoutMessage,
  parsePopoutFilesPayload,
  parsePopoutToMainMessage,
  parseSavedPopoutFilesState,
  popoutViewStateKey,
} = await import("./popout-files.ts");

const folder: OpenFile = {
  kind: "directory",
  absolutePath: "/shared/notes",
  root: "/shared/notes",
  path: "",
  displayPath: "/shared/notes",
};
const singleFile: OpenFile = {
  kind: "file",
  absolutePath: "/work/app/src/a.ts",
  root: "/work/app",
  path: "src/a.ts",
  displayPath: "src/a.ts",
};
const agentTargets = [
  {
    terminalId: "terminal-1",
    worktreePath: "/work/app",
    label: "main",
    isTeamParent: true,
    cliName: "Claude Code",
  },
  {
    terminalId: "terminal-2",
    worktreePath: "/work/app",
    label: "main",
    isTeamParent: false,
  },
];
const payload: PopoutFilesPayload = {
  scopeKey: "host-a:/work/app",
  tabId: "tab-1",
  panelId: "panel-1",
  dockPanelId: "dock-1",
  hostKey: "host-a",
  hostLabel: "Build machine",
  isLocalHost: false,
  hostOs: "linux",
  installerSshDestination: "dev@build",
  externalEditor: "code",
  connectionId: "connection-1",
  folderPath: "/work/app",
  workspacePath: "/work/app",
  worktreePath: "/work/app-feature",
  cwd: "/work/app-feature",
  label: "feature",
  externalFolder: false,
  worktrees: [
    { path: "/work/app", label: "main", primary: true },
    { path: "/work/app-feature", label: "feature" },
  ],
  revealInFileManager: true,
  initialViewState: {
    tabs: ["src/a.ts"],
    active: "src/a.ts",
    detailOpen: true,
    listOpen: true,
    expanded: ["src"],
    ratio: 40,
  },
  theme: "dark",
  density: "compact",
  uiFontSize: 16,
  locale: "ja",
};

test("only Files and Git Views, and an opened file or folder, move to a window", () => {
  assert.equal(isPopoutFilesTab("files"), true);
  assert.equal(isPopoutFilesTab("git"), true);
  assert.equal(isPopoutFilesTab("file", folder), true);
  assert.equal(isPopoutFilesTab("file", singleFile), true);
  assert.equal(isPopoutFilesTab("file"), false);
  for (const kind of ["start", "terminal", "board", "issues", "ci"] as const)
    assert.equal(isPopoutFilesTab(kind, folder), false, kind);
});

test("one file's state is keyed by its panel; Files, Git and outside folders add the path shown", () => {
  assert.equal(
    popoutViewStateKey("file", "mobile:panel-1", "/work/app", singleFile),
    "panel-1",
  );
  for (const kind of ["files", "git"] as const)
    assert.equal(
      popoutViewStateKey(kind, "mobile:panel-1", "/work/app"),
      "panel-1:reading:/work/app",
      kind,
    );
  assert.equal(
    popoutViewStateKey("file", "panel-1", "/shared/notes", folder),
    "panel-1:reading:/shared/notes",
  );
});

test("a pop-out payload is read back from its JSON text as it was given", () => {
  assert.deepEqual(parsePopoutFilesPayload(JSON.stringify(payload)), payload);
  assert.deepEqual(
    parsePopoutFilesPayload(JSON.stringify({ ...payload, density: "large" })),
    { ...payload, density: "standard" },
  );
  const invited = { ...payload };
  delete invited.installerSshDestination;
  assert.deepEqual(parsePopoutFilesPayload(JSON.stringify(invited)), invited);
  const outside = { ...payload, externalFolder: true, file: folder };
  assert.deepEqual(parsePopoutFilesPayload(JSON.stringify(outside)), outside);
  // A Host the main window had no connection to still opens; the window reconnects.
  const disconnected = { ...payload, connectionId: "" };
  assert.deepEqual(
    parsePopoutFilesPayload(JSON.stringify(disconnected)),
    disconnected,
  );
  const opening = {
    ...payload,
    openRequest: { tabId: "tab-1", path: "src/a.ts", kind: "file", id: 7 },
  };
  assert.deepEqual(parsePopoutFilesPayload(JSON.stringify(opening)), opening);
  for (const closeBehavior of ["return", "close"] as const) {
    const withCloseBehavior = { ...payload, closeBehavior };
    assert.deepEqual(
      parsePopoutFilesPayload(JSON.stringify(withCloseBehavior)),
      withCloseBehavior,
    );
  }
  for (const viewKind of ["files", "file", "git"] as const) {
    const moved = { ...payload, viewKind };
    assert.deepEqual(parsePopoutFilesPayload(JSON.stringify(moved)), moved);
  }
  const requested = {
    ...payload,
    agentTargets,
    fileHistoryRequest: { tabId: "tab-1", path: "src/a.ts", id: 4 },
    diffOpenRequest: {
      tabId: "tab-1",
      path: "src/a.ts",
      baseBranch: "main",
      id: 5,
    },
  };
  assert.deepEqual(
    parsePopoutFilesPayload(JSON.stringify(requested)),
    requested,
  );
});

test("the pop-out receives reading preferences on opening and on subsequent changes", () => {
  const readingView = { filesWrap: true, gitListLayout: "tree", ciLogWrap: 1 };
  const expected = {
    ...DEFAULT_READING_VIEW_PREFERENCES,
    filesWrap: true,
    gitListLayout: "tree",
  };
  assert.deepEqual(
    parsePopoutFilesPayload(JSON.stringify({ ...payload, readingView }))
      ?.readingView,
    expected,
  );
  const update = {
    kind: "preferences",
    density: "comfortable",
    theme: "dark",
    uiFontSize: 16,
    locale: "ja",
  };
  assert.deepEqual(
    parseMainToPopoutMessage(JSON.stringify({ ...update, readingView })),
    { ...update, readingView: expected },
  );
});

test("a payload that is missing or malformed opens no window", () => {
  assert.equal(parsePopoutFilesPayload(null), null);
  assert.equal(parsePopoutFilesPayload("{"), null);
  assert.equal(parsePopoutFilesPayload("[]"), null);
  const broken: Record<string, unknown>[] = [
    { ...payload, scopeKey: undefined },
    { ...payload, connectionId: undefined },
    { ...payload, externalFolder: "yes" },
    { ...payload, uiFontSize: "16" },
    { ...payload, worktrees: undefined },
    { ...payload, worktrees: [{ path: "/work/app" }] },
    { ...payload, file: { ...folder, kind: "symlink" } },
    { ...payload, file: { kind: "directory" } },
    { ...payload, openRequest: { tabId: "tab-1", path: "src/a.ts" } },
    { ...payload, closeBehavior: "keep" },
    { ...payload, closeBehavior: true },
    { ...payload, viewKind: "board" },
    { ...payload, agentTargets: "none" },
    { ...payload, agentTargets: [{ ...agentTargets[0], label: undefined }] },
    { ...payload, agentTargets: [{ ...agentTargets[0], isTeamParent: 1 }] },
    { ...payload, agentTargets: [{ ...agentTargets[0], cliName: 1 }] },
    { ...payload, fileHistoryRequest: { tabId: "tab-1", path: "src/a.ts" } },
    {
      ...payload,
      diffOpenRequest: {
        tabId: "tab-1",
        path: "src/a.ts",
        baseBranch: 1,
        id: 5,
      },
    },
  ];
  for (const value of broken)
    assert.equal(parsePopoutFilesPayload(JSON.stringify(value)), null);
});

test("each message the main window sends to the pop-out is read back as sent", () => {
  const messages: MainToPopoutMessage[] = [
    {
      kind: "open-file",
      request: {
        tabId: "tab-1",
        path: "src/a.ts",
        kind: "file",
        line: 3,
        column: 7,
        id: 7,
      },
    },
    {
      kind: "open-file",
      request: { tabId: "tab-1", path: "src", kind: "directory", id: 8 },
    },
    {
      kind: "workspace-search",
      request: { tabId: "tab-1", folder: "src", id: 2 },
    },
    { kind: "workspace-search", request: { tabId: "tab-1", id: 3 } },
    {
      kind: "preferences",
      theme: "light",
      uiFontSize: 18,
      locale: "en",
      externalEditor: "code",
      hostKey: "host-a",
      isLocalHost: false,
      hostOs: "Linux",
      installerSshDestination: "dev@build",
    },
    { kind: "external-editor-saved", id: 1, ok: false },
    { kind: "external-editor-ssh-changed", hostKey: "host-a" },
    {
      kind: "preferences",
      theme: "light",
      uiFontSize: 18,
      locale: "en",
      closeBehavior: "return",
    },
    {
      kind: "preferences",
      theme: "dark",
      uiFontSize: 14,
      locale: "ja",
      closeBehavior: "close",
    },
    { kind: "worktrees", worktrees: [] },
    { kind: "agent-targets", agentTargets },
    { kind: "agent-targets", agentTargets: [] },
    {
      kind: "file-history",
      request: { tabId: "tab-1", path: "src/a.ts", id: 4 },
    },
    {
      kind: "open-diff",
      request: { tabId: "tab-1", path: "src/a.ts", baseBranch: "main", id: 5 },
    },
    { kind: "open-diff", request: { tabId: "tab-1", path: "src/a.ts", id: 6 } },
    { kind: "return-to-main", scopeKey: "s", tabId: "t", panelId: "p" },
    { kind: "close-tab", scopeKey: "s", tabId: "t", panelId: "p" },
  ];
  for (const message of messages)
    assert.deepEqual(
      parseMainToPopoutMessage(JSON.stringify(message)),
      message,
    );
});

test("別ウィンドウからの挿入要求と結果のIDを読み取り、成功時に送信前と本文が同じなら削除可能と判定する", () => {
  const submitted = [{ id: "a", body: "Rename" }];
  const request = parsePopoutToMainMessage(
    JSON.stringify({
      kind: "send-text-to-terminal",
      scopeKey: payload.scopeKey,
      id: "send-1",
      text: "Rename",
    }),
  );
  assert.ok(request?.kind === "send-text-to-terminal");
  assert.equal(request.id, "send-1");
  for (const ok of [false, true]) {
    const result = parseMainToPopoutMessage(
      JSON.stringify({
        kind: "terminal-text-result",
        id: request.id,
        ok,
      }),
    );
    assert.ok(result?.kind === "terminal-text-result");
    assert.equal(result.id, request.id);
    assert.equal(canClearSentComments(result.ok, submitted, submitted), ok);
    assert.equal(
      canClearSentComments(result.ok, submitted, [
        { id: "a", body: "Rename this" },
      ]),
      false,
    );
  }
});

test("a message from the main window that the pop-out cannot act on is ignored", () => {
  for (const value of [
    "{",
    "7",
    "{}",
    '{"kind":"reload"}',
    '{"kind":"open-file"}',
    '{"kind":"open-file","request":{"tabId":"t","path":"a","id":"1"}}',
    '{"kind":"workspace-search","request":{"folder":"src","id":1}}',
    '{"kind":"preferences","theme":"dark","locale":"ja"}',
    '{"kind":"preferences","theme":"dark","uiFontSize":16,"locale":"ja","closeBehavior":"keep"}',
    '{"kind":"preferences","theme":"dark","uiFontSize":16,"locale":"ja","closeBehavior":1}',
    '{"kind":"worktrees","worktrees":"none"}',
    '{"kind":"agent-targets"}',
    '{"kind":"agent-targets","agentTargets":[{"terminalId":"t"}]}',
    '{"kind":"file-history","request":{"tabId":"t","path":"a"}}',
    '{"kind":"open-diff","request":{"tabId":"t","id":1}}',
    '{"kind":"open-diff","request":{"tabId":"t","path":"a","id":1,"baseBranch":1}}',
  ])
    assert.equal(parseMainToPopoutMessage(value), null, value);
});

test("each message the pop-out sends to the main window is read back as sent", () => {
  const messages: PopoutToMainMessage[] = [
    {
      kind: "external-editor-settings",
      target: { section: "general", focus: "external-editor" },
    },
    {
      kind: "external-editor-settings",
      target: {
        section: "connection",
        hostKey: "host-a",
        focus: "external-editor-ssh",
      },
    },
    { kind: "external-editor-default", editorId: "code", id: 1 },
    { kind: "external-editor-ssh-changed", hostKey: "host-a" },
    {
      kind: "view-state",
      scopeKey: "host-a:/work/app",
      tabId: "tab-1",
      panelId: "panel-1",
      state: { tabs: ["src/a.ts"], active: "src/a.ts" },
    },
    {
      kind: "returning",
      scopeKey: "host-a:/work/app",
      tabId: "tab-1",
      panelId: "panel-1",
      state: { tabs: [] },
    },
    {
      kind: "returning",
      scopeKey: "host-a:/work/app",
      tabId: "tab-1",
      panelId: "panel-1",
      state: { tabs: [] },
      closeTab: true,
    },
    {
      kind: "file-history",
      scopeKey: "host-a:/work/app",
      worktreePath: "/work/app",
      absolutePath: "/work/app/src/a.ts",
    },
    {
      kind: "open-diff",
      scopeKey: "host-a:/work/app",
      worktreePath: "/work/app",
      path: "src/a.ts",
      baseBranch: "main",
    },
    {
      kind: "open-diff",
      scopeKey: "host-a:/work/app",
      worktreePath: "/work/app",
      path: "src/a.ts",
    },
    {
      kind: "send-path-to-terminal",
      scopeKey: "host-a:/work/app",
      worktreePath: "/work/app",
      absolutePath: "/work/app/src/a.ts",
    },
    {
      kind: "open-terminal-in-folder",
      scopeKey: "host-a:/work/app",
      worktreePath: "/work/app",
      absolutePath: "/work/app/src",
    },
    { kind: "select-worktree", scopeKey: "host-a:/work/app", path: "/work/b" },
    {
      kind: "open-file-in-main",
      scopeKey: "host-a:/work/app",
      file: singleFile,
    },
    {
      kind: "open-file-in-main",
      scopeKey: "host-a:/work/app",
      file: { ...singleFile, line: 3, column: 7 },
      standalone: true,
    },
    {
      kind: "send-text-to-terminal",
      scopeKey: "host-a:/work/app",
      text: "src/a.ts:3 review",
    },
    {
      kind: "send-text-to-terminal",
      scopeKey: "host-a:/work/app",
      text: "src/a.ts:3 review",
      terminalId: "terminal-1",
    },
  ];
  for (const message of messages)
    assert.deepEqual(
      parsePopoutToMainMessage(JSON.stringify(message)),
      message,
    );
});

test("the pop-out can change only valid reading preferences without a workspace scope", () => {
  const kind = "reading-view-preferences";
  const patch = { gitDiffWrap: false, filesSortOrder: "size", theme: "light" };
  assert.deepEqual(parsePopoutToMainMessage(JSON.stringify({ kind, patch })), {
    kind,
    patch: { gitDiffWrap: false },
  });
  for (const invalid of [
    undefined,
    null,
    [],
    {},
    { filesWrap: 1 },
    { theme: "light" },
  ])
    assert.equal(
      parsePopoutToMainMessage(JSON.stringify({ kind, patch: invalid })),
      undefined,
    );
});

test("a message from the pop-out that the main window cannot act on is ignored", () => {
  for (const value of [
    "{",
    "[]",
    '{"kind":"view-state","tabId":"t","panelId":"p","state":{}}',
    '{"kind":"view-state","scopeKey":"s","panelId":"p","state":{}}',
    '{"kind":"returning","scopeKey":"s","tabId":"t","panelId":"p","state":{},"closeTab":"yes"}',
    '{"kind":"file-history","scopeKey":"s","worktreePath":"/w"}',
    '{"kind":"open-diff","scopeKey":"s","worktreePath":"/w","path":"a","baseBranch":1}',
    '{"kind":"select-worktree","scopeKey":"s"}',
    '{"kind":"open-file-in-main","scopeKey":"s"}',
    '{"kind":"open-file-in-main","scopeKey":"s","file":{"path":"a"}}',
    '{"kind":"open-file-in-main","scopeKey":"s","file":{"absolutePath":"/w/a","root":"/w","path":"a","displayPath":"a"},"standalone":"yes"}',
    '{"kind":"send-text-to-terminal","scopeKey":"s"}',
    '{"kind":"send-text-to-terminal","scopeKey":"s","text":""}',
    '{"kind":"send-text-to-terminal","scopeKey":"s","text":"a","terminalId":1}',
    '{"kind":"close-tab","scopeKey":"s"}',
  ])
    assert.equal(parsePopoutToMainMessage(value), null, value);
});

test("the pop-out's last state replaces only its own panel, and only in the layout it came from", () => {
  const views = {
    "panel-1": { tabs: ["old.ts"] },
    "panel-2": { tabs: ["other.ts"] },
  };
  const saved: SavedPopoutFilesState = {
    scopeKey: "scope-a",
    tabId: "tab-1",
    panelId: "panel-1",
    state: { tabs: ["new.ts"] },
    updatedAt: 1,
  };
  assert.deepEqual(mergePopoutViewStateIntoViews(views, saved, "scope-a"), {
    "panel-1": { tabs: ["new.ts"] },
    "panel-2": { tabs: ["other.ts"] },
  });
  assert.deepEqual(views["panel-1"], { tabs: ["old.ts"] });
  assert.deepEqual(
    mergePopoutViewStateIntoViews(views, saved, "scope-b"),
    views,
  );
  assert.deepEqual(
    mergePopoutViewStateIntoViews(views, null, "scope-a"),
    views,
  );
  // A pop-out that never reported a state leaves the panel's own state alone.
  const unreported = { ...saved, state: undefined };
  assert.deepEqual(
    mergePopoutViewStateIntoViews(views, unreported, "scope-a"),
    views,
  );
});

test("saved pop-out state is validated before merging", () => {
  assert.deepEqual(
    parseSavedPopoutFilesState({
      scopeKey: "scope-a",
      tabId: "tab-1",
      panelId: "panel-1",
      state: { tabs: ["a.ts"] },
      updatedAt: 42,
    }),
    {
      scopeKey: "scope-a",
      tabId: "tab-1",
      panelId: "panel-1",
      state: { tabs: ["a.ts"] },
      updatedAt: 42,
    },
  );
  assert.equal(parseSavedPopoutFilesState(null), null);
  assert.equal(parseSavedPopoutFilesState({ scopeKey: "a" }), null);
});

test("切り替え完了と閉じる操作は別ウィンドウの表示対象を識別する", () => {
  const target = {
    scopeKey: payload.scopeKey,
    tabId: payload.tabId,
    panelId: payload.panelId,
  };
  const shown = { kind: "shown", payload };
  const close = parseMainToPopoutMessage(
    JSON.stringify({ kind: "close-tab", ...target }),
  );
  assert.ok(close?.kind === "close-tab");
  assert.equal(samePopoutTarget(payload, close), true);
  for (const field of ["scopeKey", "tabId", "panelId"])
    assert.equal(
      samePopoutTarget({ ...payload, [field]: "other" }, close),
      false,
    );
  assert.deepEqual(parsePopoutToMainMessage(JSON.stringify(shown)), shown);
  assert.equal(parseMainToPopoutMessage('{"kind":"close-tab"}'), null);
});
