import { readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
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
