import {
  parseResult,
  type FolderHistoryItem,
  type Worktree,
} from "@iori/protocol";
import { native } from "../native.ts";
import { hostPathKey, samePath } from "../host-path.ts";
import type { HistorySyncState } from "./types.ts";

export interface CachedWorktreeItem {
  path: string;
  branch?: string;
  createdAt?: number;
  detached: boolean;
  primary: boolean;
}
export interface CachedFolderItem {
  path: string;
  workspacePath: string;
  kind: "folder" | "git";
  openedAt: number;
  inSidebar: boolean;
  sidebarPosition?: number;
  worktrees?: CachedWorktreeItem[];
}
export interface CachedWorkspaceCatalog {
  schemaVersion: 1;
  hostPublicKey: string;
  syncedAt: number;
  folders: CachedFolderItem[];
}

const scope = (key: string) => `workspace-catalog:${key}`;

// Project in both directions. Live worktree flags and any future fields never
// cross the persistence boundary.
function displayFields(folders: FolderHistoryItem[]): CachedFolderItem[] {
  return folders.map(
    ({
      path,
      workspacePath,
      kind,
      openedAt,
      inSidebar,
      sidebarPosition,
      worktrees,
    }) => ({
      path,
      workspacePath,
      kind,
      openedAt,
      inSidebar,
      ...(sidebarPosition === undefined ? {} : { sidebarPosition }),
      ...(worktrees
        ? {
            worktrees: worktrees.map(
              ({ path, branch, createdAt, detached, primary }) => ({
                path,
                detached,
                primary,
                ...(branch === undefined ? {} : { branch }),
                ...(createdAt === undefined ? {} : { createdAt }),
              }),
            ),
          }
        : {}),
    }),
  );
}

export function cachedCatalogToFolderHistory(
  catalog: CachedWorkspaceCatalog,
): FolderHistoryItem[] {
  return displayFields(catalog.folders);
}

// A slow write must not restore a catalog after the registration is removed.
const writes = new Map<string, Promise<void>>();
function write(hostKey: string, value: CachedWorkspaceCatalog | null) {
  const pending = writes.get(hostKey);
  const operation = (pending ?? Promise.resolve())
    .catch(() => {})
    .then(() => native.saveView(scope(hostKey), value))
    .finally(() => {
      if (writes.get(hostKey) === operation) writes.delete(hostKey);
    });
  writes.set(hostKey, operation);
  return operation;
}

export async function loadCachedWorkspaceCatalog(
  hostKey: string,
): Promise<CachedWorkspaceCatalog | null> {
  try {
    await writes.get(hostKey);
    const data = await native.loadView<CachedWorkspaceCatalog>(scope(hostKey));
    if (
      data?.schemaVersion !== 1 ||
      data.hostPublicKey !== hostKey ||
      !Number.isSafeInteger(data.syncedAt) ||
      data.syncedAt < 0
    )
      return null;
    const { folders } = parseResult("folders.history", {
      folders: data.folders,
    });
    return {
      schemaVersion: 1,
      hostPublicKey: hostKey,
      syncedAt: data.syncedAt,
      folders: displayFields(folders),
    };
  } catch {
    return null;
  }
}

export function saveCachedWorkspaceCatalog(
  hostKey: string,
  folders: FolderHistoryItem[],
  syncedAt = Date.now(),
): Promise<void> {
  return write(hostKey, {
    schemaVersion: 1,
    hostPublicKey: hostKey,
    syncedAt,
    folders: displayFields(folders),
  });
}
export function clearCachedWorkspaceCatalog(hostKey: string): Promise<void> {
  return write(hostKey, null);
}

export type HistoryRequest = {
  connectionId: string;
  full?: Promise<void>;
  priority?: { path: string; ready: Promise<void> };
  changes: Map<string, Worktree[]>;
  sidebarEdits: Map<string, FolderHistoryItem | undefined>;
};

// One instance per registration. A partial result can establish the presence
// of a path, but only a full read establishes absence.
export class WorkspaceHistory {
  folders: FolderHistoryItem[] = [];
  state: HistorySyncState = "idle";
  cachedSyncedAt?: number;
  hasConfirmedFullHistory = false;
  request?: HistoryRequest;
  error?: string;
  private received = false;
  private disposed = false;
  private confirmed: FolderHistoryItem[] = [];

