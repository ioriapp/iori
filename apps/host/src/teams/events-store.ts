import {
  MAX_PAGE_RESPONSE_BYTES,
  MAX_TEXT_RANGE_BYTES,
  ProtocolValidationError,
  type TaskAttachmentImageData,
  type TaskContentData,
  type TaskMessageEvent,
  type TaskContentSearchData,
  type TeamParamsByMethod,
} from "@iori/protocol";
import { randomUUID } from "node:crypto";
import {
  constants,
  lstatSync,
  mkdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { open, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { MIME_BY_EXTENSION } from "../files-reading.ts";
import type { Connection } from "../store/connection.ts";
import {
  type createTeamsRepository,
  createTaskJournal,
  publicFileStatus,
  type EventFile,
  type EventRecord,
} from "../store/teams.ts";
import { migrateLegacyRecords } from "./migration.ts";

type ContentTarget = Omit<TeamParamsByMethod["teams.task.content"], "taskId">;
type ImageTarget = Omit<TeamParamsByMethod["teams.task.imageRead"], "taskId">;
type SearchTarget = Omit<TeamParamsByMethod["teams.task.search"], "taskId">;
const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/bmp",
  "image/x-icon",
  "image/tiff",
  "image/svg+xml",
]);

export type NewEventFile = {
  role: "message" | "attachment" | "quoted";
  name?: string;
  title?: string;
  mimeType?: string;
  data: string | Uint8Array | AsyncIterable<Uint8Array>;
};
export type NewTaskEvent = Omit<EventRecord, "legacyRevision" | "sourceKey"> & {
  eventId?: string;
  files?: NewEventFile[];
};

function invalidPath(): never {
  throw new ProtocolValidationError("invalid_request", "Unsafe team file");
}
export function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}
function safeName(name: string) {
  return (
    /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(name) &&
    !name.includes("..") &&
    !name.endsWith(".") &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/iu.test(name)
  );
}

// Keys never include display names. Check every directory separately, including
// team-files itself. Windows junctions also fail the real path comparison.
export function checkDirectory(path: string, create = false) {
  if (create && !lstatSync(path, { throwIfNoEntry: false }))
    mkdirSync(path, { mode: 0o700 });
  if (
    !lstatSync(path).isDirectory() ||
    relative(
      realpathSync.native(join(path, "..")),
      realpathSync.native(path),
    ) !== basename(path)
  )
    invalidPath();
}

function filePath(root: string, key: string, create = false) {
  const parts = key.split("/");
  if (parts.length !== 2 || !parts.every(safeName)) invalidPath();
  checkDirectory(root, create);
  const directory = join(root, parts[0]!);
  checkDirectory(directory, create);
  return join(directory, parts[1]!);
}
export function checkedFile(root: string, key: string) {
  const path = filePath(root, key);
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    relative(realpathSync.native(root), realpathSync.native(path)) !==
      key.split("/").join(sep)
  )
    invalidPath();
  return { path, stat };
}

