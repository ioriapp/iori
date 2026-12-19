import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChildSummary,
  HostInfo,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import type { OpenWorktree } from "./MobileHome.tsx";
import {
  buildMobileHomeModel,
  type MobileHomeModelInput,
} from "./mobile-home-model.ts";
import { worktreeOrgKey } from "./navigation/sidebar-organization.ts";

const host: HostInfo = {
  publicKey: "desktop",
  hostName: "Desktop",
  addresses: [],
};
const laptop: HostInfo = {
  publicKey: "laptop",
  hostName: "Laptop",
  addresses: [],
};
const repo = "/src/app";
const main: OpenWorktree = {
  host,
  folder: {
    kind: "git",
    path: repo,
    workspacePath: repo,
    openedAt: 1,
    inSidebar: true,
  },
  worktree: { path: repo, branch: "main", primary: true, detached: false },
};
const feature: OpenWorktree = {
  ...main,
  worktree: { path: "/src/app-feature", primary: false, detached: true },
};
const input: MobileHomeModelInput = {
  hosts: [host],
  connectedHosts: [host.publicKey],
  worktrees: [main],
  terminalLists: {},
  childrenByHost: {},
  attention: [],
};

function list(...terminals: TerminalSummary[]): TerminalListResult {
  return {
    terminals,
    shells: [],
    defaultShell: "bash",
    homeDirectory: "/home",
  };
}

function session(
  id: string,
  fields: Partial<TerminalSummary> = {},
): TerminalSummary {
  return {
    id,
    cwd: repo,
    shell: "bash",
    title: "Codex",
    cli: { id: "codex", name: "Codex" },
    createdAt: 1,
    state: "running",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    ...fields,
  };
}

const parent = session("parent", {
  teamConversation: "first",
  teamName: "API team",
  teamGoal: "  Restore drafts  ",
  cliStatus: { state: "idle", since: 2 },
});
function child(id: string, fields: Partial<ChildSummary> = {}): ChildSummary {
  return {
    id,
    conversation: "first",
    teamId: "team",
    parentTerminalId: parent.id,
    parentCwd: repo,
    createdAt: 3,
    role: "Reviewer",
    title: "Review recovery",
    terminalId: "term-" + id,
    state: "running",
    ...fields,
  };
}
const approval = {
  state: "waiting",
  since: 9,
  waitingSince: 3,
  attention: { kind: "approval" },
} as const;

test("each Host and conversation has its own Board, even across a parent handoff and child worktrees", () => {
  const other = session("other", {
    teamConversation: "second",
    teamName: "Other team",
  });
  const reviewer = child("review", {
    parentTerminalId: "previous",
    cwd: feature.worktree.path,
  });
  const reviewTerminal = session("term-review", {
    teamChild: "review",
    teamConversation: "first",
    cwd: feature.worktree.path,
    title: "Open delegated request file | app",
    cliStatus: { state: "active", since: 7 },
  });
  const workers = Array.from({ length: 12 }, (_, i) => child("worker-" + i));
  const model = buildMobileHomeModel({
    ...input,
    hosts: [host, laptop],
    connectedHosts: new Set(["desktop", "laptop"]),
    worktrees: [main, feature, { ...main, host: laptop }],
    terminalLists: {
      desktop: list(
        other,
        reviewTerminal,
        parent,
        session("previous", {
          teamPreviousParent: true,
          teamConversation: "first",
        }),
      ),
      laptop: list({ ...parent, teamGoal: "Laptop task" }),
    },
    childrenByHost: {
      desktop: [
        reviewer,
        { ...reviewer, terminalId: undefined },
        { ...reviewer, id: "duplicate" },
        ...workers,
        child("finished", { state: "finished" }),
        child("failure", { state: "failed" }),
        child("start", {
          conversation: "second",
          parentTerminalId: "other",
          state: "starting",
          terminalId: undefined,
        }),
      ],
      laptop: [child("review", { state: "finished" })],
    },
  });
  assert.deepEqual(model.summaryCounts, {
    runningTeams: 2,
    runningStandalone: 0,
    attention: 0,
    toCheck: 1,
    recent: 1,
  });
  const teams = model.running.filter((item) => item.kind === "team");
  const first = teams.find((item) => item.parent.conversationId === "first")!;
  assert.equal(first.parent.title, "Restore drafts");
  assert.equal(first.parent.hostName, "Desktop");
  assert.equal(first.parent.location, "app");
  assert.equal(first.parent.locationDetail, "main");
  assert.deepEqual(first.boardCounts, {
    runningCount: 13,
    doneCount: 1,
    failedCount: 1,
    totalCount: 15,
  });
  assert.equal(first.activeChildren.length, 13);
  assert.equal(first.activeChildren[0].role, "Reviewer");
  assert.equal(first.activeChildren[0].title, "Review recovery");
  assert.equal(first.activeChildren[0].elapsedSinceMs, 7);
  const second = teams.find((item) => item.parent.conversationId === "second")!;
  assert.equal(second.parent.title, "Other team");
  assert.equal(second.activeChildren[0].state, "starting");
  assert.equal(second.boardCounts.totalCount, 1);
  assert.equal(model.recent[0].title, "Laptop task");
  assert.equal(model.recent[0].conversationId, "first");
  assert.equal(model.recent[0].boardCounts?.doneCount, 1);
  assert.equal(model.recent[0].locationDetail, undefined);
});

