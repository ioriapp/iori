import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { FolderHistoryItem, HostInfo, Worktree } from "@iori/protocol";
import { connection } from "../connection.ts";
import type { FilesFlush } from "../files/FilesPane.tsx";
import { samePath } from "../host-path.ts";
import { native } from "../native.ts";
import { worktreesOf } from "../Navigation.tsx";
import {
  isPopoutFilesTab,
  mergePopoutViewStateIntoViews,
  parsePopoutToMainMessage,
  parseSavedPopoutFilesState,
  POPOUT_FILES_LABEL,
  POPOUT_FILES_STATE_VIEW_KEY,
  type MainToPopoutMessage,
  type PopoutCloseBehavior,
  type PopoutFilesPayload,
  type PopoutToMainMessage,
  type SavedPopoutFilesState,
} from "../popout-files.ts";
import { isSameMachineHost } from "../reading/local-file-manager.ts";
import {
  readingTabTarget,
  viewStateKey,
  type FileOpenRequest,
  type WorkspaceSearchRequest,
  type WorkspaceTab,
  type WorkspaceViewServices,
  type WorktreeChoice,
} from "../workspace-panel.tsx";
import {
  closeWorkspaceTab,
  forgetWorkspacePanelState,
  selectWorkspaceReadingWorktree,
  setWorkspaceViewState,
  type createWorkspaceStore,
  type WorkspaceState,
} from "../workspace-state.ts";
import { scopeKey as buildScopeKey } from "./types.ts";

export type ActivePopout = {
  scopeKey: string;
  tabId: string;
  panelId: string;
  dockPanelId: string;
  hostKey: string;
  worktreePath: string;
  externalFolder: boolean;
};

type PendingPopoutAction = {
  scopeKey: string;
  message: Extract<
    PopoutToMainMessage,
    {
      kind:
        | "file-history"
        | "open-diff"
        | "send-path-to-terminal"
        | "open-terminal-in-folder";
    }
  >;
};

const noop = () => undefined;

function emitToPopout(message: MainToPopoutMessage) {
  return native
    .popoutEmit(
      POPOUT_FILES_LABEL,
      "native://main-to-popout",
      JSON.stringify(message),
    )
    .catch(noop);
}

function findTargetByScopeKey(
  allFolders: { host: HostInfo; folder: FolderHistoryItem }[],
  targetScope: string,
):
  | { host: HostInfo; folder: FolderHistoryItem; worktree: Worktree }
  | undefined {
  for (const { host, folder } of allFolders) {
    for (const worktree of worktreesOf(folder)) {
      if (
        buildScopeKey(host.publicKey, folder.workspacePath, worktree.path) ===
        targetScope
      )
        return { host, folder, worktree };
    }
  }
  return undefined;
}