async function openCheckedFile(root: string, key: string) {
  const { path, stat } = checkedFile(root, key);
  const handle = await open(
    path,
    constants.O_RDONLY |
      (constants.O_NOFOLLOW ?? 0) |
      (constants.O_NONBLOCK ?? 0),
  );
  try {
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino ||
      opened.nlink !== 1
    )
      invalidPath();
    return { handle, stat: opened };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function* chunks(root: string, key: string) {
  const { handle } = await openCheckedFile(root, key);
  try {
    yield* handle.createReadStream({
      autoClose: false,
    }) as AsyncIterable<Buffer>;
  } finally {
    await handle.close();
  }
}

async function imageChunk(
  root: string,
  key: string,
  mimeType: string,
  target: ImageTarget,
): Promise<TaskAttachmentImageData> {
  const { handle, stat } = await openCheckedFile(root, key);
  try {
    const offset = Math.min(target.offset, stat.size);
    const length = Math.min(target.length, 1_048_576, stat.size - offset);
    const buffer = Buffer.alloc(length);
    const bytesRead = length
      ? (await handle.read(buffer, 0, length, offset)).bytesRead
      : 0;
    const nextOffset = offset + bytesRead;
    return {
      status: "ok",
      mimeType,
      byteLength: stat.size,
      bytesBase64: buffer.toString("base64", 0, bytesRead),
      nextOffset,
      eof: nextOffset >= stat.size,
    };
  } finally {
    await handle.close();
  }
}

// Keep the original private. A CLI reads a complete copy in its own route,
// with a Host-generated basename and no caller-controlled path components.
async function deliverBinary(
  directory: string,
  file: EventFile,
  source: AsyncIterable<Uint8Array>,
) {
  if (process.platform !== "win32") checkDirectory(dirname(directory));
  checkDirectory(directory);
  if (!safeName(file.file_id)) invalidPath();
  const extension = extname(file.name);
  const path = join(
    directory,
    "attachment-" +
      file.file_id +
      (/^\.[a-z0-9]+$/iu.test(extension) ? extension : ".bin"),
  );
  const temp = join(directory, randomUUID() + ".tmp");
  try {
    await writeFile(temp, source, { mode: 0o600, flag: "wx" });
    checkDirectory(directory);
    renameSync(temp, path);
    return path;
  } catch {
    await rm(temp, { force: true }).catch(() => {});
    throw new Error("Could not deliver attachment.");
  }
}

async function* normalized(source: AsyncIterable<Uint8Array>) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let cr = false;
  for await (const bytes of source) {
    let text = decoder.decode(bytes, { stream: true });
    if (!text) continue;
    if (cr && text.startsWith("\n")) text = text.slice(1);
    cr = text.endsWith("\r");
    if (text) yield text.replace(/\r\n?/gu, "\n");
  }
  const last = decoder.decode();
  if (last) yield last;
}
async function* bytesOf(text: string) {
  yield Buffer.from(text);
}
function excerpt(text: string) {
  return text.slice(0, 160).replace(/[\ud800-\udbff]$/u, "");
}
async function describe(source: AsyncIterable<Uint8Array>) {
  let lines = 0,
    preview = "",
    byteLength = 0,
    binary = false;

  // Keep counting bytes after encountering invalid UTF-8.
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let cr = false;
  for await (const chunk of source) {
    byteLength += chunk.byteLength;
    if (chunk.includes(0)) binary = true;
    if (binary) continue;
    let text: string;
    try {
      text = decoder.decode(chunk, { stream: true });
    } catch {
      binary = true;
      continue;
    }
    if (!text) continue;
    if (cr && text.startsWith("\n")) text = text.slice(1);
    cr = text.endsWith("\r");
    if (!lines) lines = 1;
    if (lines === 1 && preview.length < 160)
      preview = excerpt(preview + text.split(/[\r\n]/u, 1)[0]!);
    lines += text.match(/\r\n?|\n/gu)?.length ?? 0;
  }
  try {
    decoder.decode();
  } catch {
    binary = true;
  }
  return {
    byte_length: byteLength,
    is_text: Number(!binary),
    line_count: binary ? null : lines,
    preview: binary ? "" : preview,
  };
}

async function legacyFile(
  root: string,
  path: string,
  role: EventFile["role"],
  owners: Set<string>,
): Promise<EventFile> {
  const key = relative(root, path).split(sep).join("/");
  const file: EventFile = {
    file_id: randomUUID(),
    name: basename(path),
    title: null,
    mime_type: null,
    role,
    storage_rel_path: null,
    content_status: "missing",
    is_text: 1,
    line_count: null,
    byte_length: 0,
    preview: "",
  };
  try {
    if (!owners.has(key.split("/")[0]!) || join(root, key) !== path)
      return file;
    const metadata = await describe(chunks(root, key));
    return {
      ...file,
      ...metadata,
      storage_rel_path: key,
      content_status: "available",
    };
  } catch {
    // A missing, unreadable or unsafe historical path must not stop startup.
    return file;
  }
}

