import {
  isStalledCliStatus,
  sessionStatus,
  type SessionStatus,
} from "../terminal/session-status.ts";
import type { TeamsPage } from "../teams/TeamEditor.tsx";
import {
  childWorkState,
  worktreeOrder,
  type ChildSummary,
  type CliStatus,
  type FolderHistoryItem,
  type ForgeStatus,
  type HostInfo,
  type TerminalSummary,
} from "@iori/protocol";
import {
  basename,
  terminalTitle,
  worktreeLabel as worktreeName,
} from "../workspace-labels.ts";
import {
  canonicalTerminalName,
  withTerminalNumber,
  type NumberedTitle,
  type NumberedTitles,
} from "../terminal/terminal-disambiguation.ts";
import {
  buildWorktreeAttentionSignature,
  groupChildrenByParent,
  teamActivity,
  worktreeOrgKey,
} from "./sidebar-organization.ts";

export { basename, worktreeName, isStalledCliStatus };

export type Destination = TeamsPage | "issues" | "settings";
export type QuickOpenItemKind =
  Destination | "worktree" | "agent" | "terminal" | "child" | "pr";

export type QuickOpenAttentionLevel =
  "approval" | "question" | "failed" | "stalled" | "done";

export type QuickOpenStatusKind = SessionStatus;

type WorktreeTarget = {
  hostKey: string;
  workspacePath: string;
  worktreePath: string;
};

export type QuickOpenEntry = {
  id: string;
  kind: QuickOpenItemKind;
  title: string;
  numberedTitle?: NumberedTitle;
  hostKey: string;
  hostName: string;
  hostConnected: boolean;
  workspacePath: string;
  repoName: string;
  worktreePath: string;
  worktreeName: string;
  subtitlePrefix: string;
  subtitleBranch?: string;
  cliId?: string;
  isTeamParent?: boolean;
  archived: boolean;
  pinned: boolean;
  status?: QuickOpenStatusKind;
  attentionLevel?: QuickOpenAttentionLevel;
  elapsedSinceMs?: number;
  prNumber?: number;
  prTitle?: string;
  searchText: string;
  target:
    | ({ kind: "worktree" } & WorktreeTarget)
    | ({ kind: "terminal"; terminalId: string } & WorktreeTarget)
    | ({ kind: "child"; childTerminalId: string } & WorktreeTarget)
    | ({ kind: "pr" } & WorktreeTarget)
    | { kind: "destination"; page: Destination };
};

export function quickOpenWorktreeId(
  hostKey: string,
  workspacePath: string,
  worktreePath: string,
): string {
  return `wt:${JSON.stringify([hostKey, workspacePath, worktreePath])}`;
}

export function quickOpenTerminalId(
  hostKey: string,
  workspacePath: string,
  worktreePath: string,
  terminalId: string,
): string {
  return `term:${JSON.stringify([hostKey, workspacePath, worktreePath, terminalId])}`;
}

export function quickOpenChildId(
  hostKey: string,
  workspacePath: string,
  worktreePath: string,
  childId: string,
): string {
  return `child:${JSON.stringify([hostKey, workspacePath, worktreePath, childId])}`;
}

export function quickOpenPrId(
  hostKey: string,
  workspacePath: string,
  worktreePath: string,
): string {
  return `pr:${JSON.stringify([hostKey, workspacePath, worktreePath])}`;
}

export type QuickOpenMruRecord = {
  id: string;
  at: number;
};

export function pushQuickOpenMru(
  list: readonly QuickOpenMruRecord[],
  id: string,
  at: number,
  maxItems = 30,
): QuickOpenMruRecord[] {
  return [{ id, at }, ...list.filter((item) => item.id !== id)].slice(
    0,
    maxItems,
  );
}