export function usePopoutFiles({
  canPopout,
  theme,
  uiFontSize,
  language,
  popoutCloseBehavior,
  scope,
  layoutScope,
  layoutLoading,
  loadedLayoutScope,
  observedHosts,
  allFolders,
  leaveTeams,
  setTeamsHost,
  openTarget,
  workspace,
  targetWorktrees,
  readScopeLayout,
  updateScopeLayout,
  closeTabImmediate,
  viewServicesRef,
}: {
  canPopout: boolean;
  theme: string;
  uiFontSize: number;
  language: string;
  popoutCloseBehavior: PopoutCloseBehavior;
  scope: string;
  layoutScope: RefObject<string>;
  layoutLoading: boolean;
  loadedLayoutScope: string;
  observedHosts: Record<string, HostInfo>;
  allFolders: { host: HostInfo; folder: FolderHistoryItem }[];
  leaveTeams: (action: () => void) => void;
  setTeamsHost: (host?: HostInfo) => void;
  openTarget: (
    host: HostInfo,
    folder: FolderHistoryItem,
    worktree?: Worktree,
  ) => void;
  workspace: ReturnType<typeof createWorkspaceStore>;
  targetWorktrees: WorktreeChoice[];
  readScopeLayout: (targetScope: string) => Promise<WorkspaceState | undefined>;
  updateScopeLayout: (
    targetScope: string,
    updater: (state: WorkspaceState) => WorkspaceState,
  ) => Promise<void>;
  closeTabImmediate: (
    id: string,
    panelId?: string,
    preservePane?: boolean,
  ) => void;
  viewServicesRef: RefObject<WorkspaceViewServices>;
}) {
  const [activePopout, setActivePopout] = useState<ActivePopout>();
  const activePopoutRef = useRef<ActivePopout>(undefined);
  activePopoutRef.current = activePopout;

  const [pendingAction, setPendingAction] = useState<PendingPopoutAction>();
  const flushMapRef = useRef(new Map<string, FilesFlush>());
  const pendingClosePanelRef = useRef(new Map<string, string | undefined>());
  const poppingOutRef = useRef(false);
  const requestSeqRef = useRef(0);
  const lastPreferencesRef = useRef("");
  const lastWorktreesRef = useRef("");
  const worktreesCacheRef = useRef<WorktreeChoice[]>([]);

  const layoutLoadingRef = useRef(layoutLoading);
  layoutLoadingRef.current = layoutLoading;
  const loadedLayoutScopeRef = useRef(loadedLayoutScope);
  loadedLayoutScopeRef.current = loadedLayoutScope;
  const observedHostsRef = useRef(observedHosts);
  observedHostsRef.current = observedHosts;
  const allFoldersRef = useRef(allFolders);
  allFoldersRef.current = allFolders;
  const targetWorktreesRef = useRef(targetWorktrees);
  targetWorktreesRef.current = targetWorktrees;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const uiFontSizeRef = useRef(uiFontSize);
  uiFontSizeRef.current = uiFontSize;
  const languageRef = useRef(language);
  languageRef.current = language;
  const popoutCloseBehaviorRef = useRef(popoutCloseBehavior);
  popoutCloseBehaviorRef.current = popoutCloseBehavior;

  const registerFilesFlush = useCallback(
    (panelId: string, flush: FilesFlush | undefined) => {
      if (flush) flushMapRef.current.set(panelId, flush);
      else flushMapRef.current.delete(panelId);
    },
    [],
  );

  const isPoppedOutTab = useCallback(
    (tabId?: string) =>
      Boolean(
        tabId &&
        activePopout &&
        activePopout.scopeKey === scope &&
        activePopout.tabId === tabId,
      ),
    [activePopout, scope],
  );

  const isPopoutOpenFor = useCallback((saved: SavedPopoutFilesState) => {
    const current = activePopoutRef.current;
    return Boolean(
      current &&
      current.scopeKey === saved.scopeKey &&
      current.tabId === saved.tabId &&
      current.panelId === saved.panelId,
    );
  }, []);

  const buildPayload = useCallback(
    (
      tab: WorkspaceTab,
      dockPanelId: string,
      targetScope: string,
      worktrees: WorktreeChoice[],
      initialViewState: unknown,
      openRequest?: FileOpenRequest,
    ): {
      payload: PopoutFilesPayload;
      title: string;
      next: ActivePopout;
    } => {
      const {
        externalFolder,
        path: readingPath,
        label,
      } = readingTabTarget(tab, worktrees);
      const stateKey = `${viewStateKey(dockPanelId)}:reading:${readingPath}`;
      const hostKey = tab.target.host.publicKey;
      const host = observedHostsRef.current[hostKey] ?? tab.target.host;
      const hostLabel = host.hostName;
      const { initial, localHostKey } = connection.getSnapshot();
      const clientOs = initial?.clientOs;
      const revealInFileManager = Boolean(
        clientOs &&
        isSameMachineHost({
          clientOs,
          localHostKey,
          host,
          path: tab.file?.absolutePath ?? readingPath,
        }),
      );
      const choices = externalFolder ? [] : worktrees;
      const payload: PopoutFilesPayload = {
        scopeKey: targetScope,
        tabId: tab.id,
        panelId: stateKey,
        hostKey,
        hostLabel,
        connectionId: connection.connectionIdOf(hostKey) ?? "",
        folderPath: tab.target.folderPath,
        workspacePath: tab.target.folder.workspacePath,
        worktreePath: readingPath,
        cwd: readingPath,
        label,
        externalFolder: Boolean(externalFolder),
        ...(externalFolder ? { file: externalFolder } : {}),
        worktrees: choices,
        revealInFileManager,
        ...(initialViewState !== undefined ? { initialViewState } : {}),
        ...(openRequest ? { openRequest } : {}),
        theme: themeRef.current,
        uiFontSize: uiFontSizeRef.current,
        locale: languageRef.current,
        closeBehavior: popoutCloseBehaviorRef.current,
      };
      return {
        payload,
        title: `${label} · ${hostLabel} — iori`,
        next: {
          scopeKey: targetScope,
          tabId: tab.id,
          panelId: stateKey,
          dockPanelId,
          hostKey,
          worktreePath: readingPath,
          externalFolder: Boolean(externalFolder),
        },
      };
    },
    [],
  );

  const popoutTab = useCallback(
    async (tabId: string, dockPanelId: string) => {
      if (!canPopout || poppingOutRef.current) return;
      const tab = workspace
        .getSnapshot()
        .tabs.find((item) => item.id === tabId);
      if (!tab || !isPopoutFilesTab(tab.kind, tab.file)) return;
      poppingOutRef.current = true;
      try {
        const scopeAtStart = layoutScope.current;
        const worktrees = targetWorktreesRef.current;
        const { path: readingPath } = readingTabTarget(tab, worktrees);
        const stateKey = `${viewStateKey(dockPanelId)}:reading:${readingPath}`;
        const flush = flushMapRef.current.get(dockPanelId);
        const flushed = flush
          ? await flush()
          : { ok: true, viewState: workspace.getSnapshot().views?.[stateKey] };
        if (!flushed.ok || layoutScope.current !== scopeAtStart) return;
        const { payload, title, next } = buildPayload(
          tab,
          dockPanelId,
          scopeAtStart,
          worktrees,
          flushed.viewState,
        );
        worktreesCacheRef.current = payload.worktrees;
        lastPreferencesRef.current = JSON.stringify({
          theme: payload.theme,
          uiFontSize: payload.uiFontSize,
          locale: payload.locale,
          closeBehavior: payload.closeBehavior,
        });
        lastWorktreesRef.current = JSON.stringify(payload.worktrees);
        await native.popoutOpen(
          POPOUT_FILES_LABEL,
          title,
          JSON.stringify(payload),
        );
        activePopoutRef.current = next;
        setActivePopout(next);
      } finally {
        poppingOutRef.current = false;
      }
    },
    [buildPayload, canPopout, layoutScope, workspace],
  );

  const focusPopout = useCallback(() => {
    void native.popoutFocus(POPOUT_FILES_LABEL).catch(noop);
  }, []);

  const returnPopout = useCallback(() => {
    void emitToPopout({ kind: "return-to-main" });
  }, []);

  const requestClosePopoutTab = useCallback(
    (tabId: string, dockPanelId?: string) => {
      pendingClosePanelRef.current.set(tabId, dockPanelId);
      void emitToPopout({ kind: "close-tab" });
    },
    [],
  );

  const nextRequestId = useCallback(() => {
    requestSeqRef.current = Math.max(Date.now(), requestSeqRef.current + 1);
    return requestSeqRef.current;
  }, []);

  /**
   * Shows another worktree in the window: the tab's layout, the window's state
   * key and the window itself change together. The window opens `openRequest`
   * in the worktree it then shows.
   */
  const showPopoutWorktree = useCallback(
    async (
      current: ActivePopout,
      path: string,
      openRequest?: FileOpenRequest,
    ) => {
      await updateScopeLayout(current.scopeKey, (state) =>
        selectWorkspaceReadingWorktree(state, current.tabId, path),
      );
      const snapshot = await readScopeLayout(current.scopeKey);
      const tab = snapshot?.tabs.find((item) => item.id === current.tabId);
      if (!tab) return;
      const worktrees =
        current.scopeKey === layoutScope.current
          ? targetWorktreesRef.current
          : worktreesCacheRef.current;
      const { path: readingPath } = readingTabTarget(tab, worktrees);
      const stateKey = `${viewStateKey(current.dockPanelId)}:reading:${readingPath}`;
      const { payload, title, next } = buildPayload(
        tab,
        current.dockPanelId,
        current.scopeKey,
        worktrees,
        snapshot?.views?.[stateKey],
        openRequest,
      );
      activePopoutRef.current = next;
      setActivePopout(next);
      lastWorktreesRef.current = JSON.stringify(payload.worktrees);
      await native.popoutOpen(
        POPOUT_FILES_LABEL,
        title,
        JSON.stringify(payload),
      );
    },
    [buildPayload, layoutScope, readScopeLayout, updateScopeLayout],
  );

  const forwardOpenFile = useCallback(
    (
      tabId: string,
      file: { path: string; kind?: "file" | "directory"; line?: number },
      worktree?: WorktreeChoice,
    ) => {
      const request: FileOpenRequest = {
        tabId,
        path: file.path,
        kind: file.kind,
        line: file.line,
        id: nextRequestId(),
      };
      const current = activePopoutRef.current;
      if (
        worktree &&
        current?.tabId === tabId &&
        !samePath(current.worktreePath, worktree.path)
      ) {
        void showPopoutWorktree(current, worktree.path, request).catch(noop);
        return;
      }
      void emitToPopout({ kind: "open-file", request });
      void native.popoutFocus(POPOUT_FILES_LABEL).catch(noop);
    },
    [nextRequestId, showPopoutWorktree],
  );

  const forwardWorkspaceSearch = useCallback(
    (tabId: string, folder?: string) => {
      const request: WorkspaceSearchRequest = {
        tabId,
        folder,
        id: nextRequestId(),
      };
      void emitToPopout({ kind: "workspace-search", request });
      void native.popoutFocus(POPOUT_FILES_LABEL).catch(noop);
    },
    [nextRequestId],
  );

  const runAction = useCallback(
    (message: PendingPopoutAction["message"]) => {
      const services = viewServicesRef.current;
      if (message.kind === "file-history")
        services.openFileHistory(message.absolutePath, message.worktreePath);
      else if (message.kind === "open-diff")
        services.openDiff(
          message.path,
          message.worktreePath,
          message.baseBranch,
        );
      else if (message.kind === "send-path-to-terminal")
        services.sendPathToTerminal?.(
          message.absolutePath,
          message.worktreePath,
        );
      else services.openTerminalInFolder(message.absolutePath);
    },
    [viewServicesRef],
  );

  useEffect(() => {
    if (
      !pendingAction ||
      pendingAction.scopeKey !== scope ||
      layoutLoading ||
      loadedLayoutScope !== scope
    )
      return;
    setPendingAction(undefined);
    runAction(pendingAction.message);
  }, [loadedLayoutScope, layoutLoading, pendingAction, runAction, scope]);

  // Sync theme, font size, locale, and close behavior changes to an open pop-out window.
  useEffect(() => {
    if (!activePopout) return;
    const serialized = JSON.stringify({
      theme,
      uiFontSize,
      locale: language,
      closeBehavior: popoutCloseBehavior,
    });
    if (serialized === lastPreferencesRef.current) return;
    lastPreferencesRef.current = serialized;
    void emitToPopout({
      kind: "preferences",
      theme,
      uiFontSize,
      locale: language,
      closeBehavior: popoutCloseBehavior,
    });
  }, [activePopout, language, popoutCloseBehavior, theme, uiFontSize]);

  // Sync worktree list changes while viewing the popped-out tab's workspace.
  useEffect(() => {
    if (
      !activePopout ||
      activePopout.externalFolder ||
      activePopout.scopeKey !== scope
    )
      return;
    worktreesCacheRef.current = targetWorktrees;
    const serialized = JSON.stringify(targetWorktrees);
    if (serialized === lastWorktreesRef.current) return;
    lastWorktreesRef.current = serialized;
    void emitToPopout({ kind: "worktrees", worktrees: targetWorktrees });
  }, [activePopout, scope, targetWorktrees]);

  const onMessageRef = useRef<(raw: string) => void>(noop);
  onMessageRef.current = (raw: string) => {
    const message = parsePopoutToMainMessage(raw);
    if (!message) return;
    if (message.kind === "view-state") {
      if (message.scopeKey !== layoutScope.current) return;
      workspace.update((current) =>
        current.tabs.some((tab) => tab.id === message.tabId)
          ? setWorkspaceViewState(current, message.panelId, message.state)
          : current,
      );
      return;
    }
    if (message.kind === "returning") {
      const current = activePopoutRef.current;
      const isCurrent = Boolean(
        current &&
        current.scopeKey === message.scopeKey &&
        current.tabId === message.tabId &&
        current.panelId === message.panelId,
      );
      if (isCurrent) {
        activePopoutRef.current = undefined;
        setActivePopout(undefined);
        void native.saveView(POPOUT_FILES_STATE_VIEW_KEY, null).catch(noop);
      }
      const closePanelId =
        pendingClosePanelRef.current.get(message.tabId) ??
        (isCurrent ? current?.dockPanelId : undefined);
      pendingClosePanelRef.current.delete(message.tabId);
      if (message.closeTab) {
        if (message.scopeKey === layoutScope.current) {
          closeTabImmediate(message.tabId, closePanelId);
        } else {
          void updateScopeLayout(message.scopeKey, (state) =>
            forgetWorkspacePanelState(
              closeWorkspaceTab(state, message.tabId),
              closePanelId ?? message.tabId,
            ),
          );
        }
        return;
      }
      const saved: SavedPopoutFilesState = {
        scopeKey: message.scopeKey,
        tabId: message.tabId,
        panelId: message.panelId,
        state: message.state,
        updatedAt: Date.now(),
      };
      void updateScopeLayout(message.scopeKey, (state) => ({
        ...state,
        views: mergePopoutViewStateIntoViews(
          state.views ?? {},
          saved,
          message.scopeKey,
        ),
      }));
      return;
    }
    if (message.kind === "select-worktree") {
      const current = activePopoutRef.current;
      if (!current || current.scopeKey !== message.scopeKey) return;
      void showPopoutWorktree(current, message.path).catch(noop);
      return;
    }
    if (
      message.scopeKey === layoutScope.current &&
      !layoutLoadingRef.current &&
      loadedLayoutScopeRef.current === message.scopeKey
    ) {
      leaveTeams(() => {
        setTeamsHost(undefined);
        runAction(message);
      });
      return;
    }
    const target = findTargetByScopeKey(
      allFoldersRef.current,
      message.scopeKey,
    );
    if (!target) return;
    setPendingAction({ scopeKey: message.scopeKey, message });
    leaveTeams(() => {
      setTeamsHost(undefined);
      openTarget(target.host, target.folder, target.worktree);
    });
  };

  const onClosedRef = useRef<(label: string) => void>(noop);
  onClosedRef.current = (label: string) => {
    if (label !== POPOUT_FILES_LABEL) return;
    const current = activePopoutRef.current;
    if (!current) return;
    activePopoutRef.current = undefined;
    setActivePopout(undefined);
    pendingClosePanelRef.current.clear();
    void (async () => {
      const saved = parseSavedPopoutFilesState(
        await native
          .loadView<unknown>(POPOUT_FILES_STATE_VIEW_KEY)
          .catch(() => null),
      );
      if (saved && saved.scopeKey === current.scopeKey) {
        await updateScopeLayout(saved.scopeKey, (state) => ({
          ...state,
          views: mergePopoutViewStateIntoViews(
            state.views ?? {},
            saved,
            saved.scopeKey,
          ),
        }));
      }
      await native.saveView(POPOUT_FILES_STATE_VIEW_KEY, null).catch(noop);
    })();
  };

  useEffect(() => {
    if (!canPopout) return;
    let disposed = false;
    const stops: (() => void)[] = [];
    const keep = (stop: () => void) => {
      if (disposed) stop();
      else stops.push(stop);
    };
    void Promise.all([
      native
        .onPopoutEvent("native://popout-to-main", (raw) =>
          onMessageRef.current(raw),
        )
        .then(keep),
      native.onPopoutClosed((label) => onClosedRef.current(label)).then(keep),
    ]).catch(noop);
    return () => {
      disposed = true;
      for (const stop of stops.splice(0)) stop();
    };
  }, [canPopout]);

  return {
    activePopout,
    isPoppedOutTab,
    isPopoutOpenFor,
    registerFilesFlush,
    popoutTab,
    focusPopout,
    returnPopout,
    requestClosePopoutTab,
    forwardOpenFile,
    forwardWorkspaceSearch,
  };
}
