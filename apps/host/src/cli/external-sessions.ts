import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import {
  isExternalSessionId,
  notificationText,
  type CliExternalSession,
  type CliProjectCandidate,
  type CliSession,
  type CliSessionsListResult,
  type FolderHistoryItem,
  type FoldersSuggestionsResult,
} from "@iori/protocol";
import type { HostStore } from "../store.ts";
import type { RawCliExternalSession } from "./definition-builder.ts";

export function directoryKey(path: string) {
  return process.platform === "win32" ? path.toLowerCase() : path;
}

export function directoryResolver() {
  const cache = new Map<string, Promise<string | undefined>>();
  return (path: string) => {
    if (!isAbsolute(path)) return;
    const key = directoryKey(path);
    let pending = cache.get(key);
    if (!pending) {
      pending = realpath(path)
        .then(async (resolved) =>
          (await stat(resolved)).isDirectory() ? resolved : undefined,
        )
        .catch(() => undefined);
      cache.set(key, pending);
    }
    return pending;
  };
}

export function sessionKey(cliId: string, sessionId: string) {
  return JSON.stringify([cliId, sessionId]);
}

export function storedCliSessions(store: HostStore, includeArchived = true) {
  const open = new Map<
    string,
    { openTerminalId: string; resumePending?: true }
  >();
  const teamChildren = new Map<string, string>();
  for (const terminal of store.listTerminals()) {
    const cli = store.terminalCli(terminal.id);
    if (!cli?.session) continue;
    const key = sessionKey(cli.cli.id, cli.session.id);
    if (store.teamChildIdentityByTerminal(terminal.id)) {
      teamChildren.set(key, terminal.id);
      continue;
    }
    if (!cli.resumePending && terminal.state !== "running") continue;
    // When old tabs share an ID, prefer the CLI that is already running.
    if (!open.has(key) || !cli.resumePending)
      open.set(key, {
        openTerminalId: terminal.id,
        ...(cli.resumePending ? { resumePending: true } : {}),
      });
  }
  const archived = new Set(
    includeArchived
      ? store
          .listFinalScreenCliSessions()
          .map(({ cliId, sessionId }) => sessionKey(cliId, sessionId))
      : [],
  );
  return { open, teamChildren, archived };
}

export interface SessionSource {
  cliId: string;
  cliName: string;
  list: () => Promise<readonly RawCliExternalSession[] | undefined>;
}

export async function resolveExternalSessionMatch(
  rows: readonly RawCliExternalSession[] | undefined,
  sessionId: string,
  cwd: string | undefined,
): Promise<{ session: CliSession; title?: string } | undefined> {
  if (!rows || !isExternalSessionId(sessionId) || !cwd) return undefined;
  const resolve = directoryResolver();
  const target = await resolve(cwd);
  if (!target) return undefined;
  let match: RawCliExternalSession | undefined;
  for (const row of rows) {
    if (row.sessionId !== sessionId) continue;
    const directory = await resolve(row.cwd);
    if (!directory || directoryKey(directory) !== directoryKey(target))
      continue;
    if (match && match.sessionFile !== row.sessionFile) return undefined;
    if (!match || row.updatedAt > match.updatedAt) match = row;
  }
  if (!match) return undefined;
  const title = match.title
    ? notificationText(match.title).trim().slice(0, 200)
    : undefined;
  return {
    session: {
      id: match.sessionId,
      ...(match.sessionFile ? { file: match.sessionFile } : {}),
    },
    ...(title ? { title } : {}),
  };
}

export async function resolveExternalSession(
  rows: readonly RawCliExternalSession[] | undefined,
  sessionId: string,
  cwd: string | undefined,
): Promise<CliSession | undefined> {
  return (await resolveExternalSessionMatch(rows, sessionId, cwd))?.session;
}

export async function collectExternalSessions(
  sources: readonly SessionSource[],
  cwd: string | undefined,
  storedSessions: () => ReturnType<typeof storedCliSessions>,
  signal?: AbortSignal,
): Promise<CliSessionsListResult> {
  const resolve = directoryResolver();
  const filter = cwd && (await resolve(cwd));
  const outcomes = await Promise.allSettled(
    sources.map(async ({ list }) => list()),
  );
  signal?.throwIfAborted();
  const detected = outcomes.filter(
    (outcome) => outcome.status === "rejected" || outcome.value !== undefined,
  );
  if (!detected.length) return { sessions: [], supported: false };
  const unique = new Map<string, CliExternalSession>();
  for (const [index, outcome] of outcomes.entries()) {
    if (outcome.status === "rejected" || !outcome.value || (cwd && !filter))
      continue;
    const { cliId, cliName } = sources[index]!;
    for (const row of outcome.value) {
      signal?.throwIfAborted();
      if (
        !isExternalSessionId(row.sessionId) ||
        !Number.isFinite(row.updatedAt)
      )
        continue;
      const directory = await resolve(row.cwd);
      if (
        !directory ||
        (filter && directoryKey(filter) !== directoryKey(directory))
      )
        continue;
      const key = sessionKey(cliId, row.sessionId);
      const previous = unique.get(key);
      if (previous && previous.updatedAt >= row.updatedAt) continue;
      const title =
        row.title && notificationText(row.title).trim().slice(0, 200);
      unique.set(key, {
        cliId,
        cliName,
        sessionId: row.sessionId,
        cwd: directory,
        updatedAt: row.updatedAt,
        ...(title ? { title } : {}),
        ...(row.branch ? { branch: row.branch } : {}),
      });
    }
  }
  if (unique.size) {
    const { open, teamChildren, archived } = storedSessions();
    for (const [key, session] of unique) {
      if (teamChildren.has(key) || archived.has(key)) unique.delete(key);
      else Object.assign(session, open.get(key));
    }
  }
  return {
    sessions: [...unique.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    supported: true,
    ...(detected.every((r) => r.status === "rejected") ? { failed: true } : {}),
  };
}

/** Sessions arrive newest first, so insertion order also orders each folder's CLIs. */
export function projectSuggestions(
  sessions: readonly CliExternalSession[],
  history: readonly FolderHistoryItem[],
  limit: number,
): FoldersSuggestionsResult {
  const sidebar = new Set(
    history
      .filter((item) => item.inSidebar)
      .flatMap((item) => [
        item.workspacePath,
        ...(item.worktrees ?? []).map((w) => w.path),
      ])
      .map(directoryKey),
  );
  const folders = new Map<string, CliProjectCandidate>();
  for (const { cwd, updatedAt, cliId } of sessions) {
    const key = directoryKey(cwd);
    const previous = folders.get(key);
    if (previous) {
      if (!previous.cliIds.includes(cliId)) previous.cliIds.push(cliId);
    } else if (folders.size < limit) {
      folders.set(key, {
        path: cwd,
        name: basename(cwd) || cwd,
        updatedAt,
        cliIds: [cliId],
        ...(sidebar.has(key) ? { inSidebar: true } : {}),
      });
    }
  }
  return { folders: [...folders.values()] };
}
