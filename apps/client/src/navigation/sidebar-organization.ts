import {
  childWorkState,
  type ChildSummary,
  type FolderHistoryItem,
  type HostInfo,
  type TerminalSummary,
  type Worktree,
} from "@iori/protocol";

export function worktreeOrgKey(
  hostKey: string,
  workspacePath: string,
  worktreePath: string,
): string {
  return `worktree:${hostKey}:${workspacePath}:${worktreePath}`;
}

export function pruneOrgKeysForHosts(
  keys: readonly string[] | undefined,
  hostKeys: readonly string[],
): string[] {
  return [...new Set(keys)].filter(
    (key) =>
      !key.startsWith("worktree:") ||
      hostKeys.some((host) => key.startsWith(`worktree:${host}:`)),
  );
}

export type WorktreeOrgPruneInput = {
  hosts: readonly HostInfo[];
  folders: readonly { host: HostInfo; folder: FolderHistoryItem }[];
  connectedHosts: readonly string[];
  loadedHistoryHosts: readonly string[];
};

export function pruneWorktreeOrgKeys(
  keys: readonly string[] | undefined,
  input: WorktreeOrgPruneInput,
): string[] {
  const existing = new Set<string>();
  const unloaded: string[] = [];
  for (const { host, folder } of input.folders) {
    if (folder.kind === "git" && folder.worktrees === undefined) {
      unloaded.push(`worktree:${host.publicKey}:${folder.workspacePath}:`);
      continue;
    }
    const paths =
      folder.kind === "git"
        ? (folder.worktrees ?? []).map((item) => item.path)
        : [folder.path];
    for (const path of paths)
      existing.add(worktreeOrgKey(host.publicKey, folder.workspacePath, path));
  }
  return [...new Set(keys)].filter((key) => {
    const host = input.hosts.find(({ publicKey }) =>
      key.startsWith(`worktree:${publicKey}:`),
    );
    return (
      !host ||
      !input.connectedHosts.includes(host.publicKey) ||
      !input.loadedHistoryHosts.includes(host.publicKey) ||
      existing.has(key) ||
      unloaded.some((prefix) => key.startsWith(prefix))
    );
  });
}

function isActiveSession(session: TerminalSummary) {
  return (
    sessionAttention(session) !== undefined ||
    session.cliStatus?.state === "active" ||
    session.setup?.state === "running"
  );
}

function isMobileSessionActive(session: TerminalSummary) {
  const command = session.runCommand;
  return (
    isActiveSession(session) ||
    Boolean(session.cliStatus?.failure) ||
    command?.state === "running" ||
    (command?.state === "exited" &&
      command.exitCode !== undefined &&
      command.exitCode !== 0)
  );
}

export function isWorktreeActive(
  sessions: readonly TerminalSummary[],
  childRows: readonly ChildSummary[],
): boolean {
  return sessions.some(isMobileSessionActive) || childRows.some(activeChild);
}

function activeChild(child: ChildSummary) {
  return (
    child.state === "waiting" ||
    child.state === "starting" ||
    child.state === "failed" ||
    childWorkState(child) !== undefined ||
    childAttention(child) !== undefined
  );
}

// During a search keep the parent of a matching child. Counts and Board actions
// always refer to the full conversation, including children in other worktrees.
export function mobileWorktreeRows(
  sessions: TerminalSummary[],
  children: ChildSummary[],
  activeOnly: boolean,
  needle: string,
  pathMatches: boolean,
  selected?: { terminalId?: string; boardConversation?: string },
) {
  const selectedTerminalId = selected?.terminalId;
  const selectedBoardConversation = selected?.boardConversation;
  const working = children.filter(
    (child) =>
      activeChild(child) ||
      Boolean(selectedTerminalId && child.terminalId === selectedTerminalId),
  );
  const activeParents = new Set(working.map((child) => child.parentTerminalId));
  const activeChildParents = new Set(
    children.filter(activeChild).map((child) => child.parentTerminalId),
  );
  const activeCount = sessions.filter(
    (session) =>
      isMobileSessionActive(session) || activeChildParents.has(session.id),
  ).length;
  const active = sessions.filter(
    (session) =>
      isMobileSessionActive(session) ||
      activeParents.has(session.id) ||
      (selectedTerminalId !== undefined && session.id === selectedTerminalId) ||
      Boolean(
        selectedBoardConversation &&
        session.teamConversation === selectedBoardConversation,
      ),
  );
  const eligible = activeOnly ? active : sessions;
  const eligibleChildren = activeOnly ? working : children;
  if (!needle || pathMatches)
    return {
      sessions: eligible,
      children: eligibleChildren,
      active: active.length > 0,
      activeCount,
    };
  const matches = (...values: (string | undefined)[]) =>
    values.filter(Boolean).join(" ").toLocaleLowerCase().includes(needle);
  const matched = new Set(
    eligible
      .filter((session) =>
        matches(
          session.title,
          session.cli?.name,
          session.teamName,
          session.teamGoal,
          session.runCommand?.name,
        ),
      )
      .map((session) => session.id),
  );
  const visibleChildren = eligibleChildren.filter(
    (child) =>
      matched.has(child.parentTerminalId) ||
      matches(child.role, child.title, child.model, child.cli?.name),
  );
  for (const child of visibleChildren) matched.add(child.parentTerminalId);
  return {
    sessions: eligible.filter((session) => matched.has(session.id)),
    children: visibleChildren,
    active: active.length > 0,
    activeCount,
  };
}

