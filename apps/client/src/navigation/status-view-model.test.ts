import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChildSummary,
  FolderHistoryItem,
  HostInfo,
  TerminalSummary,
} from "@iori/protocol";
import {
  buildRecentConversations,
  conversationActivitySummary,
  readSidebarGroupMode,
  statusBucketForConversation,
  statusConversationDetail,
} from "./status-view-model.ts";

const hostA: HostInfo = {
  publicKey: "host-a",
  hostName: "Desktop",
  addresses: [],
};
const hostB: HostInfo = {
  publicKey: "host-b",
  hostName: "Laptop",
  addresses: [],
};
const repoA = "/projects/alpha";
const repoB = "/projects/beta";
const folderA: FolderHistoryItem = {
  kind: "git",
  path: repoA,
  workspacePath: repoA,
  openedAt: 1,
  inSidebar: true,
  worktrees: [{ path: repoA, branch: "main", primary: true, detached: false }],
};
const folderB: FolderHistoryItem = {
  kind: "git",
  path: repoB,
  workspacePath: repoB,
  openedAt: 2,
  inSidebar: true,
  worktrees: [
    { path: repoB, branch: "feature/ui", primary: true, detached: false },
  ],
};

function makeTerminal(
  id: string,
  fields: Partial<TerminalSummary> = {},
): TerminalSummary {
  return {
    id,
    cwd: repoA,
    shell: "bash",
    title: id,
    createdAt: 1,
    state: "running",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    ...fields,
  };
}

function makeChild(
  id: string,
  parentTerminalId: string,
  fields: Partial<ChildSummary> = {},
): ChildSummary {
  return {
    id,
    conversation: "conv-" + parentTerminalId,
    parentTerminalId,
    parentCwd: repoA,
    teamId: "team",
    title: id,
    createdAt: 1,
    state: "running",
    ...fields,
  };
}

test("conversationActivitySummary prioritizes activeTask for team parents and tool/attention/failure/response for standalone CLIs", () => {
  const team = makeTerminal("parent", {
    teamConversation: "conv-parent",
    teamPlan: { completed: 2, total: 5, activeTask: "  Write tests\nmore" },
    cliStatus: {
      state: "active",
      since: 1,
      activity: { kind: "tool", tool: "Bash", summary: "ls" },
    },
  });
  assert.equal(conversationActivitySummary(team), "Write tests");

  assert.equal(
    conversationActivitySummary(
      makeTerminal("tool", {
        cli: { id: "claude", name: "Claude" },
        cliStatus: {
          state: "active",
          since: 1,
          activity: { kind: "tool", tool: "Edit", summary: "src/app.ts" },
        },
      }),
    ),
    "Edit src/app.ts",
  );
  assert.equal(
    conversationActivitySummary(
      makeTerminal("approval", {
        cli: { id: "claude", name: "Claude" },
        cliStatus: {
          state: "waiting",
          since: 1,
          attention: { kind: "approval", tool: "Bash", summary: "rm -rf tmp" },
        },
      }),
    ),
    "Bash rm -rf tmp",
  );
  assert.equal(
    conversationActivitySummary(
      makeTerminal("failure", {
        cli: { id: "claude", name: "Claude" },
        cliStatus: {
          state: "done",
          since: 1,
          outcome: "failure",
          failure: "Quota exceeded\ndetails",
        },
      }),
    ),
    "Quota exceeded",
  );
  assert.equal(
    conversationActivitySummary(
      makeTerminal("response", {
        cli: { id: "claude", name: "Claude" },
        cliStatus: {
          state: "done",
          since: 1,
          response: "\n  Finished refactoring the module.  \nsecond line",
        },
      }),
    ),
    "Finished refactoring the module.",
  );
});

test("readSidebarGroupMode maps legacy status value to recent and defaults to workspace", () => {
  const prevStorage = globalThis.localStorage;
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
    },
  });
  try {
    assert.equal(readSidebarGroupMode(), "workspace");
    store.set("iori.sidebarGroupMode", "status");
    assert.equal(readSidebarGroupMode(), "recent");
    store.set("iori.sidebarGroupMode", "recent");
    assert.equal(readSidebarGroupMode(), "recent");
    store.set("iori.sidebarGroupMode", "workspace");
    assert.equal(readSidebarGroupMode(), "workspace");
  } finally {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: prevStorage,
    });
  }
});

