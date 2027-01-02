import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  CSSProperties,
  DragEvent as ReactDragEvent,
  ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  BrowserPreviewShares,
  BrowserPreviewShareBar,
  type PreviewShare,
} from "./preview/BrowserPreviewShareBar.tsx";
import { cn } from "cn";
import { Bookmark } from "lucide-react";
import { randomUuid } from "./random-uuid.ts";
import {
  SnippetActions,
  snippetHosts,
  useSnippets,
} from "./snippets/use-snippets.ts";
import { SnippetsDialog } from "./snippets/SnippetsDialog.tsx";
import type {
  ChildSummary,
  ForgeStatus,
  FolderHistoryItem,
  HostInfo,
  Worktree,
  TerminalSummary,
  WorkspaceCommand,
} from "@iori/protocol";
import { sidebarOrder } from "@iori/protocol";
import { availableViews } from "./workspace/available-views.ts";
import { LauncherLoading, type ShellStatus } from "./CliLauncher.tsx";
import { useCliList } from "./cli-list.ts";
import { useTick } from "./CliStatus.tsx";
import { Button } from "./components/ui/button.tsx";
import { SidebarProvider, useSidebar } from "./components/ui/sidebar.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  TooltipProvider,
} from "./components/ui/tooltip.tsx";
import { connection } from "./connection.ts";
import { QuickOpenDialog } from "./files/QuickOpenDialog.tsx";
import { createReadingTransport } from "./reading/transport.ts";
import {
  sidebarViewTransferType,
  type DockContextValue,
} from "./DockLayout.tsx";
import { forgeKey, forgeMark } from "./forge-status.ts";
import { hostPathKey, samePath } from "./host-path.ts";
import {
  issueRepositoryKey,
  useIssueRepositories,
} from "./issues/issue-repositories.ts";
import { mobileAttention, type OpenWorktree } from "./mobile-attention.ts";
import {
  MobileAttentionSection,
  useMobileAttention,
} from "./MobileAttentionSection.tsx";
import { hasWindowChrome, native } from "./native.ts";
import { notices } from "./notices.ts";
import { useWebBackDepth } from "./hooks/use-web-back.ts";
import { useIsMobile } from "./hooks/use-mobile.ts";
import { useMobileWorkspaceRestore } from "./hooks/use-mobile-workspace.ts";
import {
  Navigation,
  worktreesOf,
  indexWorktreeSessions,
} from "./Navigation.tsx";
import { RepeatedOutputContext } from "./RepeatedOutput.tsx";
import { useWebPresenceTarget } from "./notifications.ts";
import { webNotifications } from "./web-push.ts";
import { QuickOpenAllDialog } from "./navigation/QuickOpenAllDialog.tsx";
import {
  buildQuickOpenSnapshot,
  filterQuickOpenEntries,
  quickOpenDestinations,
  pushQuickOpenMru,
  quickOpenChildId,
  quickOpenTerminalId,
  quickOpenWorktreeId,
  type QuickOpenEntry,
  type QuickOpenMruRecord,
  type QuickOpenSnapshot,
} from "./navigation/quick-open-model.ts";
import {
  buildWorktreeAttentionSignature,
  hasNewAttentionTransition,
  worktreeOrgKey,
  type WorktreeAttentionSignature,
} from "./navigation/sidebar-organization.ts";
import { worktreeLayoutDefault } from "./new-worktree-layout-store.ts";
import { PortForwardPopover } from "./PortForwardPopover.tsx";
import { WorkspaceCommandsPopover } from "./WorkspaceCommandsPopover.tsx";
import { isPartialChildList } from "./teams/children.ts";
import { TeamSessions } from "./teams/TeamHandoff.tsx";
import { numberedTerminalTitles } from "./terminal/terminal-disambiguation.ts";
import { createWorkspaceDockAdapter } from "./workspace-dock-adapter.ts";
import {
  WebFilesTabContext,
  type FilesFlush,
  type OpenFilesTab,
} from "./files/FilesPane.tsx";
import type {
  WorkspaceTab,
  WorkspaceViewKind,
  WorkspaceViewServices,
} from "./workspace-panel.tsx";
import {
  basename,
  readingTabTarget,
  WorkspaceViewServicesContext,
  worktreeLabel,
} from "./workspace-panel.tsx";
import {
  usePopoutFiles,
  type PopoutReadingViewProps,
} from "./workspace/use-popout-files.ts";
import {
  createWorkspaceStore,
  setWorkspaceViewState,
} from "./workspace-state.ts";
import {
  useWorktreeRemovalFlow,
  worktreeRemovalFlow,
} from "./worktree-removal-flow.ts";
import { SidebarResize } from "./workspace/SidebarResize.tsx";
import { useUsageStatus } from "./usage/UsageStatus.tsx";
import { ConnectionNotice, StatusBar } from "./workspace/StatusBar.tsx";
import { TerminalWaiting } from "./workspace/TerminalWaiting.tsx";
import type {
  AttentionRequest,
  CreationTarget,
  LastWorkspaceTarget,
  TeamToOpen,
  WorkspaceFrameProps,
} from "./workspace/types.ts";
import { scopeKey } from "./workspace/types.ts";
import { useHostData } from "./workspace/use-host-data.ts";
import { useWorkspaceCommands } from "./workspace/use-workspace-commands.ts";
import {
  HostDataNotices,
  useHostDataNotices,
} from "./workspace/HostDataNotices.tsx";
import { useWorkspaceLayout } from "./workspace/use-workspace-layout.ts";
import { useWorkspaceMaximize } from "./workspace/use-workspace-maximize.ts";
import {
  useWorkspaceBackAndShortcuts,
  useWorkspaceRestoreAndRemoval,
  useWorkspaceSelection,
} from "./workspace/use-workspace-navigation.ts";
import { useWorkspaceRouting } from "./workspace/use-workspace-routing.ts";
import { useWorkspaceTabs } from "./workspace/use-workspace-tabs.ts";
import {
  createWorkspacePanelRenderer,
  WorkspaceBody,
} from "./workspace/WorkspaceBody.tsx";
import {
  WorkspaceDialogs,
  WorkspaceTeamsOverlays,
} from "./workspace/WorkspaceOverlays.tsx";
import {
  WorkspaceInlineAlert,
  WorkspaceLauncher,
  WorkspaceStartScreen,
} from "./workspace/WorkspaceStart.tsx";

export {
  useWorkspacePanel,
  type WorkspacePanelProps,
  type WorkspacePanelRenderer,
  type WorkspaceViewKind,
} from "./workspace-panel.tsx";
export type { LastWorkspaceTarget };

type WorkspaceStatusCommandsState = {
  commands: WorkspaceCommand[];
  commandTerminals: TerminalSummary[];
  assignedPort?: { name: string; port: number; hostKey: string };
  onRunCommand: (command: WorkspaceCommand) => void;
  onRestartCommand: (
    terminalId: string,
    report: (error: string) => void,
  ) => void;
  onStopCommand: (terminalId: string, report: (error: string) => void) => void;
  onShowTab: (terminal: TerminalSummary) => void;
  onEditCommands: () => void;
  openSnippets?: () => void;
};

type FrameProps = WorkspaceFrameProps &
  PopoutReadingViewProps & {
    onRegisterAgain: () => void;
    snippetUsage?: string[];
    onSnippetUsageChange: (usage: string[]) => void;
    onOpenKeyboardSettings: () => void;
  };

type WorkspaceCheck = {
  hostKey: string;
  workspacePath: string;
  path: string;
  name: string;
  open: (folder: FolderHistoryItem, worktree: Worktree) => void;
};

