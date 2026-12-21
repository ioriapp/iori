import {
  runWorktreeRemoveCommand,
  RemoveCommandError,
} from "./worktree-remove-command.ts";
import { worktreeOrder, creationOrder } from "@iori/protocol";
import { randomUUID } from "node:crypto";
import { stopWatchingPath } from "./directory-watch.ts";
import { checkWindowsWorktreeRemoval } from "./windows/worktree-removal.ts";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  cliWorkState,
  type RequestParamsByMethod,
  type WorktreeRemovalItem,
  type WorktreeRemovalPreview,
  type WorktreeRemovalResult,
  type WorktreeRemovalWorking,
} from "@iori/protocol";
import { HostStore, type StoreContext } from "./store.ts";
import type { TerminalManager } from "./terminal/manager.ts";
import { terminalWorkState } from "./terminal/close-all.ts";
import type { TeamManager } from "./teams/manager.ts";
import { collectGit, startGit, finishGit } from "./git-process.ts";
import { worktreeOptions, inventory } from "./worktree-creation.ts";
import {
  readWorktreeCreatedAt,
  worktreeDirectory,
  worktreeState,
  worktreeStateReader,
  rebasingBranch,
} from "./worktree-state.ts";
import {
  branchRemovable,
  checkChildWorktreeRemoval,
  worktreeChanges,
} from "./teams/worktrees.ts";
import {
  removeRemainingWorktreeFolder,
  worktreeRegistered,
} from "./worktree-residual.ts";

interface Preview {
  items: WorktreeRemovalItem[];
  heads: Map<string, string | undefined>;
  changes: Map<string, Set<string>>;
  commits: Map<string, Set<string>>;
}
const MAX_PREVIEWS = 64;

async function shellWorking(manager: TerminalManager, id: string) {
  const summary = manager.summary(id);
  if (!summary) return;
  const state = terminalWorkState(summary);
  if (
    state === "running" ||
    (state === "check-shell" && (await manager.shellActivity(id)).busy)
  )
    return summary.runCommand?.name ?? (summary.title || summary.shell);
}

async function worktreeHead(path: string) {
  const result = await collectGit(
    path,
    ["rev-parse", "--verify", "--quiet", "HEAD"],
    undefined,
    [0, 1],
  );
  if (result.code === 1) return undefined;
  return result.stdout.toString("utf8").trim();
}

async function checkedOutBranch(path: string) {
  // --short can include "heads/" when a tag has the same name.
  const result = await collectGit(
    path,
    ["symbolic-ref", "--quiet", "HEAD"],
    undefined,
    [0, 1],
  );
  if (result.code === 1) return undefined;
  return result.stdout
    .toString("utf8")
    .trim()
    .replace(/^refs\/heads\//u, "");
}

async function deleteConfirmedBranch(
  repository: string,
  branch: string,
  head: string,
) {
  // Unlike branch -D, update-ref can require the confirmed commit atomically,
  // but does not itself guard against a checkout in another worktree.
  if ((await inventory(repository)).some((entry) => entry.branch === branch))
    return false;
  const result = await collectGit(
    repository,
    ["update-ref", "--no-deref", "-d", `refs/heads/${branch}`, head],
    undefined,
    [0, 1, 128],
  );
  if (result.code !== 0) return false;
  // Match branch -D's cleanup of local upstream and tracking settings.
  await collectGit(repository, [
    "config",
    "--local",
    "--remove-section",
    `branch.${branch}`,
  ]).catch(() => undefined);
  return true;
}

async function lostCommits(
  items: WorktreeRemovalItem[],
): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>();
  const visit = async (item: WorktreeRemovalItem) => {
    const args =
      item.branch && item.target
        ? ["rev-list", "HEAD", "--not", item.target, "--"]
        : !item.branch
          ? [
              "rev-list",
              "HEAD",
              "--not",
              "--branches",
              "--tags",
              "--remotes",
              "--",
            ]
          : undefined;
    if (args) {
      const output = await collectGit(item.path, args);
      result.set(
        item.path,
        new Set(output.stdout.toString("utf8").split("\n").filter(Boolean)),
      );
    }
    for (const child of item.worktrees) await visit(child);
  };
  for (const item of items) await visit(item);
  return result;
}

