import {
  Circle,
  Clock,
  LoaderCircle,
  CircleCheck,
  CircleDashed,
  CircleSlash,
  CircleX,
} from "lucide-react";
import type { ForgeCiState, ForgeCiStatus } from "@iori/protocol";
import { cn } from "../lib/utils.ts";

/** The CI marks of the sidebar and the CI View: running is not Issues' CircleDot. */
export const ciStateIcons = {
  passed: CircleCheck,
  failed: CircleX,
  running: CircleDashed,
  cancelled: CircleSlash,
  skipped: CircleSlash,
  // A state iori does not know: neutral, counted as none of the others.
  other: Circle,
} satisfies Record<ForgeCiState, unknown>;

const ciStateClasses: Record<ForgeCiState, string> = {
  passed: "text-status-running-text",
  failed: "text-status-failed-text",
  // Amber means Attention in iori; running is gray with heavier dashes.
  running: "text-muted-foreground stroke-[2.6]",
  cancelled: "text-muted-foreground",
  skipped: "text-muted-foreground",
  other: "text-muted-foreground",
};

export function CiStateIcon({
  state,
  status,
  size = 14,
  className,
}: {
  state: ForgeCiState;
  status?: ForgeCiStatus;
  size?: number;
  className?: string;
}) {
  const Icon =
    state === "running" && status
      ? status === "running"
        ? LoaderCircle
        : Clock
      : ciStateIcons[state];
  return (
    <Icon
      size={size}
      aria-hidden="true"
      className={cn(
        "shrink-0",
        ciStateClasses[state],
        status === "running" && "motion-safe:animate-spin",
        className,
      )}
      data-iori-ci-state={state}
    />
  );
}