function WorkspaceFrameInner({
  mobileSession,
  settingsOpen,
  onMobileListChange,
  terminalToOpen,
  notificationPreferences,
  state,
  t,
  onSettings,
  onRegisterNewHost,
  onRegisterAgain,
  showConnection,
  onOpenIntegrations,
  onOpenBrowserPreviewSettings,
  colorScheme,
  onOpenWorkspaceSettings,
  language,
  theme,
  uiFontSize,
  density,
  onClisChanged,
  clisRevision,
  onBackHandler,
  renderPanel,
  showForgeStatus = true,
  doubleClickMaximize,
  middleClickPopout,
  popoutCloseBehavior,
  readingViewPreferences,
  onReadingViewPreferencesChange,
  panelWidths,
  panelFullWidth,
  onPanelWidthsChange,
  onPanelFullWidthChange,
  hostOrder,
  onReorderHosts,
  sidebarWidth,
  onSidebarWidthChange,
  sidebarCollapsed,
  onSidebarCollapsedChange,
  sidebarPinned,
  onSidebarPinnedChange,
  sidebarArchived,
  onSidebarArchivedChange,
  lastWorkspaceTarget,
  onLastWorkspaceTargetChange,
  accessoryLayout,
  terminalFontSize,
  terminalFontFamily,
  onTerminalFontSize,
  terminalRightClick,
  terminalLinkOpen,
  inputPreferences,
  onInputPreferences,
  defaultShellChange,
  onMaintenanceClisReader,
  mobileUsage,
  shareBar,
  onUsageHostChange,
  onStatusCommandsChange,
  snippetUsage,
  onSnippetUsageChange,
  onOpenKeyboardSettings,
}: FrameProps & {
  mobileUsage: ReactNode;
  shareBar: HTMLDivElement | null;
  onUsageHostChange: (hostKey: string) => void;
  onStatusCommandsChange: (state: WorkspaceStatusCommandsState) => void;
}) {
  const { isMobile, open: sidebarOpen } = useSidebar();
  const listScrollTop = useRef(0);
  const hosts = useMemo(() => state.initial?.hosts ?? [], [state.initial]);
  const nativeMobile = !native.isWebRuntime && Boolean(state.initial?.mobile);
  const mobileInput = native.isWebRuntime ? isMobile : nativeMobile;
  const canPopout = !native.isProductWeb && Boolean(state.initial?.canPopout);
  const filesTabOpeners = useRef(new Map<string, OpenFilesTab>());

  const [workspace] = useState(createWorkspaceStore);
  const workspaceState = useSyncExternalStore(
    workspace.subscribe,
    workspace.getSnapshot,
  );
  const { tabs, activeTabId } = workspaceState;
  const [dock] = useState(() => createWorkspaceDockAdapter(workspace));
  const dockRoot = useRef<HTMLDivElement>(null);

  const [folderHostKey, setFolderHostKey] = useState<string>();
  const [shellPicker, setShellPicker] = useState<"list" | "workspace">();
  const shellPickerOpen = Boolean(shellPicker);
  const listPicker = shellPicker === "list";
  // The launcher needs the target layout, but cancelling it isn't a visit.
  const listStart = useRef<{ target?: LastWorkspaceTarget } | undefined>(
    undefined,
  );
  const rememberTarget = useCallback(
    (target: LastWorkspaceTarget) => {
      if (listStart.current && !listStart.current.target)
        listStart.current.target = target;
      else onLastWorkspaceTargetChange(target);
    },
    [onLastWorkspaceTargetChange],
  );
  const setShellPickerOpen = useCallback((open: boolean) => {
    setShellPicker(open ? "workspace" : undefined);
  }, []);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickOpenAll, setQuickOpenAll] = useState(false);
  const [quickOpenAllQuery, setQuickOpenAllQuery] = useState("");
  const [quickOpenAllSnapshot, setQuickOpenAllSnapshot] =
    useState<QuickOpenSnapshot>({ all: [], toCheck: [], recent: [] });
  const [quickOpenMru, setQuickOpenMru] = useState<QuickOpenMruRecord[]>([]);
  const archivedAttentionSignatures = useRef(
    new Map<string, WorktreeAttentionSignature>(),
  );
  const quickOpenAllNow = useTick(quickOpenAll);
  const [teamToOpen, setTeamToOpen] = useState<TeamToOpen>();
  const [creationTarget, setCreationTarget] = useState<CreationTarget>();
  const [creationOpen, setCreationOpen] = useState(false);

  const removalState = useWorktreeRemovalFlow();
  const removalTarget = removalState.target;
  const setRemovalTarget = worktreeRemovalFlow.open;

  const backHandlers = useRef(new Map<string, () => boolean>());
  const removeTerminalRef = useRef<
    (hostKey: string, id: string, processExited?: boolean) => void
  >(() => undefined);
  const openAttentionRef = useRef<(item?: AttentionRequest) => Promise<void>>(
    async () => undefined,
  );
  const startingAttentionRef = useRef<AttentionRequest | undefined>(undefined);
  const displayTabsRef = useRef<WorkspaceTab[]>(tabs);
  const resetScopeRef = useRef<() => void>(() => undefined);
  const popoutRef = useRef<ReturnType<typeof usePopoutFiles>>(undefined);
  const viewServicesRef = useRef<WorkspaceViewServices>(undefined!);
  const isPoppedOutTabFromRef = useCallback(
    (tabId?: string) => popoutRef.current?.isPoppedOutTab(tabId) ?? false,
    [],
  );
  const forwardOpenFileFromRef = useCallback<
    ReturnType<typeof usePopoutFiles>["forwardOpenFile"]
  >(
    (tabId, file, worktree) =>
      popoutRef.current?.forwardOpenFile(tabId, file, worktree),
    [],
  );
  const forwardFileHistoryFromRef = useCallback(
    (tabId: string, path: string, worktreePath: string) =>
      popoutRef.current?.forwardFileHistory(tabId, path, worktreePath),
    [],
  );
  const forwardOpenDiffFromRef = useCallback(
    (tabId: string, path: string, worktreePath: string, baseBranch?: string) =>
      popoutRef.current?.forwardOpenDiff(tabId, path, worktreePath, baseBranch),
    [],
  );
  const forwardOpenGitFromRef = useCallback<
    ReturnType<typeof usePopoutFiles>["forwardOpenGit"]
  >(
    (tabId, worktree, options) =>
      popoutRef.current?.forwardOpenGit(tabId, worktree, options),
    [],
  );
  const forwardWorkspaceSearchFromRef = useCallback(
    (tabId: string, folder?: string) =>
      popoutRef.current?.forwardWorkspaceSearch(tabId, folder),
    [],
  );
  const registerFilesFlushFromRef = useCallback(
    (panelId: string, flush: FilesFlush | undefined) =>
      popoutRef.current?.registerFilesFlush(panelId, flush),
    [],
  );

  const {
    teamsHost,
    setTeamsHost,
    teamsHostRef,
    openedTeams,
    teamsInitialPage,
    teamsEntry,
    teamBacks,
    teamGuards,
    fileGuards,
    leaveFiles,
    leaveTeams,
    openTeams,
    selectedTarget,
    scope,
    visitedTargets,
    setVisitedTargets,
    tabVisitHistory,
    setTabVisitHistory,
    shownMobileTab,
    openTarget,
    backToList,
    activateTab,
  } = useWorkspaceSelection({
    onBackToList: mobileSession.clear,
    isMobile,
    onLastWorkspaceTargetChange: rememberTarget,
    workspace,
    setTeamToOpen,
  });

  const currentHostKey = selectedTarget?.host.publicKey ?? "";
  const restoreTarget = webNotifications.pending()
    ? undefined
    : isMobile
      ? mobileSession.pending
      : lastWorkspaceTarget;

  const {
    terminalLists,
    terminalStatus,
    applyTerminalEventFor,
    applyHandoff,
    replacementParent,
    loadTerminals,
    readTerminals,
    verifiedHistories,
    historySyncState,
    hasConfirmedFullHistory,
    verifyCachedWorkspace,
    loadedHistoryHosts,
    historyError,
    removeError,
    refreshHistory,
    resolveFolder,
    openFolder,
    reorderFolders,
    removeFromSidebar,
    allFolders,
    sidebarFolders,
    childrenByHost,
    childDisplay,
    childrenFor,
    childErrors,
    stopChild,
    setClosedParents,
  } = useHostData({
    hosts,
    connectedHosts: state.connectedHosts,
    preferredTarget: selectedTarget
      ? { hostKey: currentHostKey, worktreePath: selectedTarget.worktree.path }
      : restoreTarget,
    defaultShellChange,
    inputPreferences,
    onInputPreferences,
    onMaintenanceClisReader,
    removeTerminalRef,
    onFolderOpened: (host, folder) => {
      setFolderHostKey(undefined);
      openTarget(
        host,
        folder,
        folder.worktrees?.find((worktree) =>
          samePath(worktree.path, folder.path),
        ),
      );
    },
  });

  // A deliberate selection supersedes automatic restoration even if the
  // selected row turns out to be missing, or Back cancels the check.
  const [choseWorkspace, setChoseWorkspace] = useState(false);
  useWorkspaceRestoreAndRemoval({
    hosts,
    histories: verifiedHistories,
    removalState,
    isMobile,
    selectedTarget,
    lastWorkspaceTarget: choseWorkspace ? undefined : lastWorkspaceTarget,
    openTarget,
  });

  const issueRepositories = useIssueRepositories(
    allFolders
      .filter(({ folder }) => folder.kind === "git")
      .map(({ host, folder }) => ({
        host: host.publicKey,
        workspacePath: folder.workspacePath,
      })),
    state.connectedHosts,
  );

  const {
    maximizedGroup,
    setMaximizedGroup,
    maximizedDockGroup,
    isMaximizedFullWidth,
    toggleMaximize,
    toggleMaximizedFullWidth,
    beginMaximizedResize,
    closeMaximize,
  } = useWorkspaceMaximize({
    dock,
    dockRoot,
    isMobile,
    activeTabId,
    tabs,
    panelWidths,
    panelFullWidth,
    onPanelWidthsChange,
    onPanelFullWidthChange,
    isPoppedOutTab: (id) => popoutRef.current?.isPoppedOutTab(id) ?? false,
    focusPopout: () => popoutRef.current?.focusPopout(),
  });

  const {
    forgetRetainedPreview,
    layoutScope,
    initialMobileStart,
    layoutLoading,
    loadedLayoutScope,
    layoutError,
    closedPanels,
    prefetchLayout,
    loadTargetLayout,
    retryLayoutSave,
    discardLayout,
    onDockReady,
    readScopeLayout,
    updateScopeLayout,
  } = useWorkspaceLayout({
    workspace,
    dock,
    scope,
    selectedTarget,
    restoreTarget,
    displayTabsRef,
    tabs,
    activeTabId,
    isMobile,
    nativeMobile,
    teamsHost,
    issueRepositories,
    startingAttentionRef,
    applyTerminalEventFor,
    activateTab,
    onScopeChange: () => resetScopeRef.current(),
    onRemoveGroup: (id) =>
      setMaximizedGroup((current) => (current === id ? undefined : current)),
    isPopoutOpenFor: (saved) =>
      popoutRef.current?.isPopoutOpenFor(saved) ?? false,
  });

  const usageHostKey =
    teamsHost?.publicKey || currentHostKey || state.host?.publicKey || "";
  useEffect(
    () => onUsageHostChange(usageHostKey),
    [usageHostKey, onUsageHostChange],
  );

  const {
    pickers: cliList,
    error: cliError,
    loading: cliLoading,
    reload: reloadClis,
  } = useCliList(
    currentHostKey,
    `${clisRevision}:${defaultShellChange?.revision ?? 0}:${state.connectedHosts.join(",")}`,
  );
  const listStatus = terminalStatus[currentHostKey] ?? "loading";
  // The fast snapshot contains open terminals but no shell choices.
  const shellStatus: ShellStatus =
    listStatus === "loaded" && terminalLists[currentHostKey]?.shellsPending
      ? "loading"
      : listStatus;
  const numberedTitlesByHost = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(terminalLists).map(([hostKey, list]) => [
          hostKey,
          numberedTerminalTitles(list, childDisplay[hostKey]?.terminalIds),
        ]),
      ),
    [terminalLists, childDisplay],
  );

  const {
    terminalList,
    shells,
    targetTerminals,
    terminalError,
    setTerminalError,
    launchingItem,
    claimTerminals,
    setClaimTerminals,
    terminalViews,
    focusRequest,
    focusConsumed,
    addStartTab,
    cancelStartTab,
    requestTabFocus,
    clearFocus,
    addTab,
    addPanel,
    browserPreview,
    openTerminal,
    openFinalScreen,
    createTerminal,
    resumeExternalSession,
    runCommand,
    changeCommandTerminalFor,
    restartCommand,
    stopCommand,
    chooseShell,
    closeTab,
    removeTerminal,
    terminalClose,
    terminalCloseAllDialog,
    closeAllTerminals,
    splitGroup,
    dropSidebarView,
    dropPath,
    sendPathToTerminal,
    displayTabs,
  } = useWorkspaceTabs({
    workspace,
    dock,
    scope,
    layoutScope,
    layoutLoading,
    loadedLayoutScope,
    closedPanels,
    selectedTarget,
    tabs,
    hosts,
    connectedHosts: state.connectedHosts,
    terminalLists,
    terminalStatus,
    replacementParent,
    childrenByHost,
    childrenFor,
    numberedTitles: numberedTitlesByHost[currentHostKey],
    currentHostKey,
    isMobile,
    nativeMobile,
    t,
    applyTerminalEventFor,
    reloadClis,
    loadTerminals,
    activateTab,
    setTabVisitHistory,
    setShellPickerOpen,
    setClosedParents,
    removeTerminalRef,
    openAttentionRef,
  });
  displayTabsRef.current = displayTabs;
  useLayoutEffect(() => {
    setTerminalError("");
  }, [scope, activeTabId, teamsHost, shellPicker, setTerminalError]);
  const terminalAlert = terminalError && (
    <WorkspaceInlineAlert>
      <p>{t(terminalError)}</p>
      <Button
        type="button"
        variant="outline"
        onClick={() => setTerminalError("")}
      >
        {t("Close")}
      </Button>
    </WorkspaceInlineAlert>
  );

  const openTerminalInFolder = useCallback(
    (cwd: string) => {
      void createTerminal(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        cwd,
      );
    },
    [createTerminal],
  );
  const quickOpenTransport = useMemo(
    () => (currentHostKey ? createReadingTransport(currentHostKey) : undefined),
    [currentHostKey],
  );

  const showMissingWorkspace = useCallback(
    (name: string) => {
      notices.show({
        key: "workspace-missing",
        text: t("{name} is no longer in the list.").replace(
          "{name}",
          () => name,
        ),
      });
    },
    [t],
  );

  const {
    repeatedOutput,
    openingNotification,
    attentionItems,
    setAttentionToOpen,
    openAttention,
    boardToOpen,
    setBoardToOpen,
    setBranchToOpen,
    setIssuesToOpen,
    setCiToOpen,
    setFileHistoryRequest,
    setDiffOpenRequest,
    setWorkspaceSearchRequest,
    openWorkspaceSearch,
    targetFolder,
    worktreesByHost,
    openGit,
    viewServices,
    hasPendingTransition: routingPending,
  } = useWorkspaceRouting({
    hosts,
    showMissingWorkspace,
    connectedHosts: state.connectedHosts,
    allFolders,
    sidebarFolders,
    terminalLists,
    readTerminals,
    resolveFolder,
    prefetchLayout,
    childrenByHost,
    childDisplay,
    notificationPreferences,
    onOpenNotification: () => {
      listScrollTop.current = 0;
    },
    cancelWorkspaceRestore: mobileSession.pending
      ? mobileSession.clear
      : undefined,
    terminalToOpen,
    selectedTarget,
    scope,
    layoutLoading,
    layoutError,
    loadedLayoutScope,
    teamsHostRef,
    workspace,
    closedPanels,
    backHandlers,
    t,
    leaveTeams,
    openTeams,
    openTarget,
    leaveFiles,
    addTab,
    addPanel,
    activateTab,
    openLauncher: () => {
      if (!selectedTarget) return;
      const existing = workspace
        .getSnapshot()
        .tabs.find((tab) => tab.kind === "start");
      if (existing) {
        activateTab(existing.id);
        return;
      }
      const groupId = !isMobile ? dock.api?.activeGroup?.id : undefined;
      if (groupId) addStartTab(groupId);
      else
        addTab({
          id: `start:${randomUuid()}`,
          kind: "start",
          title: "Start",
          target: selectedTarget,
        });
    },
    openTerminal,
    openTerminalInFolder,
    sendPathToTerminal:
      targetTerminals.length > 0 ? sendPathToTerminal : undefined,
    setTabVisitHistory,
    setTeamToOpen,
    setCreationTarget,
    setCreationOpen,
    openAttentionRef,
    startingAttentionRef,
    isPoppedOutTab: isPoppedOutTabFromRef,
    forwardOpenFile: forwardOpenFileFromRef,
    forwardFileHistory: forwardFileHistoryFromRef,
    forwardOpenDiff: forwardOpenDiffFromRef,
    forwardOpenGit: forwardOpenGitFromRef,
    forwardWorkspaceSearch: forwardWorkspaceSearchFromRef,
    registerFilesFlush: registerFilesFlushFromRef,
  });
  viewServicesRef.current = viewServices;

  const [pendingScreen, setPendingScreen] = useState<{
    scope: string;
    child: ChildSummary;
    terminalId: string;
  }>();
  const hasPendingTransition = routingPending || Boolean(pendingScreen);
  useLayoutEffect(() => {
    if (!pendingScreen) return;
    if (pendingScreen.scope !== scope) {
      setPendingScreen(undefined);
      return;
    }
    if (layoutLoading || loadedLayoutScope !== scope) return;
    setPendingScreen(undefined);
    openFinalScreen(pendingScreen.terminalId, pendingScreen.child);
  }, [pendingScreen, scope, layoutLoading, loadedLayoutScope, openFinalScreen]);

  const popout = usePopoutFiles({
    canPopout,
    theme,
    uiFontSize,
    density,
    language,
    popoutCloseBehavior,
    readingViewPreferences,
    onReadingViewPreferencesChange,
    scope,
    layoutScope,
    layoutLoading,
    loadedLayoutScope,
    observedHosts: state.observedHosts,
    allFolders,
    leaveTeams,
    setTeamsHost,
    openTarget,
    workspace,
    targetWorktrees: viewServices.worktrees,
    agentTargets: viewServices.agentTargets ?? [],
    readScopeLayout,
    updateScopeLayout,
    closeTabImmediate: closeTab,
    viewServicesRef,
  });
  popoutRef.current = popout;

  const previewCloseHandlers = useRef(new Map<string, () => Promise<void>>());
  const finishPreviewClose = useCallback(
    (id: string) => {
      if (layoutScope.current !== scope) forgetRetainedPreview(scope, id);
      else if (workspace.getSnapshot().tabs.some((tab) => tab.id === id))
        closeTab(id);
    },
    [layoutScope, scope, forgetRetainedPreview, workspace, closeTab],
  );
  const handleCloseTab = useCallback(
    (id: string, panelId?: string, preservePane?: boolean) => {
      if (popout.isPoppedOutTab(id)) {
        popout.requestClosePopoutTab(id, panelId);
        return;
      }
      const endPreview = previewCloseHandlers.current.get(id);
      if (endPreview) {
        void endPreview()
          .catch(() => undefined)
          .then(() => finishPreviewClose(id));
        return;
      }
      leaveFiles(() => closeTab(id, panelId, preservePane), {
        tabId: id,
        panelId,
      });
    },
    [closeTab, popout, leaveFiles, finishPreviewClose],
  );

  resetScopeRef.current = () => {
    clearFocus();
    setMaximizedGroup(undefined);
    setFileHistoryRequest(undefined);
    setDiffOpenRequest(undefined);
    setWorkspaceSearchRequest(undefined);
    setQuickOpen(false);
  };

  const navigationHosts = [...hosts].sort((a, b) =>
    sidebarOrder(hostOrder ?? [])(a.publicKey, b.publicKey),
  );
  const addFolder = (
    hostKey = navigationHosts[0]?.publicKey ?? state.host?.publicKey,
  ) => {
    if (!hostKey) return;
    void connection.selectHost(hostKey);
    setFolderHostKey(hostKey);
  };
  const [checking, setChecking] = useState<WorkspaceCheck>();
  const [failedCheck, setFailedCheck] = useState<WorkspaceCheck>();
  const currentCheck = useRef<WorkspaceCheck>(undefined);
  const cancelCheck = useCallback(() => {
    const pending = Boolean(currentCheck.current);
    currentCheck.current = undefined;
    setChecking(undefined);
    setFailedCheck(undefined);
    return pending;
  }, []);
  useWebBackDepth(Number(Boolean(checking)));
  // Invalidate only the pending navigation. Other consumers share the read.
  useLayoutEffect(() => {
    cancelCheck();
    return () => {
      currentCheck.current = undefined;
    };
  }, [
    cancelCheck,
    scope,
    activeTabId,
    teamsHost,
    settingsOpen,
    showConnection,
    isMobile,
    sidebarOpen,
    folderHostKey,
    creationOpen,
    shellPickerOpen,
    openingNotification,
    terminalToOpen,
    removalTarget,
  ]);
  useLayoutEffect(() => {
    if (quickOpenAll || quickOpen) cancelCheck();
  }, [quickOpenAll, quickOpen, cancelCheck]);
  useLayoutEffect(() => {
    const hostKey = checking?.hostKey ?? failedCheck?.hostKey;
    if (!hostKey) return;
    const phase = state.hostConnectionPhase[hostKey];
    if (
      !phase ||
      phase === "revoked" ||
      (failedCheck && hasConfirmedFullHistory[hostKey])
    )
      cancelCheck();
  }, [
    checking,
    failedCheck,
    state.hostConnectionPhase,
    hasConfirmedFullHistory,
    cancelCheck,
  ]);
  const registerBack = useCallback(
    (back: () => boolean) => {
      onBackHandler(() => cancelCheck() || back());
    },
    [cancelCheck, onBackHandler],
  );

  const checkWorkspace = useCallback(
    async (check: WorkspaceCheck) => {
      const { hostKey, path, workspacePath, name } = check;
      currentCheck.current = check;
      setChecking(check);
      setFailedCheck(undefined);
      const result = await verifyCachedWorkspace(hostKey, path);
      if (currentCheck.current !== check) return;
      currentCheck.current = undefined;
      setChecking(undefined);
      if (result.status === "error") {
        setFailedCheck(check);
        return;
      }
      if (
        result.status === "found" &&
        result.folder.inSidebar &&
        samePath(result.folder.workspacePath, workspacePath)
      ) {
        const item = worktreesOf(result.folder).find((tree) =>
          samePath(tree.path, path),
        );
        if (item) {
          check.open(result.folder, item);
          return;
        }
      }
      showMissingWorkspace(name);
    },
    [verifyCachedWorkspace, showMissingWorkspace],
  );

  const chooseWorkspace = useCallback(
    (
      host: HostInfo,
      folder: FolderHistoryItem,
      item: Worktree,
      open: WorkspaceCheck["open"],
    ) => {
      const hostKey = host.publicKey;
      cancelCheck();
      setChoseWorkspace(true);
      if (hasConfirmedFullHistory[hostKey]) {
        open(folder, item);
        return;
      }
      void checkWorkspace({
        hostKey,
        workspacePath: folder.workspacePath,
        path: item.path,
        name:
          folder.kind === "git"
            ? worktreeLabel(item.branch, item.path, folder.workspacePath)
            : basename(item.path),
        open,
      });
    },
    [cancelCheck, checkWorkspace, hasConfirmedFullHistory],
  );
  const dataNotices = useHostDataNotices({
    hosts: navigationHosts,
    state,
    historySyncState,
    hasConfirmedFullHistory,
    hasPreviousList: (key) =>
      sidebarFolders.some(({ host }) => host.publicKey === key),
    onRetryHistory: refreshHistory,
    terminalStatus,
    onRetryTerminals: loadTerminals,
    onRegisterAgain,
    failedCheck: failedCheck && {
      hostKey: failedCheck.hostKey,
      name: failedCheck.name,
      retry: () => checkWorkspace(failedCheck),
    },
  });
  const hostData = {
    hosts: navigationHosts,
    connectedHosts: state.connectedHosts,
    loadedHistoryHosts,
    hasConfirmedFullHistory,
    checking,
    dataNotices,
  };
  const [terminalErrors, setTerminalErrors] = useState<
    Record<string, Record<string, string>>
  >({});
  const reportTerminalError =
    (hostKey: string, terminalId: string) => (error: string) => {
      setTerminalErrors((previous) => {
        if (!error && !previous[hostKey]?.[terminalId]) return previous;
        const errors = { ...previous[hostKey] };
        if (error) errors[terminalId] = error;
        else delete errors[terminalId];
        return { ...previous, [hostKey]: errors };
      });
    };
  const navigationFolders = [...sidebarFolders].sort(
    (a, b) =>
      (a.folder.sidebarPosition ?? Infinity) -
      (b.folder.sidebarPosition ?? Infinity),
  );

  const isChildWorktreeFor = useCallback(
    (hostKey: string, path: string) =>
      Boolean(childDisplay[hostKey]?.childCwds.has(hostPathKey(path))) &&
      !childDisplay[hostKey]?.parentCwds.has(hostPathKey(path)),
    [childDisplay],
  );
  const sessionsForWorktree = useMemo(
    () => indexWorktreeSessions(terminalLists, childDisplay),
    [terminalLists, childDisplay],
  );

  const sidebarArchivedRef = useRef(sidebarArchived);
  sidebarArchivedRef.current = sidebarArchived;
  const unarchiveWorktreeKey = useCallback(
    (key: string, automatic = false) => {
      const current = sidebarArchivedRef.current;
      if (!current?.includes(key)) return;
      archivedAttentionSignatures.current.delete(key);
      onSidebarArchivedChange(
        current.filter((item) => item !== key),
        automatic,
      );
    },
    [onSidebarArchivedChange],
  );

  const recordQuickOpenMru = useCallback((id: string) => {
    setQuickOpenMru((current) => pushQuickOpenMru(current, id, Date.now()));
  }, []);

  const closePicker = useCallback(
    (open: boolean) => {
      if (!open && listPicker) backToList();
      setShellPickerOpen(open);
    },
    [backToList, listPicker, setShellPickerOpen],
  );
  const startingFromList = Boolean(launchingItem && listStart.current);
  const listTransition = listPicker || startingFromList;
  // Only a fresh mobile Start can be replaced by the most recent conversation.
  // A restored tab or an explicit destination (Board, a session, etc.) wins.
  useLayoutEffect(() => {
    const startTabId = initialMobileStart.current;
    if (!startTabId || layoutLoading || loadedLayoutScope !== scope) return;
    if (
      !isMobile ||
      !selectedTarget ||
      activeTabId !== startTabId ||
      hasPendingTransition ||
      listTransition ||
      launchingItem
    ) {
      initialMobileStart.current = undefined;
      return;
    }
    if (listStatus === "loading") return;
    initialMobileStart.current = undefined;
    const agent = sessionsForWorktree(currentHostKey, selectedTarget.cwd)
      .filter((session) => session.cli)
      .at(-1);
    if (agent) openTerminal(agent, undefined, undefined, { startTabId });
  }, [
    activeTabId,
    currentHostKey,
    hasPendingTransition,
    initialMobileStart,
    isMobile,
    launchingItem,
    layoutLoading,
    listTransition,
    loadedLayoutScope,
    openTerminal,
    scope,
    selectedTarget,
    sessionsForWorktree,
    listStatus,
  ]);
  useEffect(() => {
    if (listPicker || startingFromList || !listStart.current) return;
    const { target } = listStart.current;
    listStart.current = undefined;
    if (
      target &&
      scope ===
        scopeKey(target.hostKey, target.workspacePath, target.worktreePath)
    )
      onLastWorkspaceTargetChange(target);
  }, [listPicker, startingFromList, scope, onLastWorkspaceTargetChange]);
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const activeTerminalId = teamsHost ? undefined : activeTab?.terminalId;
  const activeBoard =
    activeTab?.kind === "board"
      ? workspaceState.views?.[activeTab.id]
      : undefined;
  useEffect(() => {
    if (!selectedTarget || teamsHost || listTransition || hasPendingTransition)
      return;
    const hostKey = selectedTarget.host.publicKey;
    const workspacePath = selectedTarget.folder.workspacePath;
    const worktreePath = selectedTarget.worktree.path;
    recordQuickOpenMru(
      quickOpenWorktreeId(hostKey, workspacePath, worktreePath),
    );
    if (activeTerminalId) {
      const child = childrenByHost[hostKey]?.find(
        (entry) => entry.terminalId === activeTerminalId,
      );
      recordQuickOpenMru(
        child
          ? quickOpenChildId(hostKey, workspacePath, worktreePath, child.id)
          : quickOpenTerminalId(
              hostKey,
              workspacePath,
              worktreePath,
              activeTerminalId,
            ),
      );
    }
  }, [
    selectedTarget,
    teamsHost,
    activeTerminalId,
    listTransition,
    hasPendingTransition,
    childrenByHost,
    recordQuickOpenMru,
  ]);

  useEffect(() => {
    const archived = sidebarArchived ?? [];
    const archivedSet = new Set(archived);
    for (const key of archivedAttentionSignatures.current.keys()) {
      if (!archivedSet.has(key)) {
        archivedAttentionSignatures.current.delete(key);
      }
    }
    if (archived.length === 0) return;
    const toUnarchive = new Set<string>();
    for (const { host, folder } of navigationFolders) {
      const hostKey = host.publicKey;
      if (
        !state.connectedHosts.includes(hostKey) ||
        !loadedHistoryHosts.includes(hostKey) ||
        !terminalLists[hostKey] ||
        !childrenByHost[hostKey] ||
        isPartialChildList(childrenByHost[hostKey])
      ) {
        continue;
      }
      if (folder.kind !== "git") continue;
      for (const item of worktreesOf(folder)) {
        if (item.primary) continue;
        const key = worktreeOrgKey(hostKey, folder.workspacePath, item.path);
        if (!archivedSet.has(key)) continue;
        const sessions = sessionsForWorktree(hostKey, item.path);
        const childRows =
          childDisplay[hostKey]?.byWorktree.get(hostPathKey(item.path)) ?? [];
        const nextSignature = buildWorktreeAttentionSignature(
          sessions,
          childRows,
        );
        const prevSignature = archivedAttentionSignatures.current.get(key);
        archivedAttentionSignatures.current.set(key, nextSignature);
        if (
          prevSignature !== undefined &&
          hasNewAttentionTransition(prevSignature, nextSignature)
        ) {
          toUnarchive.add(key);
        }
      }
    }
    if (toUnarchive.size > 0) {
      for (const key of toUnarchive) {
        archivedAttentionSignatures.current.delete(key);
      }
      onSidebarArchivedChange(
        archived.filter((key) => !toUnarchive.has(key)),
        true,
      );
    }
  }, [
    sidebarArchived,
    navigationFolders,
    state.connectedHosts,
    loadedHistoryHosts,
    terminalLists,
    childrenByHost,
    childDisplay,
    sessionsForWorktree,
    onSidebarArchivedChange,
  ]);

  const buildQuickOpenAllSnapshotRef = useRef<() => QuickOpenSnapshot>(() => ({
    all: [],
    toCheck: [],
    recent: [],
  }));
  buildQuickOpenAllSnapshotRef.current = () => {
    const forgeStatuses: Record<string, ForgeStatus | undefined> = {};
    if (showForgeStatus) {
      for (const { host, folder } of navigationFolders) {
        if (folder.kind !== "git") continue;
        for (const item of worktreesOf(folder)) {
          const mark = forgeMark(host.publicKey, item.path);
          if (mark) forgeStatuses[forgeKey(host.publicKey, item.path)] = mark;
        }
      }
    }
    const activeEntryIds = new Set<string>();
    if (selectedTarget && !teamsHost) {
      const hostKey = selectedTarget.host.publicKey;
      const workspacePath = selectedTarget.folder.workspacePath;
      const worktreePath = selectedTarget.worktree.path;
      activeEntryIds.add(
        quickOpenWorktreeId(hostKey, workspacePath, worktreePath),
      );
      if (activeTerminalId) {
        const child = childrenByHost[hostKey]?.find(
          (entry) => entry.terminalId === activeTerminalId,
        );
        activeEntryIds.add(
          child
            ? quickOpenChildId(hostKey, workspacePath, worktreePath, child.id)
            : quickOpenTerminalId(
                hostKey,
                workspacePath,
                worktreePath,
                activeTerminalId,
              ),
        );
      }
    }
    return buildQuickOpenSnapshot({
      hosts: navigationHosts,
      connectedHosts: state.connectedHosts,
      folders: navigationFolders,
      isChildWorktree: isChildWorktreeFor,
      sessionsFor: sessionsForWorktree,
      numberedTitlesByHost,
      childRowsFor: (hostKey, path) =>
        childDisplay[hostKey]?.byWorktree.get(hostPathKey(path)) ?? [],
      forgeStatuses,
      pinnedKeys: new Set(sidebarPinned),
      archivedKeys: new Set(sidebarArchived),
      mru: quickOpenMru,
      activeEntryIds,
    });
  };

  const quickOpenAllRef = useRef(quickOpenAll);
  quickOpenAllRef.current = quickOpenAll;
  const handleQuickOpenAllChange = useCallback((nextOpen: boolean) => {
    if (nextOpen && !quickOpenAllRef.current) {
      setQuickOpenAllSnapshot(buildQuickOpenAllSnapshotRef.current());
    }
    if (!nextOpen) {
      setQuickOpenAllQuery("");
    }
    setQuickOpenAll(nextOpen);
  }, []);

  const selectWorktree = useCallback(
    (host: HostInfo, folder: FolderHistoryItem, worktree: Worktree) =>
      chooseWorkspace(host, folder, worktree, (verified, tree) =>
        leaveTeams(() => {
          unarchiveWorktreeKey(
            worktreeOrgKey(host.publicKey, folder.workspacePath, worktree.path),
          );
          openTarget(host, verified, tree);
        }),
      ),
    [chooseWorkspace, leaveTeams, unarchiveWorktreeKey, openTarget],
  );

  const openRepositoryIssues = useCallback(
    (host: HostInfo, folder: FolderHistoryItem) =>
      leaveTeams(() => {
        setTeamsHost(undefined);
        const openIssues = () =>
          setIssuesToOpen({
            hostKey: host.publicKey,
            workspacePath: folder.workspacePath,
          });
        if (
          selectedTarget?.host.publicKey !== host.publicKey ||
          selectedTarget.folder.workspacePath !== folder.workspacePath
        )
          openTarget(
            host,
            folder,
            worktreesOf(folder).find((worktree) => worktree.primary),
            true,
            { onOpen: openIssues },
          );
        else openIssues();
      }),
    [leaveTeams, setTeamsHost, setIssuesToOpen, selectedTarget, openTarget],
  );

  const handleSelectQuickOpenEntry = useCallback(
    (entry: QuickOpenEntry) => {
      const orgKey = worktreeOrgKey(
        entry.hostKey,
        entry.workspacePath,
        entry.worktreePath,
      );
      const host = hosts.find((item) => item.publicKey === entry.hostKey);
      const folderEntry = sidebarFolders.find(
        (item) =>
          item.host.publicKey === entry.hostKey &&
          item.folder.workspacePath === entry.workspacePath,
      );
      const folder = folderEntry?.folder;
      if (entry.target.kind === "destination") {
        if (!host) return;
        const page = entry.target.page;
        if (page === "issues") {
          if (folder) openRepositoryIssues(host, folder);
          else showMissingWorkspace(entry.repoName);
        } else if (page === "settings") onSettings(entry.hostKey);
        else openTeams(host, page);
        return;
      }
      recordQuickOpenMru(entry.id);
      const worktree = folder
        ? worktreesOf(folder).find((item) =>
            samePath(item.path, entry.worktreePath),
          )
        : undefined;

      if (entry.target.kind === "worktree") {
        if (!host || !folder || !worktree)
          showMissingWorkspace(entry.worktreeName);
        else selectWorktree(host, folder, worktree);
        return;
      }

      if (entry.target.kind === "terminal" || entry.target.kind === "child") {
        const terminalId =
          entry.target.kind === "terminal"
            ? entry.target.terminalId
            : entry.target.childTerminalId;
        const terminal = terminalLists[entry.hostKey]?.terminals.find(
          (item) => item.id === terminalId,
        );
        if (!host || !terminal) return;
        leaveTeams(() => {
          unarchiveWorktreeKey(orgKey);
          setTeamsHost(undefined);
          void openAttention({ host, terminal });
        });
        return;
      }

      if (entry.target.kind === "pr") {
        if (!host || !folder || !worktree) return;
        leaveTeams(() => {
          unarchiveWorktreeKey(orgKey);
          setTeamsHost(undefined);
          openTarget(host, folder, worktree, true, {
            onOpen: () =>
              setCiToOpen({
                hostKey: host.publicKey,
                cwd: worktree.path,
                section: "pr",
              }),
          });
        });
      }
    },
    [
      sidebarFolders,
      openRepositoryIssues,
      onSettings,
      openTeams,
      selectWorktree,
      showMissingWorkspace,
      hosts,
      leaveTeams,
      openAttention,
      openTarget,
      recordQuickOpenMru,
      setCiToOpen,
      setTeamsHost,
      terminalLists,
      unarchiveWorktreeKey,
    ],
  );

  useMobileWorkspaceRestore({
    session: mobileSession,
    isMobile,
    teamsHost,
    state,
    histories: verifiedHistories,
    loadedHistoryHosts,
    historyError,
    selectedTarget,
    openTarget,
    hasPendingTransition:
      hasPendingTransition ||
      listTransition ||
      (choseWorkspace && !selectedTarget),
    workspace,
    activeTabId,
  });

  const snippets = useSnippets(onOpenKeyboardSettings, state);
  const activeHostKey = activeTab?.target.host.publicKey;
  const openActiveSnippets = useCallback(() => {
    if (activeHostKey && activeTerminalId)
      snippets.actions.open(activeHostKey, activeTerminalId);
  }, [activeHostKey, activeTerminalId, snippets.actions.open]);
  const openSnippets =
    activeTerminalId &&
    activeTab?.kind === "terminal" &&
    activeHostKey &&
    snippets.canOpen(activeHostKey, activeTerminalId)
      ? openActiveSnippets
      : undefined;

  useWorkspaceBackAndShortcuts({
    openSnippets,
    isMobile,
    scope,
    tabs,
    activeTabId,
    workspace,
    dock,
    folderHostKey,
    setFolderHostKey,
    shellPickerOpen,
    setShellPickerOpen: closePicker,
    quickOpen,
    setQuickOpen,
    canQuickOpen: Boolean(selectedTarget && !teamsHost),
    quickOpenAll,
    setQuickOpenAll: handleQuickOpenAllChange,
    onWorkspaceSearch: () => openWorkspaceSearch(),
    maximizedGroup,
    closeMaximize,
    toggleMaximize,
    teamsHost,
    setTeamsHost,
    teamBacks,
    leaveTeams,
    backHandlers,
    tabVisitHistory,
    setTabVisitHistory,
    visitedTargets,
    setVisitedTargets,
    openTarget,
    backToList,
    onBackHandler: registerBack,
    shownMobileTab,
    hasPendingTransition:
      hasPendingTransition || listTransition || Boolean(launchingItem),
    requestTabFocus,
  });

  const beginSidebarViewDrag =
    (
      kind: WorkspaceViewKind,
      terminalId?: string,
      source?: { hostKey: string; workspacePath: string; worktreePath: string },
    ) =>
    (event: ReactDragEvent<HTMLButtonElement>) => {
      if (!selectedTarget && !source) return;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(
        sidebarViewTransferType,
        JSON.stringify({
          kind,
          terminalId,
          ...(source ?? {
            hostKey: selectedTarget!.host.publicKey,
            workspacePath: selectedTarget!.folder.workspacePath,
            worktreePath: selectedTarget!.worktree.path,
          }),
        }),
      );
    };

  const openWorktrees: OpenWorktree[] = navigationHosts.flatMap((host) =>
    navigationFolders
      .filter((entry) => entry.host.publicKey === host.publicKey)
      .flatMap(({ folder }) =>
        worktreesOf(folder).map((worktree) => ({ host, folder, worktree })),
      ),
  );

  const [sharedTab, setSharedTab] = useState<{ scope: string; id: string }>();
  useLayoutEffect(() => {
    if (!sharedTab) return;
    if (scope === sharedTab.scope) {
      if (layoutLoading || loadedLayoutScope !== scope) return;
      if (tabs.some((tab) => tab.id === sharedTab.id)) {
        closeMaximize();
        activateTab(sharedTab.id);
        dock.select(sharedTab.id);
      }
    }
    setSharedTab(undefined);
  }, [
    sharedTab,
    scope,
    layoutLoading,
    loadedLayoutScope,
    tabs,
    closeMaximize,
    activateTab,
    dock,
  ]);

  function openSharedPreview({ hostKey, worktreePath, tabId }: PreviewShare) {
    if (!tabId) return;
    const target = openWorktrees.find(
      (entry) =>
        entry.host.publicKey === hostKey &&
        samePath(entry.worktree.path, worktreePath),
    );
    if (!target) return;
    chooseWorkspace(
      target.host,
      target.folder,
      target.worktree,
      (folder, tree) =>
        openTarget(target.host, folder, tree, true, {
          onOpen: () =>
            setSharedTab({
              scope: scopeKey(hostKey, folder.workspacePath, tree.path),
              id: tabId,
            }),
        }),
    );
  }

  const openChildScreen = (hostKey: string, child: ChildSummary) => {
    const terminalId = child.terminalId;
    if (!terminalId) return;
    const parent = openWorktrees.find(
      (item) =>
        item.host.publicKey === hostKey &&
        samePath(item.worktree.path, child.parentCwd),
    );
    if (!parent) return;
    const { host, folder, worktree } = parent;
    chooseWorkspace(host, folder, worktree, (verified, tree) =>
      leaveTeams(() => {
        openTarget(host, verified, tree, true, {
          onOpen: () =>
            setPendingScreen({
              scope: scopeKey(hostKey, verified.workspacePath, tree.path),
              child,
              terminalId,
            }),
        });
      }),
    );
  };

  const [desktopAttentionOpen, setDesktopAttentionOpen] = useState(false);
  const desktopAttentionRequests = useMemo(
    () =>
      isMobile
        ? []
        : mobileAttention({
            hosts: navigationHosts,
            worktrees: openWorktrees,
            terminalLists,
            childrenByHost,
            shellLabel: t("Terminal"),
          }),
    [
      isMobile,
      navigationHosts,
      openWorktrees,
      terminalLists,
      childrenByHost,
      t,
    ],
  );
  const listVisible =
    isMobile &&
    !teamsHost &&
    !openingNotification &&
    (!selectedTarget || listPicker);
  const listAttention = useMobileAttention(
    isMobile
      ? mobileAttention({
          hosts,
          worktrees: openWorktrees,
          terminalLists,
          childrenByHost,
          shellLabel: t("Terminal"),
        })
      : [],
    listVisible && !settingsOpen,
  );
  const desktopAttention = useMobileAttention(
    desktopAttentionRequests,
    !isMobile && desktopAttentionOpen && !settingsOpen,
  );
  useEffect(() => {
    if (
      desktopAttentionOpen &&
      (isMobile || settingsOpen || desktopAttention.rows.length === 0)
    ) {
      setDesktopAttentionOpen(false);
    }
  }, [
    desktopAttentionOpen,
    isMobile,
    settingsOpen,
    desktopAttention.rows.length,
  ]);
  const attentionCount = isMobile
    ? listAttention.unanswered.length
    : desktopAttention.unanswered.length;
  useLayoutEffect(() => {
    if (!isMobile) return;
    onMobileListChange({ attentionCount, back: () => leaveTeams(backToList) });
    return () => onMobileListChange(undefined);
  }, [isMobile, attentionCount, leaveTeams, backToList, onMobileListChange]);

  const openListBoard = (
    host: HostInfo,
    folder: FolderHistoryItem,
    worktree: Worktree,
    conversation: string,
  ) => {
    chooseWorkspace(host, folder, worktree, (verified, tree) => {
      openTarget(host, verified, tree, true, {
        onOpen: () => {
          if (
            layoutReady &&
            scope ===
              scopeKey(host.publicKey, verified.workspacePath, tree.path)
          ) {
            openView("board", conversation);
            return;
          }
          setBoardToOpen({
            hostKey: host.publicKey,
            cwd: tree.path,
            conversation,
          });
        },
      });
    });
  };

  const target = selectedTarget;
  const targetHostName = target
    ? (state.observedHosts[currentHostKey] ?? target.host).hostName
    : "";
  const startName = target
    ? target.folder.kind === "git"
      ? worktreeLabel(
          target.worktree.branch,
          target.worktree.path,
          target.folder.workspacePath,
        )
      : basename(target.worktree.path)
    : "";
  const pickerStartName =
    target?.folder.kind === "git"
      ? `${basename(target.folder.workspacePath)} · ${startName}`
      : startName;

  const workspacePath =
    targetFolder?.workspacePath ?? selectedTarget?.folder.workspacePath;
  const {
    commands: workspaceCommands,
    status: commandsStatus,
    reload: reloadCommands,
  } = useWorkspaceCommands(
    currentHostKey,
    workspacePath,
    state.connectedHosts.includes(currentHostKey),
  );
  const commandTerminals = useMemo(
    () => targetTerminals.filter((terminal) => Boolean(terminal.runCommand)),
    [targetTerminals],
  );
  const liveWorktree = targetFolder?.worktrees?.find((item) =>
    samePath(item.path, target?.worktree.path ?? ""),
  );
  const assignedPortValue =
    liveWorktree?.port ??
    target?.worktree.port ??
    targetFolder?.port ??
    target?.folder.port;
  const assignedPort = useMemo(
    () =>
      assignedPortValue !== undefined && startName
        ? { name: startName, port: assignedPortValue, hostKey: currentHostKey }
        : undefined,
    [assignedPortValue, startName, currentHostKey],
  );

  const openWorkspaceCommands = useCallback(() => {
    if (!currentHostKey || !workspacePath) return;
    onSettings(currentHostKey, workspacePath, "commands");
  }, [currentHostKey, onSettings, workspacePath]);

  const statusCommandHandlersRef = useRef({
    runCommand: (command: WorkspaceCommand) => void runCommand(command),
    restartCommand,
    stopCommand,
    showTab: (terminal: TerminalSummary) => openTerminal(terminal),
    editCommands: openWorkspaceCommands,
  });
  statusCommandHandlersRef.current = {
    runCommand: (command: WorkspaceCommand) => void runCommand(command),
    restartCommand,
    stopCommand,
    showTab: (terminal: TerminalSummary) => openTerminal(terminal),
    editCommands: openWorkspaceCommands,
  };
  const statusOnRunCommand = useCallback(
    (command: WorkspaceCommand) =>
      statusCommandHandlersRef.current.runCommand(command),
    [],
  );
  const statusOnRestartCommand = useCallback(
    (terminalId: string, report: (error: string) => void) =>
      void statusCommandHandlersRef.current.restartCommand(terminalId, report),
    [],
  );
  const statusOnStopCommand = useCallback(
    (terminalId: string, report: (error: string) => void) =>
      void statusCommandHandlersRef.current.stopCommand(terminalId, report),
    [],
  );
  const statusOnShowTab = useCallback(
    (terminal: TerminalSummary) =>
      statusCommandHandlersRef.current.showTab(terminal),
    [],
  );
  const statusOnEditCommands = useCallback(
    () => statusCommandHandlersRef.current.editCommands(),
    [],
  );

  useEffect(() => {
    onStatusCommandsChange({
      commands: workspaceCommands,
      commandTerminals,
      assignedPort,
      onRunCommand: statusOnRunCommand,
      onRestartCommand: statusOnRestartCommand,
      onStopCommand: statusOnStopCommand,
      onShowTab: statusOnShowTab,
      onEditCommands: statusOnEditCommands,
      openSnippets,
    });
  }, [
    workspaceCommands,
    commandTerminals,
    assignedPort,
    onStatusCommandsChange,
    statusOnRunCommand,
    statusOnRestartCommand,
    statusOnStopCommand,
    statusOnShowTab,
    statusOnEditCommands,
    openSnippets,
  ]);

  const previewAvailable = Boolean(
    (state.observedHosts[currentHostKey] ?? target?.host)
      ?.browserPreviewAvailable,
  );
  const readingViews = availableViews(
    targetFolder?.kind === "git",
    previewAvailable,
    targetTerminals,
    displayTabs,
  );

  const mobileDisconnected =
    isMobile && !state.connectedHosts.includes(currentHostKey);
  const launcher = (large: boolean, startTabId?: string) => {
    const controls = (
      <WorkspaceLauncher
        key={JSON.stringify([currentHostKey, target?.cwd, startTabId])}
        readingViews={readingViews}
        onView={(kind) => {
          if (addPanel(kind, undefined, "within", startTabId))
            setShellPickerOpen(false);
        }}
        onEscape={
          startTabId && !isMobile ? () => cancelStartTab(startTabId) : undefined
        }
        maximized={Boolean(maximizedGroup)}
        focusSearch={
          large && !isMobile && !nativeMobile && startTabId === activeTabId
        }
        large={large}
        startTabId={startTabId}
        launchingItem={launchingItem}
        reloadClis={reloadClis}
        currentHostKey={currentHostKey}
        cwd={target?.cwd}
        locale={language}
        active={
          !teamsHost &&
          !mobileDisconnected &&
          (!isMobile ||
            !large ||
            (!hasPendingTransition && startTabId === activeMobileTab?.id))
        }
        hosts={hosts}
        dock={dock}
        shells={shells}
        clis={cliList.clis}
        cliError={cliError}
        cliLoading={cliLoading}
        defaultShellId={terminalList?.defaultShell}
        shellStatus={shellStatus}
        commands={workspaceCommands}
        commandsStatus={commandsStatus}
        commandTerminals={commandTerminals}
        t={t}
        setShellPickerOpen={setShellPickerOpen}
        setTeamToOpen={setTeamToOpen}
        openTeams={openTeams}
        openWorkspaceCommands={openWorkspaceCommands}
        createTerminal={createTerminal}
        resumeExternalSession={resumeExternalSession}
        runCommand={runCommand}
        restartCommand={restartCommand}
        stopCommand={stopCommand}
        openTerminal={openTerminal}
        loadTerminals={loadTerminals}
        reloadCommands={reloadCommands}
        chooseShell={chooseShell}
      />
    );
    return isMobile ? (
      <fieldset disabled={mobileDisconnected} className="contents">
        {controls}
      </fieldset>
    ) : (
      controls
    );
  };

  const startScreen = (startTabId?: string) =>
    target && (
      <WorkspaceStartScreen
        title={t("Start in {name}").replace("{name}", startName)}
        hostName={targetHostName}
      >
        {launcher(true, startTabId)}
      </WorkspaceStartScreen>
    );

  const screenDisplay = {
    mobile: mobileInput,
    fontSize: terminalFontSize,
    fontFamily: terminalFontFamily,
    rightClick: terminalRightClick,
  };
  const mobileTerminalSearch = useRef<() => void>(null);
  const openView = (
    kind: Exclude<WorkspaceViewKind, "terminal">,
    conversation?: string,
  ) => {
    const id = addPanel(kind);
    if (id && kind === "board" && conversation)
      workspace.update((current) =>
        setWorkspaceViewState(current, id, conversation),
      );
  };
  const renderAll = createWorkspacePanelRenderer({
    startScreen,
    observedHosts: state.observedHosts,
    colorScheme,
    settingsOpen,
    browserPreview: {
      ...browserPreview,
      available: previewAvailable,
      close: finishPreviewClose,
    },
    onOpenBrowserPreviewSettings,
    registerPreviewClose: (id, handler) => {
      if (handler) previewCloseHandlers.current.set(id, handler);
      else previewCloseHandlers.current.delete(id);
    },
    isMobile,
    teamsHost,
    t,
    language,
    terminalLists,
    dataNotices,
    openAttention,
    openFinalScreen,
    onOpenBoard: (conversation) => openView("board", conversation),
    openGit,
    openTeams,
    setTeamToOpen,
    renderPanel: (props) => {
      const panel = renderPanel?.({
        ...props,
        host: state.observedHosts[props.host.publicKey] ?? props.host,
        registerFilesGuard: (guard) => {
          fileGuards.current.set(props.panelId, {
            tabId: props.tabId,
            guard: (action, onCancel) =>
              guard(action, () => {
                dock.api?.getPanel(props.panelId)?.api.setActive();
                onCancel?.();
              }),
          });
          return () => fileGuards.current.delete(props.panelId);
        },
      });
      if (
        !native.isProductWeb ||
        !target ||
        (props.kind !== "files" && props.kind !== "file")
      )
        return panel;
      return (
        <WebFilesTabContext.Provider
          value={{
            source: {
              hostLabel: (
                state.observedHosts[props.host.publicKey] ?? props.host
              ).hostName,
              workspacePath: props.workspacePath,
              folderPath: props.folderPath,
              worktreePath: target.worktree.path,
              worktrees: props.worktrees.map((item) => ({
                ...item,
                outsideWorkspace:
                  item.path !== target.worktree.path &&
                  !targetFolder?.worktrees?.some(
                    (tree) => tree.path === item.path,
                  ),
              })),
              theme,
              uiFontSize,
              density,
            },
            register(open) {
              filesTabOpeners.current.set(props.panelId, open);
              return () => filesTabOpeners.current.delete(props.panelId);
            },
          }}
        >
          {panel}
        </WebFilesTabContext.Provider>
      );
    },
    terminalViews,
    childrenByHost,
    stopChild,
    onRequestCloseTerminal: terminalClose.request,
    onRestartCommand: (hostKey, terminalId) =>
      changeCommandTerminalFor(hostKey, terminalId, true),
    connectedHosts: state.connectedHosts,
    openingNotification,
    foreground: state.foreground,
    mobileInput,
    mobileTerminalSearch: isMobile ? mobileTerminalSearch : undefined,
    focusRequest,
    focusConsumed,
    claimTerminals,
    setClaimTerminals,
    closeTab: handleCloseTab,
    loadTerminals,
    removeTerminal,
    terminalFontSize,
    terminalFontFamily,
    onTerminalFontSize,
    terminalRightClick,
    terminalLinkOpen,
    accessoryLayout,
    inputPreferences,
    onInputPreferences,
    isPoppedOutTab: popout.isPoppedOutTab,
    onFocusPopout: popout.focusPopout,
    onReturnPopout: popout.returnPopout,
  });

  const dockContext: DockContextValue = {
    saveNewWorktreeLayout:
      !isMobile && !nativeMobile
        ? () => void worktreeLayoutDefault.save(t)
        : undefined,
    readingViews,
    addStartTab,
    openReadingView: (kind, groupId) => addPanel(kind, groupId),
    tabs: displayTabs,
    t,
    renderPanel: renderAll,
    shells,
    clis: cliList.clis,
    hostKey: currentHostKey,
    cwd: target?.cwd,
    locale: language,
    resumeExternalSession,
    addTeam: (team, groupId) =>
      void createTerminal(undefined, groupId, undefined, undefined, team),
    cliError,
    cliLoading,
    addCli: (cli, groupId) =>
      void createTerminal(undefined, groupId, undefined, cli),
    launcherActive: !teamsHost,
    reloadClis,
    launching: launchingItem,
    openTeams: (teamId) => {
      const host = hosts.find((item) => item.publicKey === currentHostKey);
      if (host) {
        setTeamToOpen(
          teamId
            ? { hostKey: host.publicKey, teamId, nonce: Date.now() }
            : undefined,
        );
        openTeams(host, "teams");
      }
    },
    openCliSettings: () => {
      const host = hosts.find((item) => item.publicKey === currentHostKey);
      if (host) openTeams(host, "agents");
    },
    defaultShellId: terminalList?.defaultShell,
    shellStatus,
    retryShells: () => {
      if (currentHostKey) {
        void loadTerminals(currentHostKey);
        void reloadCommands();
      }
      void reloadClis();
    },
    doubleClickMaximize,
    middleClickPopout,
    maximizedGroup,
    maximizedFullWidth: isMaximizedFullWidth,
    toggleMaximizedFullWidth,
    maximize: toggleMaximize,
    closeTab: handleCloseTab,
    addTerminal: (shell, groupId) => void createTerminal(shell.id, groupId),
    commands: workspaceCommands,
    commandsStatus,
    commandTerminals,
    runCommand: (command, groupId) => void runCommand(command, groupId),
    restartCommand: (terminalId) => void restartCommand(terminalId),
    stopCommand: (terminalId) => void stopCommand(terminalId),
    openCommandTerminal: (terminal, groupId) => openTerminal(terminal, groupId),
    openWorkspaceCommands,
    closeTerminal: terminalClose.request,
    stopChild: (childId) => {
      const child = childrenByHost[currentHostKey]?.find(
        (entry) => entry.id === childId,
      );
      if (child) void stopChild(currentHostKey, child);
    },
    dropSidebarView: (payload, group, direction) => {
      const { hostKey, terminalId } = payload;
      if (
        payload.kind === "terminal" &&
        hostKey &&
        terminalId &&
        !terminalLists[hostKey]?.terminals.some(
          (entry) => entry.id === terminalId,
        )
      ) {
        const child = childrenFor(hostKey).find(
          (item) => item.terminalId === terminalId,
        );
        if (
          !child ||
          !(child.finalScreenAvailable || child.state === "finished")
        )
          return;
        if (
          target?.host.publicKey === hostKey &&
          samePath(target.cwd, child.parentCwd)
        )
          openFinalScreen(terminalId, child, group, direction);
        else openChildScreen(hostKey, child);
        return;
      }
      dropSidebarView(payload, group, direction);
    },
    split: splitGroup,
    setActiveTab: activateTab,
    requestTabFocus,
    dropPath,
    focusRequest,
    focusConsumed,
    canPopout,
    isTabPoppedOut: popout.isPoppedOutTab,
    openFilesTab:
      native.isProductWeb && !isMobile
        ? (panelId, showError) =>
            filesTabOpeners.current.get(panelId)?.(showError)
        : undefined,
    popoutTab: (tabId, panelId) => void popout.popoutTab(tabId, panelId),
    focusPopout: popout.focusPopout,
    returnPopout: popout.returnPopout,
  };

  const layoutReady = Boolean(
    target && !layoutLoading && loadedLayoutScope === scope,
  );
  // The desktop dock and the mobile location header include their own drag region.
  const showingLayout =
    layoutReady &&
    layoutError !== "load" &&
    !boardToOpen &&
    !(isMobile && listTransition);
  const showDragStrip =
    hasWindowChrome && (Boolean(teamsHost) || !showingLayout);
  const hasLauncher =
    showingLayout &&
    (displayTabs.some((tab) => tab.kind === "start") ||
      (isMobile
        ? displayTabs.length === 0
        : Object.values(workspaceState.layout?.panels ?? {}).some(
            (panel) => panel.params?.emptyPane,
          )));
  const activeMobileTab =
    displayTabs.find((tab) => tab.id === activeTabId) ?? displayTabs[0];
  const displayedTab = isMobile ? activeMobileTab : activeTab;
  const foregroundTerminalHostKey =
    displayedTab?.kind === "terminal"
      ? displayedTab.target.host.publicKey
      : undefined;
  const foregroundTerminalSummary =
    layoutReady &&
    !teamsHost &&
    !settingsOpen &&
    state.foreground &&
    !listTransition &&
    !openingNotification &&
    foregroundTerminalHostKey &&
    displayedTab?.terminalId &&
    state.connectedHosts.includes(foregroundTerminalHostKey)
      ? terminalLists[foregroundTerminalHostKey]?.terminals.find(
          (entry) => entry.id === displayedTab.terminalId,
        )
      : undefined;
  const unseenFailureTerminalId =
    foregroundTerminalSummary?.cliStatus?.state === "done" &&
    foregroundTerminalSummary.cliStatus.seen === false
      ? foregroundTerminalSummary.id
      : undefined;
  const unseenFailureSince = foregroundTerminalSummary?.cliStatus?.since;
  useEffect(() => {
    if (!unseenFailureTerminalId || !foregroundTerminalHostKey) return;
    void connection
      .requestHost(foregroundTerminalHostKey, "terminal.seen", {
        terminalId: unseenFailureTerminalId,
      })
      .catch(() => {});
  }, [foregroundTerminalHostKey, unseenFailureTerminalId, unseenFailureSince]);
  useWebPresenceTarget({
    hostKey: currentHostKey,
    terminalId:
      layoutReady &&
      !teamsHost &&
      !listTransition &&
      displayedTab?.kind === "terminal"
        ? displayedTab.terminalId
        : undefined,
  });

  const content = (
    <RepeatedOutputContext.Provider value={repeatedOutput}>
      <SidebarResize
        width={sidebarWidth}
        onWidthChange={onSidebarWidthChange}
        t={t}
      />
      <Navigation
        issueRepositories={issueRepositories}
        showForgeStatus={showForgeStatus}
        onDeleteWorktree={(host, path, cleanup, label) =>
          setRemovalTarget({ host, path, cleanup, label })
        }
        onCreate={(host, folder) =>
          leaveTeams(() => {
            setTeamsHost(undefined);
            if (
              creationTarget?.host.publicKey !== host.publicKey ||
              creationTarget?.folder.workspacePath !== folder.workspacePath ||
              creationTarget.prefill
            )
              setCreationTarget({ host, folder });
            setCreationOpen(true);
          })
        }
        onOpenIssues={openRepositoryIssues}
        attentionCount={attentionCount}
        mobileListVisible={listVisible && !settingsOpen}
        listScrollTop={listScrollTop}
        mobileUsage={mobileUsage}
        mobileAttention={
          isMobile && (
            <MobileAttentionSection
              attention={listAttention}
              connectedHosts={state.connectedHosts}
              onOpen={(item) => {
                cancelCheck();
                listScrollTop.current = 0;
                void openAttention(item);
              }}
              t={t}
            />
          )
        }
        pcAttention={
          !isMobile && (
            <MobileAttentionSection
              popover
              attention={desktopAttention}
              connectedHosts={state.connectedHosts}
              onOpen={(item) => {
                setDesktopAttentionOpen(false);
                cancelCheck();
                void openAttention(item);
              }}
              t={t}
            />
          )
        }
        attentionOpen={desktopAttentionOpen}
        attentionHasRows={desktopAttention.rows.length > 0}
        onAttentionOpenChange={setDesktopAttentionOpen}
        onAttention={() => {
          cancelCheck();
          void openAttention(attentionItems[0]);
        }}
        t={t}
        {...hostData}
        clisRevision={clisRevision}
        onReorderHosts={onReorderHosts}
        collapsedKeys={sidebarCollapsed}
        onCollapsedChange={onSidebarCollapsedChange}
        pinnedKeys={sidebarPinned}
        onPinnedChange={onSidebarPinnedChange}
        archivedKeys={sidebarArchived}
        onArchivedChange={onSidebarArchivedChange}
        clientOs={state.initial?.clientOs}
        onOpenQuickOpen={() => handleQuickOpenAllChange(true)}
        onReorderFolders={(hostKey, paths) =>
          void reorderFolders(hostKey, paths)
        }
        observedHosts={state.observedHosts}
        teamsHostKey={teamsHost?.publicKey}
        onTeams={(host) => {
          setTeamToOpen(undefined);
          openTeams(host);
        }}
        folders={navigationFolders}
        selected={
          !isMobile && target && !teamsHost
            ? {
                hostKey: target.host.publicKey,
                workspacePath: target.folder.workspacePath,
                worktreePath: target.worktree.path,
              }
            : undefined
        }
        removeError={removeError}
        dragViews={!isMobile}
        onSelectWorktree={selectWorktree}
        onNewTab={(host, folder, worktree) =>
          chooseWorkspace(host, folder, worktree, (verified, tree) => {
            openTarget(host, verified, tree, true, {
              onOpen: () => {
                dock.pendingPosition = undefined;
                listStart.current = {};
                setShellPicker("list");
              },
            });
          })
        }
        onOpenBoard={openListBoard}
        onOpenCi={(host, folder, worktree, section) =>
          leaveTeams(() => {
            setTeamsHost(undefined);
            openTarget(host, folder, worktree, true, {
              onOpen: () =>
                setCiToOpen({
                  hostKey: host.publicKey,
                  cwd: worktree.path,
                  section,
                }),
            });
          })
        }
        onDragView={beginSidebarViewDrag}
        childRows={(hostKey, path) => ({
          hostKey,
          children:
            childDisplay[hostKey]?.byWorktree.get(hostPathKey(path)) ?? [],
          t,
          activeTerminalId:
            teamsHost || isMobile
              ? undefined
              : (activeTab?.terminalId ?? activeTab?.finalScreenId),
          dragViews: !isMobile,
          errors: childErrors,
          branches: worktreesByHost[hostKey] ?? {},
          onOpen: (child) => {
            cancelCheck();
            const host = hosts.find((item) => item.publicKey === hostKey);
            const terminal = terminalLists[hostKey]?.terminals.find(
              (item) => item.id === child.terminalId,
            );
            if (!host) return;
            if (terminal) void openAttention({ host, terminal });
            else if (
              child.terminalId &&
              (child.finalScreenAvailable || child.state === "finished")
            )
              openChildScreen(hostKey, child);
            else if (isMobile) {
              const parent = openWorktrees.find(
                (entry) =>
                  entry.host.publicKey === hostKey &&
                  samePath(entry.worktree.path, child.parentCwd),
              );
              if (parent)
                openListBoard(
                  host,
                  parent.folder,
                  parent.worktree,
                  child.conversation,
                );
            }
          },
          onStop: (child) => void stopChild(hostKey, child),
          onDrag: (child) => (event) => {
            const entry = allFolders.find(
              (item) =>
                item.host.publicKey === hostKey &&
                worktreesOf(item.folder).some((worktree) =>
                  samePath(worktree.path, child.parentCwd),
                ),
            );
            if (!entry) return;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData(
              sidebarViewTransferType,
              JSON.stringify({
                kind: "terminal",
                terminalId: child.terminalId,
                hostKey,
                workspacePath: entry.folder.workspacePath,
                worktreePath: child.parentCwd,
              }),
            );
          },
          onBranch: (child) => {
            const entry = allFolders.find(
              (item) =>
                item.host.publicKey === hostKey &&
                worktreesOf(item.folder).some((worktree) =>
                  samePath(worktree.path, child.parentCwd),
                ),
            );
            if (!entry || !child.cwd || child.worktreeRemoved) return;
            leaveTeams(() => {
              openTarget(
                entry.host,
                entry.folder,
                worktreesOf(entry.folder).find((worktree) =>
                  samePath(worktree.path, child.parentCwd),
                ),
                true,
                {
                  onOpen: () =>
                    setBranchToOpen({
                      hostKey,
                      parentCwd: child.parentCwd,
                      cwd: child.cwd!,
                    }),
                },
              );
            });
          },
        })}
        isChildWorktree={isChildWorktreeFor}
        sessionsFor={sessionsForWorktree}
        numberedTitlesByHost={numberedTitlesByHost}
        activeTerminalId={isMobile ? undefined : activeTerminalId}
        activeBoardConversation={
          typeof activeBoard === "string" ? activeBoard : undefined
        }
        onOpenTerminal={(terminalId, hostKey) => {
          cancelCheck();
          const host = hosts.find((item) => item.publicKey === hostKey);
          const summary = terminalLists[hostKey]?.terminals.find(
            (terminal) => terminal.id === terminalId,
          );
          if (summary)
            leaveTeams(() => {
              setTeamsHost(undefined);
              if (host) void openAttention({ host, terminal: summary });
            });
        }}
        terminalErrors={terminalErrors}
        onCloseTerminal={(hostKey, terminalId) =>
          terminalClose.request(
            hostKey,
            terminalId,
            reportTerminalError(hostKey, terminalId),
          )
        }
        onCloseAllTerminals={closeAllTerminals}
        onRestartCommand={(hostKey, terminalId) => {
          void changeCommandTerminalFor(
            hostKey,
            terminalId,
            true,
            reportTerminalError(hostKey, terminalId),
          );
        }}
        onStopCommand={(hostKey, terminalId) => {
          void changeCommandTerminalFor(
            hostKey,
            terminalId,
            false,
            reportTerminalError(hostKey, terminalId),
          );
        }}
        onAddFolder={addFolder}
        onRemoveFolder={(hostKey, folder) =>
          void removeFromSidebar(hostKey, folder)
        }
        onSettings={onSettings}
        onRegisterNewHost={() => {
          cancelCheck();
          onRegisterNewHost();
        }}
      />
      <main
        hidden={listVisible}
        className={cn(
          "workspace-main relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background [&[hidden]]:hidden",
          showDragStrip && "pt-[var(--window-caption-height,35px)]",
        )}
      >
        {showDragStrip && (
          <div
            className="window-workspace-drag-strip absolute top-0 right-[var(--window-controls-width,138px)] left-0 z-1 h-[var(--window-caption-height,35px)] bg-sidebar"
            data-tauri-drag-region
          />
        )}
        <WorkspaceTeamsOverlays
          display={screenDisplay}
          openedTeams={openedTeams}
          teamsHost={teamsHost}
          teamsInitialPage={teamsInitialPage}
          teamsEntry={teamsEntry}
          teamToOpen={teamToOpen}
          setTeamToOpen={setTeamToOpen}
          teamBacks={teamBacks}
          teamGuards={teamGuards}
          terminalLists={terminalLists}
          language={language}
          t={t}
          onOpenIntegrations={onOpenIntegrations}
          onOpenWorkspaceSettings={onOpenWorkspaceSettings}
          onOpenAttention={(item) => void openAttention(item)}
          onClisChanged={onClisChanged}
          onLeaveTeams={() => leaveTeams(() => setTeamsHost(undefined))}
        />
        <section
          className={cn(
            "workspace-content relative min-h-0 min-w-0 flex-1 flex-col [&[hidden]]:hidden",
            teamsHost ? "hidden" : "flex",
          )}
          hidden={Boolean(teamsHost)}
          data-iori-layout-scope={scope}
          data-iori-current-worktree-path={target?.worktree.path}
        >
          <div
            className={cn(
              "flex shrink-0 flex-col empty:hidden",
              hasLauncher && "order-last",
            )}
          >
            {target && !isMobile && !sidebarOpen && (
              <div className="mx-3 shrink-0 empty:hidden">
                <HostDataNotices
                  notices={dataNotices.filter(
                    ({ source, phase }) =>
                      source === "folders" || phase === "revoked",
                  )}
                  t={t}
                />
              </div>
            )}
            {target && layoutError === "save" && (
              <WorkspaceInlineAlert>
                <p>
                  {t("Could not save this workspace layout. Retry saving.")}
                </p>
                <Button
                  variant="outline"
                  onClick={() => retryLayoutSave(scope)}
                  data-iori-action="workspace-layout-retry-save"
                >
                  {t("Retry saving")}
                </Button>
              </WorkspaceInlineAlert>
            )}
            {!shellPickerOpen && terminalAlert}
          </div>
          <WorkspaceViewServicesContext.Provider value={viewServices}>
            {isMobile &&
            (startingFromList || (!selectedTarget && openingNotification)) ? (
              <TerminalWaiting t={t} />
            ) : (
              <WorkspaceBody
                panels={workspaceState.layout?.panels}
                mobileUsage={mobileUsage}
                target={isMobile && listPicker ? undefined : target}
                readingPath={
                  isMobile && activeMobileTab
                    ? readingTabTarget(activeMobileTab, viewServices.worktrees)
                        .path
                    : undefined
                }
                scope={scope}
                isMobile={isMobile}
                sidebarHasFolders={sidebarFolders.length > 0}
                emptyHostReady={Boolean(
                  navigationHosts[0] &&
                  hasConfirmedFullHistory[navigationHosts[0].publicKey] &&
                  state.connectedHosts.includes(navigationHosts[0].publicKey),
                )}
                onAddFolder={hosts.length ? addFolder : onRegisterNewHost}
                layoutError={layoutError}
                layoutLoading={layoutLoading}
                layoutReady={layoutReady}
                pendingOpen={Boolean(boardToOpen)}
                tabs={displayTabs}
                activeMobileTab={activeMobileTab}
                openWorktrees={openWorktrees}
                dataNotices={dataNotices}
                mobileContext={{
                  lastTerminalId: workspaceState.lastTerminalId,
                  boardConversation:
                    workspaceState.views?.[
                      tabs.find((tab) => tab.kind === "board")?.id ?? ""
                    ],
                  tabHistory: tabVisitHistory,
                }}
                terminalLists={terminalLists}
                sessionsFor={sessionsForWorktree}
                numberedTitles={numberedTitlesByHost[currentHostKey]}
                attentionItems={
                  isMobile ? listAttention.unanswered : attentionItems
                }
                childrenByHost={childrenByHost}
                currentHostKey={currentHostKey}
                dockRoot={dockRoot}
                dockContext={dockContext}
                maximizedGroup={maximizedGroup}
                maximizedDockGroup={maximizedDockGroup}
                kindOfGroup={dock.kindOfGroup}
                t={t}
                startScreen={startScreen}
                renderAll={renderAll}
                onRetryLoadLayout={() =>
                  void loadTargetLayout(scope, selectedTarget, isMobile)
                }
                onDiscardLayout={() => discardLayout(scope)}
                onStopChild={(child) => void stopChild(currentHostKey, child)}
                onNewMobileTab={
                  mobileDisconnected
                    ? undefined
                    : () => {
                        dock.pendingPosition = undefined;
                        setShellPickerOpen(true);
                      }
                }
                onOpenView={openView}
                onOpenCiSection={(section) => {
                  if (target)
                    setCiToOpen({
                      hostKey: currentHostKey,
                      cwd: target.worktree.path,
                      section,
                    });
                }}
                onOpenTerminalSession={(terminal) => openTerminal(terminal)}
                onSearchTerminal={() => mobileTerminalSearch.current?.()}
                onCloseTab={(tabId) => handleCloseTab(tabId)}
                onDockReady={onDockReady}
                onCloseMaximize={closeMaximize}
                onBeginMaximizedResize={beginMaximizedResize}
              />
            )}
          </WorkspaceViewServicesContext.Provider>
        </section>
      </main>
      <WorkspaceDialogs
        terminalCloseDialog={
          <>
            {terminalClose.dialog}
            {terminalCloseAllDialog}
          </>
        }
        removalTarget={removalTarget}
        setRemovalTarget={setRemovalTarget}
        creationTarget={creationTarget}
        setCreationTarget={setCreationTarget}
        creationOpen={creationOpen}
        setCreationOpen={setCreationOpen}
        folderHostKey={folderHostKey}
        folderClis={folderHostKey === currentHostKey ? cliList.clis : undefined}
        setFolderHostKey={setFolderHostKey}
        shellPickerOpen={shellPickerOpen}
        setShellPickerOpen={closePicker}
        hosts={hosts}
        selectedTarget={selectedTarget}
        teamsHostRef={teamsHostRef}
        t={t}
        openTarget={openTarget}
        refreshHistory={refreshHistory}
        setVisitedTargets={setVisitedTargets}
        openTeams={openTeams}
        setTeamToOpen={setTeamToOpen}
        applyTerminalEventFor={applyTerminalEventFor}
        setAttentionToOpen={setAttentionToOpen}
        openAttention={openAttention}
        leaveTeams={leaveTeams}
        openFolder={openFolder}
        shellPickerAlert={terminalAlert}
        shellPickerContent={
          target && (
            <>
              <div className="min-w-0 wrap-anywhere">
                <h2 className="font-semibold">
                  {t("Start in {name}").replace("{name}", pickerStartName)}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {targetHostName} · {target.cwd}
                </p>
              </div>
              {layoutReady ? (
                launcher(false)
              ) : layoutError === "load" ? (
                <WorkspaceInlineAlert>
                  <p>{t("Could not restore this workspace layout.")}</p>
                  <Button
                    variant="outline"
                    onClick={() =>
                      void loadTargetLayout(scope, target, isMobile)
                    }
                  >
                    {t("Retry")}
                  </Button>
                </WorkspaceInlineAlert>
              ) : (
                <LauncherLoading
                  label={t("Loading")}
                  className="m-0 text-xs text-muted-foreground"
                />
              )}
            </>
          )
        }
      />
      {selectedTarget && quickOpenTransport && (
        <QuickOpenDialog
          open={quickOpen}
          onOpenChange={setQuickOpen}
          transport={quickOpenTransport}
          root={selectedTarget.cwd}
          locale={language}
          onSelect={(path) =>
            viewServices.openFile({
              absolutePath: `${selectedTarget.cwd.replace(/[\\/]+$/, "")}/${path}`,
              root: selectedTarget.cwd,
              path,
              displayPath: path,
            })
          }
        />
      )}
      <QuickOpenAllDialog
        dataNotices={dataNotices}
        open={quickOpenAll}
        onOpenChange={handleQuickOpenAllChange}
        isMobile={isMobile}
        t={t}
        now={quickOpenAllNow}
        query={quickOpenAllQuery}
        onQueryChange={setQuickOpenAllQuery}
        hasAnyEntries={quickOpenAllSnapshot.all.length > 0}
        toCheck={quickOpenAllSnapshot.toCheck}
        recent={quickOpenAllSnapshot.recent}
        filtered={
          quickOpenAllQuery.trim()
            ? [
                ...filterQuickOpenEntries(
                  quickOpenAllSnapshot.all,
                  quickOpenAllQuery,
                  quickOpenMru,
                ),
                ...quickOpenDestinations(
                  quickOpenAllQuery,
                  navigationHosts.map(
                    (host) => state.observedHosts[host.publicKey] ?? host,
                  ),
                  state.connectedHosts,
                  navigationFolders,
                  (key, path) =>
                    Boolean(issueRepositories[issueRepositoryKey(key, path)]),
                  t,
                ),
              ]
            : []
        }
        onSelect={handleSelectQuickOpenEntry}
        onAddFolder={() => addFolder()}
      />
    </RepeatedOutputContext.Provider>
  );
  return (
    <TeamSessions
      hosts={hosts}
      terminalLists={terminalLists}
      onHandedOff={applyHandoff}
      loadTerminals={loadTerminals}
      t={t}
      language={language}
      onInputPreferences={onInputPreferences}
      display={{ ...screenDisplay, inputPreferences }}
    >
      <SnippetActions.Provider value={snippets.actions}>
        <BrowserPreviewShares
          hosts={navigationHosts.map(
            (host) => state.observedHosts[host.publicKey] ?? host,
          )}
          connectedHosts={state.connectedHosts}
        >
          {content}
          {shareBar &&
            createPortal(
              <BrowserPreviewShareBar
                hosts={navigationHosts}
                numberedTitlesByHost={numberedTitlesByHost}
                mobile={isMobile}
                overlay={
                  isMobile &&
                  !listVisible &&
                  !teamsHost &&
                  activeMobileTab?.kind === "preview"
                }
                onPreview={openSharedPreview}
                onTerminal={({ hostKey, terminalId }) => {
                  const host = navigationHosts.find(
                    (item) => item.publicKey === hostKey,
                  );
                  const terminal = terminalLists[hostKey]?.terminals.find(
                    (item) => item.id === terminalId,
                  );
                  if (host && terminal) void openAttention({ host, terminal });
                }}
              />,
              shareBar,
            )}
        </BrowserPreviewShares>
      </SnippetActions.Provider>
      {snippets.target && (
        <SnippetsDialog
          hosts={snippetHosts(navigationHosts, state)}
          target={snippets.target}
          usage={snippetUsage ?? []}
          onUsageChange={onSnippetUsageChange}
          mobile={isMobile}
          t={t}
          onClose={snippets.close}
        />
      )}
    </TeamSessions>
  );
}

