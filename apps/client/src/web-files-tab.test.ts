import assert from "node:assert/strict";
import test from "node:test";
import type { FolderHistoryItem } from "@iori/protocol";
import { DEFAULT_READING_VIEW_PREFERENCES } from "./reading/view-preferences.ts";
import {
  filesTabTitle,
  filesTabUrl,
  filesTabView,
  matchesFilesWorkspace,
  readFilesTab,
  readFilesTabId,
  saveFilesTab,
  type WebFilesTab,
} from "./web-files-tab.ts";

const tab: WebFilesTab = {
  id: "83aab3c9-1ec6-4e03-ac45-076e13fdc92d",
  browserId: "browser-a",
  hostKey: "key-a",
  hostLabel: "Build machine",
  folderPath: "/work/repo",
  workspacePath: "/work/repo",
  worktreePath: "/work/repo-feature",
  worktrees: [
    { path: "/work/repo", label: "main", primary: true },
    { path: "/work/repo-feature", label: "feature" },
  ],
  root: "/work/repo-feature",
  label: "feature",
  externalFolder: false,
  theme: "system",
  density: "comfortable",
  uiFontSize: 16,
  locale: "ja",
  readingView: DEFAULT_READING_VIEW_PREFERENCES,
  view: {
    tabs: ["src/a.ts", "src/b.ts"],
    active: "src/a.ts",
    detailOpen: false,
    listOpen: true,
    expanded: ["src"],
    ratio: 40,
  },
  positions: {
    a: {
      top: 123,
      selection: { start: 124, end: 128 },
      query: "needle",
      source: true,
      markdown: { line: 1, query: "" },
    },
  },
};

test("Files uses only an opaque id in the URL and does not carry over paths, drafts or invitations", () => {
  const url = filesTabUrl(
    "https://example.org/work/repo?draft=text#invite=secret",
    tab.id,
  );
  assert.equal(url, `https://example.org/#files-tab=${tab.id}`);
  assert.equal(readFilesTabId(new URL(url).hash), tab.id);
  assert.equal(readFilesTabId("#invite=secret"), undefined);
  assert.equal(readFilesTabId("#files-tab=/work/repo"), null);
  assert.equal(readFilesTabId("#files-tab="), null);
  assert.equal(readFilesTabId(`#files-tab=${tab.id}&files-tab=other`), null);
});

test("a tab reloads its view and positions, replacing any inherited handoff and isolating browser registrations", () => {
  const entries = new Map<string, string>();
  const storage = {
    setItem(key: string, value: string) {
      entries.set(key, value);
    },
    getItem(key: string) {
      return entries.get(key) ?? null;
    },
  };
  saveFilesTab(storage, tab);
  const restored = () => readFilesTab(storage, tab.id, tab.browserId);
  assert.deepEqual(restored(), tab);
  assert.deepEqual(restored(), tab);
  const readDensity = (density: unknown) =>
    readFilesTab(
      { getItem: () => JSON.stringify({ ...tab, density }) },
      tab.id,
      tab.browserId,
    );
  assert.deepEqual(readDensity("large"), { ...tab, density: "standard" });
  assert.ok(readDensity(undefined));
  assert.equal(readFilesTab(storage, tab.id, "different-browser"), null);
  assert.equal(readFilesTab(storage, tab.id, null), null);
  const other = {
    ...tab,
    id: "8eef0133-6586-4970-b170-3dfd933b2ff2",
    view: filesTabView(tab.view, "src/b.ts"),
  };
  saveFilesTab(storage, other);
  assert.equal(restored(), null);
  assert.equal(entries.size, 1);
  assert.deepEqual(readFilesTab(storage, other.id, other.browserId), other);
});

test("opening a background file selects it only in the new tab and names the browser tab for the file or folder and Host", () => {
  const view = filesTabView(tab.view, "src/b.ts");
  assert.deepEqual(view, { ...tab.view, active: "src/b.ts", detailOpen: true });
  assert.equal(tab.view.active, "src/a.ts");
  assert.equal(tab.view.detailOpen, false);
  assert.equal(filesTabTitle({ ...tab, view }), "b.ts · Build machine — iori");
  assert.equal(
    filesTabTitle({ ...tab, view: { ...view, active: undefined } }),
    "feature · Build machine — iori",
  );
  assert.equal(
    filesTabTitle({
      ...tab,
      root: "/tmp/notes",
      label: "/tmp/notes",
      externalFolder: true,
      view: { ...view, active: undefined },
    }),
    "notes · Build machine — iori",
  );
  assert.equal(
    filesTabTitle({
      ...tab,
      standalone: {
        absolutePath: "/notes/README.md",
        displayPath: "~/README.md",
        path: "README.md",
        root: "/notes",
      },
    }),
    "README.md · Build machine — iori",
  );
});

test("a same-name Host, workspace, folder or worktree never replaces the requested target", () => {
  const folder: FolderHistoryItem = {
    openedAt: 1,
    kind: "git",
    inSidebar: true,
    workspacePath: tab.workspacePath,
    path: tab.folderPath,
    worktrees: [
      { path: tab.worktreePath, detached: false, primary: false },
      { path: tab.workspacePath, detached: false, primary: true },
    ],
  };
  assert.equal(matchesFilesWorkspace(tab, "key-a", [folder]), true);
  assert.equal(matchesFilesWorkspace(tab, "key-b", [folder]), false);
  assert.equal(
    matchesFilesWorkspace(tab, "key-a", [
      { ...folder, workspacePath: "/other/repo" },
    ]),
    false,
  );
  assert.equal(
    matchesFilesWorkspace({ ...tab, folderPath: "/other/repo" }, "key-a", [
      folder,
    ]),
    false,
  );
  assert.equal(
    matchesFilesWorkspace(tab, "key-a", [{ ...folder, worktrees: [] }]),
    false,
  );
  assert.equal(
    matchesFilesWorkspace({ ...tab, root: tab.workspacePath }, "key-a", [
      {
        ...folder,
        worktrees: folder.worktrees?.filter((item) => !item.primary),
      },
    ]),
    false,
  );
  assert.equal(
    matchesFilesWorkspace(tab, "key-a", [{ ...folder, inSidebar: false }]),
    false,
  );
  assert.equal(
    matchesFilesWorkspace(
      { ...tab, root: "/tmp/notes", externalFolder: true },
      "key-a",
      [folder],
    ),
    true,
  );
});
