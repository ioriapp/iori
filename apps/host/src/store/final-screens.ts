import { open, rename, rm, stat } from "node:fs/promises";
import { backup, DatabaseSync } from "node:sqlite";
import type { TerminalSnapshot } from "@iori/protocol";
import type { Connection } from "./connection.ts";
import type { HostStore } from "../store.ts";
import type { TeamChild } from "../teams/records.ts";

export interface FinalScreenMeta {
  terminalId: string;
  title: string;
  cliId?: string;
  cliName?: string;
  cliSessionId?: string;
  cols: number;
  rows: number;
  archivedAt: number;
}
export type FinalScreen = FinalScreenMeta & { snapshot: TerminalSnapshot };

function validBackup(file: string, existing: boolean) {
  const copy = new DatabaseSync(file, { readOnly: existing });
  try {
    if (!existing) copy.exec("PRAGMA journal_mode = DELETE");
    return (
      copy.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok"
    );
  } finally {
    copy.close();
  }
}

const meta = `terminal_id AS terminalId, title, cli_id AS cliId, cli_name AS cliName,
  cli_session_id AS cliSessionId, cols, rows, archived_at AS archivedAt`;
function metadata(row: FinalScreenMeta): FinalScreenMeta {
  return {
    terminalId: row.terminalId,
    title: row.title,
    cliId: row.cliId ?? undefined,
    cliName: row.cliName ?? undefined,
    cliSessionId: row.cliSessionId ?? undefined,
    cols: row.cols,
    rows: row.rows,
    archivedAt: row.archivedAt,
  };
}

export function createFinalScreensRepository({ database }: Connection) {
  const getMeta = database.prepare(
    `SELECT ${meta} FROM team_final_screens WHERE terminal_id = ?`,
  );
  const hasScreen = database.prepare(
    "SELECT 1 FROM team_final_screens WHERE terminal_id = ?",
  );
  const finished = database.prepare(
    "SELECT 1 FROM team_children WHERE id = ? AND json_extract(value_json,'$.state') = 'finished'",
  );
  return {
    isFinishedChild(id: string) {
      return !!finished.get(id);
    },
    putFinalScreen(entry: FinalScreen) {
      database
        .prepare(
          `INSERT INTO team_final_screens
        (terminal_id,title,cli_id,cli_name,cli_session_id,cols,rows,snapshot_json,archived_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(terminal_id) DO UPDATE SET title=excluded.title, cli_id=excluded.cli_id,
        cli_name=excluded.cli_name, cli_session_id=excluded.cli_session_id, cols=excluded.cols,
        rows=excluded.rows, snapshot_json=excluded.snapshot_json, archived_at=excluded.archived_at`,
        )
        .run(
          entry.terminalId,
          entry.title,
          entry.cliId ?? null,
          entry.cliName ?? null,
          entry.cliSessionId ?? null,
          entry.cols,
          entry.rows,
          JSON.stringify(entry.snapshot),
          entry.archivedAt,
        );
    },
    getFinalScreen(terminalId: string): FinalScreen | undefined {
      const row = database
        .prepare(
          `SELECT ${meta}, snapshot_json FROM team_final_screens WHERE terminal_id = ?`,
        )
        .get(terminalId) as
        (FinalScreenMeta & { snapshot_json: string }) | undefined;
      if (row)
        return { ...metadata(row), snapshot: JSON.parse(row.snapshot_json) };
    },
    getFinalScreenMeta(terminalId: string) {
      const row = getMeta.get(terminalId) as FinalScreenMeta | undefined;
      return row && metadata(row);
    },
    hasFinalScreen(terminalId: string) {
      return !!hasScreen.get(terminalId);
    },
    listFinalScreenIds() {
      return database
        .prepare("SELECT terminal_id FROM team_final_screens")
        .all()
        .map((row) => String(row.terminal_id));
    },
    hasFinalScreenCliSession(cliId: string, sessionId: string) {
      return !!database
        .prepare(
          "SELECT 1 FROM team_final_screens WHERE cli_id = ? AND cli_session_id = ?",
        )
        .get(cliId, sessionId);
    },
    listFinalScreenCliSessions() {
      return database
        .prepare(
          `SELECT cli_id, cli_session_id FROM team_final_screens
        WHERE cli_id IS NOT NULL AND cli_session_id IS NOT NULL`,
        )
        .all()
        .map((row) => ({
          cliId: String(row.cli_id),
          sessionId: String(row.cli_session_id),
        }));
    },
    deleteFinalScreen(terminalId: string) {
      database
        .prepare("DELETE FROM team_final_screens WHERE terminal_id = ?")
        .run(terminalId);
    },
    async backupBeforeFinalScreens() {
      const path = database.location();
      if (!path) throw new Error("Missing database path");
      const file = path + ".backup-pre-final-screens";
      try {
        // SQLite accepts an empty file as an empty database.
        if ((await stat(file)).size && validBackup(file, true)) return;
      } catch (error) {
        // Keep the original on I/O and permission errors. Only SQLITE_CORRUPT
        // and SQLITE_NOTADB indicate that the existing file is unusable.
        const { code, errcode } = error as { code?: string; errcode?: number };
        if (code !== "ENOENT" && errcode !== 11 && errcode !== 26) throw error;
      }
      const temporary = file + ".tmp";
      await rm(temporary, { force: true });
      await (await open(temporary, "wx", 0o600)).close();
      try {
        await backup(database, temporary);
        if (!validBackup(temporary, false))
          throw new Error("Invalid database backup");
        await rename(temporary, file);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
    saveMigratedChild(child: TeamChild) {
      // The migration only fills the name. Ownership and its index stay intact.
      database
        .prepare(
          `INSERT INTO team_children(id,value_json) VALUES (?,?)
        ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json`,
        )
        .run(child.id, JSON.stringify(child));
    },
    verifyFinalScreens(entries: Map<string, string | undefined>) {
      const check = database.prepare(`SELECT cli_name FROM team_final_screens
        WHERE terminal_id = ? AND length(CAST(snapshot_json AS BLOB)) > 0`);
      for (const [id, cliName] of entries) {
        const row = check.get(id);
        if (!row || (cliName && row.cli_name !== cliName))
          throw new Error("Final screen verification failed");
      }
    },
  };
}

export function terminalScreen(
  store: HostStore,
  id: string,
  child?: TeamChild,
): FinalScreen | undefined {
  const terminal = store.terminal(id);
  const snapshot = terminal?.snapshot;
  if (!terminal || !snapshot) return;
  const cli = store.terminalCli(id);
  return {
    terminalId: id,
    title: terminal.title,
    cliId: cli?.cli.id ?? child?.candidate?.cli,
    cliName: child?.candidate?.cliName || cli?.cli.name,
    cliSessionId: cli?.session?.id,
    cols: snapshot.cols,
    rows: snapshot.rows,
    snapshot,
    archivedAt: Date.now(),
  };
}

export function saveTerminalScreen(
  store: HostStore,
  id: string,
  child?: TeamChild,
) {
  const screen = terminalScreen(store, id, child);
  if (screen) {
    // Only child sessions are excluded from the external CLI conversation list.
    if (!child) delete screen.cliSessionId;
    store.putFinalScreen(screen);
  }
  const name = screen?.cliName ?? store.terminalCli(id)?.cli.name;
  if (child?.candidate && !child.candidate.cliName && name)
    child.candidate = { ...child.candidate, cliName: name };
  return screen;
}
