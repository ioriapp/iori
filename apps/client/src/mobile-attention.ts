import {
  creationOrder,
  type ChildSummary,
  type FolderHistoryItem,
  type HostInfo,
  type TerminalListResult,
  type TerminalSummary,
  type Worktree,
} from "@iori/protocol";
import type { AttentionItem } from "./attention.ts";
import { hostPathKey } from "./host-path.ts";
import {
  basename,
  navigationSessionTitle,
  worktreeName,
} from "./navigation/quick-open-model.ts";

export type OpenWorktree = {
  host: HostInfo;
  folder: FolderHistoryItem;
  worktree: Worktree;
};

export type MobileAttentionInput = {
  hosts: readonly HostInfo[];
  worktrees: readonly OpenWorktree[];
  terminalLists: Record<string, TerminalListResult>;
  childrenByHost: Record<string, readonly ChildSummary[]>;
  shellLabel?: string;
};

export type MobileAttentionItem = AttentionItem & {
  title: string;
  parentTitle?: string;
  role?: string;
  childTitle?: string;
  location: string;
  locationDetail?: string;
  parentStartedAt?: number;
};

function terminalPath(terminal: TerminalSummary) {
  return terminal.worktreePath ?? terminal.cwd;
}

/** A parent handoff keeps the original start time, as in Board. */
export function duplicateGoalStarts(
  parents: Iterable<TerminalSummary>,
  shellLabel?: string,
) {
  const first = new Map<string, TerminalSummary>();
  const starts = new Map<string, number>();
  for (const parent of parents) {
    const key = `${hostPathKey(terminalPath(parent))}\0${navigationSessionTitle(parent, shellLabel)}`;
    const other = first.get(key);
    if (!other) first.set(key, parent);
    else {
      starts.set(other.id, other.teamConversationStartedAt ?? other.createdAt);
      starts.set(
        parent.id,
        parent.teamConversationStartedAt ?? parent.createdAt,
      );
    }
  }
  return starts;
}

function indexHost(input: MobileAttentionInput, hostKey: string) {
  const worktrees = new Map<string, OpenWorktree>();
  const repoCounts = new Map<string, number>();
  for (const item of input.worktrees) {
    if (item.host.publicKey !== hostKey) continue;
    worktrees.set(hostPathKey(item.worktree.path), item);
    const key = hostPathKey(item.folder.workspacePath);
    repoCounts.set(key, (repoCounts.get(key) ?? 0) + 1);
  }
  const worktreeAt = (path: string) => worktrees.get(hostPathKey(path));
  const terminals = new Map(
    (input.terminalLists[hostKey]?.terminals ?? [])
      .filter((terminal) => !terminal.teamPreviousParent)
      .map((terminal) => [terminal.id, terminal]),
  );
  // The terminal and child lists arrive separately, including during handoff.
  const terminalByChild = new Map<string, TerminalSummary>();
  for (const terminal of terminals.values()) {
    if (terminal.teamChild) terminalByChild.set(terminal.teamChild, terminal);
  }
  const childByTerminal = new Map<string, ChildSummary>();
  for (const child of input.childrenByHost[hostKey] ?? []) {
    const id = child.terminalId ?? terminalByChild.get(child.id)?.id;
    if (id) childByTerminal.set(id, child);
  }
  const parents = new Map<string, TerminalSummary>();
  const parentCounts = new Map<string, number>();
  for (const terminal of terminals.values()) {
    if (
      !terminal.teamConversation ||
      terminal.teamChild ||
      childByTerminal.has(terminal.id)
    )
      continue;
    parents.set(terminal.teamConversation, terminal);
    const path = hostPathKey(terminalPath(terminal));
    parentCounts.set(path, (parentCounts.get(path) ?? 0) + 1);
  }
  const starts = duplicateGoalStarts(parents.values(), input.shellLabel);
  function location(item: OpenWorktree, parent?: TerminalSummary) {
    const { folder, worktree } = item;
    const location = basename(
      folder.kind === "git" ? folder.workspacePath : folder.path,
    );
    const showDetail =
      (repoCounts.get(hostPathKey(folder.workspacePath)) ?? 0) > 1 ||
      (parentCounts.get(hostPathKey(worktree.path)) ?? 0) > 1;
    const detail = showDetail
      ? worktreeName(worktree.branch, worktree.path, folder.workspacePath)
      : undefined;
    return {
      location,
      locationDetail: detail === location ? undefined : detail,
      parentStartedAt: parent && starts.get(parent.id),
    };
  }
  return { worktreeAt, childByTerminal, parents, location };
}

function waitingSince({ terminal, blockedChild }: AttentionItem) {
  if (blockedChild) return blockedChild.createdAt;
  return (
    terminal.cliStatus?.waitingSince ??
    terminal.cliStatus?.since ??
    terminal.createdAt
  );
}

function sessionOrder(a: AttentionItem, b: AttentionItem) {
  return (
    creationOrder(a.terminal, b.terminal) ||
    a.host.publicKey.localeCompare(b.host.publicKey)
  );
}

export function attentionOrder(a: AttentionItem, b: AttentionItem) {
  return waitingSince(a) - waitingSince(b) || sessionOrder(a, b);
}

export function isUnseenFailure(
  terminal: TerminalSummary,
  isChild = false,
): boolean {
  return (
    !isChild &&
    !terminal.teamChild &&
    !terminal.teamPreviousParent &&
    terminal.cliStatus?.state === "done" &&
    terminal.cliStatus.outcome === "failure" &&
    terminal.cliStatus.seen === false
  );
}