async function readStatus(path: string, untracked: "normal" | "all") {
  const status = await collectGit(path, [
    "status",
    "--porcelain=v1",
    "-z",
    `--untracked-files=${untracked}`,
  ]);
  return status.stdout.toString("utf8");
}

function statusPaths(status: string): Set<string> {
  const entries = status.split("\0");
  const paths = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (!entry) continue;
    paths.add(entry.slice(3));
    // With -z the destination comes first, followed by the original path.
    if (/[RC]/u.test(entry.slice(0, 2))) i++;
  }
  return paths;
}

export function summarizeStatusPaths(status: string) {
  const all = statusPaths(status);
  const paths = [...all].slice(0, 3);
  const morePaths = all.size - paths.length;
  return { paths, ...(morePaths ? { morePaths } : {}) };
}

async function removalChanges(
  path: string,
  cleanup: boolean,
): Promise<WorktreeRemovalItem["changes"]> {
  const status = await readStatus(path, "normal");
  if (cleanup && !status) return { files: 0, added: 0, removed: 0 };
  const changes = await worktreeChanges(path, undefined, false);
  if (!status) return changes;
  const summary = summarizeStatusPaths(status);
  if (!changes.files)
    changes.files = summary.paths.length + (summary.morePaths ?? 0);
  return { ...changes, ...summary };
}

async function changedPaths(
  items: WorktreeRemovalItem[],
  mode: "current" | "preview" = "current",
  current?: Preview["changes"],
): Promise<Preview["changes"]> {
  const result = new Map<string, Set<string>>();
  const visit = async (item: WorktreeRemovalItem) => {
    // Files created after a clean summary were never shown for confirmation.
    if (mode === "preview" && item.changes.files === 0)
      result.set(item.path, new Set());
    else
      result.set(
        item.path,
        current?.get(item.path) ??
          statusPaths(await readStatus(item.path, "all")),
      );
    for (const child of item.worktrees) await visit(child);
  };
  for (const item of items) await visit(item);
  return result;
}
const same = (a: string, b: string) => relative(a, b) === "";
async function hasOtherRunningTerminal(
  store: HostStore,
  terminals: TerminalManager,
  path: string,
  excludedTerminalId: string | undefined,
): Promise<boolean> {
  for (const terminal of store.listTerminals()) {
    if (
      terminal.id !== excludedTerminalId &&
      same(store.terminalWorktree(terminal.id) ?? terminal.cwd, path) &&
      (terminals.isCliRunning(terminal.id) ||
        (await terminals.shellActivity(terminal.id)).busy)
    )
      return true;
  }
  return false;
}
const workOrder: Record<WorktreeRemovalWorking["state"], number> = {
  running: 0,
  approval: 1,
  question: 2,
};

// Older clients preselect every candidate and cannot show cleanup warnings.
function safeForCleanup(item: WorktreeRemovalItem): boolean {
  return (
    item.changes.files === 0 &&
    !item.detachedCommits &&
    !item.working?.length &&
    item.worktrees.every((child) => child.deleteBranch && safeForCleanup(child))
  );
}

// Order the dialog independently of the saved preview used for deletion.
async function displayCandidates(items: WorktreeRemovalItem[]) {
  if (items.length < 2) return items;
  const candidates = [];
  for (const item of items) {
    const { path, branch } = item;
    const createdAt = await readWorktreeCreatedAt(path);
    candidates.push({ item, path, branch, createdAt });
  }
  return candidates.sort(worktreeOrder).map(({ item }) => item);
}

export class WorktreeRemover {
  readonly previews = new Map<string, Preview>();
  readonly store: HostStore;
  readonly terminals: () => TerminalManager;
  readonly teams: () => TeamManager;
  readonly stopRepositoryWatches: (
    path: string,
  ) => (removed: string[], done?: boolean) => void;
  readonly setRemoving: (paths: string[], removing: boolean) => void;
  constructor(
    store: HostStore,
    terminals: () => TerminalManager,
    teams: () => TeamManager,
    stopRepositoryWatches: (
      path: string,
    ) => (removed: string[], done?: boolean) => void,
    setRemoving: (paths: string[], removing: boolean) => void,
  ) {
    this.store = store;
    this.terminals = terminals;
    this.teams = teams;
    this.stopRepositoryWatches = stopRepositoryWatches;
    this.setRemoving = setRemoving;
  }

