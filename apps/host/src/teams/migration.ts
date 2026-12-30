import { randomUUID } from "node:crypto";
import { readdir, rm } from "node:fs/promises";
import { basename, resolve } from "node:path";
import type { Connection } from "../store/connection.ts";
import type {
  createTeamsRepository,
  createTaskJournal,
  EventRecord,
  EventFile,
} from "../store/teams.ts";
import type { HostStore } from "../store.ts";
import { saveTerminalScreen } from "../store/final-screens.ts";
import type { PtyScreen } from "../terminal/daemon/protocol.ts";
import type { TeamChild } from "./records.ts";

type Sessions = Map<string, boolean>;

function targets(store: HostStore, sessions: Sessions) {
  const conversations = new Map(
    store.teamConversations().map((c) => [c.id, c]),
  );
  const tasks = new Map(store.teamTasks().map((task) => [task.id, task]));
  const children = store.teamChildren();
  const owners = new Map<string, number>();
  function count(id?: string) {
    if (id) owners.set(id, (owners.get(id) ?? 0) + 1);
  }
  for (const c of conversations.values()) {
    count(c.terminalId);
    count(c.previousParentTerminalId);
  }
  for (const child of children) count(child.terminalId);
  const result = new Map<string, TeamChild | undefined>();
  function consider(id: string, child?: TeamChild) {
    if (
      owners.get(id) !== 1 ||
      (sessions.has(id) && sessions.get(id) !== false) ||
      store.hasFinalScreen(id) ||
      !store.hasTerminalSnapshot(id) ||
      store.terminalCli(id)?.resumePending ||
      store.terminalSetup(id)?.state === "running" ||
      store.terminalCommand(id)?.state === "running"
    )
      return;
    result.set(id, child);
  }
  for (const child of children) {
    const parent = conversations.get(child.conversation);
    if (
      !parent?.terminalId ||
      !child.terminalId ||
      child.pendingWorktree ||
      tasks.get(child.task)?.conversation !== parent.id
    )
      continue;
    if (
      child.state === "finished" ||
      (["stopped", "reported", "failed"].includes(child.state) &&
        !sessions.has(parent.terminalId) &&
        !store.terminalSummary(parent.terminalId))
    )
      consider(child.terminalId, child);
  }
  for (const c of conversations.values())
    if (c.terminalId && c.previousParentTerminalId)
      consider(c.previousParentTerminalId);
  return result;
}

export async function migrateFinalScreens(
  store: HostStore,
  root: string,
  screens: Pick<PtyScreen, "id" | "live">[],
  remove: (id: string) => Promise<void>,
) {
  const sessions: Sessions = new Map(screens.map((s) => [s.id, s.live]));
  const images = resolve(root, "terminal-images");
  const directories = new Set(await readdir(images).catch(() => []));
  async function cleanup(id: string, migrated = false) {
    if (sessions.get(id) === false || (migrated && !sessions.has(id)))
      await remove(id).catch(() =>
        console.warn("iori-host final screen cleanup failed"),
      );
    if (directories.has(id))
      await rm(resolve(images, id), { recursive: true, force: true }).catch(
        () => {},
      );
  }
  for (const id of store.listFinalScreenIds()) await cleanup(id);
  const before = targets(store, sessions);
  if (!before.size) return;
  try {
    await store.backupBeforeFinalScreens();
  } catch {
    console.warn(
      "iori-host final screen backup failed, keeping existing terminals",
    );
    return;
  }
  const migrated = store.transaction(() => {
    const verified = new Map<string, string | undefined>();
    for (const [id, child] of targets(store, sessions)) {
      if (!before.has(id) || before.get(id)?.id !== child?.id) continue;
      const missing = child?.candidate && !child.candidate.cliName;
      const screen = saveTerminalScreen(store, id, child);
      if (!screen) throw new Error("Missing final screen");
      if (missing && child && screen.cliName) store.saveMigratedChild(child);
      store.removeTerminal(id);
      verified.set(id, screen.cliName);
    }
    store.verifyFinalScreens(verified);
    return verified;
  });
  for (const id of migrated.keys()) await cleanup(id, true);
}

type HistoricalEvent = { record: EventRecord; files: EventFile[] };

