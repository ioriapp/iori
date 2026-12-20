import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";

Object.assign(globalThis, { window: { crypto } });
registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "#native-platform"
        ? new URL("../native-platform-tauri.ts", import.meta.url).href
        : specifier,
      context,
    );
  },
});
const {
  loadCachedWorkspaceCatalog,
  saveCachedWorkspaceCatalog,
  clearCachedWorkspaceCatalog,
  WorkspaceHistory,
} = await import("./workspace-cache.ts");
const tree = {
  path: "/repo",
  branch: "main",
  primary: true,
  detached: false,
  createdAt: 1,
};
const folder = {
  kind: "git" as const,
  path: "/repo",
  workspacePath: "/repo",
  openedAt: 2,
  inSidebar: true,
  sidebarPosition: 1,
  worktrees: [tree],
};
const catalog = {
  schemaVersion: 1 as const,
  hostPublicKey: "host",
  syncedAt: 3,
  folders: [folder],
};

test("workspace views retain only display fields, reject corrupt or mismatched data and clear in write order", async (t) => {
  mockWindows("main");
  t.after(clearMocks);
  let saved: unknown;
  mockIPC((command, args) => {
    assert.equal(
      args && "scope" in args && args.scope,
      "workspace-catalog:host",
    );
    if (command === "native_save_view" && args && "value" in args)
      saved = args.value;
    if (command === "native_load_view") return saved;
  });
  const live = {
    ...folder,
    port: 3000,
    secret: "private",
    draft: "draft",
    worktrees: [
      {
        ...tree,
        merged: true,
        removing: true,
        port: 4000,
        unread: true,
        output: "private",
      },
    ],
  };
  await saveCachedWorkspaceCatalog("host", [live], 3);
  assert.deepEqual(saved, catalog);
  assert.deepEqual(await loadCachedWorkspaceCatalog("host"), catalog);
  for (saved of [
    { ...catalog, folders: [{}] },
    { ...catalog, schemaVersion: 0 },
    { ...catalog, hostPublicKey: "other" },
  ])
    assert.equal(await loadCachedWorkspaceCatalog("host"), null);
  await Promise.all([
    saveCachedWorkspaceCatalog("host", [live]),
    clearCachedWorkspaceCatalog("host"),
  ]);
  assert.equal(saved, null);
  assert.equal(await loadCachedWorkspaceCatalog("host"), null);
});

test("only a complete live history confirms the list and late cache reads cannot replace live data", () => {
  const history = new WorkspaceHistory();
  history.restore(catalog);
  assert.equal(history.state, "cached");
  assert.equal(history.hasConfirmedFullHistory, false);
  const request = history.begin("connection");
  history.receive(request, [{ ...folder, openedAt: 5 }], true);
  history.restore(catalog);
  assert.equal(history.folders[0]?.openedAt, 5);
  assert.equal(history.hasConfirmedFullHistory, false);
  history.receive(request, [], false);
  history.restore(catalog);
  assert.deepEqual(history.folders, []);
  assert.equal(history.hasConfirmedFullHistory, true);
  history.disconnect();
  assert.equal(history.hasConfirmedFullHistory, true);
  history.begin("reconnected");
  assert.equal(history.hasConfirmedFullHistory, false);
});

test("worktree changes before the list survive that read but not a new connection or removal", () => {
  const history = new WorkspaceHistory();
  const first = history.begin("one");
  const changed = [{ ...tree, branch: "feature" }];
  history.changeWorktrees("/repo", changed);
  history.receive(first, [folder], false);
  assert.deepEqual(history.folders[0]?.worktrees, changed);
  const pending = history.begin("one");
  history.changeWorktrees("/repo", changed);
  history.disconnect();
  assert.equal(history.hasConfirmedFullHistory, false);
  const next = history.begin("two");
  history.receive(next, [folder], false);
  history.receive(pending, [], false);
  assert.deepEqual(history.folders, [folder]);
  history.dispose();
  history.restore(catalog);
  assert.deepEqual(history.folders, []);
  assert.equal(history.hasConfirmedFullHistory, false);
});
