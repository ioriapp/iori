import { resolve } from "node:path";
import { creationOrder } from "@iori/protocol";
import type {
  Candidate,
  CliSummary,
  CliSession,
  CliStatus,
  TerminalModes,
  TeamStallReason,
  TerminalPendingNotification,
  TerminalOscLinkRange,
  TerminalRunCommand,
  TerminalSummary,
  TerminalState,
} from "@iori/protocol";
import type { Connection } from "./connection.ts";

export type StoredCommand = TerminalRunCommand & { workspacePath: string };
export interface StoredCli {
  candidate?: Candidate;
  cli: CliSummary;
  command: string;
  observed?: boolean;
  session?: CliSession;
  resumePending?: boolean;
  runtime?: {
    marker?: string;
    observedModel?: string;
    userInputSinceActivity?: boolean;
    lastUserInputAt?: number;
    ready: boolean;
    shellReady?: boolean;
    status?: CliStatus;
    stallReason?: TeamStallReason;
    officialNotifyMode?: "poll" | "claude-file-changed";
    officialNotifyConnected?: boolean;
    officialNotifyDisabled?: boolean;
    officialNotifySessionId?: string;
    managed: boolean;
    /** A CLI typed in this shell puts the `iori` command's location on PATH. */
    commandPath?: boolean;
    /** Non-secret command route passed when the surviving PTY was spawned. */
    commandSession?: string;
    /** SHA-256 digests only. Never store the hook URL or launch values. */
    ptyEnvironmentHashes?: Record<string, string>;
    pendingCommand?: string;
    initialInput?: string;
    userTyping?: boolean;
    pasting?: boolean;
    pendingLines: {
      line: string;
      deliveryId?: string;
      officialBatchId?: string;
      officialState?: "in_flight" | "dispatched" | "uncertain";
      notification?: TerminalPendingNotification;
    }[];
    initialDeliveryIds?: string[];
  };
}
export interface WorktreeSetup {
  // Keep the original request until setup finishes, even when its temporary route is gone.
  automation?: { runId: string; instruction: string };
  command: string;
  rootPath: string;
}
export interface StoredWorktreeSetup extends WorktreeSetup {
  cliCommand?: string;
  state: "running" | "failed";
  exitCode?: number;
}
export interface StoredTerminal extends TerminalSummary {
  state: TerminalState;
  imageSequence: number;
  snapshot: {
    snapshotAnsi: string;
    scrollbackAnsi: string;
    oscLinks?: TerminalOscLinkRange[];
    frameRestoreAnsi?: string;
    rehydrateSequences: string;
    modes: TerminalModes;
    cols: number;
    rows: number;
    pendingEscapeTailAnsi?: string;
  } | null;
  createdAt: number;
}

interface TerminalRow {
  id: string;
  display_number: number | null;
  shell: string;
  cwd: string;
  title: string;
  state: StoredTerminal["state"];
  exit_code: number | null;
  cols: number;
  rows: number;
  last_desktop_cols: number;
  last_desktop_rows: number;
  restart_pending: number;
  snapshot_json: string | null;
  image_sequence: number;
  created_at: number;
}

type TerminalSummaryRow = Omit<TerminalRow, "snapshot_json">;

function toStoredTerminal(row: TerminalRow): StoredTerminal {
  return {
    ...toStoredTerminalSummary(row),
    snapshot:
      row.snapshot_json === null
        ? null
        : (JSON.parse(row.snapshot_json) as StoredTerminal["snapshot"]),
  };
}

function toStoredTerminalSummary(row: TerminalSummaryRow): StoredTerminal {
  return {
    id: row.id,
    ...(row.display_number === null
      ? {}
      : { displayNumber: row.display_number }),
    shell: row.shell,
    cwd: row.cwd,
    title: row.title,
    state: row.state,
    exitCode: row.exit_code,
    cols: row.cols,
    rows: row.rows,
    lastDesktopSize: {
      cols: row.last_desktop_cols,
      rows: row.last_desktop_rows,
    },
    restartPending: row.restart_pending !== 0,
    imageSequence: row.image_sequence,
    snapshot: null,
    createdAt: row.created_at,
  };
}