  get verifiedFolders() {
    return this.confirmed;
  }

  restore(catalog: CachedWorkspaceCatalog) {
    if (this.disposed || this.received) return false;
    this.folders = cachedCatalogToFolderHistory(catalog);
    this.cachedSyncedAt = catalog.syncedAt;
    this.state = this.error ? "error" : this.request ? "reloading" : "cached";
    return true;
  }

  begin(connectionId: string): HistoryRequest {
    this.state =
      this.received || this.cachedSyncedAt !== undefined
        ? "reloading"
        : "loading";
    this.error = undefined;
    this.hasConfirmedFullHistory = false;
    this.confirmed = [];
    this.request = {
      connectionId,
      changes: new Map(),
      sidebarEdits: new Map(),
    };
    return this.request;
  }

  receive(
    request: HistoryRequest,
    folders: FolderHistoryItem[],
    partial: boolean,
  ) {
    if (request !== this.request || (partial && !folders.length)) return false;
    this.received = true;
    for (const [path, opened] of request.sidebarEdits)
      folders = editSidebar(folders, path, opened);
    const next = folders.map((folder) => {
      const worktrees = request.changes.get(hostPathKey(folder.workspacePath));
      return worktrees ? { ...folder, worktrees } : folder;
    });
    if (partial) {
      const merge = (previous: FolderHistoryItem[]) => [
        ...next,
        ...previous.filter(
          (folder) => !next.some((item) => samePath(item.path, folder.path)),
        ),
      ];
      this.confirmed = merge(this.confirmed);
      this.folders = merge(this.folders);
    } else {
      this.folders = this.confirmed = next;
      this.request = undefined;
      this.state = "live";
      this.error = undefined;
      this.hasConfirmedFullHistory = true;
    }
    return true;
  }

  // Apply only the actual change to an in-flight response. Copying an
  // entire workspace here could promote other, cached rows to live ones.
  editSidebar(path: string, opened?: FolderHistoryItem) {
    this.received = true;
    this.request?.sidebarEdits.set(path, opened);
    this.folders = editSidebar(this.folders, path, opened);
    this.confirmed = editSidebar(this.confirmed, path, opened);
  }

  save(hostKey: string) {
    if (!this.hasConfirmedFullHistory) return;
    this.cachedSyncedAt = Date.now();
    void saveCachedWorkspaceCatalog(
      hostKey,
      this.confirmed,
      this.cachedSyncedAt,
    ).catch(() => undefined);
  }

  findConfirmed(path: string) {
    return this.confirmed.find((folder) =>
      folder.kind === "git"
        ? folder.worktrees?.some((tree) => samePath(tree.path, path))
        : samePath(folder.path, path),
    );
  }

  changeWorktrees(path: string, worktrees: Worktree[]) {
    this.request?.changes.set(hostPathKey(path), worktrees);
    const replace = (folder: FolderHistoryItem) =>
      samePath(folder.workspacePath, path) ? { ...folder, worktrees } : folder;
    const confirmed = this.confirmed;
    this.confirmed = confirmed.map(replace);
    this.folders =
      this.folders === confirmed ? this.confirmed : this.folders.map(replace);
  }

  disconnect() {
    this.request = undefined;
    // A complete list remains browsable offline until the next read begins.
    if (!this.hasConfirmedFullHistory) this.confirmed = [];
    this.error = undefined;
    this.state =
      this.received || this.cachedSyncedAt !== undefined ? "cached" : "idle";
  }
  dispose() {
    this.disposed = true;
    this.hasConfirmedFullHistory = false;
    this.folders = [];
    this.received = false;
    this.cachedSyncedAt = undefined;
    this.disconnect();
  }
}

function editSidebar(
  folders: FolderHistoryItem[],
  path: string,
  opened?: FolderHistoryItem,
) {
  const others = folders
    .filter((item) => item.path !== opened?.path)
    .map((item) =>
      item.workspacePath === path ? { ...item, inSidebar: false } : item,
    );
  return opened ? [opened, ...others] : others;
}
