import assert from "node:assert/strict";
import test from "node:test";
import type { SerializedDockview } from "dockview-react";
import type { WorkspaceTab } from "./workspace-panel.tsx";
import {
  createWorkspaceDockAdapter,
  removedDockTabs,
  replaceDockTab,
} from "./workspace-dock-adapter.ts";
import { createWorkspaceStore } from "./workspace-state.ts";

// A remove notification can be the middle of a move, or close one split only.
test("パネルの移動や分割の片方を閉じた時に、残っている論理タブを削除しない", () => {
  const removed = new Set(["terminal:moved", "files:split", "terminal:closed"]);
  const settled = new Set(["terminal:moved", "files:split"]);
  assert.deepEqual(removedDockTabs(removed, settled), ["terminal:closed"]);
});

test("Dockview準備前の開始タブ置換で、ペインの分割・位置・選択と旧形式のパネルIDを保持する", () => {
  const layout: SerializedDockview = {
    grid: {
      root: {
        type: "branch",
        data: [
          {
            type: "leaf",
            size: 400,
            data: { id: "left", views: ["start:1"], activeView: "start:1" },
          },
          {
            type: "leaf",
            size: 800,
            data: { id: "right", views: ["files:1"], activeView: "files:1" },
          },
        ],
      },
      width: 1200,
      height: 800,
      orientation: "HORIZONTAL" as SerializedDockview["grid"]["orientation"],
    },
    panels: {
      "start:1": {
        id: "start:1",
        contentComponent: "workspace",
        params: { tabId: "start:1" },
      },
      "files:1": {
        id: "files:1",
        contentComponent: "workspace",
        params: { tabId: "files:1" },
      },
    },
    activeGroup: "left",
  };
  const terminal: WorkspaceTab = {
    id: "terminal:1",
    kind: "terminal",
    title: "bash",
    terminalId: "1",
    target: {
      host: { publicKey: "host", hostName: "Host", addresses: [] },
      folder: {
        path: "/workspace",
        workspacePath: "/workspace",
        kind: "folder",
        openedAt: 0,
        inSidebar: true,
      },
      folderPath: "/workspace",
      worktree: { path: "/workspace", primary: true, detached: false },
      cwd: "/workspace",
    },
  };
  const before = structuredClone(layout);
  const result = replaceDockTab(layout, "start:1", terminal);
  assert.ok(result);
  assert.deepEqual(result.grid, before.grid);
  assert.equal(result.activeGroup, before.activeGroup);
  assert.equal(result.panels["start:1"].id, "start:1");
  assert.deepEqual(result.panels["start:1"].params, { tabId: terminal.id });
  assert.equal(result.panels["start:1"].title, terminal.title);
  assert.deepEqual(result.panels["files:1"], before.panels["files:1"]);
  assert.deepEqual(layout, before);
});

test("空のDockviewへ非アクティブな初期タブを順に同期する時、activeGroupが未設定でも1つ目のグループ内へタブを追加する", () => {
  const target: WorkspaceTab["target"] = {
    host: { publicKey: "host", hostName: "Host", addresses: [] },
    folder: {
      path: "/repo",
      workspacePath: "/repo",
      kind: "git",
      openedAt: 0,
      inSidebar: true,
    },
    folderPath: "/repo",
    worktree: { path: "/repo", primary: true, detached: false },
    cwd: "/repo",
  };
  const tabs: WorkspaceTab[] = [
    { id: "start:1", kind: "start", title: "Start", target },
    { id: "files:1", kind: "files", title: "Files", target },
    { id: "git:1", kind: "git", title: "Git", target },
    { id: "board:1", kind: "board", title: "Board", target },
  ];
  const store = createWorkspaceStore();
  store.update(() => ({ tabs, activeTabId: "board:1" }));
  const adapter = createWorkspaceDockAdapter(store);

  type FakePanel = {
    id: string;
    params: { tabId: string; emptyPane?: boolean };
    group: { id: string; panels: FakePanel[] };
    api: { isActive: boolean; setActive: () => void; close: () => void };
  };
  const groups: Array<{ id: string; panels: FakePanel[] }> = [];
  const panels: FakePanel[] = [];
  const positions: Array<unknown> = [];
  const api = {
    panels,
    groups,
    activeGroup: undefined as { id: string; panels: FakePanel[] } | undefined,
    getGroup: (id: string) => groups.find((g) => g.id === id),
    getPanel: (id: string) => panels.find((p) => p.id === id),
    addPanel: (options: {
      id: string;
      inactive?: boolean;
      params: { tabId: string };
      position?: { referenceGroup: string; direction: string };
    }) => {
      positions.push(options.position);
      const group = options.position?.referenceGroup
        ? groups.find((g) => g.id === options.position?.referenceGroup)!
        : (() => {
            const created = { id: `group-${groups.length + 1}`, panels: [] };
            groups.push(created);
            return created;
          })();
      const panel: FakePanel = {
        id: options.id,
        params: options.params,
        group,
        api: {
          isActive: !options.inactive,
          setActive: () => {
            panel.api.isActive = true;
            api.activeGroup = group;
          },
          close: () => {},
        },
      };
      // Mirror Dockview: adding an inactive panel leaves activeGroup undefined.
      if (!options.inactive) api.activeGroup = group;
      group.panels.push(panel);
      panels.push(panel);
      return panel;
    },
  };

  adapter.restore(
    api as unknown as Parameters<typeof adapter.restore>[0],
    "scope",
    () => "scope",
  );
  adapter.sync();

  assert.equal(groups.length, 1);
  assert.deepEqual(positions, [
    undefined,
    { referenceGroup: "group-1", direction: "within" },
    { referenceGroup: "group-1", direction: "within" },
    { referenceGroup: "group-1", direction: "within" },
  ]);
  assert.equal(api.activeGroup?.id, "group-1");
  assert.equal(panels.find((p) => p.id === "board:1")?.api.isActive, true);
});
