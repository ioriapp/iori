import { parseGitWorktrees } from "./worktree-list.ts";
import { homedir } from "node:os";
import { batchChanges } from "./change-batch.ts";
import {
  readWorktreeCreatedAt,
  worktreeStateReader,
} from "./worktree-state.ts";
import {
  createConcurrencyLimiter,
  mapWithConcurrency,
} from "./resource-limits.ts";
import { spawn } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import { mkdir, realpath, readdir, readFile, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  normalize,
  resolve,
  relative,
  sep,
} from "node:path";
import type {
  Event,
  FolderEntry,
  FolderHistoryItem,
  ProtocolErrorCode,
  ResultByMethod,
  Worktree,
} from "@iori/protocol";
import { isValidFolderName, MAX_FRAME_BYTES } from "@iori/protocol";
import { HostStore, type Mutation, type StoreContext } from "./store.ts";
import { folderRoots } from "./folders-native.ts";

const WORKSPACE_READ_CONCURRENCY = 4;
const compareWorkspace = createConcurrencyLimiter(WORKSPACE_READ_CONCURRENCY);

interface ListedWorktree extends Worktree {
  gitDirectory?: string;
  head?: string;
}

interface GitWorktree extends ListedWorktree {
  gitDirectory: string;
}

interface GitWorkspace {
  worktreesModified?: number;
  workspacePath: string;
  commonDirectory: string;
  worktrees: GitWorktree[];
}

interface GitCommandResult {
  exitCode: number;
  stdout: string;
}

export class WorkspaceError extends Error {
  readonly code: ProtocolErrorCode;