async function range(
  source: AsyncIterable<Uint8Array>,
  totalLines: number,
  target: ContentTarget,
): Promise<TaskContentData> {
  const { startLine = 1, endLine = totalLines } = target;
  if (
    !Number.isSafeInteger(startLine) ||
    startLine < 1 ||
    !Number.isSafeInteger(endLine) ||
    (target.endLine !== undefined && endLine < startLine)
  )
    throw new ProtocolValidationError("invalid_request", "Invalid line range");
  let line = 1,
    lineStart = 0,
    remaining = MAX_TEXT_RANGE_BYTES,
    truncated = false;
  const output: string[] = [];
  outer: for await (const block of normalized(source)) {
    let pos = 0;
    while (pos < block.length) {
      const nl = block.indexOf("\n", pos);
      const end = nl < 0 ? block.length : nl;
      if (line >= startLine && line <= endLine) {
        const value = block.slice(pos, end);
        const size = Buffer.byteLength(value);
        if (size > remaining) {
          if (line > startLine) {
            // A line can span several input chunks. Roll back its entire
            // prefix and the separator that the caller adds between pages.
            output.length = lineStart;
            line--;
            break outer;
          }
          const slice = Buffer.allocUnsafe(remaining);
          output.push(slice.toString("utf8", 0, slice.write(value)));
          truncated = true;
          break outer;
        }
        output.push(value);
        remaining -= size;
      }
      if (nl < 0) break;
      if (line >= endLine) break outer;
      if (line >= startLine) {
        if (!remaining) break outer;
        lineStart = output.length;
        output.push("\n");
        remaining--;
      }
      pos = nl + 1;
      line++;
    }
  }
  const last = Math.min(line, totalLines, endLine);
  return {
    status: "ok",
    text: output.join(""),
    totalLines,
    startLine,
    endLine: last,
    truncated,
    hasMore: last < totalLines || truncated,
  };
}

// Match a literal with Unicode case folding. Carry only the possible partial
// match and nearby context across chunks, even for a file with no newlines.
async function search(
  source: AsyncIterable<Uint8Array>,
  query: string,
): Promise<TaskContentSearchData> {
  const result: TaskContentSearchData = {
    status: "ok",
    matches: [],
    total: 0,
    truncated: false,
  };
  if (!query) return result;
  const pattern = new RegExp(
    query.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"),
    "giu",
  );
  let line = 1,
    column = 0,
    bytes = 2,
    tail = "",
    context = "";
  for await (const block of normalized(source)) {
    const parts = block.split("\n");
    for (const [index, part] of parts.entries()) {
      const text = tail + part;
      let consumed = 0;
      for (const match of text.matchAll(pattern)) {
        result.total++;
        consumed = match.index + match[0].length;
        if (result.truncated) continue;
        const item = {
          line,
          column: column + match.index + 1,
          length: match[0].length,
          preview: excerpt(
            (
              context + text.slice(Math.max(0, match.index - 60), match.index)
            ).slice(-60) + text.slice(match.index, consumed + 60),
          ),
        };
        bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
        if (bytes > MAX_PAGE_RESPONSE_BYTES) result.truncated = true;
        else result.matches.push(item);
      }
      if (index < parts.length - 1) {
        line++;
        column = 0;
        tail = context = "";
      } else {
        consumed = Math.max(consumed, text.length - query.length + 1);
        column += consumed;
        context = (context + text.slice(0, consumed)).slice(-60);
        tail = text.slice(consumed);
      }
    }
  }
  return result;
}

