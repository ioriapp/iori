import type {
  RequestParamsByMethod,
  ResultByMethod,
  TaskEventsData,
  TaskHistoryData,
  TaskMessageEvent,
  TaskParticipant,
  TaskContentData,
} from "@iori/protocol";
import type { HostResponse } from "../../connection.ts";

export type Translate = (key: string) => string;
export type Target = {
  host: string;
  taskId: string;
  childId?: string;
  title: string;
  parentTerminalId?: string;
  language: string;
};
export type HistoryRequest = <
  M extends
    | "teams.task.history"
    | "teams.task.events"
    | "teams.task.content"
    | "teams.task.search",
>(
  method: M,
  params: RequestParamsByMethod[M],
  signal?: AbortSignal,
) => Promise<HostResponse<ResultByMethod[M]>>;
type HistoryEntry = TaskMessageEvent & Pick<TaskParticipant, "decision">;
export type HistoryData = {
  task: Partial<TaskEventsData["task"]>;
  entries: HistoryEntry[];
  participants: TaskParticipant[];
  parentTerminalId?: string;
  finalScreenChildId?: string;
  legacyBodies?: Map<string, string>;
};
export function unsupported(error: { code: string; message?: string }) {
  return (
    error.code === "unknown_method" ||
    (error.code === "invalid_request" &&
      (!error.message ||
        /(?:unsupported|unknown) (?:request )?method/i.test(error.message)))
  );
}
export function resultOf<T>(response: HostResponse<T>): T {
  if (!response) throw new Error("Disconnected");
  if (!response.ok) throw new Error(response.error.code);
  return response.result;
}
export function errorKey(error: unknown, fallback = "Could not load.") {
  if (error instanceof Error) {
    if (
      error.message === "permission_denied" ||
      error.message === "not_registered"
    )
      return "Permission denied";
    if (error.message === "Disconnected") return "Not connected to this Host.";
  }
  return fallback;
}
function legacyHistory(data: TaskHistoryData, childId?: string): HistoryData {
  const legacyBodies = new Map<string, string>();
  const participants: TaskParticipant[] = [];
  const task: HistoryData["task"] = {};
  const entries = data.events.map<HistoryEntry>((event, seq) => {
    const eventId = String(seq);
    const decision = event.kind === "Accepted" || event.kind === "Rejected";
    if (decision) {
      task.decision = event.kind === "Accepted" ? "accept" : "reject";
      task.reason = event.body;
      task.decidedAt = event.at;
    }
    if (!participants.some((p) => p.childId === event.child)) {
      participants.push({
        childId: event.child,
        order: participants.length + 1,
        roleName: event.role,
        candidate: event.candidate,
        state: "finished",
        hasFinalScreen: false,
        isLiveTerminal: false,
      });
    }
    if (event.body !== undefined) legacyBodies.set(eventId, event.body);
    return {
      eventId,
      seq,
      at: event.at,
      childId: event.child,
      decision: decision ? task.decision : undefined,
      kind: decision
        ? "decision"
        : event.kind === "Delegated"
          ? "delegated"
          : event.kind === "Revise"
            ? "revise"
            : event.kind === "Handoff"
              ? "handoff"
              : "input",
      sender: "orchestrator",
      candidate: event.candidate,
      difficulty: event.difficulty,
      preview: event.body?.split("\n", 1)[0] ?? "",
      contentStatus: event.body === undefined ? "unrecorded" : "available",
      attachments: [],
    };
  });
  const last = childId
    ? participants.find((p) => p.childId === childId)
    : participants.at(-1);
  if (last && data.childTerminalId) {
    last.terminalId = data.childTerminalId;
    last.isLiveTerminal = !data.childScreenArchived;
    last.hasFinalScreen = !!data.childScreenArchived;
  }
  return {
    task,
    entries,
    participants,
    legacyBodies,
    parentTerminalId: data.parentTerminalId,
    finalScreenChildId: last?.childId,
  };
}
export async function loadHistory(
  request: HistoryRequest,
  { taskId, childId, parentTerminalId }: Target,
  signal: AbortSignal,
): Promise<HistoryData> {
  const params = { taskId, ...(childId ? { childId } : {}) };
  const response = await request("teams.task.events", params, signal);
  if (response && !response.ok && unsupported(response.error)) {
    return legacyHistory(
      resultOf(await request("teams.task.history", params, signal)),
      childId,
    );
  }
  const data = resultOf(response);
  // The first selection is the earliest delegation, even with a paged index.
  const pages = [data];
  let page = data;
  while (page.hasMore && page.nextBeforeSeq !== undefined) {
    page = resultOf(
      await request(
        "teams.task.events",
        { ...params, beforeSeq: page.nextBeforeSeq },
        signal,
      ),
    );
    pages.push(page);
  }
  const ordered = pages.reverse();
  const dated = ordered
    .flatMap((item) => item.events)
    .sort((a, b) => a.seq - b.seq);
  const undated = ordered.flatMap((item) => item.undatedEvents);
  const entries = Array.from(
    new Map([...dated, ...undated].map((e) => [e.eventId, e])).values(),
  );
  const decisions = new Map(
    data.participants.map((p) => [p.childId, p.decision]),
  );
  return {
    task: data.task,
    entries: entries.map((entry) =>
      entry.kind === "decision"
        ? { ...entry, decision: decisions.get(entry.childId) }
        : entry,
    ),
    participants: data.participants,
    finalScreenChildId:
      data.finalScreenChildId ?? childId ?? data.participants.at(-1)?.childId,
    parentTerminalId: data.orchestratorAvailable ? parentTerminalId : undefined,
  };
}

