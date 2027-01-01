import { lstat, open, readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { isExternalSessionId } from "@iori/protocol";
import type {
  CliSessionListContext,
  RawCliExternalSession,
} from "../definition-builder.ts";
import { definitionPath } from "../definition-file.ts";
import { directoryKey, directoryResolver } from "../external-sessions.ts";

const windowSize = 64 * 1024;

async function sessionRoot() {
  const home = homedir();
  const override = definitionPath(
    process.env.PI_CODING_AGENT_SESSION_DIR || "",
    home,
  );
  const agentDir = resolve(
    definitionPath(process.env.PI_CODING_AGENT_DIR || "~/.pi/agent", home),
  );
  const fallback = join(agentDir, "sessions");
  if (override) return isAbsolute(override) ? override : fallback;
  try {
    const settings = JSON.parse(
      await readFile(join(agentDir, "settings.json"), "utf8"),
    );
    if (typeof settings?.sessionDir === "string") {
      const configured = definitionPath(settings.sessionDir, home);
      if (isAbsolute(configured)) return configured;
    }
  } catch {
    // Missing or invalid settings leave Pi's default in effect.
  }
  return fallback;
}

async function sessionFiles(signal?: AbortSignal) {
  const root = await sessionRoot();
  const candidates: { file: string; mtime: number }[] = [];
  // Pi's encoded folder names can collide. Only the header identifies the cwd.
  const directories = [root];
  for (const directory of directories) {
    signal?.throwIfAborted();
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(
      () => [],
    )) {
      signal?.throwIfAborted();
      const file = join(directory, entry.name);
      if (directory === root && entry.isDirectory()) directories.push(file);
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const info = await lstat(file).catch(() => undefined);
      if (info?.isFile()) candidates.push({ file, mtime: info.mtimeMs });
    }
  }
  return candidates.sort((a, b) => b.mtime - a.mtime);
}

async function readWindows(file: string) {
  const handle = await open(file, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile()) return [];
    const read = async (start: number, length: number) => {
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, start);
      return bytes.subarray(0, bytesRead);
    };
    const head = await read(0, Math.min(info.size, windowSize));
    if (info.size <= windowSize) return [head.toString()];
    if (!head.includes("\n")) return []; // The header must fit in the first window.
    const offset = Math.max(windowSize, info.size - windowSize);
    const tail = await read(offset, info.size - offset);
    return offset === windowSize
      ? [Buffer.concat([head, tail]).toString()]
      : [head.toString(), tail.toString()];
  } finally {
    await handle.close();
  }
}

function userText(content: unknown) {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return;
  return content
    .flatMap((block) =>
      block?.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [],
    )
    .join(" ")
    .trim();
}

function entryTime(value: unknown) {
  if (typeof value !== "string") return;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
}

async function metadata(file: string, mtime: number) {
  let header: { sessionId: string; cwd: string; updatedAt: number } | undefined;
  let hasMessage = false;
  let name: string | undefined;
  let firstUser: string | undefined;
  let lastMessage: number | undefined;
  const chunks = await readWindows(file);
  for (const [index, chunk] of chunks.entries()) {
    for (const line of chunk.split("\n")) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue; // Includes incomplete lines at the window boundaries.
      }
      if (!entry || typeof entry !== "object") continue;
      if (!header) {
        if (
          index !== 0 ||
          entry.type !== "session" ||
          !isExternalSessionId(entry.id) ||
          typeof entry.cwd !== "string" ||
          !entry.cwd.trim()
        )
          return;
        header = {
          sessionId: entry.id,
          cwd: entry.cwd,
          updatedAt: entryTime(entry.timestamp) ?? mtime,
        };
        continue;
      }
      if (entry.type === "session_info" && typeof entry.name === "string")
        name = entry.name.trim() || undefined;
      const message = entry.message;
      if (
        entry.type !== "message" ||
        (message?.role !== "user" && message?.role !== "assistant")
      )
        continue;
      hasMessage = true;
      if (!firstUser && message.role === "user")
        firstUser = userText(message.content);
      // Pi orders sessions by conversation activity, excluding renames.
      const time = Number.isFinite(message.timestamp)
        ? message.timestamp
        : entryTime(entry.timestamp);
      if (
        time !== undefined &&
        (lastMessage === undefined || time > lastMessage)
      )
        lastMessage = time;
    }
  }
  if (!header) return;
  const title = name ?? firstUser;
  return {
    ...header,
    hasMessage,
    sessionFile: file,
    ...(title ? { title } : {}),
    updatedAt: lastMessage ?? header.updatedAt,
  };
}

export async function readPiSessionTitle(
  session: import("@iori/protocol").CliSession,
  cwd?: string,
): Promise<string | undefined> {
  if (session.file) {
    const info = await lstat(session.file).catch(() => undefined);
    if (info?.isFile())
      return (await metadata(session.file, info.mtimeMs).catch(() => undefined))
        ?.title;
  }
  const rows = await listPiSessions({ cwd, limit: 100 }).catch(() => []);
  return rows.find((row) => row.sessionId === session.id)?.title;
}

export async function listPiSessions({
  cwd,
  limit,
  signal,
}: Pick<CliSessionListContext, "cwd" | "limit" | "signal">): Promise<
  RawCliExternalSession[]
> {
  const resolveDirectory = directoryResolver();
  const filter = cwd && (await resolveDirectory(cwd));
  const seen = new Set<string>();
  const sessions = new Map<string, RawCliExternalSession>();
  for (const { file, mtime } of await sessionFiles(signal)) {
    signal?.throwIfAborted();
    const data = await metadata(file, mtime).catch(() => undefined);
    if (!data) continue;
    const { hasMessage, ...row } = data;
    // Check across all folders before limiting, even for a single worktree.
    if (seen.has(row.sessionId)) {
      sessions.delete(row.sessionId);
      continue;
    }
    seen.add(row.sessionId);
    if (!hasMessage) continue;
    const canonical = await resolveDirectory(row.cwd);
    if (
      !canonical ||
      (cwd && (!filter || directoryKey(canonical) !== directoryKey(filter)))
    )
      continue;
    sessions.set(row.sessionId, { ...row, cwd: canonical });
  }
  signal?.throwIfAborted();
  return [...sessions.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, Math.max(0, limit));
}
