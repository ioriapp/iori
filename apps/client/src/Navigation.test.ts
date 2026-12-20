import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  React,
  flushSync,
  findElement,
  testRoot,
  testDocument,
} from "./navigation-test-support.ts";
const { SidebarProvider } = await import("./components/ui/sidebar.tsx");
const { Navigation, indexWorktreeSessions } = await import("./Navigation.tsx");

test("NavigationはMobileモードでも検索入力欄をTab到達可能かつ自動補完抑止にし、一覧表示時は検索欄へ自動フォーカスしない", async (t) => {
  const { root, container } = testRoot(t);
  flushSync(() => {
    root.render(
      React.createElement(
        SidebarProvider,
        null,
        React.createElement(Navigation, {
          showForgeStatus: false,
          clisRevision: 0,
          childRows: () => ({
            hostKey: "host",
            children: [],
            t: (key: string) => key,
            onOpen: () => {},
            onStop: () => {},
            onBranch: () => {},
            onDrag: () => () => {},
            dragViews: false,
            errors: {},
            branches: {},
          }),
          isChildWorktree: () => false,
          sessionsFor: () => [],
          numberedTitlesByHost: {},
          t: (key: string) => key,
          hosts: [],
          onReorderHosts: () => {},
          onCollapsedChange: () => {},
          loadedHistoryHosts: [],
          onReorderFolders: () => {},
          observedHosts: {},
          mobileListVisible: true,
          listScrollTop: { current: 0 },
          onTeams: () => {},
          connectedHosts: [],
          issueRepositories: {},
          folders: [],
          hasConfirmedFullHistory: {},
          dataNotices: [],
          removeError: "",
          dragViews: false,
          onDeleteWorktree: () => {},
          onCreate: () => {},
          onOpenIssues: () => {},
          onSelectWorktree: () => {},
          onNewTab: () => {},
          onOpenBoard: () => {},
          onOpenCi: () => {},
          onDragView: () => () => {},
          attentionCount: 0,
          onAttention: () => {},
          terminalErrors: {},
          onOpenTerminal: () => {},
          onCloseTerminal: () => {},
          onAddFolder: () => {},
          onRemoveFolder: () => {},
          onSettings: () => {},
        }),
      ),
    );
  });
  await setImmediate();

  const list = findElement(
    container,
    (el) => el.getAttribute("data-iori-view") === "mobile-list",
  );
  assert.ok(list, "the list is the first mobile screen");
  const searchInput = findElement(
    list,
    (el) =>
      el.tagName === "INPUT" && el.getAttribute("aria-label") === "Search",
  );
  assert.ok(searchInput, "search input should be rendered in the mobile list");
  assert.notEqual(searchInput.getAttribute("tabindex"), "-1");
  assert.equal(searchInput.tabIndex, 0);
  assert.equal(searchInput.getAttribute("autocomplete"), "off");
  assert.equal(searchInput.getAttribute("spellcheck"), "false");
  const activeElement = () => testDocument.activeElement;
  assert.notEqual(activeElement()?.getAttribute("aria-label"), "Search");
});

test("worktreeの索引はHostを区別し、作成時のパスで親と通常のTerminalだけを元の順に返す", () => {
  const base = {
    cwd: "C:\\Work",
    title: "Terminal",
    shell: "pwsh",
    createdAt: 1,
    rows: 20,
    cols: 80,
    lastDesktopSize: { rows: 20, cols: 80 },
  };
  const parent = {
    ...base,
    id: "parent",
    teamConversation: "team",
    worktreePath: "c:/WORK/",
    cwd: "D:\\other",
  };
  const shell = { ...base, id: "shell" };
  const other = { ...base, id: "other" };
  const lookup = indexWorktreeSessions(
    {
      host: {
        terminals: [
          parent,
          { ...base, id: "child", teamChild: "child" },
          { ...base, id: "former", teamPreviousParent: true },
          { ...base, id: "retained" },
          shell,
        ],
      },
      second: { terminals: [other] },
    },
    { host: { terminalIds: new Set(["retained"]) } },
  );
  const sessions = lookup("host", "C:/work");
  assert.deepEqual(sessions, [parent, shell]);
  assert.equal(lookup("host", "c:\\Work\\"), sessions);
  assert.deepEqual(lookup("host", "D:/other"), []);
  assert.deepEqual(lookup("second", "C:/work"), [other]);
});
