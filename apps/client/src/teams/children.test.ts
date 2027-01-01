import assert from "node:assert/strict";
import test from "node:test";
import type { ChildSummary } from "@iori/protocol";
import { React, flushSync, testRoot } from "../navigation-test-support.ts";
const {
  useTeamChildren,
  isLiveChildUpdate,
  isPartialChildList,
  childStatus,
  isProblemChild,
  visibleChildrenWhenCollapsed,
} = await import("./children.ts");
const { connection } = await import("../connection.ts");

test("waitingの理由が決まるまで説明を出さず、決まった理由だけを表示する", () => {
  assert.equal(
    childStatus({ state: "waiting", waiting: undefined }).description,
    undefined,
  );
  assert.equal(
    childStatus({ state: "waiting", waiting: "capacity" }).description,
    "No free slot",
  );
  assert.equal(
    childStatus({ state: "waiting", waiting: "candidates" }).description,
    "No available candidate",
  );
});

test("同一Hostの親を一括取得し、取得中の子の更新・削除を応答で巻き戻さない", async (t) => {
  const { root } = testRoot(t);
  const terminals = Array.from({ length: 35 }, (_, i) => ({
    id: "parent" + i,
    teamConversation: "conversation" + i,
    cwd: "/repo",
    title: "Team",
    createdAt: i,
    shell: "sh",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
  }));
  const children: ChildSummary[] = terminals.map((parent, i) => ({
    id: "child" + i,
    conversation: parent.teamConversation,
    parentCwd: parent.cwd,
    parentTerminalId: parent.id,
    createdAt: i,
    teamId: "team",
    title: "Task",
    state: "running",
  }));
  let receive!: Parameters<typeof connection.subscribeHostEvents>[0];
  t.mock.method(
    connection,
    "subscribeHostEvents",
    (listener: typeof receive) => {
      receive = listener;
      return () => true;
    },
  );
  const requests: unknown[][] = [];
  let resolve!: () => void;
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  t.mock.method(connection, "requestHost", async (...args: unknown[]) => {
    requests.push(args);
    await pending;
    return { ok: true, result: { children } };
  });
  const lists: ChildSummary[][] = [];
  function Probe() {
    const { host } = useTeamChildren(["host"], {
      host: {
        terminals,
        shells: [],
        defaultShell: "sh",
        homeDirectory: "/home",
      },
    });
    React.useLayoutEffect(() => {
      if (host) lists.push(host);
    }, [host]);
    return null;
  }
  flushSync(() => root.render(React.createElement(Probe)));
  assert.deepEqual(requests, [["host", "teams.children", {}]]);
  flushSync(() =>
    receive("host", {
      type: "teams.child.updated",
      child: { ...children[0], state: "finished" },
    }),
  );
  flushSync(() =>
    receive("host", {
      type: "teams.children",
      children: [{ ...children[1], state: "reported" }],
    }),
  );
  flushSync(() =>
    receive("host", { type: "teams.children.removed", ids: [children[2].id] }),
  );
  assert.equal(isPartialChildList(lists.at(-1)!), true);
  const before = lists.length;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await React.act(async () => resolve());
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  assert.equal(lists.length, before + 1);
  const result = lists.at(-1)!;
  assert.equal(result.length, 34);
  assert.equal(isPartialChildList(result), false);
  assert.equal(isLiveChildUpdate(result, children[0].id), true);
  assert.equal(result.find((c) => c.id === children[0].id)?.state, "finished");
  assert.equal(result.find((c) => c.id === children[1].id)?.state, "reported");
  assert.ok(!result.some((c) => c.id === children[2].id));
});

test("折りたたみ時は問題のある子と表示中の子だけを残す", () => {
  const base: ChildSummary = {
    id: "base",
    conversation: "conv",
    parentCwd: "/repo",
    parentTerminalId: "parent",
    createdAt: 1,
    teamId: "team",
    title: "Task",
    state: "running",
  };
  const running = { ...base, id: "running", terminalId: "t-running" };
  const finished = {
    ...base,
    id: "finished",
    state: "finished" as const,
    terminalId: "t-finished",
  };
  const approval = {
    ...base,
    id: "approval",
    cliStatus: {
      state: "waiting" as const,
      since: 1,
      attention: { kind: "approval" as const },
    },
  };
  const question = { ...base, id: "question", state: "question" as const };
  const failed = { ...base, id: "failed", state: "failed" as const };
  const stalled = {
    ...base,
    id: "stalled",
    cliStatus: { state: "active" as const, since: 1, stalledSince: 2 },
  };
  const noCandidate = {
    ...base,
    id: "candidates",
    state: "waiting" as const,
    waiting: "candidates" as const,
  };
  const capacity = {
    ...base,
    id: "capacity",
    state: "waiting" as const,
    waiting: "capacity" as const,
  };

  assert.equal(isProblemChild(running), false);
  assert.equal(isProblemChild(finished), false);
  assert.equal(isProblemChild(capacity), false);
  assert.equal(isProblemChild(approval), true);
  assert.equal(isProblemChild(question), true);
  assert.equal(isProblemChild(failed), true);
  assert.equal(isProblemChild(stalled), true);
  assert.equal(isProblemChild(noCandidate), true);

  const all = [
    running,
    finished,
    capacity,
    approval,
    question,
    failed,
    stalled,
    noCandidate,
  ];
  assert.deepEqual(
    visibleChildrenWhenCollapsed(all, "t-finished").map((c) => c.id),
    ["finished", "approval", "question", "failed", "stalled", "candidates"],
  );
  assert.deepEqual(
    visibleChildrenWhenCollapsed(all, undefined).map((c) => c.id),
    ["approval", "question", "failed", "stalled", "candidates"],
  );
});
