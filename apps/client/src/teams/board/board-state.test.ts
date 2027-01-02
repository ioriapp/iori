import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { BoardAgent, ConversationPlan, PlanTask } from "@iori/protocol";

registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "#native-platform"
        ? new URL("../../native-platform-tauri.ts", import.meta.url).href
        : specifier,
      context,
    );
  },
  load(url, context, next) {
    if (url.endsWith(".tsx")) {
      const filePath = fileURLToPath(url);
      const source = readFileSync(filePath, "utf8");
      const { outputText } = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    }
    return next(url, context);
  },
});

const {
  defaultDelegationGroup,
  groupAgentsByTask,
  isActiveAgentsGroup,
  partitionBoardPlan,
  sortActiveAgentGroups,
} = await import("./board-state.tsx");

function makeTask(
  number: number,
  state: PlanTask["state"],
  overrides: Partial<PlanTask> = {},
): PlanTask {
  return {
    number,
    title: `Task ${number}`,
    state,
    added: false,
    updatedAt: number * 1000,
    ...overrides,
  };
}

function makeAgent(
  id: string,
  state: BoardAgent["state"],
  overrides: Partial<BoardAgent> = {},
): BoardAgent {
  return {
    id,
    task: `task-${id}`,
    conversation: "conv-1",
    parentTerminalId: "parent-1",
    parentCwd: "/repo",
    teamId: "team-1",
    title: `Agent ${id}`,
    roleId: "worker",
    role: "Worker",
    difficulty: "medium",
    state,
    revisions: 0,
    createdAt: 1000,
    ...overrides,
  };
}

test("partitionBoardPlan orders done -> in_progress -> pending preserving plan array order and separating cancelled", () => {
  const plan: ConversationPlan = {
    goal: "Ship redesign",
    updatedAt: 9000,
    tasks: [
      makeTask(10, "pending"),
      makeTask(7, "done"),
      makeTask(3, "cancelled", { reason: "Superseded" }),
      makeTask(5, "in_progress"),
      makeTask(2, "done"),
      makeTask(1, "pending"),
      makeTask(9, "in_progress"),
      makeTask(8, "cancelled", { reason: "Duplicate" }),
      makeTask(4, "done"),
    ],
    activity: [],
  };
  const agents = [
    makeAgent("a1", "finished", { plan: 7 }),
    makeAgent("a2", "running", { plan: 5 }),
    makeAgent("a3", "finished", { plan: 99 }), // non-existent plan number
    makeAgent("a4", "running"), // no plan number
  ];

  const partitions = partitionBoardPlan(plan, agents);

  assert.equal(partitions.hasPlanTasks, true);
  assert.deepEqual(
    partitions.doneTasks.map((task) => task.number),
    [7, 2, 4],
  );
  assert.deepEqual(
    partitions.inProgressTasks.map((task) => task.number),
    [5, 9],
  );
  assert.deepEqual(
    partitions.pendingTasks.map((task) => task.number),
    [10, 1],
  );
  assert.deepEqual(
    partitions.orderedTasks.map((task) => task.number),
    [7, 2, 4, 5, 9, 10, 1],
  );
  assert.deepEqual(
    partitions.cancelledTasks.map((task) => task.number),
    [3, 8],
  );
  assert.equal(partitions.completedPlanTasks, 3);
  assert.equal(partitions.totalActivePlanTasks, 7);
  assert.equal(partitions.cancelledPlanTasks, 2);
  assert.deepEqual(
    partitions.agentsByPlan.get(7)?.map((agent) => agent.id),
    ["a1"],
  );
  assert.deepEqual(
    partitions.agentsByPlan.get(5)?.map((agent) => agent.id),
    ["a2"],
  );
  assert.deepEqual([...partitions.agentsByPlan.keys()], [7, 5]);
});

test("isActiveAgentsGroup excludes ended and resolved failures while keeping active, unresolved failures, and recently stopped", () => {
  const plan: ConversationPlan = {
    goal: "Track children",
    updatedAt: 5000,
    tasks: [
      makeTask(1, "done"),
      makeTask(2, "cancelled", { reason: "Dropped" }),
      makeTask(3, "in_progress"),
      makeTask(4, "pending"),
    ],
    activity: [],
  };
  const agents = [
    makeAgent("running", "running", { plan: 3, createdAt: 10 }),
    makeAgent("waiting", "waiting", { plan: 3, createdAt: 11 }),
    makeAgent("reported", "reported", { plan: 3, createdAt: 12 }),
    makeAgent("failed-done", "failed", { plan: 1, createdAt: 13 }),
    makeAgent("failed-cancelled", "failed", { plan: 2, createdAt: 14 }),
    makeAgent("failed-active", "failed", { plan: 3, createdAt: 15 }),
    makeAgent("failed-pending", "failed", { plan: 4, createdAt: 16 }),
    makeAgent("failed-unlinked", "failed", { createdAt: 17 }),
    makeAgent("finished", "finished", { plan: 1, createdAt: 18 }),
    makeAgent("stopped-old", "stopped", { plan: 3, createdAt: 19 }),
    makeAgent("stopped-recent", "stopped", {
      task: "recent-stop-task",
      plan: 3,
      createdAt: 20,
    }),
  ];
  const partitions = partitionBoardPlan(plan, agents);
  const groups = groupAgentsByTask(agents);
  const recentlyStopped = new Set(["recent-stop-task"]);

  const activeIds = groups
    .filter((group) =>
      isActiveAgentsGroup(group, partitions.taskByNumber, recentlyStopped),
    )
    .map((group) => group.primary.id);

  assert.deepEqual(activeIds, [
    "running",
    "waiting",
    "reported",
    "failed-active",
    "failed-pending",
    "failed-unlinked",
    "stopped-recent",
  ]);
});