test("attention keeps the original wait order and child identity, including archived worktrees", () => {
  const pending = session("term-review", {
    cwd: feature.worktree.path,
    teamChild: "review",
    title: "Open delegated request file | app",
    cliStatus: approval,
  });
  const waitingParent = {
    ...parent,
    cliStatus: { ...approval, since: 5, waitingSince: undefined },
  };
  const model = buildMobileHomeModel({
    ...input,
    worktrees: [main, feature, { ...main, host: laptop }],
    hosts: [host, laptop],
    archivedKeys: new Set([
      worktreeOrgKey(host.publicKey, repo, feature.worktree.path),
    ]),
    attention: [
      { host, terminal: waitingParent },
      { host, terminal: pending },
    ],
    terminalLists: {
      desktop: list(
        waitingParent,
        pending,
        session("archived-active", {
          cwd: feature.worktree.path,
          cliStatus: { state: "active", since: 2 },
        }),
        session("archived-error", {
          cwd: feature.worktree.path,
          state: "error",
        }),
        session("archived-idle", { cwd: feature.worktree.path }),
      ),
      laptop: list(
        session("offline", { cliStatus: { state: "active", since: 2 } }),
        session("old", { cliStatus: { state: "idle", since: 3 } }),
        session("last", { cliStatus: { state: "done", since: 5 } }),
        session("term-review", { cliStatus: { ...approval, waitingSince: 6 } }),
      ),
    },
    childrenByHost: { desktop: [child("review"), child("worker")] },
  });
  assert.deepEqual(
    model.attention.map((item) => item.terminal.id),
    ["term-review", "parent", "term-review"],
  );
  const item = model.attention[0];
  assert.equal(item.parentTitle, "Restore drafts");
  assert.equal(item.role, "Reviewer");
  assert.equal(item.childTitle, "Review recovery");
  assert.equal(item.locationDetail, "feature");
  assert.equal(item.hostName, undefined);
  assert.deepEqual(model.disconnectedHosts, [laptop]);
  assert.equal(model.attention[2].host.publicKey, laptop.publicKey);
  assert.equal(model.toCheck[0].terminal.id, "last");
  assert.equal(model.recent[0].terminal.id, "old");
  assert.deepEqual(model.summaryCounts, {
    runningTeams: 1,
    runningStandalone: 1,
    attention: 3,
    toCheck: 1,
    recent: 1,
  });
  const team = model.running.find((entry) => entry.kind === "team")!;
  const offline = model.running.find((entry) => entry.kind === "session")!;
  assert.equal(offline.terminal.id, "offline");
  assert.equal(offline.disconnected, true);
  assert.equal(team.parent.disconnected, false);
  assert.equal(team.parent.parentInAttention, true);
  assert.deepEqual(
    team.activeChildren.map((item) => item.child.id),
    ["worker"],
  );
});

