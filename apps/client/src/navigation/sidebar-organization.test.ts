import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChildSummary,
  FolderHistoryItem,
  TerminalSummary,
  Worktree,
} from "@iori/protocol";
import {
  buildWorktreeAttentionSignature,
  hasNewAttentionTransition,
  isWorktreeActive,
  mobileWorktreeRows,
  teamActivity,
  partitionWorktrees,
  pruneOrgKeysForHosts,
  pruneWorktreeOrgKeys,
  worktreeOrgKey,
} from "./sidebar-organization.ts";

const host = { publicKey: "host", hostName: "Desktop", addresses: [] };
const workspacePath = "/projects/api";
const worktree = (branch: string, primary = false): Worktree => ({
  path: primary ? workspacePath : `${workspacePath}-${branch}`,
  branch,
  primary,
  detached: false,
});
const key = (item: Worktree) =>
  worktreeOrgKey(host.publicKey, workspacePath, item.path);
const main = worktree("main", true);
const auth = worktree("auth");
const api = worktree("api");
const cleanup = worktree("cleanup");
const removed = worktree("removed");

test("worktree organization is pruned only after the Host and Git history establish absence", () => {
  const folder: FolderHistoryItem = {
    kind: "git",
    path: workspacePath,
    workspacePath,
    openedAt: 1,
    inSidebar: true,
  };
  const missingHost = worktreeOrgKey("removed-host", workspacePath, auth.path);
  const keys = [key(main), key(removed), missingHost, key(main)];
  const input = {
    hosts: [host],
    folders: [{ host, folder: { ...folder, worktrees: [main, auth] } }],
    connectedHosts: [host.publicKey],
    loadedHistoryHosts: [host.publicKey],
  };
  const unique = [key(main), key(removed), missingHost];
  assert.deepEqual(
    pruneWorktreeOrgKeys(keys, { ...input, connectedHosts: [] }),
    unique,
  );
  assert.deepEqual(
    pruneWorktreeOrgKeys(keys, { ...input, loadedHistoryHosts: [] }),
    unique,
  );
  assert.deepEqual(
    pruneWorktreeOrgKeys(keys, { ...input, folders: [{ host, folder }] }),
    unique,
  );
  assert.deepEqual(pruneWorktreeOrgKeys(keys, input), [key(main), missingHost]);
  assert.deepEqual(pruneOrgKeysForHosts(keys, [host.publicKey]), [
    key(main),
    key(removed),
  ]);
});

test("archive retains pins, cannot hide primary worktrees, and does not hide active or selected work during filtering", () => {
  const items = [main, auth, api, cleanup, removed];
  const options = {
    hostKey: host.publicKey,
    workspacePath,
    pinnedKeys: new Set([key(auth), key(api), key(removed)]),
    archivedKeys: new Set([key(main), key(api), key(cleanup)]),
    activeOnly: false,
    hasQuery: false,
    selectedWorktreePath: cleanup.path,
    isActive: (item: Worktree) => item === api,
  };
  assert.deepEqual(partitionWorktrees(items, options), {
    visible: [auth, removed, main],
    archived: [api, cleanup],
  });
  assert.deepEqual(
    partitionWorktrees(items, { ...options, activeOnly: true }),
    {
      visible: [api, cleanup],
      archived: [],
    },
  );
  assert.deepEqual(
    partitionWorktrees(items, { ...options, activeOnly: true, hasQuery: true }),
    {
      visible: [auth, api, removed, main, cleanup],
      archived: [],
    },
  );
  assert.deepEqual(
    partitionWorktrees(items, {
      ...options,
      archivedKeys: new Set([key(cleanup)]),
    }).visible,
    [auth, api, removed, main],
  );
});

const terminal = (
  id: string,
  fields: Partial<TerminalSummary> = {},
): TerminalSummary => ({
  id,
  cwd: auth.path,
  title: id,
  createdAt: 1,
  shell: "bash",
  cols: 80,
  rows: 24,
  lastDesktopSize: { cols: 80, rows: 24 },
  ...fields,
});
const child = (fields: Partial<ChildSummary> = {}): ChildSummary => ({
  id: "child",
  createdAt: 1,
  conversation: "parent-conversation",
  parentTerminalId: "parent",
  parentCwd: auth.path,
  teamId: "team",
  title: "Review authentication",
  state: "running",
  ...fields,
});

