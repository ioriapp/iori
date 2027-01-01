import type { HTMLAttributes } from "react";
import { cn } from "cn";
import { Badge } from "./ui/badge.tsx";
import { StatusIcon, type AgentStatus } from "./StatusDot.tsx";

export type IndicatorStatus = AgentStatus | "running" | "idle" | "unresponsive";

const STATUS_META: Record<
  IndicatorStatus,
  {
    labelKey: string;
    icon: AgentStatus;
    badgeVariant: "running" | "waiting" | "failed" | "neutral";
  }
> = {
  active: {
    labelKey: "Running",
    icon: "active",
    badgeVariant: "running",
  },
  running: {
    labelKey: "Running",
    icon: "active",
    badgeVariant: "running",
  },
  waiting: {
    labelKey: "Attention",
    icon: "waiting",
    badgeVariant: "waiting",
  },
  idle: {
    labelKey: "Idle",
    icon: "stopped",
    badgeVariant: "neutral",
  },
  done: {
    labelKey: "Done",
    icon: "done",
    badgeVariant: "neutral",
  },
  unread: {
    labelKey: "Unread",
    icon: "unread",
    badgeVariant: "neutral",
  },
  failed: {
    labelKey: "Failed",
    icon: "failed",
    badgeVariant: "failed",
  },
  stopped: {
    labelKey: "Stopped",
    icon: "stopped",
    badgeVariant: "neutral",
  },
  unresponsive: {
    labelKey: "Not responding",
    icon: "failed",
    badgeVariant: "failed",
  },
};

export function StatusIndicator({
  status,
  animated = true,
  t,
  label,
  showTitle = true,
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & {
  status: IndicatorStatus;
  animated?: boolean;
  t?: (key: string) => string;
  label?: string;
  showTitle?: boolean;
}) {
  const meta = STATUS_META[status];
  const resolvedLabel = label ?? (t ? t(meta.labelKey) : meta.labelKey);

  return (
    <StatusIcon
      state={meta.icon}
      animated={animated}
      dotSize="size-2"
      role="img"
      aria-label={resolvedLabel}
      title={showTitle ? resolvedLabel : undefined}
      data-status={status}
      data-animated={animated && meta.icon === "active" ? "true" : "false"}
      className={cn(meta.icon === "done" && "text-status-complete", className)}
      {...props}
    />
  );
}

export function StatusBadge({
  status,
  t,
  labelOverride,
  animated = true,
  className,
}: {
  status: IndicatorStatus;
  t?: (key: string) => string;
  labelOverride?: string;
  animated?: boolean;
  className?: string;
}) {
  const meta = STATUS_META[status];
  const resolvedLabel = labelOverride ?? (t ? t(meta.labelKey) : meta.labelKey);

  return (
    <Badge variant={meta.badgeVariant} className={className}>
      <StatusIcon state={meta.icon} animated={animated} aria-hidden="true" />
      {resolvedLabel}
    </Badge>
  );
}
