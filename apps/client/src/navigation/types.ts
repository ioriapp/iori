import type { DragEvent as ReactDragEvent, ReactNode, RefObject } from "react";
import { worktreeOrder } from "@iori/protocol";
import type {
  CliSummary,
  FolderHistoryItem,
  ForgeIssueRepository,
  HostInfo,
  TerminalSummary,
  Worktree,
} from "@iori/protocol";
import type { ChildRowProps } from "../teams/ChildRows.tsx";
import type { NumberedTitles } from "../terminal/terminal-disambiguation.ts";
import { elapsedTime } from "../teams/board-i18n.ts";
import { isStalledCliStatus } from "../CliStatus.tsx";
import { hostPathKey } from "../host-path.ts";
import type { HostDataState } from "../workspace/HostDataNotices.tsx";
import { worktreeLabel, type WorkspaceViewKind } from "../workspace-panel.tsx";

export type SidebarFolder = { host: HostInfo; folder: FolderHistoryItem };

export type ActivityGroup = { cli?: CliSummary; count: number };

export type NavigationProps = HostDataState & {
  showForgeStatus: boolean;
  clisRevision: number;
  childRows: (hostKey: string, path: string) => ChildRowProps;
  isChildWorktree: (hostKey: string, path: string) => boolean;
  sessionsFor: (hostKey: string, path: string) => TerminalSummary[];
  numberedTitlesByHost: Record<string, NumberedTitles>;
  t: (key: string) => string;
  onReorderHosts: (keys: string[]) => void;
  collapsedKeys?: string[];
  onCollapsedChange: (keys: string[], automatic?: boolean) => void;
  pinnedKeys?: string[];
  onPinnedChange?: (keys: string[], automatic?: boolean) => void;
  archivedKeys?: string[];
  onArchivedChange?: (keys: string[], automatic?: boolean) => void;
  clientOs?: string;
  onOpenQuickOpen?: () => void;
  onReorderFolders: (hostKey: string, paths: string[]) => void;
  observedHosts: Record<string, HostInfo>;
  mobileListVisible: boolean;
  listScrollTop: RefObject<number>;
  mobileUsage?: ReactNode;
  mobileAttention?: ReactNode;
  pcAttention?: ReactNode;
  attentionOpen?: boolean;
  attentionHasRows?: boolean;
  onAttentionOpenChange?: (open: boolean) => void;
  teamsHostKey?: string;
  onTeams: (host: HostInfo) => void;
  issueRepositories: Record<string, ForgeIssueRepository | null>;
  folders: SidebarFolder[];
  selected?: { hostKey: string; workspacePath: string; worktreePath: string };
  removeError: string;
  dragViews: boolean;
  onDeleteWorktree: (
    host: HostInfo,
    path: string,
    cleanup: boolean,
    label?: string,
  ) => void;
  onCreate: (host: HostInfo, folder: FolderHistoryItem) => void;
  onOpenIssues: (host: HostInfo, folder: FolderHistoryItem) => void;
  onSelectWorktree: (
    host: HostInfo,
    folder: FolderHistoryItem,
    worktree: Worktree,
  ) => void;
  onNewTab: (
    host: HostInfo,
    folder: FolderHistoryItem,
    worktree: Worktree,
  ) => void;
  onOpenBoard: (
    host: HostInfo,
    folder: FolderHistoryItem,
    worktree: Worktree,
    conversation: string,
  ) => void;
  /** A worktree row's PR or CI mark: that worktree's PR / CI View. */
  onOpenCi: (
    host: HostInfo,
    folder: FolderHistoryItem,
    item: Worktree,
    section?: "ci" | "pr",
  ) => void;
  onDragView: (
    kind: WorkspaceViewKind,
    terminalId?: string,
    source?: { hostKey: string; workspacePath: string; worktreePath: string },
  ) => (event: ReactDragEvent<HTMLButtonElement>) => void;
  attentionCount: number;
  onAttention: () => void;
  activeTerminalId?: string;
  terminalErrors: Record<string, Record<string, string>>;
  onOpenTerminal: (terminalId: string, hostKey: string) => void;
  onCloseTerminal: (hostKey: string, terminalId: string) => void;
  onCloseAllTerminals?: (
    host: HostInfo,
    paths: string[],
    label: string,
    worktreeLabels?: Record<string, string>,
  ) => void;
  onRestartCommand?: (hostKey: string, terminalId: string) => void;
  onStopCommand?: (hostKey: string, terminalId: string) => void;
  onAddFolder: (hostKey: string) => void;
  onRegisterNewHost?: () => void;
  onRemoveFolder: (hostKey: string, folder: FolderHistoryItem) => void;
  onSettings: (
    hostKey?: string,
    repositoryPath?: string,
    section?: "commands" | "git",
  ) => void;
};

export function worktreesOf(folder: FolderHistoryItem): Worktree[] {
  if (folder.kind !== "git")
    return [{ path: folder.path, detached: false, primary: true }];
  return (folder.worktrees ?? [])
    .map((item) => ({
      item,
      path: item.path,
      primary: item.primary,
      createdAt: item.createdAt,
      label: worktreeLabel(item.branch, item.path, folder.workspacePath),
    }))
    .sort(worktreeOrder)
    .map(({ item }) => item);
}

/** A child may use a worktree in another repository on the same Host. */
export function indexWorktrees(folders: SidebarFolder[]) {
  const byHost: Record<string, Record<string, Worktree>> = {};
  for (const { host, folder } of folders) {
    const byPath = (byHost[host.publicKey] ??= {});
    for (const item of folder.worktrees ?? [])
      byPath[hostPathKey(item.path)] = item;
  }
  return byHost;
}

export function parentStateLabel(
  terminal: TerminalSummary,
  t: (key: string) => string,
  now: number,
) {
  if (terminal.state === "exited" || terminal.state === "error")
    return t("Exited");
  if (terminal.cliResumePending) return t("Stopped");
  const status = terminal.cliStatus;
  if (!status) return undefined;
  if (isStalledCliStatus(status))
    return `${t("Not responding")} · ${elapsedTime(now - status.stalledSince)}`;
  if (status.state === "waiting")
    return t(status.attention?.kind === "question" ? "Question" : "Approval");
  if (status.state === "active") return t("Running");
  if (status.state === "done")
    return t(status.outcome === "failure" ? "Failed" : "Done");
  return t(status.state === "stopped" ? "Stopped" : "Idle");
}