  private async savePreview(
    preview: Preview,
    working: WorktreeRemovalWorking[],
    fetchFailed?: boolean,
  ): Promise<WorktreeRemovalPreview> {
    const items = await displayCandidates(preview.items);
    const id = randomUUID();
    if (this.previews.size >= MAX_PREVIEWS)
      this.previews.delete(this.previews.keys().next().value!);
    this.previews.set(id, preview);
    return { id, items, fetchFailed, ...(working.length ? { working } : {}) };
  }

  async preview(
    path: string,
    cleanup: boolean,
    includeAll = false,
  ): Promise<WorktreeRemovalPreview> {
    const { items, heads, working, fetchFailed } = await this.inspectTargets(
      path,
      cleanup,
      includeAll,
    );
    return this.savePreview(
      {
        items,
        heads,
        changes: await changedPaths(items, "preview"),
        commits: await lostCommits(items),
      },
      working,
      fetchFailed,
    );
  }

  private async inspectTargets(
    path: string,
    cleanup = false,
    includeAll = false,
  ) {
    path = await realpath(path);
    const { mainPath } = await worktreeOptions(path);
    let fetchFailed = false;
    if (cleanup)
      await collectGit(mainPath, ["fetch"]).catch(() => {
        fetchFailed = true;
      });
    const records = await inventory(mainPath);
    const terminals = new Map(
      this.store.listTerminals().map((terminal) => [terminal.id, terminal]),
    );
    const terminalActivity = (
      id: string,
      title: string,
      teamChild = false,
    ): WorktreeRemovalItem["terminals"][number] => {
      const terminal = terminals.get(id);
      const cliOpen = this.terminals().isCliRunning(id);
      const kind = cliOpen
        ? teamChild
          ? "team-child"
          : "cli"
        : terminal?.state === "running"
          ? "terminal"
          : false;
      return { id, title, open: kind };
    };
    const heads: Preview["heads"] = new Map();
    const shells = new Map<string, string>();
    const stateOf = await worktreeStateReader(mainPath, records);
    const targets = new Map<string, WorktreeRemovalItem>();
    const childRecords = this.store
      .teamChildren()
      .filter((child) => !child.worktreeRemoved);
    const childOf = new Map(childRecords.map((child) => [child.id, child]));
    const childByTerminal = new Map(
      childRecords.flatMap((child) =>
        child.terminalId ? [[child.terminalId, child] as const] : [],
      ),
    );
    const inspect = async (
      path: string,
      children = true,
    ): Promise<WorktreeRemovalItem> => {
      const ownMain = children
        ? mainPath
        : (await worktreeOptions(path)).mainPath;
      await checkChildWorktreeRemoval(ownMain, path);
      heads.set(path, await worktreeHead(path));
      const branch = await checkedOutBranch(path);
      const detachedCommits = !branch
        ? await collectGit(path, [
            "rev-list",
            "--count",
            "HEAD",
            "--not",
            "--branches",
            "--tags",
            "--remotes",
          ])
            .then((result) => Number(result.stdout.toString("utf8").trim()))
            .catch(() => undefined)
        : undefined;
      const state = same(ownMain, mainPath)
        ? await stateOf(path, branch)
        : await worktreeState(path, branch);
      const rebase =
        detachedCommits && detachedCommits > 0
          ? await rebasingBranch(path)
          : undefined;
      const conversations = new Set(
        children
          ? this.store
              .teamConversations()
              .filter((c) => terminals.has(c.terminalId) && same(c.cwd, path))
              .map((c) => c.id)
          : [],
      );
      const all = children ? [...childRecords].sort(creationOrder) : [];
      const teamChildren = all.filter((child) =>
        conversations.has(child.conversation),
      );
      const childTerminalIds = new Set(
        teamChildren.flatMap((child) =>
          child.terminalId ? [child.terminalId] : [],
        ),
      );
      const removeCommand = this.store.worktreeRemoveCommand(ownMain);
      const item: WorktreeRemovalItem = {
        ...(removeCommand.trim() ? { removeCommand } : {}),
        path,
        branch,
        changes: await removalChanges(path, cleanup),
        target: state.target,
        commits: state.commits,
        ...(detachedCommits && detachedCommits > 0 ? { detachedCommits } : {}),
        ...(rebase ? { rebasingBranch: rebase } : {}),
        merged: state.merged ?? false,
        deleteBranch: !!branch && (state.merged || state.createdCommits === 0),
        terminals: [...terminals.values()]
          .filter((terminal) =>
            same(
              this.store.terminalWorktree(terminal.id) ?? terminal.cwd,
              path,
            ),
          )
          .map(({ id, title }) =>
            terminalActivity(id, title, childTerminalIds.has(id)),
          ),
        children: [],
        worktrees: [],
      };
      targets.set(path, item);
      for (const terminal of item.terminals) {
        if (terminal.open !== "terminal") continue;
        const name = await shellWorking(this.terminals(), terminal.id);
        if (name) shells.set(terminal.id, name);
      }
      if (children) {
        for (const child of teamChildren) {
          const exists = child.cwd
            ? await realpath(child.cwd).catch(() => undefined)
            : undefined;
          const candidate =
            !!exists &&
            !!child.cwd &&
            !same(child.cwd, path) &&
            child.createdWorktree === child.cwd &&
            !all.some(
              (other) =>
                other.id !== child.id &&
                other.cwd === child.cwd &&
                (other.state === "waiting" ||
                  this.terminals().isCliRunning(other.terminalId ?? "")),
            ) &&
            !(await hasOtherRunningTerminal(
              this.store,
              this.terminals(),
              child.cwd,
              child.terminalId,
            )) &&
            !this.store
              .teamConversations()
              .some(
                (c) =>
                  terminals.has(c.terminalId) &&
                  !conversations.has(c.id) &&
                  c.cwd === child.cwd,
              );
          const childItem =
            candidate && child.cwd
              ? await (async () => {
                  await checkChildWorktreeRemoval(
                    child.repository?.mainPath ?? mainPath,
                    child.cwd!,
                  );
                  return targets.get(child.cwd!) ?? inspect(child.cwd!, false);
                })().catch(() => undefined)
              : undefined;
          const remove = !!childItem;
          item.children.push({
            id: child.id,
            title: child.title,
            path: child.cwd,
            remove,
            open: Boolean(
              child.terminalId &&
              this.terminals().isCliRunning(child.terminalId),
            ),
          });
          if (child.terminalId) {
            if (!item.terminals.some((t) => t.id === child.terminalId))
              item.terminals.push(
                terminalActivity(child.terminalId, child.title, true),
              );
          }
          if (
            childItem &&
            !item.worktrees.some((worktree) => worktree.path === child.cwd)
          )
            item.worktrees.push(childItem);
        }
      }
      return item;
    };
    const work = (items: WorktreeRemovalItem[]): WorktreeRemovalWorking[] => {
      // Only the children this deletion takes in are shown from their child
      // record; a child of another conversation stays a child of its record too.
      const taken = new Set<string>();
      const collect = (item: WorktreeRemovalItem) => {
        for (const child of item.children) taken.add(child.id);
        item.worktrees.forEach(collect);
      };
      items.forEach(collect);
      const found: (WorktreeRemovalWorking & { at: number })[] = [];
      const seen = new Set<string>();
      const visit = (item: WorktreeRemovalItem) => {
        for (const terminal of item.terminals) {
          if (seen.has(terminal.id)) continue;
          const shell = shells.get(terminal.id);
          if (shell) {
            seen.add(terminal.id);
            found.push({
              id: terminal.id,
              name: shell,
              state: "running",
              at: terminals.get(terminal.id)?.createdAt ?? 0,
            });
            continue;
          }
          if (terminal.open !== "cli") continue;
          seen.add(terminal.id);
          const status = this.terminals().summary(terminal.id)?.cliStatus;
          const child = childByTerminal.get(terminal.id);
          if (child) {
            if (taken.has(child.id)) continue;
            const state = cliWorkState(status, child);
            if (state)
              found.push({
                id: child.id,
                name: child.title,
                state,
                at: child.createdAt,
              });
            continue;
          }
          const state = cliWorkState(status);
          if (state)
            found.push({
              id: terminal.id,
              name: terminal.title,
              state,
              at: terminals.get(terminal.id)?.createdAt ?? 0,
            });
        }
        for (const item_ of item.children) {
          const child = childOf.get(item_.id);
          if (!child || seen.has(child.id)) continue;
          seen.add(child.id);
          const status = child.terminalId
            ? this.terminals().summary(child.terminalId)?.cliStatus
            : undefined;
          const state = cliWorkState(status, child);
          if (state)
            found.push({
              id: child.id,
              name: child.title,
              state,
              at: child.createdAt,
            });
        }
        item.worktrees.forEach(visit);
      };
      items.forEach(visit);
      return found
        .sort((a, b) => workOrder[a.state] - workOrder[b.state] || a.at - b.at)
        .map(({ id, name, state }) => ({ id, name, state }));
    };
    let items: WorktreeRemovalItem[] = [];
    if (cleanup) {
      for (const record of records) {
        if (same(record.path, mainPath)) continue;
        try {
          const item = await inspect(await realpath(record.path));
          if (item.merged) items.push(item);
        } catch {
          /* Unreadable or prunable worktrees are not cleanup candidates. */
        }
      }
    } else items.push(await inspect(path));
    for (const item of items) {
      const itemWorking = work([item]);
      if (itemWorking.length) item.working = itemWorking;
    }
    if (cleanup) {
      if (!includeAll) items = items.filter(safeForCleanup);
      const grouped = new Set(
        items.flatMap((item) => item.worktrees.map((child) => child.path)),
      );
      for (let index = items.length - 1; index >= 0; index--)
        if (grouped.has(items[index]!.path)) items.splice(index, 1);
    }
    items.sort(worktreeOrder);
    const working = work(items);
    return { items, heads, working, fetchFailed };
  }

