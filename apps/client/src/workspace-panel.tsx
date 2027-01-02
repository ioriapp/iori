import { canTakeDockFocus } from "./workspace/tab-focus.ts";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import {
  CircleDot,
  Play,
  Files,
  File,
  Folder,
  GitBranch,
  Globe,
  LayoutDashboard,
  Terminal as TerminalIcon,
  Workflow,
} from "lucide-react";
import type {
  FolderHistoryItem,
  HostInfo,
  Worktree,
  CliSummary,
  CliStatus,
  TerminalRunCommand,
} from "@iori/protocol";
import { samePath } from "./host-path.ts";
import { basename } from "./workspace-labels.ts";
import type { WorktreeChoice } from "./reading/WorktreePicker.tsx";
import type { AgentTarget } from "./forge/AgentTargetPicker.tsx";
import type { FilesFlush } from "./files/FilesPane.tsx";
import type { LeaveGuard } from "./teams/TeamEditor.tsx";

export { basename, terminalTitle, worktreeLabel } from "./workspace-labels.ts";

export type WorkspaceViewKind =
  | "start"
  | "file"
  | "files"
  | "git"
  | "preview"
  | "terminal"
  | "finalScreen"
  | "board"
  | "issues"
  | "ci";

export function initialTabTitle(
  kind: Exclude<WorkspaceViewKind, "terminal" | "file">,
): string {
  return {
    start: "Start",
    preview: "Web Preview",
    finalScreen: "Final screen",
    files: "Files",
    git: "Git",
    board: "Board",
    issues: "Issues",
    ci: "PR / CI",
  }[kind];
}

/**
 * Contract for the Files, Git, and Terminal panel implementations.
 * folderPath is the folder explicitly opened by the user; workspacePath groups
 * repository worktrees; cwd is the selected worktree root or non-Git folder.
 */
export type WorkspacePanelProps = {
  preview?: WorkspaceTab["preview"];
  file?: OpenFile;
  fileOpenRequest?: FileOpenRequest;
  onFileOpened: (id: number) => void;
  onOpenFile: (file: OpenFile, standalone?: boolean) => void;
  tabId: string;
  panelId: string;
  kind: WorkspaceViewKind;
  host: HostInfo;
  folderPath: string;
  workspacePath: string;
  worktreePath: string;
  cwd: string;
  /** The Host Terminal shown by a terminal tab. */
  terminalId?: string;
  finalScreenId?: string;
  /** Whether the view is on screen: the selected tab of its group, or the
   * Mobile view being shown. Retained views stay mounted while hidden. */
  visible: boolean;
  /** The View's own state as saved with the worktree's layout, read once. */
  viewState?: unknown;
  /** Saves the View's state with the worktree's layout. */
  onViewState: (state: unknown) => void;
  /** What going back does in this View first (detail → list); undefined when
   * the View has nothing to go back to. */
  onBackHandler: (handler: (() => boolean) | undefined) => void;
  /** Leaving the mobile workspace also closes retained file editors. */
  registerFilesGuard?: (guard: LeaveGuard) => () => void;
  /** Shows the history of this file in the worktree's Git View. */
  onFileHistory: (absolutePath: string) => void;
  /** A file whose history this Git View is asked to show. */
  fileHistoryRequest?: FileHistoryRequest;
  /** The request was shown; it is not shown again. */
  onFileHistoryShown: (id: number) => void;
  /** Shows the working-tree or branch diff of this file in the worktree's Git View. */
  onOpenDiff?: (path: string, baseBranch?: string) => void;
  /** A changed file whose diff this Git View is asked to open. */
  diffOpenRequest?: DiffOpenRequest;
  /** The diff request was handled; it is not opened again. */
  onDiffOpened: (id: number) => void;
  /** What this Git View is asked to show. */
  gitOpenRequest?: GitOpenRequest;
  /** The request was shown; it is not shown again. */
  onGitOpened: (id: number) => void;
  /** Inserts a quoted path into the worktree's active Terminal without Enter. */
  onSendPathToTerminal?: (absolutePath: string) => void;
  /** Eligible non-child Agent/Terminal destinations for inserting review comments or CI failures. */
  agentTargets?: AgentTarget[];
  /** Inserts plain text (e.g. diff review comments or CI failure) into an eligible Agent/Terminal without Enter. */
  onSendTextToTerminal?: (text: string, terminalId?: string) => boolean;
  onOpenPr?: () => void;
  onLaunchCli?: () => void;
  /** Opens a new Terminal tab rooted at this folder. */
  onOpenTerminalInFolder?: (absolutePath: string) => void;
  /** The worktrees of the opened folder, to switch this View between. */
  worktrees: WorktreeChoice[];
  onSelectWorktree: (path: string) => void;
  /** The sidebar's CI mark asked this CI View to show its failed job. */
  ciOpenRequest?: CiOpenRequest;
  onCiOpenShown: (id: number) => void;
  /** Opens this repository's worktree screen filled in for the Issue. */
  onStartIssue: (issue: StartIssue) => void;
  /** Opens workspace full-text search inside this Files View. */
  workspaceSearchRequest?: WorkspaceSearchRequest;
  onWorkspaceSearchShown?: (id: number) => void;
  /** Registers a flush callback for moving a Files tab into a pop-out window. */
  onRegisterFilesFlush?: (
    panelId: string,
    flush: FilesFlush | undefined,
  ) => void;
};