export type QuickOpenBuildInput = {
  hosts: readonly HostInfo[];
  connectedHosts: readonly string[];
  folders: readonly { host: HostInfo; folder: FolderHistoryItem }[];
  isChildWorktree: (hostKey: string, worktreePath: string) => boolean;
  sessionsFor: (
    hostKey: string,
    worktreePath: string,
  ) => readonly TerminalSummary[];
  numberedTitlesByHost: Record<string, NumberedTitles>;
  childRowsFor: (
    hostKey: string,
    worktreePath: string,
  ) => readonly ChildSummary[];
  forgeStatuses: Readonly<Record<string, ForgeStatus | undefined>>;
  pinnedKeys: ReadonlySet<string>;
  archivedKeys: ReadonlySet<string>;
  mru: readonly QuickOpenMruRecord[];
  activeEntryIds?: ReadonlySet<string>;
};

export type QuickOpenSnapshot = {
  all: QuickOpenEntry[];
  toCheck: QuickOpenEntry[];
  recent: QuickOpenEntry[];
};

const attentionOrder: Record<QuickOpenAttentionLevel, number> = {
  approval: 0,
  question: 1,
  failed: 2,
  stalled: 3,
  done: 4,
};

function attentionLevel(
  token: string | undefined,
  status?: CliStatus,
): QuickOpenAttentionLevel | undefined {
  switch (token) {
    case "waiting:approval":
      return "approval";
    case "waiting:question":
      return "question";
    case "failed":
    case "done":
      return token;
    default:
      return isStalledCliStatus(status) ? "stalled" : undefined;
  }
}

export function navigationSessionTitle(
  terminal: TerminalSummary,
  shellLabel = "Terminal",
): string {
  if (terminal.teamChild) return terminal.cli?.name ?? shellLabel;
  if (terminal.runCommand || terminal.teamConversation)
    return canonicalTerminalName(terminal, () => shellLabel);
  const title = terminalTitle(terminal.title).trim();
  const custom =
    title !== terminal.cli?.name && title !== terminal.shell ? title : "";
  return custom || (terminal.cli?.name ?? shellLabel);
}

function searchText(...values: (string | undefined)[]) {
  return values.filter(Boolean).join(" ").toLocaleLowerCase();
}

function mruTimes(mru: readonly QuickOpenMruRecord[]) {
  return new Map(mru.map(({ id, at }) => [id, at]));
}