function worktreeKey(path: string) {
  const absolute = resolve(path);
  return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

const terminalsWithNumbers = `FROM terminals
  LEFT JOIN terminal_display_numbers ON terminal_display_numbers.terminal_id = terminals.id`;
const terminalSummaries = `SELECT id, shell, cwd, title, state, exit_code, cols, rows,
  last_desktop_cols, last_desktop_rows, restart_pending, image_sequence, created_at, display_number
  ${terminalsWithNumbers}`;
const terminalsWithFolders = `${terminalsWithNumbers}
  LEFT JOIN terminal_worktrees ON terminal_worktrees.terminal_id = terminals.id`;
const numberedFolders = `SELECT COALESCE(path, cwd) AS folder ${terminalsWithFolders}
  WHERE display_number IS NOT NULL`;

export function createTerminalsRepository(
  { database, transaction }: Connection,
  individuallyClosable: (id: string) => boolean,
) {
  const nextNumber = database.prepare(
    `INSERT INTO worktree_terminal_sequences (worktree_key, last_number) VALUES (?, 1)
     ON CONFLICT(worktree_key) DO UPDATE SET last_number = last_number + 1
     RETURNING last_number`,
  );
  const saveNumber = database.prepare(
    "INSERT INTO terminal_display_numbers (terminal_id, display_number) VALUES (?, ?)",
  );
  function assignDisplayNumber(id: string, key: string) {
    const sequence = nextNumber.get(key) as { last_number: number };
    saveNumber.run(id, sequence.last_number);
  }

  function initializeDisplayNumbers() {
    const saved = database
      .prepare(
        `SELECT id, created_at AS createdAt, COALESCE(path, cwd) AS folder, display_number
       ${terminalsWithFolders}`,
      )
      .all() as unknown as {
      id: string;
      createdAt: number;
      folder: string;
      display_number: number | null;
    }[];
    const missing = saved
      .filter(
        (row) => row.display_number === null && individuallyClosable(row.id),
      )
      .sort(creationOrder);
    transaction(() => {
      // A closed Terminal may have had a higher number than any surviving one.
      const ensureSequence = database.prepare(
        `INSERT INTO worktree_terminal_sequences (worktree_key, last_number) VALUES (?, ?)
         ON CONFLICT(worktree_key) DO UPDATE SET last_number = excluded.last_number
         WHERE last_number < excluded.last_number`,
      );
      for (const row of saved)
        if (row.display_number !== null)
          ensureSequence.run(worktreeKey(row.folder), row.display_number);
      for (const row of missing)
        assignDisplayNumber(row.id, worktreeKey(row.folder));
    });
  }
  initializeDisplayNumbers();

  function listTerminals(): StoredTerminal[] {
    const rows = database
      .prepare(`${terminalSummaries} ORDER BY created_at, id`)
      .all() as unknown as TerminalSummaryRow[];
    return rows.map(toStoredTerminalSummary);
  }

  function terminalSummary(id: string): StoredTerminal | undefined {
    const row = database
      .prepare(`${terminalSummaries} WHERE id = ?`)
      .get(id) as TerminalSummaryRow | undefined;
    return row ? toStoredTerminalSummary(row) : undefined;
  }

  function terminal(id: string): StoredTerminal | undefined {
    const row = database
      .prepare(
        `SELECT terminals.*, display_number ${terminalsWithNumbers} WHERE id = ?`,
      )
      .get(id) as TerminalRow | undefined;
    return row ? toStoredTerminal(row) : undefined;
  }

  const snapshotExists = database.prepare(
    "SELECT 1 FROM terminals WHERE id = ? AND snapshot_json IS NOT NULL AND snapshot_json <> ''",
  );
  function hasTerminalSnapshot(id: string) {
    return !!snapshotExists.get(id);
  }

  function setTerminalImageSequence(id: string, imageSequence: number): void {
    database
      .prepare("UPDATE terminals SET image_sequence = ? WHERE id = ?")
      .run(imageSequence, id);
  }

  function putTerminal(
    terminal: StoredTerminal,
    {
      numberOnCreate = !terminal.teamChild && !terminal.teamPreviousParent,
    } = {},
  ): void {
    transaction(() => {
      const exists = database
        .prepare("SELECT 1 FROM terminals WHERE id = ?")
        .get(terminal.id);
      if (exists) putTerminalCheckpoint(terminal);
      else {
        database
          .prepare(
            `INSERT INTO terminals
            (id, shell, cwd, title, state, exit_code, cols, rows, last_desktop_cols, last_desktop_rows, restart_pending, snapshot_json, image_sequence, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            terminal.id,
            terminal.shell,
            terminal.cwd,
            terminal.title,
            terminal.state,
            terminal.exitCode ?? null,
            terminal.cols,
            terminal.rows,
            terminal.lastDesktopSize.cols,
            terminal.lastDesktopSize.rows,
            terminal.restartPending ? 1 : 0,
            terminal.snapshot === null
              ? null
              : JSON.stringify(terminal.snapshot),
            terminal.imageSequence,
            terminal.createdAt,
          );
        if (numberOnCreate)
          assignDisplayNumber(
            terminal.id,
            worktreeKey(terminal.worktreePath ?? terminal.cwd),
          );
      }
      if (terminal.worktreePath)
        database
          .prepare(
            "INSERT OR IGNORE INTO terminal_worktrees (terminal_id, path) VALUES (?, ?)",
          )
          .run(terminal.id, terminal.worktreePath);
    });
  }

  function transferTerminalDisplayNumber(previous: string, next: string) {
    database
      .prepare(
        "UPDATE terminal_display_numbers SET terminal_id = ? WHERE terminal_id = ?",
      )
      .run(next, previous);
  }

  // Read both values together: a live parent acquires its number at handoff.
  const displayById = database.prepare(
    `SELECT path, display_number ${terminalsWithFolders} WHERE id = ?`,
  );
  function terminalDisplay(id: string, cwd: string) {
    const row = displayById.get(id) as
      { path: string | null; display_number: number | null } | undefined;
    return {
      worktreePath: row?.path ?? cwd,
      displayNumber: row?.display_number ?? undefined,
    };
  }

  function terminalWorktree(id: string): string | undefined {
    const row = database
      .prepare("SELECT path FROM terminal_worktrees WHERE terminal_id = ?")
      .get(id) as { path: string } | undefined;
    return row?.path;
  }

  function putTerminalSummary(terminal: StoredTerminal): void {
    database
      .prepare(
        `UPDATE terminals SET
          shell = ?, cwd = ?, title = ?, state = ?, exit_code = ?, cols = ?, rows = ?,
          last_desktop_cols = ?, last_desktop_rows = ?, restart_pending = ?
         WHERE id = ?`,
      )
      .run(
        terminal.shell,
        terminal.cwd,
        terminal.title,
        terminal.state,
        terminal.exitCode ?? null,
        terminal.cols,
        terminal.rows,
        terminal.lastDesktopSize.cols,
        terminal.lastDesktopSize.rows,
        terminal.restartPending ? 1 : 0,
        terminal.id,
      );
  }

  function putTerminalCheckpoint(terminal: StoredTerminal): void {
    database
      .prepare(
        `UPDATE terminals SET
          shell = ?, cwd = ?, title = ?, state = ?, exit_code = ?, cols = ?, rows = ?,
          last_desktop_cols = ?, last_desktop_rows = ?, restart_pending = ?, snapshot_json = ?
         WHERE id = ?`,
      )
      .run(
        terminal.shell,
        terminal.cwd,
        terminal.title,
        terminal.state,
        terminal.exitCode ?? null,
        terminal.cols,
        terminal.rows,
        terminal.lastDesktopSize.cols,
        terminal.lastDesktopSize.rows,
        terminal.restartPending ? 1 : 0,
        terminal.snapshot === null ? null : JSON.stringify(terminal.snapshot),
        terminal.id,
      );
  }

  function removeTerminal(id: string): void {
    transaction(() => {
      const row = database.prepare(`${numberedFolders} AND id = ?`).get(id);
      database.prepare("DELETE FROM terminals WHERE id = ?").run(id);
      if (!row) return;
      const key = worktreeKey(String(row.folder));
      for (const other of database.prepare(numberedFolders).iterate()) {
        if (worktreeKey(String(other.folder)) === key) return;
      }
      database
        .prepare(
          "DELETE FROM worktree_terminal_sequences WHERE worktree_key = ?",
        )
        .run(key);
    });
  }
  function terminalSetup(id: string): StoredWorktreeSetup | undefined {
    const row = database
      .prepare("SELECT value_json FROM terminal_setups WHERE terminal_id = ?")
      .get(id) as { value_json: string } | undefined;
    return row
      ? (JSON.parse(row.value_json) as StoredWorktreeSetup)
      : undefined;
  }

  function saveTerminalSetup(
    id: string,
    setup: StoredWorktreeSetup | undefined,
  ): void {
    if (setup)
      database
        .prepare(
          "INSERT INTO terminal_setups(terminal_id, value_json) VALUES (?, ?) ON CONFLICT(terminal_id) DO UPDATE SET value_json = excluded.value_json",
        )
        .run(id, JSON.stringify(setup));
    else
      database
        .prepare("DELETE FROM terminal_setups WHERE terminal_id = ?")
        .run(id);
  }

  function terminalCommand(id: string): StoredCommand | undefined {
    const row = database
      .prepare("SELECT value_json FROM terminal_commands WHERE terminal_id = ?")
      .get(id);
    return row
      ? (JSON.parse(String(row.value_json)) as StoredCommand)
      : undefined;
  }
  function commandTerminal(
    path: string,
    commandId: string,
    state: TerminalRunCommand["state"],
  ): string | undefined {
    const row = database
      .prepare(
        `SELECT terminal_id FROM terminal_commands JOIN terminal_worktrees USING (terminal_id) JOIN terminals ON terminals.id = terminal_id
      WHERE path = ? AND json_extract(value_json,'$.commandId') = ? AND json_extract(value_json,'$.state') = ? ORDER BY created_at DESC LIMIT 1`,
      )
      .get(path, commandId, state);
    return row && String(row.terminal_id);
  }
  function saveTerminalCommand(id: string, command: StoredCommand) {
    database
      .prepare(
        "INSERT INTO terminal_commands(terminal_id, value_json) VALUES(?, ?) ON CONFLICT(terminal_id) DO UPDATE SET value_json=excluded.value_json",
      )
      .run(id, JSON.stringify(command));
  }
  function markTerminalsForRestart(): StoredTerminal[] {
    for (const terminal of listTerminals()) {
      const command = terminalCommand(terminal.id);
      if (command?.state === "running") {
        saveTerminalCommand(terminal.id, { ...command, state: "exited" });
        terminal.state = "exited";
        terminal.restartPending = false;
        putTerminalSummary(terminal);
      }
      const cli = terminalCli(terminal.id);
      if (cli && terminal.state === "running")
        setTerminalCli(terminal.id, { ...cli, resumePending: true });
    }
    database
      .prepare(
        "UPDATE terminals SET state = 'exited', restart_pending = 1 WHERE state = 'running'",
      )
      .run();
    return listTerminals();
  }

  function terminalCli(id: string): StoredCli | undefined {
    const row = database
      .prepare("SELECT value FROM terminal_clis WHERE terminal_id = ?")
      .get(id) as { value: string } | undefined;
    return row ? JSON.parse(row.value) : undefined;
  }
  function setTerminalCli(id: string, cli?: StoredCli): void {
    if (!cli) {
      database
        .prepare("DELETE FROM terminal_clis WHERE terminal_id = ?")
        .run(id);
      return;
    }
    database
      .prepare(
        "INSERT INTO terminal_clis (terminal_id, value) VALUES (?, ?) ON CONFLICT(terminal_id) DO UPDATE SET value = excluded.value",
      )
      .run(id, JSON.stringify(cli));
  }
  return {
    terminalCommand,
    saveTerminalCommand,
    commandTerminal,
    listTerminals,
    terminalSummary,
    terminal,
    hasTerminalSnapshot,
    setTerminalImageSequence,
    putTerminal,
    transferTerminalDisplayNumber,
    terminalDisplay,
    terminalWorktree,
    putTerminalSummary,
    putTerminalCheckpoint,
    removeTerminal,
    terminalSetup,
    saveTerminalSetup,
    markTerminalsForRestart,
    terminalCli,
    setTerminalCli,
  };
}
