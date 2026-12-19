import {
  childWorkState,
  creationOrder,
  type ChildSummary,
  type CliStatus,
  type HostInfo,
  type TerminalListResult,
  type TerminalSummary,
} from "@iori/protocol";
import type { AttentionItem } from "./attention.ts";
import { hostPathKey } from "./host-path.ts";
import type { OpenWorktree } from "./MobileHome.tsx";
import {
  basename,
  isStalledCliStatus,
  navigationSessionTitle,
  worktreeName,
} from "./navigation/quick-open-model.ts";
import { worktreeOrgKey } from "./navigation/sidebar-organization.ts";

export type MobileHomeModelInput = {
  hosts: readonly HostInfo[];
  connectedHosts: ReadonlySet<string> | readonly string[];
  worktrees: readonly OpenWorktree[];
  terminalLists: Record<string, TerminalListResult>;
  childrenByHost: Record<string, readonly ChildSummary[]>;
  attention: readonly AttentionItem[];
  archivedKeys?: ReadonlySet<string>;
  pinnedKeys?: ReadonlySet<string>;
  shellLabel?: string;
};

type Location = {
  location: string;
  locationDetail?: string;
  hostName?: string;
  // Only identical goals in the same worktree need a start time as well.
  parentStartedAt?: number;
};

export type MobileHomeAttentionItem = AttentionItem &
  Location & {
    title: string;
    parentTitle?: string;
    role?: string;
    childTitle?: string;
    worktree?: OpenWorktree;
  };

export type MobileHomeBoardCounts = {
  runningCount: number;
  doneCount: number;
  failedCount: number;
  totalCount: number;
};

export type MobileHomeActiveChild = {
  child: ChildSummary;
  role?: string;
  title: string;
  terminalId?: string;
  elapsedSinceMs: number;
  state: "running" | "starting";
};

type CheckReason = "failed" | "stalled" | "done";
type SessionState =
  CheckReason | "running" | "starting" | "idle" | "waiting" | "stopped";

export type MobileHomeSessionItem = AttentionItem &
  Location & {
    kind: "session";
    title: string;
    worktree: OpenWorktree;
    elapsedSinceMs: number;
    parentState: SessionState;
    disconnected: boolean;
    conversationId?: string;
    boardCounts?: MobileHomeBoardCounts;
    parentTitle?: string;
    child?: ChildSummary;
    role?: string;
    reason?: CheckReason;
  };

export type MobileHomeRunningTeam = {
  kind: "team";
  parent: MobileHomeSessionItem & {
    conversationId: string;
    parentInAttention?: boolean;
  };
  boardCounts: MobileHomeBoardCounts;
  activeChildren: MobileHomeActiveChild[];
};

export type MobileHomeModel = {
  attention: MobileHomeAttentionItem[];
  toCheck: MobileHomeSessionItem[];
  running: (MobileHomeRunningTeam | MobileHomeSessionItem)[];
  recent: MobileHomeSessionItem[];
  disconnectedHosts: HostInfo[];
  summaryCounts: {
    runningTeams: number;
    runningStandalone: number;
    attention: number;
    toCheck: number;
    recent: number;
  };
};

function failed(status?: CliStatus, terminal?: TerminalSummary) {
  const command = terminal?.runCommand;
  return (
    status?.outcome === "failure" ||
    Boolean(status?.failure) ||
    terminal?.state === "error" ||
    terminal?.setup?.state === "failed" ||
    (command?.state === "exited" &&
      command.exitCode !== undefined &&
      command.exitCode !== 0)
  );
}

function sessionState(
  terminal: TerminalSummary,
  child?: ChildSummary,
): SessionState {
  const status = terminal.cliStatus ?? child?.cliStatus;
  if (child?.state === "failed" || failed(status, terminal)) return "failed";
  if (isStalledCliStatus(status)) return "stalled";
  if (status?.state === "done") return "done";
  if (terminal.setup?.state === "running" || child?.state === "starting")
    return "starting";
  if (terminal.runCommand)
    return terminal.runCommand.state === "running" ? "running" : "stopped";
  if (
    terminal.state === "exited" ||
    terminal.cliResumePending ||
    terminal.restartPending
  )
    return "stopped";
  if (status?.state === "active" || child?.state === "running")
    return "running";
  return status?.state ?? "idle";
}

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