  async remove(
    context: StoreContext,
    {
      previewId,
      paths,
      branches,
      branchPaths,
      recheck,
      skipRemoveCommand,
    }: RequestParamsByMethod["worktrees.remove"],
  ): Promise<WorktreeRemovalResult> {
    const selectedBranches = new Set(branchPaths ?? branches);
    const branchSelected = (item: WorktreeRemovalItem) =>
      !!item.branch &&
      selectedBranches.has(branchPaths === undefined ? item.branch : item.path);
    const losesHead = (item: WorktreeRemovalItem) =>
      !item.branch || item.deleteBranch || branchSelected(item);
    const preview = this.previews.get(previewId);
    const readSelected = async (paths: string[]) => {
      const fresh = await Promise.all(
        paths.map((path) => this.inspectTargets(path)),
      );
      const items = fresh.flatMap((entry) => entry.items);
      const working = fresh.flatMap((entry) => entry.working);
      const heads = new Map(fresh.flatMap((entry) => [...entry.heads]));
      const changes = await changedPaths(items);
      const commits = await lostCommits(items);
      return { items, working, heads, changes, commits };
    };
    const reconfirm = async ({
      items,
      heads,
      changes,
      commits,
      working,
    }: Awaited<ReturnType<typeof readSelected>>) => {
      this.previews.delete(previewId);
      return this.savePreview(
        {
          items,
          heads,
          changes: await changedPaths(items, "preview", changes),
          commits,
        },
        working,
      );
    };
    if (!preview)
      return {
        outcomes: [],
        preview: await reconfirm(await readSelected(paths)),
      };
    // An unborn branch must still be unborn when removal is confirmed.
    const requiresSameHead = (item: WorktreeRemovalItem) =>
      losesHead(item) || preview.heads.get(item.path) === undefined;
    const originals = preview.items.filter((item) => paths.includes(item.path));
    const previousWork = originals.flatMap((item) => item.working ?? []);
    const oldWork = new Set(previousWork.map((item) => item.id));
    let selected = originals;
    if (recheck) {
      const fresh = await readSelected(originals.map((item) => item.path));
      const { items, changes, commits, working } = fresh;
      const oldItems = new Map<string, WorktreeRemovalItem>();
      const collectOld = (item: WorktreeRemovalItem) => {
        oldItems.set(item.path, item);
        item.worktrees.forEach(collectOld);
      };
      originals.forEach(collectOld);
      const increased = (item: WorktreeRemovalItem): boolean => {
        const old = oldItems.get(item.path);
        if (
          !old ||
          old.branch !== item.branch ||
          (requiresSameHead(old) &&
            preview.heads.get(item.path) !== fresh.heads.get(item.path)) ||
          (!skipRemoveCommand &&
            item.removeCommand &&
            item.removeCommand !== old.removeCommand)
        )
          return true;
        const before = preview.changes.get(item.path) ?? new Set<string>();
        if (
          [...(changes.get(item.path) ?? [])].some((path) => !before.has(path))
        )
          return true;
        if (losesHead(item)) {
          if (!losesHead(old)) return true;
          const before = preview.commits.get(item.path) ?? new Set<string>();
          if (
            [...(commits.get(item.path) ?? [])].some(
              (commit) => !before.has(commit),
            )
          )
            return true;
        }
        return item.worktrees.some(increased);
      };
      if (
        items.some(increased) ||
        working.some((item) => !oldWork.has(item.id))
      ) {
        return { outcomes: [], preview: await reconfirm(fresh) };
      }
      selected = items;
    }
    const outcomes: WorktreeRemovalResult["outcomes"] = [];
    const repositories = new Map<
      string,
      (removed: string[], done?: boolean) => void
    >();
    const pending = new Set<string>();
    const collect = (item: WorktreeRemovalItem) => {
      pending.add(item.path);
      item.worktrees.forEach(collect);
    };
    selected.forEach(collect);
    this.setRemoving([...pending], true);
    const exists = async (path: string) => {
      try {
        await lstat(path);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
    };
    let release: (() => void) | undefined;
    const changed = new Error("Worktree changed after confirmation.");
    const retry: string[] = [];
    const remove = async (
      item: WorktreeRemovalItem,
      forgetWorktree?: (path: string) => Promise<void>,
    ): Promise<boolean> => {
      let removeCommandFailed: RemoveCommandError["failure"] | undefined;
      let error: string | undefined;
      let locked: { reason?: string } | undefined;
      let gitOutput: string | undefined;
      let stopped = false;
      let branchRemains = false;
      const finishWatches: Array<(restore: boolean) => void> = [];
      try {
        if (!forgetWorktree) {
          const paused = await this.teams().stopWorktrees([
            item.path,
            ...item.worktrees.map((child) => child.path),
          ]);
          release = paused.release;
          forgetWorktree = paused.forgetWorktree;
          stopped = paused.stopped;
        }
        for (const terminal of item.terminals) {
          if (
            this.store.teamChildIdentityByTerminal(terminal.id) ||
            this.store.teamConversationByTerminal(terminal.id) ||
            this.store.isPreviousParent(terminal.id)
          )
            continue;
          if (
            terminal.open === "terminal" &&
            !oldWork.has(terminal.id) &&
            (await shellWorking(this.terminals(), terminal.id))
          )
            throw changed;
          const existed = Boolean(this.store.terminalSummary(terminal.id));
          const running =
            this.terminals().isCliRunning(terminal.id) ||
            this.store.terminal(terminal.id)?.state === "running";
          await this.terminals().stopTeamTerminal(terminal.id);
          if (running) stopped = true;
          const result = await this.terminals().closeTerminal(
            { ...context, operationId: randomUUID() },
            terminal.id,
            true,
          );
          if (!result.ok) throw new Error("Could not stop a Terminal.");
          if (existed) stopped = true;
        }
        for (const child of item.worktrees)
          if (!(await remove(child, forgetWorktree)))
            throw new Error(
              "A child worktree could not be removed. Retry after resolving its error.",
            );
        const { mainPath: ownMain } = await worktreeOptions(item.path);
        if (!repositories.has(ownMain))
          repositories.set(ownMain, this.stopRepositoryWatches(ownMain));
        finishWatches.push(await stopWatchingPath(item.path));
        const gitDirectory = await worktreeDirectory(item.path);
        finishWatches.push(await stopWatchingPath(gitDirectory));
        if (process.platform === "win32")
          await checkWindowsWorktreeRemoval(item.path);
        await checkChildWorktreeRemoval(ownMain, item.path);
        if (
          !skipRemoveCommand &&
          item.removeCommand &&
          (await exists(item.path))
        )
          await runWorktreeRemoveCommand(
            this.store,
            item.path,
            ownMain,
            item.removeCommand,
          );
        // Commands (including those for earlier items) may write files,
        // commit a backup, or switch branches after the dialog was checked.
        const branch = await checkedOutBranch(item.path);
        if (branch !== item.branch) throw changed;
        const deleteBranch =
          !!branch &&
          ((item.deleteBranch && (await branchRemovable(item.path, branch))) ||
            branchSelected(item));
        const head = preview.heads.get(item.path);
        if (
          !preview.heads.has(item.path) ||
          (!branch && !head) ||
          (requiresSameHead(item) && head !== (await worktreeHead(item.path)))
        )
          throw changed;
        const confirmed = preview.changes.get(item.path);
        for (const file of statusPaths(await readStatus(item.path, "all")))
          if (!confirmed?.has(file)) throw changed;
        const removal = startGit(ownMain, [
          "worktree",
          "remove",
          "--force",
          "--",
          item.path,
        ]);
        removal.child.stdout.resume();
        const exit = await removal.closed;
        const code = await finishGit(removal, undefined, [exit.code ?? -1]);
        const residual =
          code !== 0 &&
          (await exists(item.path)) &&
          !(await worktreeRegistered(ownMain, item.path).catch(() => true));
        if (code !== 0 && !residual) {
          const lockPath = join(gitDirectory, "locked");
          if (await exists(lockPath)) {
            const trimmed = (
              await readFile(lockPath, "utf8").catch(() => "")
            ).trim();
            locked = trimmed ? { reason: trimmed } : {};
          } else gitOutput = removal.stderr().trim() || undefined;
          error =
            removal.stderr().trim() ||
            "Git refused removal. Check whether the worktree is locked or files are open, then retry.";
        } else {
          // Delete files Git left (or a surviving process recreated) at
          // this verified worktree path, as with a child's worktree.
          try {
            await removeRemainingWorktreeFolder(item.path);
          } catch (reason) {
            error =
              reason instanceof Error
                ? reason.message
                : `Could not delete the remaining worktree folder: ${item.path}`;
          }
        }
        if (!(await exists(item.path))) {
          if (deleteBranch && item.branch && head) {
            branchRemains = true;
            if (await deleteConfirmedBranch(ownMain, item.branch, head))
              branchRemains = false;
            else
              error =
                "The worktree was removed, but Git could not delete its branch.";
          }
        }
      } catch (reason) {
        if (reason === changed) {
          for (const finish of finishWatches) finish(true);
          throw changed;
        }
        if (reason instanceof RemoveCommandError)
          removeCommandFailed = reason.failure;
        else
          error =
            reason instanceof Error
              ? reason.message
              : "Could not delete the worktree.";
      }
      const removed = !removeCommandFailed && !(await exists(item.path));
      for (const finish of finishWatches) finish(!removed);
      outcomes.push({
        path: item.path,
        removed,
        ...(error ? { error } : {}),
        ...(locked ? { locked } : {}),
        ...(removeCommandFailed ? { removeCommandFailed, stopped } : {}),
        ...(error && stopped ? { stopped: true } : {}),
        ...(gitOutput ? { gitOutput } : {}),
        ...(branchRemains ? { branchRemains: true } : {}),
      });
      if (removed) {
        this.store.releaseWorktreePort(item.path);
        await this.store.onWorktreeRemoved?.(item.path);
        for (const publish of repositories.values()) publish([item.path]);
        await forgetWorktree?.(item.path);
      }
      if (pending.delete(item.path)) this.setRemoving([item.path], false);
      return removed;
    };
    try {
      for (const item of selected) {
        try {
          await remove(item);
        } catch (reason) {
          if (reason !== changed) throw reason;
          retry.push(item.path);
        } finally {
          release?.();
          release = undefined;
        }
      }
    } finally {
      this.setRemoving([...pending], false);
      for (const publish of repositories.values()) publish([], true);
    }
    if (retry.length)
      return { outcomes, preview: await reconfirm(await readSelected(retry)) };
    this.previews.delete(previewId);
    return { outcomes };
  }
}
