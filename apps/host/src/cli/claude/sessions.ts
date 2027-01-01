import { lstat, open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { isExternalSessionId } from "@iori/protocol";
import type {
  CliSessionListContext,
  RawCliExternalSession,
} from "../definition-builder.ts";
import { directoryResolver, directoryKey } from "../external-sessions.ts";

const windowSize = 64 * 1024;

function userText(message: { content?: unknown } | null | undefined) {
  const content = message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .flatMap((block) =>
              block?.type === "text" && typeof block.text === "string"
                ? [block.text]
                : [],
            )
            .join(" ")
        : "";
  return text
    .replace(
      /<(ide[-_][\w-]+|command-[\w-]+|local-command-[\w-]+|system-reminder)\b[^>]*>[\s\S]*?<\/\1>/giu,
      " ",
    )
    .trim();
}

async function metadata(
  file: string,
  updatedAt: number,
): Promise<RawCliExternalSession | undefined> {
  const handle = await open(file, "r");
  let chunks: string[];
  try {
    const info = await handle.stat();
    if (!info.isFile()) return;
    const read = async (start: number, length: number) => {
      const bytes = Buffer.alloc(length);
      const { bytesRead } = await handle.read(bytes, 0, length, start);
      return bytes.subarray(0, bytesRead);
    };
    const head = await read(0, Math.min(info.size, windowSize));
    if (info.size <= windowSize) chunks = [head.toString()];
    else {
      const offset = Math.max(windowSize, info.size - windowSize);
      const tail = await read(offset, info.size - offset);
      chunks =
        offset === windowSize
          ? [Buffer.concat([head, tail]).toString()]
          : [head.toString(), tail.toString()];
    }
  } finally {
    await handle.close();
  }
  let sessionId: string | undefined;
  let cwd: string | undefined;
  let relocated: string | undefined;
  let branch: string | undefined;
  let title: string | undefined;
  let summary: string | undefined;
  let firstUser: string | undefined;
  for (const [index, chunk] of chunks.entries()) {
    for (const line of chunk.split("\n")) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue; // Includes partial records at either window boundary.
      }
      if (!row || typeof row !== "object") continue;
      if (row.isSidechain === true) return;
      if (typeof row.sessionId === "string") sessionId ??= row.sessionId;
      if (!index && typeof row.cwd === "string" && row.cwd) cwd ??= row.cwd;
      if (typeof row.relocatedCwd === "string" && row.relocatedCwd)
        relocated = row.relocatedCwd;
      if (typeof row.gitBranch === "string" && row.gitBranch)
        branch = row.gitBranch;
      if (typeof row.customTitle === "string" && row.customTitle.trim())
        title = row.customTitle;
      if (
        row.type === "summary" &&
        typeof row.summary === "string" &&
        row.summary.trim()
      )
        summary = row.summary;
      if (!firstUser && row.type === "user" && !row.isMeta)
        firstUser = userText(row.message);
    }
  }
  cwd = relocated ?? cwd;
  if (!cwd) return;
  return {
    sessionId: sessionId ?? basename(file, ".jsonl"),
    cwd,
    title: title ?? summary ?? firstUser,
    branch,
    updatedAt,
  };
}

export async function readClaudeSessionTitle(
  session: import("@iori/protocol").CliSession,
  cwd?: string,
): Promise<string | undefined> {
  if (session.file) {
    const info = await lstat(session.file).catch(() => undefined);
    if (info?.isFile())
      return (await metadata(session.file, info.mtimeMs).catch(() => undefined))
        ?.title;
  }
  const rows = await listClaudeSessions({ cwd, limit: 100 }).catch(() => []);
  return rows.find((row) => row.sessionId === session.id)?.title;
}

export async function listClaudeSessions({
  cwd,
  limit,
  signal,
}: Pick<CliSessionListContext, "cwd" | "limit" | "signal">): Promise<
  RawCliExternalSession[]
> {
  const root = join(
    process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    "projects",
  );
  const candidates: { file: string; mtime: number }[] = [];
  for (const project of await readdir(root, { withFileTypes: true }).catch(
    () => [],
  )) {
    signal?.throwIfAborted();
    if (!project.isDirectory()) continue;
    const directory = join(root, project.name);
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(
      () => [],
    )) {
      signal?.throwIfAborted();
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const file = join(directory, entry.name);
      const info = await lstat(file).catch(() => undefined);
      if (info?.isFile()) candidates.push({ file, mtime: info.mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtime - a.mtime);
  const resolve = directoryResolver();
  const filter = cwd && (await resolve(cwd));
  const sessions = new Map<string, RawCliExternalSession>();
  for (const { file, mtime } of candidates) {
    signal?.throwIfAborted();
    const row = await metadata(file, mtime).catch(() => undefined);
    if (
      !row ||
      !isExternalSessionId(row.sessionId) ||
      sessions.has(row.sessionId)
    )
      continue;
    const canonical = await resolve(row.cwd);
    if (
      !canonical ||
      (cwd && (!filter || directoryKey(canonical) !== directoryKey(filter)))
    )
      continue;
    sessions.set(row.sessionId, { ...row, cwd: canonical });
    if (sessions.size === limit) break;
  }
  return [...sessions.values()];
}
