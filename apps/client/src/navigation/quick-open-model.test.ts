import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChildSummary,
  CliStatus,
  FolderHistoryItem,
  HostInfo,
  TerminalSummary,
} from "@iori/protocol";
import {
  buildQuickOpenSnapshot,
  filterQuickOpenEntries,
  quickOpenDestinations,
  pushQuickOpenMru,
  quickOpenChildId,
  quickOpenPrId,
  quickOpenTerminalId,
  quickOpenWorktreeId,
  type QuickOpenBuildInput,
} from "./quick-open-model.ts";
import { worktreeOrgKey } from "./sidebar-organization.ts";
import {
  numberedTerminalTitles,
  type NumberedTerminal,
} from "../terminal/terminal-disambiguation.ts";

const desktop: HostInfo = {
  publicKey: "desktop",
  hostName: "Desktop",
  addresses: [],
};
const laptop: HostInfo = {
  publicKey: "laptop",
  hostName: "Laptop",
  addresses: [],
};
const workspacePath = "/hidden-parent/api";
const authPath = "/hidden-parent/api-auth";
const childPath = "/hidden-parent/api-review";
const folder: FolderHistoryItem = {
  path: workspacePath,
  workspacePath,
  kind: "git",
  openedAt: 1,
  inSidebar: true,
  worktrees: [
    { path: workspacePath, branch: "main", detached: false, primary: true },
    { path: authPath, branch: "auth", detached: false, primary: false },
    { path: childPath, branch: "review", detached: false, primary: false },
  ],
};
const terminal = (
  id: string,
  fields: Partial<TerminalSummary> = {},
): TerminalSummary => ({
  id,
  title: id,
  cwd: authPath,
  createdAt: 1,
  shell: "bash",
  cols: 80,
  rows: 24,
  lastDesktopSize: { cols: 80, rows: 24 },
  cli: { id: "codex", name: "Codex" },
  ...fields,
});
const child = (fields: Partial<ChildSummary> = {}): ChildSummary => ({
  id: "child",
  createdAt: 1,
  conversation: "conversation",
  parentTerminalId: "approval",
  parentCwd: authPath,
  cwd: childPath,
  branch: "review",
  teamId: "team",
  role: "Reviewer",
  title: "Review auth",
  terminalId: "child-terminal",
  state: "question",
  ...fields,
});
const sessions = [
  terminal("done", { cliStatus: { state: "done", since: 20 } }),
  terminal("failed", {
    cliStatus: { state: "done", outcome: "failure", since: 30 },
  }),
  terminal("approval", {
    cliStatus: { state: "waiting", since: 10, attention: { kind: "approval" } },
    teamConversation: "conversation",
    teamName: "Backend team",
  }),
  terminal("shell", { cli: undefined, state: "running", title: "API Auth" }),
  terminal("child-terminal", { teamChild: "child" }),
  ...Array.from({ length: 12 }, (_, i) =>
    terminal(`idle-${i}`, { cliStatus: { state: "idle", since: 1 } }),
  ),
];
const orgKey = worktreeOrgKey(desktop.publicKey, workspacePath, authPath);
const input: QuickOpenBuildInput = {
  hosts: [desktop, laptop],
  connectedHosts: [desktop.publicKey],
  folders: [
    { host: desktop, folder },
    { host: laptop, folder },
  ],
  isChildWorktree: (_host, path) => path === childPath,
  sessionsFor: (_host, path) => (path === authPath ? sessions : []),
  numberedTitlesByHost: {},
  childRowsFor: (_host, path) =>
    path === authPath
      ? [
          child(),
          child({ id: "ended", terminalId: "ended", state: "finished" }),
          child({ id: "stopped", terminalId: "stopped", state: "stopped" }),
        ]
      : [],
  forgeStatuses: {
    [JSON.stringify([desktop.publicKey, authPath])]: {
      pullRequest: {
        number: 412,
        state: "open",
        url: "https://example.com/pull/412",
      },
    },
  },
  pinnedKeys: new Set([orgKey]),
  archivedKeys: new Set([orgKey]),
  mru: [],
};
const termId = (id: string) =>
  quickOpenTerminalId(desktop.publicKey, workspacePath, authPath, id);
const wtId = quickOpenWorktreeId(desktop.publicKey, workspacePath, authPath);
const prId = quickOpenPrId(desktop.publicKey, workspacePath, authPath);