test("a parent waiting for approval leaves its failed and stalled children openable once", () => {
  const waitingParent = { ...parent, cliStatus: approval };
  const model = buildMobileHomeModel({
    ...input,
    attention: [{ host, terminal: waitingParent }],
    terminalLists: {
      desktop: list(
        waitingParent,
        session("term-build", { teamChild: "build", state: "error" }),
        session("term-review", {
          teamChild: "review",
          cliStatus: { state: "active", since: 4, stalledSince: 7 },
        }),
      ),
    },
    childrenByHost: {
      desktop: [child("build", { state: "failed" }), child("review")],
    },
  });
  assert.deepEqual(
    model.toCheck.map((item) => [item.terminal.id, item.reason]),
    [
      ["term-review", "stalled"],
      ["term-build", "failed"],
    ],
  );
  assert.deepEqual(model.running, []);
  for (const item of model.toCheck) {
    assert.equal(item.conversationId, "first");
    assert.equal(item.parentTitle, "Restore drafts");
    assert.equal(item.role, "Reviewer");
    assert.equal(item.title, "Review recovery");
  }
});

test("failed and stalled children can be opened while another child keeps the team running", () => {
  const model = buildMobileHomeModel({
    ...input,
    worktrees: [main, feature],
    terminalLists: {
      desktop: list(
        { ...parent, cliStatus: { state: "done", since: 8 } },
        session("term-build", {
          teamChild: "build",
          cwd: feature.worktree.path,
          state: "error",
        }),
        session("term-review", {
          teamChild: "review",
          cliStatus: { state: "active", since: 5, stalledSince: 7 },
        }),
      ),
    },
    childrenByHost: {
      desktop: [
        child("build", {
          title: "Run build",
          role: "Builder",
          state: "failed",
        }),
        child("review"),
        child("worker"),
      ],
    },
  });
  assert.deepEqual(
    model.toCheck.map((item) => [
      item.terminal.id,
      item.reason,
      item.parentTitle,
      item.role,
      item.title,
    ]),
    [
      [
        "term-review",
        "stalled",
        "Restore drafts",
        "Reviewer",
        "Review recovery",
      ],
      ["term-build", "failed", "Restore drafts", "Builder", "Run build"],
    ],
  );
  assert.equal(model.toCheck[1].worktree.worktree.path, repo);
  const [team] = model.running;
  assert.equal(team.kind, "team");
  assert.deepEqual(
    team.activeChildren.map(({ child }) => child.id),
    ["worker"],
  );
  assert.equal(team.boardCounts.failedCount, 1);
  assert.equal(team.boardCounts.runningCount, 1);
});

