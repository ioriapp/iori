import {
  childWorkState,
  type ChildSummary,
  type FolderHistoryItem,
  type ForgeStatus,
  type HostInfo,
  type TerminalSummary,
  type Worktree,
} from "@iori/protocol";
import {
  isStalledCliStatus,
  sessionStatus,
  type SessionStatus,
} from "../terminal/session-status.ts";
import {
  teamConversationTitle,
  type NumberedTitle,
  type NumberedTitles,
} from "../terminal/terminal-disambiguation.ts";
import { basename, terminalTitle, worktreeLabel } from "../workspace-labels.ts";
import { teamActivity } from "./sidebar-organization.ts";

function forgeStatusKey(host: string, path: string): string {
  return JSON.stringify([host, path]);
}

export function isProblemChild(child: ChildSummary): boolean {
  if (child.state === "finished" || child.state === "stopped") return false;
  if (
    child.state === "failed" ||
    child.cliStatus?.outcome === "failure" ||
    child.cliStatus?.failure
  )
    return true;
  if (child.state === "waiting" && child.waiting === "candidates") return true;
  const work = childWorkState(child);
  if (work === "approval" || work === "question") return true;
  if (work === "running" && isStalledCliStatus(child.cliStatus)) return true;
  return false;
}

export type SidebarGroupMode = "workspace" | "recent";

export type StatusSectionKey =
  "needs_input" | "failed" | "running" | "done" | "idle";

const GROUP_MODE_STORAGE_KEY = "iori.sidebarGroupMode";
const EXPANDED_CHILDREN_STORAGE_KEY = "iori.expandedTeamChildren";

export function readSidebarGroupMode(): SidebarGroupMode {
  try {
    const value = globalThis.localStorage?.getItem(GROUP_MODE_STORAGE_KEY);
    return value === "recent" || value === "status" ? "recent" : "workspace";
  } catch {
    return "workspace";
  }
}

export function writeSidebarGroupMode(mode: SidebarGroupMode): void {
  try {
    globalThis.localStorage?.setItem(GROUP_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors (private mode, quota, non-browser env).
  }
}

export function conversationExpandKey(
  hostKey: string,
  conversationId: string,
): string {
  return `${hostKey}:${conversationId}`;
}

export function readExpandedTeamChildren(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(EXPANDED_CHILDREN_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((item): item is string => typeof item === "string"),
    );
  } catch {
    return new Set();
  }
}

export function writeExpandedTeamChildren(keys: ReadonlySet<string>): void {
  try {
    globalThis.localStorage?.setItem(
      EXPANDED_CHILDREN_STORAGE_KEY,
      JSON.stringify([...keys]),
    );
  } catch {
    // Ignore storage errors.
  }
}

export function isTeamParentTerminal(terminal: TerminalSummary): boolean {
  return Boolean(
    terminal.teamConversation &&
    !terminal.teamChild &&
    !terminal.teamPreviousParent,
  );
}

export function isStandaloneCliTerminal(terminal: TerminalSummary): boolean {
  return Boolean(
    !terminal.teamConversation &&
    !terminal.teamChild &&
    !terminal.teamPreviousParent &&
    terminal.cli &&
    !terminal.runCommand,
  );
}

export function summarizeLine(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const first = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find(Boolean);
  if (!first) return undefined;
  return first.replace(/\s+/gu, " ");
}

/**
 * Current activity summary ("今していること") shown on the 2nd line of a
 * conversation row in both Workspace and Status views.
 */
export function conversationActivitySummary(
  terminal: TerminalSummary,
): string | undefined {
  if (isTeamParentTerminal(terminal)) {
    return summarizeLine(terminal.teamPlan?.activeTask);
  }
  const status = terminal.cliStatus;
  if (!status) return undefined;
  if (status.state === "waiting" && status.attention) {
    const joined = [
      status.attention.tool,
      summarizeLine(status.attention.summary),
    ]
      .filter(Boolean)
      .join(" ");
    return joined || undefined;
  }
  if (
    status.state === "done" &&
    (status.outcome === "failure" || status.failure)
  ) {
    return summarizeLine(status.failure);
  }
  if (status.state === "active" && status.activity?.kind === "tool") {
    const joined = [
      status.activity.tool,
      summarizeLine(status.activity.summary),
    ]
      .filter(Boolean)
      .join(" ");
    return joined || undefined;
  }
  return summarizeLine(status.response);
}

/**
 * Formats the 2nd-line detail and trailing state label for a row in Status view,
 * avoiding a contradictory "Idle" label on team parents whose section or active
 * task already reflects child work.
 */
