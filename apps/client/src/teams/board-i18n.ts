import type { ChildSummary, Difficulty, PlanActivity } from "@iori/protocol";
import { translator } from "../i18n.ts";

export function boardTranslator(t: (key: string) => string, language: string) {
  return language.toLowerCase().startsWith("ja") ? t : translator(language);
}

export function difficultyKey(difficulty: Difficulty) {
  return { high: "High", medium: "Medium", low: "Low" }[difficulty];
}

export function endedSummary(
  ended: Pick<ChildSummary, "state">[],
  t: (key: string) => string,
) {
  const finished = ended.filter((item) => item.state === "finished").length;
  const stopped = ended.filter((item) => item.state === "stopped").length;
  return [
    finished > 0 && t("{count} Finished").replace("{count}", String(finished)),
    stopped > 0 && t("{count} Stopped").replace("{count}", String(stopped)),
  ]
    .filter(Boolean)
    .join(t(" · "));
}

// Only localize messages from the Host. CLI output can be arbitrary text.
export function childFailure(
  failure: string | undefined,
  t: (key: string) => string,
) {
  if (!failure) return failure;
  const setup = /^Setup command failed \(exit (-?\d+)\)$/u.exec(failure);
  if (setup)
    return t("Setup command failed (exit {code})").replace("{code}", setup[1]);
  const missing =
    /^Worktree "(.+)" was not found in this repository\. (?:No existing worktrees are available; use new or parent\.|Use one of these worktree folder names: (.+) \(or new \/ parent\)\.)$/u.exec(
      failure,
    );
  if (missing)
    return t(
      missing[2]
        ? 'Worktree "{name}" was not found in this repository. Use one of these worktree folder names: {names} (or new / parent).'
        : 'Worktree "{name}" was not found in this repository. No existing worktrees are available. Use new or parent.',
    ).replace(/\{name\}|\{names\}/gu, (key) =>
      key === "{name}" ? missing[1] : missing[2],
    );
  const ambiguous =
    /^Worktree "(.+)" is ambiguous in this repository\. Matching worktree folder names: (.+)\.$/u.exec(
      failure,
    );
  if (ambiguous)
    return t(
      'Worktree "{name}" is ambiguous in this repository. Matching worktree folder names: {names}.',
    ).replace(/\{name\}|\{names\}/gu, (key) =>
      key === "{name}" ? ambiguous[1] : ambiguous[2],
    );
  switch (failure) {
    case "Setup command was interrupted":
    case "CLI exited without a report.":
    case "CLI reported a failure.":
    case "Could not start child CLI. Check the CLI and team settings.":
    case "Child startup failed.":
    case "Worktree is outside this repository.":
    case "This repository has no commits yet, so a new worktree cannot be created. Use --worktree parent, or make the first commit and try again.":
      return t(failure);
    default:
      return failure;
  }
}

export function compactNumber(value: number) {
  const divisor = value >= 1_000_000 ? 1_000_000 : value >= 1000 ? 1000 : 1;
  return (
    new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(
      value / divisor,
    ) + (divisor === 1_000_000 ? "M" : divisor === 1000 ? "k" : "")
  );
}
export function elapsedTime(value: number) {
  const seconds = Math.max(0, Math.floor(value / 1000));
  return seconds < 60
    ? `${seconds}s`
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m`
      : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}
export function timeOf(at: number, language: string) {
  return new Date(at).toLocaleString(language, {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function clockTimeOf(at: number, language: string) {
  return new Intl.DateTimeFormat(language, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
}

export function activityDateKey(at: number) {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function activityDateLabel(at: number, language: string) {
  return new Intl.DateTimeFormat(language, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(at);
}

export type ActivityEventIconKind =
  | "goal"
  | "add"
  | "cancel"
  | "done"
  | "progress"
  | "started"
  | "reset"
  | "updated";

export type DescribedPlanActivity = {
  icon: ActivityEventIconKind;
  subject?: string;
  label: string;
  body?: string;
  isGoal: boolean;
};

export function describePlanActivity(
  event: PlanActivity,
  t: (key: string) => string,
): DescribedPlanActivity {
  const subject =
    event.task !== undefined
      ? t("Task {number}").replace("{number}", String(event.task))
      : undefined;

  if (event.kind === "goal") {
    return {
      icon: "goal",
      label: event.previousGoal
        ? t("board.activity.goalUpdated")
        : t("board.activity.goalSet"),
      body: event.text,
      isGoal: true,
    };
  }
  if (event.kind === "add") {
    return {
      icon: "add",
      subject,
      label: t("Added"),
      body: event.title,
      isGoal: false,
    };
  }
  if (event.kind === "cancel") {
    return {
      icon: "cancel",
      subject,
      label: t("Cancelled"),
      body: event.reason,
      isGoal: false,
    };
  }
  if (event.state === "done") {
    const body = [event.title, event.checkpoint].filter(Boolean).join(" · ");
    return {
      icon: "done",
      subject,
      label: t("Done"),
      body: body || undefined,
      isGoal: false,
    };
  }
  if (event.state === "cancelled") {
    return {
      icon: "cancel",
      subject,
      label: t("Cancelled"),
      body: event.reason,
      isGoal: false,
    };
  }
  if (event.state === "pending") {
    const body = [event.title, event.checkpoint].filter(Boolean).join(" · ");
    return {
      icon: "reset",
      subject,
      label: t("board.activity.reset"),
      body: body || undefined,
      isGoal: false,
    };
  }
  if (event.checkpoint) {
    const body = [event.title, event.checkpoint].filter(Boolean).join(" · ");
    return {
      icon: "progress",
      subject,
      label: t("board.activity.progressUpdated"),
      body: body || undefined,
      isGoal: false,
    };
  }
  if (event.state === "in_progress" || event.by === "host") {
    return {
      icon: "started",
      subject,
      label: t("board.activity.started"),
      body: event.title,
      isGoal: false,
    };
  }
  return {
    icon: "updated",
    subject,
    label: t("board.activity.updated"),
    body: event.title ?? event.text,
    isGoal: false,
  };
}

export type ActivityDateGroup = {
  key: string;
  at: number;
  items: { event: PlanActivity; sourceIndex: number }[];
};

export function groupActivityByDate(
  activity: readonly PlanActivity[],
): ActivityDateGroup[] {
  const groups: ActivityDateGroup[] = [];
  for (let sourceIndex = 0; sourceIndex < activity.length; sourceIndex += 1) {
    const event = activity[sourceIndex]!;
    const key = activityDateKey(event.at);
    const last = groups.at(-1);
    if (last && last.key === key) {
      last.items.push({ event, sourceIndex });
    } else {
      groups.push({ key, at: event.at, items: [{ event, sourceIndex }] });
    }
  }
  return groups;
}

export function recordMeasurement(
  value: string | undefined,
  measured: number,
  total: number,
  language: string,
  unit: "agent" | "measurement" = "agent",
): string | undefined {
  if (value === undefined) return undefined;
  if (measured === total) return value;
  const t = translator(language);
  return t(
    unit === "agent"
      ? measured === 1
        ? "{value} (1 agent)"
        : "{value} ({count} agents)"
      : measured === 1
        ? "{value} (1 measurement)"
        : "{value} ({count} measurements)",
  )
    .replace("{count}", String(measured))
    .replace("{value}", () => value);
}