/** An Issue that "Start with this Issue" fills the worktree screen for. */
export type StartIssue = { number: number; title: string };

export type { WorktreeChoice } from "./reading/WorktreePicker.tsx";

export type OpenFile = {
  kind?: "file" | "directory";
  absolutePath: string;
  root: string;
  path: string;
  displayPath: string;
  line?: number;
  endLine?: number;
  column?: number;
};
export type FileOpenTarget = Pick<
  OpenFile,
  "path" | "kind" | "line" | "endLine" | "column"
>;
export type FileOpenRequest = FileOpenTarget & {
  tabId: string;
  id: number;
};
export type LineJump = { id: number; line: number; endLine?: number };

export type FileHistoryRequest = { tabId: string; path: string; id: number };
export type DiffOpenRequest = {
  tabId: string;
  path: string;
  baseBranch?: string;
  id: number;
};
/** What a Git View opens with; `label` names a worktree the list lacks. */
export type GitOpenOptions = {
  label?: string;
  scope?: "working" | "branch";
  baseBranch?: string;
  /** With `parent`, the changes from that commit to `hash`. */
  commit?: { hash: string; parent?: string };
};
export type GitOpenRequest = Omit<GitOpenOptions, "label"> & {
  tabId: string;
  id: number;
};
export type WorkspaceSearchRequest = {
  tabId: string;
  folder?: string;
  id: number;
};
export type CiOpenRequest = {
  tabId: string;
  section?: "ci" | "pr";
  id: number;
};

/** The frame's side of the Views: their saved state, back and history requests. */
export type WorkspaceViewServices = {
  openFile: (file: OpenFile, standalone?: boolean) => void;
  fileOpenRequest?: FileOpenRequest;
  fileOpened: (id: number) => void;
  viewState: (key: string) => unknown;
  setViewState: (key: string, state: unknown) => void;
  setBackHandler: (key: string, handler: (() => boolean) | undefined) => void;
  openFileHistory: (absolutePath: string, worktreePath: string) => void;
  fileHistoryRequest?: FileHistoryRequest;
  fileHistoryShown: (id: number) => void;
  openDiff: (path: string, worktreePath: string, baseBranch?: string) => void;
  diffOpenRequest?: DiffOpenRequest;
  diffOpened: (id: number) => void;
  gitOpenRequest?: GitOpenRequest;
  gitOpened: (id: number) => void;
  sendPathToTerminal?: (absolutePath: string, worktreePath: string) => void;
  agentTargets?: AgentTarget[];
  sendTextToTerminal?: (text: string, terminalId?: string) => boolean;
  openPr?: (path: string) => void;
  launchCli?: (path: string) => void;
  openTerminalInFolder: (cwd: string) => void;
  worktrees: WorktreeChoice[];
  selectWorktree: (tabId: string, path: string) => void;
  ciOpenRequest?: CiOpenRequest;
  ciOpenShown: (id: number) => void;
  workspaceSearchRequest?: WorkspaceSearchRequest;
  workspaceSearchShown: (id: number) => void;
  startIssue: (target: WorkspaceTarget, issue: StartIssue) => void;
  registerFilesFlush?: (panelId: string, flush: FilesFlush | undefined) => void;
};

export const WorkspaceViewServicesContext =
  createContext<WorkspaceViewServices | null>(null);

/** A View's state belongs to its panel; the Mobile view uses the tab's first panel. */
export const viewStateKey = (panelId: string) =>
  panelId.replace(/^mobile:/, "");

export type WorkspacePanelRenderer = (props: WorkspacePanelProps) => ReactNode;

export type WorkspaceTarget = {
  host: HostInfo;
  folder: FolderHistoryItem;
  folderPath: string;
  worktree: Worktree;
  cwd: string;
};

