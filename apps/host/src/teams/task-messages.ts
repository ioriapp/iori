import { createReadStream } from "node:fs";
import { extname } from "node:path";
import {
  MAX_LIST_COUNT,
  childHandoffText,
  type ChildHandoffInput,
  type TaskContentData,
  type TaskMessageEvent,
} from "@iori/protocol";
import { MIME_BY_EXTENSION } from "../files-reading.ts";
import type { HostStore } from "../store.ts";
import type { TeamCommand, UploadedAttachmentRef } from "./commands.ts";
import type { CommandResult } from "./local-command.ts";
import type { NewEventFile } from "./events-store.ts";
import type { TeamChild } from "./records.ts";

export function messageFiles(
  body: string,
  attachments: UploadedAttachmentRef[] = [],
): NewEventFile[] {
  return [
    { role: "message", data: body },
    ...attachments.map(({ name, title, tempPath }): NewEventFile => ({
      name,
      title,
      role: "attachment",
      // Open each upload only when the previous file is committed to staging.
      data: (async function* () {
        yield* createReadStream(tempPath) as AsyncIterable<Buffer>;
      })(),
    })),
  ];
}

export function predecessor(child: TeamChild): ChildHandoffInput["previous"] {
  const { candidate, state, failure, stoppedBy, decision, reason } = child;
  const identity = {
    cli: candidate?.cliName ?? candidate?.cli ?? "unknown CLI",
    model: candidate?.model,
  };
  if (child.cliError)
    return { ...identity, failure: failure ?? "CLI reported a failure." };
  if (state === "finished")
    return {
      ...identity,
      outcome: { state, decision: decision!, reason: reason! },
    };
  return { ...identity, outcome: { state, failure, stoppedBy } };
}

export async function deliveryMessage(
  store: HostStore,
  taskId: string,
  eventId: string,
) {
  const { text, attachments } = await store.originalMessage(taskId, eventId);
  const index = attachments.map(
    (a) =>
      `${JSON.stringify(a.title ?? a.name)}: iori read --attachment ${a.attachmentId}`,
  );
  return { eventId, text: [text, ...index].join("\n\n") };
}

export async function assignmentText(
  store: HostStore,
  child: TeamChild,
  previous: TeamChild | undefined,
  pending: string[],
) {
  const taskId = child.task;
  const ref = (file: string) => {
    const result = store.messageReference(taskId, file);
    if (!result) throw new Error("Message unavailable.");
    return result;
  };
  const message = (eventId: string) => deliveryMessage(store, taskId, eventId);
  const request = await message(ref(child.requestFile).eventId);
  const updates: NonNullable<ChildHandoffInput["updates"]>[number][] = [];
  const files = new Set(pending);
  if (previous && child.latestAnswerFile) files.add(child.latestAnswerFile);
  for (const event of [...files].map(ref).sort((a, b) => a.seq - b.seq)) {
    if (event.eventId === request.eventId) continue;
    const { replyToEventId } = event;
    const kind =
      event.kind === "delegated" || event.kind === "handoff"
        ? "request"
        : event.kind;
    if (kind !== "request" && kind !== "revise" && kind !== "answer") continue;
    updates.push({
      kind,
      ...(await message(event.eventId)),
      question: replyToEventId ? await message(replyToEventId) : undefined,
    });
  }
  if (!previous)
    return [
      "Parent request",
      `Message ${request.eventId}`,
      request.text,
      ...updates.map((m) => `Parent ${m.kind} ${m.eventId}\n\n${m.text}`),
    ].join("\n\n");
  const report = child.latestReportFile;
  return childHandoffText({
    request,
    updates,
    previous: {
      ...(child.previousWorker ?? predecessor(previous)),
      worktree: previous.worktreeRemoved
        ? null
        : previous.cwd
          ? { path: previous.cwd, same: previous.cwd === child.cwd }
          : undefined,
    },
    latestReport: report ? await message(ref(report).eventId) : undefined,
    ...store.taskMessageCounts(taskId),
  });
}