const command = {
  commandId: "build",
  name: "Build",
  command: "make",
  state: "running",
} as const;
test("failures, stalled work and unseen completions appear once, in order of the change", () => {
  const model = buildMobileHomeModel({
    ...input,
    terminalLists: {
      desktop: list(
        session("cli", {
          cliStatus: { state: "done", outcome: "failure", since: 10 },
        }),
        session("detail", {
          cliStatus: { state: "done", failure: "Exception", since: 9 },
        }),
        session("command", {
          cli: undefined,
          createdAt: 8,
          runCommand: { ...command, state: "exited", exitCode: 1 },
        }),
        session("error", { state: "error", createdAt: 7 }),
        session("stall", {
          cliStatus: { state: "active", since: 1, stalledSince: 6 },
        }),
        { ...parent, cliStatus: { state: "done", since: 5 } },
        session("another", { teamConversation: "second" }),
        session("third", { teamConversation: "third" }),
      ),
    },
    childrenByHost: {
      desktop: [
        child("worker"),
        child("stalled", {
          conversation: "second",
          cliStatus: { state: "active", since: 2, stalledSince: 4 },
        }),
        child("failure", { conversation: "third", state: "failed" }),
      ],
    },
  });
  assert.deepEqual(
    model.toCheck.map((item) => [item.terminal.id, item.reason]),
    [
      ["cli", "failed"],
      ["detail", "failed"],
      ["command", "failed"],
      ["error", "failed"],
      ["stall", "stalled"],
      ["another", "stalled"],
      ["third", "failed"],
    ],
  );
  assert.equal(model.toCheck[2].title, "Build");
  assert.equal(model.toCheck[5].child?.id, "stalled");
  assert.equal(model.toCheck[5].conversationId, "second");
  const [team] = model.running;
  assert.equal(team.kind, "team");
  assert.equal(team.parent.terminal.id, "parent");
  assert.equal(team.activeChildren[0].child.id, "worker");
  assert.equal(team.boardCounts.runningCount, 1);
  assert.deepEqual(
    model.recent.map((item) => item.terminal.id),
    ["third"],
  );
});

test("a failed child alone does not hide a completed or idle parent", () => {
  for (const state of ["done", "idle"] as const) {
    const model = buildMobileHomeModel({
      ...input,
      terminalLists: {
        desktop: list(
          { ...parent, cliStatus: { state, since: 5 } },
          session("term-build", { teamChild: "build", state: "error" }),
        ),
      },
      childrenByHost: { desktop: [child("build", { state: "failed" })] },
    });
    assert.deepEqual(
      model.toCheck.map((item) => [item.terminal.id, item.reason]),
      state === "done"
        ? [
            ["parent", "done"],
            ["term-build", "failed"],
          ]
        : [["term-build", "failed"]],
    );
    assert.deepEqual(
      model.recent.map((item) => item.terminal.id),
      state === "idle" ? ["parent"] : [],
    );
  }
});

test("an unread parent completion does not hide an active or starting child", () => {
  const model = buildMobileHomeModel({
    ...input,
    terminalLists: {
      desktop: list({ ...parent, cliStatus: { state: "done", since: 5 } }),
    },
    childrenByHost: {
      desktop: [
        child("start", { state: "starting", terminalId: undefined }),
        child("report", {
          state: "reported",
          cliStatus: { state: "active", since: 4 },
        }),
      ],
    },
  });
  assert.deepEqual(model.toCheck, []);
  assert.deepEqual(model.recent, []);
  const [team] = model.running;
  assert.equal(team.kind, "team");
  assert.equal(team.boardCounts.runningCount, 2);
});

test("a team waiting only for a child approval stays in Attention unless the parent itself needs checking", () => {
  const pending = session("term-review", {
    teamChild: "review",
    cliStatus: approval,
  });
  for (const state of ["done", "idle", "error"] as const) {
    const model = buildMobileHomeModel({
      ...input,
      attention: [{ host, terminal: pending }],
      terminalLists: {
        desktop: list(
          {
            ...parent,
            ...(state === "error"
              ? { state }
              : { cliStatus: { state, since: 6 } }),
          },
          pending,
        ),
      },
      childrenByHost: { desktop: [child("review")] },
    });
    assert.equal(model.attention[0].parentTitle, "Restore drafts");
    assert.equal(model.attention[0].role, "Reviewer");
    assert.deepEqual(model.running, []);
    assert.deepEqual(model.recent, []);
    assert.deepEqual(
      model.toCheck.map((item) => item.reason),
      state === "error" ? ["failed"] : [],
    );
  }
});

test("closing a parent drops ended child terminals but preserves explicit CLI failures", () => {
  const model = buildMobileHomeModel({
    ...input,
    terminalLists: {
      desktop: list(
        session("accepted", {
          teamChild: "build",
          state: "error",
          cli: undefined,
        }),
        session("exited", {
          teamChild: "test",
          state: "exited",
          cliStatus: { state: "done", since: 6 },
        }),
        session("failed", {
          teamChild: "review",
          state: "error",
          cliStatus: { state: "done", since: 5, outcome: "failure" },
        }),
      ),
    },
  });
  assert.deepEqual(
    model.toCheck.map((item) => item.terminal.id),
    ["failed"],
  );
  assert.deepEqual(model.running, []);
  assert.deepEqual(model.recent, []);
});

