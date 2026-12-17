import type { ChildSummary, Difficulty } from "@iori/protocol";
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
