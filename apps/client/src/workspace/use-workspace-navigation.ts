import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { FolderHistoryItem, HostInfo, Worktree } from "@iori/protocol";
import { connection } from "../connection.ts";
import { useWebBackDepth } from "../hooks/use-web-back.ts";
import { native } from "../native.ts";
import { webNotifications } from "../web-push.ts";
import type { LeaveGuard } from "../teams/TeamEditor.tsx";
import type { createWorkspaceDockAdapter } from "../workspace-dock-adapter.ts";
import type { WorkspaceTab, WorkspaceTarget } from "../workspace-panel.tsx";
import {
  selectWorkspaceTab,
  type createWorkspaceStore,
} from "../workspace-state.ts";
import {
  locallyRemoving,
  type useWorktreeRemovalFlow,
} from "../worktree-removal-flow.ts";
import {
  activeDockGroup,
  activeDockPanelId,
  type DockGroup,
} from "./dock-adapter.ts";
import {
  scopeKey,
  type LastWorkspaceTarget,
  type TeamToOpen,
} from "./types.ts";

export function useWorkspaceSelection({
  onBackToList,
  isMobile,
  onLastWorkspaceTargetChange,
  workspace,
  setTeamToOpen,
}: {
  onBackToList: () => void;
  isMobile: boolean;
  onLastWorkspaceTargetChange: (target: LastWorkspaceTarget) => void;
  workspace: ReturnType<typeof createWorkspaceStore>;
  setTeamToOpen: (value: TeamToOpen | undefined) => void;
}) {
  const [teamsHost, setTeamsHost] = useState<HostInfo>();
  const [openedTeams, setOpenedTeams] = useState<HostInfo[]>([]);
  const [teamsInitialPage, setTeamsInitialPage] = useState<
    "agents" | "teams"
  >();
  const [teamsEntry, setTeamsEntry] = useState(0);
  const teamBacks = useRef(new Map<string, () => boolean>());
  const teamGuards = useRef(new Map<string, LeaveGuard>());
  const fileGuards = useRef(
    new Map<string, { tabId: string; guard: LeaveGuard }>(),
  );
  const teamsHostRef = useRef(teamsHost);
  teamsHostRef.current = teamsHost;

  const [selectedTarget, setSelectedTarget] = useState<WorkspaceTarget>();
  const currentTarget = useRef(selectedTarget);
  currentTarget.current = selectedTarget;
  const [visitedTargets, setVisitedTargets] = useState<WorkspaceTarget[]>([]);
  const shownMobileTarget = useRef<WorkspaceTarget | undefined>(undefined);
  const [tabVisitHistories, setTabVisitHistories] = useState<
    Record<string, string[]>
  >({});
  const shownMobileTab = useRef<{ scope: string; id: string } | undefined>(
    undefined,
  );

  const leaveTeams = useCallback<LeaveGuard>((action, onCancel) => {
    const guard =
      teamsHostRef.current &&
      teamGuards.current.get(teamsHostRef.current.publicKey);
    const leave = () => {
      teamsHostRef.current = undefined;
      setTeamsHost(undefined);
      action();
    };
    if (guard) guard(leave, onCancel);
    else leave();
  }, []);

  const openTeams = useCallback(
    (host: HostInfo, page?: "agents" | "teams") => {
      leaveTeams(() => {
        setTeamsInitialPage(page);
        setTeamsEntry((value) => value + 1);
        if (page === "agents") setTeamToOpen(undefined);
        setOpenedTeams((current) =>
          current.some((item) => item.publicKey === host.publicKey)
            ? current
            : [...current, host],
        );
        setTeamsHost(host);
      });
    },
    [leaveTeams, setTeamToOpen],
  );

  useEffect(() => {
    if (isMobile && teamsHost) return;
    const previous = shownMobileTarget.current;
    shownMobileTarget.current = selectedTarget;
    if (
      isMobile &&
      previous &&
      selectedTarget &&
      scopeKey(
        previous.host.publicKey,
        previous.folder.workspacePath,
        previous.worktree.path,
      ) !==
        scopeKey(
          selectedTarget.host.publicKey,
          selectedTarget.folder.workspacePath,
          selectedTarget.worktree.path,
        )
    )
      setVisitedTargets((stack) => [...stack, previous]);
  }, [isMobile, selectedTarget, teamsHost]);

  // Changing the layout unmounts even hidden editors. Closing a panel or
  // switching the Files worktree only affects the corresponding editors.
  const leaveFiles = useCallback(
    (
      action: () => void,
      {
        tabId,
        panelId,
        onCancel,
      }: { tabId?: string; panelId?: string; onCancel?: () => void } = {},
    ) => {
      const { activeTabId } = workspace.getSnapshot();
      const pending = [...fileGuards.current]
        .filter(
          ([id, entry]) =>
            (!panelId || panelId === id) && (!tabId || tabId === entry.tabId),
        )
        .sort(
          ([, a], [, b]) =>
            Number(b.tabId === activeTabId) - Number(a.tabId === activeTabId),
        );
      const next = () => {
        const entry = pending.shift();
        if (!entry) return action();
        const [, file] = entry;
        file.guard(next, () => {
          workspace.update((current) =>
            selectWorkspaceTab(current, file.tabId),
          );
          onCancel?.();
        });
      };
      next();
    },
    [workspace],
  );

  const openTarget = useCallback(
    (
      host: HostInfo,
      folder: FolderHistoryItem,
      worktree?: Worktree,
      rememberPrevious = true,
      options?: {
        onOpen?: () => void;
        onCancel?: () => void;
        signal?: AbortSignal;
      },
    ): void => {
      if (teamsHostRef.current && rememberPrevious) {
        leaveTeams(
          () => openTarget(host, folder, worktree, rememberPrevious, options),
          options?.onCancel,
        );
        return;
      }
      const primary = folder.worktrees?.find((item) => item.primary);
      const selectedWorktree = worktree ??
        primary ?? { path: folder.path, detached: false, primary: true };
      const target: WorkspaceTarget = {
        host,
        folder,
        folderPath:
          folder.kind === "git" && worktree && worktree.path !== primary?.path
            ? worktree.path
            : folder.path,
        worktree: selectedWorktree,
        cwd: folder.kind === "git" ? selectedWorktree.path : folder.path,
      };
      const previous = currentTarget.current;
      const switching =
        previous &&
        scopeKey(
          previous.host.publicKey,
          previous.folder.workspacePath,
          previous.worktree.path,
        ) !==
          scopeKey(host.publicKey, folder.workspacePath, selectedWorktree.path);
      const open = () => {
        if (options?.signal?.aborted) return;
        if (!isMobile && rememberPrevious && switching)
          setVisitedTargets((stack) => [...stack, previous]);
        if (!rememberPrevious) shownMobileTarget.current = target;
        setSelectedTarget(target);
        onLastWorkspaceTargetChange({
          hostKey: host.publicKey,
          workspacePath: folder.workspacePath,
          folderPath: target.folderPath,
          worktreePath: selectedWorktree.path,
        });
        void connection.selectHost(host.publicKey);
        options?.onOpen?.();
      };
      if (switching) leaveFiles(open, { onCancel: options?.onCancel });
      else open();
    },
    [isMobile, leaveTeams, leaveFiles, onLastWorkspaceTargetChange],
  );

  const backToList = useCallback(() => {
    leaveFiles(() => {
      onBackToList();
      // A new trip from the list must not inherit visits from any worktree.
      shownMobileTarget.current = undefined;
      shownMobileTab.current = undefined;
      setVisitedTargets([]);
      setTabVisitHistories({});
      setSelectedTarget(undefined);
    });
    return Boolean(selectedTarget);
  }, [leaveFiles, onBackToList, selectedTarget]);

  const scope = selectedTarget
    ? scopeKey(
        selectedTarget.host.publicKey,
        selectedTarget.folder.workspacePath,
        selectedTarget.worktree.path,
      )
    : "";

  const tabVisitHistory = tabVisitHistories[scope] ?? [];
  const setTabVisitHistory = useCallback(
    (update: string[] | ((current: string[]) => string[])) => {
      setTabVisitHistories((current) => ({
        ...current,
        [scope]:
          typeof update === "function" ? update(current[scope] ?? []) : update,
      }));
    },
    [scope],
  );

  const activateTab = useCallback(
    (id: string) => {
      // A restored layout may have a different tab selected. Only the tab
      // actually shown in this worktree can precede the newly opened one.
      const previous = isMobile
        ? shownMobileTab.current?.scope === scope
          ? shownMobileTab.current.id
          : undefined
        : workspace.getSnapshot().activeTabId;
      if (previous && previous !== id)
        setTabVisitHistory((current) => [...current, previous]);
      workspace.update((current) => selectWorkspaceTab(current, id));
    },
    [isMobile, scope, setTabVisitHistory, workspace],
  );

  return {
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
    setSelectedTarget,
    scope,
    visitedTargets,
    setVisitedTargets,
    tabVisitHistory,
    setTabVisitHistory,
    shownMobileTab,
    openTarget,
    backToList,
    activateTab,
  };
}