test("running work has a stable order and excludes approvals, idle shells and stopped children", () => {
  const pending = session("term-review", {
    teamChild: "review",
    teamConversation: "first",
    cliStatus: approval,
  });
  const model = buildMobileHomeModel({
    ...input,
    terminalLists: {
      desktop: list(
        session("command", {
          cli: undefined,
          createdAt: 8,
          runCommand: command,
        }),
        session("solo", {
          createdAt: 4,
          title: " | Fix search",
          cliStatus: { state: "active", since: 15 },
        }),
        session("starting", { createdAt: 5, setup: { state: "running" } }),
        session("term-orphan", {
          createdAt: 6,
          teamChild: "orphan",
          teamConversation: "closed",
          title: "Open delegated request file | app",
          cliStatus: { state: "active", since: 7 },
        }),
        session("shell", { cli: undefined, title: "bash" }),
        { ...parent, cliStatus: { state: "active", since: 11 } },
        pending,
      ),
    },
    attention: [{ host, terminal: pending }],
    childrenByHost: {
      desktop: [
        child("review", { terminalId: undefined }),
        child("stopped", { state: "stopped" }),
        child("orphan", { conversation: "closed" }),
      ],
    },
    shellLabel: "Shell",
  });
  assert.deepEqual(
    model.running.map((item) =>
      item.kind === "team" ? item.parent.title : item.title,
    ),
    ["Restore drafts", "Fix search", "Codex", "Review recovery", "Build"],
  );
  const [team] = model.running;
  assert.equal(team.kind, "team");
  assert.deepEqual(team.activeChildren, []);
  assert.deepEqual(model.summaryCounts, {
    runningTeams: 1,
    runningStandalone: 4,
    attention: 1,
    toCheck: 0,
    recent: 1,
  });
  assert.equal(model.recent[0].title, "Shell");
});

test("recent includes every remaining session and uses each team's latest child activity", () => {
  const folder: OpenWorktree = {
    host,
    folder: {
      ...main.folder,
      kind: "folder",
      path: "/notes",
      workspacePath: "/notes",
    },
    worktree: { path: "/notes", primary: true, detached: false },
  };
  const seen = Array.from({ length: 12 }, (_, i) =>
    session("seen-" + i, { cliStatus: { state: "idle", since: i + 3 } }),
  );
  const model = buildMobileHomeModel({
    ...input,
    worktrees: [main, folder],
    terminalLists: {
      desktop: list(
        parent,
        session("other", {
          teamConversation: "other",
          cliStatus: { state: "stopped", since: 20 },
        }),
        ...seen,
        session("notes", {
          cwd: "/different",
          worktreePath: "/notes",
          cli: undefined,
          title: "Notes",
          createdAt: 21,
        }),
        session("command", {
          cli: undefined,
          runCommand: { ...command, state: "exited", exitCode: 0 },
        }),
      ),
    },
    childrenByHost: {
      desktop: [
        child("review", {
          state: "reported",
          cliStatus: { state: "idle", since: 22 },
        }),
      ],
    },
  });
  assert.deepEqual(
    model.recent.map((item) => item.terminal.id),
    [
      "parent",
      "notes",
      "other",
      ...seen.reverse().map((item) => item.id),
      "command",
    ],
  );
  assert.equal(model.recent[0].locationDetail, "main");
  assert.equal(model.recent[0].boardCounts?.doneCount, 1);
  assert.equal(model.recent[1].location, "notes");
  assert.equal(model.recent[1].title, "Notes");
  assert.equal(model.recent[1].locationDetail, undefined);
  assert.equal(model.recent[2].conversationId, "other");
});
