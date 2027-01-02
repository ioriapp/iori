import {
  creationOrder,
  type BoardAgent,
  type ConversationPlan,
  type PlanTask,
  type TerminalSummary,
} from "@iori/protocol";
import type { IndicatorStatus } from "../../components/StatusIndicator.tsx";
import { isStalledCliStatus } from "../../CliStatus.tsx";
import { formatUsageLength } from "../../usage-format.ts";
import { difficultyKey, elapsedTime } from "../board-i18n.ts";

export type AgentStateKey =
  | "Running"
  | "Starting"
  | "Approval"
  | "Question"
  | "Not responding"
  | "Waiting"
  | "Reported"
  | "Failed"
  | "Finished"
  | "Stopped";

export const AGENT_STATE_ORDER: readonly AgentStateKey[] = [
  "Running",
  "Starting",
  "Approval",
  "Question",
  "Not responding",
  "Waiting",
  "Reported",
  "Failed",
  "Finished",
  "Stopped",
];

export function agentState(agent: BoardAgent): AgentStateKey {
  if (agent.state === "starting") return "Starting";
  if (agent.state === "finished") return "Finished";
  if (agent.state === "failed") return "Failed";
  if (agent.state === "stopped") return "Stopped";
  if (agent.cliStatus?.attention) {
    return agent.cliStatus.attention.kind === "question"
      ? "Question"
      : "Approval";
  }
  if (agent.state === "waiting") return "Waiting";
  if (isStalledCliStatus(agent.cliStatus)) return "Not responding";
  if (
    agent.cliStatus?.state === "active" &&
    (agent.state === "reported" || agent.state === "question")
  ) {
    return "Running";
  }
  if (agent.state === "reported") return "Reported";
  if (agent.state === "question") return "Question";
  return "Running";
}

export function orchestratorState(
  parent: TerminalSummary | undefined,
): AgentStateKey {
  if (!parent) return "Stopped";
  if (parent.cliStatus?.attention) {
    return parent.cliStatus.attention.kind === "question"
      ? "Question"
      : "Approval";
  }
  if (isStalledCliStatus(parent.cliStatus)) return "Not responding";
  if (parent.cliStatus?.state === "active") return "Running";
  if (
    parent.cliStatus?.state === "done" &&
    parent.cliStatus.outcome === "failure"
  ) {
    return "Failed";
  }
  return "Waiting";
}

export function agentIndicatorStatus(state: AgentStateKey): IndicatorStatus {
  switch (state) {
    case "Running":
    case "Starting":
      return "running";
    case "Approval":
    case "Question":
    case "Not responding":
      return "waiting";
    case "Failed":
      return "failed";
    case "Finished":
    case "Reported":
      return "done";
    case "Waiting":
      return "idle";
    case "Stopped":
      return "stopped";
  }
}

