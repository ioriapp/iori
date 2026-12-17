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
import { hostPathKey, samePath } from "../host-path.ts";
import { worktreesOf } from "../navigation/types.ts";
import { webNotifications } from "../web-push.ts";
import { startupTiming } from "../startup-timing.ts";
import { useTeamChildren } from "../teams/children.ts";
import type {
  TerminalInputPreferences,
  UpdateTerminalInputPreferences,
} from "../terminal/TerminalPane.tsx";
import {
  applyTerminalEvent,
  type ChildDisplayEntry,
  type WorkspaceFrameProps,
} from "./types.ts";

type TerminalRequest = {
  connectionId?: string;
  events: TerminalEvent[];
  promise: Promise<TerminalListResult | undefined>;
};

type HistoryRequest = {
  connectionId?: string;
  full?: Promise<void>;
  priority?: { path: string; ready: Promise<void> };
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
    Record<string, TerminalListResult>
  >({});
  const [terminalStatus, setTerminalStatus] = useState<
    Record<string, ShellStatus>
  >({});
  const [histories, setHistories] = useState<
    Record<string, FolderHistoryItem[]>
  >({});
  const historiesRef = useRef(histories);
  const historyRequests = useRef(new Map<string, HistoryRequest>());
  const [loadedHistoryHosts, setLoadedHistoryHosts] = useState<string[]>([]);
  const [historyError, setHistoryError] = useState<Record<string, string>>({});
  const [removeError, setRemoveError] = useState("");
  const [childErrors, setChildErrors] = useState<Record<string, string>>({});
  const [closedParents, setClosedParents] = useState<
    Record<string, Set<string>>
  >({});

  const pendingSidebarOrders = useRef<Record<string, string[] | undefined>>({});
  const historyRevision = useRef<Record<string, number>>({});
  const historyOverrides = useRef<
    Record<
      string,
      Record<string, { revision: number; folders: FolderHistoryItem[] }>
    >
  >({});
  const terminalRequests = useRef(new Map<string, TerminalRequest>());
  const connectedHostsRef = useRef<string[]>([]);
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
          const parentIds = new Map(
            (terminalLists[host]?.terminals ?? []).flatMap((terminal) =>
              terminal.teamConversation && !terminal.teamChild
                ? [[terminal.teamConversation, terminal.id] as const]
                : [],
            ),
          );
          const displayed = children.map((child) => ({
            ...child,
            parentTerminalId:
              parentIds.get(child.conversation) ?? child.parentTerminalId,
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
        const remaining = applyTerminalEvent(list, events[0]);
        return {
          ...current,
          [hostKey]: remaining.terminals.some((item) => item.id === terminal.id)
            ? remaining
            : applyTerminalEvent(remaining, events[1]),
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
      const requestedRevision = historyRevision.current[hostKey] ?? 0;
      const done = startupTiming?.measure(
        priorityPath ? "folders.priority" : "folders.history",
      );
      const result = await connection
        .requestHost(
          hostKey,
          "folders.history",
          priorityPath ? { priorityPath } : {},
        )
        .catch(() => undefined);
      done?.(
        !!result?.ok,
        result?.ok ? result.result.folders.length : undefined,
      );
      // A full response is authoritative, even when an older Host returned it
      // for the priority request. Never apply a late partial result over it.
      if (
        historyRequests.current.get(hostKey) !== request ||
        request.connectionId !== connection.connectionIdOf(hostKey)
      )
        return;
      if (!result?.ok) {
        if (!priorityPath)
          setHistoryError((current) => ({
            ...current,
            [hostKey]: result?.error.code ?? "Could not load folders. Retry.",
          }));
        return;
      }
      const { partial } = result.result;
      let folders = [...result.result.folders];
      if (partial) {
        if (!folders.length) return;
        const prior = historiesRef.current[hostKey] ?? [];
        folders.push(
          ...prior.filter(
            (folder) =>
              !result.result.folders.some((item) =>
                samePath(item.path, folder.path),
              ),
          ),
        );
      } else {
        historyRequests.current.delete(hostKey);
        setHistoryError((current) => {
          const next = { ...current };
          delete next[hostKey];
          return next;
        });
        setLoadedHistoryHosts((current) =>
          current.includes(hostKey) ? current : [...current, hostKey],
        );
      }
      for (const [workspacePath, override] of Object.entries(
        historyOverrides.current[hostKey] ?? {},
      )) {
        if (override.revision <= requestedRevision) continue;
        folders = [
          ...override.folders,
          ...folders.filter((folder) => folder.workspacePath !== workspacePath),
        ];
      }
      const pendingOrder = pendingSidebarOrders.current[hostKey];
      if (pendingOrder)
        folders = folders.map((folder) => ({
          ...folder,
          sidebarPosition: pendingOrder.includes(folder.workspacePath)
            ? pendingOrder.indexOf(folder.workspacePath) + 1
            : folder.sidebarPosition,
        }));
      historiesRef.current = { ...historiesRef.current, [hostKey]: folders };
      setHistories((current) => ({ ...current, [hostKey]: folders }));
    },
    [],
  );

  const prioritizeFolder = useCallback(
    (hostKey: string, path: string) => {
      const request = historyRequests.current.get(hostKey);
      if (!request) return;
      if (!request.priority || !samePath(request.priority.path, path))
        request.priority = { path, ready: readHistory(hostKey, request, path) };
      return request.priority.ready;
    },
    [readHistory],
  );

  const refreshHistory = useCallback(
    (hostKey: string, priorityPath?: string) => {
      const request: HistoryRequest = {
        connectionId: connection.connectionIdOf(hostKey),
      };
      historyRequests.current.set(hostKey, request);
      if (priorityPath) void prioritizeFolder(hostKey, priorityPath);
      request.full = readHistory(hostKey, request);
      return request.full;
    },
    [prioritizeFolder, readHistory],
  );

  const findFolder = useCallback(
    (hostKey: string, path: string) =>
      historiesRef.current[hostKey]?.find((folder) =>
        worktreesOf(folder).some((tree) => samePath(tree.path, path)),
      ),
    [],
  );

  const resolveFolder = useCallback(
    async (hostKey: string, path: string) => {
      const known = findFolder(hostKey, path);
      if (known) return known;
      // When the notification supplies the first known path, request only that
      // entry. A large repository elsewhere must never delay activation.
      const priority = prioritizeFolder(hostKey, path);
      const full = historyRequests.current.get(hostKey)?.full;
      if (priority) await (full ? Promise.race([priority, full]) : priority);
      return findFolder(hostKey, path);
    },
    [findFolder, prioritizeFolder],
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
        const folders = (historiesRef.current[hostKey] ?? []).map((folder) =>
          folder.workspacePath === event.repositoryPath
            ? { ...folder, worktrees: event.worktrees }
            : folder,
        );
        historiesRef.current = { ...historiesRef.current, [hostKey]: folders };
        setHistories((current) => ({ ...current, [hostKey]: folders }));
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
    [refreshHistory, applyTerminalEventFor, applyHandoff, removeTerminalRef],
  );

  useEffect(() => {
    const unsubscribe = connection.subscribeHostEvents(translateEvent);
    return () => {
      unsubscribe();
    };
  }, [translateEvent]);

  // The folder history is read when a Host connects, and again after a
  // reconnect so changes made while disconnected appear.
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
    const before = new Set(connectedHostsRef.current);
    connectedHostsRef.current = connectedHosts;
    if ([...before].some((host) => !connectedHosts.includes(host)))
      setLoadedHistoryHosts((loaded) =>
        loaded.filter((host) => connectedHosts.includes(host)),
      );
    for (const hostKey of connectedHosts)
      if (!before.has(hostKey)) {
        void refreshHistory(
          hostKey,
          hostKey === priorityHost ? priorityPath : undefined,
        );
        void loadTerminals(hostKey);
      } else if (hostKey === priorityHost && priorityPath)
        void prioritizeFolder(hostKey, priorityPath);
  }, [
    connectedHosts,
    priorityHost,
    priorityPath,
    refreshHistory,
    prioritizeFolder,
    loadTerminals,
  ]);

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
    try {
      const result = await connection.requestHost(hostKey, "folders.open", {
        path,
      });
      if (!result?.ok)
        return result?.error.code ?? "Could not open this folder. Retry.";
      const host = hosts.find((item) => item.publicKey === hostKey);
      if (!host) return undefined;
      const folder = result.result.folder;
      const revision = (historyRevision.current[hostKey] ?? 0) + 1;
      historyRevision.current[hostKey] = revision;
      const folders = [
        folder,
        ...(historiesRef.current[hostKey] ?? [])
          .filter((item) => item.path !== folder.path)
          .map((item) =>
            item.workspacePath === folder.workspacePath
              ? { ...item, inSidebar: false }
              : item,
          ),
      ];
      historiesRef.current = { ...historiesRef.current, [hostKey]: folders };
      historyOverrides.current[hostKey] = {
        ...historyOverrides.current[hostKey],
        [folder.workspacePath]: {
          revision,
          folders: folders.filter(
            (item) => item.workspacePath === folder.workspacePath,
          ),
        },
      };
      setHistories((current) => ({ ...current, [hostKey]: folders }));
      onFolderOpened(host, folder);
      return undefined;
    } catch {
      return "Could not open this folder. Retry.";
    }
  };

  const reorderFolders = async (hostKey: string, paths: string[]) => {
    setRemoveError("");
    pendingSidebarOrders.current[hostKey] = paths;
    const folders = (historiesRef.current[hostKey] ?? []).map((folder) => ({
      ...folder,
      sidebarPosition: paths.includes(folder.workspacePath)
        ? paths.indexOf(folder.workspacePath) + 1
        : folder.sidebarPosition,
    }));
    historiesRef.current = { ...historiesRef.current, [hostKey]: folders };
    setHistories((current) => ({ ...current, [hostKey]: folders }));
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
      const revision = (historyRevision.current[hostKey] ?? 0) + 1;
      historyRevision.current[hostKey] = revision;
      const folders = (historiesRef.current[hostKey] ?? []).map((item) =>
        item.workspacePath === folder.workspacePath
          ? { ...item, inSidebar: false }
          : item,
      );
      historiesRef.current = { ...historiesRef.current, [hostKey]: folders };
      historyOverrides.current[hostKey] = {
        ...historyOverrides.current[hostKey],
        [folder.workspacePath]: {
          revision,
          folders: folders.filter(
            (item) => item.workspacePath === folder.workspacePath,
          ),
        },
      };
      setHistories((current) => ({ ...current, [hostKey]: folders }));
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
    closedParents,
    setClosedParents,
  };
}
