import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { DockviewApi, SerializedDockview } from "dockview-react";
import type { HostInfo, TerminalEvent } from "@iori/protocol";
import { connection } from "../connection.ts";
import { samePath } from "../host-path.ts";
import { issueRepositoryKey } from "../issues/issue-repositories.ts";
import { native } from "../native.ts";
import { timeStartupRequest } from "../startup-timing.ts";
import { createViewSaves } from "../view-saves.ts";
import { randomUuid } from "../random-uuid.ts";
import {
  mergePopoutViewStateIntoViews,
  parseSavedPopoutFilesState,
  POPOUT_FILES_STATE_VIEW_KEY,
  type SavedPopoutFilesState,
} from "../popout-files.ts";
import {
  pruneLayout,
  type LayoutSlot,
  type LayoutSlotKind,
  type WorktreeLayoutTemplate,
} from "../new-worktree-layout.ts";
import { worktreeLayoutDefault } from "../new-worktree-layout-store.ts";
import type { createWorkspaceDockAdapter } from "../workspace-dock-adapter.ts";
import {
  initialTabTitle,
  type WorkspaceTab,
  type WorkspaceTarget,
} from "../workspace-panel.tsx";
import {
  readWorkspaceState,
  writeSavedLayout,
  type createWorkspaceStore,
  type SavedLayout,
  type WorkspaceState,
} from "../workspace-state.ts";
import { activeDockPanelId } from "./dock-adapter.ts";
import {
  defaultTabsForTarget,
  scopeKey,
  terminalTabId,
  type AttentionRequest,
  type LastWorkspaceTarget,
} from "./types.ts";

const layoutSaves = createViewSaves<SavedLayout>(native.saveWorkspaceLayout);
if (native.isProductWeb) void native.onWebReconnected(layoutSaves.retryFailed);
const saveLayout = layoutSaves.save;

function readLayout(scope: string, nativeMobile: boolean) {
  const pending = layoutSaves.pending(scope);
  const ready = timeStartupRequest(
    "workspace.layout",
    Promise.all([
      pending ? null : native.loadWorkspaceLayout<unknown>(scope),
      native.isWebRuntime || nativeMobile
        ? null
        : native
            .loadView<unknown>(POPOUT_FILES_STATE_VIEW_KEY)
            .catch(() => null),
    ]),
  ).catch(() => undefined);
  return { scope, pending, ready };
}