test("buildRecentConversations returns a flat list sorted by lastUserInputAt descending, excludes non-conversations, and respects Active only", () => {
  const needsInputParent = makeTerminal("parent-input", {
    teamConversation: "conv-parent-input",
    teamName: "Input team",
    teamGoal: "Wait for approval",
    createdAt: 10,
    lastUserInputAt: 100,
    cliStatus: { state: "idle", since: 10 },
  });
  const failedStandalone = makeTerminal("cli-failed", {
    cli: { id: "codex", name: "Codex" },
    createdAt: 20,
    lastUserInputAt: 400,
    cliStatus: { state: "done", since: 20, outcome: "failure", seen: false },
  });
  const doneStandalone = makeTerminal("cli-done", {
    cli: { id: "claude", name: "Claude" },
    createdAt: 30,
    lastUserInputAt: 300,
    cliStatus: { state: "done", since: 30 },
  });
  const runningParent = makeTerminal("parent-running", {
    teamConversation: "conv-parent-running",
    teamName: "Build team",
    createdAt: 40,
    teamConversationStartedAt: 250,
    cliStatus: { state: "done", since: 40 },
  });
  const idleSelected = makeTerminal("cli-idle-selected", {
    cli: { id: "claude", name: "Claude" },
    createdAt: 50,
    cliStatus: { state: "idle", since: 50 },
  });
  const idleOther = makeTerminal("cli-idle-other", {
    cwd: repoB,
    cli: { id: "claude", name: "Claude" },
    createdAt: 200,
    cliStatus: { state: "idle", since: 200 },
  });
  const tieA = makeTerminal("tie-a", {
    cli: { id: "claude", name: "Claude" },
    createdAt: 200,
    cliStatus: { state: "idle", since: 200 },
  });
  const plainShell = makeTerminal("shell", { createdAt: 999 });
  const command = makeTerminal("cmd", {
    cli: { id: "claude", name: "Claude" },
    runCommand: {
      commandId: "dev",
      name: "Dev",
      command: "pnpm dev",
      state: "running",
    },
  });
  const childTerminal = makeTerminal("child", {
    teamChild: "c1",
    cli: { id: "claude", name: "Claude" },
  });

  const childrenByWt: Record<string, ChildSummary[]> = {
    [repoA]: [
      makeChild("c-wait", "parent-input", {
        state: "waiting",
        waiting: "candidates",
      }),
      makeChild("c-run", "parent-running", { state: "running" }),
    ],
  };

  assert.equal(
    statusBucketForConversation(
      needsInputParent,
      childrenByWt[repoA].slice(0, 1),
    ),
    "needs_input",
  );
  assert.equal(
    statusBucketForConversation(runningParent, childrenByWt[repoA].slice(1)),
    "running",
  );

  const full = buildRecentConversations({
    hosts: [hostA, hostB],
    connectedHosts: [hostA.publicKey],
    folders: [
      { host: hostA, folder: folderA },
      { host: hostB, folder: folderB },
    ],
    worktreesOf: (f) => f.worktrees ?? [],
    sessionsFor: (hostKey, path) =>
      hostKey === hostA.publicKey && path === repoA
        ? [
            idleSelected,
            needsInputParent,
            plainShell,
            command,
            childTerminal,
            runningParent,
            doneStandalone,
            failedStandalone,
            tieA,
          ]
        : hostKey === hostB.publicKey && path === repoB
          ? [idleOther]
          : [],
    childrenFor: (hostKey, path) =>
      hostKey === hostA.publicKey ? (childrenByWt[path] ?? []) : [],
    numberedTitlesByHost: {},
    forgeStatuses: {},
    showForgeStatus: false,
    needle: "",
    activeOnly: false,
    activeTerminalId: "cli-idle-selected",
  });

  assert.deepEqual(
    full.items.map((i) => i.terminal.id),
    [
      "cli-failed", // lastUserInputAt 400
      "cli-done", // lastUserInputAt 300
      "parent-running", // teamConversationStartedAt 250
      "tie-a", // createdAt 200, host-a
      "cli-idle-other", // createdAt 200, host-b
      "parent-input", // lastUserInputAt 100
      "cli-idle-selected", // createdAt 50
    ],
  );
  assert.equal(
    full.items.find((i) => i.terminal.id === "cli-done")?.dotStatus,
    "unread",
  );
  assert.equal(
    full.items.find((i) => i.terminal.id === "parent-running")?.dotStatus,
    "running",
  );
  assert.equal(full.activeCount, 4);
  const otherItem = full.items.find((i) => i.terminal.id === "cli-idle-other")!;
  assert.equal(otherItem.locationLabel, "beta · feature/ui · Laptop");
  assert.equal(otherItem.connected, false);

  const filtered = buildRecentConversations({
    hosts: [hostA, hostB],
    connectedHosts: [hostA.publicKey],
    folders: [
      { host: hostA, folder: folderA },
      { host: hostB, folder: folderB },
    ],
    worktreesOf: (f) => f.worktrees ?? [],
    sessionsFor: (hostKey, path) =>
      hostKey === hostA.publicKey && path === repoA
        ? [needsInputParent, doneStandalone, idleSelected]
        : hostKey === hostB.publicKey && path === repoB
          ? [idleOther]
          : [],
    childrenFor: (hostKey, path) =>
      hostKey === hostA.publicKey ? (childrenByWt[path] ?? []) : [],
    numberedTitlesByHost: {},
    forgeStatuses: {},
    showForgeStatus: false,
    needle: "",
    activeOnly: true,
    activeTerminalId: "cli-idle-selected",
  });
  assert.deepEqual(
    filtered.items.map((i) => i.terminal.id),
    ["cli-done", "parent-input", "cli-idle-selected"],
  );
});

