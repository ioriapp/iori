import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { FolderHistoryItem, HostInfo } from "@iori/protocol";
import { connection, type ConnectionState } from "../connection.ts";
import { native } from "../native.ts";
import type { WorkspaceTarget } from "../workspace-panel.tsx";
import {
  selectWorkspaceTab,
  type createWorkspaceStore,
} from "../workspace-state.ts";
import type { LastWorkspaceTarget } from "../workspace/types.ts";
import type { useWorkspaceSelection } from "../workspace/use-workspace-navigation.ts";

const key = "iori.mobileWorkspaceRestore.v1";
type Saved = LastWorkspaceTarget & { v: 1; activeTabId: string };

function readSession(): Saved | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const item: Partial<Saved> | null = JSON.parse(raw);
    if (item?.v !== 1) return;
    const { hostKey, workspacePath, folderPath, worktreePath, activeTabId } =
      item;
    if (
      typeof hostKey === "string" &&
      typeof workspacePath === "string" &&
      typeof folderPath === "string" &&
      typeof worktreePath === "string" &&
      typeof activeTabId === "string"
    )
      return {
        v: 1,
        hostKey,
        workspacePath,
        folderPath,
        worktreePath,
        activeTabId,
      };
  } catch {
    // Browsers may disable session storage.
  }
}

function matches(saved: Saved, target: WorkspaceTarget) {
  return (
    saved.hostKey === target.host.publicKey &&
    saved.workspacePath === target.folder.workspacePath &&
    saved.folderPath === target.folderPath &&
    saved.worktreePath === target.worktree.path
  );
}

// App outlives WorkspaceFrame when a Host is revoked or removed. Only the
// entry read on startup can navigate, never one written while using the app.
export function useMobileWorkspaceSession(
  isMobile: boolean,
  state: ConnectionState,
) {
  const [pending, setPending] = useState(() =>
    native.isWebRuntime && isMobile ? readSession() : undefined,
  );
  const saved = useRef(pending);
  const clear = useCallback(() => {
    if (!saved.current) return;
    saved.current = undefined;
    setPending(undefined);
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage is optional.
    }
  }, []);
  const remember = useCallback(
    (target: WorkspaceTarget, activeTabId: string) => {
      setPending(undefined);
      if (
        saved.current &&
        matches(saved.current, target) &&
        saved.current.activeTabId === activeTabId
      )
        return;
      const entry: Saved = {
        v: 1,
        hostKey: target.host.publicKey,
        workspacePath: target.folder.workspacePath,
        folderPath: target.folderPath,
        worktreePath: target.worktree.path,
        activeTabId,
      };
      saved.current = entry;
      try {
        sessionStorage.setItem(key, JSON.stringify(entry));
      } catch {
        // Keep working even when storage is unavailable.
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const hostKey = saved.current?.hostKey;
    if (
      hostKey &&
      state.initial &&
      (!state.initial.hosts.some((host) => host.publicKey === hostKey) ||
        connection.isRevoked(hostKey))
    )
      clear();
  }, [state, clear]);

  return { pending, saved, clear, remember };
}

export type MobileWorkspaceSession = ReturnType<
  typeof useMobileWorkspaceSession
>;

export function useMobileWorkspaceRestore({
  session: { pending, saved, clear, remember },
  isMobile,
  openMobile,
  teamsHost,
  state,
  histories,
  loadedHistoryHosts,
  historyError,
  selectedTarget,
  openTarget,
  hasPendingTransition,
  workspace,
  activeTabId,
}: {
  session: MobileWorkspaceSession;
  isMobile: boolean;
  openMobile: boolean;
  teamsHost?: HostInfo;
  state: ConnectionState;
  histories: Record<string, FolderHistoryItem[]>;
  loadedHistoryHosts: string[];
  historyError: Record<string, string>;
  selectedTarget?: WorkspaceTarget;
  openTarget: ReturnType<typeof useWorkspaceSelection>["openTarget"];
  hasPendingTransition: boolean;
  workspace: ReturnType<typeof createWorkspaceStore>;
  activeTabId: string;
}) {
  useLayoutEffect(() => {
    if (!native.isWebRuntime || !isMobile || openMobile) return;
    if (teamsHost) {
      if (pending) clear();
      return;
    }
    if (
      saved.current &&
      selectedTarget &&
      !matches(saved.current, selectedTarget)
    )
      clear();
    const hostKey = selectedTarget?.host.publicKey ?? pending?.hostKey;
    if (!hostKey || !state.initial || connection.isRevoked(hostKey)) return;
    const host = state.initial.hosts.find((item) => item.publicKey === hostKey);
    if (
      !host ||
      !state.connectedHosts.includes(hostKey) ||
      !loadedHistoryHosts.includes(hostKey) ||
      historyError[hostKey]
    )
      return;

    const workspacePath =
      selectedTarget?.folder.workspacePath ?? pending?.workspacePath;
    const worktreePath = selectedTarget?.worktree.path ?? pending?.worktreePath;
    const folder = histories[hostKey]?.find(
      (item) => item.workspacePath === workspacePath && item.inSidebar,
    );
    if (!folder) return clear();
    // An unavailable Git listing is different from a successful empty list.
    if (folder.kind === "git" && !folder.worktrees) return;
    const worktree =
      folder.kind === "git"
        ? folder.worktrees?.find((item) => item.path === worktreePath)
        : folder.path === worktreePath
          ? { path: folder.path, detached: false, primary: true }
          : undefined;
    if (!worktree) return clear();
    if (worktree.removing || hasPendingTransition) return;
    if (!selectedTarget) {
      if (!pending || saved.current !== pending) return;
      if (
        folder.path !== pending.folderPath &&
        worktree.path !== pending.folderPath
      )
        return clear();
      openTarget(host, folder, worktree, false);
      return;
    }

    const { tabs } = workspace.getSnapshot();
    const restored =
      pending &&
      matches(pending, selectedTarget) &&
      tabs.find((tab) => tab.id === pending.activeTabId);
    if (restored && restored.id !== activeTabId)
      workspace.update((current) => selectWorkspaceTab(current, restored.id));
    const shown =
      restored || tabs.find((tab) => tab.id === activeTabId) || tabs[0];
    remember(selectedTarget, shown?.id ?? "");
  }, [
    pending,
    saved,
    clear,
    remember,
    isMobile,
    openMobile,
    teamsHost,
    state.initial,
    state.connectedHosts,
    histories,
    loadedHistoryHosts,
    historyError,
    selectedTarget,
    openTarget,
    hasPendingTransition,
    workspace,
    activeTabId,
  ]);
}
