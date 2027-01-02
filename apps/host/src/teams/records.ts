import {
  normalizeCandidateOptions,
  sameCandidateOptions,
} from "@iori/protocol";
import type {
  ChildHandoffInput,
  Candidate,
  Difficulty,
  Role,
  Changes,
  TokenUsage,
  ConversationPlan,
} from "@iori/protocol";
export type AssignedCandidate = {
  id: string;
  cli: string;
  cliName?: string;
  model?: string;
  effort?: string;
  serviceTier?: string;
  options?: Record<string, string>;
  permission?: string;
  sandbox?: string;
  tools?: string[];
};
export function assignedCandidate(candidate: Candidate): AssignedCandidate {
  const options = normalizeCandidateOptions(candidate.options);
  return {
    id: candidate.id,
    ...(options ? { options } : {}),
    cli: candidate.cli,
    ...(candidate.cliName ? { cliName: candidate.cliName } : {}),
    ...(candidate.model ? { model: candidate.model } : {}),
    ...(candidate.effort ? { effort: candidate.effort } : {}),
    ...(candidate.serviceTier ? { serviceTier: candidate.serviceTier } : {}),
    ...(candidate.permission ? { permission: candidate.permission } : {}),
    ...(candidate.sandbox ? { sandbox: candidate.sandbox } : {}),
    ...(candidate.tools.length ? { tools: candidate.tools } : {}),
  };
}
/** The same candidate row with the same launch settings. */
export function sameAssignment(
  a: AssignedCandidate,
  b: AssignedCandidate,
): boolean {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => {
    if (key === "cliName") return true;
    if (key === "options") return sameCandidateOptions(a.options, b.options);
    if (key === "serviceTier")
      return (a.serviceTier ?? "") === (b.serviceTier ?? "");
    return (
      JSON.stringify(a[key as keyof AssignedCandidate]) ===
      JSON.stringify(b[key as keyof AssignedCandidate])
    );
  });
}
export function launchCandidate(candidate: AssignedCandidate): Candidate {
  return {
    ...candidate,
    model: candidate.model ?? "",
    tools: candidate.tools ?? [],
    minimum: "",
  };
}
export interface TeamConversation {
  id: string;
  terminalId: string;
  startedAt?: number;
  previousParentTerminalId?: string;
  /** Set only when the parent conversation is explicitly closed. */
  closedAt?: number;
  closedReason?: string;
  migrationGraceStartAt?: number;
  /** The first parent uses the conversation ID. Each successor has its own route. */
  parentRouteId?: string;
  teamId: string;
  teamVersion: number;
  cwd: string;
  parent: Candidate;
  instructionFile: string;
  teamName?: string;
  plan?: ConversationPlan;
  lastActiveAt?: number;
}
export interface TeamTask {
  id: string;
  currentChild?: string;
  conversation: string;
  roleId: string;
  difficulty: Difficulty;
  plan?: number;
  decidedAt?: number;
  revisions: {
    child: string;
    candidate?: AssignedCandidate;
    at: number;
    file?: string;
  }[];
  questions: number;
  decision?: "accept" | "reject";
  reason?: string;
  elapsedMs?: number;
  changes?: Changes;
}
export interface TeamChild {
  id: string;
  task: string;
  conversation: string;
  title: string;
  roleId: string;
  roleName?: string;
  difficulty: Difficulty;
  resumeFile?: string;
  // Continued with --skip-candidate: while this child waits for a candidate,
  // every assignment already made in the task is skipped.
  skipCandidate?: boolean;
  messageFiles?: string[];
  pendingMessageFiles?: string[];
  pendingDeliveryIds?: Record<string, string>;
  inputs?: { at: number; body: string }[];
  parentNoticePending?: boolean;
  parentNoticeDeliveryId?: string;
  // Legacy pending notices may already have been written to the parent.
  parentNoticeNeedsResume?: boolean;
  parentCandidateNoticeSent?: boolean;
  // Startup idle is not a response; every delivered request waits for activity.
  parentResponse?: "pending" | "active" | "unreported";
  role?: Role;
  teamVersion?: number;
  candidate?: AssignedCandidate;
  terminalId?: string;
  cwd?: string;
  baseCommit?: string;
  /** HEAD when last measured, if it moved from baseCommit. */
  headCommit?: string;
  worktree: string;
  repository?: {
    mainPath: string;
    commonDir: string;
    name: string;
    external: boolean;
  };
  branch?: string;
  pendingWorktree?: { path: string; branch: string };
  createdWorktree?: string;
  createdBranch?: string;
  worktreeRemoved?: boolean;
  decision?: "accept" | "reject";
  reason?: string;
  changes?: Changes;
  requestFile: string;
  instructionFile?: string;
  reportFiles: string[];
  questionFiles: string[];
  state:
    | "waiting"
    | "running"
    | "reported"
    | "question"
    | "stopped"
    | "failed"
    | "finished";
  waiting?: "capacity" | "candidates";
  notified?: boolean;
  stoppedBy?: "parent" | "user" | "host_restart" | "parent_exit";
  failure?: string;
  // The failure came from the CLI, not setup or exit: new children of this
  // task skip this assignment. Recovery clears it together with failure.
  cliError?: boolean;
  // Keep only the predecessor and selected original references across restarts.
  handoffFrom?: string;
  previousWorker?: ChildHandoffInput["previous"];
  latestAnswerFile?: string;
  latestReportFile?: string;
  assignmentEventId?: string;
  assignmentFiles?: string[];
  firstStartedAt?: number;
  endedAt?: number;
  reportedAt?: number;
  questionedAt?: number;
  decidedAt?: number;
  tokens?: TokenUsage;
  waitingReasons?: import("@iori/protocol").CandidateWaitingReason[];
  capacityReasons?: import("@iori/protocol").CapacityWaitingReason[];
  createdAt: number;
  startedAt?: number;
  elapsedMs?: number;
  workMs?: number;
  elapsedUnavailable?: boolean;
  userInput?: boolean;
  quotedReports?: string[];
}