// A disconnected Host retains its last known requests. Folder visibility and
// filtering only affect the tree, never which requests the user can review.
export function mobileAttention(input: MobileAttentionInput) {
  const items: MobileAttentionItem[] = [];
  for (const host of input.hosts) {
    const terminals = (
      input.terminalLists[host.publicKey]?.terminals ?? []
    ).filter((terminal) => !terminal.teamPreviousParent);
    const requests = terminals.filter(
      (terminal) =>
        terminal.cliStatus?.state === "waiting" && terminal.cliStatus.attention,
    );
    const candidates = terminals.filter(
      (terminal) =>
        !terminal.teamChild &&
        terminal.cliStatus?.state === "done" &&
        terminal.cliStatus.outcome === "failure" &&
        terminal.cliStatus.seen === false,
    );
    const blocked = (input.childrenByHost[host.publicKey] ?? []).filter(
      (child) =>
        child.state === "waiting" &&
        child.waiting === "candidates" &&
        !child.cliStatus?.attention,
    );
    if (!requests.length && !blocked.length && !candidates.length) continue;
    const index = indexHost(input, host.publicKey);
    const unseenFailures = candidates.filter(
      (terminal) => !index.childByTerminal.has(terminal.id),
    );
    for (const child of blocked) {
      const parent = index.parents.get(child.conversation);
      if (!parent) continue;
      const worktree = index.worktreeAt(terminalPath(parent));
      items.push({
        host,
        terminal: parent,
        blockedChild: child,
        ...(worktree
          ? index.location(worktree, parent)
          : { location: child.repositoryName ?? basename(child.parentCwd) }),
        title: child.title,
        parentTitle: navigationSessionTitle(parent, input.shellLabel),
        role: child.role,
        childTitle: child.title,
      });
    }
    for (const terminal of requests) {
      const child = index.childByTerminal.get(terminal.id);
      const conversation = child?.conversation ?? terminal.teamConversation;
      const parent = conversation ? index.parents.get(conversation) : undefined;
      const path = terminalPath(terminal);
      const worktree =
        index.worktreeAt(path) ??
        (parent && index.worktreeAt(terminalPath(parent)));
      items.push({
        host,
        terminal,
        ...(worktree
          ? index.location(worktree, parent)
          : { location: child?.repositoryName ?? basename(path) }),
        title:
          child?.title ?? navigationSessionTitle(terminal, input.shellLabel),
        parentTitle: parent && navigationSessionTitle(parent, input.shellLabel),
        role: child?.role,
        childTitle: child?.title,
      });
    }
    for (const terminal of unseenFailures) {
      const path = terminalPath(terminal);
      const worktree = index.worktreeAt(path);
      items.push({
        host,
        terminal,
        ...(worktree
          ? index.location(worktree, terminal)
          : { location: basename(path) }),
        title: navigationSessionTitle(terminal, input.shellLabel),
      });
    }
  }
  return items.sort(attentionOrder);
}

export function conversationStartLabel(
  at: number | undefined,
  t: (key: string) => string,
) {
  if (at === undefined) return;
  return t("Started {time}").replace(
    "{time}",
    new Date(at).toLocaleString(document.documentElement.lang),
  );
}

export function approvalFor(item: AttentionItem) {
  if (item.blockedChild) return;
  const detail = item.terminal.cliStatus?.attention;
  return detail?.kind === "approval" ? detail.approval : undefined;
}

export type HeldApproval = {
  item: MobileAttentionItem;
  state: "sending" | "resolved" | "unavailable" | "dismissed";
  decision: "allow" | "deny";
};

export function sameApproval(a: AttentionItem, b: AttentionItem) {
  if (a.blockedChild || b.blockedChild) return false;
  const detailA = a.terminal.cliStatus?.attention;
  const detailB = b.terminal.cliStatus?.attention;
  if (
    a.host.publicKey !== b.host.publicKey ||
    a.terminal.id !== b.terminal.id ||
    detailA?.kind !== "approval" ||
    detailB?.kind !== "approval"
  )
    return false;
  if (detailB.approval) return detailA.approval?.id === detailB.approval.id;
  // The response channel can close while the CLI still shows this prompt.
  // A continuous wait may span several requests with identical summaries.
  return (
    a.terminal.cliStatus?.since === b.terminal.cliStatus?.since &&
    waitingSince(a) === waitingSince(b) &&
    detailA.tool === detailB.tool &&
    detailA.summary === detailB.summary
  );
}

export function attentionRows(
  requests: MobileAttentionItem[],
  held: HeldApproval[],
) {
  const live = requests.filter(
    (item) => !held.some((row) => sameApproval(row.item, item)),
  );
  const rows = [
    ...held.filter((row) => row.state !== "dismissed"),
    ...live.map((item) => ({
      item,
      state: "unanswered" as const,
      decision: undefined,
    })),
  ].sort((a, b) => attentionOrder(a.item, b.item));
  // If only the response channel closed, the user still needs to answer in
  // the CLI. Once the prompt is gone, keep the notice out of the count.
  const confirmations = new Set(
    held
      .filter(
        (row) =>
          row.state === "resolved" ||
          (row.state === "unavailable" &&
            !requests.some((item) => sameApproval(row.item, item))),
      )
      .map((row) => row.item),
  );
  // A confirmation must not collapse above another approval or an in-flight reply.
  let lastApproval = -1;
  rows.forEach(({ item }, index) => {
    if (
      !item.blockedChild &&
      !confirmations.has(item) &&
      item.terminal.cliStatus?.attention?.kind === "approval"
    )
      lastApproval = index;
  });
  return {
    rows,
    unanswered: rows
      .filter((row) => !confirmations.has(row.item))
      .map((row) => row.item),
    dismissible: rows
      .slice(lastApproval + 1)
      .filter((row) => confirmations.has(row.item)),
  };
}