export function groupChildrenByParent(children: readonly ChildSummary[]) {
  const groups = new Map<string, ChildSummary[]>();
  for (const child of children) {
    const group = groups.get(child.parentTerminalId);
    if (group) group.push(child);
    else groups.set(child.parentTerminalId, [child]);
  }
  return groups;
}

export function teamActivity(
  parent: TerminalSummary,
  children: ChildSummary[],
) {
  let running = 0;
  let failed = 0;
  let waiting = 0;
  let pending = false;
  for (const child of children) {
    if (child.state === "finished" || child.state === "stopped") continue;
    const work = childWorkState(child);
    if (
      child.state === "failed" ||
      child.cliStatus?.outcome === "failure" ||
      child.cliStatus?.failure
    ) {
      failed++;
    } else if (
      work === "approval" ||
      work === "question" ||
      (child.state === "waiting" && child.waiting === "candidates")
    ) {
      waiting++;
      pending = true;
    } else if (child.state === "starting" || work === "running") {
      pending = true;
      if (child.cliStatus?.stalledSince === undefined) running++;
    }
  }
  // A parent's unread completion is redundant while a child is still working.
  const status = parent.cliStatus;
  const displayParent =
    pending &&
    status?.state === "done" &&
    status.outcome !== "failure" &&
    !status.failure
      ? {
          ...parent,
          cliStatus: {
            state: running ? ("active" as const) : ("idle" as const),
            since: status.since,
          },
        }
      : parent;
  return { running, failed, waiting, displayParent };
}

type AttentionToken =
  | "waiting:approval"
  | "waiting:question"
  | "waiting:candidates"
  | "failed"
  | "done";

function sessionAttention(
  session: TerminalSummary,
): AttentionToken | undefined {
  const status = session.cliStatus;
  if (
    session.state === "error" ||
    session.setup?.state === "failed" ||
    status?.outcome === "failure"
  )
    return "failed";
  if (status?.state === "waiting")
    return status.attention?.kind === "question"
      ? "waiting:question"
      : "waiting:approval";
  if (status?.state === "done") return "done";
  return undefined;
}

function childAttention(child: ChildSummary): AttentionToken | undefined {
  if (child.state === "finished" || child.state === "stopped") return undefined;
  if (child.state === "failed" || child.cliStatus?.outcome === "failure")
    return "failed";
  if (child.state === "waiting" && child.waiting === "candidates")
    return "waiting:candidates";
  const work = childWorkState(child);
  if (work === "approval" || work === "question") return `waiting:${work}`;
  if (child.state === "reported" && !child.decision && work !== "running")
    return "done";
  return undefined;
}

export type WorktreeAttentionSignature = {
  [itemId: string]: string;
};

export function buildWorktreeAttentionSignature(
  sessions: readonly TerminalSummary[],
  childRows: readonly ChildSummary[],
): WorktreeAttentionSignature {
  const entries: [string, AttentionToken][] = [];
  for (const session of sessions) {
    const attention = sessionAttention(session);
    if (attention) entries.push([session.id, attention]);
  }
  for (const child of childRows) {
    const attention = childAttention(child);
    if (attention) entries.push([child.id, attention]);
  }
  return Object.fromEntries(entries);
}

export function hasNewAttentionTransition(
  prev: WorktreeAttentionSignature | undefined,
  next: WorktreeAttentionSignature,
): boolean {
  return Object.entries(next).some(([id, token]) => prev?.[id] !== token);
}

export type PartitionedWorktrees<T extends Worktree = Worktree> = {
  visible: T[];
  archived: T[];
};

export function partitionWorktrees<T extends Worktree>(
  items: readonly T[],
  options: {
    hostKey: string;
    workspacePath: string;
    pinnedKeys: ReadonlySet<string>;
    archivedKeys: ReadonlySet<string>;
    activeOnly: boolean;
    hasQuery: boolean;
    selectedWorktreePath?: string;
    isActive: (item: T) => boolean;
  },
): PartitionedWorktrees<T> {
  const visible: T[] = [];
  const archived: T[] = [];
  const pinned: T[] = [];
  for (const item of items) {
    const key = worktreeOrgKey(
      options.hostKey,
      options.workspacePath,
      item.path,
    );
    if (
      !options.hasQuery &&
      options.activeOnly &&
      item.path !== options.selectedWorktreePath &&
      !options.isActive(item)
    )
      continue;
    if (
      !options.hasQuery &&
      !options.activeOnly &&
      !item.primary &&
      options.archivedKeys.has(key)
    ) {
      archived.push(item);
    } else {
      (options.pinnedKeys.has(key) ? pinned : visible).push(item);
    }
  }
  return { visible: [...pinned, ...visible], archived };
}