export function WorkspaceFrame(props: FrameProps) {
  const isMobile = useIsMobile();
  const [shareBar, setShareBar] = useState<HTMLDivElement | null>(null);
  const [usageHost, setUsageHost] = useState(props.state.host?.publicKey ?? "");
  const [statusCommands, setStatusCommands] =
    useState<WorkspaceStatusCommandsState>();
  const usage = useUsageStatus({
    hostKey: usageHost,
    connected: props.state.connectedHosts.includes(usageHost),
    revision: `${props.clisRevision}:${props.defaultShellChange?.revision ?? 0}:${props.state.connectedHosts.join(",")}`,
    language: props.language,
    mobile: isMobile,
  });
  const statusHosts = (props.state.initial?.hosts ?? []).map(
    (host) => props.state.observedHosts[host.publicKey] ?? host,
  );
  return (
    <TooltipProvider>
      <div
        className={cn(
          "workspace-app flex h-full flex-col overflow-hidden",
          hasWindowChrome && "relative",
        )}
        data-iori-view="workspace"
        data-iori-state={
          isMobile &&
          props.showConnection &&
          props.state.host &&
          props.state.connected
            ? "connected"
            : undefined
        }
      >
        {isMobile && <ConnectionNotice {...props} mobile />}
        <SidebarProvider
          className={cn(
            // eslint-disable-next-line shadcn/no-restyle -- SidebarResize and UsageStatus locate the workspace by this class.
            "workspace relative isolate h-0 min-h-0 flex-1 overflow-clip bg-sidebar",
            "[&_[data-slot=sidebar]]:relative [&_[data-slot=sidebar]]:h-full [&_[data-slot=sidebar]]:shrink-0",
            "[&_[data-slot=sidebar-gap]]:h-full",
            "[&_[data-slot=sidebar-container]]:absolute [&_[data-slot=sidebar-container]]:inset-y-0 [&_[data-slot=sidebar-container]]:h-full",
            "[&_[data-slot=sidebar-content]]:gap-0 [&_[data-slot=sidebar-menu]]:gap-0",
            "data-[sidebar-resizing]:[&_[data-slot=sidebar-gap]]:transition-none data-[sidebar-resizing]:[&_[data-slot=sidebar-container]]:transition-none",
          )}
          style={
            {
              "--sidebar-preferred-width": `${props.sidebarWidth / 16}rem`,
              "--sidebar-width":
                "clamp(15rem, var(--sidebar-preferred-width), 50vw)",
            } as CSSProperties
          }
        >
          <WorkspaceFrameInner
            {...props}
            shareBar={shareBar}
            mobileUsage={isMobile && usage}
            onUsageHostChange={setUsageHost}
            onStatusCommandsChange={setStatusCommands}
          />
        </SidebarProvider>
        {isMobile ? (
          <div className="shrink-0 empty:hidden" ref={setShareBar} />
        ) : (
          <div className="flex min-w-0 shrink-0 bg-sidebar [&>.status-bar]:flex-1 [&>.status-bar]:overflow-x-auto [&>.status-bar]:[scrollbar-width:none]">
            <div
              ref={setShareBar}
              className="w-fit min-w-0 max-w-13/20 shrink-0 empty:hidden"
            />
            <StatusBar
              {...props}
              usage={usage}
              accessory={
                <div className="ms-auto flex min-w-0 shrink-0 items-center gap-0.5 empty:hidden lg:gap-1">
                  {statusCommands && (
                    <WorkspaceCommandsPopover
                      commands={statusCommands.commands}
                      commandTerminals={statusCommands.commandTerminals}
                      assignedPort={statusCommands.assignedPort?.port}
                      onRunCommand={statusCommands.onRunCommand}
                      onRestartCommand={statusCommands.onRestartCommand}
                      onStopCommand={statusCommands.onStopCommand}
                      onShowTab={statusCommands.onShowTab}
                      onEditCommands={statusCommands.onEditCommands}
                      t={props.t}
                    />
                  )}
                  {native.canPortForward() && (
                    <PortForwardPopover
                      hosts={statusHosts}
                      connectedHosts={props.state.connectedHosts}
                      localHostKey={props.state.localHostKey}
                      assignedPort={statusCommands?.assignedPort}
                      t={props.t}
                    />
                  )}
                  {statusCommands && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          className="inline-flex"
                          tabIndex={statusCommands.openSnippets ? undefined : 0}
                        >
                          <Button
                            variant="ghost"
                            className="h-4.5 gap-1.5 rounded-sm px-1.5 text-[length:inherit] font-normal text-muted-foreground"
                            data-iori-action="open-snippets"
                            aria-description={
                              statusCommands.openSnippets
                                ? undefined
                                : props.t(
                                    "You can insert snippets when a Terminal is active.",
                                  )
                            }
                            disabled={!statusCommands.openSnippets}
                            onClick={statusCommands.openSnippets}
                          >
                            <Bookmark size={14} aria-hidden="true" />
                            {props.t("Snippets")}
                          </Button>
                        </span>
                      </TooltipTrigger>
                      {!statusCommands.openSnippets && (
                        <TooltipContent>
                          {props.t(
                            "You can insert snippets when a Terminal is active.",
                          )}
                        </TooltipContent>
                      )}
                    </Tooltip>
                  )}
                </div>
              }
            />
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