function indexHost(input: MobileHomeModelInput, hostKey: string) {
  const worktrees = new Map<string, OpenWorktree>();
  const repoCounts = new Map<string, number>();
  for (const item of input.worktrees) {
    if (item.host.publicKey !== hostKey) continue;
    worktrees.set(hostPathKey(item.worktree.path), item);
    const key = hostPathKey(item.folder.workspacePath);
    repoCounts.set(key, (repoCounts.get(key) ?? 0) + 1);
  }
  const worktreeAt = (path: string) => worktrees.get(hostPathKey(path));
  const archived = (item?: OpenWorktree) =>
    item &&
    input.archivedKeys?.has(
      worktreeOrgKey(hostKey, item.folder.workspacePath, item.worktree.path),
    );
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
  const seenChildren = new Set<string>();
  const childByTerminal = new Map<string, ChildSummary>();
  const childrenByConversation = new Map<string, ChildSummary[]>();
  for (const child of input.childrenByHost[hostKey] ?? []) {
    const terminal =
      (child.terminalId ? terminals.get(child.terminalId) : undefined) ??
      terminalByChild.get(child.id);
    const terminalId = terminal?.id ?? child.terminalId;
    if (
      seenChildren.has(child.id) ||
      (terminalId && childByTerminal.has(terminalId))
    )
      continue;
    seenChildren.add(child.id);
    const current = {
      ...child,
      terminalId,
      cliStatus: terminal?.cliStatus ?? child.cliStatus,
    };
    if (terminalId) childByTerminal.set(terminalId, current);
    const children = childrenByConversation.get(child.conversation) ?? [];
    children.push(current);
    childrenByConversation.set(child.conversation, children);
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
  return {
    worktreeAt,
    archived,
    terminals,
    childByTerminal,
    parents,
    location,
    childrenByConversation,
  };
}

function summarizeChildren(
  children: readonly ChildSummary[],
  host: ReturnType<typeof indexHost>,
  attention: ReadonlySet<string>,
) {
  const boardCounts = {
    runningCount: 0,
    doneCount: 0,
    failedCount: 0,
    totalCount: 0,
  };
  const activeChildren: MobileHomeActiveChild[] = [];
  const problems: {
    reason: "failed" | "stalled";
    at: number;
    child: ChildSummary;
    terminal?: TerminalSummary;
  }[] = [];
  let lastActivityAt = 0;
  for (const child of children) {
    const terminal = child.terminalId
      ? host.terminals.get(child.terminalId)
      : undefined;
    const path = terminal ? terminalPath(terminal) : child.cwd;
    if (path && host.archived(host.worktreeAt(path))) continue;
    boardCounts.totalCount++;
    const { cliStatus } = child;
    const stalled = isStalledCliStatus(cliStatus);
    const since = cliStatus?.since ?? child.startedAt ?? child.createdAt;
    const at = stalled ? cliStatus.stalledSince : since;
    lastActivityAt = Math.max(
      lastActivityAt,
      at,
      child.createdAt,
      child.startedAt ?? 0,
    );
    if (child.terminalId && attention.has(child.terminalId)) continue;
    if (child.state === "finished") {
      boardCounts.doneCount++;
      continue;
    }
    if (child.state === "stopped") continue;
    const failure = child.state === "failed" || failed(cliStatus, terminal);
    if (failure || stalled) {
      problems.push({
        reason: failure ? "failed" : "stalled",
        at,
        child,
        terminal,
      });
      if (failure) boardCounts.failedCount++;
      continue;
    }
    if (child.state === "starting" || childWorkState(child) === "running") {
      boardCounts.runningCount++;
      activeChildren.push({
        child,
        role: child.role,
        title: child.title,
        terminalId: child.terminalId,
        elapsedSinceMs: at,
        state: child.state === "starting" ? "starting" : "running",
      });
    } else if (child.state === "reported") boardCounts.doneCount++;
  }
  activeChildren.sort((a, b) => creationOrder(a.child, b.child));
  return {
    boardCounts,
    activeChildren,
    lastActivityAt,
    problems,
  };
}

function waitingSince({ terminal }: AttentionItem) {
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

function newestFirst(a: MobileHomeSessionItem, b: MobileHomeSessionItem) {
  return b.elapsedSinceMs - a.elapsedSinceMs || sessionOrder(a, b);
}

export function buildMobileHomeModel(
  input: MobileHomeModelInput,
): MobileHomeModel {
  const connected = new Set(input.connectedHosts);
  const attention: MobileHomeAttentionItem[] = [];
  const toCheck: MobileHomeSessionItem[] = [];
  const running: MobileHomeModel["running"] = [];
  const recent: MobileHomeSessionItem[] = [];
  const disconnectedHosts: HostInfo[] = [];
  const titleFor = (terminal: TerminalSummary) =>
    navigationSessionTitle(terminal, input.shellLabel);
  for (const host of input.hosts) {
    const hostKey = host.publicKey;
    const disconnected = !connected.has(hostKey);
    const hostName =
      connected.size > 1 || disconnected ? host.hostName : undefined;
    const index = indexHost(input, hostKey);
    const waiting = new Set<string>();
    const waitingTeams = new Set<string>();
    const requests = input.attention.filter(
      (item) => item.host.publicKey === hostKey,
    );
    if (disconnected) {
      disconnectedHosts.push(host);
      // Routing exposes only actionable requests. Keep the last known cards
      // alongside this Host's other sessions until its list is refreshed.
      for (const terminal of index.terminals.values()) {
        if (
          terminal.cliStatus?.state === "waiting" &&
          terminal.cliStatus.attention
        )
          requests.push({ host, terminal });
      }
    }
    for (const item of requests) {
      const { terminal } = item;
      if (terminal.teamPreviousParent || waiting.has(terminal.id)) continue;
      waiting.add(terminal.id);
      const child = index.childByTerminal.get(terminal.id);
      const conversation = child?.conversation ?? terminal.teamConversation;
      const parent = conversation ? index.parents.get(conversation) : undefined;
      if (
        conversation &&
        parent &&
        parent.id !== terminal.id &&
        terminal.cliStatus?.attention?.kind === "approval"
      )
        waitingTeams.add(conversation);
      const path = terminalPath(terminal);
      const worktree =
        index.worktreeAt(path) ??
        (parent && index.worktreeAt(terminalPath(parent)));
      attention.push({
        ...item,
        hostName,
        worktree,
        ...(worktree
          ? index.location(worktree, parent)
          : { location: child?.repositoryName ?? basename(path) }),
        title: child?.title ?? titleFor(terminal),
        parentTitle: parent && titleFor(parent),
        role: child?.role,
        childTitle: child?.title,
      });
    }
    for (const terminal of index.terminals.values()) {
      const child = index.childByTerminal.get(terminal.id);
      if (child?.state === "finished" || child?.state === "stopped") continue;
      // Closing the parent also stops completed children. Their final PTY
      // exit status alone says nothing about the result of the task.
      if (
        !child &&
        terminal.teamChild &&
        (terminal.state === "error" || terminal.state === "exited") &&
        !failed(terminal.cliStatus) &&
        terminal.setup?.state !== "failed"
      )
        continue;
      const conversationId = child?.conversation ?? terminal.teamConversation;
      const parent = conversationId
        ? index.parents.get(conversationId)
        : undefined;
      if (parent && parent.id !== terminal.id) continue;
      const worktree = index.worktreeAt(terminalPath(terminal));
      if (!worktree || index.archived(worktree)) continue;
      const parentState = sessionState(terminal, child);
      const status = terminal.cliStatus ?? child?.cliStatus;
      const since = status?.since ?? terminal.createdAt;
      const item: MobileHomeSessionItem = {
        kind: "session",
        host,
        disconnected,
        terminal,
        worktree,
        hostName,
        ...index.location(worktree, parent),
        title: child?.title ?? titleFor(terminal),
        elapsedSinceMs: isStalledCliStatus(status)
          ? status.stalledSince
          : since,
        parentState,
        ...(child && { child, role: child.role }),
      };
      const parentInAttention = waiting.has(terminal.id);
      const active = parentState === "running" || parentState === "starting";
      const reason =
        parentState === "failed" ||
        parentState === "stalled" ||
        parentState === "done"
          ? parentState
          : undefined;
      if (parent && conversationId) {
        const { boardCounts, activeChildren, lastActivityAt, problems } =
          summarizeChildren(
            index.childrenByConversation.get(conversationId) ?? [],
            index,
            waiting,
          );
        for (const { terminal, child, reason, at } of problems) {
          // Board belongs to the parent worktree even when the child runs in
          // another repository. Before the child has a Terminal, open Board.
          toCheck.push({
            ...item,
            conversationId,
            terminal: terminal ?? parent,
            parentTitle: item.title,
            child,
            title: child.title,
            role: child.role,
            parentState: reason,
            reason,
            elapsedSinceMs: at,
          });
        }
        const childrenPending =
          activeChildren.length > 0 ||
          waitingTeams.has(conversationId) ||
          problems.some(({ reason }) => reason === "stalled");
        const checkParent =
          !parentInAttention &&
          reason &&
          (reason !== "done" || !childrenPending);
        if (checkParent) {
          toCheck.push({ ...item, conversationId, boardCounts, reason });
        }
        if (activeChildren.length || (!parentInAttention && active)) {
          running.push({
            kind: "team",
            parent: { ...item, conversationId, parentInAttention },
            boardCounts,
            activeChildren,
          });
        } else if (!parentInAttention && !checkParent && !childrenPending) {
          recent.push({
            ...item,
            conversationId,
            boardCounts,
            elapsedSinceMs: Math.max(since, lastActivityAt),
          });
        }
      } else if (!parentInAttention) {
        if (reason) toCheck.push({ ...item, reason });
        else if (active) running.push(item);
        else if (!child && !terminal.teamChild) recent.push(item);
      }
    }
  }
  attention.sort(attentionOrder);
  toCheck.sort(newestFirst);
  recent.sort(newestFirst);
  running.sort((a, b) =>
    sessionOrder(
      a.kind === "team" ? a.parent : a,
      b.kind === "team" ? b.parent : b,
    ),
  );
  const runningTeams = running.filter((item) => item.kind === "team").length;
  return {
    attention,
    toCheck,
    running,
    recent,
    disconnectedHosts,
    summaryCounts: {
      runningTeams,
      runningStandalone: running.length - runningTeams,
      attention: attention.length,
      toCheck: toCheck.length,
      recent: recent.length,
    },
  };
}