export function buildQuickOpenSnapshot(
  input: QuickOpenBuildInput,
): QuickOpenSnapshot {
  const all: QuickOpenEntry[] = [];
  const seen = new Set<string>();
  const add = (
    entry: Omit<QuickOpenEntry, "searchText">,
    ...extra: (string | undefined)[]
  ) => {
    if (seen.has(entry.id)) return;
    seen.add(entry.id);
    all.push({
      ...entry,
      ...(!entry.hostConnected
        ? {
            status: undefined,
            attentionLevel: undefined,
            elapsedSinceMs: undefined,
          }
        : {}),
      searchText: searchText(
        entry.title,
        entry.prNumber?.toString(),
        entry.hostName,
        entry.repoName,
        entry.worktreeName,
        entry.cliId,
        ...extra,
      ),
    });
  };
  for (const host of input.hosts) {
    const hostKey = host.publicKey;
    const hostConnected = input.connectedHosts.includes(hostKey);
    for (const { host: folderHost, folder } of input.folders) {
      if (folderHost.publicKey !== hostKey) continue;
      const workspacePath = folder.workspacePath;
      const repoName = basename(workspacePath);
      const worktrees =
        folder.kind === "git"
          ? (folder.worktrees ?? [])
              .map((item) => ({
                ...item,
                label: worktreeName(item.branch, item.path, workspacePath),
              }))
              .sort(worktreeOrder)
          : [
              {
                path: folder.path,
                primary: true,
                label: basename(folder.path),
              },
            ];
      for (const item of worktrees) {
        const worktreePath = item.path;
        if (!item.primary && input.isChildWorktree(hostKey, worktreePath))
          continue;
        const target = { hostKey, workspacePath, worktreePath };
        const key = worktreeOrgKey(hostKey, workspacePath, worktreePath);
        const base = {
          ...target,
          hostName: host.hostName,
          hostConnected,
          repoName,
          worktreeName: item.label,
          subtitlePrefix: `${host.hostName} · ${repoName}`,
          archived: !item.primary && input.archivedKeys.has(key),
          pinned: input.pinnedKeys.has(key),
        };
        const children = input.childRowsFor(hostKey, worktreePath);
        const childTerminalIds = new Set(
          children.map((child) => child.terminalId),
        );
        const sessions = input
          .sessionsFor(hostKey, worktreePath)
          .filter(
            (session) =>
              !session.teamPreviousParent &&
              !session.teamChild &&
              !childTerminalIds.has(session.id),
          );
        const attention = buildWorktreeAttentionSignature(sessions, children);
        const childrenByParent = groupChildrenByParent(children);
        add({
          ...base,
          id: quickOpenWorktreeId(hostKey, workspacePath, worktreePath),
          kind: "worktree",
          title: item.label,
          target: { ...target, kind: "worktree" },
        });
        for (const session of sessions) {
          const level = attentionLevel(
            attention[session.id],
            session.cliStatus,
          );
          const displaySession = session.teamConversation
            ? teamActivity(session, childrenByParent.get(session.id) ?? [])
                .displayParent
            : session;
          const title = terminalTitle(session.title);
          const numberedTitle = input.numberedTitlesByHost[hostKey]?.get(
            session.id,
          );
          add(
            {
              ...base,
              id: quickOpenTerminalId(
                hostKey,
                workspacePath,
                worktreePath,
                session.id,
              ),
              kind: session.cli ? "agent" : "terminal",
              title: numberedTitle
                ? withTerminalNumber(
                    numberedTitle.title,
                    numberedTitle.displayNumber,
                  )
                : session.teamConversation
                  ? navigationSessionTitle(session)
                  : title,
              numberedTitle,
              subtitleBranch: item.label,
              cliId: session.cli?.id,
              isTeamParent: Boolean(session.teamConversation),
              status: sessionStatus(displaySession),
              attentionLevel: displaySession === session ? level : undefined,
              elapsedSinceMs:
                level === "stalled"
                  ? session.cliStatus?.stalledSince
                  : session.cliStatus?.since,
              target: { ...target, kind: "terminal", terminalId: session.id },
            },
            session.cli?.name,
            session.teamName,
            ...(session.teamConversation
              ? [title, basename(worktreePath)]
              : []),
          );
        }
        for (const child of children) {
          if (
            !child.terminalId ||
            child.state === "finished" ||
            child.state === "stopped"
          )
            continue;
          const level = attentionLevel(attention[child.id], child.cliStatus);
          const childRepo = child.repositoryName ?? repoName;
          const childBranch = child.worktreeRemoved
            ? item.label
            : (child.branch ?? item.label);
          add(
            {
              ...base,
              repoName: childRepo,
              worktreeName: childBranch,
              subtitlePrefix: `${host.hostName} · ${childRepo}`,
              id: quickOpenChildId(
                hostKey,
                workspacePath,
                worktreePath,
                child.id,
              ),
              kind: "child",
              title: [child.role, child.title].filter(Boolean).join(" · "),
              subtitleBranch: childBranch,
              cliId: child.cli?.id,
              status:
                level ??
                (child.state === "starting" ||
                childWorkState(child) === "running"
                  ? "running"
                  : "idle"),
              attentionLevel: level,
              elapsedSinceMs:
                level === "stalled"
                  ? child.cliStatus?.stalledSince
                  : (child.cliStatus?.since ?? child.startedAt),
              target: {
                ...target,
                kind: "child",
                childTerminalId: child.terminalId,
              },
            },
            child.cli?.name,
            child.role,
          );
        }
        const pr =
          input.forgeStatuses[JSON.stringify([hostKey, worktreePath])]
            ?.pullRequest;
        if (pr) {
          add({
            ...base,
            id: quickOpenPrId(hostKey, workspacePath, worktreePath),
            kind: "pr",
            title: `PR #${pr.number}`,
            subtitleBranch: item.label,
            prNumber: pr.number,
            target: { ...target, kind: "pr" },
          });
        }
      }
    }
  }
  const toCheck = all
    .filter((entry) => entry.attentionLevel !== undefined)
    .sort(
      (a, b) =>
        attentionOrder[a.attentionLevel!] - attentionOrder[b.attentionLevel!] ||
        (b.elapsedSinceMs ?? 0) - (a.elapsedSinceMs ?? 0),
    );
  const checked = new Set(toCheck.map((entry) => entry.id));
  const recent = all.filter(
    (entry) => !checked.has(entry.id) && !input.activeEntryIds?.has(entry.id),
  );
  const times = mruTimes(input.mru);
  const mruRecent =
    input.mru.length === 0
      ? []
      : recent
          .filter((entry) => times.has(entry.id))
          .sort((a, b) => times.get(b.id)! - times.get(a.id)!);
  return {
    all,
    toCheck,
    recent: (mruRecent.length > 0 ? mruRecent : recent).slice(0, 10),
  };
}