test("buildRecentConversations keeps standalone CLI conversations in child worktrees and excludes team child terminals", () => {
  const childWorktreePath = `${repoA}-child`;
  const childFolder: FolderHistoryItem = {
    ...folderA,
    worktrees: [
      ...(folderA.worktrees ?? []),
      {
        path: childWorktreePath,
        branch: "iori/child",
        primary: false,
        detached: false,
      },
    ],
  };
  const standalone = makeTerminal("child-standalone", {
    cwd: childWorktreePath,
    cli: { id: "claude", name: "Claude" },
    cliStatus: { state: "active", since: 5 },
  });
  const teamChild = makeTerminal("team-child", {
    cwd: childWorktreePath,
    teamChild: "c1",
    cli: { id: "claude", name: "Claude" },
  });
  const result = buildRecentConversations({
    hosts: [hostA],
    connectedHosts: [hostA.publicKey],
    folders: [{ host: hostA, folder: childFolder }],
    worktreesOf: (folder) => folder.worktrees ?? [],
    sessionsFor: (_hostKey, path) =>
      path === childWorktreePath ? [standalone, teamChild] : [],
    childrenFor: () => [],
    numberedTitlesByHost: {},
    forgeStatuses: {},
    showForgeStatus: false,
    needle: "",
    activeOnly: false,
    isChildWorktree: (_hostKey, path) => path === childWorktreePath,
  });
  assert.deepEqual(
    result.items.map((item) => item.terminal.id),
    ["child-standalone"],
  );
});

test("statusConversationDetail avoids contradictory Idle labels on team parents", () => {
  const t = (key: string) => key;
  const idleWithTask = makeTerminal("parent-task", {
    teamConversation: "conv-task",
    teamName: "Release",
    teamPlan: { completed: 1, total: 4, activeTask: "Check packages" },
    cliStatus: { state: "idle", since: 1 },
  });
  assert.deepEqual(
    statusConversationDetail({
      terminal: idleWithTask,
      displayTerminal: idleWithTask,
      isTeamParent: true,
      bucket: "needs_input",
      title: "Release Android",
      stateLabel: "Idle",
      t,
    }),
    {
      activityText: "Check packages",
      detailText: "Check packages",
      secondaryState: undefined,
    },
  );
  assert.deepEqual(
    statusConversationDetail({
      terminal: { ...idleWithTask, cliStatus: undefined },
      displayTerminal: { ...idleWithTask, cliStatus: undefined },
      isTeamParent: true,
      bucket: "running",
      title: "Release Android",
      stateLabel: undefined,
      t,
    }),
    {
      activityText: "Check packages",
      detailText: "Check packages",
      secondaryState: undefined,
    },
  );

  const waitingParent = makeTerminal("parent-wait", {
    teamConversation: "conv-wait",
    teamName: "Release",
    teamPlan: { completed: 1, total: 4, activeTask: "Check packages" },
    cliStatus: { state: "waiting", since: 1, attention: { kind: "approval" } },
  });
  assert.deepEqual(
    statusConversationDetail({
      terminal: waitingParent,
      displayTerminal: waitingParent,
      isTeamParent: true,
      bucket: "needs_input",
      title: "Release Android",
      stateLabel: "Approval",
      t,
    }),
    {
      activityText: "Check packages",
      detailText: "Check packages",
      secondaryState: "Approval",
    },
  );

  const noTaskWithTeam = makeTerminal("parent-team", {
    teamConversation: "conv-team",
    teamName: "Release",
    cliStatus: { state: "idle", since: 1 },
  });
  assert.deepEqual(
    statusConversationDetail({
      terminal: noTaskWithTeam,
      displayTerminal: noTaskWithTeam,
      isTeamParent: true,
      bucket: "running",
      title: "Ship 1.0",
      stateLabel: "Idle",
      t,
    }),
    {
      activityText: undefined,
      detailText: "Release",
      secondaryState: "Running",
    },
  );
  assert.deepEqual(
    statusConversationDetail({
      terminal: noTaskWithTeam,
      displayTerminal: noTaskWithTeam,
      isTeamParent: true,
      bucket: "needs_input",
      title: "Release",
      stateLabel: "Idle",
      t,
    }),
    {
      activityText: undefined,
      detailText: "Needs input",
      secondaryState: undefined,
    },
  );
  assert.deepEqual(
    statusConversationDetail({
      terminal: noTaskWithTeam,
      displayTerminal: noTaskWithTeam,
      isTeamParent: true,
      bucket: "idle",
      title: "Ship 1.0",
      stateLabel: "Idle",
      t,
    }),
    {
      activityText: undefined,
      detailText: "Release",
      secondaryState: undefined,
    },
  );

  const standalone = makeTerminal("standalone", {
    cli: { id: "claude", name: "Claude" },
    cliStatus: {
      state: "active",
      since: 1,
      activity: { kind: "tool", tool: "Read", summary: "README.md" },
    },
  });
  assert.deepEqual(
    statusConversationDetail({
      terminal: standalone,
      displayTerminal: standalone,
      isTeamParent: false,
      bucket: "running",
      title: "README task",
      stateLabel: "Running",
      t,
    }),
    {
      activityText: "Read README.md",
      detailText: "Read README.md",
      secondaryState: "Running",
    },
  );
});