test("Quick Open searches a duplicate title by its fixed number on the matching Host only", () => {
  const first: NumberedTerminal = {
    ...terminal("first", { title: "Build #2" }),
    displayNumber: 2,
  };
  const second: NumberedTerminal = {
    ...terminal("second", {
      title: "Codex",
      teamConversation: "goal",
      teamGoal: "Build #2",
    }),
    displayNumber: 7,
  };
  const list = (key: string) => ({
    terminals: key === desktop.publicKey ? [first, second] : [first],
    shells: [],
    defaultShell: "bash",
    homeDirectory: "/home",
  });
  const { all } = buildQuickOpenSnapshot({
    ...input,
    sessionsFor: (key, path) => (path === authPath ? list(key).terminals : []),
    numberedTitlesByHost: Object.fromEntries(
      input.hosts.map(({ publicKey }) => [
        publicKey,
        numberedTerminalTitles(list(publicKey)),
      ]),
    ),
  });
  assert.deepEqual(
    all
      .filter((entry) => entry.target.kind === "terminal")
      .map((entry) => entry.title),
    ["Build #2 #2", "Build #2 #7", "Build #2"],
  );
  assert.deepEqual(
    filterQuickOpenEntries(all, "Build #7", []).map((entry) => entry.id),
    [termId("second")],
  );
});

test("Quick Open finds a parent by its goal, team, CLI, Host, repository, branch and worktree", () => {
  const parent = terminal("parent", {
    title: "Update API",
    teamGoal: "  Recover lost sessions  ",
    teamConversation: "conversation",
    teamName: "Backend team",
    cli: { id: "claude", name: "Claude Code" },
  });
  const { all } = buildQuickOpenSnapshot({
    ...input,
    folders: [
      {
        host: desktop,
        folder: {
          ...folder,
          worktrees: [
            {
              path: authPath,
              branch: "fix/recovery",
              detached: false,
              primary: false,
            },
          ],
        },
      },
    ],
    sessionsFor: (_host, path) =>
      path === authPath
        ? [
            parent,
            terminal("other", {
              teamConversation: "other",
              teamGoal: "   ",
              teamName: "Frontend team",
              title: "Codex",
            }),
          ]
        : [],
  });
  assert.equal(
    all.find((entry) => entry.id === termId("parent"))?.title,
    "Recover lost sessions",
  );
  assert.equal(
    all.find((entry) => entry.id === termId("other"))?.title,
    "Frontend team",
  );
  assert.deepEqual(
    filterQuickOpenEntries(all, "LOST sessions", []).map((entry) => entry.id),
    [termId("parent")],
  );
  assert.deepEqual(
    filterQuickOpenEntries(
      all,
      "recover Backend Code Desktop api fix/recovery api-auth",
      [],
    ).map((entry) => entry.id),
    [termId("parent")],
  );
});

test("Quick Open collects openable targets across Hosts while suppressing stale offline state", () => {
  const snapshot = buildQuickOpenSnapshot(input);
  assert.equal(
    new Set(snapshot.all.map((entry) => entry.id)).size,
    snapshot.all.length,
  );
  assert.deepEqual(
    snapshot.toCheck.map((entry) => entry.title),
    ["approval", "Reviewer · Review auth", "failed", "done"],
  );
  assert.deepEqual(
    snapshot.toCheck.map((entry) => entry.attentionLevel),
    ["approval", "question", "failed", "done"],
  );
  assert.equal(snapshot.toCheck[0].elapsedSinceMs, 10);
  assert.ok(snapshot.toCheck.every((entry) => entry.hostConnected));
  const offline = snapshot.all.filter(
    (entry) => entry.hostKey === laptop.publicKey,
  );
  assert.ok(offline.some((entry) => entry.title === "approval"));
  assert.ok(
    offline.every(
      (entry) =>
        entry.status === undefined &&
        entry.attentionLevel === undefined &&
        entry.elapsedSinceMs === undefined,
    ),
  );
  const children = snapshot.all.filter(
    (entry) => entry.hostKey === desktop.publicKey && entry.kind === "child",
  );
  assert.equal(children.length, 1);
  assert.equal(
    children[0].id,
    quickOpenChildId(desktop.publicKey, workspacePath, authPath, "child"),
  );
  assert.deepEqual(children[0].target, {
    kind: "child",
    hostKey: desktop.publicKey,
    workspacePath,
    worktreePath: authPath,
    childTerminalId: "child-terminal",
  });
  assert.equal(
    snapshot.all.some(
      (entry) => entry.kind === "worktree" && entry.worktreePath === childPath,
    ),
    false,
  );
  assert.equal(
    snapshot.all.some((entry) => entry.id === termId("child-terminal")),
    false,
  );
  assert.equal(snapshot.all.find((entry) => entry.id === wtId)?.pinned, true);
  assert.equal(snapshot.all.find((entry) => entry.id === wtId)?.archived, true);
  assert.equal(
    snapshot.all.find((entry) => entry.id === prId)?.title,
    "PR #412",
  );
});