  constructor(code: ProtocolErrorCode) {
    super(code);
    this.name = "WorkspaceError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function filesystemErrorCode(error: unknown): ProtocolErrorCode {
  if (!isRecord(error) || typeof error.code !== "string") {
    return "internal_error";
  }
  switch (error.code) {
    case "ENOENT":
      return "path_not_found";
    case "EEXIST":
      return "already_exists";
    case "ENOTDIR":
      return "not_a_directory";
    case "EACCES":
    case "EPERM":
      return "permission_denied";
    default:
      return "internal_error";
  }
}

function requireHostPath(path: string): string {
  if (!path.includes("\0") && isAbsolute(path)) return path;
  throw new WorkspaceError("invalid_request");
}

function outputLine(value: string): string {
  return value.endsWith("\r\n")
    ? value.slice(0, -2)
    : value.endsWith("\n")
      ? value.slice(0, -1)
      : value;
}

function runGit(args: string[]): Promise<GitCommandResult> {
  return new Promise((resolveResult, reject) => {
    const process = spawn("git", args, {
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
    let stdout = "";
    process.stdout.setEncoding("utf8");
    process.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    process.once("error", reject);
    process.once("close", (code) => {
      resolveResult({ exitCode: code ?? 1, stdout });
    });
  });
}

function publicWorktrees(
  worktrees: ListedWorktree[],
  removing: ReadonlyMap<string, number>,
): Worktree[] {
  return worktrees.map(
    ({ gitDirectory: _gitDirectory, head: _head, ...item }) => ({
      ...item,
      ...(removing.has(item.path) ? { removing: true } : {}),
    }),
  );
}

async function worktreeGitDirectory(path: string): Promise<string | undefined> {
  const dotGitPath = join(path, ".git");
  try {
    const info = await stat(dotGitPath);
    if (info.isDirectory()) return await realpath(dotGitPath);
    if (!info.isFile()) return undefined;
    const content = await readFile(dotGitPath, "utf8");
    const match = /^gitdir: (.+)$/mu.exec(content);
    if (!match?.[1]) return undefined;
    return await realpath(resolve(path, match[1]));
  } catch {
    return undefined;
  }
}

async function pathIsDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (filesystemErrorCode(error) === "path_not_found") return false;
    if (filesystemErrorCode(error) === "not_a_directory") return false;
    return true;
  }
}

async function readGitWorktrees(commonDirectory: string) {
  const result = await runGit([
    "--git-dir",
    commonDirectory,
    "worktree",
    "list",
    "--porcelain",
    "-z",
  ]);
  if (result.exitCode !== 0) throw new WorkspaceError("internal_error");
  const records = parseGitWorktrees(result.stdout).filter(
    (worktree) => !worktree.bare,
  );
  const paths = await mapWithConcurrency(
    records,
    WORKSPACE_READ_CONCURRENCY,
    async ({ path, branch, detached, head }) => {
      const canonical = await realpath(normalize(path)).catch((error) => {
        if (
          ["path_not_found", "not_a_directory"].includes(
            filesystemErrorCode(error),
          )
        )
          return undefined;
        throw error;
      });
      if (canonical && (await pathIsDirectory(canonical)))
        return { path: canonical, branch, detached, head };
    },
  );
  const existing = await mapWithConcurrency(
    paths.filter((item) => item !== undefined),
    WORKSPACE_READ_CONCURRENCY,
    async (item, index): Promise<ListedWorktree> => {
      const primary = index === 0;
      const gitDirectory = await worktreeGitDirectory(item.path);
      const createdAt = primary
        ? undefined
        : await readWorktreeCreatedAt(item.path, gitDirectory);
      return { ...item, primary, gitDirectory, createdAt };
    },
  );
  return { records, existing };
}

async function listGitWorktrees(
  commonDirectory: string,
  store: HostStore,
): Promise<GitWorktree[]> {
  const { records, existing } = await readGitWorktrees(commonDirectory);
  const primaryPath = existing[0]?.path;
  if (!primaryPath) return [];
  if (records[0] && relative(normalize(records[0].path), primaryPath) === "") {
    const registered = new Set(records.map((item) => normalize(item.path)));
    for (const path of store.allocatedWorktrees(primaryPath)) {
      if (!registered.has(path))
        await store.releaseMissingWorktreePort(path, primaryPath);
    }
  }
  for (const worktree of existing)
    worktree.port = await store.ensureWorktreePort(worktree.path, primaryPath);
  return existing.map((item) => ({
    ...item,
    gitDirectory: item.gitDirectory ?? commonDirectory,
  }));
}

async function locateGitWorkspace(path: string) {
  let topLevel: GitCommandResult;
  let common: GitCommandResult;
  try {
    [topLevel, common] = await Promise.all([
      runGit(["-C", path, "rev-parse", "--show-toplevel"]),
      runGit([
        "-C",
        path,
        "rev-parse",
        "--path-format=absolute",
        "--git-common-dir",
      ]),
    ]);
  } catch {
    return undefined;
  }
  if (topLevel.exitCode !== 0 || common.exitCode !== 0) return undefined;
  const commonDirectoryOutput = outputLine(common.stdout);
  if (!isAbsolute(commonDirectoryOutput)) return undefined;
  const commonDirectory = await realpath(commonDirectoryOutput).catch(() => {
    throw new WorkspaceError("internal_error");
  });
  return { commonDirectory, topLevel: outputLine(topLevel.stdout) };
}

async function worktreesModified(commonDirectory: string) {
  return stat(join(commonDirectory, "worktrees"))
    .then((info) => info.mtimeMs)
    .catch(() => undefined);
}

async function inspectGitWorkspace(
  path: string,
  list: (directory: string) => Promise<GitWorktree[]>,
): Promise<GitWorkspace | undefined> {
  const repository = await locateGitWorkspace(path);
  if (!repository) return undefined;
  const { commonDirectory, topLevel } = repository;
  const modified = await worktreesModified(commonDirectory);
  const worktrees = await list(commonDirectory);
  const primary = worktrees.find((worktree) => worktree.primary);
  return {
    workspacePath: primary?.path ?? (await realpath(normalize(topLevel))),
    commonDirectory,
    worktreesModified: modified,
    worktrees,
  };
}

async function browseRoots(): Promise<ResultByMethod["folders.browse"]> {
  return { homePath: homedir(), entries: await folderRoots() };
}

export async function createFolder(
  parentPath: string,
  name: string,
): Promise<ResultByMethod["folders.create"]> {
  try {
    const realParent = await realpath(requireHostPath(parentPath));
    if (!(await stat(realParent)).isDirectory())
      throw new WorkspaceError("not_a_directory");
    if (!isValidFolderName(name, process.platform === "win32"))
      throw new WorkspaceError("invalid_request");
    const target = join(realParent, name);
    await mkdir(target);
    return { path: await realpath(target) };
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(filesystemErrorCode(error));
  }
}

export async function browseFolders(
  requestedPath?: string,
): Promise<ResultByMethod["folders.browse"]> {
  if (requestedPath === undefined) return browseRoots();
  try {
    const path = requireHostPath(requestedPath);
    const canonicalPath = await realpath(path);
    const directory = await stat(canonicalPath);
    if (!directory.isDirectory()) throw new WorkspaceError("not_a_directory");
    const children = await readdir(canonicalPath, { withFileTypes: true });
    const entries: FolderEntry[] = [];
    for (const child of children) {
      const childPath = join(canonicalPath, child.name);
      if (child.isDirectory()) {
        entries.push({ name: child.name, path: childPath });
      } else if (child.isSymbolicLink() && (await pathIsDirectory(childPath))) {
        entries.push({ name: child.name, path: childPath });
      }
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    const parentPath = dirname(canonicalPath);
    return {
      homePath: homedir(),
      path: canonicalPath,
      ...(parentPath === canonicalPath ? {} : { parentPath }),
      entries,
    };
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(filesystemErrorCode(error));
  }
}

async function inspectOpenedFolder(
  requestedPath: string,
  store: HostStore,
  inspect: (path: string) => Promise<GitWorkspace | undefined>,
): Promise<{ folder: FolderHistoryItem; workspace?: GitWorkspace }> {
  try {
    const path = requireHostPath(requestedPath);
    const canonicalPath = await realpath(path);
    const info = await stat(canonicalPath);
    if (!info.isDirectory()) throw new WorkspaceError("not_a_directory");
    const gitWorkspace = await inspect(canonicalPath);
    return {
      folder: {
        port: await store.ensureWorktreePort(
          gitWorkspace?.workspacePath ?? canonicalPath,
        ),
        path: canonicalPath,
        workspacePath: gitWorkspace?.workspacePath ?? canonicalPath,
        kind: gitWorkspace ? "git" : "folder",
        openedAt: Date.now(),
        inSidebar: true,
        ...(gitWorkspace
          ? { worktrees: publicWorktrees(gitWorkspace.worktrees, new Map()) }
          : {}),
      },
      ...(gitWorkspace ? { workspace: gitWorkspace } : {}),
    };
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(filesystemErrorCode(error));
  }
}

async function worktreeWatchDirectories(
  commonDirectory: string,
  worktrees: GitWorktree[],
): Promise<string[]> {
  const directories = new Set([commonDirectory]);
  for (const refDir of ["refs", "logs/refs"]) {
    const walk = async (path: string): Promise<void> => {
      for (const entry of await readdir(path, { withFileTypes: true }).catch(
        () => [],
      ))
        if (entry.isDirectory()) await walk(join(path, entry.name));
      if (await pathIsDirectory(path)) directories.add(path);
    };
    await walk(join(commonDirectory, refDir));
  }
  const metadataDirectory = join(commonDirectory, "worktrees");
  if (await pathIsDirectory(metadataDirectory))
    directories.add(metadataDirectory);
  const reftableDirectory = join(commonDirectory, "reftable");
  if (await pathIsDirectory(reftableDirectory))
    directories.add(reftableDirectory);
  for (const worktree of worktrees) {
    directories.add(dirname(worktree.path));
    directories.add(worktree.gitDirectory);
    const worktreeReftable = join(worktree.gitDirectory, "reftable");
    if (await pathIsDirectory(worktreeReftable))
      directories.add(worktreeReftable);
  }
  return [...directories];
}

class WorktreeWatcher {
  readonly workspacePath: string;
  readonly commonDirectory: string;
  readonly #publish: (worktrees: GitWorktree[]) => void;
  readonly #refreshList: () => Promise<GitWorktree[]>;
  readonly #onGitChange: (paths: string[]) => void;
  readonly #watchers = new Map<string, FSWatcher>();
  readonly #watchFailures = new Map<string, number>();
  #gitWorktrees: GitWorktree[] = [];
  readonly #batch = batchChanges(async () => {
    if (this.#dirty) await this.#scan();
  });
  #scanning?: Promise<void>;
  #dirty = false;
  #closed = false;
  #generation = 0;
  #full = false;

  constructor(
    workspace: GitWorkspace,
    refreshList: () => Promise<GitWorktree[]>,
    publish: (worktrees: GitWorktree[]) => void,
    onGitChange: (paths: string[]) => void,
  ) {
    this.workspacePath = workspace.workspacePath;
    this.commonDirectory = workspace.commonDirectory;
    this.#refreshList = refreshList;
    this.#publish = publish;
    this.#onGitChange = onGitChange;
  }

  update(trees: GitWorktree[], modified?: number) {
    if (this.#closed) return;
    const initial = !this.#gitWorktrees.length;
    const generation = ++this.#generation;
    if (trees !== this.#gitWorktrees) {
      const previous = new Map(
        this.#gitWorktrees.map((tree) => [tree.path, tree]),
      );
      trees = trees.map((tree) => {
        const old = previous.get(tree.path);
        return old &&
          !tree.primary &&
          old.branch === tree.branch &&
          old.head === tree.head &&
          old.detached === tree.detached
          ? { ...tree, merged: old.merged }
          : { ...tree };
      });
      this.#gitWorktrees = trees;
      this.#publish(trees);
    }
    void this.#observe(trees, generation, initial, modified).catch(() => {});
  }

  async #observe(
    trees: GitWorktree[],
    generation: number,
    initial: boolean,
    modified?: number,
  ) {
    await this.#syncWatchers();
    if (this.#closed || generation !== this.#generation) return;
    // Close the window between Git's first listing and watch registration.
    // Only rescan if worktree metadata or a checked-out branch actually changed.
    if (
      initial &&
      (modified !== (await worktreesModified(this.commonDirectory)) ||
        !(await this.#sameBranches()))
    ) {
      if (!this.#closed && generation === this.#generation)
        this.#queueRefresh();
      return;
    }
    if (trees.length > 1)
      await compareWorkspace(async () => {
        if (!this.#closed && generation === this.#generation)
          await this.#compare(trees, generation);
      });
  }

  async #sameBranches() {
    const same = await mapWithConcurrency(
      this.#gitWorktrees,
      WORKSPACE_READ_CONCURRENCY,
      async (tree) => {
        const head = await readFile(
          join(tree.gitDirectory, "HEAD"),
          "utf8",
        ).catch(() => "");
        return tree.detached
          ? head.trim() === tree.head
          : tree.branch && head.trim() === "ref: refs/heads/" + tree.branch;
      },
    );
    return same.every(Boolean);
  }

  async #compare(trees: GitWorktree[], generation: number) {
    const current = () => !this.#closed && generation === this.#generation;
    // Lightweight refreshes reuse the listing. Invalidate only the branches
    // that moved, using the same refs as the pending merge comparison.
    const state = await worktreeStateReader(
      this.workspacePath,
      trees,
      [],
      (refs) => {
        if (!current()) return;
        let changed = false;
        for (const tree of trees) {
          if (!tree.branch) continue;
          const head = refs.get(tree.branch);
          if (tree.head === head) continue;
          tree.head = head;
          tree.merged = undefined;
          changed = true;
        }
        if (changed) this.#publish(trees);
      },
    );
    const next = await mapWithConcurrency(
      trees,
      WORKSPACE_READ_CONCURRENCY,
      async (tree) => {
        if (tree.primary || !current()) return tree;
        const result = await state(
          tree.path,
          tree.branch,
          tree.gitDirectory,
        ).catch(() => undefined);
        return { ...tree, merged: result?.merged };
      },
    );
    if (current()) {
      this.#gitWorktrees = next;
      this.#publish(next);
    }
  }

  close(): void {
    this.#closed = true;
    this.#batch.close();
    for (const watcher of this.#watchers.values()) watcher.close();
    this.#watchers.clear();
  }

  async #syncWatchers(): Promise<void> {
    if (this.#closed) return;
    const trees = this.#gitWorktrees;
    const directories = await worktreeWatchDirectories(
      this.commonDirectory,
      trees,
    );
    if (this.#closed || trees !== this.#gitWorktrees) return;
    const required = new Set(directories);
    for (const path of this.#watchFailures.keys())
      if (!required.has(path)) this.#watchFailures.delete(path);
    for (const [path, watcher] of this.#watchers) {
      if (!required.has(path)) {
        watcher.close();
        this.#watchers.delete(path);
      }
    }
    for (const path of directories) {
      if (this.#watchers.has(path)) continue;
      try {
        const started = Date.now();
        const watcher = watch(path, { persistent: false }, (_event, name) => {
          if (name !== null && !this.#affectsWorktrees(path, name.toString()))
            return;
          this.#watchFailures.delete(path);
          const refs = relative(this.commonDirectory, path).split(sep)[0];
          const lightweight =
            name !== null &&
            (name === "HEAD" ||
              name === "iori-accepted-commit" ||
              refs === "refs" ||
              refs === "logs");
          this.#queueRefresh(!lightweight);
        });
        watcher.on("error", () => {
          if (this.#watchers.get(path) !== watcher) return;
          watcher.close();
          this.#watchers.delete(path);
          if (Date.now() - started > 1000) this.#watchFailures.delete(path);
          this.#retryWatch(path);
        });
        this.#watchers.set(path, watcher);
      } catch {
        if (this.#watchFailures.has(path)) this.#retryWatch(path);
      }
    }
  }

  #retryWatch(path: string): void {
    // Reuse the batched rescan. After three consecutive failures, a change
    // in a surviving directory can still trigger the next attempt.
    const failures = (this.#watchFailures.get(path) ?? 0) + 1;
    this.#watchFailures.set(path, failures);
    if (failures <= 3) this.#queueRefresh();
  }

  #affectsWorktrees(directory: string, name: string): boolean {
    const metadata = new Set([
      this.commonDirectory,
      ...this.#gitWorktrees.map((worktree) => worktree.gitDirectory),
    ]);
    if (metadata.has(directory))
      return /^(?:HEAD|[A-Z_]+_HEAD|packed-refs|config(?:\.worktree)?|refs|reftable|worktrees|gitdir|commondir|iori-base-commit|iori-accepted-commit|iori-created-at)$/u.test(
        name,
      );
    if ([...metadata].some((path) => directory === join(path, "reftable")))
      return true;
    const rel = relative(this.commonDirectory, directory);
    if (
      rel === "worktrees" ||
      rel.startsWith(`refs${sep}`) ||
      rel === "refs" ||
      rel.startsWith(`logs${sep}`)
    )
      return true;
    // Parent directories are watched only to notice worktree creation/removal.
    return this.#gitWorktrees.some(
      (worktree) =>
        dirname(worktree.path) === directory &&
        basename(worktree.path) === name,
    );
  }

  #queueRefresh(full = true): void {
    this.#dirty = true;
    this.#full ||= full;
    this.#batch.changed();
  }

  refresh(full: boolean): Promise<void> {
    this.#dirty = true;
    this.#full ||= full;
    return this.#scan();
  }

  async #scan() {
    // Join at most one pending read and one follow-up. Later filesystem
    // events are collected by the next batch, even during continuous writes.
    if (this.#scanning) await this.#scanning.catch(() => {});
    if (this.#closed || !this.#dirty) return this.#scanning;
    return (this.#scanning = this.#readChanges().finally(() => {
      this.#scanning = undefined;
    }));
  }

  async #readChanges() {
    const generation = this.#generation;
    const full = this.#full;
    this.#dirty = false;
    this.#full = false;
    const next =
      !full && (await this.#sameBranches())
        ? this.#gitWorktrees
        : await this.#refreshList();
    if (this.#closed || generation !== this.#generation) return;
    this.#onGitChange(next.map((item) => item.path));
    this.update(next);
  }
}

export class WorkspaceService {
  readonly #store: HostStore;
  readonly #onEvent: (event: Event) => void;
  readonly #onGitChange: (paths: string[]) => void;
  readonly #watchers = new Map<string, WorktreeWatcher>();
  readonly #folderWatchers = new Map<string, { close(): void }>();
  readonly #trees: Map<string, Worktree[]>;
  readonly #listing = new Map<string, Promise<GitWorktree[]>>();
  readonly #inspecting = new Map<string, Promise<GitWorkspace | undefined>>();
  readonly #unverified = new Set<string>();
  #folders: FolderHistoryItem[];
  #closed = false;
  readonly #suspended = new Set<string>();
  readonly #removing = new Map<string, number>();
  readonly #creating = new Map<string, number>();

  constructor(
    store: HostStore,
    onEvent: (event: Event) => void,
    onGitChange: (paths: string[]) => void = () => {},
  ) {
    this.#store = store;
    this.#onEvent = onEvent;
    this.#onGitChange = onGitChange;
    this.#folders = store.folderHistory();
    this.#trees = store.loadWorktrees();
    for (const trees of this.#trees.values())
      for (const tree of trees) tree.port = store.assignedPort(tree.path);
    store.workspaceIndex = this;
    this.#verifySidebar(this.#folders.filter((item) => item.inSidebar));
  }

  #verifySidebar(folders: FolderHistoryItem[]) {
    void mapWithConcurrency(folders, WORKSPACE_READ_CONCURRENCY, (folder) =>
      this.#verify(folder),
    );
  }

  readonly #list = (directory: string) => {
    const pending = this.#listing.get(directory);
    if (pending) return pending;
    const task = listGitWorktrees(directory, this.#store).finally(() => {
      if (this.#listing.get(directory) === task)
        this.#listing.delete(directory);
    });
    this.#listing.set(directory, task);
    return task;
  };

  readonly #inspect = (path: string) => {
    const pending = this.#inspecting.get(path);
    if (pending) return pending;
    const task = inspectGitWorkspace(path, this.#list).finally(() => {
      this.#inspecting.delete(path);
    });
    this.#inspecting.set(path, task);
    return task;
  };

  async #verify(folder: FolderHistoryItem) {
    if (this.#closed || this.#suspended.has(folder.workspacePath)) return;
    if (folder.kind === "folder") this.#watchFolder(folder.path);
    try {
      const workspace =
        (await this.#inspect(folder.workspacePath)) ??
        (folder.path !== folder.workspacePath
          ? await this.#inspect(folder.path)
          : undefined);
      if (this.#closed || !this.#store.isSidebarTarget(folder.workspacePath))
        return;
      if (workspace) {
        if (folder.kind === "folder")
          this.#promoteFolder(folder.path, workspace);
        else this.#watch(workspace);
        return;
      }
      if (folder.kind === "git" || !this.#folderWatchers.has(folder.path))
        this.#unverified.add(folder.workspacePath);
      if (
        folder.kind === "folder" &&
        !this.#store.assignedPort(folder.path) &&
        (await pathIsDirectory(folder.path))
      ) {
        await this.#store.ensureWorktreePort(folder.path);
        if (!this.#closed) this.#onEvent({ type: "folders.changed" });
      }
    } catch {
      // A temporarily unavailable repository keeps its last confirmed listing.
      if (!this.#closed && !this.#watchers.has(folder.workspacePath))
        this.#unverified.add(folder.workspacePath);
    }
  }

  // Display lookups only. Launches, writes and deletion rediscover the target.
  known(path: string) {
    for (const folder of this.#folders) {
      if (!folder.inSidebar) continue;
      const { workspacePath, kind } = folder;
      if (
        workspacePath === path ||
        this.#trees.get(workspacePath)?.some((tree) => tree.path === path)
      )
        return { workspacePath, worktreePath: path, isGit: kind === "git" };
    }
  }

  async refresh(path: string, full = true) {
    const root = this.known(path)?.workspacePath;
    if (!root || this.#suspended.has(root)) return;
    const watcher = this.#watchers.get(root);
    if (watcher) await watcher.refresh(full).catch(() => {});
    else {
      const folder = this.#folders.find(
        (item) => item.inSidebar && item.workspacePath === root,
      );
      if (folder) await this.#verify(folder);
    }
  }

  #visible(root: string) {
    const trees = this.#trees.get(root);
    if (!trees) return;
    return publicWorktrees(
      trees.filter((item) => !this.#creating.has(item.path)),
      this.#removing,
    ).map((item) => ({
      ...item,
      port: this.#store.assignedPort(item.path),
    }));
  }

  #publish(root: string) {
    const worktrees = this.#visible(root);
    if (worktrees)
      this.#onEvent({
        type: "worktrees.changed",
        repositoryPath: root,
        worktrees,
      });
  }

  #replace(root: string, trees: ListedWorktree[]) {
    const next = publicWorktrees(trees, new Map());
    const previous = this.#trees.get(root);
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    const metadata = (items?: Worktree[]) =>
      JSON.stringify(items, [
        "path",
        "branch",
        "detached",
        "primary",
        "createdAt",
      ]);
    if (metadata(previous) !== metadata(next))
      this.#store.saveWorktrees(root, next);
    this.#trees.set(root, next);
    this.#publish(root);
  }

  setRemoving(paths: string[], removing: boolean): void {
    for (const path of paths) {
      const count = this.#removing.get(path) ?? 0;
      if (removing) this.#removing.set(path, count + 1);
      else if (count > 1) this.#removing.set(path, count - 1);
      else this.#removing.delete(path);
    }
    for (const [root, trees] of this.#trees)
      if (trees.some((item) => paths.includes(item.path))) this.#publish(root);
  }

  /** Holds a worktree out of published lists until its owner links it. */
  setCreating(paths: string[], creating: boolean): void {
    for (const path of paths) {
      const count = this.#creating.get(path) ?? 0;
      if (creating) this.#creating.set(path, count + 1);
      else if (count > 1) this.#creating.set(path, count - 1);
      else this.#creating.delete(path);
    }
    for (const [root, trees] of this.#trees)
      if (trees.some((item) => paths.includes(item.path))) this.#publish(root);
  }

  stopRepositoryWatches(
    target: string,
  ): (removed: string[], done?: boolean) => void {
    const path = this.#watchers.has(target)
      ? target
      : ([...this.#watchers.keys()].find(
          (key) => relative(key, target) === "",
        ) ?? target);
    const watcher = this.#watchers.get(path);
    watcher?.close();
    if (watcher) this.#listing.delete(watcher.commonDirectory);
    this.#watchers.delete(path);
    this.#suspended.add(path);
    return (removed, done) => {
      const trees = this.#trees.get(path);
      if (trees && removed.length)
        this.#replace(
          path,
          trees.filter(
            (tree) => !removed.some((item) => relative(tree.path, item) === ""),
          ),
        );
      if (done) {
        this.#suspended.delete(path);
        void this.refresh(path);
      }
    };
  }

  #summary(folder: FolderHistoryItem): FolderHistoryItem {
    return {
      ...folder,
      port: this.#store.assignedPort(folder.workspacePath),
      ...(folder.inSidebar && folder.kind === "git"
        ? { worktrees: this.#visible(folder.workspacePath) }
        : {}),
    };
  }

  snapshot(): FolderHistoryItem[] {
    // Reserve room for every sidebar entry, including its live worktrees.
    // The remaining budget goes to recent paths in their original order.
    const sidebar = new Map<string, FolderHistoryItem>();
    let remaining = (MAX_FRAME_BYTES * 3) / 4;
    for (const folder of this.#folders) {
      if (!folder.inSidebar) continue;
      const item = this.#summary(folder);
      sidebar.set(folder.path, item);
      remaining -= Buffer.byteLength(JSON.stringify(item)) + 1;
    }
    const folders: FolderHistoryItem[] = [];
    for (const folder of this.#folders) {
      if (folder.inSidebar) folders.push(sidebar.get(folder.path)!);
      else if (remaining > 0) {
        const item = this.#summary(folder);
        remaining -= Buffer.byteLength(JSON.stringify(item)) + 1;
        if (remaining >= 0) folders.push(item);
      }
    }
    return folders;
  }

  async history(
    priorityPath?: string,
  ): Promise<ResultByMethod["folders.history"]> {
    if (this.#unverified.size) {
      const folders = this.#folders.filter(
        (item) => item.inSidebar && this.#unverified.has(item.workspacePath),
      );
      this.#unverified.clear();
      this.#verifySidebar(folders);
    }
    if (priorityPath === undefined) return { folders: this.snapshot() };
    const match = this.#folders.find(
      (item) =>
        item.path === priorityPath || item.workspacePath === priorityPath,
    );
    const root =
      match?.workspacePath ?? this.known(priorityPath)?.workspacePath;
    const folder =
      this.#folders.find(
        (item) => item.inSidebar && item.workspacePath === root,
      ) ?? match;
    return { folders: folder ? [this.#summary(folder)] : [], partial: true };
  }

  async open(
    context: StoreContext,
    requestedPath: string,
  ): Promise<Mutation<ResultByMethod["folders.open"]>> {
    const previous =
      this.#store.replayOperation<ResultByMethod["folders.open"]>(context);
    if (previous) return { response: previous };
    try {
      const inspected = await inspectOpenedFolder(
        requestedPath,
        this.#store,
        this.#inspect,
      );
      const result = this.#store.openFolder(context, inspected.folder);
      if (result.changed) this.#folders = this.#store.folderHistory();
      if (inspected.workspace) {
        this.#folderWatchers.get(inspected.folder.path)?.close();
        this.#folderWatchers.delete(inspected.folder.path);
        this.#watch(inspected.workspace);
      } else if (result.response.ok) this.#watchFolder(inspected.folder.path);
      if (result.response.ok && inspected.workspace)
        result.response.result.folder.worktrees = publicWorktrees(
          inspected.workspace.worktrees.filter(
            (item) => !this.#creating.has(item.path),
          ),
          this.#removing,
        );
      return result;
    } catch (error) {
      if (error instanceof WorkspaceError) {
        return { response: { ok: false, error: { code: error.code } } };
      }
      return {
        response: { ok: false, error: { code: filesystemErrorCode(error) } },
      };
    }
  }

  reorderSidebar(context: StoreContext, paths: string[]) {
    const result = this.#store.reorderSidebar(context, paths);
    if (result.changed) this.#folders = this.#store.folderHistory();
    return result;
  }

  removeSidebarTarget(
    context: StoreContext,
    path: string,
  ): Mutation<ResultByMethod["folders.sidebar.remove"]> {
    const result = this.#store.removeSidebarTarget(context, path);
    if (result.changed) {
      this.#unverified.delete(path);
      this.#folderWatchers.get(path)?.close();
      this.#folderWatchers.delete(path);
      this.#folders = this.#store.folderHistory();
      this.#watchers.get(path)?.close();
      this.#watchers.delete(path);
      this.#trees.delete(path);
      this.#store.saveWorktrees(path, []);
    }
    return result;
  }

  close(): void {
    this.#closed = true;
    this.#store.workspaceIndex = undefined;
    for (const watcher of this.#folderWatchers.values()) watcher.close();
    this.#folderWatchers.clear();
    for (const watcher of this.#watchers.values()) watcher.close();
    this.#watchers.clear();
  }

  #promoteFolder(path: string, workspace: GitWorkspace): void {
    if (
      this.#closed ||
      !this.#store.promoteFolder(path, workspace.workspacePath)
    )
      return;
    this.#folders = this.#store.folderHistory();
    this.#folderWatchers.get(path)?.close();
    this.#folderWatchers.delete(path);
    this.#watch(workspace);
    this.#onEvent({ type: "folders.changed" });
  }

  #watchFolder(path: string): void {
    if (this.#folderWatchers.has(path)) return;
    const batch = batchChanges(async () => {
      const workspace = await this.#inspect(path);
      if (workspace) this.#promoteFolder(path, workspace);
    });
    try {
      const watcher = watch(path, { persistent: false }, (_event, name) => {
        if (name === null || name.toString() === ".git") batch.changed();
      });
      const close = () => {
        batch.close();
        watcher.close();
      };
      watcher.on("error", () => {
        close();
        this.#folderWatchers.delete(path);
      });
      this.#folderWatchers.set(path, { close });
    } catch {
      batch.close();
    }
  }

  #watch(workspace: GitWorkspace): void {
    const root = workspace.workspacePath;
    if (
      this.#closed ||
      this.#suspended.has(root) ||
      !this.#store.isSidebarTarget(root)
    )
      return;
    let watcher = this.#watchers.get(root);
    this.#unverified.delete(root);
    if (!watcher || watcher.commonDirectory !== workspace.commonDirectory) {
      watcher?.close();
      watcher = new WorktreeWatcher(
        workspace,
        () => this.#list(workspace.commonDirectory),
        (trees) => this.#replace(root, trees),
        this.#onGitChange,
      );
      this.#watchers.set(root, watcher);
    }
    watcher.update(workspace.worktrees, workspace.worktreesModified);
  }
}