test("only new attention states can restore a manually archived worktree", () => {
  const failed = terminal("failed", { state: "error" });
  const done = terminal("parent", { cliStatus: { state: "done", since: 1 } });
  const originalChild = child({ state: "reported" });
  const prev = buildWorktreeAttentionSignature([failed, done], [originalChild]);
  assert.deepEqual(prev, { failed: "failed", parent: "done", child: "done" });
  assert.equal(
    hasNewAttentionTransition(
      prev,
      buildWorktreeAttentionSignature(
        [failed, { ...done, cliStatus: { state: "done", since: 2 } }],
        [originalChild],
      ),
    ),
    false,
  );
  assert.equal(hasNewAttentionTransition(prev, {}), false);

  for (const cliStatus of [
    { state: "waiting", since: 3, attention: { kind: "approval" } },
    { state: "waiting", since: 3, attention: { kind: "question" } },
    { state: "done", since: 3, outcome: "failure" },
  ] as const) {
    assert.equal(
      hasNewAttentionTransition(
        prev,
        buildWorktreeAttentionSignature([{ ...done, cliStatus }], []),
      ),
      true,
    );
  }
  const active = buildWorktreeAttentionSignature(
    [terminal("parent", { cliStatus: { state: "active", since: 4 } })],
    [child({ state: "reported", decision: "accept" })],
  );
  assert.deepEqual(active, {});
  assert.equal(hasNewAttentionTransition(active, prev), true);
  assert.equal(
    hasNewAttentionTransition(
      buildWorktreeAttentionSignature([], [child({ state: "question" })]),
      buildWorktreeAttentionSignature(
        [],
        [
          child({
            state: "question",
            cliStatus: {
              state: "waiting",
              since: 4,
              attention: { kind: "approval" },
            },
          }),
        ],
      ),
    ),
    true,
  );
});

test("active work includes setup, unfinished child work, and attention but not a shell at its prompt", () => {
  assert.equal(
    isWorktreeActive(
      [
        terminal("shell", { state: "running" }),
        terminal("idle", { cliStatus: { state: "idle", since: 1 } }),
      ],
      [child({ state: "finished" }), child({ state: "stopped" })],
    ),
    false,
  );
  for (const cliStatus of [
    { state: "active", since: 1 },
    { state: "waiting", since: 1 },
    { state: "done", since: 1 },
    { state: "done", since: 1, outcome: "failure" },
  ] as const)
    assert.equal(isWorktreeActive([terminal("cli", { cliStatus })], []), true);
  assert.equal(
    isWorktreeActive([terminal("shell", { state: "error" })], []),
    true,
  );
  assert.equal(
    isWorktreeActive([terminal("setup", { setup: { state: "running" } })], []),
    true,
  );
  for (const state of [
    "waiting",
    "starting",
    "running",
    "reported",
    "question",
    "failed",
  ] as const)
    assert.equal(isWorktreeActive([], [child({ state })]), true);
  assert.equal(
    isWorktreeActive([], [child({ state: "waiting", waiting: "candidates" })]),
    true,
  );
});

test("a parent waiting for candidates counts as active and signals attention", () => {
  const parent = terminal("parent", {
    teamConversation: "parent-conversation",
    cliStatus: { state: "idle", since: 1 },
  });
  const blocked = child({ state: "waiting", waiting: "candidates" });
  assert.equal(isWorktreeActive([], [blocked]), true);
  assert.deepEqual(buildWorktreeAttentionSignature([], [blocked]), {
    child: "waiting:candidates",
  });
  const rows = mobileWorktreeRows(
    [parent, terminal("idle", { cliStatus: { state: "idle", since: 1 } })],
    [blocked],
    true,
    "",
    true,
  );
  assert.deepEqual(
    rows.sessions.map((session) => session.id),
    ["parent"],
  );
  assert.equal(rows.activeCount, 1);
});