export function useWorkspaceRestoreAndRemoval({
  hosts,
  histories,
  removalState,
  isMobile,
  selectedTarget,
  lastWorkspaceTarget,
  openTarget,
}: {
  hosts: HostInfo[];
  histories: Record<string, FolderHistoryItem[]>;
  removalState: ReturnType<typeof useWorktreeRemovalFlow>;
  isMobile: boolean;
  selectedTarget?: WorkspaceTarget;
  lastWorkspaceTarget?: LastWorkspaceTarget;
  openTarget: ReturnType<typeof useWorkspaceSelection>["openTarget"];
}) {
  const restoredTargetKey = useRef("");
  const openingNotification = webNotifications.pending();

  useEffect(() => {
    if (!selectedTarget) return;
    const { host, folder, worktree } = selectedTarget;
    const currentFolder = (histories[host.publicKey] ?? []).find(
      (item) => item.workspacePath === folder.workspacePath,
    );
    const removing =
      locallyRemoving(removalState, host.publicKey, worktree.path) ||
      currentFolder?.worktrees?.some(
        (item) => item.path === worktree.path && item.removing,
      );
    if (!removing) return;
    openTarget(
      host,
      currentFolder ?? folder,
      (currentFolder ?? folder).worktrees?.find((item) => item.primary),
      false,
    );
  }, [histories, removalState, selectedTarget, openTarget]);

  // The desktop preference is independent of a mobile browser tab's session.
  useEffect(() => {
    if (
      openingNotification ||
      isMobile ||
      selectedTarget ||
      !lastWorkspaceTarget
    )
      return;
    const { hostKey, workspacePath, folderPath, worktreePath } =
      lastWorkspaceTarget;
    if (
      !hostKey ||
      !workspacePath ||
      !folderPath ||
      !worktreePath ||
      !histories[hostKey]
    )
      return;
    const restoreKey = scopeKey(hostKey, workspacePath, worktreePath);
    if (restoredTargetKey.current === restoreKey) return;
    const host = hosts.find((item) => item.publicKey === hostKey);
    const folder =
      (histories[hostKey] ?? []).find(
        (item) =>
          item.path === folderPath && item.workspacePath === workspacePath,
      ) ??
      (histories[hostKey] ?? []).find(
        (item) => item.workspacePath === workspacePath,
      );
    if (!host || !folder) return;
    const worktree =
      folder.kind === "git"
        ? folder.worktrees?.find((item) => item.path === worktreePath)
        : folder.path === worktreePath
          ? { path: folder.path, detached: false, primary: true }
          : undefined;
    if (worktree) {
      restoredTargetKey.current = restoreKey;
      openTarget(host, folder, worktree, false);
    }
  }, [
    histories,
    hosts,
    isMobile,
    lastWorkspaceTarget,
    openingNotification,
    openTarget,
    selectedTarget,
  ]);
}