const kinds = {
  delegated: "Delegated",
  handoff: "Handoff",
  question: "Question",
  answer: "Answer",
  request: "Additional request",
  report: "Report",
  revise: "Revise",
  input: "Input",
  decision: "Decision",
};
export function kindLabel(entry: TaskMessageEvent, t: Translate) {
  return t(kinds[entry.kind]);
}
export function pendingLabel(entry: TaskMessageEvent, t: Translate) {
  if (entry.parentNoticePending) return t("Orchestrator notification pending");
  if (entry.deliveryStatus === "pending") return t("Pending delivery");
  if (entry.deliveryStatus === "cancelled") return t("Cancelled");
}
export function agentName(person: TaskParticipant | undefined, t: Translate) {
  const name = person?.roleName || t("Agent");
  return person?.candidate
    ? t("{role} ({order})")
        .replace("{order}", String(person.order))
        .replace("{role}", () => name)
    : name;
}
export function statusKey(
  status: Exclude<TaskContentData["status"], "ok">,
  attachment: boolean,
) {
  switch (status) {
    case "binary":
      return "Binary file";
    case "missing":
      return attachment ? "Attachment not found" : "Message not found";
    case "unrecorded":
      return "No message body was recorded.";
    case "deleted":
      return attachment ? "Attachment deleted" : "Message deleted";
  }
}

export type ContentTarget = Pick<
  RequestParamsByMethod["teams.task.content"],
  "taskId" | "eventId" | "attachmentId" | "section"
>;
export function hasMore(page: TaskContentData) {
  return (
    page.status === "ok" &&
    page.endLine !== undefined &&
    (page.totalLines === undefined
      ? !!page.hasMore && !page.truncated
      : page.endLine < page.totalLines)
  );
}
// No character offset is available for a truncated single line.
export async function readThrough(
  request: HistoryRequest,
  target: ContentTarget,
  signal: AbortSignal,
  previous?: TaskContentData,
  through?: number,
) {
  let page = previous;
  const parts = page ? [page.text ?? ""] : [];
  let truncated = !!page?.truncated;
  do {
    const startLine = page?.endLine === undefined ? 1 : page.endLine + 1;
    page = resultOf(
      await request("teams.task.content", { ...target, startLine }, signal),
    );
    if (page.status !== "ok") return page;
    if (page.endLine !== undefined && page.endLine < startLine && page.hasMore)
      throw new Error();
    parts.push(page.text ?? "");
    truncated ||= !!page.truncated;
  } while (through !== undefined && hasMore(page) && page.endLine! < through);
  return { ...page, text: parts.join("\n"), truncated };
}