export function statusConversationDetail({
  terminal,
  displayTerminal,
  isTeamParent,
  bucket,
  title,
  stateLabel,
  t,
}: {
  terminal: TerminalSummary;
  displayTerminal: TerminalSummary;
  isTeamParent: boolean;
  bucket: StatusSectionKey;
  title: string;
  stateLabel: string | undefined;
  t: (key: string) => string;
}): {
  activityText: string | undefined;
  detailText: string | undefined;
  secondaryState: string | undefined;
} {
  const activityText = conversationActivitySummary(terminal);
  if (!isTeamParent) {
    return {
      activityText,
      detailText: activityText || stateLabel || terminal.cli?.name,
      secondaryState: activityText ? stateLabel : undefined,
    };
  }
  const exited = terminal.state === "exited" || terminal.state === "error";
  const parentOwnIdle =
    !exited &&
    !displayTerminal.cliResumePending &&
    (!displayTerminal.cliStatus || displayTerminal.cliStatus.state === "idle");
  const teamBucketState = parentOwnIdle
    ? bucket === "needs_input"
      ? t("Needs input")
      : bucket === "running"
        ? t("Running")
        : undefined
    : undefined;
  const effectiveState = teamBucketState ?? stateLabel;
  const teamNameText =
    !activityText && terminal.teamName && terminal.teamName !== title
      ? terminal.teamName
      : undefined;
  if (activityText) {
    return {
      activityText,
      detailText: activityText,
      secondaryState: parentOwnIdle ? undefined : effectiveState,
    };
  }
  if (teamNameText) {
    return {
      activityText,
      detailText: teamNameText,
      secondaryState:
        parentOwnIdle && !teamBucketState ? undefined : effectiveState,
    };
  }
  return {
    activityText,
    detailText: effectiveState,
    secondaryState: undefined,
  };
}

function childNeedsInput(child: ChildSummary): boolean {
  if (child.state === "finished" || child.state === "stopped") return false;
  if (child.state === "waiting" && child.waiting === "candidates") return true;
  const work = childWorkState(child);
  return work === "approval" || work === "question";
}

function childHasActiveOrProblemWork(child: ChildSummary): boolean {
  if (child.state === "finished" || child.state === "stopped") return false;
  return (
    isProblemChild(child) ||
    child.state === "starting" ||
    childWorkState(child) === "running"
  );
}

export function statusBucketForConversation(
  terminal: TerminalSummary,
  children: readonly ChildSummary[] = [],
): StatusSectionKey {
  const status = terminal.cliStatus;
  // 1. Needs input (own approval/question, or child approval/question/candidates)
  if (status?.state === "waiting" || children.some(childNeedsInput)) {
    return "needs_input";
  }
  // 2. Failed (parent or standalone CLI itself failed)
  if (
    terminal.state === "error" ||
    terminal.setup?.state === "failed" ||
    (status?.state === "done" &&
      (status.outcome === "failure" || Boolean(status.failure)))
  ) {
    return "failed";
  }
  // 3. Team conversation with running/starting/stalled/failed child (keep visible over Done)
  if (children.some(childHasActiveOrProblemWork)) {
    return "running";
  }
  // 4. Unread completion
  if (status?.state === "done") {
    return "done";
  }
  // 5. Running (own)
  if (status?.state === "active" || terminal.setup?.state === "running") {
    return "running";
  }
  // 6. Idle / read / stopped
  return "idle";
}

export function statusDotForBucket(
  bucket: StatusSectionKey,
  terminal: TerminalSummary,
  children: readonly ChildSummary[],
): SessionStatus {
  const own = sessionStatus(terminal);
  if (bucket === "needs_input") {
    if (own === "approval" || own === "question") return own;
    const child = children.find(childNeedsInput);
    if (child && childWorkState(child) === "question") return "question";
    return "approval";
  }
  if (bucket === "failed") return "failed";
  if (bucket === "done") return "unread";
  if (bucket === "running") {
    if (own === "stalled") return "stalled";
    if (children.some((c) => isStalledCliStatus(c.cliStatus))) return "stalled";
    return "running";
  }
  return own === "stopped" ? "stopped" : "idle";
}

export type StatusConversationEntry = {
  id: string;
  bucket: StatusSectionKey;
  dotStatus: SessionStatus;
  host: HostInfo;
  folder: FolderHistoryItem;
  worktree: Worktree;
  terminal: TerminalSummary;
  displayTerminal: TerminalSummary;
  isTeamParent: boolean;
  children: ChildSummary[];
  numberedTitle?: NumberedTitle;
  title: string;
  repoName: string;
  branchName?: string;
  locationLabel: string;
  forgeStatus?: ForgeStatus;
  connected: boolean;
  isSelected: boolean;
};

export type StatusViewInput = {
  hosts: readonly HostInfo[];
  connectedHosts: readonly string[];
  folders: readonly { host: HostInfo; folder: FolderHistoryItem }[];
  worktreesOf: (folder: FolderHistoryItem) => Worktree[];
  sessionsFor: (hostKey: string, path: string) => TerminalSummary[];
  childrenFor: (hostKey: string, path: string) => readonly ChildSummary[];
  numberedTitlesByHost: Record<string, NumberedTitles>;
  forgeStatuses: Readonly<Record<string, ForgeStatus | undefined>>;
  showForgeStatus: boolean;
  needle: string;
  activeOnly: boolean;
  activeTerminalId?: string;
  activeBoardConversation?: string;
  isChildWorktree?: (hostKey: string, path: string) => boolean;
};