export function useWorkspaceLayout({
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
  onScopeChange,
  onRemoveGroup,
  isPopoutOpenFor,
}: {
  workspace: ReturnType<typeof createWorkspaceStore>;
  dock: ReturnType<typeof createWorkspaceDockAdapter>;
  scope: string;
  selectedTarget?: WorkspaceTarget;
  restoreTarget?: LastWorkspaceTarget;
  displayTabsRef: RefObject<WorkspaceTab[]>;
  tabs: WorkspaceTab[];
  activeTabId: string;
  isMobile: boolean;
  nativeMobile: boolean;
  teamsHost?: HostInfo;
  issueRepositories: Record<string, unknown>;
  startingAttentionRef: RefObject<AttentionRequest | undefined>;
  applyTerminalEventFor: (hostKey: string, event: TerminalEvent) => void;
  activateTab: (id: string) => void;
  onScopeChange: () => void;
  onRemoveGroup: (id: string) => void;
  isPopoutOpenFor?: (saved: SavedPopoutFilesState) => boolean;
}) {
  const [layoutLoading, setLayoutLoading] = useState(false);
  const [loadedLayoutScope, setLoadedLayoutScope] = useState("");
  const [loadErrorScope, setLoadErrorScope] = useState<string>();
  const saveFailed = useSyncExternalStore(layoutSaves.subscribe, () =>
    layoutSaves.failed(scope),
  );
  const layoutError =
    loadErrorScope === scope
      ? ("load" as const)
      : saveFailed
        ? ("save" as const)
        : undefined;

  // Keep preview tabs for a return to this worktree only during this Client
  // lifetime. Never mix their state into the pending writes or prefetch cache.
  const previews = useRef(
    new Map<
      string,
      {
        tabs: WorkspaceTab[];
        activeTabId?: string;
        layout?: SerializedDockview;
      }
    >(),
  );
  // Closing the Host session can finish after switching worktrees.
  const forgetRetainedPreview = useCallback(
    (targetScope: string, id: string) => {
      const retained = previews.current.get(targetScope);
      if (!retained) return;
      retained.tabs = retained.tabs.filter((tab) => tab.id !== id);
      if (retained.activeTabId === id) retained.activeTabId = undefined;
      if (!retained.tabs.length) previews.current.delete(targetScope);
    },
    [],
  );
  const layoutScope = useRef("");
  const layoutGeneration = useRef(0);
  const layoutSaved = useRef(false);
  const initialMobileStart = useRef<string>(undefined);
  // Panels closed by the user; the save a closing View sends is not kept.
  const closedPanels = useRef(new Set<string>());
  const nativeMobileRef = useRef(nativeMobile);
  nativeMobileRef.current = nativeMobile;
  const templateApplied = useRef(false);
  const templateAgentPanel = useRef<string>(undefined);
  const issueRepositoriesRef = useRef(issueRepositories);
  issueRepositoriesRef.current = issueRepositories;
  const onScopeChangeRef = useRef(onScopeChange);
  onScopeChangeRef.current = onScopeChange;
  const isPopoutOpenForRef = useRef(isPopoutOpenFor);
  isPopoutOpenForRef.current = isPopoutOpenFor;

  // Start the saved layout while the Host resolves the folder. Prefetching
  // never changes the visible workspace or writes to either saved view.
  const prefetched = useRef<ReturnType<typeof readLayout>>(undefined);
  const prefetchLayout = useCallback((key: string) => {
    if (key !== layoutScope.current && prefetched.current?.scope !== key)
      prefetched.current = readLayout(key, nativeMobileRef.current);
  }, []);
  const restoreScope =
    restoreTarget && !scope
      ? scopeKey(
          restoreTarget.hostKey,
          restoreTarget.workspacePath,
          restoreTarget.worktreePath,
        )
      : undefined;
  useEffect(() => {
    if (restoreScope) prefetchLayout(restoreScope);
  }, [restoreScope, prefetchLayout]);

  const loadTargetLayout = useCallback(
    async (targetScope: string, target?: WorkspaceTarget, mobile = false) => {
      // A newer notification can bring us back to this same scope while an
      // earlier read is still in flight.
      const generation = ++layoutGeneration.current;
      const current = () =>
        layoutGeneration.current === generation &&
        layoutScope.current === targetScope;
      setLayoutLoading(true);
      layoutSaved.current = false;
      initialMobileStart.current = undefined;
      templateApplied.current = false;
      templateAgentPanel.current = undefined;
      try {
        const read =
          prefetched.current?.scope === targetScope
            ? prefetched.current
            : readLayout(targetScope, nativeMobileRef.current);
        prefetched.current = undefined;
        const values = await read.ready;
        if (!current()) return;
        const popoutSaved = parseSavedPopoutFilesState(values?.[1]);
        const shouldClearPopout = Boolean(
          popoutSaved &&
          popoutSaved.scopeKey === targetScope &&
          !isPopoutOpenForRef.current?.(popoutSaved),
        );
        const retained = previews.current.get(targetScope);
        const pending = layoutSaves.pending(targetScope) ?? read.pending;
        if (pending) {
          layoutSaved.current = true;
          const mergedViews = mergePopoutViewStateIntoViews(
            pending.views ?? {},
            popoutSaved,
            targetScope,
          );
          const nextState: WorkspaceState = {
            ...pending,
            tabs: retained ? [...pending.tabs, ...retained.tabs] : pending.tabs,
            layout: retained?.layout ?? pending.layout,
            mobileClosedTabs: pending.mobileClosedTabs ?? [],
            views: mergedViews,
            lastTerminalId: pending.lastTerminalId ?? "",
            activeTabId:
              retained?.activeTabId ??
              pending.activeTabId ??
              pending.tabs[0]?.id ??
              "",
          };
          previews.current.delete(targetScope);
          workspace.update(() => nextState);
          if (mergedViews !== (pending.views ?? {}))
            saveLayout(targetScope, writeSavedLayout(nextState));
          if (shouldClearPopout)
            void native
              .saveView(POPOUT_FILES_STATE_VIEW_KEY, null)
              .catch(() => undefined);
          setLoadedLayoutScope(targetScope);
          setLoadErrorScope(undefined);
          setLayoutLoading(false);
          return;
        }
        if (!values) {
          setLoadErrorScope(targetScope);
          setLayoutLoading(false);
          return;
        }
        const saved = readWorkspaceState(values[0]);
        let initialTabs: WorkspaceTab[] =
          !saved && target ? defaultTabsForTarget(target, mobile) : [];
        if (mobile) initialMobileStart.current = initialTabs[0]?.id;
        let templateLayout: SerializedDockview | undefined;
        let templateActive: string | undefined;
        if (!saved && target && !mobile && !nativeMobileRef.current) {
          const template = await worktreeLayoutDefault.load();
          if (!current()) return;
          if (template) {
            const attention = startingAttentionRef.current;
            const startedHere = Boolean(
              attention?.started &&
              attention.host.publicKey === target.host.publicKey &&
              samePath(
                attention.terminal.worktreePath ?? attention.terminal.cwd,
                target.cwd,
              ),
            );
            const team = Boolean(
              startedHere && attention?.terminal.teamConversation,
            );
            const forge = Boolean(
              issueRepositoriesRef.current[
                issueRepositoryKey(
                  target.host.publicKey,
                  target.folder.workspacePath,
                )
              ],
            );
            const mapped = new Map<string, string>();
            const restored: WorkspaceTab[] = [];
            for (const slot of template.slots) {
              if (
                (slot.kind === "git" && target.folder.kind !== "git") ||
                (slot.kind === "board" && !team) ||
                ((slot.kind === "issues" || slot.kind === "ci") && !forge)
              )
                continue;
              const kind = slot.kind === "agent" ? "start" : slot.kind;
              let tab: WorkspaceTab;
              if (kind === "terminal") {
                if (!startedHere) continue;
                if (!current()) return;
                try {
                  const result = await connection.requestHost(
                    target.host.publicKey,
                    "terminal.create",
                    { cwd: target.cwd },
                  );
                  if (!current()) return;
                  if (!result?.ok) continue;
                  const terminal = result.result.terminal;
                  applyTerminalEventFor(target.host.publicKey, {
                    type: "terminal.created",
                    terminal,
                  });
                  tab = {
                    id: terminalTabId(terminal.id),
                    kind,
                    terminalId: terminal.id,
                    title: terminal.title || terminal.shell,
                    target,
                  };
                } catch {
                  continue;
                }
              } else {
                tab = {
                  id: `${kind}:${randomUuid()}`,
                  kind,
                  title: initialTabTitle(kind),
                  target,
                };
              }
              if (slot.kind === "agent") templateAgentPanel.current = tab.id;
              mapped.set(slot.id, tab.id);
              restored.push(tab);
            }
            if (!current()) return;
            templateLayout = pruneLayout(template.layout, mapped);
            if (templateLayout) {
              initialTabs = restored;
              templateActive = mapped.get(template.activeSlot ?? "");
              if (!templateActive) {
                const selected = (
                  node: SerializedDockview["grid"]["root"],
                ): string | undefined =>
                  Array.isArray(node.data)
                    ? node.data.map(selected).find(Boolean)
                    : node.data.id === templateLayout!.activeGroup
                      ? node.data.activeView
                      : undefined;
                templateActive = selected(templateLayout.grid.root);
              }
              if (!initialTabs.some((tab) => tab.kind === "start")) {
                const start: WorkspaceTab = {
                  id: `start:${randomUuid()}`,
                  kind: "start",
                  title: "Start",
                  target,
                };
                initialTabs.push(start);
                templateAgentPanel.current = start.id;
                const append = (
                  node: SerializedDockview["grid"]["root"],
                ): boolean => {
                  if (Array.isArray(node.data)) return node.data.some(append);
                  if (node.data.id !== templateLayout!.activeGroup)
                    return false;
                  node.data.views.push(start.id);
                  node.data.activeView = start.id;
                  return true;
                };
                append(templateLayout.grid.root);
                templateLayout.panels[start.id] = {
                  id: start.id,
                  contentComponent: "workspace",
                  params: { tabId: start.id },
                };
                templateActive = start.id;
              }
              templateApplied.current = true;
            }
          }
        }
        const restoredTabs = [
          ...(saved?.tabs ?? initialTabs),
          ...(retained?.tabs ?? []),
        ];
        if (
          target &&
          restoredTabs.length === 0 &&
          Object.keys(saved?.layout?.panels ?? {}).length === 0
        )
          restoredTabs.push({
            id: `start:${randomUuid()}`,
            kind: "start",
            title: "Start",
            target,
          });
        // A closing View can save while React is committing the new layout.
        // Keep the synchronous snapshot aligned with the new scope first.
        layoutSaved.current = true;
        const mergedViews = mergePopoutViewStateIntoViews(
          saved?.views ?? {},
          popoutSaved,
          targetScope,
        );
        previews.current.delete(targetScope);
        workspace.update(() => ({
          ...saved,
          mobileClosedTabs: saved?.mobileClosedTabs ?? [],
          views: mergedViews,
          lastTerminalId:
            saved?.lastTerminalId ??
            saved?.tabs.filter((tab) => tab.kind === "terminal").at(-1)?.id ??
            "",
          tabs: restoredTabs,
          layout: retained?.layout ?? saved?.layout ?? templateLayout,
          activeTabId:
            retained?.activeTabId ||
            saved?.activeTabId ||
            templateActive ||
            restoredTabs[0]?.id ||
            "",
        }));
        if (shouldClearPopout)
          void native
            .saveView(POPOUT_FILES_STATE_VIEW_KEY, null)
            .catch(() => undefined);
        setLoadedLayoutScope(targetScope);
        setLoadErrorScope(undefined);
        setLayoutLoading(false);
      } catch {
        if (!current()) return;
        setLoadErrorScope(targetScope);
        setLayoutLoading(false);
      }
    },
    [applyTerminalEventFor, startingAttentionRef, workspace],
  );

  useEffect(() => {
    if (layoutScope.current && layoutSaved.current) {
      const current = workspace.getSnapshot();
      const tabs = current.tabs.filter((tab) => tab.kind === "preview");
      if (tabs.length)
        previews.current.set(layoutScope.current, {
          tabs,
          activeTabId: tabs.find((tab) => tab.id === current.activeTabId)?.id,
          layout: current.layout,
        });
      else previews.current.delete(layoutScope.current);
    }
    layoutScope.current = scope;
    layoutSaved.current = false;
    onScopeChangeRef.current();
    closedPanels.current.clear();
    if (!scope) {
      workspace.update(() => ({ tabs: [], activeTabId: "" }));
      setLoadedLayoutScope("");
      setLayoutLoading(false);
      return;
    }
    void loadTargetLayout(scope, selectedTarget, isMobile);
  }, [scope, loadTargetLayout]);

  const readScopeLayout = useCallback(
    async (targetScope: string): Promise<WorkspaceState | undefined> => {
      if (layoutScope.current === targetScope) return workspace.getSnapshot();
      const pending = layoutSaves.pending(targetScope);
      if (pending)
        return {
          ...pending,
          activeTabId: pending.activeTabId ?? pending.tabs[0]?.id ?? "",
        };
      return readWorkspaceState(
        await native
          .loadWorkspaceLayout<unknown>(targetScope)
          .catch(() => undefined),
      );
    },
    [workspace],
  );

  const updateScopeLayout = useCallback(
    async (
      targetScope: string,
      updater: (state: WorkspaceState) => WorkspaceState,
    ) => {
      if (layoutScope.current === targetScope) {
        workspace.update(updater);
        return;
      }
      const existing = await readScopeLayout(targetScope);
      if (!existing) return;
      const next = updater(existing);
      if (next !== existing) {
        const value = writeSavedLayout(next);
        if (prefetched.current?.scope === targetScope)
          prefetched.current.pending = value;
        saveLayout(targetScope, value);
      }
    },
    [readScopeLayout, workspace],
  );

  // The handler belongs to the ledger, so a closing View can still queue its
  // final state while React unmounts the Frame and its effect subscriptions.
  useEffect(() => {
    workspace.onChange(() => {
      const currentScope = layoutScope.current;
      if (currentScope && layoutSaved.current)
        saveLayout(currentScope, writeSavedLayout(workspace.getSnapshot()));
    });
  }, [workspace]);

  // Discarding an unreadable layout leaves a usable Start tab in its place.
  const discardLayout = (targetScope: string) => {
    if (layoutScope.current !== targetScope || !selectedTarget) return;
    const start: WorkspaceTab = {
      id: `start:${randomUuid()}`,
      kind: "start",
      title: "Start",
      target: selectedTarget,
    };
    layoutSaved.current = true;
    workspace.update(() => ({
      tabs: [start],
      activeTabId: start.id,
      mobileClosedTabs: [],
      views: {},
      lastTerminalId: "",
    }));
    setLoadedLayoutScope(targetScope);
    setLoadErrorScope(undefined);
  };

  const onDockReady = (api: DockviewApi) => {
    if (!dock.restore(api, scope, () => layoutScope.current)) {
      // Preserve a parent that already replaced Start before the dock mounted.
      const agentId =
        workspace.getSnapshot().layout?.panels?.[
          templateAgentPanel.current ?? ""
        ]?.params?.tabId;
      const agent = workspace
        .getSnapshot()
        .tabs.find((tab) => tab.id === agentId);
      const board = workspace
        .getSnapshot()
        .tabs.find((tab) => tab.kind === "board");
      // A layout Dockview cannot read opens as one group of the saved tabs.
      workspace.update((current) => ({ ...current, layout: undefined }));
      dock.clear();
      if (templateApplied.current && selectedTarget) {
        const restored = defaultTabsForTarget(selectedTarget, false);
        if (agent) restored[0] = agent;
        if (board) restored.push(board);
        workspace.update((current) => ({
          ...current,
          tabs: restored,
          activeTabId: restored[0].id,
        }));
        templateApplied.current = false;
      }
      if (selectedTarget && workspace.getSnapshot().tabs.length === 0) {
        const start: WorkspaceTab = {
          id: `start:${randomUuid()}`,
          kind: "start",
          title: "Start",
          target: selectedTarget,
        };
        workspace.update((current) => ({
          ...current,
          tabs: [start],
          activeTabId: start.id,
        }));
      }
    }
    return dock.observe({
      onActive: activateTab,
      onRemoveGroup,
    });
  };

  useEffect(() => {
    if (!dock.api || isMobile || layoutLoading || loadedLayoutScope !== scope)
      return;
    dock.sync();
  }, [
    tabs,
    activeTabId,
    dock,
    layoutLoading,
    isMobile,
    loadedLayoutScope,
    scope,
  ]);

  const saveTemplateRef =
    useRef<() => WorktreeLayoutTemplate | undefined>(undefined);
  saveTemplateRef.current = () => {
    const layout = dock.api?.toJSON();
    if (!layout) return;
    const displayTabs = displayTabsRef.current;
    const candidates = displayTabs.filter(
      (tab) => tab.kind === "terminal" && tab.cli && !tab.childId,
    );
    const agent =
      candidates[0] ?? displayTabs.find((tab) => tab.kind === "start");
    const slots: LayoutSlot[] = [];
    const mapped = new Map<string, string>();
    const seen = new Set<string>();
    for (const panel of Object.values(layout.panels)) {
      const tab = displayTabs.find((item) => item.id === panel.params?.tabId);
      if (
        !tab ||
        panel.id.includes(":split:") ||
        panel.id.includes(":reading:") ||
        seen.has(tab.id)
      )
        continue;
      let kind: LayoutSlotKind;
      if (tab.id === agent?.id) kind = "agent";
      else if (tab.kind === "terminal" && !tab.cli && !tab.childId)
        kind = "terminal";
      else if (["files", "git", "board", "issues", "ci"].includes(tab.kind))
        kind = tab.kind as LayoutSlotKind;
      else continue;
      if (kind !== "terminal" && slots.some((slot) => slot.kind === kind))
        continue;
      seen.add(tab.id);
      const id = `slot-${slots.length + 1}`;
      slots.push({ id, kind });
      mapped.set(panel.id, id);
    }
    const portable = pruneLayout(layout, mapped);
    if (!portable) return;
    const activePanel = activeDockPanelId(dock.api);
    const selected = (
      node: SerializedDockview["grid"]["root"],
    ): string | undefined =>
      Array.isArray(node.data)
        ? node.data.map(selected).find(Boolean)
        : node.data.id === portable.activeGroup
          ? node.data.activeView
          : undefined;
    return {
      version: 1,
      layout: portable,
      slots,
      activeSlot: mapped.get(activePanel ?? "") ?? selected(portable.grid.root),
    };
  };

  useEffect(
    () =>
      worktreeLayoutDefault.register(
        selectedTarget &&
          !isMobile &&
          !nativeMobile &&
          !teamsHost &&
          !layoutLoading &&
          loadedLayoutScope === scope
          ? () => saveTemplateRef.current?.()
          : undefined,
      ),
    [
      selectedTarget,
      isMobile,
      nativeMobile,
      teamsHost,
      layoutLoading,
      loadedLayoutScope,
      scope,
    ],
  );

  return {
    forgetRetainedPreview,
    layoutScope,
    initialMobileStart,
    layoutLoading,
    loadedLayoutScope,
    layoutError,
    closedPanels,
    prefetchLayout,
    loadTargetLayout,
    retryLayoutSave: layoutSaves.flush,
    discardLayout,
    onDockReady,
    readScopeLayout,
    updateScopeLayout,
  };
}