test("defaultDelegationGroup prefers failing or attention-needing active delegations, then working active ones, then ended delegations, then waiting ones", () => {
  const activeIds = (...ids: string[]) => new Set(ids);

  // An attention-needing delegation wins over a later unstarted waiting one.
  const task24 = groupAgentsByTask([
    makeAgent("worker", "running", { createdAt: 1000 }),
    makeAgent("codex-advisor", "running", {
      createdAt: 2000,
      cliStatus: { state: "active", since: 100, stalledSince: 900 },
    }),
    makeAgent("advisor", "waiting", { createdAt: 3000 }),
  ]);
  assert.equal(
    defaultDelegationGroup(
      task24,
      activeIds(...task24.map((group) => group.taskId)),
    )?.primary.id,
    "codex-advisor",
  );

  // Working delegations win over ended ones, and the latest working one is chosen.
  const mixed = groupAgentsByTask([
    makeAgent("waiting", "waiting", { createdAt: 1000 }),
    makeAgent("running", "running", { createdAt: 2000 }),
    makeAgent("reported", "reported", { createdAt: 3000 }),
    makeAgent("finished", "finished", { createdAt: 4000 }),
  ]);
  assert.equal(
    defaultDelegationGroup(
      mixed,
      activeIds("task-waiting", "task-running", "task-reported"),
    )?.primary.id,
    "reported",
  );

  // Ended delegations win over active waiting-only delegations.
  const waitingAndEnded = groupAgentsByTask([
    makeAgent("waiting-old", "waiting", { createdAt: 1000 }),
    makeAgent("finished", "finished", { createdAt: 2000 }),
    makeAgent("waiting-new", "waiting", { createdAt: 3000 }),
  ]);
  assert.equal(
    defaultDelegationGroup(
      waitingAndEnded,
      activeIds("task-waiting-old", "task-waiting-new"),
    )?.primary.id,
    "finished",
  );

  // Waiting-only delegations fall back to the latest group.
  const waitingOnly = groupAgentsByTask([
    makeAgent("waiting-old", "waiting", { createdAt: 1000 }),
    makeAgent("waiting-new", "waiting", { createdAt: 2000 }),
  ]);
  assert.equal(
    defaultDelegationGroup(
      waitingOnly,
      activeIds("task-waiting-old", "task-waiting-new"),
    )?.primary.id,
    "waiting-new",
  );
});

test("sortActiveAgentGroups puts non-waiting before waiting, then orders by plan task display order and creationOrder", () => {
  const plan: ConversationPlan = {
    goal: "Order active rows",
    updatedAt: 5000,
    tasks: [
      makeTask(20, "pending"),
      makeTask(5, "in_progress"),
      makeTask(12, "in_progress"),
    ],
    activity: [],
  };
  const agents = [
    makeAgent("wait-plan-5", "waiting", { plan: 5, createdAt: 100 }),
    makeAgent("run-unlinked", "running", { createdAt: 101 }),
    makeAgent("run-plan-20", "running", { plan: 20, createdAt: 102 }),
    makeAgent("run-plan-12-b", "running", { plan: 12, createdAt: 105 }),
    makeAgent("run-plan-12-a", "running", { plan: 12, createdAt: 103 }),
    makeAgent("run-plan-5", "running", { plan: 5, createdAt: 104 }),
    makeAgent("wait-unlinked", "waiting", { createdAt: 99 }),
    makeAgent("wait-plan-12", "waiting", { plan: 12, createdAt: 98 }),
  ];
  const partitions = partitionBoardPlan(plan, agents);
  const sorted = sortActiveAgentGroups(
    groupAgentsByTask(agents),
    partitions.taskOrder,
  );

  // Plan display order is: 5 (in_progress), 12 (in_progress), 20 (pending), unlinked
  assert.deepEqual(
    sorted.map((group) => group.primary.id),
    [
      "run-plan-5",
      "run-plan-12-a",
      "run-plan-12-b",
      "run-plan-20",
      "run-unlinked",
      "wait-plan-5",
      "wait-plan-12",
      "wait-unlinked",
    ],
  );
});
