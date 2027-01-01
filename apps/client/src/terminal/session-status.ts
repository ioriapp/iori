import type {
  CliStatus,
  TerminalRunCommand,
  TerminalSummary,
} from "@iori/protocol";
import type { AgentStatus } from "../components/StatusDot.tsx";

export type SessionStatus =
  | "approval"
  | "question"
  | "failed"
  | "stalled"
  | "unread"
  | "done"
  | "running"
  | "idle"
  | "stopped";

export const statusPresentation: Record<
  SessionStatus,
  { dot: AgentStatus; wordKey: string; toneClass: string }
> = {
  approval: {
    dot: "waiting",
    wordKey: "Approval",
    toneClass: "text-status-waiting-text",
  },
  question: {
    dot: "waiting",
    wordKey: "Question",
    toneClass: "text-status-waiting-text",
  },
  failed: {
    dot: "failed",
    wordKey: "Failed",
    toneClass: "text-status-failed-text",
  },
  stalled: {
    dot: "waiting",
    wordKey: "Not responding",
    toneClass: "text-status-waiting-text",
  },
  unread: {
    dot: "unread",
    wordKey: "Unread",
    toneClass: "text-foreground",
  },
  done: { dot: "done", wordKey: "Done", toneClass: "text-muted-foreground" },
  running: {
    dot: "active",
    wordKey: "Running",
    toneClass: "text-status-running-text",
  },
  idle: { dot: "stopped", wordKey: "Idle", toneClass: "text-muted-foreground" },
  stopped: {
    dot: "stopped",
    wordKey: "Stopped",
    toneClass: "text-muted-foreground",
  },
};

export function isStalledCliStatus(
  status?: CliStatus,
): status is CliStatus & { state: "active"; stalledSince: number } {
  return status?.state === "active" && status.stalledSince !== undefined;
}

export function commandStatus(command: TerminalRunCommand): SessionStatus {
  if (command.state === "running") return "running";
  if (command.exitCode === undefined) return "stopped";
  return command.exitCode === 0 ? "done" : "failed";
}

export function cliSessionStatus(status: CliStatus): SessionStatus {
  if (isStalledCliStatus(status)) return "stalled";
  if (status.state === "waiting")
    return status.attention?.kind === "question" ? "question" : "approval";
  if (status.state === "done")
    return status.outcome === "failure" || status.failure ? "failed" : "unread";
  return status.state === "active" ? "running" : status.state;
}

export function sessionStatus(session: TerminalSummary): SessionStatus {
  if (session.runCommand) return commandStatus(session.runCommand);
  if (session.state === "error" || session.setup?.state === "failed")
    return "failed";
  if (session.state === "exited" || session.cliResumePending) return "stopped";
  if (session.cliStatus) return cliSessionStatus(session.cliStatus);
  if (session.setup?.state === "running" || session.state === "running")
    return "running";
  return "idle";
}