export type WorkspaceTab = {
  file?: OpenFile;
  id: string;
  kind: WorkspaceViewKind;
  title: string;
  /** In memory only, shared by the desktop and mobile renderers. */
  preview?: { url?: string; sessionId?: string; pageTitle?: string };
  /** Only present on displayed tabs, never in the saved layout. */
  displayNumber?: number;
  cli?: CliSummary;
  cliStatus?: CliStatus;
  runCommand?: TerminalRunCommand;
  /** The Host Terminal of a terminal tab; one tab per Terminal. */
  terminalId?: string;
  /** Archived screens never own a live Terminal. */
  finalScreenId?: string;
  /** Stable parent identity for restoring a layout after a handoff on another device. */
  teamConversation?: string;
  childId?: string;
  canStopChild?: boolean;
  filesWorktreePath?: string;
  gitWorktreePath?: string;
  ciWorktreePath?: string;
  target: WorkspaceTarget;
};

export const viewIcons = {
  start: Play,
  board: LayoutDashboard,
  file: File,
  files: Files,
  git: GitBranch,
  terminal: TerminalIcon,
  preview: Globe,
  finalScreen: TerminalIcon,
  issues: CircleDot,
  ci: Workflow,
};

export function tabIcon(tab: WorkspaceTab) {
  return tab.kind === "file" && tab.file?.kind === "directory"
    ? Folder
    : viewIcons[tab.kind];
}

export function tabTitle(tab: WorkspaceTab, t: (key: string) => string) {
  return tab.kind === "start" || tab.kind === "files" || tab.kind === "git"
    ? t(tab.title)
    : tab.title;
}

const WorkspacePanelContext = createContext<WorkspacePanelProps | null>(null);

export function useWorkspacePanel() {
  const target = useContext(WorkspacePanelContext);
  if (!target) throw new Error("Workspace panel context is missing");
  return target;
}

function PanelPlaceholder({
  kind,
  host,
  folderPath,
  workspacePath,
  worktreePath,
  cwd,
  t,
}: WorkspacePanelProps & { t: (key: string) => string }) {
  const Icon = viewIcons[kind];
  return (
    <section
      className="workspace-panel-placeholder"
      data-iori-panel-kind={kind}
    >
      <h2>
        <Icon aria-hidden="true" size={16} />
        {kind === "files" ? t("Files") : kind === "git" ? "Git" : t("Terminal")}
      </h2>
      <dl>
        <dt>{t("Host")}</dt>
        <dd>{host.hostName}</dd>
        <dt>{t("Opened folder")}</dt>
        <dd title={folderPath}>{folderPath}</dd>
        <dt>{t("Repository")}</dt>
        <dd title={workspacePath}>{workspacePath}</dd>
        <dt>{t("Worktree")}</dt>
        <dd title={worktreePath}>{worktreePath}</dd>
        <dt>{t("Working directory")}</dt>
        <dd title={cwd}>{cwd}</dd>
      </dl>
    </section>
  );
}

export function readingTabTarget(
  tab: WorkspaceTab,
  worktrees: WorktreeChoice[],
) {
  const externalFolder = tab.file?.kind === "directory" ? tab.file : undefined;
  const selectedPath =
    tab.kind === "git"
      ? tab.gitWorktreePath
      : tab.kind === "ci"
        ? tab.ciWorktreePath
        : tab.filesWorktreePath;
  const selectedWorktree = selectedPath
    ? worktrees.find((worktree) => samePath(worktree.path, selectedPath))
    : undefined;
  const path = externalFolder
    ? externalFolder.root
    : (selectedWorktree?.path ?? tab.target.cwd);
  const label = externalFolder
    ? externalFolder.displayPath
    : (selectedWorktree?.label ?? basename(path));
  const reading =
    tab.kind === "files" ||
    tab.kind === "git" ||
    tab.kind === "ci" ||
    Boolean(externalFolder);
  return { externalFolder, selectedWorktree, path, label, reading };
}