export function filterQuickOpenEntries(
  entries: readonly QuickOpenEntry[],
  query: string,
  mru: readonly QuickOpenMruRecord[],
): QuickOpenEntry[] {
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const times = mruTimes(mru);
  const direct = (entry: QuickOpenEntry) => {
    const words = entry.title.toLocaleLowerCase().split(/\s+/u);
    if (entry.prNumber !== undefined) words.push(`#${entry.prNumber}`);
    return tokens.every((token) =>
      words.some((word) => word.startsWith(token)),
    );
  };
  return entries
    .filter((entry) =>
      tokens.every((token) => entry.searchText.includes(token)),
    )
    .map((entry) => ({ entry, direct: direct(entry) }))
    .sort(
      (a, b) =>
        Number(b.direct) - Number(a.direct) ||
        (times.get(b.entry.id) ?? -1) - (times.get(a.entry.id) ?? -1) ||
        Number(a.entry.archived) - Number(b.entry.archived),
    )
    .map(({ entry }) => entry);
}

// Navigation targets never participate in attention or recent history.
export function quickOpenDestinations(
  query: string,
  hosts: readonly HostInfo[],
  connectedHosts: readonly string[],
  folders: QuickOpenBuildInput["folders"],
  hasIssues: (host: string, path: string) => boolean,
  t: (key: string) => string,
): QuickOpenEntry[] {
  if (!query.trim()) return [];
  const entries: QuickOpenEntry[] = [];
  for (const host of hosts) {
    const hostKey = host.publicKey;
    const add = (page: Destination, name: string, workspacePath = "") => {
      const title = t(name);
      const repoName = workspacePath ? basename(workspacePath) : "";
      entries.push({
        id: `destination:${JSON.stringify([hostKey, page, workspacePath])}`,
        kind: page,
        title,
        hostKey,
        hostName: host.hostName,
        hostConnected: connectedHosts.includes(hostKey),
        workspacePath,
        repoName,
        worktreePath: "",
        worktreeName: "",
        subtitlePrefix: [host.hostName, repoName].filter(Boolean).join(" · "),
        archived: false,
        pinned: false,
        searchText: searchText(name, title, host.hostName, repoName),
        target: { kind: "destination", page },
      });
    };
    add("records", "Records");
    add("automations", "Automations");
    add("teams", "Teams");
    add("agents", "AI Agents");
    for (const item of folders) {
      if (
        item.host.publicKey === hostKey &&
        item.folder.kind === "git" &&
        hasIssues(hostKey, item.folder.workspacePath)
      )
        add("issues", "Issues", item.folder.workspacePath);
    }
    add("settings", "Settings");
  }
  return filterQuickOpenEntries(entries, query, []);
}
