import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  CliSessionListContext,
  RawCliExternalSession,
} from "../definition-builder.ts";
import { directoryKey, directoryResolver } from "../external-sessions.ts";
import { isV2 } from "./models.ts";

function databasePath() {
  const file = process.env.OPENCODE_DB?.trim() || "opencode.db";
  if (file === ":memory:") return;
  if (isAbsolute(file)) return file;
  if (/^~(?:$|[/\\])/u.test(file)) return join(homedir(), file.slice(1));
  const dataHome =
    process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
  return join(dataHome, "opencode", file);
}

export async function readOpenCodeSessionTitle(
  sessionId: string,
  version?: string,
): Promise<string | undefined> {
  if (version === undefined || !sessionId) return undefined;
  const path = databasePath();
  if (!path) return undefined;
  try {
    await stat(path);
  } catch {
    return undefined;
  }
  const table = isV2(version) ? "session_v2" : "session";
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    database.exec("PRAGMA busy_timeout = 100;");
    const row = database
      .prepare(`SELECT title FROM ${table} WHERE id = ?`)
      .get(sessionId) as { title?: unknown } | undefined;
    return typeof row?.title === "string" && row.title.trim()
      ? row.title.trim()
      : undefined;
  } catch {
    return undefined;
  } finally {
    database.close();
  }
}

export async function listOpenCodeSessions({
  version,
  cwd,
  limit,
  signal,
}: CliSessionListContext): Promise<RawCliExternalSession[] | undefined> {
  if (version === undefined) return;
  const path = databasePath();
  if (!path) return [];
  signal?.throwIfAborted();
  try {
    await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }

  const resolve = directoryResolver();
  const filter = cwd && (await resolve(cwd));
  const table = isV2(version) ? "session_v2" : "session";
  const sessions: RawCliExternalSession[] = [];
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    database.exec("PRAGMA busy_timeout = 100;");
    const statement = database.prepare(`
      SELECT id, directory, title, time_updated, time_created
      FROM ${table}
      WHERE parent_id IS NULL
        AND time_archived IS NULL
        AND workspace_id IS NULL
      ORDER BY time_updated DESC, id DESC
    `);
    if ((cwd && !filter) || limit === 0) return [];
    for (const row of statement.iterate()) {
      signal?.throwIfAborted();
      const { id, directory, time_updated, time_created } = row;
      const updatedAt = Number.isFinite(time_updated)
        ? time_updated
        : time_created;
      if (
        typeof id !== "string" ||
        !id.trim() ||
        typeof directory !== "string" ||
        !directory.trim() ||
        typeof updatedAt !== "number" ||
        !Number.isFinite(updatedAt)
      )
        continue;
      if (filter) {
        const resolved = await resolve(directory);
        if (!resolved || directoryKey(resolved) !== directoryKey(filter))
          continue;
      }
      const title = typeof row.title === "string" && row.title.trim();
      sessions.push({
        sessionId: id,
        cwd: directory,
        updatedAt,
        ...(title ? { title } : {}),
      });
      if (sessions.length >= limit) break;
    }
    return sessions;
  } finally {
    database.close();
  }
}
