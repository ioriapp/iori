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
});
