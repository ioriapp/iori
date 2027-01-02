import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { FolderHistoryItem, HostInfo, Worktree } from "@iori/protocol";
import { ExternalEditorContext } from "../external-editor/menu-actions.tsx";
import { externalEditorStore } from "../external-editor/store.ts";
import { connection } from "../connection.ts";
import type { LeaveGuard } from "../teams/TeamEditor.tsx";
import type { FilesFlush } from "../files/FilesPane.tsx";
import type { AgentTarget } from "../forge/AgentTargetPicker.tsx";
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
  popoutViewStateKey,
  samePopoutTarget,
  type MainToPopoutMessage,
  type PopoutCloseBehavior,
  type PopoutFilesPayload,
  type PopoutToMainMessage,
  type PopoutViewKind,
  type SavedPopoutFilesState,
} from "../popout-files.ts";
import { isSameMachineHost } from "../reading/local-file-manager.ts";
import type { ReadingViewPreferences } from "../reading/view-preferences.ts";
import {
  readingTabTarget,
  type DiffOpenRequest,
  type FileHistoryRequest,
  type FileOpenRequest,
  type FileOpenTarget,
  type GitOpenOptions,
  type GitOpenRequest,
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
import type { useWorkspaceSelection } from "./use-workspace-navigation.ts";
import { scopeKey as buildScopeKey } from "./types.ts";

export type ActivePopout = {
  scopeKey: string;
  tabId: string;
  panelId: string;
  dockPanelId: string;
  hostKey: string;
  worktreePath: string;
  externalFolder: boolean;
  viewKind: PopoutViewKind;
};

type PendingPopoutAction = {
  controller: AbortController;
  scopeKey: string;
  message: Extract<
    PopoutToMainMessage,
    {
      kind:
        | "file-history"
        | "open-diff"
        | "send-path-to-terminal"
        | "open-terminal-in-folder"
        | "open-file-in-main"
        | "send-text-to-terminal";
    }
  >;
};

/** What the window's View opens as it appears. */
type PopoutRequests = Pick<
  PopoutFilesPayload,
  "openRequest" | "fileHistoryRequest" | "diffOpenRequest" | "gitOpenRequest"
>;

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

export type PopoutReadingViewProps = {
  readingViewPreferences: ReadingViewPreferences;
  onReadingViewPreferencesChange: (
    patch: Partial<ReadingViewPreferences>,
  ) => void;
};

export function usePopoutFiles({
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
  observedHosts,
  allFolders,
  leaveTeams,
  setTeamsHost,
  openTarget,
  workspace,
  targetWorktrees,
  agentTargets,
  readScopeLayout,
  updateScopeLayout,
  closeTabImmediate,
  viewServicesRef,
}: PopoutReadingViewProps & {
  canPopout: boolean;
  theme: string;
  uiFontSize: number;
  density: PopoutFilesPayload["density"];
  language: string;
  popoutCloseBehavior: PopoutCloseBehavior;
  scope: string;
  layoutScope: RefObject<string>;
  layoutLoading: boolean;
  loadedLayoutScope: string;
  observedHosts: Record<string, HostInfo>;
  allFolders: { host: HostInfo; folder: FolderHistoryItem }[];
  leaveTeams: LeaveGuard;
  setTeamsHost: (host?: HostInfo) => void;
  openTarget: ReturnType<typeof useWorkspaceSelection>["openTarget"];
  workspace: ReturnType<typeof createWorkspaceStore>;
  targetWorktrees: WorktreeChoice[];
  agentTargets: AgentTarget[];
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
  const pendingRef = useRef<PendingPopoutAction>(undefined);
  const cancelAction = (action: PendingPopoutAction) => {
    if (pendingRef.current !== action) return;
    pendingRef.current = undefined;
    setPendingAction(undefined);
    action.controller.abort();
    const { message } = action;
    if (message.kind === "send-text-to-terminal" && message.id)
      void emitToPopout({
        kind: "terminal-text-result",
        id: message.id,
        ok: false,
      });
  };
  const flushMapRef = useRef(new Map<string, FilesFlush>());
  const pendingClosePanelRef = useRef(new Map<string, string | undefined>());
  const poppingOutRef = useRef(false);
  const requestSeqRef = useRef(0);
  const lastPreferencesRef = useRef("");
  const lastWorktreesRef = useRef("");
  const worktreesCacheRef = useRef<WorktreeChoice[]>([]);
  const lastAgentTargetsRef = useRef("");
  const agentTargetsCacheRef = useRef<AgentTarget[]>([]);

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
  const agentTargetsRef = useRef(agentTargets);
  agentTargetsRef.current = agentTargets;
  const { defaultEditorId, saveDefault, hosts } = useContext(
    ExternalEditorContext,
  );
  useEffect(
    () =>
      externalEditorStore.onDestinationSaved((hostKey) => {
        if (activePopoutRef.current?.hostKey === hostKey)
          void emitToPopout({ kind: "external-editor-ssh-changed", hostKey });
      }),
    [],
  );
  const preferences = useMemo(
    () => ({
      theme,
      uiFontSize,
      density,
      locale: language,
      closeBehavior: popoutCloseBehavior,
      readingView: readingViewPreferences,
      externalEditor: defaultEditorId,
    }),
    [
      theme,
      uiFontSize,
      density,
      language,
      popoutCloseBehavior,
      readingViewPreferences,
      defaultEditorId,
    ],
  );
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const onReadingViewPreferencesChangeRef = useRef(
    onReadingViewPreferencesChange,
  );
  onReadingViewPreferencesChangeRef.current = onReadingViewPreferencesChange;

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
    return Boolean(current && samePopoutTarget(current, saved));
  }, []);

  const buildPayload = useCallback(
    (
      tab: WorkspaceTab,
      dockPanelId: string,
      targetScope: string,
      worktrees: WorktreeChoice[],
      agents: AgentTarget[],
      initialViewState: unknown,
      initialRequests?: PopoutRequests,
    ): {
      payload: PopoutFilesPayload;
      title: string;
    } => {
      const {
        externalFolder,
        path: readingPath,
        label: readingLabel,
      } = readingTabTarget(tab, worktrees);
      const viewKind: PopoutViewKind =
        tab.kind === "git"
          ? "git"
          : tab.kind === "file" && tab.file?.kind !== "directory"
            ? "file"
            : "files";
      const standaloneFile = viewKind === "file" ? tab.file : undefined;
      const file = externalFolder ?? standaloneFile;
      const label = standaloneFile ? tab.title : readingLabel;
      const stateKey = popoutViewStateKey(
        tab.kind,
        dockPanelId,
        readingPath,
        tab.file,
      );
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
      const payload: PopoutFilesPayload = {
        scopeKey: targetScope,
        tabId: tab.id,
        panelId: stateKey,
        dockPanelId,
        hostKey,
        hostLabel,
        isLocalHost: localHostKey !== undefined && localHostKey === hostKey,
        hostOs: host.os,
        installerSshDestination: initial?.hosts.find(
          (item) => item.publicKey === hostKey,
        )?.sshDestination,
        connectionId: connection.connectionIdOf(hostKey) ?? "",
        folderPath: tab.target.folderPath,
        workspacePath: tab.target.folder.workspacePath,
        worktreePath: readingPath,
        cwd: readingPath,
        label,
        externalFolder: Boolean(externalFolder),
        ...(file ? { file } : {}),
        worktrees: file ? [] : worktrees,
        revealInFileManager,
        ...(initialViewState !== undefined ? { initialViewState } : {}),
        ...initialRequests,
        ...preferencesRef.current,
        viewKind,
        ...(viewKind === "git" ? { agentTargets: agents } : {}),
      };
      return {
        payload,
        title: `${label} · ${hostLabel} — iori`,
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
        const stateKey = popoutViewStateKey(
          tab.kind,
          dockPanelId,
          readingPath,
          tab.file,
        );
        const flush = flushMapRef.current.get(dockPanelId);
        const flushed = flush
          ? await flush()
          : { ok: true, viewState: workspace.getSnapshot().views?.[stateKey] };
        if (!flushed.ok || layoutScope.current !== scopeAtStart) return;
        const { payload, title } = buildPayload(
          tab,
          dockPanelId,
          scopeAtStart,
          worktrees,
          agentTargetsRef.current,
          flushed.viewState,
        );
        await native.popoutOpen(
          POPOUT_FILES_LABEL,
          title,
          JSON.stringify(payload),
        );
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
    const current = activePopoutRef.current;
    if (!current) return;
    const { scopeKey, tabId, panelId } = current;
    void emitToPopout({ kind: "return-to-main", scopeKey, tabId, panelId });
  }, []);

  const requestClosePopoutTab = useCallback(
    (tabId: string, dockPanelId?: string) => {
      const current = activePopoutRef.current;
      if (
        !current ||
        current.tabId !== tabId ||
        current.scopeKey !== layoutScope.current
      )
        return;
      pendingClosePanelRef.current.set(tabId, dockPanelId);
      void emitToPopout({
        kind: "close-tab",
        scopeKey: current.scopeKey,
        tabId,
        panelId: current.panelId,
      });
    },
    [layoutScope],
  );

  const nextRequestId = useCallback(() => {
    requestSeqRef.current = Math.max(Date.now(), requestSeqRef.current + 1);
    return requestSeqRef.current;
  }, []);

  /**
   * Shows another worktree in the window: the tab's layout, the window's state
   * key and the window itself change together. The window opens
   * `initialRequests` in the worktree it then shows.
   */
  const showPopoutWorktree = useCallback(
    async (
      current: ActivePopout,
      path: string,
      initialRequests?: PopoutRequests,
      choice?: WorktreeChoice,
    ) => {
      const state = await readScopeLayout(current.scopeKey);
      if (!state || activePopoutRef.current !== current) return;
      const snapshot = selectWorkspaceReadingWorktree(
        state,
        current.tabId,
        path,
      );
      const tab = snapshot.tabs.find((item) => item.id === current.tabId);
      if (!tab) return;
      const shown = current.scopeKey === layoutScope.current;
      const known = shown
        ? targetWorktreesRef.current
        : worktreesCacheRef.current;
      const worktrees =
        choice && !known.some((item) => samePath(item.path, choice.path))
          ? [...known, choice]
          : known;
      const { path: readingPath } = readingTabTarget(tab, worktrees);
      const stateKey = popoutViewStateKey(
        tab.kind,
        current.dockPanelId,
        readingPath,
        tab.file,
      );
      const { payload, title } = buildPayload(
        tab,
        current.dockPanelId,
        current.scopeKey,
        worktrees,
        shown ? agentTargetsRef.current : agentTargetsCacheRef.current,
        snapshot.views?.[stateKey],
        initialRequests,
      );
      payload.selectWorktree = true;
      await native.popoutOpen(
        POPOUT_FILES_LABEL,
        title,
        JSON.stringify(payload),
      );
    },
    [buildPayload, layoutScope, readScopeLayout],
  );

  /**
   * Brings the window forward for a request. For another worktree the window is
   * reopened there with `initialRequests`; otherwise it is sent `message`.
   */
  const forwardToPopout = useCallback(
    (
      tabId: string,
      worktreePath: string | undefined,
      initialRequests?: PopoutRequests,
      message?: MainToPopoutMessage,
      choice?: WorktreeChoice,
    ) => {
      const current = activePopoutRef.current;
      if (
        worktreePath !== undefined &&
        current?.tabId === tabId &&
        !samePath(current.worktreePath, worktreePath)
      ) {
        void showPopoutWorktree(
          current,
          worktreePath,
          initialRequests,
          choice,
        ).catch(noop);
        return;
      }
      if (message) void emitToPopout(message);
      focusPopout();
    },
    [focusPopout, showPopoutWorktree],
  );

  const forwardOpenFile = useCallback(
    (tabId: string, file: FileOpenTarget, worktree?: WorktreeChoice) => {
      const request: FileOpenRequest = {
        tabId,
        ...file,
        id: nextRequestId(),
      };
      forwardToPopout(
        tabId,
        worktree?.path,
        { openRequest: request },
        { kind: "open-file", request },
      );
    },
    [forwardToPopout, nextRequestId],
  );

  const forwardFileHistory = useCallback(
    (tabId: string, path: string, worktreePath: string) => {
      const request: FileHistoryRequest = { tabId, path, id: nextRequestId() };
      forwardToPopout(
        tabId,
        worktreePath,
        { fileHistoryRequest: request },
        { kind: "file-history", request },
      );
    },
    [forwardToPopout, nextRequestId],
  );

  const forwardOpenDiff = useCallback(
    (
      tabId: string,
      path: string,
      worktreePath: string,
      baseBranch?: string,
    ) => {
      const request: DiffOpenRequest = {
        tabId,
        path,
        ...(baseBranch ? { baseBranch } : {}),
        id: nextRequestId(),
      };
      forwardToPopout(
        tabId,
        worktreePath,
        { diffOpenRequest: request },
        { kind: "open-diff", request },
      );
    },
    [forwardToPopout, nextRequestId],
  );

  const forwardOpenGit = useCallback(
    (
      tabId: string,
      worktree: WorktreeChoice,
      options?: Omit<GitOpenOptions, "label">,
    ) => {
      const request: GitOpenRequest | undefined = options && {
        tabId,
        ...options,
        id: nextRequestId(),
      };
      forwardToPopout(
        tabId,
        worktree.path,
        request && { gitOpenRequest: request },
        request && { kind: "open-git", request },
        worktree,
      );
    },
    [forwardToPopout, nextRequestId],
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
      else if (message.kind === "open-file-in-main")
        services.openFile(message.file, message.standalone);
      else if (message.kind === "send-text-to-terminal") {
        let ok = false;
        try {
          ok =
            services.sendTextToTerminal?.(message.text, message.terminalId) ===
            true;
        } catch {
          // A failed insertion keeps the review in the other window.
        }
        if (message.id)
          void emitToPopout({
            kind: "terminal-text-result",
            id: message.id,
            ok,
          });
      } else services.openTerminalInFolder(message.absolutePath);
    },
    [viewServicesRef],
  );

  useEffect(() => {
    if (
      !pendingAction ||
      pendingRef.current !== pendingAction ||
      pendingAction.scopeKey !== scope ||
      layoutLoading ||
      loadedLayoutScope !== scope
    )
      return;
    pendingRef.current = undefined;
    setPendingAction(undefined);
    runAction(pendingAction.message);
  }, [loadedLayoutScope, layoutLoading, pendingAction, runAction, scope]);

  // Device preferences apply even when the windows show different worktrees.
  useEffect(() => {
    if (!activePopout) return;
    const { hostKey } = activePopout;
    const host = hosts.get(hostKey);
    const message: MainToPopoutMessage = {
      kind: "preferences",
      ...preferences,
      hostKey,
      isLocalHost: host?.isLocalHost,
      hostOs: host?.hostOs,
      installerSshDestination: host?.installerSshDestination,
    };
    const serialized = JSON.stringify(message);
    if (serialized === lastPreferencesRef.current) return;
    lastPreferencesRef.current = serialized;
    void emitToPopout(message);
  }, [activePopout, preferences, hosts]);

  // Sync worktree list changes while viewing the popped-out tab's workspace.
  useEffect(() => {
    if (
      !activePopout ||
      activePopout.externalFolder ||
      activePopout.viewKind === "file" ||
      activePopout.scopeKey !== scope
    )
      return;
    worktreesCacheRef.current = targetWorktrees;
    const serialized = JSON.stringify(targetWorktrees);
    if (serialized === lastWorktreesRef.current) return;
    lastWorktreesRef.current = serialized;
    void emitToPopout({ kind: "worktrees", worktrees: targetWorktrees });
  }, [activePopout, scope, targetWorktrees]);

  // Sync the Agents a popped-out Git View can send to, in the same way.
  useEffect(() => {
    if (activePopout?.viewKind !== "git" || activePopout.scopeKey !== scope)
      return;
    agentTargetsCacheRef.current = agentTargets;
    const serialized = JSON.stringify(agentTargets);
    if (serialized === lastAgentTargetsRef.current) return;
    lastAgentTargetsRef.current = serialized;
    void emitToPopout({ kind: "agent-targets", agentTargets });
  }, [activePopout, agentTargets, scope]);

  const onMessageRef = useRef<(raw: string) => void>(noop);
  onMessageRef.current = (raw: string) => {
    const message = parsePopoutToMainMessage(raw);
    if (!message) return;
    if (message.kind === "shown") {
      const { payload } = message;
      const {
        scopeKey,
        tabId,
        panelId,
        dockPanelId,
        hostKey,
        worktreePath,
        externalFolder,
        viewKind = "files",
      } = payload;
      const next = {
        scopeKey,
        tabId,
        panelId,
        dockPanelId,
        hostKey,
        worktreePath,
        externalFolder,
        viewKind,
      };
      worktreesCacheRef.current = payload.worktrees;
      agentTargetsCacheRef.current = payload.agentTargets ?? [];
      lastAgentTargetsRef.current = JSON.stringify(
        agentTargetsCacheRef.current,
      );
      lastWorktreesRef.current = JSON.stringify(payload.worktrees);
      lastPreferencesRef.current = "";
      activePopoutRef.current = next;
      setActivePopout(next);
      if (payload.selectWorktree)
        void updateScopeLayout(scopeKey, (state) =>
          selectWorkspaceReadingWorktree(state, tabId, worktreePath),
        );
      return;
    }
    if (message.kind === "external-editor-settings") {
      externalEditorStore.openSettings(message.target);
      return;
    }
    if (message.kind === "external-editor-default") {
      void (saveDefault?.(message.editorId) ?? Promise.resolve(false)).then(
        (ok) =>
          emitToPopout({ kind: "external-editor-saved", id: message.id, ok }),
      );
      return;
    }
    if (message.kind === "external-editor-ssh-changed") {
      if (hosts.has(message.hostKey))
        void externalEditorStore.loadHostSshDestination(message.hostKey, true);
      else void externalEditorStore.clearHostSshDestination(message.hostKey);
      return;
    }
    if (message.kind === "reading-view-preferences") {
      onReadingViewPreferencesChangeRef.current(message.patch);
      return;
    }
    if (message.kind === "view-state") {
      if (
        message.scopeKey !== layoutScope.current ||
        !activePopoutRef.current ||
        !samePopoutTarget(activePopoutRef.current, message)
      )
        return;
      workspace.update((current) =>
        current.tabs.some((tab) => tab.id === message.tabId)
          ? setWorkspaceViewState(current, message.panelId, message.state)
          : current,
      );
      return;
    }
    if (message.kind === "returning") {
      const current = activePopoutRef.current;
      const isCurrent = current && samePopoutTarget(current, message);
      if (message.closeTab && !isCurrent) return;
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
      // A single file has no worktree to switch.
      if (
        !current ||
        current.viewKind === "file" ||
        current.scopeKey !== message.scopeKey
      )
        return;
      void showPopoutWorktree(current, message.path).catch(noop);
      return;
    }
    if (pendingRef.current) cancelAction(pendingRef.current);
    const action = {
      scopeKey: message.scopeKey,
      message,
      controller: new AbortController(),
    };
    pendingRef.current = action;
    leaveTeams(
      () => {
        if (pendingRef.current !== action) return;
        setTeamsHost(undefined);
        if (
          message.scopeKey === layoutScope.current &&
          !layoutLoadingRef.current &&
          loadedLayoutScopeRef.current === message.scopeKey
        ) {
          pendingRef.current = undefined;
          runAction(message);
          return;
        }
        const target = findTargetByScopeKey(
          allFoldersRef.current,
          message.scopeKey,
        );
        if (!target) return cancelAction(action);
        openTarget(target.host, target.folder, target.worktree, true, {
          signal: action.controller.signal,
          onOpen: () => setPendingAction(action),
          onCancel: () => cancelAction(action),
        });
      },
      () => cancelAction(action),
    );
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
    forwardFileHistory,
    forwardOpenDiff,
    forwardOpenGit,
    forwardWorkspaceSearch,
  };
}