export function summarizeAgentStates(
  agents: BoardAgent[],
): { state: AgentStateKey; count: number }[] {
  const counts = new Map<AgentStateKey, number>();
  for (const agent of agents) {
    const state = agentState(agent);
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  return AGENT_STATE_ORDER.flatMap((state) => {
    const count = counts.get(state) ?? 0;
    return count > 0 ? [{ state, count }] : [];
  });
}

export function isEndedAgent(agent: BoardAgent): boolean {
  return agent.state === "finished" || agent.state === "stopped";
}

export function isAttentionAgent(agent: BoardAgent): boolean {
  return (
    ["Approval", "Question", "Not responding"].includes(agentState(agent)) ||
    (agent.state === "waiting" && agent.waiting === "candidates")
  );
}

export function isProblemAgent(agent: BoardAgent): boolean {
  return agent.state === "failed" || isAttentionAgent(agent);
}

export type GroupedBoardAgent = {
  taskId: string;
  primary: BoardAgent;
  members: BoardAgent[];
  revisions: number;
  rejected: boolean;
};

export function groupStatus(
  group: GroupedBoardAgent,
): AgentStateKey | "Rejected" {
  return group.rejected ? "Rejected" : agentState(group.primary);
}

/**
 * Aggregate agents that share the same `agent.task` (e.g. continued via `--continue`)
 * into a single row showing the latest assignee. Distinct `agent.task` values remain
 * separate rows for parallel delegations under the same Plan task.
 */
export function groupAgentsByTask(agents: BoardAgent[]): GroupedBoardAgent[] {
  const groups = new Map<string, BoardAgent[]>();
  for (const agent of agents) {
    const key = agent.task || agent.id;
    const list = groups.get(key);
    if (list) list.push(agent);
    else groups.set(key, [agent]);
  }
  return [...groups.entries()]
    .map(([taskId, members]) => {
      const sorted = [...members].sort(creationOrder);
      const active = sorted.filter((member) => !isEndedAgent(member));
      const primary = (active.length ? active : sorted).at(-1)!;
      const revisions = Math.max(...members.map((member) => member.revisions));
      return {
        taskId,
        primary,
        members: sorted,
        revisions,
        rejected: primary.decision === "reject",
      };
    })
    .sort((a, b) => creationOrder(a.members[0]!, b.members[0]!));
}

/**
 * Pick the delegation a Plan row opens by default. Working and attention-needing
 * delegations take precedence over unstarted waiting ones, which have no history
 * to show yet.
 */
export function defaultDelegationGroup(
  groups: GroupedBoardAgent[],
  activeGroupTaskIds: ReadonlySet<string>,
): GroupedBoardAgent | undefined {
  const active = groups.filter((group) => activeGroupTaskIds.has(group.taskId));
  return (
    active.filter((group) => isProblemAgent(group.primary)).at(-1) ??
    active.filter((group) => group.primary.state !== "waiting").at(-1) ??
    groups.filter((group) => !activeGroupTaskIds.has(group.taskId)).at(-1) ??
    groups.at(-1)
  );
}

/**
 * Name each delegation of one Plan task. Icon numbers distinguish repeated CLIs;
 * text labels number only roles that appear more than once within the task.
 */
export function labelDelegations(
  groups: GroupedBoardAgent[],
  cliNames: Readonly<Record<string, string>>,
  t: (key: string) => string,
) {
  const cliKeys = groups.map(({ primary: { cli } }) => cli?.id || cli?.name);
  const repeatedCli = new Set(cliKeys).size < cliKeys.length;
  const roleNames = groups.map(({ primary: { role } }) => role || t("Agent"));
  const roleCounts = new Map<string, number>();
  for (const roleName of roleNames) {
    roleCounts.set(roleName, (roleCounts.get(roleName) ?? 0) + 1);
  }
  return groups.map((group, index) => {
    const { cli } = group.primary;
    const iconOrder = repeatedCli ? `#${index + 1}` : undefined;
    const roleName = roleNames[index]!;
    const labelOrder =
      (roleCounts.get(roleName) ?? 0) > 1 ? `#${index + 1}` : undefined;
    return {
      group,
      order: iconOrder,
      label: [
        cli?.name ?? (cli?.id ? cliNames[cli.id] : undefined),
        [roleName, labelOrder].filter(Boolean).join(" "),
      ]
        .filter(Boolean)
        .join(" · "),
    };
  });
}

export type BoardPlanPartitions = {
  hasPlanTasks: boolean;
  tasks: PlanTask[];
  doneTasks: PlanTask[];
  inProgressTasks: PlanTask[];
  pendingTasks: PlanTask[];
  orderedTasks: PlanTask[];
  cancelledTasks: PlanTask[];
  totalActivePlanTasks: number;
  completedPlanTasks: number;
  cancelledPlanTasks: number;
  taskByNumber: Map<number, PlanTask>;
  taskOrder: Map<number, number>;
  agentsByPlan: Map<number, BoardAgent[]>;
};

export function partitionBoardPlan(
  plan: ConversationPlan | undefined,
  agents: BoardAgent[],
): BoardPlanPartitions {
  const tasks = plan?.tasks ?? [];
  const doneTasks = tasks.filter((task) => task.state === "done");
  const inProgressTasks = tasks.filter((task) => task.state === "in_progress");
  const pendingTasks = tasks.filter((task) => task.state === "pending");
  const orderedTasks = [...doneTasks, ...inProgressTasks, ...pendingTasks];
  const cancelledTasks = tasks.filter((task) => task.state === "cancelled");

  const taskByNumber = new Map<number, PlanTask>();
  for (const task of tasks) taskByNumber.set(task.number, task);

  const taskOrder = new Map<number, number>();
  let orderIndex = 0;
  for (const task of orderedTasks) {
    taskOrder.set(task.number, orderIndex++);
  }
  for (const task of cancelledTasks) {
    taskOrder.set(task.number, orderIndex++);
  }

  const agentsByPlan = new Map<number, BoardAgent[]>();
  for (const agent of agents) {
    if (agent.plan !== undefined && taskByNumber.has(agent.plan)) {
      const list = agentsByPlan.get(agent.plan);
      if (list) list.push(agent);
      else agentsByPlan.set(agent.plan, [agent]);
    }
  }

  return {
    hasPlanTasks: tasks.length > 0,
    tasks,
    doneTasks,
    inProgressTasks,
    pendingTasks,
    orderedTasks,
    cancelledTasks,
    totalActivePlanTasks: orderedTasks.length,
    completedPlanTasks: doneTasks.length,
    cancelledPlanTasks: cancelledTasks.length,
    taskByNumber,
    taskOrder,
    agentsByPlan,
  };
}

/**
 * Determine whether a grouped agent belongs in the `Agents` column (active or
 * unresolved work) rather than in the collapsed finished list below it.
 */
export function isActiveAgentsGroup(
  group: GroupedBoardAgent,
  taskByNumber: ReadonlyMap<number, PlanTask>,
  recentlyStoppedTaskIds?: ReadonlySet<string>,
): boolean {
  if (recentlyStoppedTaskIds?.has(group.taskId)) return true;
  if (!isEndedAgent(group.primary) && group.primary.state !== "failed") {
    return true;
  }
  if (group.primary.state === "failed") {
    const planTask =
      group.primary.plan !== undefined
        ? taskByNumber.get(group.primary.plan)
        : undefined;
    return (
      !planTask || (planTask.state !== "done" && planTask.state !== "cancelled")
    );
  }
  return false;
}

export function sortActiveAgentGroups(
  groups: GroupedBoardAgent[],
  taskOrder: ReadonlyMap<number, number>,
): GroupedBoardAgent[] {
  return [...groups].sort((a, b) => {
    const aWaiting = a.primary.state === "waiting" ? 1 : 0;
    const bWaiting = b.primary.state === "waiting" ? 1 : 0;
    if (aWaiting !== bWaiting) return aWaiting - bWaiting;

    const aOrder =
      a.primary.plan !== undefined
        ? (taskOrder.get(a.primary.plan) ?? Number.MAX_SAFE_INTEGER)
        : Number.MAX_SAFE_INTEGER;
    const bOrder =
      b.primary.plan !== undefined
        ? (taskOrder.get(b.primary.plan) ?? Number.MAX_SAFE_INTEGER)
        : Number.MAX_SAFE_INTEGER;
    if (aOrder !== bOrder) return aOrder - bOrder;

    return creationOrder(a.members[0]!, b.members[0]!);
  });
}

export function waitingDescription(
  agent: BoardAgent,
  language: string,
  cliNames?: Readonly<Record<string, string>>,
): string {
  const japanese = language.toLowerCase().startsWith("ja");
  return (
    agent.waitingReasons
      ?.map((entry) => {
        const displayCli =
          entry.cliName ??
          (entry.cli ? cliNames?.[entry.cli] : undefined) ??
          entry.cli;
        if (entry.reason === "not_installed") {
          return `${displayCli}: ${japanese ? "このHostにCLIが見つかりません" : "CLI not installed"}`;
        }
        if (entry.reason === "usage") {
          if (entry.usageWindow) {
            const duration = formatUsageLength(entry.usageWindow.minutes);
            const usageCliName =
              entry.usageCliName ??
              (entry.usageCli ? cliNames?.[entry.usageCli] : undefined) ??
              entry.usageCli;
            const windowText = entry.usageWindow.name
              ? `${entry.usageWindow.name} ${duration}`
              : entry.usageCli && entry.usageCli !== entry.cli && usageCliName
                ? `${usageCliName} ${duration}`
                : duration;
            return japanese
              ? `${displayCli}: ${windowText}の残量が下限${entry.minimum}%未満`
              : `${displayCli}: ${windowText} below ${entry.minimum}% minimum`;
          }
          return `${displayCli}: ${japanese ? `残量が下限${entry.minimum}%未満` : `Usage below ${entry.minimum}% minimum`}`;
        }
        if (entry.reason === "failed") {
          return `${displayCli}: ${japanese ? "このタスクで失敗" : "Failed in this task"}`;
        }
        if (entry.reason === "role_removed") {
          return japanese ? "役割が削除されました" : "Role removed";
        }
        return japanese
          ? "候補が設定されていません"
          : "No candidates configured";
      })
      .join(" · ") ?? ""
  );
}

export function agentDuration(agent: BoardAgent, now: number): string {
  if (agent.elapsedMs === undefined && agent.startedAt === undefined) return "";
  return elapsedTime(
    (agent.elapsedMs ?? 0) +
      (agent.startedAt === undefined ? 0 : now - agent.startedAt),
  );
}

export function formatRoleLabel(
  agent: BoardAgent,
  t: (key: string) => string,
): string {
  return [agent.role, agent.difficulty && t(difficultyKey(agent.difficulty))]
    .filter(Boolean)
    .join(" · ");
}

export function formatUpdatedAgo(elapsedMs: number, language: string): string {
  if (language.toLowerCase().startsWith("ja")) {
    const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
    if (seconds < 60) return `${seconds}秒前に更新`;
    const minutes = Math.floor(elapsedMs / 60000);
    if (minutes < 60) return `${minutes}分前に更新`;
    return `${Math.floor(elapsedMs / 3600000)}時間前に更新`;
  }
  return `Updated ${elapsedTime(elapsedMs)} ago`;
}