type ReadCommand = Extract<TeamCommand, { kind: "read" }>;

function visibleEvents(store: HostStore, child: TeamChild, asChild: boolean) {
  const page = store.queryTaskEvents(child.task);
  const events = [...page.events, ...page.undatedEvents].sort(
    (a, b) => a.seq - b.seq,
  );
  if (page.orchestratorConversationId !== child.conversation)
    throw new Error("Unknown task.");
  if (!asChild)
    return events.filter(
      (e) => e.childId === child.id || e.recipientChildId === child.id,
    );
  // Walk backwards through the actual handoff edges. A predecessor resumed
  // later cannot see its successors, or add messages to their earlier history.
  const visible: TaskMessageEvent[] = [];
  let owner = child.id;
  for (const event of events.reverse()) {
    if (event.kind === "input" || event.kind === "decision") continue;
    if ((event.recipientChildId ?? event.childId) !== owner) continue;
    visible.push(event);
    if (event.handoffFromChildId) owner = event.handoffFromChildId;
  }
  return visible.reverse();
}

const instruction = (event: TaskMessageEvent) =>
  event.sender === "orchestrator" &&
  event.kind !== "decision" &&
  event.kind !== "input";

export async function readMessages(
  store: HostStore,
  child: TeamChild,
  command: ReadCommand,
  asChild: boolean,
  deliveryDirectory?: string,
): Promise<CommandResult> {
  const events = visibleEvents(store, child, asChild);
  const result = (data: unknown, text = JSON.stringify(data, null, 2)) => ({
    ok: true,
    data,
    text,
  });
  const taskId = child.task;
  const prefix = asChild ? "iori read" : `iori read ${child.id}`;
  const more = (data: TaskContentData, selector: string) => {
    const lines = data.truncated
      ? ["One line exceeds the size limit and was truncated."]
      : [];
    if (
      data.hasMore &&
      data.endLine !== undefined &&
      data.totalLines !== undefined &&
      data.endLine < data.totalLines
    )
      lines.push(
        `More: ${prefix} ${selector} --lines ${data.endLine + 1}-${data.totalLines}`,
      );
    return lines;
  };
  const mode = command.mode;
  if (
    mode === "all" ||
    (!asChild && mode === "default" && command.jsonRequested !== false)
  ) {
    const unavailable: { eventId?: string; status: string }[] = [];
    const legacy = async (
      kind: "report" | "question" | "message",
      files: string[],
    ) => {
      const ids = asChild
        ? events
            .filter((e) =>
              kind === "message"
                ? ["answer", "request", "revise"].includes(e.kind)
                : e.kind === kind,
            )
            .map((e) => e.eventId)
        : files.map((file) => store.messageReference(taskId, file)?.eventId);
      return Promise.all(
        ids.map(async (eventId) => {
          if (eventId)
            try {
              return (await store.originalMessage(taskId, eventId)).text;
            } catch {
              /* Preserve the original position. */
            }
          unavailable.push({ eventId, status: "missing" });
          return null;
        }),
      );
    };
    return result({
      child: child.id,
      reports: await legacy("report", child.reportFiles),
      questions: await legacy("question", child.questionFiles),
      messages: await legacy("message", child.messageFiles ?? []),
      ...(unavailable.length ? { incomplete: true, unavailable } : {}),
    });
  }
  const scope = {
    schemaVersion: 1,
    scope: asChild ? "task" : "child",
    child: child.id,
    task: taskId,
  };
  const requireEvent = (id?: string) => {
    const event = events.find((e) => e.eventId === id);
    if (!event) throw new Error("Unknown task message.");
    return event;
  };
  if (mode === "message" || mode === "attachment") {
    const event =
      mode === "message"
        ? requireEvent(command.messageId)
        : events.find((e) =>
            e.attachments.some((a) => a.attachmentId === command.attachmentId),
          );
    if (!event) throw new Error("Unknown task attachment.");
    const data = await store.readTaskContent(
      taskId,
      {
        eventId: event.eventId,
        attachmentId: command.attachmentId,
        startLine: command.lines?.start,
        endLine: command.lines?.end,
      },
      deliveryDirectory,
    );
    const content = {
      ...scope,
      eventId: event.eventId,
      attachmentId: command.attachmentId,
      ...data,
      ...(mode === "message" ? { attachments: event.attachments } : {}),
    };
    if (data.path) {
      const attachment = event.attachments.find(
        (a) => a.attachmentId === command.attachmentId,
      )!;
      const mimeType =
        attachment.mimeType ??
        MIME_BY_EXTENSION[extname(attachment.name).toLowerCase()] ??
        "application/octet-stream";
      return result(
        { ...content, mimeType },
        `${JSON.stringify(attachment.name)} (${mimeType}, ${attachment.byteLength} bytes)\n${data.path}`,
      );
    }
    const selector = `--${mode} ${command.attachmentId ?? event.eventId}`;
    return result(
      content,
      [data.text ?? data.status, ...more(data, selector)].join("\n"),
    );
  }
  if (mode === "list" || mode === "after") {
    const before = command.before ? requireEvent(command.before).seq : Infinity;
    const after = mode === "after" ? requireEvent(command.after).seq : 0;
    const matches = events.filter(
      (e) =>
        e.seq < before &&
        e.seq > after &&
        (!command.instructionsOnly || instruction(e)),
    );
    if (mode === "list") matches.reverse();
    const page = matches.slice(0, MAX_LIST_COUNT);
    const hasMore = matches.length > page.length;
    const cursor = hasMore ? page.at(-1)?.eventId : undefined;
    return result({
      ...scope,
      events: page.filter((e) => e.at !== undefined),
      undatedEvents: page.filter((e) => e.at === undefined),
      hasMore,
      nextBefore: mode === "list" ? cursor : undefined,
      nextAfter: mode === "after" ? cursor : undefined,
      lastEventId: events.at(-1)?.eventId,
    });
  }
  const latest = events.findLast((e) =>
    asChild ? instruction(e) : e.sender === "child",
  );
  const content = latest
    ? await store.readTaskContent(taskId, { eventId: latest.eventId })
    : undefined;
  const answered = new Set(events.map((e) => e.replyToEventId));
  const unansweredQuestions = events
    .filter((e) => e.kind === "question" && !answered.has(e.eventId))
    .map(({ eventId, preview }) => ({ eventId, preview }));
  const pending =
    !asChild && (events.findLast(instruction)?.seq ?? 0) > (latest?.seq ?? 0);
  const attachments = latest?.attachments ?? [];
  const text = [
    ...(pending ? ["Waiting for a report on the latest request."] : []),
    latest
      ? `${latest.kind} ${latest.eventId}\n${content?.text ?? content?.status}`
      : "No messages.",
    ...(content && latest ? more(content, `--message ${latest.eventId}`) : []),
    ...attachments.map(
      (a) =>
        `Attachment ${a.attachmentId}: ${a.title ?? a.name} (${a.byteLength} bytes, ${a.contentStatus})`,
    ),
    `Unanswered questions: ${unansweredQuestions.length}`,
    ...unansweredQuestions.map((q) => `${q.eventId}: ${q.preview}`),
    `${prefix} --list | --message ID | --attachment ID | --all`,
  ].join("\n");
  return result(
    {
      ...scope,
      latest: latest ? { ...latest, ...content } : null,
      attachments,
      unansweredQuestions,
      pending,
      latestReportId: events.findLast((e) => e.kind === "report")?.eventId,
      hasMore: events.length > 1 || !!content?.hasMore,
    },
    text,
  );
}
