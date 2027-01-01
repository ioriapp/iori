import type { HTMLAttributes } from "react";
import { Check } from "lucide-react";
import { cn } from "cn";

export type AgentStatus =
  "active" | "waiting" | "stopped" | "done" | "unread" | "failed";

const labels: Record<AgentStatus, string> = {
  active: "Running",
  waiting: "Attention",
  stopped: "Stopped",
  done: "Done",
  unread: "Unread",
  failed: "Failed",
};

const dotClasses: Record<Exclude<AgentStatus, "done">, string> = {
  active: "bg-status-running",
  waiting: "bg-status-waiting",
  unread: "bg-status-unread",
  failed: "bg-status-failed",
  stopped: "bg-status-stopped",
};

/** Keep the label stationary while the dot pulses or becomes a check. */
export function StatusIcon({
  state,
  animated,
  dotSize = "size-1.5",
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & {
  state: AgentStatus;
  animated: boolean;
  dotSize?: "size-1.5" | "size-2";
}) {
  return (
    <span
      className={cn(
        "inline-flex size-3 shrink-0 items-center justify-center",
        className,
      )}
      {...props}
    >
      {state === "done" ? (
        <Check aria-hidden="true" className="size-3" strokeWidth={2.25} />
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "rounded-full",
            dotSize,
            dotClasses[state],
            state === "active" && animated && "status-dot-pulse",
          )}
        />
      )}
    </span>
  );
}

export function StatusDot({
  state,
  animated = true,
  t,
  label,
  className,
  "aria-label": ariaLabel,
  ...props
}: HTMLAttributes<HTMLSpanElement> & {
  state: AgentStatus;
  animated?: boolean;
  t?: (key: string) => string;
  label?: string;
}) {
  const resolvedLabel =
    label ?? ariaLabel ?? (t ? t(labels[state]) : labels[state]);

  return (
    <StatusIcon
      role="img"
      aria-label={resolvedLabel}
      {...props}
      state={state}
      animated={animated}
      data-status={state}
      data-animated={animated ? "true" : "false"}
      className={cn(
        "state-dot align-middle",
        `state-${state}`,
        state === "done" && "text-status-complete",
        className,
      )}
    />
  );
}
