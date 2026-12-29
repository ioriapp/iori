import type { Automation, AutomationList, AutomationRun } from "@iori/protocol";

export type AutomationDraft = {
  draft: Automation;
  onceInput: string;
  saved?: Automation;
};

export type WebhookScope = "lan" | "local";

export type HistoryState = {
  runs: AutomationRun[];
  before?: string;
  expanded?: boolean;
} & (
  | { status: "idle" | "loading" | "ready" }
  | { status: "error"; message: string; retryBefore?: string }
);

export function editableAutomation(
  value: AutomationList["automations"][number],
): Automation {
  const {
    busy: _busy,
    lastRun: _lastRun,
    issueError: _issueError,
    webhookToken: _webhookToken,
    ...automation
  } = value;
  return automation;
}

export const SAVE_ERRORS = new Map<string, keyof Automation | "any">([
  ["Enter a name.", "name"],
  ["Enter instructions.", "instruction"],
  ["Choose a folder.", "cwd"],
  ["Choose a CLI.", "target"],
  ["Choose a team.", "target"],
  ["Choose a future date and time.", "schedule"],
  ["Folder not found.", "cwd"],
  ["Choose a folder in a Git repository.", "cwd"],
  ["Label", "issue"],
  ["Time", "schedule"],
  ["Could not save the automation. Check its fields and retry.", "any"],
]);

export function missingFieldError(draft: Automation): string | undefined {
  if (!draft.name.trim()) return "Enter a name.";
  if (!draft.instruction.trim()) return "Enter instructions.";
  if (!draft.cwd.trim()) return "Choose a folder.";
  if (draft.target.kind === "cli" && !draft.target.candidate.cli.trim())
    return "Choose a CLI.";
  if (draft.target.kind === "team" && !draft.target.teamId.trim())
    return "Choose a team.";
  if (
    (draft.schedule.kind === "daily" || draft.schedule.kind === "weekly") &&
    !draft.schedule.time
  )
    return "Time";
  if (draft.issue && !draft.issue.label.trim()) return "Label";
  return undefined;
}

export function formatRunReason(
  value: AutomationRun,
  t: (key: string) => string,
): string {
  if (value.setupFailure) {
    const { exitCode } = value.setupFailure;
    return exitCode === undefined
      ? t("Setup command was interrupted")
      : t("Setup command failed (exit {code})").replace(
          "{code}",
          String(exitCode),
        );
  }
  return value.launchError
    ? t(value.launchError)
    : value.reason === "busy"
      ? t("Skipped: previous conversation is working")
      : value.reason === "offline"
        ? t("Skipped: Host was stopped or asleep")
        : value.reason === "disabled"
          ? t("Skipped: automation was disabled")
          : "";
}