export function useWorkspaceBackAndShortcuts({
  isMobile,
  scope,
  tabs,
  activeTabId,
  workspace,
  dock,
  folderHostKey,
  setFolderHostKey,
  shellPickerOpen,
  setShellPickerOpen,
  quickOpen,
  setQuickOpen,
  canQuickOpen,
  openSnippets,
  quickOpenAll,
  setQuickOpenAll,
  onWorkspaceSearch,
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
  onBackHandler,
  shownMobileTab,
  hasPendingTransition,
  requestTabFocus,
}: {
  isMobile: boolean;
  scope: string;
  tabs: WorkspaceTab[];
  activeTabId: string;
  workspace: ReturnType<typeof createWorkspaceStore>;
  dock: ReturnType<typeof createWorkspaceDockAdapter>;
  folderHostKey?: string;
  setFolderHostKey: (key?: string) => void;
  shellPickerOpen: boolean;
  setShellPickerOpen: (open: boolean) => void;
  quickOpen: boolean;
  setQuickOpen: (open: boolean) => void;
  canQuickOpen: boolean;
  openSnippets?: () => void;
  quickOpenAll: boolean;
  setQuickOpenAll: (open: boolean) => void;
  onWorkspaceSearch?: () => void;
  maximizedGroup?: string;
  closeMaximize: () => void;
  toggleMaximize: (group: DockGroup) => void;
  teamsHost?: HostInfo;
  setTeamsHost: (host?: HostInfo) => void;
  teamBacks: RefObject<Map<string, () => boolean>>;
  leaveTeams: (action: () => void) => void;
  backHandlers: RefObject<Map<string, () => boolean>>;
  tabVisitHistory: string[];
  setTabVisitHistory: (
    update: string[] | ((current: string[]) => string[]),
  ) => void;
  visitedTargets: WorkspaceTarget[];
  setVisitedTargets: (
    update:
      WorkspaceTarget[] | ((current: WorkspaceTarget[]) => WorkspaceTarget[]),
  ) => void;
  openTarget: ReturnType<typeof useWorkspaceSelection>["openTarget"];
  backToList: () => boolean;
  onBackHandler: (handler: () => boolean) => void;
  shownMobileTab: RefObject<{ scope: string; id: string } | undefined>;
  hasPendingTransition: boolean;
  requestTabFocus: (tabId: string) => void;
}) {
  const keySequence = useRef(false);
  // Each Back skips closed tabs and consecutive visits to the displayed tab.
  // The detail views and Radix layers contribute their own history entries.
  let depth = Number(Boolean(teamsHost));
  if (native.isWebRuntime && isMobile && scope) {
    depth += 1 + visitedTargets.length;
    const openTabs = new Set(tabs.map((tab) => tab.id));
    let shown = activeTabId;
    for (let index = tabVisitHistory.length - 1; index >= 0; index--) {
      const id = tabVisitHistory[index];
      if (id && id !== shown && openTabs.has(id)) {
        depth++;
        shown = id;
      }
    }
  }
  useWebBackDepth(depth);

  useEffect(() => {
    if (!isMobile || !scope) {
      shownMobileTab.current = undefined;
      return;
    }
    if (teamsHost || hasPendingTransition) return;
    const id = tabs.find((tab) => tab.id === activeTabId)?.id ?? tabs[0]?.id;
    shownMobileTab.current = id ? { scope, id } : undefined;
  }, [
    isMobile,
    scope,
    teamsHost,
    hasPendingTransition,
    tabs,
    activeTabId,
    shownMobileTab,
  ]);

  const handleBack = useCallback(() => {
    if (folderHostKey) {
      setFolderHostKey(undefined);
      return true;
    }
    if (shellPickerOpen) {
      setShellPickerOpen(false);
      return true;
    }
    if (quickOpen) {
      setQuickOpen(false);
      return true;
    }
    if (quickOpenAll) {
      setQuickOpenAll(false);
      return true;
    }
    if (maximizedGroup) {
      closeMaximize();
      return true;
    }
    if (teamsHost) {
      if (isMobile && teamBacks.current.get(teamsHost.publicKey)?.())
        return true;
      leaveTeams(() => setTeamsHost(undefined));
      return true;
    }
    // Inside the shown View first: a detail goes back to its list.
    const shownPanel = isMobile
      ? workspace.getSnapshot().activeTabId ||
        workspace.getSnapshot().tabs[0]?.id
      : activeDockPanelId(dock.api);
    if (shownPanel && backHandlers.current.get(shownPanel)?.()) return true;
    // After the shown tab closes, the tab shown in its place can still be in
    // the history; going back skips it so every press moves somewhere.
    const previousTab = [...tabVisitHistory]
      .reverse()
      .find(
        (id) =>
          id !== workspace.getSnapshot().activeTabId &&
          tabs.some((tab) => tab.id === id),
      );
    if (previousTab) {
      setTabVisitHistory((current) =>
        current.slice(0, current.lastIndexOf(previousTab)),
      );
      workspace.update((current) => selectWorkspaceTab(current, previousTab));
      dock.select(previousTab);
      requestTabFocus(previousTab);
      return true;
    }
    const previous = visitedTargets.at(-1);
    if (previous) {
      openTarget(previous.host, previous.folder, previous.worktree, false, {
        onOpen: () => setVisitedTargets((current) => current.slice(0, -1)),
      });
      return true;
    }
    // Mobile came to the worktree from its first screen.
    return isMobile ? backToList() : false;
  }, [
    backHandlers,
    closeMaximize,
    dock,
    folderHostKey,
    backToList,
    isMobile,
    leaveTeams,
    maximizedGroup,
    openTarget,
    setFolderHostKey,
    setShellPickerOpen,
    setTabVisitHistory,
    setTeamsHost,
    setVisitedTargets,
    shellPickerOpen,
    quickOpen,
    setQuickOpen,
    quickOpenAll,
    setQuickOpenAll,
    requestTabFocus,
    tabVisitHistory,
    tabs,
    teamBacks,
    teamsHost,
    visitedTargets,
    workspace,
  ]);
  useEffect(() => onBackHandler(handleBack), [handleBack, onBackHandler]);

  useEffect(() => {
    const captureKeydown = (event: KeyboardEvent) => {
      const snippets = event.key.toLowerCase() === "e" && openSnippets;
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey &&
        (event.key.toLowerCase() === "k" || snippets) &&
        !event.isComposing &&
        event.keyCode !== 229
      ) {
        const openLayer = document.querySelector(
          '[data-state="open"][role="dialog"], [data-state="open"][role="alertdialog"]',
        );
        if (
          openLayer &&
          (snippets ||
            !openLayer.querySelector('[data-iori-view="quick-open-all"]'))
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        keySequence.current = false;
        if (snippets) snippets();
        else setQuickOpenAll(true);
      }
    };
    window.addEventListener("keydown", captureKeydown, true);
    return () => window.removeEventListener("keydown", captureKeydown, true);
  }, [setQuickOpenAll, openSnippets]);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        // The terminal's search field can unmount while handling Escape.
        event
          .composedPath()
          .some(
            (node) =>
              node instanceof HTMLElement &&
              node.dataset.ioriView === "terminal",
          )
      ) {
        keySequence.current = false;
        return;
      }
      const key = event.key.toLowerCase();
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        key === "p" &&
        canQuickOpen &&
        !event.isComposing
      ) {
        event.preventDefault();
        setQuickOpen(true);
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey &&
        key === "f" &&
        canQuickOpen &&
        onWorkspaceSearch &&
        !event.isComposing
      ) {
        event.preventDefault();
        onWorkspaceSearch();
        return;
      }
      if (key === "escape" && maximizedGroup && !event.isComposing) {
        event.preventDefault();
        closeMaximize();
        return;
      }
      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey &&
        key === "k"
      ) {
        keySequence.current = true;
        event.preventDefault();
        return;
      }
      if (keySequence.current) {
        keySequence.current = false;
        if ((event.ctrlKey || event.metaKey) && key === "m") {
          const group = activeDockGroup(dock.api);
          if (group) toggleMaximize(group);
          event.preventDefault();
        }
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [
    canQuickOpen,
    onWorkspaceSearch,
    closeMaximize,
    dock,
    maximizedGroup,
    setQuickOpen,
    toggleMaximize,
  ]);
}