function teamSnapshot(cliStatus: CliStatus, children: readonly ChildSummary[]) {
  const parent = terminal("parent", {
    teamConversation: "conversation",
    cliStatus,
  });
  const done = { state: "done", since: 1 } as const;
  const other = terminal("other", {
    teamConversation: "other",
    cliStatus: done,
  });
  const solo = terminal("solo", { cliStatus: done });
  return buildQuickOpenSnapshot({
    ...input,
    hosts: [desktop],
    sessionsFor: (_host, path) =>
      path === authPath ? [parent, other, solo] : [],
    childRowsFor: (_host, path) =>
      path === authPath
        ? children.map((item) => ({ ...item, parentTerminalId: parent.id }))
        : [],
  });
}

test("Quick Open defers only the completion of the parent whose children still need work", () => {
  const starting = child({ state: "starting", terminalId: undefined });
  const running = child({ state: "running" });
  const approval = child({
    id: "review",
    terminalId: "review-terminal",
    state: "running",
    cliStatus: { state: "waiting", since: 5, attention: { kind: "approval" } },
  });
  for (const [children, status] of [
    [[starting], "running"],
    [[running], "running"],
    [[approval], "idle"],
    [[running, approval], "running"],
  ] as const) {
    const { all, toCheck } = teamSnapshot(
      { state: "done", since: 10 },
      children,
    );
    const parent = all.find((entry) => entry.id === termId("parent"));
    assert.ok(parent);
    assert.equal(parent.status, status);
    assert.equal(parent.attentionLevel, undefined);
    assert.deepEqual(
      toCheck
        .filter((entry) => entry.kind === "agent")
        .map((entry) => entry.id),
      [termId("other"), termId("solo")],
    );
  }
});

test("Quick Open keeps completed parents after all children finish or report, and keeps the parent's own alerts during work", () => {
  const finished = child({ state: "finished" });
  const reported = child({
    state: "reported",
    id: "review",
    terminalId: "review-terminal",
  });
  const running = child({ state: "running" });
  for (const [status, children, expected] of [
    [{ state: "done" }, [finished, reported], "done"],
    [{ state: "done", outcome: "failure" }, [running], "failed"],
    [
      { state: "waiting", attention: { kind: "question" } },
      [running],
      "question",
    ],
    [
      { state: "waiting", attention: { kind: "approval" } },
      [running],
      "approval",
    ],
    [{ state: "active", stalledSince: 10 }, [running], "stalled"],
  ] as const) {
    const { toCheck } = teamSnapshot({ ...status, since: 5 }, children);
    assert.equal(
      toCheck.find((entry) => entry.id === termId("parent"))?.attentionLevel,
      expected,
    );
  }
});

test("Quick Open shows stalled parents and children as not responding from the time they stalled", () => {
  const snapshot = buildQuickOpenSnapshot({
    ...input,
    sessionsFor: (_host, path) =>
      path === authPath
        ? [
            terminal("parent", {
              teamConversation: "conversation",
              cliStatus: { state: "active", since: 1, stalledSince: 4 },
            }),
          ]
        : [],
    childRowsFor: (_host, path) =>
      path === authPath
        ? [
            child({
              state: "running",
              cliStatus: { state: "active", since: 2, stalledSince: 6 },
            }),
          ]
        : [],
  });
  assert.deepEqual(
    snapshot.toCheck.map(({ kind, status, elapsedSinceMs }) => [
      kind,
      status,
      elapsedSinceMs,
    ]),
    [
      ["child", "stalled", 6],
      ["agent", "stalled", 4],
    ],
  );
});

