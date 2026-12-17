import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { FolderHistoryItem, HostInfo } from "@iori/protocol";
import { connection, type ConnectionState } from "../connection.ts";
import { native } from "../native.ts";
import { webNotifications } from "../web-push.ts";
import {
  clearMobileWorkspaceSession,
  currentWebBrowserId,
  mobileWorkspaceSessionKey,
  webSessionProblem,
} from "../web-session.ts";
import type { WorkspaceTarget } from "../workspace-panel.tsx";
import {
  selectWorkspaceTab,
  type createWorkspaceStore,
} from "../workspace-state.ts";
import type { LastWorkspaceTarget } from "../workspace/types.ts";
import type { useWorkspaceSelection } from "../workspace/use-workspace-navigation.ts";

export { clearMobileWorkspaceSession };
type Saved = LastWorkspaceTarget & {
  v: 1;
  activeTabId: string;
  browserId?: string;
};

export function readMobileWorkspaceSession(): Saved | undefined {
  if (webNotifications.pending()) return;
  try {
    const raw = sessionStorage.getItem(mobileWorkspaceSessionKey);
    if (!raw) return;
    const item: Partial<Saved> | null = JSON.parse(raw);
    if (item?.v !== 1) return;
    if (
      item.browserId !== undefined &&
      item.browserId !== currentWebBrowserId()
    )
      return;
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
        browserId: item.browserId,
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

export function restoreMobileWorkspaceTab(
  workspace: ReturnType<typeof createWorkspaceStore>,
  selectedTarget: WorkspaceTarget,
  pending?: Saved,
) {
  const { tabs, activeTabId } = workspace.getSnapshot();
  const restored =
    pending &&
    matches(pending, selectedTarget) &&
    tabs.find((tab) => tab.id === pending.activeTabId);
  if (restored && restored.id !== activeTabId)
    workspace.update((current) => selectWorkspaceTab(current, restored.id));
  const shown =
    restored || tabs.find((tab) => tab.id === activeTabId) || tabs[0];
  return shown?.id ?? "";
}

// App outlives WorkspaceFrame when a Host is revoked or removed. Only the
// entry read on startup can navigate, never one written while using the app.
export function useMobileWorkspaceSession(
  isMobile: boolean,
  state: ConnectionState,
) {
  const notificationHost = webNotifications.target()?.hostKey;
  const [pending, setPending] = useState(() =>
    native.isWebRuntime && isMobile ? readMobileWorkspaceSession() : undefined,
  );
  const saved = useRef(pending);
  useLayoutEffect(() => {
    if (isMobile && !saved.current && webNotifications.pending())
      clearMobileWorkspaceSession();
  }, [isMobile]);
  const clear = useCallback(() => {
    if (!saved.current) return;
    saved.current = undefined;
    setPending(undefined);
    clearMobileWorkspaceSession();
  }, []);
  const remember = useCallback(
    (target: WorkspaceTarget, activeTabId: string) => {
      if (webSessionProblem() === "expired") return;
      const browserId = currentWebBrowserId() ?? undefined;
      setPending(undefined);
      if (
        saved.current &&
        saved.current.browserId === browserId &&
        matches(saved.current, target) &&
        saved.current.activeTabId === activeTabId
      )
        return;
      const entry: Saved = {
        v: 1,
        browserId,
        hostKey: target.host.publicKey,
        workspacePath: target.folder.workspacePath,
        folderPath: target.folderPath,
        worktreePath: target.worktree.path,
        activeTabId,
      };
      saved.current = entry;
      try {
        sessionStorage.setItem(
          mobileWorkspaceSessionKey,
          JSON.stringify(entry),
        );
      } catch {
        // Keep working even when storage is unavailable.
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const initial = state.initial;
    if (!initial) return;
    const unavailable = (key?: string) =>
      key &&
      (!initial.hosts.some((host) => host.publicKey === key) ||
        connection.isRevoked(key));
    if (unavailable(notificationHost)) webNotifications.cancel();
    if (unavailable(saved.current?.hostKey)) clear();
  }, [state, clear, notificationHost]);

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
  const openingNotification = webNotifications.pending();
  useLayoutEffect(() => {
    if (!native.isWebRuntime || !isMobile || openMobile || openingNotification)
      return;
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
    if (!host || !state.connectedHosts.includes(hostKey)) return;
    // A priority response can restore a matching worktree. Only the full
    // history can establish that a saved target was removed.
    const complete =
      loadedHistoryHosts.includes(hostKey) && !historyError[hostKey];

    const workspacePath =
      selectedTarget?.folder.workspacePath ?? pending?.workspacePath;
    const worktreePath = selectedTarget?.worktree.path ?? pending?.worktreePath;
    const folder = histories[hostKey]?.find(
      (item) => item.workspacePath === workspacePath && item.inSidebar,
    );
    if (!folder) {
      if (complete) clear();
      return;
    }
    // An unavailable Git listing is different from a successful empty list.
    if (folder.kind === "git" && !folder.worktrees) return;
    const worktree =
      folder.kind === "git"
        ? folder.worktrees?.find((item) => item.path === worktreePath)
        : folder.path === worktreePath
          ? { path: folder.path, detached: false, primary: true }
          : undefined;
    if (!worktree) {
      if (complete) clear();
      return;
    }
    if (worktree.removing || hasPendingTransition) return;
    if (!selectedTarget) {
      if (!pending || saved.current !== pending) return;
      if (
        folder.path !== pending.folderPath &&
        worktree.path !== pending.folderPath
      ) {
        if (complete) clear();
        return;
      }
      openTarget(host, folder, worktree, false);
      return;
    }

    const shown = restoreMobileWorkspaceTab(
      workspace,
      selectedTarget,
      saved.current === pending ? pending : undefined,
    );
    remember(selectedTarget, shown);
  }, [
    pending,
    saved,
    clear,
    remember,
    isMobile,
    openMobile,
    openingNotification,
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
