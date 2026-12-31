import { maintenanceTerminals } from "../updates/terminals.ts";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type {
  ChildSummary,
  CliSummary,
  Event as HostEvent,
  FolderHistoryItem,
  HostInfo,
  TeamHandoffResult,
  TerminalEvent,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import type { ShellStatus } from "../CliLauncher.tsx";
import { connection } from "../connection.ts";
import { resolveChildParents } from "./child-parents.ts";
import { readFolderHistory } from "./folder-history.ts";
import { hostPathKey, samePath } from "../host-path.ts";
import {
  WorkspaceHistory,
  loadCachedWorkspaceCatalog,
  type HistoryRequest,
} from "./workspace-cache.ts";
import { webNotifications } from "../web-push.ts";
import { startupTiming } from "../startup-timing.ts";
import { clearCachedTeamsList } from "../teams/teams-list-cache.ts";
import { useTeamChildren } from "../teams/children.ts";
import type {
  TerminalInputPreferences,
  UpdateTerminalInputPreferences,
} from "../terminal/TerminalPane.tsx";
import {
  applyTerminalEvent,
  type ChildDisplayEntry,
  type WorkspaceFrameProps,
  type WorkspaceVerification,
  type HistorySyncState,
} from "./types.ts";

type TerminalRequest = {
  connectionId?: string;
  events: TerminalEvent[];
  promise: Promise<TerminalListResult | undefined>;
};

export function terminalWorkspacePath(
  terminal: TerminalSummary,
  children?: ChildSummary[],
  list?: TerminalListResult,
) {
  const child = children?.find((entry) => entry.terminalId === terminal.id);
  const parent =
    terminal.teamChild && terminal.teamConversation
      ? list?.terminals.find(
          (item) =>
            item.teamConversation === terminal.teamConversation &&
            !item.teamChild,
        )
      : undefined;
  return (
    child?.parentCwd ??
    parent?.worktreePath ??
    parent?.cwd ??
    terminal.worktreePath ??
    terminal.cwd
  );
}

export function useHostData({
  hosts,
  connectedHosts,
  preferredTarget,
  defaultShellChange,
  inputPreferences,
  onInputPreferences,
  onMaintenanceClisReader,
  removeTerminalRef,
  onFolderOpened,
}: {
  hosts: HostInfo[];
  connectedHosts: string[];
  preferredTarget?: { hostKey: string; worktreePath: string };
  defaultShellChange?: { hostKey: string; revision: number };
  inputPreferences?: TerminalInputPreferences;
  onInputPreferences: UpdateTerminalInputPreferences;
  onMaintenanceClisReader: WorkspaceFrameProps["onMaintenanceClisReader"];
  removeTerminalRef: MutableRefObject<
    (hostKey: string, id: string, processExited?: boolean) => void
  >;
  onFolderOpened: (host: HostInfo, folder: FolderHistoryItem) => void;
}) {
  const [terminalLists, setTerminalLists] = useState<
    Record<string, TerminalListResult & { shellsPending?: boolean }>
  >({});
  const [terminalStatus, setTerminalStatus] = useState<
    Record<string, ShellStatus>
  >({});
  const registrations = useRef(new Map<string, WorkspaceHistory>());
  const [historyViews, setHistoryViews] = useState<
    Record<
      string,
      {
        folders: FolderHistoryItem[];
        verifiedFolders: FolderHistoryItem[];
        state: HistorySyncState;
        syncedAt?: number;
        confirmed: boolean;
        error?: string;
      }
    >
  >({});
  const publish = useCallback((key: string) => {
    const history = registrations.current.get(key);
    const view = history && {
      folders: history.folders,
      verifiedFolders: history.verifiedFolders,
      state: history.state,
      syncedAt: history.cachedSyncedAt,
      confirmed: history.hasConfirmedFullHistory,
      error: history.error,
    };
    setHistoryViews((current) => {
      const next = { ...current };
      if (view) next[key] = view;
      else delete next[key];
      return next;
    });
  }, []);
  const {
    histories,
    verifiedHistories,
    historySyncState,
    cachedSyncedAt,
    hasConfirmedFullHistory,
    loadedHistoryHosts,
    historyError,
  } = useMemo(() => {
    const histories: Record<string, FolderHistoryItem[]> = {};
    const verifiedHistories: Record<string, FolderHistoryItem[]> = {};
    const historySyncState: Record<string, HistorySyncState> = {};
    const cachedSyncedAt: Record<string, number | undefined> = {};
    const hasConfirmedFullHistory: Record<string, boolean> = {};
    const historyError: Record<string, string> = {};
    const loadedHistoryHosts: string[] = [];
    for (const [key, view] of Object.entries(historyViews)) {
      histories[key] = view.folders;
      verifiedHistories[key] = view.verifiedFolders;
      historySyncState[key] = view.state;
      cachedSyncedAt[key] = view.syncedAt;
      hasConfirmedFullHistory[key] = view.confirmed;
      if (view.confirmed) loadedHistoryHosts.push(key);
      if (view.error) historyError[key] = view.error;
    }
    return {
      histories,
      verifiedHistories,
      historySyncState,
      cachedSyncedAt,
      hasConfirmedFullHistory,
      loadedHistoryHosts,
      historyError,
    };
  }, [historyViews]);
  const [removeError, setRemoveError] = useState("");
  const [childErrors, setChildErrors] = useState<Record<string, string>>({});
  const [closedParents, setClosedParents] = useState<
    Record<string, Set<string>>
  >({});

  const pendingSidebarOrders = useRef<Record<string, string[] | undefined>>({});
  const terminalRequests = useRef(new Map<string, TerminalRequest>());
  const activeConnections = useRef(new Map<string, string>());
  const mounted = useRef(false);
  const handoffs = useRef(new Map<string, string>());
  const replacementParent = useCallback(
    (hostKey: string, id: string, conversation?: string) => {
      const team =
        conversation ?? handoffs.current.get(JSON.stringify([hostKey, id]));
      return terminalLists[hostKey]?.terminals.find(
        (item) =>
          item.teamConversation &&
          !item.teamChild &&
          (item.teamConversation === team ||
            item.previousParentTerminalId === id),
      );
    },
    [terminalLists],
  );

  // Only received Host lists prune saved input; a disconnected Host retains it.
  useEffect(() => {
    onInputPreferences((current) => {
      if (!current.terminals) return current;
      let changed = false;
      const terminals = { ...current.terminals };
      for (const [hostKey, list] of Object.entries(terminalLists)) {
        const saved = terminals[hostKey];
        if (!saved) continue;
        const ids = new Set(list.terminals.map((terminal) => terminal.id));
        const removed = Object.keys(saved).filter((id) => !ids.has(id));
        if (!removed.length) continue;
        const retained = { ...saved };
        for (const id of removed) {
          const { draft, conversation } = saved[id] ?? {};
          delete retained[id];
          if (!draft) continue;
          const parent = replacementParent(hostKey, id, conversation);
          if (!parent) continue;
          // Restore the Client draft as editable text, never as CLI input.
          // The handoff note is specific to the old Terminal and is discarded.
          retained[parent.id] = {
            ...retained[parent.id],
            conversation: parent.teamConversation,
            live: false,
            draft: [draft, retained[parent.id]?.draft]
              .filter(Boolean)
              .join("\n"),
          };
        }
        changed = true;
        if (Object.keys(retained).length) terminals[hostKey] = retained;
        else delete terminals[hostKey];
      }
      return changed ? { ...current, terminals } : current;
    });
  }, [terminalLists, inputPreferences, onInputPreferences, replacementParent]);

  const childrenByHost = useTeamChildren(connectedHosts, terminalLists);
  useEffect(() => {
    maintenanceTerminals.current = terminalLists;
    return () => {
      maintenanceTerminals.current = {};
    };
  }, [terminalLists]);
  const maintenanceSources = useRef({ terminalLists, childrenByHost });
  maintenanceSources.current = { terminalLists, childrenByHost };
  useEffect(() => {
    onMaintenanceClisReader(() => {
      const { terminalLists, childrenByHost } = maintenanceSources.current;
      const clis: Record<string, Record<string, CliSummary>> = {};
      for (const [host, list] of Object.entries(terminalLists)) {
        clis[host] = Object.fromEntries(
          list.terminals.flatMap((terminal) =>
            terminal.cli ? [[terminal.id, terminal.cli]] : [],
          ),
        );
      }
      for (const [host, children] of Object.entries(childrenByHost)) {
        clis[host] ??= {};
        for (const child of children)
          if (child.terminalId && child.cli)
            clis[host][child.terminalId] = child.cli;
      }
      return clis;
    });
    return () => onMaintenanceClisReader(() => ({}));
  }, [onMaintenanceClisReader]);

  const childTerminalStatuses = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(terminalLists).map(([host, list]) => [
          host,
          new Map(
            list.terminals.map((terminal) => [terminal.id, terminal.cliStatus]),
          ),
        ]),
      ),
    [terminalLists],
  );

  const childDisplay = useMemo<Record<string, ChildDisplayEntry>>(
    () =>
      Object.fromEntries(
        Object.entries(childrenByHost).map(([host, children]) => {
          const byWorktree = new Map<string, ChildSummary[]>();
          const terminalIds = new Set<string>();
          const parentCwds = new Set<string>();
          const childCwds = new Set<string>();
          const displayed = resolveChildParents(
            children,
            terminalLists[host]?.terminals ?? [],
          ).map((child) => ({
            ...child,
            cliStatus: childTerminalStatuses[host]?.get(child.terminalId ?? ""),
          }));
          const parents = new Set(
            (terminalLists[host]?.terminals ?? []).map(
              (terminal) => terminal.id,
            ),
          );
          for (const child of displayed) {
            if (child.terminalId) terminalIds.add(child.terminalId);
            if (!parents.has(child.parentTerminalId)) continue;
            parentCwds.add(hostPathKey(child.parentCwd));
            const closed = closedParents[host]?.has(child.parentTerminalId);
            if (
              !closed &&
              !child.worktreeRemoved &&
              child.createdWorktree !== false &&
              child.cwd &&
              !child.repositoryName &&
              !samePath(child.cwd, child.parentCwd)
            )
              childCwds.add(hostPathKey(child.cwd));
            let list = byWorktree.get(hostPathKey(child.parentCwd));
            if (!list)
              byWorktree.set(hostPathKey(child.parentCwd), (list = []));
            list.push(child);
          }
          return [
            host,
            { displayed, byWorktree, terminalIds, parentCwds, childCwds },
          ];
        }),
      ),
    [childrenByHost, childTerminalStatuses, terminalLists, closedParents],
  );

  const childrenFor = (hostKey: string) =>
    childDisplay[hostKey]?.displayed ?? [];

  const stopChild = async (hostKey: string, child: ChildSummary) => {
    try {
      const result = await connection.requestHost(hostKey, "teams.child.stop", {
        childId: child.id,
      });
      setChildErrors((current) => ({
        ...current,
        [child.id]: result?.ok
          ? ""
          : "Could not stop child. Reconnect and retry.",
      }));
    } catch {
      setChildErrors((current) => ({
        ...current,
        [child.id]: "Could not stop child. Reconnect and retry.",
      }));
    }
  };

  const applyTerminalEventFor = useCallback(
    (hostKey: string, event: TerminalEvent) => {
      setTerminalLists((current) => {
        const list = current[hostKey];
        return list
          ? { ...current, [hostKey]: applyTerminalEvent(list, event) }
          : current;
      });
    },
    [],
  );

  // The response and event describe the same transition. Apply it once,
  // including to any list already in flight, without closing the logical tab.
  const applyHandoff = useCallback(
    (hostKey: string, result: TeamHandoffResult) => {
      const { previousTerminalId, conversationId, terminal } = result;
      const key = JSON.stringify([hostKey, previousTerminalId]);
      if (handoffs.current.has(key)) return;
      handoffs.current.set(key, conversationId);
      const events: TerminalEvent[] = [
        { type: "terminal.closed", terminalId: previousTerminalId },
        { type: "terminal.created", terminal },
      ];
      terminalRequests.current.get(hostKey)?.events.push(...events);
      setTerminalLists((current) => {
        const list = current[hostKey];
        if (
          !list ||
          list.terminals.some(
            (item) =>
              item.teamConversation === conversationId &&
              !item.teamChild &&
              item.id !== previousTerminalId &&
              item.id !== terminal.id,
          )
        )
          return current;
        return {
          ...current,
          [hostKey]: events.reduce(applyTerminalEvent, list),
        };
      });
    },
    [],
  );

  // The sidebar and notification routing consume the same event-adjusted
  // snapshot. Cancelling navigation must leave the sidebar's request running.
  const readTerminals = useCallback((hostKey: string) => {
    const connectionId = connection.connectionIdOf(hostKey);
    const pending = terminalRequests.current.get(hostKey);
    if (pending && pending.connectionId === connectionId)
      return pending.promise;
    const request: TerminalRequest = {
      connectionId,
      events: [],
      promise: read(),
    };
    terminalRequests.current.set(hostKey, request);
    setTerminalStatus((current) => ({
      ...current,
      [hostKey]: current[hostKey] === "loaded" ? "loaded" : "loading",
    }));
    return request.promise;

    async function read() {
      const done = startupTiming?.measure("terminal.list");
      const result = await connection
        .requestHost(hostKey, "terminal.list", {})
        .catch(() => undefined);
      done?.(
        !!result?.ok,
        result?.ok ? result.result.terminals.length : undefined,
      );
      if (terminalRequests.current.get(hostKey) !== request) return;
      terminalRequests.current.delete(hostKey);
      if (request.connectionId !== connection.connectionIdOf(hostKey)) return;
      if (!result?.ok) {
        setTerminalStatus((current) => ({ ...current, [hostKey]: "error" }));
        return;
      }
      const list = request.events.reduce(applyTerminalEvent, {
        ...result.result,
        terminals: result.result.terminals.filter(
          (item) => !item.teamPreviousParent,
        ),
      });
      setTerminalLists((current) => ({ ...current, [hostKey]: list }));
      setTerminalStatus((current) => ({ ...current, [hostKey]: "loaded" }));
      return list;
    }
  }, []);

  const loadTerminals = useCallback(
    async (hostKey: string) => {
      await readTerminals(hostKey);
    },
    [readTerminals],
  );

  const readHistory = useCallback(
    async (hostKey: string, request: HistoryRequest, priorityPath?: string) => {
      const done = startupTiming?.measure(
        priorityPath ? "folders.priority" : "folders.history",
      );
      const result = await readFolderHistory(
        (params) => connection.requestHost(hostKey, "folders.history", params),
        priorityPath,
      ).catch(() => undefined);
      done?.(
        !!result?.ok,
        result?.ok ? result.result.folders.length : undefined,
      );
      // A full response is authoritative, even when an older Host returned it
      // for the priority request. Never apply a late partial result over it.
      const history = registrations.current.get(hostKey);
      if (
        !mounted.current ||
        history?.request !== request ||
        request.connectionId !== connection.connectionIdOf(hostKey)
      )
        return;
      if (!result?.ok) {
        if (!priorityPath) {
          history.error =
            result?.error.code ?? "Could not load folders. Retry.";
          history.state = "error";
          publish(hostKey);
        }
        return;
      }
      const { folders, partial } = result.result;
      if (!history.receive(request, folders, !!partial)) return;
      history.save(hostKey);
      const pendingOrder = pendingSidebarOrders.current[hostKey];
      if (pendingOrder)
        history.folders = history.folders.map((folder) => ({
          ...folder,
          sidebarPosition: pendingOrder.includes(folder.workspacePath)
            ? pendingOrder.indexOf(folder.workspacePath) + 1
            : folder.sidebarPosition,
        }));
      publish(hostKey);
    },
    [publish],
  );

  const prioritizeFolder = useCallback(
    (hostKey: string, path: string) => {
      const request = registrations.current.get(hostKey)?.request;
      if (!request) return;
      if (!request.priority || !samePath(request.priority.path, path))
        request.priority = { path, ready: readHistory(hostKey, request, path) };
      return request.priority.ready;
    },
    [readHistory],
  );

  const refreshHistory = useCallback(
    (hostKey: string, priorityPath?: string) => {
      const history = registrations.current.get(hostKey);
      const id = connection.connectionIdOf(hostKey);
      if (!id || !history || activeConnections.current.get(hostKey) !== id)
        return Promise.resolve();
      const request = history.begin(id);
      publish(hostKey);
      if (priorityPath) void prioritizeFolder(hostKey, priorityPath);
      request.full = readHistory(hostKey, request);
      return request.full;
    },
    [prioritizeFolder, readHistory, publish],
  );

  const verifyCachedWorkspace = useCallback(
    async (hostKey: string, path: string): Promise<WorkspaceVerification> => {
      const history = registrations.current.get(hostKey);
      const failed = (): WorkspaceVerification => ({
        status: "error",
        message: history?.error ?? "Could not load folders. Retry.",
      });
      if (!history) return failed();
      const id = await connection.waitForHost(hostKey);
      const current = () =>
        mounted.current &&
        id &&
        registrations.current.get(hostKey) === history &&
        activeConnections.current.get(hostKey) === id;
      if (!current()) return failed();
      if (history.error) void refreshHistory(hostKey, path);
      const request = history.request;
      if (request && !history.findConfirmed(path)) {
        const priority = prioritizeFolder(hostKey, path);
        await (priority && request.full
          ? Promise.race([priority, request.full])
          : priority);
        if (!current()) return failed();
        if (!history.findConfirmed(path) && history.request === request)
          await request.full;
      }
      if (!current()) return failed();
      const folder = history.findConfirmed(path);
      if (folder) return { status: "found", folder };
      return history.hasConfirmedFullHistory ? { status: "missing" } : failed();
    },
    [prioritizeFolder, refreshHistory],
  );

  const resolveFolder = useCallback(
    async (hostKey: string, path: string) => {
      const result = await verifyCachedWorkspace(hostKey, path);
      return result.status === "found" ? result.folder : undefined;
    },
    [verifyCachedWorkspace],
  );

  const translateEvent = useCallback(
    (hostKey: string, event: HostEvent) => {
      const request = terminalRequests.current.get(hostKey);
      // A notification may have started the read before connection setup.
      if (event.type === "snapshot" && request && !request.connectionId)
        request.connectionId = connection.connectionIdOf(hostKey);
      if (event.type === "terminal.closed" || event.type === "team.handedOff") {
        const target = webNotifications.target();
        const removed =
          event.type === "terminal.closed"
            ? event.terminalId
            : event.previousTerminalId;
        if (
          target?.hostKey === hostKey &&
          !target.teamId &&
          target.terminalId === removed
        )
          webNotifications.cancel();
      }
      if (event.type === "team.handedOff") {
        applyHandoff(hostKey, event);
        return;
      }
      if (
        (event.type === "terminal.created" ||
          event.type === "terminal.updated") &&
        (event.terminal.teamPreviousParent ||
          handoffs.current.has(JSON.stringify([hostKey, event.terminal.id])))
      )
        return;
      if (
        event.type === "terminal.created" ||
        event.type === "terminal.updated" ||
        event.type === "terminal.closed"
      )
        request?.events.push(event);
      if (event.type === "folders.changed") {
        void refreshHistory(hostKey);
      } else if (event.type === "worktrees.changed") {
        const history = registrations.current.get(hostKey);
        if (!history) return;
        history.changeWorktrees(event.repositoryPath, event.worktrees);
        history.save(hostKey);
        publish(hostKey);
      } else if (event.type === "terminal.closed") {
        if (handoffs.current.has(JSON.stringify([hostKey, event.terminalId])))
          return;
        removeTerminalRef.current(
          hostKey,
          event.terminalId,
          event.processExited,
        );
      } else if (
        event.type === "terminal.created" ||
        event.type === "terminal.updated"
      ) {
        applyTerminalEventFor(hostKey, event);
      }
    },
    [
      refreshHistory,
      applyTerminalEventFor,
      applyHandoff,
      removeTerminalRef,
      publish,
    ],
  );

  useEffect(() => {
    const unsubscribe = connection.subscribeHostEvents(translateEvent);
    return () => {
      unsubscribe();
    };
  }, [translateEvent]);

  // Listen synchronously: a worktree event can follow the initial frame
  // before React renders the new connectedHosts, and a revoke can race a read.
  useEffect(() => {
    const sync = () => {
      const { initial, connectedHosts } = connection.getSnapshot();
      const registered = new Set(
        initial?.hosts
          .map((host) => host.publicKey)
          .filter((key) => !connection.isRevoked(key)),
      );
      for (const [key, history] of registrations.current) {
        if (!registered.has(key)) {
          clearCachedTeamsList(key);
          history.dispose();
          registrations.current.delete(key);
          activeConnections.current.delete(key);
          terminalRequests.current.delete(key);
          delete pendingSidebarOrders.current[key];
          setTerminalLists((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          });
          setTerminalStatus((current) => {
            const next = { ...current };
            delete next[key];
            return next;
          });
          publish(key);
        } else if (
          !connectedHosts.includes(key) &&
          activeConnections.current.delete(key)
        ) {
          history.disconnect();
          publish(key);
        }
      }
      for (const key of registered) {
        const history =
          registrations.current.get(key) ?? new WorkspaceHistory();
        if (!registrations.current.has(key)) {
          registrations.current.set(key, history);
          publish(key);
          void loadCachedWorkspaceCatalog(key).then((catalog) => {
            if (catalog && history.restore(catalog)) publish(key);
          });
        }
        const id = connection.connectionIdOf(key);
        if (
          !connectedHosts.includes(key) ||
          !id ||
          activeConnections.current.get(key) === id
        )
          continue;
        activeConnections.current.set(key, id);
        const snapshot = connection.takeHostSnapshot(key);
        const request = history.begin(id);
        for (const [path, trees] of snapshot?.changes ?? [])
          history.changeWorktrees(path, trees);
        if (snapshot?.folders) {
          history.receive(request, snapshot.folders, false);
          history.save(key);
        } else request.full = readHistory(key, request);
        publish(key);
        const terminals = snapshot?.terminals;
        if (terminals) {
          setTerminalLists((current) => ({
            ...current,
            [key]: {
              ...(current[key] ?? {
                shellsPending: true,
                shells: [],
                defaultShell: "",
                homeDirectory: "",
              }),
              terminals: terminals.filter((item) => !item.teamPreviousParent),
            },
          }));
          setTerminalStatus((current) => ({ ...current, [key]: "loaded" }));
        }
        // The quick snapshot omits the shell menu and home directory.
        void loadTerminals(key);
      }
    };
    mounted.current = true;
    const stop = connection.subscribe(sync);
    sync();
    return () => {
      mounted.current = false;
      stop();
    };
  }, [readHistory, loadTerminals, publish]);

  const notification = webNotifications.target();
  const notifiedList = notification && terminalLists[notification.hostKey];
  const notifiedTerminal = notifiedList?.terminals.find(
    (item) => item.id === notification?.terminalId,
  );
  const priorityHost = notifiedTerminal
    ? notification?.hostKey
    : preferredTarget?.hostKey;
  const priorityPath =
    notifiedTerminal && notification
      ? terminalWorkspacePath(
          notifiedTerminal,
          childrenByHost[notification.hostKey],
          notifiedList,
        )
      : preferredTarget?.worktreePath;
  useEffect(() => {
    if (priorityHost && priorityPath && connectedHosts.includes(priorityHost))
      void prioritizeFolder(priorityHost, priorityPath);
  }, [connectedHosts, priorityHost, priorityPath, prioritizeFolder]);

  // A new default shell changes the default mark and order of the shells.
  useEffect(() => {
    if (defaultShellChange) void loadTerminals(defaultShellChange.hostKey);
  }, [defaultShellChange, loadTerminals]);

  const allFolders = useMemo(
    () =>
      hosts.flatMap((host) =>
        (histories[host.publicKey] ?? []).map((folder) => ({ host, folder })),
      ),
    [hosts, histories],
  );
  const sidebarFolders = useMemo(
    () => allFolders.filter(({ folder }) => folder.inSidebar),
    [allFolders],
  );

  const openFolder = async (hostKey: string, path: string) => {
    const history = registrations.current.get(hostKey);
    try {
      const result = await connection.requestHost(hostKey, "folders.open", {
        path,
      });
      if (!result?.ok)
        return result?.error.code ?? "Could not open this folder. Retry.";
      const host = hosts.find((item) => item.publicKey === hostKey);
      if (!host || !history || registrations.current.get(hostKey) !== history)
        return undefined;
      const folder = result.result.folder;
      history.editSidebar(folder.workspacePath, folder);
      publish(hostKey);
      onFolderOpened(host, folder);
      return undefined;
    } catch {
      return "Could not open this folder. Retry.";
    }
  };

  const reorderFolders = async (hostKey: string, paths: string[]) => {
    setRemoveError("");
    const history = registrations.current.get(hostKey);
    if (!history) return;
    pendingSidebarOrders.current[hostKey] = paths;
    const folders = history.folders.map((folder) => ({
      ...folder,
      sidebarPosition: paths.includes(folder.workspacePath)
        ? paths.indexOf(folder.workspacePath) + 1
        : folder.sidebarPosition,
    }));
    history.folders = folders;
    publish(hostKey);
    try {
      const result = await connection.requestHost(
        hostKey,
        "folders.sidebar.reorder",
        { paths },
      );
      if (!result?.ok) setRemoveError("Could not reorder folders. Retry.");
    } catch {
      setRemoveError("Could not reorder folders. Retry.");
    } finally {
      if (pendingSidebarOrders.current[hostKey] === paths)
        delete pendingSidebarOrders.current[hostKey];
      await refreshHistory(hostKey);
    }
  };

  const removeFromSidebar = async (
    hostKey: string,
    folder: FolderHistoryItem,
  ) => {
    setRemoveError("");
    const history = registrations.current.get(hostKey);
    if (!history) return;
    try {
      const result = await connection.requestHost(
        hostKey,
        "folders.sidebar.remove",
        { path: folder.workspacePath },
      );
      if (!result?.ok) {
        setRemoveError(
          result?.error.code ??
            "Could not remove this folder from the sidebar. Retry.",
        );
        return;
      }
      if (registrations.current.get(hostKey) !== history) return;
      history.editSidebar(folder.workspacePath);
      publish(hostKey);
    } catch {
      setRemoveError("Could not remove this folder from the sidebar. Retry.");
    }
  };

  return {
    terminalLists,
    terminalStatus,
    applyTerminalEventFor,
    applyHandoff,
    replacementParent,
    loadTerminals,
    readTerminals,
    histories,
    verifiedHistories,
    loadedHistoryHosts,
    historySyncState,
    cachedSyncedAt,
    hasConfirmedFullHistory,
    verifyCachedWorkspace,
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
    closedParents,
    setClosedParents,
  };
}
