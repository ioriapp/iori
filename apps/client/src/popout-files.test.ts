import assert from "node:assert/strict";
import test from "node:test";
import {
  isPopoutFilesTab,
  mergePopoutViewStateIntoViews,
  parseMainToPopoutMessage,
  parsePopoutFilesPayload,
  parsePopoutToMainMessage,
  parseSavedPopoutFilesState,
  type MainToPopoutMessage,
  type PopoutFilesPayload,
  type PopoutToMainMessage,
  type SavedPopoutFilesState,
} from "./popout-files.ts";
import type { OpenFile } from "./workspace-panel.tsx";

const folder: OpenFile = {
  kind: "directory",
  absolutePath: "/shared/notes",
  root: "/shared/notes",
  path: "",
  displayPath: "/shared/notes",
};
const payload: PopoutFilesPayload = {
  scopeKey: "host-a:/work/app",
  tabId: "tab-1",
  panelId: "panel-1",
  hostKey: "host-a",
  hostLabel: "Build machine",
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
  uiFontSize: 16,
  locale: "ja",
};

test("only Files Views and folders opened outside the workspace move to a window", () => {
  assert.equal(isPopoutFilesTab("files"), true);
  assert.equal(isPopoutFilesTab("file", folder), true);
  assert.equal(isPopoutFilesTab("file", { ...folder, kind: "file" }), false);
  assert.equal(isPopoutFilesTab("file"), false);
  for (const kind of [
    "start",
    "git",
    "terminal",
    "board",
    "issues",
    "ci",
  ] as const)
    assert.equal(isPopoutFilesTab(kind, folder), false, kind);
});

test("a pop-out payload is read back from its JSON text as it was given", () => {
  assert.deepEqual(parsePopoutFilesPayload(JSON.stringify(payload)), payload);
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
    { kind: "preferences", theme: "light", uiFontSize: 18, locale: "en" },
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
    { kind: "return-to-main" },
    { kind: "close-tab" },
  ];
  for (const message of messages)
    assert.deepEqual(
      parseMainToPopoutMessage(JSON.stringify(message)),
      message,
    );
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
  ])
    assert.equal(parseMainToPopoutMessage(value), null, value);
});

test("each message the pop-out sends to the main window is read back as sent", () => {
  const messages: PopoutToMainMessage[] = [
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
  ];
  for (const message of messages)
    assert.deepEqual(
      parsePopoutToMainMessage(JSON.stringify(message)),
      message,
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