// Run before the manager accepts sends. A crash between tasks may leave a
// complete task in the journal. Never re-import a native send as a legacy one.
export async function migrateLegacyRecords(
  connection: Connection,
  teams: ReturnType<typeof createTeamsRepository>,
  journal: ReturnType<typeof createTaskJournal>,
  now: number,
  inspectFile: (
    path: string,
    role: EventFile["role"],
    owners: Set<string>,
  ) => Promise<EventFile>,
) {
  const { database, transaction } = connection;
  if (
    database
      .prepare(
        "SELECT 1 FROM team_storage_settings WHERE migration_completed_at IS NOT NULL",
      )
      .get()
  )
    return;
  const groups = Map.groupBy(teams.teamChildren(), (c) => c.task);
  const exists = database.prepare(
    "SELECT 1 FROM team_task_events WHERE task_id=? AND source_key=?",
  );
  for (const task of teams.teamTasks()) {
    const children = (groups.get(task.id) ?? [])
      .filter((c) => c.conversation === task.conversation)
      .sort((a, b) => a.createdAt - b.createdAt);
    const owners = new Set(children.map((c) => c.id));
    // Older handoffs can quote the same report many times. Read it once and
    // give each reference its own identity without retaining its text.
    const inspected = new Map<string, EventFile>();
    async function legacyFile(path: string, role: EventFile["role"]) {
      const prior = inspected.get(path);
      if (prior) return { ...prior, file_id: randomUUID(), role };
      const file = await inspectFile(path, role, owners);
      inspected.set(path, file);
      return file;
    }
    const revisions = new Set(
      task.revisions.map((r) => r.file).filter(Boolean),
    );
    const events: HistoricalEvent[] = [];
    for (const [index, c] of children.entries()) {
      const base = {
        taskId: task.id,
        conversationId: c.conversation,
        childId: c.id,
        candidate: c.candidate,
        difficulty: c.difficulty,
        sender: "orchestrator" as const,
      };
      function add(
        source: string,
        record: Pick<EventRecord, "kind"> & Partial<EventRecord>,
        files: EventFile[] = [],
      ) {
        events.push({
          record: {
            ...base,
            ...record,
            sourceKey: JSON.stringify([c.id, source]),
          },
          files,
        });
      }
      const pending = new Set([
        ...(c.pendingMessageFiles ?? []),
        ...(c.resumeFile ? [c.resumeFile] : []),
      ]);
      const files: EventFile[] = [];
      if (c.requestFile && !revisions.has(c.requestFile))
        files.push(await legacyFile(c.requestFile, "legacy_composite"));
      for (const path of c.quotedReports ?? [])
        files.push(await legacyFile(path, "quoted"));
      add(
        "request",
        {
          kind: index ? "handoff" : "delegated",
          at: c.createdAt,
          recipientChildId: c.id,
          handoffFromChildId: c.handoffFrom,
        },
        files,
      );
      const messages = new Set([...(c.messageFiles ?? []), ...pending]);
      for (const [i, path] of [...messages].entries()) {
        const name = basename(path);
        if (
          name.startsWith("discard-") ||
          revisions.has(path) ||
          path === c.requestFile
        )
          continue;
        const kind = name.startsWith("answer-")
          ? "answer"
          : name.startsWith("revise-")
            ? "revise"
            : "request";
        add(
          "message/" + i,
          {
            kind,
            recipientChildId: c.id,
            legacyRevision: kind === "revise",
            deliveryStatus: pending.has(path) ? "pending" : undefined,
          },
          [await legacyFile(path, "message")],
        );
      }
      for (const [kind, paths] of [
        ["question", c.questionFiles],
        ["report", c.reportFiles],
      ] as const) {
        for (const [i, path] of paths.entries()) {
          add(
            kind + "/" + i,
            {
              kind,
              sender: "child",
              parentNoticePending: c.parentNoticePending,
            },
            [await legacyFile(path, "message")],
          );
        }
      }
      for (const [i, entry] of (c.inputs ?? []).entries())
        add("input/" + i, { kind: "input", at: entry.at, inputIndex: i });
      if (c.decision) add("decision", { kind: "decision", at: c.decidedAt });
    }
    const seen = new Set<string>();
    for (const [i, r] of task.revisions.entries()) {
      if (r.file && seen.has(r.file)) continue;
      if (r.file) seen.add(r.file);
      const child = children.find((c) => c.id === r.child);
      const original = r.file ? await legacyFile(r.file, "message") : undefined;
      if (original?.content_status !== "available") {
        // A composite request can be the last surviving copy of a revision.
        // Protect that request without inferring a quotation from its text.
        for (const { record, files } of events) {
          if (
            files.some((f) => f.role === "legacy_composite") &&
            (record.childId === r.child ||
              (record.at !== undefined && record.at >= r.at))
          )
            record.legacyRevision = true;
        }
      }
      events.push({
        record: {
          taskId: task.id,
          conversationId: task.conversation,
          childId: r.child,
          kind: "revise",
          sender: "orchestrator",
          recipientChildId: r.child,
          at: r.at,
          candidate: r.candidate,
          deliveryStatus:
            r.file &&
            (child?.pendingMessageFiles?.includes(r.file) ||
              child?.resumeFile === r.file)
              ? "pending"
              : undefined,
          sourceKey: "revision/" + i,
          legacyRevision: true,
        },
        files: original ? [original] : [],
      });
    }
    // Stable sort preserves the array order for undated entries.
    events.sort(
      (a, b) => (a.record.at ?? Infinity) - (b.record.at ?? Infinity),
    );
    transaction(() => {
      for (const { record, files } of events) {
        if (!exists.get(task.id, record.sourceKey!))
          journal.append(record, files);
      }
    });
  }
  transaction(() => {
    for (const c of teams.teamConversations()) {
      if (c.closedAt !== undefined && c.migrationGraceStartAt === undefined)
        teams.putTeamConversation({ ...c, migrationGraceStartAt: now });
    }
    database
      .prepare("UPDATE team_storage_settings SET migration_completed_at=?")
      .run(now);
  });
}