export function panelProps(
  tab: WorkspaceTab,
  panelId: string,
  visible: boolean,
  services: WorkspaceViewServices | null,
) {
  const key = viewStateKey(panelId);
  const { path, reading } = readingTabTarget(tab, services?.worktrees ?? []);
  const stateKey = reading ? `${key}:reading:${path}` : key;
  return {
    preview: tab.preview,
    file: tab.file,
    fileOpenRequest:
      services?.fileOpenRequest?.tabId === tab.id
        ? services.fileOpenRequest
        : undefined,
    onFileOpened: (id) => services?.fileOpened(id),
    onOpenFile: (file, standalone) => services?.openFile(file, standalone),
    tabId: tab.id,
    panelId,
    kind: tab.kind,
    host: tab.target.host,
    folderPath: tab.target.folderPath,
    workspacePath: tab.target.folder.workspacePath,
    worktreePath: reading ? path : tab.target.worktree.path,
    cwd: reading ? path : tab.target.cwd,
    terminalId: tab.terminalId,
    finalScreenId: tab.finalScreenId,
    visible,
    viewState: services?.viewState(stateKey),
    onViewState: (state) => services?.setViewState(stateKey, state),
    onBackHandler: (handler) => services?.setBackHandler(key, handler),
    onFileHistory: (absolutePath) =>
      services?.openFileHistory(absolutePath, path),
    fileHistoryRequest:
      services?.fileHistoryRequest?.tabId === tab.id
        ? services.fileHistoryRequest
        : undefined,
    onFileHistoryShown: (id) => services?.fileHistoryShown(id),
    onOpenDiff:
      tab.target.folder.kind === "git" && services
        ? (filePath, baseBranch) =>
            services.openDiff(filePath, path, baseBranch)
        : undefined,
    diffOpenRequest:
      services?.diffOpenRequest?.tabId === tab.id
        ? services.diffOpenRequest
        : undefined,
    onDiffOpened: (id) => services?.diffOpened(id),
    gitOpenRequest:
      services?.gitOpenRequest?.tabId === tab.id
        ? services.gitOpenRequest
        : undefined,
    onGitOpened: (id) => services?.gitOpened(id),
    onSendPathToTerminal: services?.sendPathToTerminal
      ? (absolutePath) => services.sendPathToTerminal!(absolutePath, path)
      : undefined,
    onOpenPr: services?.openPr && (() => services.openPr?.(path)),
    onLaunchCli: services?.launchCli && (() => services.launchCli?.(path)),
    agentTargets: services?.agentTargets,
    onSendTextToTerminal: services?.sendTextToTerminal
      ? (text, terminalId) => services.sendTextToTerminal!(text, terminalId)
      : undefined,
    onOpenTerminalInFolder: services
      ? (folderPath) => services.openTerminalInFolder(folderPath)
      : undefined,
    worktrees: services?.worktrees ?? [],
    onSelectWorktree: (path) => services?.selectWorktree(tab.id, path),
    ciOpenRequest:
      services?.ciOpenRequest?.tabId === tab.id
        ? services.ciOpenRequest
        : undefined,
    onCiOpenShown: (id) => services?.ciOpenShown(id),
    workspaceSearchRequest:
      services?.workspaceSearchRequest?.tabId === tab.id
        ? services.workspaceSearchRequest
        : undefined,
    onWorkspaceSearchShown: (id) => services?.workspaceSearchShown(id),
    onStartIssue: (issue) => services?.startIssue(tab.target, issue),
    onRegisterFilesFlush: services?.registerFilesFlush,
  } satisfies WorkspacePanelProps;
}

/** Renders one tab's content for both the PC dock and the Mobile full-screen view. */
export function PanelView({
  tab,
  panelId,
  renderPanel,
  visible,
  t,
}: {
  tab: WorkspaceTab;
  panelId: string;
  renderPanel?: WorkspacePanelRenderer;
  visible: boolean;
  t: (key: string) => string;
}) {
  const props = panelProps(
    tab,
    panelId,
    visible,
    useContext(WorkspaceViewServicesContext),
  );
  return (
    <WorkspacePanelContext.Provider value={props}>
      {renderPanel?.(props) ?? <PanelPlaceholder {...props} t={t} />}
    </WorkspacePanelContext.Provider>
  );
}

/**
 * Dockview shows a panel's content (its render overlay) one animation frame
 * after the panel becomes visible, and a hidden element cannot take focus.
 * Consume the request once that frame has passed. A newer focus choice or an
 * open popup owns input now, so an older tab selection must not take it back.
 */
export function focusAfterDockLayout(
  target: HTMLElement,
  consume: (takeFocus: boolean) => void,
) {
  const previousFocus = document.activeElement;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      const currentFocus = document.activeElement;
      const popup = currentFocus?.closest(
        '[data-state="open"][role="dialog"], [data-state="open"][role="menu"], [data-state="open"][role="listbox"]',
      );
      const previousHidden =
        !previousFocus?.isConnected ||
        (previousFocus instanceof HTMLElement &&
          previousFocus.getClientRects().length === 0);
      consume(
        canTakeDockFocus({
          protectedInput:
            Boolean(popup && !popup.contains(target)) ||
            Boolean(
              currentFocus?.closest('[data-iori-field="terminal-search"]'),
            ),
          unchanged: currentFocus === previousFocus,
          insideTarget: target.contains(currentFocus),
          previousHidden,
          bodyFocused: currentFocus === document.body,
        }),
      );
    });
  });
  return () => cancelAnimationFrame(frame);
}