function recentConversationOrder(
  a: StatusConversationEntry,
  b: StatusConversationEntry,
): number {
  const timeA =
    a.terminal.lastUserInputAt ??
    a.terminal.teamConversationStartedAt ??
    a.terminal.createdAt;
  const timeB =
    b.terminal.lastUserInputAt ??
    b.terminal.teamConversationStartedAt ??
    b.terminal.createdAt;
  return (
    timeB - timeA ||
    a.host.publicKey.localeCompare(b.host.publicKey) ||
    a.terminal.id.localeCompare(b.terminal.id)
  );
}

export function buildRecentConversations(input: StatusViewInput): {
  items: StatusConversationEntry[];
  activeCount: number;
  totalCount: number;
} {
  const items: StatusConversationEntry[] = [];
  const connectedSet = new Set(input.connectedHosts);
  const showHost = input.hosts.length > 1;
  const hostOrder = new Map(
    input.hosts.map((host, index) => [host.publicKey, index]),
  );
  const seenTerminals = new Set<string>();
  const needle = input.needle.trim().toLocaleLowerCase();
  let activeCount = 0;
  let totalCount = 0;

  const sortedFolders = [...input.folders].sort(
    (a, b) =>
      (hostOrder.get(a.host.publicKey) ?? 0) -
      (hostOrder.get(b.host.publicKey) ?? 0),
  );

  for (const { host, folder } of sortedFolders) {
    const repoName = basename(
      folder.kind === "git" ? folder.workspacePath : folder.path,
    );
    const trees = input.worktreesOf(folder);
    for (const worktree of trees) {
      const sessions = input.sessionsFor(host.publicKey, worktree.path);
      const allChildren = input.childrenFor(host.publicKey, worktree.path);
      const branch =
        folder.kind === "git"
          ? worktreeLabel(worktree.branch, worktree.path, folder.workspacePath)
          : undefined;
      const branchName = branch && branch !== repoName ? branch : undefined;
      const locationLabel = [
        repoName,
        branchName,
        showHost ? host.hostName : undefined,
      ]
        .filter(Boolean)
        .join(" · ");
      const forgeStatus = input.showForgeStatus
        ? input.forgeStatuses[forgeStatusKey(host.publicKey, worktree.path)]
        : undefined;

      for (const session of sessions) {
        const isTeamParent = isTeamParentTerminal(session);
        const isStandalone = isStandaloneCliTerminal(session);
        if (!isTeamParent && !isStandalone) continue;
        const dedupeKey = `${host.publicKey}:${session.id}`;
        if (seenTerminals.has(dedupeKey)) continue;
        seenTerminals.add(dedupeKey);

        const ownChildren = isTeamParent
          ? allChildren.filter((child) => child.parentTerminalId === session.id)
          : [];
        const activity = isTeamParent
          ? teamActivity(session, ownChildren)
          : undefined;
        const displayTerminal = activity?.displayParent ?? session;
        const bucket = statusBucketForConversation(session, ownChildren);
        const isSelected =
          session.id === input.activeTerminalId ||
          Boolean(
            isTeamParent &&
            input.activeBoardConversation &&
            session.teamConversation === input.activeBoardConversation,
          );

        if (bucket !== "idle") activeCount++;
        totalCount++;

        if (!needle && input.activeOnly && bucket === "idle" && !isSelected) {
          continue;
        }

        const numberedTitle = input.numberedTitlesByHost[host.publicKey]?.get(
          session.id,
        );
        const conversationTitle = isTeamParent
          ? teamConversationTitle(session)
          : "";
        const title =
          numberedTitle?.title ??
          (conversationTitle ||
            (isTeamParent && session.teamName) ||
            terminalTitle(session.title));

        if (needle) {
          const pr = forgeStatus?.pullRequest;
          const haystack = [
            title,
            session.title,
            session.teamName,
            session.teamGoal,
            session.teamPlan?.activeTask,
            session.cli?.name,
            conversationActivitySummary(session),
            host.hostName,
            folder.workspacePath,
            folder.path,
            repoName,
            worktree.branch,
            worktree.path,
            pr ? `#${pr.number}` : undefined,
            ...ownChildren.flatMap((child) => [
              child.role,
              child.title,
              child.model,
              child.cli?.name,
            ]),
          ]
            .filter(Boolean)
            .join(" ")
            .toLocaleLowerCase();
          if (!haystack.includes(needle)) continue;
        }

        items.push({
          id: dedupeKey,
          bucket,
          dotStatus: statusDotForBucket(bucket, displayTerminal, ownChildren),
          host,
          folder,
          worktree,
          terminal: session,
          displayTerminal,
          isTeamParent,
          children: ownChildren,
          numberedTitle,
          title,
          repoName,
          branchName,
          locationLabel,
          forgeStatus,
          connected: connectedSet.has(host.publicKey),
          isSelected,
        });
      }
    }
  }

  items.sort(recentConversationOrder);
  return { items, activeCount, totalCount };
}
