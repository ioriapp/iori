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
  assert.ok(
    findElement(
      list,
      (el) => el.getAttribute("data-iori-action") === "sidebar-group-workspace",
    ),
    "Workspace group toggle should be rendered",
  );
  assert.ok(
    findElement(
      list,
      (el) => el.getAttribute("data-iori-action") === "sidebar-group-recent",
    ),
    "Recent group toggle should be rendered",
  );
  assert.ok(
    findElement(
      list,
      (el) => el.getAttribute("data-iori-action") === "sidebar-active-filter",
    ),
    "Active only toggle should be rendered independently",
  );
});

test("Board行はteamPlan進捗と開閉ボタンを表示し、既定折りたたみでも問題のある子・表示中の子を見せる", async (t) => {
  const { root, container } = testRoot(t);
  const prevFonts = (testDocument as { fonts?: unknown }).fonts;
  const prevCreate = testDocument.createElement.bind(testDocument);
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  (testDocument as { fonts?: unknown }).fonts = {
    addEventListener() {},
    removeEventListener() {},
  };
  testDocument.createElement = (tag: string) => {
    const el = prevCreate(tag);
    if (tag === "canvas") {
      Object.assign(el, { getContext: () => null });
    }
    return el;
  };
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  t.after(() => {
    (testDocument as { fonts?: unknown }).fonts = prevFonts;
    testDocument.createElement = prevCreate;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  });
  const host = { publicKey: "host", hostName: "Desktop", addresses: [] };
  const repo = "/projects/app";
  const wt = { path: repo, branch: "main", primary: true, detached: false };
  const folder = {
    kind: "git" as const,
    path: repo,
    workspacePath: repo,
    openedAt: 1,
    inSidebar: true,
    worktrees: [wt],
  };
  const parent = {
    id: "parent",
    cwd: repo,
    title: "Goal",
    shell: "bash",
    createdAt: 1,
    rows: 24,
    cols: 80,
    lastDesktopSize: { rows: 24, cols: 80 },
    teamConversation: "conv-1",
    teamName: "Core team",
    teamGoal: "Ship overview",
    teamPlan: { completed: 2, total: 5, activeTask: "Wire status view" },
    cli: { id: "claude", name: "Claude" },
    cliStatus: { state: "active" as const, since: 1 },
  };
  const runningChild = {
    id: "c-run",
    conversation: "conv-1",
    parentTerminalId: "parent",
    parentCwd: repo,
    teamId: "team",
    title: "Normal running child",
    role: "Worker",
    createdAt: 1,
    state: "running" as const,
    terminalId: "t-run",
  };
  const failedChild = {
    id: "c-fail",
    conversation: "conv-1",
    parentTerminalId: "parent",
    parentCwd: repo,
    teamId: "team",
    title: "Broken child",
    role: "Reviewer",
    createdAt: 2,
    state: "failed" as const,
    terminalId: "t-fail",
  };
  const activeFinishedChild = {
    id: "c-done",
    conversation: "conv-1",
    parentTerminalId: "parent",
    parentCwd: repo,
    teamId: "team",
    title: "Viewed finished child",
    role: "QA",
    createdAt: 3,
    state: "finished" as const,
    terminalId: "t-done",
  };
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
            children: [runningChild, failedChild, activeFinishedChild],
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
          sessionsFor: () => [parent],
          numberedTitlesByHost: {},
          t: (key: string) => key,
          hosts: [host],
          onReorderHosts: () => {},
          onCollapsedChange: () => {},
          loadedHistoryHosts: ["host"],
          onReorderFolders: () => {},
          observedHosts: { host },
          mobileListVisible: true,
          listScrollTop: { current: 0 },
          onTeams: () => {},
          connectedHosts: ["host"],
          issueRepositories: {},
          folders: [{ host, folder }],
          hasConfirmedFullHistory: { host: true },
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
          selected: {
            hostKey: "host",
            workspacePath: repo,
            worktreePath: repo,
          },
          activeTerminalId: "t-done",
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

  const toggle = findElement(
    container,
    (el) => el.getAttribute("data-iori-action") === "board-children-toggle",
  );
  assert.ok(toggle, "Board row should have a collapse toggle button");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  const fullText = (function textOf(node: {
    nodeType: number;
    nodeValue?: string;
    childNodes?: unknown[];
  }): string {
    if (node.nodeType === 3) return node.nodeValue ?? "";
    return ((node.childNodes ?? []) as (typeof node)[]).map(textOf).join("");
  })(container);
  assert.ok(
    fullText.includes("2/5"),
    "Board row should show teamPlan progress",
  );
  assert.ok(
    fullText.includes("Wire status view"),
    "Parent row 2nd line should show activeTask",
  );
  assert.equal(
    findElement(
      container,
      (el) => el.getAttribute("data-iori-child-id") === "c-run",
    ),
    undefined,
    "Normal running child should stay hidden while collapsed",
  );
  assert.ok(
    findElement(
      container,
      (el) => el.getAttribute("data-iori-child-id") === "c-fail",
    ),
    "Problem child should remain visible while collapsed",
  );
  assert.ok(
    findElement(
      container,
      (el) => el.getAttribute("data-iori-child-id") === "c-done",
    ),
    "Currently viewed child should remain visible while collapsed",
  );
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
