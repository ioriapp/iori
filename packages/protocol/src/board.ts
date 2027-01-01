import type { ChildSummary, Difficulty } from "./teams.ts";
import type { CliSummary, CliUsage, UsageWindowSelection } from "./cli.ts";
import type { TerminalSummary } from "./terminal.ts";

export type Changes = { added?: number; removed?: number; files?: number };
export type TokenUsage = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
  reasoning?: number;
};
export type RecordedCandidate = {
  cli: string;
  cliName?: string;
  model?: string;
  effort?: string;
  serviceTier?: string;
  options?: Record<string, string>;
};
export type PlanTask = {
  number: number;
  title: string;
  state: "pending" | "in_progress" | "done" | "cancelled";
  checkpoint?: string;
  reason?: string;
  added: boolean;
  updatedAt: number;
};
export type PlanActivity = {
  at: number;
  kind: "goal" | "add" | "update" | "cancel";
  request: boolean;
  /** Host changed the plan itself (a delegated task started); absent means the parent. */
  by?: "host";
  task?: number;
  /** Goal text or the original text of an older activity entry. */
  text?: string;
  previousGoal?: string;
  title?: string;
  state?: PlanTask["state"];
  checkpoint?: string;
  reason?: string;
};
export type ConversationPlan = {
  goal?: string;
  updatedAt?: number;
  tasks: PlanTask[];
  activity: PlanActivity[];
};
export type CandidateWaitingReason = {
  reason:
    "not_installed" | "usage" | "failed" | "role_removed" | "no_candidates";
  cli?: string;
  minimum?: string;
  cliName?: string;
  usageCli?: string;
  usageCliName?: string;
  usageWindow?: UsageWindowSelection;
};
export type BoardAgent = ChildSummary & {
  roleId: string;
  difficulty?: Difficulty;
  task: string;
  plan?: number;
  createdAt: number;
  firstStartedAt?: number;
  endedAt?: number;
  reportedAt?: number;
  questionedAt?: number;
  changes?: Changes;
  tokens?: TokenUsage;
  effort?: string;
  revisions: number;
  waitingReasons?: CandidateWaitingReason[];
};
export type BoardConversation = {
  id: string;
  terminalId: string;
  teamId: string;
  name?: string;
  /** Matches teamConversationStartedAt even after a parent handoff. */
  createdAt: number;
  lastActiveAt?: number;
  plan?: ConversationPlan;
};
/** Lightweight home list; excludes plans, diffs, tokens and usage readings. */
export type BoardSummary = {
  createdAt: number;
  cwd: string;
  conversation: string;
  terminalId: string;
  hasActive: boolean;
  lastActivityAt: number;
  children: Pick<
    ChildSummary,
    "state" | "cliStatus" | "waiting" | "stoppedBy"
  >[];
};
export type BoardData = {
  defaultConversation?: string;
  conversations: BoardConversation[];
  agents: BoardAgent[];
  roles: {
    conversation: string;
    name: string;
    limit: string;
    used: number;
    waiting: number;
  }[];
  usage: { cli: string; name: string; usage: CliUsage }[];
};
export type RecordAgent = {
  id: string;
  role?: string;
  candidate?: RecordedCandidate;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  elapsedMs?: number;
  workMs?: number;
  tokens?: TokenUsage;
  changes?: Changes;
  terminalId?: string;
  revisions: number;
  teamVersion?: number;
};
export type TaskRecord = {
  id: string;
  conversation: string;
  parentTerminalId?: string;
  title: string;
  teamId: string;
  team?: string;
  version: number;
  role?: string;
  difficulty: Difficulty;
  plan?: number;
  createdAt: number;
  decision?: "accept" | "reject";
  reason?: string;
  decidedAt?: number;
  revisions: number;
  elapsedMs?: number;
  changes?: Changes;
  agents: RecordAgent[];
};
export type RecordsFilter = {
  startAt?: number;
  endAt?: number;
  days?: 7 | 30 | 90;
  teamId?: string;
  version?: number;
  difficulty?: Difficulty;
};
export type RecordsData = {
  tasks: TaskRecord[];
  roleNames: string[];
  teams: { id: string; name?: string; versions: number[] }[];
};
export type TaskHistoryEvent = {
  at: number;
  kind: "Delegated" | "Revise" | "Handoff" | "Accepted" | "Rejected" | "Input";
  child: string;
  role?: string;
  candidate?: RecordedCandidate;
  difficulty?: Difficulty;
  body?: string;
};
export type TaskHistoryData = {
  events: TaskHistoryEvent[];
  childTerminalId?: string;
  childScreenArchived?: boolean;
  parentTerminalId?: string;
};

