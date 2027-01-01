import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import type {
  ChildSummary,
  CliExternalSession,
  CliSummary,
  HostInfo,
  Team,
  TerminalEvent,
  TerminalListResult,
  TerminalShell,
  TerminalSummary,
  WorkspaceCommand,
} from "@iori/protocol";
import { normalizeBrowserPreviewUrl } from "@iori/protocol";
import type { ShellStatus } from "../CliLauncher.tsx";
import { connection } from "../connection.ts";
import type { DockContextValue, DropDirection } from "../DockLayout.tsx";
import { samePath } from "../host-path.ts";
import { randomUuid } from "../random-uuid.ts";
import { childCliStatus } from "../teams/children.ts";
import { useTerminalClose } from "../terminal/terminal-close.tsx";
import { useTerminalCloseAll } from "../terminal/terminal-close-all.tsx";
import {
  terminalShellLabel,
  type NumberedTitles,
} from "../terminal/terminal-disambiguation.ts";
import { terminalDropText } from "../terminal/terminal-drop-path.ts";
import { queueTerminalInput } from "../terminal/terminal-input.ts";
import type { createWorkspaceDockAdapter } from "../workspace-dock-adapter.ts";
import {
  initialTabTitle,
  terminalTitle,
  type WorkspaceTab,
  type WorkspaceTarget,
  type WorkspaceViewKind,
} from "../workspace-panel.tsx";
import {
  addWorkspaceTab,
  closeMobileWorkspaceTab,
  closeWorkspaceTab,
  finalScreenTab,
  forgetWorkspacePanelState,
  missingWorkspaceTerminals,
  rememberWorkspaceTerminal,
  replaceWorkspaceStartTab,
  terminalWorkspaceTab,
  type createWorkspaceStore,
} from "../workspace-state.ts";
import {
  findDockGroup,
  dockPanelTabId,
  type DockGroup,
} from "./dock-adapter.ts";
import { isCurrentFocusRequest, selectedTabFocus } from "./tab-focus.ts";
import {
  terminalTabId,
  type AttentionRequest,
  type PendingFocusRequest,
} from "./types.ts";