test("recent skips attention and active targets, follows MRU, and falls back to at most ten", () => {
  const activeEntryIds = new Set([wtId]);
  const mru = [
    { id: termId("approval"), at: 6 },
    { id: wtId, at: 5 },
    { id: prId, at: 4 },
    { id: "no-longer-exists", at: 3 },
    { id: termId("shell"), at: 2 },
  ];
  const snapshot = buildQuickOpenSnapshot({ ...input, mru, activeEntryIds });
  assert.deepEqual(
    snapshot.recent.map((entry) => entry.id),
    [prId, termId("shell")],
  );
  const fallback = buildQuickOpenSnapshot({ ...input, activeEntryIds });
  assert.equal(fallback.recent.length, 10);
  assert.deepEqual(
    fallback.recent.map((entry) => entry.id),
    fallback.all
      .filter((entry) => !entry.attentionLevel && !activeEntryIds.has(entry.id))
      .slice(0, 10)
      .map((entry) => entry.id),
  );
  const mruExhausted = buildQuickOpenSnapshot({
    ...input,
    mru: [
      { id: termId("approval"), at: 6 },
      { id: wtId, at: 5 },
      { id: "no-longer-exists", at: 3 },
    ],
    activeEntryIds,
  });
  assert.deepEqual(
    mruExhausted.recent.map((entry) => entry.id),
    fallback.recent.map((entry) => entry.id),
  );
  assert.deepEqual(pushQuickOpenMru(mru, termId("shell"), 7, 3), [
    { id: termId("shell"), at: 7 },
    mru[0],
    mru[1],
  ]);
  const many = Array.from({ length: 35 }, (_, i) => ({
    id: String(i),
    at: 35 - i,
  }));
  assert.deepEqual(pushQuickOpenMru(many, "34", 36), [
    { id: "34", at: 36 },
    ...many.slice(0, 29),
  ]);
});

test("search combines visible words, includes archived results, and prefers title matches over affiliation", () => {
  const { all } = buildQuickOpenSnapshot(input);
  const results = filterQuickOpenEntries(all, "  API auth ", [
    { id: wtId, at: 10 },
  ]);
  assert.equal(results[0].title, "API Auth");
  assert.ok(results.some((entry) => entry.id === wtId && entry.archived));
  assert.ok(
    results.every(
      (entry) =>
        entry.searchText.includes("api") && entry.searchText.includes("auth"),
    ),
  );
  assert.deepEqual(
    filterQuickOpenEntries(all, "#412", []).map((entry) => entry.id),
    [prId],
  );
  assert.deepEqual(filterQuickOpenEntries(all, "hidden-parent", []), []);
  assert.deepEqual(filterQuickOpenEntries(all, "api absent", []), []);
  assert.equal(
    filterQuickOpenEntries(all, "backend team", [])[0].title,
    "approval",
  );
  const shellResults = filterQuickOpenEntries(all, "API Auth", []);
  assert.equal(shellResults[0].hostKey, laptop.publicKey);
  assert.equal(
    filterQuickOpenEntries(all, "API Auth", [
      { id: termId("shell"), at: 11 },
    ])[0].id,
    termId("shell"),
  );
});

test("navigation search scopes Issues to the right repository and keeps empty queries unchanged", () => {
  const search = (query: string) =>
    quickOpenDestinations(
      query,
      input.hosts,
      input.connectedHosts,
      input.folders,
      (key) => key === "desktop",
      (name) => (name === "Settings" ? "設定" : name),
    );
  assert.deepEqual(search("  "), []);
  assert.deepEqual(
    search("desktop").map((item) => item.title),
    ["Records", "Automations", "Teams", "AI Agents", "Issues", "設定"],
  );
  assert.deepEqual(
    search("api issues").map((item) => [item.hostKey, item.workspacePath]),
    [["desktop", workspacePath]],
  );
  assert.equal(search("設定 laptop")[0].hostKey, "laptop");
  assert.equal(search("settings desktop")[0].title, "設定");
});
test("Quick Open shows command failures and stops without changing the attention list", () => {
  const runCommand = {
    commandId: "build",
    name: "Build",
    command: "make",
    state: "exited",
  } as const;
  const snapshot = buildQuickOpenSnapshot({
    ...input,
    hosts: [desktop],
    childRowsFor: () => [],
    sessionsFor: (_, path) =>
      path === workspacePath
        ? [
            terminal("failed", {
              runCommand: { ...runCommand, exitCode: 129 },
            }),
            terminal("stopped", { runCommand }),
            terminal("running", {
              runCommand: { ...runCommand, state: "running" },
            }),
          ]
        : [],
  });
  assert.deepEqual(
    snapshot.all
      .filter((item) => item.target.kind === "terminal")
      .map((item) => item.status),
    ["failed", "stopped", "running"],
  );
  assert.deepEqual(snapshot.toCheck, []);
});
