import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type RefObject,
} from "react";
import { issueWorktreeName } from "@iori/protocol";
import type {
  ChildSummary,
  FolderHistoryItem,
  HostInfo,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import { mobileAttention } from "../mobile-attention.ts";
import { connection } from "../connection.ts";
import { webNotifications } from "../web-push.ts";
import type { LeaveGuard } from "../teams/TeamEditor.tsx";
import type { DropDirection } from "../DockLayout.tsx";
import { hostPathKey, samePath } from "../host-path.ts";
import { indexWorktrees, worktreesOf } from "../navigation/types.ts";
import { randomUuid } from "../random-uuid.ts";
import {
  useCliNotifications,
  WebNotifications,
  type NotificationPreferences,
} from "../notifications.ts";
import type { FilesFlush } from "../files/FilesPane.tsx";
import {
  basename,
  readingTabTarget,
  type CiOpenRequest,
  type DiffOpenRequest,
  type FileHistoryRequest,
  type FileOpenRequest,
  type FileOpenTarget,
  type GitOpenOptions,
  type GitOpenRequest,
  type WorkspaceSearchRequest,
  type WorkspaceTab,
  type WorkspaceTarget,
  type WorkspaceViewKind,
  type WorkspaceViewServices,
  type WorktreeChoice,
} from "../workspace-panel.tsx";
import {
  selectWorkspaceReadingWorktree,
  setWorkspaceViewState,
  type createWorkspaceStore,
} from "../workspace-state.ts";
import { queueTerminalInput } from "../terminal/terminal-input.ts";
import { resolveAgentTargets, resolveLaunchWorktree } from "./agent-targets.ts";
import { terminalWorkspacePath } from "./use-host-data.ts";
import type { useWorkspaceSelection } from "./use-workspace-navigation.ts";
import { scopeKey } from "./types.ts";
import type {
  AttentionRequest,
  ChildDisplayEntry,
  CreationTarget,
  TeamToOpen,
} from "./types.ts";

export function useWorkspaceRouting({
  hosts,
  showMissingWorkspace,
  connectedHosts,
  allFolders,
  sidebarFolders,
  terminalLists,
  readTerminals,
  resolveFolder,
  prefetchLayout,
  childrenByHost,
  childDisplay,
  notificationPreferences,
  cancelWorkspaceRestore,
  onOpenNotification,
  terminalToOpen,
  selectedTarget,
  scope,
  layoutLoading,
  loadedLayoutScope,
  layoutError,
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
  openLauncher,
  openTerminal,
  openTerminalInFolder,
  sendPathToTerminal,
  setTabVisitHistory,
  setTeamToOpen,
  setCreationTarget,
  setCreationOpen,
  openAttentionRef,
  startingAttentionRef,
  isPoppedOutTab,
  forwardOpenFile,
  forwardFileHistory,
  forwardOpenDiff,
  forwardOpenGit,
  forwardWorkspaceSearch,
  registerFilesFlush,
}: {
  hosts: HostInfo[];
  showMissingWorkspace: (name: string) => void;
  connectedHosts: string[];
  allFolders: { host: HostInfo; folder: FolderHistoryItem }[];
  sidebarFolders: { host: HostInfo; folder: FolderHistoryItem }[];
  terminalLists: Record<string, TerminalListResult>;
  readTerminals: (hostKey: string) => Promise<TerminalListResult | undefined>;
  resolveFolder: (
    hostKey: string,
    path: string,
  ) => Promise<FolderHistoryItem | undefined>;
  prefetchLayout: (scope: string) => void;
  childrenByHost: Record<string, ChildSummary[]>;
  childDisplay: Record<string, ChildDisplayEntry>;
  notificationPreferences?: NotificationPreferences;
  cancelWorkspaceRestore?: () => void;
  onOpenNotification: () => void;
  terminalToOpen?: { hostKey: string; terminalId: string; nonce: number };
  selectedTarget?: WorkspaceTarget;
  scope: string;
  layoutLoading: boolean;
  loadedLayoutScope: string;
  layoutError?: "load" | "save";
  teamsHostRef: RefObject<HostInfo | undefined>;
  workspace: ReturnType<typeof createWorkspaceStore>;
  closedPanels: RefObject<Set<string>>;
  backHandlers: RefObject<Map<string, () => boolean>>;
  t: (key: string) => string;
  leaveTeams: LeaveGuard;
  openTeams: (host: HostInfo, page?: "agents" | "teams") => void;
  openTarget: ReturnType<typeof useWorkspaceSelection>["openTarget"];
  leaveFiles: ReturnType<typeof useWorkspaceSelection>["leaveFiles"];
  addTab: (
    tab: WorkspaceTab,
    groupId?: string,
    direction?: DropDirection,
  ) => void;
  addPanel: (
    kind: Exclude<WorkspaceViewKind, "terminal">,
    groupId?: string,
    direction?: DropDirection,
  ) => string | undefined;
  activateTab: (id: string) => void;
  openLauncher: () => void;
  openTerminal: (
    summary: TerminalSummary,
    groupId?: string,
    direction?: DropDirection,
    launch?: { startTabId?: string },
  ) => void;
  openTerminalInFolder: (cwd: string) => void;
  sendPathToTerminal?: (absolutePath: string, worktreePath: string) => void;
  setTabVisitHistory: (
    update: string[] | ((current: string[]) => string[]),
  ) => void;
  setTeamToOpen: (value: TeamToOpen | undefined) => void;
  setCreationTarget: (target: CreationTarget | undefined) => void;
  setCreationOpen: (open: boolean) => void;
  openAttentionRef: MutableRefObject<
    (item?: AttentionRequest) => Promise<void>
  >;
  startingAttentionRef: MutableRefObject<AttentionRequest | undefined>;
  isPoppedOutTab?: (tabId?: string) => boolean;
  forwardOpenFile?: (
    tabId: string,
    file: FileOpenTarget,
    worktree?: WorktreeChoice,
  ) => void;
  forwardFileHistory?: (
    tabId: string,
    path: string,
    worktreePath: string,
  ) => void;
  forwardOpenDiff?: (
    tabId: string,
    path: string,
    worktreePath: string,
    baseBranch?: string,
  ) => void;
  forwardOpenGit?: (
    tabId: string,
    worktree: WorktreeChoice,
    options?: Omit<GitOpenOptions, "label">,
  ) => void;
  forwardWorkspaceSearch?: (tabId: string, folder?: string) => void;
  registerFilesFlush?: (panelId: string, flush: FilesFlush | undefined) => void;
}) {
  const [attentionToOpen, setAttentionToOpen] = useState<
    AttentionRequest & {
      notification?: {
        scope: string;
        signal: AbortSignal;
        activated?: boolean;
      };
    }
  >();
  const [openingTeam, setOpeningTeam] = useState<{
    hostKey: string;
    signal: AbortSignal;
  }>();
  startingAttentionRef.current = attentionToOpen;

  const [boardToOpen, setBoardToOpen] = useState<{
    hostKey: string;
    cwd: string;
    conversation: string;
  }>();
  const [branchToOpen, setBranchToOpen] = useState<{
    hostKey: string;
    parentCwd: string;
    cwd: string;
  }>();
  // Issues open in the layout of the repository's worktree shown, or else
  // of its main worktree.
  const [issuesToOpen, setIssuesToOpen] = useState<{
    hostKey: string;
    workspacePath: string;
  }>();
  // A sidebar PR/CI mark: the PR / CI View of that worktree, in its own layout.
  const [ciToOpen, setCiToOpen] = useState<{
    hostKey: string;
    cwd: string;
    section?: "ci" | "pr";
  }>();
  const [pendingStart, setPendingStart] = useState<string>();
  useEffect(() => {
    if (!pendingStart) return;
    if (pendingStart !== scope) {
      setPendingStart(undefined);
      return;
    }
    if (layoutLoading || loadedLayoutScope !== scope) return;
    setPendingStart(undefined);
    openLauncher();
  }, [pendingStart, scope, layoutLoading, loadedLayoutScope, openLauncher]);

  const [ciOpenRequest, setCiOpenRequest] = useState<CiOpenRequest>();
  const [fileHistoryRequest, setFileHistoryRequest] =
    useState<FileHistoryRequest>();
  const [diffOpenRequest, setDiffOpenRequest] = useState<DiffOpenRequest>();
  const [gitOpenRequest, setGitOpenRequest] = useState<GitOpenRequest>();
  // Worktrees opened by name, which the lists of children may not hold.
  const [openedWorktrees, setOpenedWorktrees] = useState<
    { scope: string; path: string; label?: string }[]
  >([]);
  const [fileOpenRequest, setFileOpenRequest] = useState<FileOpenRequest>();
  const [workspaceSearchRequest, setWorkspaceSearchRequest] =
    useState<WorkspaceSearchRequest>();

  const attentionItems = mobileAttention({
    hosts: hosts.filter((host) => connectedHosts.includes(host.publicKey)),
    worktrees: [],
    terminalLists,
    childrenByHost,
  });

  const { open: openNotification } = useContext(WebNotifications);
  const navigateNotification = (
    signal: AbortSignal | undefined,
    show: () => void,
  ) => {
    if (signal?.aborted) return;
    if (signal) webNotifications.advance(signal, "confirming");
    const cancel = signal ? () => webNotifications.finish(signal) : undefined;
    openNotification(() => {
      if (signal?.aborted) return;
      leaveTeams(() => {
        if (signal?.aborted) return;
        if (signal) webNotifications.advance(signal, "opening");
        onOpenNotification();
        show();
      }, cancel);
    }, cancel);
  };

  const latest = useRef({ terminalLists, childrenByHost });
  latest.current = { terminalLists, childrenByHost };
  const openAttention = async (
    item?: AttentionRequest,
    notification?: { signal?: AbortSignal; list: TerminalListResult },
  ): Promise<void> => {
    if (!item) return;
    if (!notification && teamsHostRef.current) {
      leaveTeams(() => {
        void openAttention(item);
      });
      return;
    }
    const hostKey = item.host.publicKey;
    if (item.blockedChild) {
      setTeamToOpen({
        hostKey,
        teamId: item.blockedChild.teamId,
        nonce: Date.now(),
      });
      openTeams(item.host, "teams");
      return;
    }
    const path = () =>
      terminalWorkspacePath(
        item.terminal,
        latest.current.childrenByHost[hostKey],
        notification?.list ?? latest.current.terminalLists[hostKey],
      );
    const layoutCwd = path();
    let folder = await resolveFolder(hostKey, layoutCwd);
    if (notification?.signal?.aborted) return;
    if (!samePath(layoutCwd, path())) return openAttention(item, notification);
    if (!folder) {
      const result = await connection.requestHost(
        item.host.publicKey,
        "folders.open",
        { path: layoutCwd },
        undefined,
        notification?.signal,
      );
      if (!result?.ok || notification?.signal?.aborted) return;
      if (!samePath(layoutCwd, path()))
        return openAttention(item, notification);
      folder = result.result.folder;
    }
    const worktree = worktreesOf(folder).find((wt) =>
      samePath(wt.path, layoutCwd),
    );
    const signal = notification?.signal;
    if (signal && (!worktree || worktree.removing || signal.aborted)) return;
    const destination =
      signal && worktree
        ? {
            signal,
            scope: scopeKey(hostKey, folder.workspacePath, worktree.path),
          }
        : undefined;
    if (destination) prefetchLayout(destination.scope);
    const show = () => {
      if (signal?.aborted) return;
      openTarget(item.host, folder, worktree, true, {
        signal,
        onCancel: signal ? () => webNotifications.finish(signal) : undefined,
        onOpen: () =>
          setAttentionToOpen(
            destination ? { ...item, notification: destination } : item,
          ),
      });
    };
    if (notification) navigateNotification(signal, show);
    else show();
  };
  openAttentionRef.current = openAttention;

  useEffect(() => {
    if (!terminalToOpen) return;
    const { hostKey, terminalId } = terminalToOpen;
    const host = connection
      .getSnapshot()
      .initial?.hosts.find((item) => item.publicKey === hostKey);
    if (!host) return;
    void readTerminals(hostKey)
      .then((list) => {
        const terminal = list?.terminals.find((item) => item.id === terminalId);
        if (terminal) void openAttentionRef.current({ host, terminal });
      })
      .catch(() => {});
  }, [openAttentionRef, terminalToOpen, readTerminals]);

  const { repeatedOutput, openingNotification } = useCliNotifications(
    hosts,
    terminalLists,
    childrenByHost,
    connectedHosts,
    allFolders,
    notificationPreferences,
    t,
    async (target, signal) => {
      const host = hosts.find((item) => item.publicKey === target.hostKey);
      if (!host || connection.isRevoked(target.hostKey)) return;
      if (signal) cancelWorkspaceRestore?.();
      // requestHost joins the Host's current connection attempt. A failed
      // attempt must release the launch screen even without a snapshot.
      if (target.teamId) {
        const teamId = target.teamId;
        const result = await connection.requestHost(
          target.hostKey,
          "teams.read",
          { teamId },
          undefined,
          signal,
        );
        if (!result?.ok || signal?.aborted) return;
        navigateNotification(signal, () => {
          if (signal) setOpeningTeam({ hostKey: host.publicKey, signal });
          setTeamToOpen({
            hostKey: host.publicKey,
            teamId,
            nonce: Date.now(),
          });
          openTeams(host, "teams");
        });
        return;
      }
      const list = await readTerminals(target.hostKey);
      if (!list || signal?.aborted) return;
      const terminal = list.terminals.find(
        (item) => item.id === target.terminalId,
      );
      if (terminal) await openAttention({ host, terminal }, { signal, list });
    },
  );

  useLayoutEffect(() => {
    if (!openingTeam) return;
    webNotifications.finish(
      openingTeam.signal,
      teamsHostRef.current?.publicKey === openingTeam.hostKey,
    );
    setOpeningTeam(undefined);
  }, [openingTeam, teamsHostRef]);

  useEffect(() => {
    if (!attentionToOpen) return;
    const { notification, host, terminal } = attentionToOpen;
    if (notification) {
      const { signal } = notification;
      const current = terminalLists[host.publicKey]?.terminals.find(
        (item) => item.id === terminal.id && !item.teamPreviousParent,
      );
      if (
        signal.aborted ||
        scope !== notification.scope ||
        selectedTarget?.host.publicKey !== host.publicKey ||
        connection.isRevoked(host.publicKey) ||
        !connectedHosts.includes(host.publicKey) ||
        !current ||
        (layoutError === "load" && !layoutLoading)
      ) {
        webNotifications.finish(signal);
        setAttentionToOpen(undefined);
        return;
      }
      if (layoutLoading || loadedLayoutScope !== scope) return;
      if (!notification.activated) {
        openTerminal(current);
        setAttentionToOpen({
          ...attentionToOpen,
          notification: { ...notification, activated: true },
        });
        return;
      }
      const { tabs, activeTabId } = workspace.getSnapshot();
      const selected = tabs.find((tab) => tab.id === activeTabId);
      webNotifications.finish(
        signal,
        selected?.target.host.publicKey === host.publicKey &&
          selected.terminalId === terminal.id,
      );
      setAttentionToOpen(undefined);
      return;
    }
    if (
      layoutLoading ||
      loadedLayoutScope !== scope ||
      selectedTarget?.host.publicKey !== attentionToOpen.host.publicKey ||
      !samePath(
        selectedTarget.cwd,
        terminalWorkspacePath(
          terminal,
          childrenByHost[host.publicKey],
          terminalLists[host.publicKey],
        ),
      )
    )
      return;
    openTerminal(
      attentionToOpen.terminal,
      undefined,
      undefined,
      attentionToOpen.started
        ? {
            startTabId: workspace
              .getSnapshot()
              .tabs.find((tab) => tab.kind === "start")?.id,
          }
        : undefined,
    );
    setAttentionToOpen(undefined);
  }, [
    attentionToOpen,
    openingNotification,
    connectedHosts,
    terminalLists,
    layoutError,
    layoutLoading,
    loadedLayoutScope,
    scope,
    selectedTarget,
    openTerminal,
    childrenByHost,
    workspace,
  ]);

  const selectReadingWorktree = useCallback(
    (tabId: string, path: string) => {
      workspace.update((current) =>
        selectWorkspaceReadingWorktree(current, tabId, path),
      );
    },
    [workspace],
  );

  /** The Git tab of the layout shown, while it is in another window. */
  const poppedOutGitTab = useCallback(() => {
    const tab = workspace
      .getSnapshot()
      .tabs.find((item) => item.kind === "git");
    return tab && isPoppedOutTab?.(tab.id) ? tab : undefined;
  }, [isPoppedOutTab, workspace]);

  /** Shows a worktree of the layout in its Git View, wherever that View is. */
  const openGit = useCallback(
    (cwd: string, options?: GitOpenOptions) => {
      const { label, ...shown } = options ?? {};
      const request = shown.scope || shown.commit ? shown : undefined;
      setOpenedWorktrees((current) => [
        ...current.filter(
          (item) => item.scope !== scope || !samePath(item.path, cwd),
        ),
        { scope, path: cwd, label },
      ]);
      const poppedOut = poppedOutGitTab();
      if (poppedOut) {
        forwardOpenGit?.(
          poppedOut.id,
          { path: cwd, primary: false, label: label ?? basename(cwd) },
          request,
        );
        return;
      }
      const tabId = addPanel("git");
      if (!tabId) return;
      selectReadingWorktree(tabId, cwd);
      if (request)
        setGitOpenRequest((current) => ({
          tabId,
          ...request,
          id: (current?.id ?? 0) + 1,
        }));
    },
    [addPanel, forwardOpenGit, poppedOutGitTab, scope, selectReadingWorktree],
  );

  useEffect(() => {
    if (
      !branchToOpen ||
      layoutLoading ||
      loadedLayoutScope !== scope ||
      selectedTarget?.host.publicKey !== branchToOpen.hostKey ||
      !samePath(selectedTarget.cwd, branchToOpen.parentCwd)
    )
      return;
    openGit(branchToOpen.cwd);
    setBranchToOpen(undefined);
  }, [
    branchToOpen,
    layoutLoading,
    loadedLayoutScope,
    scope,
    selectedTarget,
    openGit,
  ]);

  useEffect(() => {
    if (
      !ciToOpen ||
      layoutLoading ||
      loadedLayoutScope !== scope ||
      selectedTarget?.host.publicKey !== ciToOpen.hostKey ||
      !samePath(selectedTarget.cwd, ciToOpen.cwd)
    )
      return;
    const id = addPanel("ci");
    if (id) {
      selectReadingWorktree(id, ciToOpen.cwd);
      setCiOpenRequest((current) => ({
        tabId: id,
        section: ciToOpen.section ?? "ci",
        id: (current?.id ?? 0) + 1,
      }));
    }
    setCiToOpen(undefined);
  }, [
    ciToOpen,
    layoutLoading,
    loadedLayoutScope,
    scope,
    selectedTarget,
    addPanel,
    selectReadingWorktree,
  ]);

  useEffect(() => {
    if (!boardToOpen) return;
    if (
      selectedTarget?.host.publicKey !== boardToOpen.hostKey ||
      !samePath(selectedTarget.cwd, boardToOpen.cwd)
    ) {
      setBoardToOpen(undefined);
      return;
    }
    if (layoutLoading || loadedLayoutScope !== scope) return;
    const id = addPanel("board");
    if (id) {
      workspace.update((current) =>
        setWorkspaceViewState(current, id, boardToOpen.conversation),
      );
      // The restored active tab was not visited on this trip from the list.
      setTabVisitHistory([]);
    }
    setBoardToOpen(undefined);
  }, [
    boardToOpen,
    layoutLoading,
    loadedLayoutScope,
    scope,
    selectedTarget,
    addPanel,
    setTabVisitHistory,
    workspace,
  ]);

  useEffect(() => {
    if (!issuesToOpen) return;
    if (
      selectedTarget?.host.publicKey !== issuesToOpen.hostKey ||
      selectedTarget.folder.workspacePath !== issuesToOpen.workspacePath
    ) {
      setIssuesToOpen(undefined);
      return;
    }
    if (layoutLoading || loadedLayoutScope !== scope) return;
    setIssuesToOpen(undefined);
    addPanel("issues");
  }, [
    issuesToOpen,
    layoutLoading,
    loadedLayoutScope,
    scope,
    selectedTarget,
    addPanel,
  ]);

  // The worktrees of the opened folder as the sidebar knows them now.
  const targetFolder = selectedTarget
    ? (sidebarFolders.find(
        ({ host, folder }) =>
          host.publicKey === selectedTarget.host.publicKey &&
          folder.workspacePath === selectedTarget.folder.workspacePath,
      )?.folder ?? selectedTarget.folder)
    : undefined;

  const worktreesByHost = useMemo(
    () => indexWorktrees(allFolders),
    [allFolders],
  );
  const targetWorktrees = useMemo(() => {
    const own = targetFolder ? worktreesOf(targetFolder) : [];
    if (!selectedTarget) return [];
    const parent =
      own.find((worktree) => samePath(worktree.path, selectedTarget.cwd)) ??
      selectedTarget.worktree;
    const choices = new Map([
      [
        hostPathKey(selectedTarget.cwd),
        {
          path: selectedTarget.cwd,
          primary: parent.primary,
          createdAt: parent.createdAt,
          label: parent.branch ?? basename(selectedTarget.cwd),
        },
      ],
    ]);
    const children =
      childDisplay[selectedTarget.host.publicKey]?.displayed ?? [];
    for (const child of children) {
      const childPath = child.cwd;
      if (
        !childPath ||
        child.worktreeRemoved ||
        !samePath(selectedTarget.cwd, child.parentCwd) ||
        samePath(selectedTarget.cwd, childPath)
      )
        continue;
      const key = hostPathKey(childPath);
      const worktree =
        worktreesByHost[selectedTarget.host.publicKey]?.[key] ??
        own.find((item) => samePath(item.path, childPath));
      choices.set(key, {
        path: childPath,
        primary: false,
        createdAt: worktree?.createdAt,
        label: child.repositoryName
          ? `${child.repositoryName} › ${child.branch ?? basename(childPath)}`
          : (worktree?.branch ?? child.branch ?? basename(childPath)),
      });
    }
    for (const { path, label } of openedWorktrees.filter(
      (item) => item.scope === scope,
    )) {
      const key = hostPathKey(path);
      if (
        choices.has(key) ||
        children.some(
          (child) =>
            child.worktreeRemoved && child.cwd && samePath(child.cwd, path),
        )
      )
        continue;
      const worktree =
        worktreesByHost[selectedTarget.host.publicKey]?.[key] ??
        own.find((item) => samePath(item.path, path));
      choices.set(key, {
        path,
        primary: false,
        createdAt: worktree?.createdAt,
        label: label ?? worktree?.branch ?? basename(path),
      });
    }
    const primary = own.find((worktree) => worktree.primary);
    if (primary)
      choices.set(hostPathKey(primary.path), {
        path: primary.path,
        primary: true,
        createdAt: primary.createdAt,
        label: primary.branch ?? basename(primary.path),
      });
    return [...choices.values()];
  }, [
    targetFolder,
    selectedTarget,
    childDisplay,
    worktreesByHost,
    openedWorktrees,
    scope,
  ]);

  const agentTargets = useMemo(() => {
    if (!selectedTarget) return [];
    const hostKey = selectedTarget.host.publicKey;
    const terminals = terminalLists[hostKey]?.terminals ?? [];
    const childTerminalIds =
      childDisplay[hostKey]?.terminalIds ?? new Set<string>();
    const repoWorktrees = targetFolder
      ? worktreesOf(targetFolder)
      : [selectedTarget.worktree];
    return resolveAgentTargets({
      selectedCwd: selectedTarget.cwd,
      workspacePath: selectedTarget.folder.workspacePath,
      terminals,
      childTerminalIds,
      repoWorktrees,
      lastTerminalId: workspace.getSnapshot().lastTerminalId,
    });
  }, [selectedTarget, terminalLists, childDisplay, targetFolder, workspace]);

  const sendTextToTerminal = useCallback(
    (text: string, terminalId?: string): boolean => {
      if (!selectedTarget || !text) return false;
      const hostKey = selectedTarget.host.publicKey;
      // A named Terminal may come from an earlier list than agentTargets, such
      // as the one the other window shows.
      const chosen = terminalId || agentTargets[0]?.terminalId;
      if (!chosen) return false;
      const childTerminalIds =
        childDisplay[hostKey]?.terminalIds ?? new Set<string>();
      const summary = terminalLists[hostKey]?.terminals.find(
        (terminal) =>
          terminal.id === chosen &&
          !terminal.teamChild &&
          !childTerminalIds.has(terminal.id),
      );
      if (!summary) return false;
      const sent = queueTerminalInput(summary.id, text, { paste: true });
      if (!sent) return false;
      if (samePath(summary.worktreePath ?? summary.cwd, selectedTarget.cwd)) {
        openTerminal(summary);
      } else {
        void openAttentionRef.current({
          host: selectedTarget.host,
          terminal: summary,
        });
      }
      return true;
    },
    [
      agentTargets,
      childDisplay,
      openAttentionRef,
      openTerminal,
      selectedTarget,
      terminalLists,
    ],
  );

  const selectFilesWorktree = useCallback(
    (tabId: string, path: string, onOpen?: () => void) => {
      const tab = workspace
        .getSnapshot()
        .tabs.find((item) => item.id === tabId);
      const open = () => {
        selectReadingWorktree(tabId, path);
        onOpen?.();
      };
      if (
        tab?.kind === "files" &&
        !samePath(readingTabTarget(tab, targetWorktrees).path, path)
      )
        leaveFiles(open, { tabId });
      else open();
    },
    [leaveFiles, selectReadingWorktree, targetWorktrees, workspace],
  );

  const viewServices = useMemo<WorkspaceViewServices>(
    () => ({
      openFile: (file, standalone) => {
        if (!selectedTarget) return;
        const isDirectory = file.kind === "directory";
        const target: FileOpenTarget = isDirectory
          ? { path: "", kind: "directory" }
          : {
              path: file.path,
              kind: "file",
              line: file.line,
              endLine: file.endLine,
              column: file.column,
            };
        const normalize = (path: string) =>
          path.replaceAll("\\", "/").replace(/\/$/, "");
        const absolute = normalize(file.absolutePath);
        const absoluteKey = hostPathKey(absolute);
        const worktree = standalone
          ? undefined
          : [...targetWorktrees]
              .sort((a, b) => b.path.length - a.path.length)
              .find((item) => {
                const itemKey = hostPathKey(item.path);
                return isDirectory
                  ? absoluteKey === itemKey ||
                      absoluteKey.startsWith(`${itemKey}/`)
                  : absoluteKey.startsWith(`${itemKey}/`);
              });
        if (worktree) {
          target.path =
            absoluteKey === hostPathKey(worktree.path)
              ? ""
              : absolute.slice(normalize(worktree.path).length + 1);
          const existingFiles = workspace
            .getSnapshot()
            .tabs.find((tab) => tab.kind === "files");
          if (existingFiles && isPoppedOutTab?.(existingFiles.id)) {
            forwardOpenFile?.(existingFiles.id, target, worktree);
            return;
          }
          const targetTabId = addPanel("files");
          if (!targetTabId) return;
          selectFilesWorktree(targetTabId, worktree.path, () =>
            setFileOpenRequest((current) => ({
              tabId: targetTabId,
              ...target,
              id: Math.max(Date.now(), (current?.id ?? 0) + 1),
            })),
          );
        } else {
          const existing = workspace
            .getSnapshot()
            .tabs.find(
              (tab) =>
                tab.kind === "file" &&
                tab.file &&
                (tab.file.kind === "directory") === isDirectory &&
                samePath(tab.file.absolutePath, file.absolutePath),
            );
          if (existing && isPoppedOutTab?.(existing.id)) {
            forwardOpenFile?.(existing.id, target);
            return;
          }
          const targetTabId = existing?.id ?? `file:${randomUuid()}`;
          if (existing) activateTab(targetTabId);
          else
            addTab({
              id: targetTabId,
              kind: "file",
              title: isDirectory
                ? basename(file.absolutePath)
                : basename(file.path),
              file,
              target: selectedTarget,
            });
          if (!isDirectory)
            setFileOpenRequest((current) => ({
              tabId: targetTabId,
              ...target,
              id: Math.max(Date.now(), (current?.id ?? 0) + 1),
            }));
        }
      },
      fileOpenRequest,
      fileOpened: (id) =>
        setFileOpenRequest((value) => (value?.id === id ? undefined : value)),
      viewState: (key) => workspace.getSnapshot().views?.[key],
      setViewState: (key, state) => {
        if (
          [...closedPanels.current].some(
            (panel) => key === panel || key.startsWith(`${panel}:reading:`),
          )
        )
          return;
        workspace.update((current) =>
          setWorkspaceViewState(current, key, state),
        );
      },
      setBackHandler: (key, handler) => {
        if (handler) backHandlers.current.set(key, handler);
        else backHandlers.current.delete(key);
      },
      openFileHistory: (path, worktreePath) => {
        const poppedOut = poppedOutGitTab();
        if (poppedOut) {
          forwardFileHistory?.(poppedOut.id, path, worktreePath);
          return;
        }
        const tabId = addPanel("git");
        if (tabId) {
          selectReadingWorktree(tabId, worktreePath);
          setFileHistoryRequest((current) => ({
            tabId,
            path,
            id: (current?.id ?? 0) + 1,
          }));
        }
      },
      fileHistoryRequest,
      fileHistoryShown: (id) =>
        setFileHistoryRequest((current) =>
          current?.id === id ? undefined : current,
        ),
      openDiff: (path, worktreePath, baseBranch) => {
        const poppedOut = poppedOutGitTab();
        if (poppedOut) {
          forwardOpenDiff?.(poppedOut.id, path, worktreePath, baseBranch);
          return;
        }
        const tabId = addPanel("git");
        if (tabId) {
          selectReadingWorktree(tabId, worktreePath);
          setDiffOpenRequest((current) => ({
            tabId,
            path,
            ...(baseBranch ? { baseBranch } : {}),
            id: (current?.id ?? 0) + 1,
          }));
        }
      },
      diffOpenRequest,
      diffOpened: (id) =>
        setDiffOpenRequest((current) =>
          current?.id === id ? undefined : current,
        ),
      gitOpenRequest,
      gitOpened: (id) =>
        setGitOpenRequest((current) =>
          current?.id === id ? undefined : current,
        ),
      sendPathToTerminal,
      agentTargets,
      sendTextToTerminal:
        agentTargets.length > 0 ? sendTextToTerminal : undefined,
      openPr: (path) => {
        const tabId = addPanel("ci");
        if (tabId) {
          selectReadingWorktree(tabId, path);
          setCiOpenRequest((current) => ({
            tabId,
            section: "pr",
            id: (current?.id ?? 0) + 1,
          }));
        }
      },
      launchCli: (path) => {
        if (!selectedTarget) return;
        if (samePath(selectedTarget.worktree.path, path)) {
          openLauncher();
          return;
        }
        const { host } = selectedTarget;
        const target = resolveLaunchWorktree(allFolders, host.publicKey, path);
        if (!target) return showMissingWorkspace(basename(path));
        const { folder, worktree } = target;
        openTarget(host, folder, worktree, true, {
          onOpen: () =>
            setPendingStart(
              scopeKey(host.publicKey, folder.workspacePath, worktree.path),
            ),
        });
      },
      openTerminalInFolder,
      worktrees: targetWorktrees,
      selectWorktree: selectFilesWorktree,
      ciOpenRequest,
      ciOpenShown: (id) =>
        setCiOpenRequest((current) =>
          current?.id === id ? undefined : current,
        ),
      workspaceSearchRequest,
      workspaceSearchShown: (id) =>
        setWorkspaceSearchRequest((current) =>
          current?.id === id ? undefined : current,
        ),
      // The repository's worktree screen with the Issue's values; nothing
      // starts until the user creates or starts here (forge.md).
      startIssue: ({ host, folder }, { number, title }) => {
        setCreationTarget({
          host,
          folder,
          prefill: {
            id: Date.now(),
            name: issueWorktreeName(number, title),
            instruction: t(
              "Work on Issue #{number}. Read its body and comments with `iori issue show {number}`.",
            ).replaceAll("{number}", String(number)),
            issue: { number, title },
          },
        });
        setCreationOpen(true);
      },
      registerFilesFlush,
    }),
    [
      addPanel,
      addTab,
      activateTab,
      backHandlers,
      closedPanels,
      selectedTarget,
      fileOpenRequest,
      fileHistoryRequest,
      diffOpenRequest,
      gitOpenRequest,
      forwardOpenFile,
      forwardFileHistory,
      forwardOpenDiff,
      poppedOutGitTab,
      isPoppedOutTab,
      registerFilesFlush,
      sendPathToTerminal,
      agentTargets,
      sendTextToTerminal,
      openLauncher,
      openTarget,
      allFolders,
      showMissingWorkspace,
      openTerminalInFolder,
      targetWorktrees,
      selectReadingWorktree,
      selectFilesWorktree,
      ciOpenRequest,
      workspaceSearchRequest,
      setCreationTarget,
      setCreationOpen,
      t,
      workspace,
    ],
  );

  const hasPendingTransition = Boolean(
    layoutLoading ||
    loadedLayoutScope !== scope ||
    attentionToOpen ||
    pendingStart ||
    branchToOpen ||
    ciToOpen ||
    boardToOpen ||
    issuesToOpen,
  );

  return {
    repeatedOutput,
    openingNotification,
    attentionItems,
    attentionToOpen,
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
    openWorkspaceSearch: useCallback(
      (folder?: string) => {
        const existingFiles = workspace
          .getSnapshot()
          .tabs.find((tab) => tab.kind === "files");
        if (existingFiles && isPoppedOutTab?.(existingFiles.id)) {
          forwardWorkspaceSearch?.(existingFiles.id, folder);
          return;
        }
        const tabId = addPanel("files");
        if (tabId) {
          setWorkspaceSearchRequest((current) => ({
            tabId,
            folder,
            id: (current?.id ?? 0) + 1,
          }));
        }
      },
      [addPanel, forwardWorkspaceSearch, isPoppedOutTab, workspace],
    ),
    targetFolder,
    worktreesByHost,
    openGit,
    viewServices,
    hasPendingTransition,
  };
}