export function createEventsStore(
  connection: Connection,
  teams: ReturnType<typeof createTeamsRepository>,
  root: string,
  readers: Map<string, number>,
) {
  const { database, transaction } = connection;
  const journal = createTaskJournal(connection);
  const preparing = new Set<string>();

  function discardWrite(key: string) {
    if (!/^[a-z0-9_.-]+\/[a-f0-9-]{36}\.(md|bin)$/iu.test(key)) return;
    for (const name of [key, key + ".tmp"]) {
      try {
        unlinkSync(checkedFile(root, name).path);
      } catch (error) {
        if (!missing(error)) return;
      }
    }
    database
      .prepare("DELETE FROM team_pending_files WHERE storage_rel_path=?")
      .run(key);
  }

  // The optional callback runs synchronously inside the publishing transaction.
  // Use it to update the assignee, counters and delivery queue atomically.
  async function createEventWithFiles(
    event: NewTaskEvent,
    commit?: (record: {
      eventId: string;
      seq: number;
      files: EventFile[];
    }) => void,
    beforePublish?: () => Promise<void>,
  ) {
    const { eventId = randomUUID(), files = [], ...record } = event;
    if (
      !safeName(record.childId) ||
      files.filter((f) => f.role === "message").length > 1 ||
      files.filter((f) => f.role === "quoted").length > 1
    )
      invalidPath();
    const pending: string[] = [];
    const saved: EventFile[] = [];
    try {
      for (const file of files) {
        const id = randomUUID();
        const key =
          record.childId +
          "/" +
          id +
          (file.role === "attachment" ? ".bin" : ".md");
        const path = filePath(root, key, true);
        database.prepare("INSERT INTO team_pending_files VALUES (?)").run(key);
        pending.push(key);
        preparing.add(key);
        const handle = await open(path + ".tmp", "wx", 0o600);
        try {
          await handle.writeFile(file.data);
        } finally {
          await handle.close();
        }
        renameSync(checkedFile(root, key + ".tmp").path, path);
        const metadata = await describe(chunks(root, key));
        saved.push({
          file_id: id,
          name: file.name ?? basename(key),
          role: file.role,
          title: file.title ?? null,
          mime_type: file.mimeType ?? null,
          storage_rel_path: key,
          content_status: "available",
          ...metadata,
        });
      }
      // In particular, do not stop the previous assignee until all uploads
      // have been saved. No asynchronous work inside the SQLite transaction.
      if (beforePublish) await beforePublish();
      return transaction(() => {
        for (const key of pending) checkedFile(root, key);
        const result = {
          ...journal.append(
            { ...record, at: record.at ?? Date.now() },
            saved,
            eventId,
          ),
          files: saved,
        };
        commit?.(result);
        const owner = journal.child(record.childId);
        if (
          owner?.task !== record.taskId ||
          owner.conversation !== record.conversationId ||
          !database
            .prepare(
              "SELECT 1 FROM team_tasks WHERE id=? AND json_extract(value_json,'$.conversation')=?",
            )
            .get(record.taskId, record.conversationId)
        )
          throw new ProtocolValidationError(
            "invalid_request",
            "Wrong task participant",
          );
        for (const key of pending)
          database
            .prepare("DELETE FROM team_pending_files WHERE storage_rel_path=?")
            .run(key);
        return result;
      });
    } catch (error) {
      for (const key of pending) discardWrite(key);
      throw error;
    } finally {
      for (const key of pending) preparing.delete(key);
    }
  }

  function retainFiles(keys: string[]) {
    for (const key of keys) readers.set(key, (readers.get(key) ?? 0) + 1);
    return () => {
      for (const key of keys) {
        const count = readers.get(key)!;
        if (count === 1) readers.delete(key);
        else readers.set(key, count - 1);
      }
    };
  }

  async function readTaskAttachmentImage(
    taskId: string,
    target: ImageTarget,
  ): Promise<TaskAttachmentImageData> {
    let file: EventFile | undefined;
    try {
      const { files } = journal.content(taskId, target.eventId);
      file = files.find(
        (f) => f.file_id === target.attachmentId && f.role === "attachment",
      );
    } catch (error) {
      if (!(
        error instanceof ProtocolValidationError &&
        error.code === "invalid_request"
      ))
        throw error;
    }
    if (!file)
      throw new ProtocolValidationError(
        "invalid_request",
        "Unknown event attachment",
      );
    const byteLength = file.byte_length;
    if (file.content_status === "deleted")
      return { status: "deleted", byteLength };
    if (file.content_status !== "available")
      return { status: "missing", byteLength };
    const mimeType =
      file.mime_type ?? MIME_BY_EXTENSION[extname(file.name).toLowerCase()];
    if (!mimeType || !IMAGE_MIME_TYPES.has(mimeType))
      return { status: "unsupported", mimeType, byteLength };
    const key = file.storage_rel_path ?? invalidPath();
    const release = retainFiles([key]);
    try {
      return await imageChunk(root, key, mimeType, target);
    } catch (error) {
      if (!missing(error)) throw error;
      return { status: "missing", mimeType, byteLength };
    } finally {
      release();
    }
  }

  async function select(
    taskId: string,
    target: ContentTarget,
    query?: string,
    deliveryDirectory?: string,
  ) {
    const { files, text } = journal.content(taskId, target.eventId);
    const quoted = files.filter((f) => f.role === "quoted");
    const attachment = target.attachmentId;
    const selected =
      attachment !== undefined
        ? files.filter(
            (f) => f.file_id === attachment && f.role === "attachment",
          )
        : target.section === "quoted"
          ? quoted
          : files.filter(
              (f) => f.role === "message" || f.role === "legacy_composite",
            );
    if (
      attachment !== undefined &&
      (!selected.length || target.section === "quoted")
    )
      throw new ProtocolValidationError(
        "invalid_request",
        "Unknown event attachment",
      );
    const inline =
      !selected.length && target.section !== "quoted" ? text : undefined;
    const file = selected[0];
    const meta: TaskContentData = { status: "unrecorded" };
    if (quoted.length && target.section !== "quoted" && !attachment) {
      const { byteLength, totalLines } = summary(quoted);
      meta.quotedMeta = {
        byteLength,
        lineCount: totalLines,
        contentStatus: publicFileStatus(
          quoted.find((f) => f.content_status !== "available") ?? quoted[0]!,
        ),
      };
    }
    if (file) {
      meta.name = file.name;
      meta.title = file.title ?? undefined;
      const { byteLength, totalLines } = summary(selected);
      meta.byteLength = byteLength;
      meta.totalLines = totalLines;
      const unavailable = selected.find(
        (f) => f.content_status !== "available",
      )?.content_status;
      if (unavailable && unavailable !== "available") {
        meta.status = unavailable === "deleting" ? "missing" : unavailable;
        return meta;
      }
      meta.isText = selected.every((f) => !!f.is_text);
    } else if (inline !== undefined) {
      const measured = await describe(bytesOf(inline));
      meta.byteLength = measured.byte_length;
      meta.totalLines = measured.line_count ?? 0;
      meta.isText = true;
    } else return meta;
    const keys = selected.map((f) => f.storage_rel_path ?? invalidPath());
    const release = retainFiles(keys);
    try {
      for (const key of keys) checkedFile(root, key);
      if (!meta.isText) {
        const binary = { ...meta, status: "binary" as const };
        if (!attachment || !deliveryDirectory) return binary;
        const path = await deliverBinary(
          deliveryDirectory,
          file!,
          chunks(root, keys[0]!),
        );
        return { ...binary, path };
      }
      async function* source() {
        if (inline !== undefined) yield* bytesOf(inline);
        for (const [index, key] of keys.entries()) {
          if (index) yield Buffer.from("\n\n");
          yield* chunks(root, key);
        }
      }
      if (query !== undefined) return await search(source(), query);
      return {
        ...meta,
        ...(await range(source(), meta.totalLines ?? 0, target)),
      };
    } catch (error) {
      if (!missing(error)) throw error;
      return { ...meta, status: "missing" as const };
    } finally {
      release();
    }
  }
  function summary(files: EventFile[]) {
    return {
      byteLength:
        files.reduce((n, f) => n + f.byte_length, 0) + 2 * (files.length - 1),
      totalLines: files.some((f) => f.line_count === null)
        ? undefined
        : files.length === 1
          ? files[0]!.line_count!
          : files.reduce((n, f) => n + Math.max(1, f.line_count!), 0) +
            files.length -
            1,
    };
  }
  // Delivery references are private to the Host. Resolve them only through
  // their task, including legacy filenames that do not encode an event ID.
  function messageReference(taskId: string, path: string) {
    const key = relative(root, path).split(sep).join("/");
    const row = database
      .prepare(
        `SELECT e.event_id, e.seq, e.kind, e.reply_to_event_id
      FROM team_event_files f JOIN team_task_events e ON e.event_id=f.event_id
      WHERE f.storage_rel_path=? AND e.task_id=? AND f.role IN ('message','legacy_composite')`,
      )
      .get(key, taskId);
    if (!row) return;
    return {
      eventId: String(row.event_id),
      seq: Number(row.seq),
      kind: row.kind as TaskMessageEvent["kind"],
      replyToEventId: row.reply_to_event_id
        ? String(row.reply_to_event_id)
        : undefined,
    };
  }

  return {
    messageReference,
    async originalMessage(taskId: string, eventId: string) {
      const { files } = journal.content(taskId, eventId);
      const message = files.find(
        (f) => f.role === "message" || f.role === "legacy_composite",
      );
      if (!message?.storage_rel_path || message.content_status !== "available")
        throw new Error("Message unavailable.");
      const data: Buffer[] = [];
      for await (const chunk of chunks(root, message.storage_rel_path))
        data.push(chunk);
      return {
        eventId,
        text: Buffer.concat(data).toString("utf8"),
        attachments: files
          .filter((f) => f.role === "attachment")
          .map((f) => ({
            attachmentId: f.file_id,
            name: f.name,
            title: f.title ?? undefined,
          })),
      };
    },
    taskEventRevision(taskId: string) {
      return Number(
        database
          .prepare(
            "SELECT SUM(version) AS revision FROM team_task_events WHERE task_id=?",
          )
          .get(taskId)!.revision,
      );
    },
    latestChildMessage(childId: string) {
      const row = database
        .prepare(
          "SELECT event_id FROM team_task_events WHERE child_id=? AND sender='child' ORDER BY seq DESC LIMIT 1",
        )
        .get(childId);
      return row ? String(row.event_id) : undefined;
    },
    taskMessageCounts(taskId: string) {
      const row = database
        .prepare(
          `SELECT COUNT(*) AS messages, SUM((SELECT COUNT(*) FROM team_event_files f
      WHERE f.event_id=e.event_id AND f.role='attachment')) AS attachments
      FROM team_task_events e WHERE e.task_id=? AND e.kind NOT IN ('input','decision')`,
        )
        .get(taskId)!;
      return {
        messageCount: Number(row.messages),
        attachmentCount: Number(row.attachments),
      };
    },
    // Stopping a queued worker cancels its live queue. Follow only actual
    // handoffs back to the last delivered assignment or final decision.
    undeliveredInstructions(taskId: string, childId: string) {
      const files: { eventId: string; path: string }[] = [];
      const history =
        database.prepare(`SELECT e.event_id, e.kind, e.delivery_status, e.handoff_from_child_id,
        COALESCE(e.recipient_child_id, e.child_id) AS recipient, f.storage_rel_path
        FROM team_task_events e LEFT JOIN team_event_files f
          ON f.event_id=e.event_id AND f.role='message'
        WHERE e.task_id=? AND e.sender='orchestrator' ORDER BY e.seq DESC`);
      let owner = childId;
      for (const row of history.iterate(taskId)) {
        if (row.recipient !== owner) continue;
        if (row.kind === "decision") break;
        const pending =
          row.delivery_status === "cancelled" ||
          row.delivery_status === "pending";
        if (pending && row.storage_rel_path)
          files.push({
            eventId: String(row.event_id),
            path: join(root, String(row.storage_rel_path)),
          });
        if (row.kind === "delegated") break;
        if (row.handoff_from_child_id) {
          if (!pending) break;
          owner = String(row.handoff_from_child_id);
        }
      }
      return files.reverse();
    },
    openQuestions(taskId: string, childId: string) {
      const open = new Set<string>();
      for (const row of database
        .prepare(
          `SELECT event_id,kind,reply_to_event_id FROM team_task_events WHERE task_id=? AND child_id=? AND kind IN ('question','answer') ORDER BY seq`,
        )
        .all(taskId, childId)) {
        if (row.kind === "question") open.add(String(row.event_id));
        else if (row.reply_to_event_id)
          open.delete(String(row.reply_to_event_id));
      }
      return [...open];
    },
    createEventWithFiles,
    async migrateLegacyRecords(now = Date.now()) {
      for (const row of database
        .prepare("SELECT storage_rel_path FROM team_pending_files")
        .all())
        if (!preparing.has(String(row.storage_rel_path)))
          discardWrite(String(row.storage_rel_path));
      await migrateLegacyRecords(
        connection,
        teams,
        journal,
        now,
        (path, role, owners) => legacyFile(root, path, role, owners),
      );
    },
    queryTaskEvents: journal.queryTaskEvents,
    updateParentNoticePending: journal.updateParentNoticePending,
    updateEventDelivery: journal.updateEventDelivery,
    readTaskAttachmentImage,
    async readTaskContent(
      taskId: string,
      target: ContentTarget,
      deliveryDirectory?: string,
    ): Promise<TaskContentData & { path?: string }> {
      return select(taskId, target, undefined, deliveryDirectory);
    },
    async searchTaskContent(
      taskId: string,
      target: SearchTarget,
    ): Promise<TaskContentSearchData> {
      const data = await select(taskId, target, target.query);
      return "matches" in data
        ? data
        : { status: data.status, matches: [], total: 0, truncated: false };
    },
  };
}