type TaskDecision = Pick<TaskRecord, "decision" | "reason" | "decidedAt">;
export type TaskParticipant = TaskDecision & {
  childId: string;
  /** One-based assignment order within this task. */
  order: number;
  roleName?: string;
  candidate?: RecordedCandidate;
  state: ChildSummary["state"];
  terminalId?: string;
  terminalState?: TerminalSummary["state"];
  hasFinalScreen: boolean;
  isLiveTerminal: boolean;
  stoppedBy?: ChildSummary["stoppedBy"];
  failure?: string;
  cli?: CliSummary;
  workMs?: number;
  tokens?: TokenUsage;
  changes?: Changes;
};

export type TaskAttachmentMeta = {
  attachmentId: string;
  name: string;
  title?: string;
  mimeType?: string;
  lineCount?: number;
  byteLength: number;
  isText: boolean;
  contentStatus: "available" | "deleted" | "missing";
};

export type TaskMessageEvent = {
  eventId: string;
  seq: number;
  at?: number;
  childId: string;
  kind:
    | "delegated"
    | "handoff"
    | "question"
    | "answer"
    | "request"
    | "report"
    | "revise"
    | "input"
    | "decision";
  sender: "orchestrator" | "child";
  recipientChildId?: string;
  replyToEventId?: string;
  handoffFromChildId?: string;
  candidate?: RecordedCandidate;
  difficulty?: Difficulty;
  /** First heading or opening line. Empty after deletion. */
  preview: string;
  lineCount?: number;
  byteLength?: number;
  contentStatus: TaskAttachmentMeta["contentStatus"] | "unrecorded";
  hasQuotedSection?: boolean;
  deliveryStatus?: "pending" | "delivered" | "cancelled" | "unknown";
  parentNoticePending?: boolean;
  attachments: TaskAttachmentMeta[];
};

export type TaskEventsData = {
  task: TaskDecision &
    Pick<TaskRecord, "id" | "plan" | "title"> & {
      roleName?: string;
      difficulty?: Difficulty;
      status: ChildSummary["state"];
    };
  participants: TaskParticipant[];
  events: TaskMessageEvent[];
  /** Preserve the original order per participant when timestamps are unknown. */
  undatedEvents: TaskMessageEvent[];
  hasMore: boolean;
  nextBeforeSeq?: number;
  revision: number;
  orchestratorConversationId?: string;
  orchestratorAvailable: boolean;
  /** Board selects a participant. Records defaults to the last assignee. */
  finalScreenChildId?: string;
};

export type TaskContentData = {
  status: "ok" | "deleted" | "missing" | "unrecorded" | "binary";
  text?: string;
  totalLines?: number;
  byteLength?: number;
  startLine?: number;
  endLine?: number;
  hasMore?: boolean;
  truncated?: boolean;
  name?: string;
  title?: string;
  isText?: boolean;
  quotedMeta?: {
    lineCount?: number;
    byteLength?: number;
    contentStatus: TaskAttachmentMeta["contentStatus"];
  };
};

export type TaskAttachmentImageData = {
  status: "ok" | "deleted" | "missing" | "unsupported";
  mimeType?: string;
  byteLength?: number;
  bytesBase64?: string;
  nextOffset?: number;
  eof?: boolean;
};

export type TaskContentSearchData = {
  status: TaskContentData["status"];
  matches: { line: number; column: number; length: number; preview: string }[];
  total: number;
  truncated: boolean;
};
