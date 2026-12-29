import { creationOrder } from "@iori/protocol";
import type {
  ChildSummary,
  CliSummary,
  FolderHistoryItem,
  HostInfo,
  TerminalEvent,
  TerminalListResult,
} from "@iori/protocol";
import type { Preferences } from "../settings/shared.tsx";
import type { MobileListNavigation } from "../MobileListBack.tsx";
import type { AttentionItem } from "../attention.ts";
import type { ConnectionState } from "../connection.ts";
import type { MobileWorkspaceSession } from "../hooks/use-mobile-workspace.ts";
import type { NotificationPreferences } from "../notifications.ts";
import type { PopoutCloseBehavior } from "../popout-files.ts";
import { randomUuid } from "../random-uuid.ts";
import type { TerminalLinkOpen } from "../terminal/link-click.ts";
import type { TerminalAccessoryLayout } from "../terminal/terminal-accessory-layout.ts";
import type {
  TerminalInputPreferences,
  UpdateTerminalInputPreferences,
} from "../terminal/TerminalPane.tsx";
import type { WorktreePrefill } from "../WorktreeCreator.tsx";
import {
  initialTabTitle,
  type WorkspacePanelRenderer,
  type WorkspaceTab,
  type WorkspaceTarget,
  type WorkspaceViewKind,
} from "../workspace-panel.tsx";

export type LastWorkspaceTarget = {
  hostKey: string;
  workspacePath: string;
  folderPath: string;
  worktreePath: string;
};

export type WorkspaceFrameProps = {
  mobileSession: MobileWorkspaceSession;
  settingsOpen: boolean;
  onMobileListChange: (list?: MobileListNavigation) => void;
  onMaintenanceClisReader: (
    read: () => Record<string, Record<string, CliSummary>>,
  ) => void;
  terminalToOpen?: { hostKey: string; terminalId: string; nonce: number };
  notificationPreferences?: NotificationPreferences;
  state: ConnectionState;
  t: (key: string) => string;
  showConnection: boolean;
  disconnectedSeconds: number;
  staleNote?: string;
  onRegisterNewHost: () => void;
  onSettings: (
    hostKey?: string,
    repositoryPath?: string,
    section?: "commands" | "git",
  ) => void;
  colorScheme: "light" | "dark";
  onOpenBrowserPreviewSettings: (hostKey: string) => void;
  onOpenIntegrations?: (hostKey: string) => void;
  onOpenWorkspaceSettings?: (
    hostKey: string,
    workspacePath: string,
    section?: "commands" | "git",
  ) => void;
  language: string;
  theme: string;
  uiFontSize: number;
  density: NonNullable<Preferences["density"]>;
  onClisChanged: (hostKey: string) => void;
  clisRevision: number;
  onBackHandler: (handler: () => boolean) => void;
  renderPanel?: WorkspacePanelRenderer;
  showForgeStatus?: boolean;
  doubleClickMaximize: boolean;
  middleClickPopout: boolean;
  popoutCloseBehavior: PopoutCloseBehavior;
  panelWidths: Partial<Record<WorkspaceViewKind, number>>;
  panelFullWidth: Partial<Record<WorkspaceViewKind, boolean>>;
  onPanelWidthsChange: (
    widths: Partial<Record<WorkspaceViewKind, number>>,
  ) => void;
  onPanelFullWidthChange: (
    widths: Partial<Record<WorkspaceViewKind, boolean>>,
  ) => void;
  hostOrder?: string[];
  onReorderHosts: (keys: string[]) => void;
  sidebarWidth: number;
  onSidebarWidthChange: (width: number) => void;
  sidebarCollapsed?: string[];
  onSidebarCollapsedChange: (keys: string[], automatic?: boolean) => void;
  sidebarPinned?: string[];
  onSidebarPinnedChange: (keys: string[], automatic?: boolean) => void;
  sidebarArchived?: string[];
  onSidebarArchivedChange: (keys: string[], automatic?: boolean) => void;
  lastWorkspaceTarget?: LastWorkspaceTarget;
  onLastWorkspaceTargetChange: (target: LastWorkspaceTarget) => void;
  /** The key band of this device's Client settings. */
  accessoryLayout: TerminalAccessoryLayout;
  terminalFontSize: number;
  terminalFontFamily: string;
  onTerminalFontSize: (size: number, save: boolean) => void;
  terminalRightClick: "menu" | "copyPaste";
  terminalLinkOpen: TerminalLinkOpen;
  /** Undefined until this device's Client settings have been read. */
  inputPreferences?: TerminalInputPreferences;
  onInputPreferences: UpdateTerminalInputPreferences;
  /** Set when a Host's default shell changed in the settings. */
  defaultShellChange?: { hostKey: string; revision: number };
};

export type AttentionRequest = AttentionItem & { started?: boolean };

export type TeamToOpen = {
  hostKey: string;
  teamId: string;
  roleId?: string;
  nonce: number;
};

export type CreationTarget = {
  host: HostInfo;
  folder: FolderHistoryItem;
  /** "Start with this Issue": the values, and which press opened them. */
  prefill?: WorktreePrefill & { id: number };
};

export type ChildDisplayEntry = {
  displayed: ChildSummary[];
  byWorktree: Map<string, ChildSummary[]>;
  terminalIds: Set<string>;
  parentCwds: Set<string>;
  childCwds: Set<string>;
};

export type PendingFocusRequest = {
  scope: string;
  tabId: string;
  nonce: number;
};

/** Files and a file tab are read wide, so they maximize to the full width unless set otherwise. */
export function maximizesFullWidth(
  kind: WorkspaceViewKind,
  saved: Partial<Record<WorkspaceViewKind, boolean>>,
) {
  return saved[kind] ?? (kind === "files" || kind === "file");
}

export function terminalTabId(terminalId: string) {
  return `terminal:${terminalId}`;
}

export function applyTerminalEvent(
  list: TerminalListResult,
  event: TerminalEvent,
): TerminalListResult {
  if (event.type === "terminal.closed")
    return {
      ...list,
      terminals: list.terminals.filter(
        (terminal) => terminal.id !== event.terminalId,
      ),
    };
  const index = list.terminals.findIndex(
    (terminal) => terminal.id === event.terminal.id,
  );
  const terminals = [...list.terminals];
  if (index === -1) terminals.push(event.terminal);
  else terminals[index] = event.terminal;
  return { ...list, terminals: terminals.sort(creationOrder) };
}

export function scopeKey(
  hostKey: string,
  workspacePath: string,
  worktreePath: string,
) {
  return JSON.stringify([hostKey, workspacePath, worktreePath]);
}

export function defaultTabsForTarget(
  target: WorkspaceTarget,
  mobile: boolean,
): WorkspaceTab[] {
  return (
    [
      "start",
      ...(!mobile ? ["files" as const] : []),
      ...(!mobile && target.folder.kind === "git" ? ["git" as const] : []),
    ] as const
  ).map((kind) => ({
    id: `${kind}:${randomUuid()}`,
    kind,
    title: initialTabTitle(kind),
    target,
  }));
}

export type HistorySyncState =
  "idle" | "loading" | "cached" | "reloading" | "live" | "error";
export type WorkspaceVerification =
  | { status: "found"; folder: FolderHistoryItem }
  | { status: "missing" }
  | { status: "error"; message: string };
