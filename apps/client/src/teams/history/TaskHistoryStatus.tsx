import { Check, CircleAlert, CircleStop, X } from "lucide-react";
import {
  StatusIndicator,
  StatusBadge,
} from "../../components/StatusIndicator.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import {
  agentIndicatorStatus,
  type AgentStateKey,
} from "../board/board-state.tsx";
import type { TaskEventsData, TaskParticipant } from "@iori/protocol";

const indicators = {
  Accepted: {
    icon: Check,
    variant: "running",
    color: "text-status-running-text",
  },
  Rejected: { icon: X, variant: "failed", color: "text-status-failed-text" },
  Stopped: {
    icon: CircleStop,
    variant: "neutral",
    color: "text-muted-foreground",
  },
  Failed: {
    icon: CircleAlert,
    variant: "failed",
    color: "text-status-failed-text",
  },
} as const;

const states = {
  waiting: "Waiting",
  starting: "Starting",
  running: "Running",
  reported: "Reported",
  question: "Question",
  stopped: "Stopped",
  failed: "Failed",
  finished: "Finished",
} as const;

export function taskStatus({
  status,
  decision,
}: Partial<TaskEventsData["task"]> & {
  stoppedBy?: TaskParticipant["stoppedBy"];
}) {
  return decision
    ? decision === "accept"
      ? "Accepted"
      : "Rejected"
    : status
      ? states[status]
      : "Pending";
}

export function TaskStatus({
  status,
  iconOnly,
  t,
}: {
  status: AgentStateKey | "Pending" | "Accepted" | "Rejected";
  iconOnly?: boolean;
  t: (key: string) => string;
}) {
  const label = t(status);
  if (
    status === "Accepted" ||
    status === "Rejected" ||
    status === "Stopped" ||
    status === "Failed"
  ) {
    const { icon: Icon, variant, color } = indicators[status];
    if (iconOnly) return <Icon aria-hidden className={"size-3.5 " + color} />;
    return (
      <Badge variant={variant}>
        <Icon aria-hidden />
        {label}
      </Badge>
    );
  }
  const indicator =
    status === "Pending" ? "waiting" : agentIndicatorStatus(status);
  return iconOnly ? (
    <StatusIndicator status={indicator} label={label} />
  ) : (
    <StatusBadge status={indicator} labelOverride={label} />
  );
}
