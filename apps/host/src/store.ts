import { dirname, resolve } from "node:path";
import { createEventsStore } from "./teams/events-store.ts";
import { createStorageCleanup } from "./teams/storage-cleanup.ts";
import { createFinalScreensRepository } from "./store/final-screens.ts";
import { openConnection } from "./store/connection.ts";
export type { StoreContext, Mutation } from "./store/connection.ts";
export {
  INVITE_LIFETIME_MS,
  type CurrentInvite,
  type HostIdentity,
} from "./store/devices.ts";
export type {
  StoredCli,
  StoredTerminal,
  StoredWorktreeSetup,
  WorktreeSetup,
} from "./store/terminals.ts";
import { createAutomationsRepository } from "./store/automations.ts";
import { createDevicesRepository } from "./store/devices.ts";
import { createFoldersRepository } from "./store/folders.ts";
import { createForgeRepository } from "./store/forge.ts";
import { createSettingsRepository } from "./store/settings.ts";
import { createSnippetsRepository } from "./store/snippets.ts";
import { createTeamsRepository } from "./store/teams.ts";
import { createTerminalsRepository } from "./store/terminals.ts";

function repositories(path: string) {
  const connection = openConnection(path);
  const teams = createTeamsRepository(connection);
  const files = resolve(dirname(path), "team-files");
  const readers = new Map<string, number>();
  const screens = createFinalScreensRepository(connection);
  return {
    publicTerminal(id: string) {
      if (teams.isPreviousParent(id) || screens.hasFinalScreen(id))
        return false;
      const child = teams.teamChildIdentityByTerminal(id);
      return !child || !screens.isFinishedChild(child.child);
    },
    close: () => connection.database.close(),
    transaction: connection.transaction,
    replayOperation: connection.replayOperation,
    terminalOperationResult: connection.terminalOperationResult,
    saveTerminalOperationResult: connection.saveTerminalOperationResult,
    ...createAutomationsRepository(connection),
    ...createDevicesRepository(connection),
    ...createFoldersRepository(connection),
    ...createForgeRepository(connection),
    ...createSettingsRepository(connection),
    ...createSnippetsRepository(connection),
    ...teams,
    ...createEventsStore(connection, teams, files, readers),
    ...createStorageCleanup(connection, files, readers),
    ...screens,
    ...createTerminalsRepository(
      connection,
      (id) =>
        !teams.teamChildIdentityByTerminal(id) && !teams.isPreviousParent(id),
    ),
  };
}

type Repositories = ReturnType<typeof repositories>;
export interface HostStore extends Repositories {}
export class HostStore {
  onWorktreeRemoved?: (path: string) => Promise<void>;
  workspaceIndex?: Pick<
    import("./workspace.ts").WorkspaceService,
    "known" | "refresh" | "setCreating"
  >;
  constructor(path: string) {
    Object.assign(this, repositories(path));
  }
}