export function useWorkspaceTabs({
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
  connectedHosts,
  terminalLists,
  terminalStatus,
  replacementParent,
  childrenByHost,
  childrenFor,
  numberedTitles,
  currentHostKey,
  isMobile,
  nativeMobile,
  t,
  applyTerminalEventFor,
  loadTerminals,
  reloadClis,
  activateTab,
  setTabVisitHistory,
  setShellPickerOpen,
  setClosedParents,
  removeTerminalRef,
  openAttentionRef,
}: {
  workspace: ReturnType<typeof createWorkspaceStore>;
  dock: ReturnType<typeof createWorkspaceDockAdapter>;
  scope: string;
  layoutScope: MutableRefObject<string>;
  layoutLoading: boolean;
  loadedLayoutScope: string;
  closedPanels: MutableRefObject<Set<string>>;
  selectedTarget?: WorkspaceTarget;
  tabs: WorkspaceTab[];
  hosts: HostInfo[];
  connectedHosts: string[];
  terminalLists: Record<string, TerminalListResult>;
  terminalStatus: Record<string, ShellStatus>;
  replacementParent: (
    host: string,
    id: string,
    conversation?: string,
  ) => TerminalSummary | undefined;
  childrenByHost: Record<string, ChildSummary[]>;
  childrenFor: (hostKey: string) => ChildSummary[];
  numberedTitles?: NumberedTitles;
  currentHostKey: string;
  isMobile: boolean;
  nativeMobile: boolean;
  t: (key: string) => string;
  applyTerminalEventFor: (hostKey: string, event: TerminalEvent) => void;
  loadTerminals: (hostKey: string) => Promise<void>;
  activateTab: (id: string) => void;
  reloadClis: () => void;
  setTabVisitHistory: (
    update: string[] | ((current: string[]) => string[]),
  ) => void;
  setShellPickerOpen: (open: boolean) => void;
  setClosedParents: Dispatch<SetStateAction<Record<string, Set<string>>>>;
  removeTerminalRef: MutableRefObject<
    (hostKey: string, id: string, processExited?: boolean) => void
  >;
  openAttentionRef: MutableRefObject<
    (item?: AttentionRequest) => Promise<void>
  >;
}) {
  const [terminalError, setTerminalError] = useState("");
  // The launcher item whose start waits for the Host, in the layout scope it
  // was pressed in.
  const [launching, setLaunching] = useState<{ scope: string; item: string }>();
  // Terminals the user just opened take the Host size from this view once.
  const [claimTerminals, setClaimTerminals] = useState<Set<string>>(
    () => new Set(),
  );
  // PC and Mobile layouts recreate their panes, but a Terminal's logical view
  // in this Client keeps its identity. A different Client has its own IDs.
  const terminalViews = useRef(
    new Map<string, { id: string; lastScreen?: string }>(),
  );
  useEffect(() => {
    for (const key of terminalViews.current.keys()) {
      if (!hosts.some((host) => key.startsWith(host.publicKey + ":")))
        terminalViews.current.delete(key);
    }
  }, [hosts]);

  const terminalList = terminalLists[currentHostKey];
  const shells = terminalList?.shells ?? [];
  const targetTerminals = useMemo(
    () =>
      selectedTarget
        ? (terminalList?.terminals ?? []).filter((terminal) =>
            samePath(terminal.worktreePath ?? terminal.cwd, selectedTarget.cwd),
          )
        : [],
    [selectedTarget, terminalList],
  );
  const targetTerminalsRef = useRef(targetTerminals);
  targetTerminalsRef.current = targetTerminals;
  const shellLabel = terminalShellLabel(shells);

  // Opening a view on PC moves focus into it, as in VS Code. Mobile does not,
  // so the keyboard does not open by itself.
  const [pendingFocus, setFocusRequest] = useState<PendingFocusRequest>();
  const focusRef = useRef<PendingFocusRequest>(undefined);
  const focusNonceRef = useRef(0);
  const clearFocus = useCallback(() => {
    focusRef.current = undefined;
    setFocusRequest(undefined);
  }, []);
  const focusConsumed = useCallback(
    (nonce: number) => {
      const request = focusRef.current;
      if (request?.nonce !== nonce) return false;
      clearFocus();
      return isCurrentFocusRequest(
        request,
        layoutScope.current,
        workspace.getSnapshot().activeTabId,
      );
    },
    [clearFocus, layoutScope, workspace],
  );
  const requestFocus = useCallback(
    (tabId: string) => {
      if (nativeMobile || isMobile) {
        clearFocus();
        return;
      }
      const request = { scope, tabId, nonce: ++focusNonceRef.current };
      focusRef.current = request;
      setFocusRequest(request);
    },
    [clearFocus, isMobile, nativeMobile, scope],
  );
  const requestTabFocus = useCallback(
    (tabId: string, allowFocus = true) => {
      const target = selectedTabFocus(
        tabId,
        workspace
          .getSnapshot()
          .tabs.some((tab) => tab.id === tabId && tab.kind === "terminal"),
        allowFocus,
        nativeMobile || isMobile,
      );
      if (target) requestFocus(target);
      else clearFocus();
    },
    [clearFocus, isMobile, nativeMobile, requestFocus, workspace],
  );
  const focusRequest = isCurrentFocusRequest(
    pendingFocus,
    scope,
    workspace.getSnapshot().activeTabId,
  )
    ? pendingFocus
    : undefined;
  useEffect(() => {
    if (pendingFocus && !focusRequest && focusRef.current === pendingFocus)
      clearFocus();
  }, [clearFocus, focusRequest, pendingFocus]);

  const showPanel = useCallback(
    (id: string) => {
      activateTab(id);
      dock.select(id);
    },
    [activateTab, dock],
  );

  const addTab = useCallback(
    (
      tab: WorkspaceTab,
      groupId?: string,
      direction: DropDirection = "within",
    ) => {
      dock.pendingPosition = groupId ? { groupId, direction } : undefined;
      const next = workspace.update((current) => addWorkspaceTab(current, tab));
      const opened = tab.terminalId
        ? (terminalWorkspaceTab(
            next,
            tab.target.host.publicKey,
            tab.terminalId,
          ) ?? tab)
        : tab;
      activateTab(opened.id);
      requestFocus(opened.id);
      setShellPickerOpen(false);
    },
    [activateTab, dock, requestFocus, setShellPickerOpen, workspace],
  );

  const previousTabByStartTab = useRef(new Map<string, string>());
  useEffect(() => {
    for (const id of previousTabByStartTab.current.keys()) {
      if (!tabs.some((tab) => tab.id === id))
        previousTabByStartTab.current.delete(id);
    }
  }, [tabs]);

  const addStartTab = (groupId: string) => {
    const group = dock.api?.getGroup(groupId);
    if (!selectedTarget || !group) return;
    const existing = workspace
      .getSnapshot()
      .tabs.find(
        (tab) =>
          tab.kind === "start" &&
          group.panels.some((panel) => dockPanelTabId(panel) === tab.id),
      );
    const previous = group.activePanel && dockPanelTabId(group.activePanel);
    const id = existing?.id ?? `start:${randomUuid()}`;
    if (previous && previous !== id)
      previousTabByStartTab.current.set(id, previous);
    if (existing) {
      reloadClis();
      showPanel(id);
      requestFocus(id);
    } else {
      addTab(
        { id, kind: "start", title: "Start", target: selectedTarget },
        groupId,
      );
    }
  };

  const replaceStart = useCallback(
    (startId: string, tab: WorkspaceTab) => {
      const alreadyOpen =
        tab.id !== startId &&
        workspace.getSnapshot().tabs.some((item) => item.id === tab.id);
      workspace.update((current) =>
        replaceWorkspaceStartTab(current, startId, tab),
      );
      dock.replaceTab(startId, tab, alreadyOpen);
    },
    [dock, workspace],
  );

  const focusPreview = useCallback(
    (url?: string) => {
      const existing = workspace
        .getSnapshot()
        .tabs.find((tab) => tab.kind === "preview" && tab.preview?.url === url);
      if (!existing) return;
      showPanel(existing.id);
      requestFocus(existing.id);
      setShellPickerOpen(false);
      return existing.id;
    },
    [workspace, showPanel, requestFocus, setShellPickerOpen],
  );

  const openPreview = useCallback(
    (address?: string, groupId?: string, startTabId?: string) => {
      if (!selectedTarget) return;
      const normalized = address && normalizeBrowserPreviewUrl(address);
      const url = normalized && normalized.ok ? normalized.url : undefined;
      const existing = focusPreview(url);
      if (existing) return existing;
      const tab: WorkspaceTab = {
        id: `preview:${randomUuid()}`,
        kind: "preview",
        target: selectedTarget,
        title: initialTabTitle("preview"),
        preview: { url },
      };
      if (startTabId) {
        replaceStart(startTabId, tab);
        showPanel(tab.id);
        requestFocus(tab.id);
      } else addTab(tab, groupId);
      return tab.id;
    },
    [
      selectedTarget,
      focusPreview,
      replaceStart,
      showPanel,
      requestFocus,
      addTab,
    ],
  );

  const addPanel = useCallback(
    (
      kind: Exclude<WorkspaceViewKind, "terminal">,
      groupId?: string,
      direction: DropDirection = "within",
      startTabId?: string,
    ) => {
      if (!selectedTarget) return;
      if (kind === "preview")
        return openPreview(undefined, groupId, startTabId);
      const existing = workspace
        .getSnapshot()
        .tabs.find((tab) => tab.kind === kind);
      // A new reading view keeps the panel's ID, which also owns its saved reading position.
      const tab = existing ?? {
        id: startTabId ?? `${kind}:${randomUuid()}`,
        kind,
        title: initialTabTitle(
          kind === "file" || kind === "start" ? "git" : kind,
        ),
        target: selectedTarget,
      };
      if (startTabId) replaceStart(startTabId, tab);
      if (existing || startTabId) {
        const group = findDockGroup(dock.api, groupId);
        if (existing && group && !startTabId && kind === "issues")
          dock.move(tab.id, group, direction);
        showPanel(tab.id);
        requestFocus(tab.id);
      } else {
        addTab(tab, groupId, direction);
      }
      return tab.id;
    },
    [
      addTab,
      dock,
      openPreview,
      replaceStart,
      requestFocus,
      selectedTarget,
      showPanel,
      workspace,
    ],
  );

  const openFinalScreen = useCallback(
    (
      terminalId: string,
      child?: ChildSummary,
      group?: DockGroup,
      direction: DropDirection = "within",
    ) => {
      if (!selectedTarget) return;
      const tab = finalScreenTab(
        selectedTarget,
        terminalId,
        t("Final screen"),
        child,
      );
      if (workspace.getSnapshot().tabs.some((entry) => entry.id === tab.id)) {
        if (group) dock.move(tab.id, group, direction);
        showPanel(tab.id);
        requestFocus(tab.id);
      } else addTab(tab, group?.id, direction);
    },
    [selectedTarget, workspace, dock, showPanel, requestFocus, addTab, t],
  );

  // One tab per Terminal: opening a Terminal that has a tab moves to it.
  const openTerminal = useCallback(
    (
      summary: TerminalSummary,
      groupId?: string,
      direction: DropDirection = "within",
      launch?: { startTabId?: string; activeAtStart?: string },
    ) => {
      if (!selectedTarget) return;
      let preserveOtherActiveTab = false;
      if (launch) {
        const snapshot = workspace.getSnapshot();
        preserveOtherActiveTab =
          !isMobile &&
          launch.activeAtStart !== undefined &&
          snapshot.activeTabId !== "" &&
          snapshot.activeTabId !== launch.activeAtStart;
        if (
          launch.startTabId &&
          snapshot.tabs.some(
            (tab) => tab.kind === "start" && tab.id === launch.startTabId,
          )
        ) {
          const id =
            terminalWorkspaceTab(
              snapshot,
              selectedTarget.host.publicKey,
              summary.id,
            )?.id ?? terminalTabId(summary.id);
          replaceStart(launch.startTabId, {
            id,
            kind: "terminal",
            title: summary.runCommand?.name || summary.title || summary.shell,
            terminalId: summary.id,
            teamConversation: summary.teamChild
              ? undefined
              : summary.teamConversation,
            target: selectedTarget,
          });
        }
        if (
          summary.teamConversation &&
          !isMobile &&
          !workspace.getSnapshot().tabs.some((tab) => tab.kind === "board")
        ) {
          workspace.update((current) =>
            addWorkspaceTab(current, {
              id: `board:${randomUuid()}`,
              kind: "board",
              title: "Board",
              target: selectedTarget,
            }),
          );
        }
      }
      if (scope)
        workspace.update((current) =>
          rememberWorkspaceTerminal(current, summary.id),
        );
      setClaimTerminals((current) => new Set(current).add(summary.id));
      const id =
        terminalWorkspaceTab(
          workspace.getSnapshot(),
          selectedTarget.host.publicKey,
          summary.id,
        )?.id ?? terminalTabId(summary.id);
      if (workspace.getSnapshot().tabs.some((tab) => tab.id === id)) {
        if (!preserveOtherActiveTab) {
          showPanel(id);
          requestFocus(id);
        }
        return;
      }
      addTab(
        {
          id,
          kind: "terminal",
          title: summary.runCommand?.name || summary.title || summary.shell,
          terminalId: summary.id,
          teamConversation: summary.teamChild
            ? undefined
            : summary.teamConversation,
          target: selectedTarget,
        },
        groupId,
        direction,
      );
    },
    [
      addTab,
      replaceStart,
      isMobile,
      requestFocus,
      scope,
      selectedTarget,
      showPanel,
      workspace,
    ],
  );

  // A new Terminal starts in the selected worktree (or an explicit subfolder).
  // The result is applied once; a failed request is reported and never sent again automatically.
  const createTerminal = useCallback(
    async (
      shellId?: string,
      groupId?: string,
      direction?: DropDirection,
      cli?: Pick<CliSummary, "id"> & { sessionId?: string },
      team?: Team,
      startTabId?: string,
      cwdOverride?: string,
    ) => {
      if (!selectedTarget) return;
      const target = selectedTarget;
      const cwd = cwdOverride ?? target.cwd;
      const hostKey = target.host.publicKey;
      const startedIn = layoutScope.current;
      const activeAtStart = workspace.getSnapshot().activeTabId;
      setTerminalError("");
      const reportFailure = () => {
        if (layoutScope.current === startedIn)
          setTerminalError(
            team
              ? "Could not start the team. Check its orchestrator CLI settings and try again."
              : cli
                ? "Could not start the CLI. Check its settings and try again."
                : "Could not create a terminal. Check the folder and try again.",
          );
      };
      const item = team
        ? `team:${team.id}`
        : cli?.sessionId
          ? `session:${cli.id}:${cli.sessionId}`
          : cli
            ? `cli:${cli.id}`
            : `shell:${shellId ?? ""}`;
      setLaunching({ scope: startedIn, item });
      try {
        const result = team
          ? await connection.requestHost(hostKey, "team.launch", {
              cwd,
              teamId: team.id,
            })
          : cli
            ? await connection.requestHost(hostKey, "cli.launch", {
                cwd,
                cliId: cli.id,
                ...(cli.sessionId ? { sessionId: cli.sessionId } : {}),
              })
            : await connection.requestHost(hostKey, "terminal.create", {
                cwd,
                ...(shellId ? { shell: shellId } : {}),
              });
        if (!result?.ok) return reportFailure();
        const terminal = result.result.terminal;
        applyTerminalEventFor(hostKey, { type: "terminal.created", terminal });
        if (layoutScope.current === startedIn) {
          openTerminal(
            terminal,
            groupId,
            direction,
            cli?.sessionId && !startTabId
              ? undefined
              : { startTabId, activeAtStart },
          );
          setShellPickerOpen(false);
        }
      } catch {
        reportFailure();
      } finally {
        setLaunching((current) =>
          current?.item === item && current.scope === startedIn
            ? undefined
            : current,
        );
      }
    },
    [
      applyTerminalEventFor,
      layoutScope,
      openTerminal,
      selectedTarget,
      setShellPickerOpen,
      workspace,
    ],
  );

  const resumeExternalSession = useCallback(
    (
      session: CliExternalSession,
      groupId?: string,
      direction?: DropDirection,
      startTabId?: string,
    ) =>
      createTerminal(
        undefined,
        groupId,
        direction,
        { id: session.cliId, sessionId: session.sessionId },
        undefined,
        startTabId,
        session.cwd,
      ),
    [createTerminal],
  );

  const runCommand = useCallback(
    async (
      command: WorkspaceCommand,
      groupId?: string,
      direction?: DropDirection,
      startTabId?: string,
    ) => {
      if (!selectedTarget) return;
      const existingRunning = targetTerminalsRef.current.find(
        (terminal) =>
          terminal.runCommand?.commandId === command.id &&
          terminal.runCommand.state === "running",
      );
      if (existingRunning) {
        openTerminal(
          existingRunning,
          groupId,
          direction,
          startTabId ? { startTabId } : undefined,
        );
        setShellPickerOpen(false);
        return;
      }
      const target = selectedTarget;
      const cwd = target.cwd;
      const hostKey = target.host.publicKey;
      const startedIn = layoutScope.current;
      const activeAtStart = workspace.getSnapshot().activeTabId;
      setTerminalError("");
      const reportFailure = () => {
        if (layoutScope.current === startedIn)
          setTerminalError(
            "Could not run the command. Check the command and try again.",
          );
      };
      const item = `command:${command.id}`;
      setLaunching({ scope: startedIn, item });
      try {
        const result = await connection.requestHost(
          hostKey,
          "workspace.commands.run",
          { cwd, commandId: command.id },
        );
        if (!result?.ok) return reportFailure();
        const terminal = result.result.terminal;
        applyTerminalEventFor(hostKey, { type: "terminal.created", terminal });
        if (layoutScope.current === startedIn) {
          openTerminal(terminal, groupId, direction, {
            startTabId,
            activeAtStart,
          });
          setShellPickerOpen(false);
        }
      } catch {
        reportFailure();
      } finally {
        setLaunching((current) =>
          current?.item === item && current.scope === startedIn
            ? undefined
            : current,
        );
      }
    },
    [
      applyTerminalEventFor,
      layoutScope,
      openTerminal,
      selectedTarget,
      setShellPickerOpen,
      workspace,
    ],
  );

  const changeCommandTerminalFor = useCallback(
    async (
      hostKey: string,
      terminalId: string,
      restart: boolean,
      report?: (error: string) => void,
    ): Promise<boolean> => {
      if (!hostKey) return false;
      report?.("");
      const running =
        terminalLists[hostKey]?.terminals.find(
          (terminal) => terminal.id === terminalId,
        )?.runCommand?.state === "running";
      const result = await connection
        .requestHost(
          hostKey,
          restart ? "workspace.commands.restart" : "workspace.commands.stop",
          { terminalId },
        )
        .catch(() => undefined);
      if (!result?.ok) {
        report?.(
          !restart
            ? "Could not stop the command. Retry."
            : running
              ? "Could not restart the command."
              : "Could not rerun the command. Retry.",
        );
        return false;
      }
      applyTerminalEventFor(hostKey, {
        type: "terminal.updated",
        terminal: result.result.terminal,
      });
      return true;
    },
    [applyTerminalEventFor, terminalLists],
  );

  const restartCommand = useCallback(
    (terminalId: string, report: (error: string) => void = setTerminalError) =>
      changeCommandTerminalFor(currentHostKey, terminalId, true, report),
    [changeCommandTerminalFor, currentHostKey],
  );

  const stopCommand = useCallback(
    (terminalId: string, report: (error: string) => void = setTerminalError) =>
      changeCommandTerminalFor(currentHostKey, terminalId, false, report),
    [changeCommandTerminalFor, currentHostKey],
  );

  const chooseShell = useCallback(
    (shell: TerminalShell) => {
      const pending = dock.pendingPosition;
      dock.pendingPosition = undefined;
      void createTerminal(shell.id, pending?.groupId, pending?.direction);
    },
    [createTerminal, dock],
  );

  const closeTab = useCallback(
    (id: string, panelId?: string, preservePane = false) => {
      const api = dock.api;
      const wasActive = !!panelId && api?.activePanel?.id === panelId;
      dock.close(id, {
        panelId,
        preservePane,
        onLastPanel: selectedTarget
          ? (groupId) =>
              addTab(
                {
                  id: `start:${randomUuid()}`,
                  kind: "start",
                  title: "Start",
                  target: selectedTarget,
                },
                groupId,
              )
          : undefined,
        onPanelClose: (closedId) => {
          closedPanels.current.add(closedId);
          workspace.update((current) =>
            forgetWorkspacePanelState(current, closedId),
          );
        },
      });
      if (panelId && api) {
        if (wasActive) requestTabFocus(api.activePanel?.params?.tabId ?? "");
        return;
      }
      workspace.update((current) =>
        api
          ? closeWorkspaceTab(current, id)
          : closeMobileWorkspaceTab(current, id, preservePane),
      );
      setTabVisitHistory((current) => current.filter((tabId) => tabId !== id));
      if (
        !api &&
        workspace.getSnapshot().tabs.length === 0 &&
        selectedTarget &&
        !(preservePane && workspace.getSnapshot().layout)
      )
        addTab({
          id: `start:${randomUuid()}`,
          kind: "start",
          title: "Start",
          target: selectedTarget,
        });
    },
    [
      addTab,
      closedPanels,
      dock,
      requestTabFocus,
      selectedTarget,
      setTabVisitHistory,
      workspace,
    ],
  );

  const cancelStartTab = (id: string) => {
    const panel = dock.api?.panels.find((item) => dockPanelTabId(item) === id);
    if (!panel || panel.group.panels.length < 2) return;
    const previous = previousTabByStartTab.current.get(id);
    const group = panel.group;
    closeTab(id);
    const next =
      group.panels.find(
        (item) => previous && dockPanelTabId(item) === previous,
      ) ?? group.activePanel;
    const nextId = next && dockPanelTabId(next);
    if (nextId) {
      showPanel(nextId);
      requestFocus(nextId);
    }
  };

  // The Terminal was closed or ended: its tab and row go away together.
  const removeTerminal = useCallback(
    (hostKey: string, terminalId: string, processExited = false) => {
      terminalViews.current.delete(`${hostKey}:${terminalId}`);
      applyTerminalEventFor(hostKey, { type: "terminal.closed", terminalId });
      const tab = terminalWorkspaceTab(
        workspace.getSnapshot(),
        hostKey,
        terminalId,
      );
      if (tab) closeTab(tab.id, undefined, processExited);
    },
    [applyTerminalEventFor, closeTab, workspace],
  );

  removeTerminalRef.current = removeTerminal;

  const onTerminalsClosed = (hostKey: string, terminalIds: string[]) => {
    setClosedParents((current) => ({
      ...current,
      [hostKey]: new Set([...(current[hostKey] ?? []), ...terminalIds]),
    }));
    for (const terminalId of terminalIds) removeTerminal(hostKey, terminalId);
  };

  const terminalClose = useTerminalClose({
    onRefresh: (hostKey) => void loadTerminals(hostKey),
    onClosed: (hostKey, terminalId) => onTerminalsClosed(hostKey, [terminalId]),
    onError: setTerminalError,
    t,
  });

  const terminalCloseAll = useTerminalCloseAll({
    connectionIdOf: (key) =>
      connectedHosts.includes(key) ? connection.connectionIdOf(key) : undefined,
    terminalLists,
    childTerminalIdsOf: (key) =>
      new Set(childrenFor(key).flatMap((child) => child.terminalId ?? [])),
    onClosed: onTerminalsClosed,
    onRefresh: (hostKey) => void loadTerminals(hostKey),
    t,
  });
  const closeAllTerminals = (
    host: HostInfo,
    paths: string[],
    label: string,
    worktreeLabels?: Record<string, string>,
  ) => terminalCloseAll.request(host.publicKey, paths, label, worktreeLabels);

  const recentTerminal = useCallback(
    () =>
      targetTerminalsRef.current.find(
        (terminal) => terminal.id === workspace.getSnapshot().lastTerminalId,
      ) ?? targetTerminalsRef.current.at(-1),
    [workspace],
  );

  const splitGroup = (group: DockGroup, direction: "right" | "below") => {
    if (!selectedTarget) return;
    addTab(
      {
        id: `start:${randomUuid()}`,
        kind: "start",
        title: "Start",
        target: selectedTarget,
      },
      group.id,
      direction,
    );
  };

  const dropSidebarView: DockContextValue["dropSidebarView"] = (
    payload,
    group,
    direction,
  ) => {
    const target = selectedTarget;
    if (
      !target ||
      payload.hostKey !== target.host.publicKey ||
      payload.workspacePath !== target.folder.workspacePath ||
      payload.worktreePath !== target.worktree.path
    ) {
      if (payload.terminalId) {
        const host = hosts.find((item) => item.publicKey === payload.hostKey);
        const terminal = terminalLists[
          payload.hostKey ?? currentHostKey
        ]?.terminals.find((item) => item.id === payload.terminalId);
        if (host && terminal) void openAttentionRef.current({ host, terminal });
      }
      return;
    }
    const summary =
      payload.kind !== "terminal"
        ? undefined
        : payload.terminalId
          ? terminalLists[currentHostKey]?.terminals.find(
              (terminal) => terminal.id === payload.terminalId,
            )
          : recentTerminal();
    const existing =
      payload.kind === "terminal"
        ? summary &&
          workspace
            .getSnapshot()
            .tabs.find((tab) => tab.terminalId === summary.id)
        : workspace.getSnapshot().tabs.find((tab) => tab.kind === payload.kind);
    if (existing) {
      dock.move(existing.id, group, direction);
      activateTab(existing.id);
      requestTabFocus(existing.id);
      if (summary && scope)
        workspace.update((current) =>
          rememberWorkspaceTerminal(current, summary.id),
        );
      return;
    }
    if (payload.kind === "terminal") {
      if (summary) openTerminal(summary, group.id, direction);
      else if (!payload.terminalId)
        void createTerminal(undefined, group.id, direction);
      return;
    }
    addPanel(payload.kind, group.id, direction);
  };

  const dropPath: DockContextValue["dropPath"] = (tab, drag) => {
    const hostKey = tab.target.host.publicKey;
    const summary = terminalLists[hostKey]?.terminals.find(
      (terminal) => terminal.id === tab.terminalId,
    );
    if (!summary || drag.hostKey !== hostKey) return;
    const text = terminalDropText(
      drag.absolutePath,
      summary.cwdFromShell ? summary.cwd : undefined,
      summary.shell,
    );
    if (text === undefined) return;
    queueTerminalInput(summary.id, text);
    showPanel(tab.id);
    requestFocus(tab.id);
  };

  const sendPathToTerminal = useCallback(
    (absolutePath: string, worktreePath: string) => {
      if (!selectedTarget) return;
      const hostKey = selectedTarget.host.publicKey;
      const allTerminals = terminalLists[hostKey]?.terminals ?? [];
      const matching = allTerminals.filter(
        (terminal) =>
          !terminal.teamChild &&
          samePath(terminal.worktreePath ?? terminal.cwd, worktreePath),
      );
      const lastId = workspace.getSnapshot().lastTerminalId;
      const summary =
        matching.find((terminal) => terminal.id === lastId) ??
        matching.at(-1) ??
        recentTerminal();
      if (!summary) return;
      const text = terminalDropText(
        absolutePath,
        summary.cwdFromShell ? summary.cwd : undefined,
        summary.shell,
      );
      if (text === undefined) return;
      queueTerminalInput(summary.id, text);
      openTerminal(summary);
    },
    [openTerminal, recentTerminal, selectedTarget, terminalLists, workspace],
  );

  const childStates = useRef(new Map<string, ChildSummary["state"]>());
  const finishedChildTabs = useRef(
    new Map<string, { hostKey: string; cwd: string; terminalId: string }>(),
  );
  useEffect(() => {
    for (const [hostKey, children] of Object.entries(childrenByHost))
      for (const child of children) {
        const key = JSON.stringify([hostKey, child.id]);
        const previous = childStates.current.get(key);
        childStates.current.set(key, child.state);
        // The initial list is history; only a transition seen here closes a tab.
        if (
          previous &&
          previous !== "finished" &&
          child.state === "finished" &&
          child.terminalId
        ) {
          finishedChildTabs.current.set(key, {
            hostKey,
            cwd: child.parentCwd,
            terminalId: child.terminalId,
          });
        }
      }
  }, [childrenByHost]);

  useEffect(() => {
    if (!selectedTarget || layoutLoading || loadedLayoutScope !== scope) return;
    for (const [key, child] of finishedChildTabs.current) {
      if (
        child.hostKey !== selectedTarget.host.publicKey ||
        !samePath(child.cwd, selectedTarget.cwd)
      )
        continue;
      finishedChildTabs.current.delete(key);
      if (
        workspace
          .getSnapshot()
          .tabs.some((tab) => tab.terminalId === child.terminalId)
      )
        closeTab(terminalTabId(child.terminalId), undefined, true);
    }
  }, [
    childrenByHost,
    closeTab,
    selectedTarget,
    layoutLoading,
    loadedLayoutScope,
    scope,
    workspace,
  ]);

  // Tabs of Terminals that no longer exist on the Host leave the layout.
  useEffect(() => {
    if (
      !terminalList ||
      terminalStatus[currentHostKey] !== "loaded" ||
      loadedLayoutScope !== scope
    )
      return;
    const ids = new Set(terminalList.terminals.map((terminal) => terminal.id));
    // Keep the tab ID, Dockview placement and selection. Only the Terminal
    // bound to that tab changes, also when reconnecting after a handoff.
    const missing = missingWorkspaceTerminals({ tabs }, ids);
    const replacements = new Map<string, TerminalSummary>();
    for (const tab of missing) {
      const next = replacementParent(
        currentHostKey,
        tab.terminalId!,
        tab.teamConversation,
      );
      if (next) replacements.set(tab.terminalId!, next);
    }
    const last = workspace.getSnapshot().lastTerminalId;
    if (last && !ids.has(last) && !replacements.has(last)) {
      const next = replacementParent(currentHostKey, last);
      if (next) replacements.set(last, next);
    }
    if (replacements.size) {
      workspace.update((current) => ({
        ...current,
        tabs: current.tabs.map((tab) => {
          const next = tab.terminalId && replacements.get(tab.terminalId);
          return next
            ? {
                ...tab,
                terminalId: next.id,
                title: next.title || next.shell,
                teamConversation: next.teamConversation,
              }
            : tab;
        }),
        lastTerminalId:
          replacements.get(current.lastTerminalId ?? "")?.id ??
          current.lastTerminalId,
      }));
    }
    // A launch can update the store before this effect runs. Only compare
    // tabs from this render with the Host list from the same render.
    for (const tab of missing) {
      terminalViews.current.delete(
        `${tab.target.host.publicKey}:${tab.terminalId}`,
      );
      if (replacements.has(tab.terminalId!)) continue;
      closeTab(tab.id);
    }
  }, [
    closeTab,
    terminalList,
    terminalStatus,
    replacementParent,
    workspace,
    currentHostKey,
    loadedLayoutScope,
    scope,
    tabs,
  ]);

  // Terminal tabs carry the title the shell reports.
  const displayTabs = tabs.map((tab) => {
    if (tab.kind === "preview") {
      const url =
        tab.preview?.url && normalizeBrowserPreviewUrl(tab.preview.url);
      const address = url && url.ok ? new URL(url.url) : undefined;
      const suffix = address?.port ? `:${address.port}` : address?.hostname;
      const title = t("Web Preview");
      return { ...tab, title: suffix ? `${title} · ${suffix}` : title };
    }
    if (tab.kind !== "terminal") return tab;
    const summary = terminalList?.terminals.find(
      (terminal) => terminal.id === tab.terminalId,
    );
    const child = childrenFor(currentHostKey).find(
      (item) => item.terminalId === tab.terminalId,
    );
    const numbered = summary && numberedTitles?.get(summary.id);
    return summary
      ? {
          ...tab,
          title: child
            ? `${child.role} · ${child.title}`
            : summary.runCommand
              ? summary.runCommand.name
              : terminalTitle(summary.title) ||
                summary.cli?.name ||
                shellLabel(summary.shell),
          ...numbered,
          childId: child?.id ?? summary.teamChild,
          canStopChild:
            !!child && !["finished", "stopped"].includes(child.state),
          cli: child?.cli ?? summary.cli,
          cliStatus: connectedHosts.includes(currentHostKey)
            ? child
              ? childCliStatus(child)
              : summary.cliStatus
            : undefined,
          runCommand: summary.runCommand,
        }
      : tab;
  });

  const launchingItem = launching?.scope === scope ? launching.item : undefined;

  return {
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
    requestTabFocus,
    clearFocus,
    showPanel,
    addStartTab,
    cancelStartTab,
    addTab,
    addPanel,
    browserPreview: {
      open: openPreview,
      openUrl: (tabId: string, url: string) => {
        if (focusPreview(url)) return true;
        workspace.updatePreview(tabId, { url });
        return false;
      },
      update: workspace.updatePreview,
      openTerminal: () => {
        const shells = targetTerminals.filter(
          (item) =>
            !item.cli &&
            !item.teamChild &&
            !item.runCommand &&
            (!item.state || item.state === "running"),
        );
        const terminal =
          shells.find(
            (item) => item.id === workspace.getSnapshot().lastTerminalId,
          ) ?? shells.at(-1);
        if (terminal) openTerminal(terminal);
        else void createTerminal();
      },
    },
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
    terminalCloseAllDialog: terminalCloseAll.dialog,
    closeAllTerminals,
    splitGroup,
    dropSidebarView,
    dropPath,
    sendPathToTerminal,
    displayTabs,
  };
}