test("mobile active work keeps the relevant parent, children and commands alongside unread, stalled and failed sessions", () => {
  const command = {
    commandId: "build",
    name: "Build",
    command: "make",
    state: "running",
  } as const;
  const active = [
    terminal("parent", {
      teamConversation: "parent-conversation",
      cliStatus: { state: "idle", since: 1 },
    }),
    terminal("run", { runCommand: command }),
    terminal("setup", { setup: { state: "running" } }),
    terminal("failed", {
      runCommand: { ...command, state: "exited", exitCode: 1 },
    }),
    terminal("stalled", {
      cliStatus: { state: "active", since: 1, stalledSince: 2 },
    }),
    terminal("done", { cliStatus: { state: "done", since: 1 } }),
    terminal("question", {
      cliStatus: {
        state: "waiting",
        since: 1,
        attention: { kind: "question" },
      },
    }),
  ];
  const idle = [
    terminal("unused", { cliStatus: { state: "idle", since: 1 } }),
    terminal("stopped", { state: "exited" }),
  ];
  const worker = child({ state: "starting" });
  const children = [
    worker,
    child({ id: "old", state: "finished" }),
    child({ id: "stopped", state: "stopped" }),
  ];
  const sessions = [...active, ...idle];
  assert.deepEqual(mobileWorktreeRows(sessions, children, true, "", true), {
    sessions: active,
    children: [worker],
    active: true,
    activeCount: 7,
  });
  assert.deepEqual(
    mobileWorktreeRows(sessions, children, true, "authentication", false)
      .sessions,
    [active[0]],
  );
  assert.deepEqual(
    mobileWorktreeRows(sessions, children, false, "", true).sessions,
    sessions,
  );
  const idleRows = mobileWorktreeRows(idle, [], true, "", true);
  assert.equal(idleRows.active, false);
  assert.equal(idleRows.activeCount, 0);
  const selectedRows = mobileWorktreeRows(sessions, children, true, "", true, {
    terminalId: "unused",
  });
  assert.deepEqual(
    selectedRows.sessions.map((s) => s.id),
    [...active.map((s) => s.id), "unused"],
  );
  assert.equal(selectedRows.activeCount, 7);
  const idleBoardParent = terminal("board-parent", {
    teamConversation: "idle-board",
    cliStatus: { state: "idle", since: 1 },
  });
  const boardRows = mobileWorktreeRows(
    [idleBoardParent, ...idle],
    [],
    true,
    "",
    true,
    { boardConversation: "idle-board" },
  );
  assert.deepEqual(
    boardRows.sessions.map((s) => s.id),
    ["board-parent"],
  );
  assert.equal(boardRows.activeCount, 0);
});

test("Board counts running and failed children only and suppresses redundant parent completions", () => {
  const parent = terminal("parent", {
    teamConversation: "parent-conversation",
    cliStatus: { state: "done", since: 1 },
  });
  const failed = child({ id: "failed", state: "failed" });
  const approval = child({
    id: "approval",
    cliStatus: { state: "waiting", since: 1, attention: { kind: "approval" } },
  });
  const activity = teamActivity(parent, [
    child({ state: "starting" }),
    child({ id: "other", cwd: api.path }),
    failed,
    approval,
    child({ id: "finished", state: "finished" }),
    child({
      id: "stalled",
      cliStatus: { state: "active", since: 1, stalledSince: 2 },
    }),
  ]);
  assert.equal(activity.running, 2);
  assert.equal(activity.failed, 1);
  assert.equal(activity.waiting, 1);
  assert.equal(activity.displayParent.cliStatus?.state, "active");
  assert.equal(
    teamActivity(parent, [approval]).displayParent.cliStatus?.state,
    "idle",
  );
  assert.equal(teamActivity(parent, [failed]).displayParent, parent);
  const failure = terminal("failed", {
    cliStatus: { state: "done", since: 2, outcome: "failure" },
  });
  assert.equal(teamActivity(failure, [approval]).displayParent, failure);
});
