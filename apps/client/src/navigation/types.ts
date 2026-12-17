import type { DragEvent as ReactDragEvent } from "react";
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
import { elapsedTime } from "../teams/board-i18n.ts";
import { isStalledCliStatus } from "../CliStatus.tsx";
import type { HostDataState } from "../workspace/HostDataNotices.tsx";
import {
  terminalTitle,
  worktreeLabel,
  type WorkspaceViewKind,
} from "../workspace-panel.tsx";

export type SidebarFolder = { host: HostInfo; folder: FolderHistoryItem };

export type ActivityGroup = { cli?: CliSummary; count: number };

export function mobileSessionTitle(terminal: TerminalSummary) {
  const title = terminalTitle(terminal.title).trim();
  const customTitle =
    title !== terminal.cli?.name && title !== terminal.shell ? title : "";
  return (
    terminal.teamGoal?.trim() ||
    terminal.runCommand?.name ||
    customTitle ||
    terminal.teamName ||
    title ||
    terminal.cli?.name ||
    terminal.shell
  );
}

export type NavigationProps = HostDataState & {
  showForgeStatus: boolean;
  clisRevision: number;
  childRows: (hostKey: string, path: string) => ChildRowProps;
  isChildWorktree: (hostKey: string, path: string) => boolean;
  sessionsFor: (hostKey: string, path: string) => TerminalSummary[];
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
  homeActive: boolean;
  onHome: () => void;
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
  onOpenView: (kind: WorkspaceViewKind) => void;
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
  return folder.kind === "git"
    ? [...(folder.worktrees ?? [])].sort((a, b) =>
        worktreeOrder(
          {
            ...a,
            label: worktreeLabel(a.branch, a.path, folder.workspacePath),
          },
          {
            ...b,
            label: worktreeLabel(b.branch, b.path, folder.workspacePath),
          },
        ),
      )
    : [{ path: folder.path, detached: false, primary: true }];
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
