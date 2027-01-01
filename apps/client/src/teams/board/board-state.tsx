import {
  creationOrder,
  type BoardAgent,
  type ConversationPlan,
  type PlanTask,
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

export type BoardPlanPartitions = {
  hasPlanTasks: boolean;
  tasks: PlanTask[];
  totalActivePlanTasks: number;
  completedPlanTasks: number;
  agentsByPlan: Map<number, BoardAgent[]>;
  otherAgents: BoardAgent[];
};

export function partitionBoardPlan(
  plan: ConversationPlan | undefined,
  agents: BoardAgent[],
): BoardPlanPartitions {
  const tasks = plan?.tasks ?? [];
  const validPlanNumbers = new Set(tasks.map((task) => task.number));
  const agentsByPlan = new Map<number, BoardAgent[]>();
  const otherAgents: BoardAgent[] = [];
  for (const agent of agents) {
    if (agent.plan !== undefined && validPlanNumbers.has(agent.plan)) {
      const list = agentsByPlan.get(agent.plan);
      if (list) list.push(agent);
      else agentsByPlan.set(agent.plan, [agent]);
    } else {
      otherAgents.push(agent);
    }
  }

  return {
    hasPlanTasks: tasks.length > 0,
    tasks,
    totalActivePlanTasks: tasks.filter((task) => task.state !== "cancelled")
      .length,
    completedPlanTasks: tasks.filter((task) => task.state === "done").length,
    agentsByPlan,
    otherAgents,
  };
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
