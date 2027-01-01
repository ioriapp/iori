import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ChildSummary,
  HostInfo,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import {
  attentionRows,
  mobileAttention,
  duplicateGoalStarts,
  type OpenWorktree,
  type MobileAttentionInput,
  type HeldApproval,
} from "./mobile-attention.ts";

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
const input: MobileAttentionInput = {
  hosts: [host],
  worktrees: [main],
  terminalLists: {},
  childrenByHost: {},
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

test("attention includes all Hosts, preserves child identity, and uses the original wait order regardless of the sidebar", () => {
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
  const items = mobileAttention({
    ...input,
    worktrees: [main, feature],
    hosts: [host, laptop],
    terminalLists: {
      desktop: list(
        waitingParent,
        pending,
        session("previous", { teamPreviousParent: true, cliStatus: approval }),
      ),
      laptop: list(
        session("old"),
        session("term-review", {
          cliStatus: {
            ...approval,
            waitingSince: 6,
            attention: { kind: "question" },
          },
        }),
      ),
    },
    childrenByHost: { desktop: [child("review"), child("worker")] },
  });
  assert.deepEqual(
    items.map((item) => item.terminal.id),
    ["term-review", "parent", "term-review"],
  );
  assert.equal(items[0].parentTitle, "Restore drafts");
  assert.equal(items[0].role, "Reviewer");
  assert.equal(items[0].childTitle, "Review recovery");
  assert.equal(items[0].locationDetail, "feature");
  assert.equal(items[2].host.publicKey, laptop.publicKey);
  assert.equal(items[2].location, "app");
});

test("retained approvals keep their position without inflating the unanswered count or hiding new requests", () => {
  const request = (id: string, approvalId: string, since: number) =>
    session(id, {
      cliStatus: {
        ...approval,
        waitingSince: since,
        attention: {
          kind: "approval",
          approval: { id: approvalId, canRespond: true },
        },
      },
    });
  const items = mobileAttention({
    ...input,
    terminalLists: {
      desktop: list(request("first", "one", 1), request("second", "two", 2)),
    },
  });
  const held: HeldApproval = {
    item: items[0],
    state: "resolved",
    decision: "allow",
  };
  const sending: HeldApproval = {
    item: items[1],
    state: "sending",
    decision: "deny",
  };
  for (const rows of [
    attentionRows(items, [held]),
    attentionRows([], [held, sending]),
  ]) {
    assert.deepEqual(
      rows.rows.map((row) => row.item),
      items,
    );
    assert.deepEqual(rows.unanswered, [items[1]]);
    assert.deepEqual(rows.dismissible, []);
  }
  const resolved: HeldApproval = { ...sending, state: "resolved" };
  const last = attentionRows([], [held, resolved]);
  assert.deepEqual(last.unanswered, []);
  assert.deepEqual(last.dismissible, [held, resolved]);
  const next = { ...items[0], terminal: request("first", "next", 4) };
  const dismissed = attentionRows(
    [items[0], next],
    [{ ...held, state: "dismissed" }],
  );
  assert.deepEqual(dismissed.unanswered, [next]);
});

test("an answered approval hides only its own id-less follow-up, even during a continuous wait", () => {
  const waiting = (
    tool: string,
    summary: string,
    id?: string,
    since: number = approval.since,
  ) =>
    mobileAttention({
      ...input,
      terminalLists: {
        desktop: list(
          session("agent", {
            cliStatus: {
              ...approval,
              since,
              attention: {
                kind: "approval",
                tool,
                summary,
                approval: id ? { id, canRespond: true } : undefined,
              },
            },
          }),
        ),
      },
    });
  const held = {
    item: waiting("Bash", "npm test", "one")[0],
    state: "resolved" as const,
    decision: "allow" as const,
  };
  const sameWithoutId = waiting("Bash", "npm test");
  const cleared = attentionRows(sameWithoutId, [held]);
  assert.deepEqual(cleared.unanswered, []);
  assert.deepEqual(cleared.dismissible, [held]);

  const parallel = waiting("WebFetch", "https://example.com");
  const kept = attentionRows(parallel, [held]);
  assert.deepEqual(kept.unanswered, parallel);

  const repeated = waiting("Bash", "npm test", undefined, approval.since + 1);
  assert.deepEqual(attentionRows(repeated, [held]).unanswered, repeated);
});

test("identical goals in a worktree use their original start across a parent handoff", () => {
  const starts = duplicateGoalStarts([
    { ...parent, teamConversationStartedAt: 7, createdAt: 10 },
    { ...parent, id: "second", createdAt: 8 },
    { ...parent, id: "other", cwd: feature.worktree.path },
  ]);
  assert.deepEqual(
    [...starts],
    [
      [parent.id, 7],
      ["second", 8],
    ],
  );
});

test("候補なしは子ごとにAttentionへ含め、親の承認や空き待ちと区別する", () => {
  const blocked = child("blocked", {
    terminalId: undefined,
    state: "waiting",
    waiting: "candidates",
  });
  const items = mobileAttention({
    ...input,
    terminalLists: { desktop: list({ ...parent, cliStatus: approval }) },
    childrenByHost: {
      desktop: [
        blocked,
        child("second", {
          terminalId: undefined,
          state: "waiting",
          waiting: "candidates",
        }),
        child("capacity", {
          terminalId: undefined,
          state: "waiting",
          waiting: "capacity",
        }),
      ],
    },
  });
  assert.equal(items.length, 3);
  const pending = items.find((item) => !item.blockedChild)!;
  const held: HeldApproval = {
    item: pending,
    decision: "allow",
    state: "resolved",
  };
  assert.deepEqual(
    attentionRows(items, [held]).unanswered.map(
      (item) => item.blockedChild?.id,
    ),
    ["blocked", "second"],
  );
});

test("未確認の失敗は親と単独CLIだけを含め、子・確認済み・旧Host・応答なし・子の質問は含めない", () => {
  const unseenFailure = {
    state: "done",
    since: 10,
    outcome: "failure",
    failure: "Rate limit",
    seen: false,
  } as const;
  const seenFailure = { ...unseenFailure, seen: true };
  const legacyFailure = {
    state: "done",
    since: 10,
    outcome: "failure",
    failure: "Old Host failure",
  } as const;
  const failedParent = {
    ...parent,
    cliStatus: unseenFailure,
  };
  const failedStandalone = session("standalone-failed", {
    cliStatus: { ...unseenFailure, since: 8 },
  });
  const failedChildByFlag = session("child-flagged", {
    teamChild: "c1",
    cliStatus: unseenFailure,
  });
  const failedChildByList = session("child-listed", {
    cliStatus: unseenFailure,
  });
  const stalledStandalone = session("stalled", {
    cliStatus: { state: "active", since: 1, stalledSince: 2 },
  });
  const alreadySeen = session("seen", { cliStatus: seenFailure });
  const legacy = session("legacy", { cliStatus: legacyFailure });

  const items = mobileAttention({
    ...input,
    terminalLists: {
      desktop: list(
        failedParent,
        failedStandalone,
        failedChildByFlag,
        failedChildByList,
        stalledStandalone,
        alreadySeen,
        legacy,
      ),
    },
    childrenByHost: {
      desktop: [
        child("c2", {
          terminalId: "child-listed",
          state: "failed",
          cliStatus: unseenFailure,
        }),
        child("asked", {
          terminalId: "child-asked",
          state: "question",
        }),
      ],
    },
  });
  assert.deepEqual(
    items.map((item) => item.terminal.id),
    ["standalone-failed", "parent"],
  );
  assert.equal(items[0].location, "app");
  assert.equal(items[1].title, "Restore drafts");
});
