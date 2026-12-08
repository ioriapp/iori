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

export function isWorktreeActive(
  sessions: readonly TerminalSummary[],
  childRows: readonly ChildSummary[],
): boolean {
  return (
    sessions.some(
      (session) =>
        sessionAttention(session) !== undefined ||
        session.cliStatus?.state === "active" ||
        session.cliStatus?.state === "waiting" ||
        session.setup?.state === "running",
    ) ||
    childRows.some(
      (child) => child.state !== "finished" && child.state !== "stopped",
    )
  );
}

type AttentionToken =
  "waiting:approval" | "waiting:question" | "failed" | "done";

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
