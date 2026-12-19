import type {
  Dispatch,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  RefObject,
  SetStateAction,
} from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  SquareArrowOutDownLeft,
  SquareArrowOutUpRight,
} from "lucide-react";
import { cn } from "cn";
import type { DockviewApi } from "dockview-react";
import type {
  ChildSummary,
  HostInfo,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import { Button } from "../components/ui/button.tsx";
import { connection } from "../connection.ts";
import { DockLayout, type DockContextValue } from "../DockLayout.tsx";
import { samePath } from "../host-path.ts";
import { MobileHome, type OpenWorktree } from "../MobileHome.tsx";
import {
  MobileWorkspace,
  type MobileSessionItem,
  type MobileViewTab,
} from "../MobileWorkspace.tsx";
import { mobileSessionTitle } from "../navigation/types.ts";
import { randomUuid } from "../random-uuid.ts";
import { Board } from "../teams/Board.tsx";
import type { useMobileBoards } from "../teams/mobile-boards.ts";
import {
  TerminalPane,
  type TerminalInputPreferences,
  type UpdateTerminalInputPreferences,
} from "../terminal/TerminalPane.tsx";
import type { TerminalLinkOpen } from "../terminal/link-click.ts";
import type { TerminalAccessoryLayout } from "../terminal/terminal-accessory-layout.ts";
import {
  PanelView,
  type WorkspacePanelProps,
  type WorkspacePanelRenderer,
  type WorkspaceTab,
  type WorkspaceTarget,
  type WorkspaceViewKind,
} from "../workspace-panel.tsx";
import { dockGroupElement, type DockGroup } from "./dock-adapter.ts";
import { TerminalWaiting } from "./TerminalWaiting.tsx";
import { HostDataNotices, type HostDataNotice } from "./HostDataNotices.tsx";
import type {
  AttentionRequest,
  PendingFocusRequest,
  TeamToOpen,
} from "./types.ts";
import {
  WorkspaceEmptySurface,
  WorkspaceInlineAlert,
} from "./WorkspaceStart.tsx";

function PopoutFilesPlaceholder({
  t,
  onFocus,
  onReturn,
}: {
  t: (key: string) => string;
  onFocus?: () => void;
  onReturn?: () => void;
}) {
  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-8 text-center"
      data-iori-view="popout-placeholder"
    >
      <p className="m-0 text-sm text-muted-foreground">
        {t("Shown in another window")}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          variant="outline"
          size="sm"
          data-iori-action="popout-focus"
          onClick={onFocus}
        >
          <SquareArrowOutUpRight aria-hidden="true" />
          {t("Show Window")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-iori-action="popout-return"
          onClick={onReturn}
        >
          <SquareArrowOutDownLeft aria-hidden="true" />
          {t("Move to Main Window")}
        </Button>
      </div>
    </div>
  );
}

export function createWorkspacePanelRenderer({
  startScreen,
  teamsHost,
  t,
  language,
  terminalLists,
  dataNotices,
  openAttention,
  openGit,
  openTeams,
  setTeamToOpen,
  renderPanel,
  terminalViewIds,
  childrenByHost,
  stopChild,
  onRequestCloseTerminal,
  onRestartCommand,
  connectedHosts,
  openingNotification,
  foreground,
  mobileInput,
  mobileTerminalSearch,
  focusRequest,
  focusConsumed,
  claimTerminals,
  setClaimTerminals,
  closeTab,
  loadTerminals,
  removeTerminal,
  terminalFontSize,
  terminalFontFamily,
  onTerminalFontSize,
  terminalRightClick,
  terminalLinkOpen,
  accessoryLayout,
  inputPreferences,
  onInputPreferences,
  isPoppedOutTab,
  onFocusPopout,
  onReturnPopout,
}: {
  startScreen: (startTabId?: string) => ReactNode;
  teamsHost?: HostInfo;
  t: (key: string) => string;
  language: string;
  terminalLists: Record<string, TerminalListResult>;
  dataNotices: HostDataNotice[];
  openAttention: (item?: AttentionRequest) => Promise<void>;
  openGit: (cwd: string) => void;
  openTeams: (host: HostInfo, page?: "agents" | "teams") => void;
  setTeamToOpen: (value: TeamToOpen | undefined) => void;
  renderPanel?: WorkspacePanelRenderer;
  terminalViewIds: RefObject<Map<string, string>>;
  childrenByHost: Record<string, ChildSummary[]>;
  stopChild: (hostKey: string, child: ChildSummary) => Promise<void>;
  onRequestCloseTerminal: (hostKey: string, terminalId: string) => void;
  onRestartCommand?: (hostKey: string, terminalId: string) => Promise<boolean>;
  connectedHosts: string[];
  openingNotification: boolean;
  foreground: boolean;
  mobileInput: boolean;
  mobileTerminalSearch?: RefObject<(() => void) | null>;
  focusRequest?: PendingFocusRequest;
  focusConsumed: (nonce: number) => boolean;
  claimTerminals: Set<string>;
  setClaimTerminals: Dispatch<SetStateAction<Set<string>>>;
  closeTab: (id: string, panelId?: string, preservePane?: boolean) => void;
  loadTerminals: (hostKey: string) => Promise<void>;
  removeTerminal: (
    hostKey: string,
    terminalId: string,
    processExited?: boolean,
  ) => void;
  terminalFontSize: number;
  terminalFontFamily: string;
  onTerminalFontSize: (size: number, save: boolean) => void;
  terminalRightClick: "menu" | "copyPaste";
  terminalLinkOpen: TerminalLinkOpen;
  accessoryLayout: TerminalAccessoryLayout;
  inputPreferences?: TerminalInputPreferences;
  onInputPreferences: UpdateTerminalInputPreferences;
  isPoppedOutTab?: (tabId: string) => boolean;
  onFocusPopout?: () => void;
  onReturnPopout?: () => void;
}): WorkspacePanelRenderer {
  return (props: WorkspacePanelProps) => {
    if (isPoppedOutTab?.(props.tabId))
      return (
        <PopoutFilesPlaceholder
          t={t}
          onFocus={onFocusPopout}
          onReturn={onReturnPopout}
        />
      );
    if (props.kind === "start") return startScreen(props.tabId);
    if (props.kind === "board")
      return (
        <Board
          host={props.host.publicKey}
          terminals={terminalLists[props.host.publicKey]?.terminals ?? []}
          cwd={props.cwd}
          visible={props.visible && !teamsHost}
          t={t}
          language={language}
          viewState={props.viewState}
          onViewState={props.onViewState}
          onOpenTerminal={(id) => {
            const terminal = terminalLists[
              props.host.publicKey
            ]?.terminals.find((item) => item.id === id);
            if (terminal) void openAttention({ host: props.host, terminal });
          }}
          onOpenGit={openGit}
          onEditTeam={(teamId, roleId) => {
            openTeams(props.host, "teams");
            setTeamToOpen({
              hostKey: props.host.publicKey,
              teamId,
              roleId,
              nonce: Date.now(),
            });
          }}
        />
      );
    if (props.kind !== "terminal") return renderPanel?.(props);
    const hostKey = props.host.publicKey;
    const list = terminalLists[hostKey];
    const summary = list?.terminals.find(
      (terminal) => terminal.id === props.terminalId,
    );
    const connectionId = connection.connectionIdOf(hostKey);
    if (!list) {
      const notices = dataNotices.filter(
        ({ host, source, message }) =>
          host.publicKey === hostKey &&
          source !== "folders" &&
          message !== "Loading",
      );
      return notices.length ? (
        <div className="p-3">
          <HostDataNotices notices={notices} t={t} />
        </div>
      ) : (
        <TerminalWaiting t={t} />
      );
    }
    if (!summary) return null;
    const viewKey = `${hostKey}:${summary.id}`;
    let viewId = terminalViewIds.current.get(viewKey);
    if (!viewId) {
      viewId = randomUuid();
      terminalViewIds.current.set(viewKey, viewId);
    }
    return (
      <TerminalPane
        key={`${summary.id}:${list.windowsPty?.backend ?? "none"}:${list.windowsPty?.buildNumber ?? ""}`}
        viewId={viewId}
        hostKey={hostKey}
        onOpenFile={props.onOpenFile}
        onBackHandler={props.onBackHandler}
        onResume={async () => {
          try {
            const result = await connection.requestHost(hostKey, "cli.resume", {
              terminalId: summary.id,
            });
            return Boolean(result?.ok);
          } catch {
            return false;
          }
        }}
        onStopChild={
          childrenByHost[hostKey]?.some(
            (child) =>
              child.terminalId === summary.id &&
              !["finished", "stopped", "failed"].includes(child.state),
          )
            ? () => {
                const child = childrenByHost[hostKey]!.find(
                  (entry) => entry.terminalId === summary.id,
                )!;
                void stopChild(hostKey, child);
              }
            : undefined
        }
        child={
          !!summary.teamChild ||
          childrenByHost[hostKey]?.some(
            (child) => child.terminalId === summary.id,
          )
        }
        onCloseTerminal={() => onRequestCloseTerminal(hostKey, summary.id)}
        onRestartCommand={
          summary.runCommand && onRestartCommand
            ? () => onRestartCommand(hostKey, summary.id)
            : undefined
        }
        connectionId={connectionId ?? ""}
        connected={
          connectedHosts.includes(hostKey) &&
          (mobileInput || !openingNotification)
        }
        foreground={foreground && !openingNotification}
        mobile={mobileInput}
        searchHandle={props.visible ? mobileTerminalSearch : undefined}
        focusNonce={
          focusRequest?.tabId === props.tabId ? focusRequest.nonce : undefined
        }
        onFocusConsumed={focusConsumed}
        claimSizeOnOpen={!openingNotification && claimTerminals.has(summary.id)}
        visible={props.visible && !teamsHost}
        terminal={summary}
        windowsPty={list.windowsPty}
        onClosed={(terminalId) => {
          if (
            summary.teamConversation ||
            childrenByHost[hostKey]?.some(
              (child) => child.terminalId === terminalId,
            )
          ) {
            closeTab(props.tabId, undefined, true);
            void loadTerminals(hostKey);
          } else removeTerminal(hostKey, terminalId, true);
        }}
        onOpenClaimConsumed={(terminalId) =>
          setClaimTerminals((current) => {
            const next = new Set(current);
            next.delete(terminalId);
            return next;
          })
        }
        fontSize={terminalFontSize}
        fontFamily={terminalFontFamily}
        onFontSize={onTerminalFontSize}
        rightClick={terminalRightClick}
        linkOpen={terminalLinkOpen}
        accessoryLayout={accessoryLayout}
        inputPreferences={inputPreferences}
        onInputPreferences={onInputPreferences}
        t={t}
      />
    );
  };
}

export function WorkspaceBody({
  mobileUsage,
  target,
  readingPath,
  hasIssues,
  scope,
  isMobile,
  sidebarHasFolders,
  onAddFolder,
  layoutError,
  layoutLoading,
  layoutReady,
  pendingOpen,
  tabs,
  activeMobileTab,
  openWorktrees,
  dataNotices,
  connectedHosts,
  mobileBoards,
  terminalLists,
  sessionsFor,
  hosts,
  attentionItems,
  childrenByHost,
  currentHostKey,
  dockRoot,
  dockContext,
  maximizedGroup,
  maximizedDockGroup,
  kindOfGroup,
  t,
  startScreen,
  renderAll,
  onBoard,
  onAttention,
  onOpenWorktree,
  onSettings,
  onQuickOpen,
  onRetryLoadLayout,
  onDiscardLayout,
  onStopChild,
  onNewMobileTab,
  onSelectTab,
  onOpenView,
  onOpenTerminalSession,
  onSearchTerminal,
  onCloseTab,
  onDockReady,
  onCloseMaximize,
  onBeginMaximizedResize,
}: {
  mobileUsage: ReactNode;
  target?: WorkspaceTarget;
  readingPath?: string;
  hasIssues: boolean;
  scope: string;
  isMobile: boolean;
  sidebarHasFolders: boolean;
  onAddFolder: () => void;
  layoutError?: "load" | "save";
  layoutLoading: boolean;
  layoutReady: boolean;
  pendingOpen: boolean;
  tabs: WorkspaceTab[];
  activeMobileTab?: WorkspaceTab;
  openWorktrees: OpenWorktree[];
  dataNotices: HostDataNotice[];
  connectedHosts: string[];
  mobileBoards: ReturnType<typeof useMobileBoards>;
  terminalLists: Record<string, TerminalListResult>;
  sessionsFor: (hostKey: string, path: string) => TerminalSummary[];
  hosts: HostInfo[];
  attentionItems: AttentionRequest[];
  childrenByHost: Record<string, ChildSummary[]>;
  currentHostKey: string;
  dockRoot: RefObject<HTMLDivElement | null>;
  dockContext: DockContextValue;
  maximizedGroup?: string;
  maximizedDockGroup?: DockGroup;
  kindOfGroup: (group: DockGroup) => WorkspaceViewKind;
  t: (key: string) => string;
  startScreen: (startTabId?: string) => ReactNode;
  renderAll: WorkspacePanelRenderer;
  onBoard: (item: OpenWorktree, conversation: string) => void;
  onAttention: (item: AttentionRequest) => void;
  onOpenWorktree: (item: OpenWorktree) => void;
  onSettings: () => void;
  onQuickOpen: () => void;
  onRetryLoadLayout: () => void;
  onDiscardLayout: () => void;
  onStopChild: (child: ChildSummary) => void;
  onNewMobileTab: () => void;
  onSelectTab: (tabId: string) => void;
  onOpenView: (kind: Exclude<WorkspaceViewKind, "terminal">) => void;
  onOpenTerminalSession: (terminal: TerminalSummary) => void;
  onSearchTerminal: () => void;
  onCloseTab: (tabId: string) => void;
  onDockReady: (api: DockviewApi) => () => void;
  onCloseMaximize: () => void;
  onBeginMaximizedResize: (
    kind: WorkspaceViewKind,
    side: "left" | "right",
  ) => (event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  if (!target) {
    const folderNotices = dataNotices.filter(
      ({ source }) => source !== "terminals",
    );
    const emptyFolders = !sidebarHasFolders &&
      !folderNotices.length &&
      hosts.length > 0 && (
        <div className="flex flex-col items-center gap-2 py-4 text-center text-sm text-muted-foreground">
          {t("Open a folder with Add folder in the sidebar.")}
          <Button
            className="mobile:min-h-11 pointer-coarse:min-h-10"
            onClick={() => onAddFolder()}
          >
            <Plus aria-hidden="true" />
            {t("Add folder")}…
          </Button>
        </div>
      );
    return isMobile ? (
      <MobileHome
        usage={mobileUsage}
        emptyFolders={emptyFolders}
        t={t}
        hosts={hosts}
        dataNotices={dataNotices}
        worktrees={openWorktrees}
        connectedHosts={connectedHosts}
        summaries={mobileBoards}
        terminalLists={terminalLists}
        onBoard={onBoard}
        attention={attentionItems}
        running={hosts.flatMap((host) =>
          connectedHosts.includes(host.publicKey)
            ? (terminalLists[host.publicKey]?.terminals ?? [])
                .filter((terminal) => terminal.cliStatus?.state === "active")
                .map((terminal) => ({ host, terminal }))
            : [],
        )}
        onAttention={onAttention}
        onOpen={onOpenWorktree}
        onSettings={onSettings}
        onQuickOpen={onQuickOpen}
      />
    ) : (
      <WorkspaceEmptySurface
        toggleLabel={t("Toggle sidebar")}
        message={
          sidebarHasFolders ? (
            t("Select a folder or worktree in the sidebar.")
          ) : folderNotices.length ? (
            <HostDataNotices notices={folderNotices} t={t} />
          ) : (
            emptyFolders || t("Open a folder with Add folder in the sidebar.")
          )
        }
      />
    );
  }

  if (layoutError === "load" && !layoutLoading) {
    return (
      <WorkspaceInlineAlert>
        <p>{t("Could not restore this workspace layout.")}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={onRetryLoadLayout}
          data-iori-action="workspace-layout-retry-load"
        >
          {t("Retry")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onDiscardLayout}
          data-iori-action="workspace-layout-discard"
        >
          {t("Discard the layout and open")}
        </Button>
      </WorkspaceInlineAlert>
    );
  }

  if (!layoutReady || pendingOpen) return null;

  if (isMobile) {
    const activeChild = childrenByHost[currentHostKey]?.find(
      (entry) =>
        entry.terminalId === activeMobileTab?.terminalId &&
        !["finished", "stopped", "failed"].includes(entry.state),
    );
    const worktreeTerminals = sessionsFor(currentHostKey, target.worktree.path);
    const sessionIds = new Set(worktreeTerminals.map((term) => term.id));
    const terminalTabs = tabs.filter(
      (tab) =>
        tab.kind === "terminal" &&
        (!tab.terminalId || sessionIds.has(tab.terminalId)),
    );
    const activeOrLatestTerminalTab =
      activeMobileTab?.kind === "terminal"
        ? activeMobileTab
        : terminalTabs[terminalTabs.length - 1];
    const activeOrLatestTerminal = activeOrLatestTerminalTab
      ? (worktreeTerminals.find(
          (term) => term.id === activeOrLatestTerminalTab.terminalId,
        ) ??
        terminalLists[currentHostKey]?.terminals.find(
          (term) => term.id === activeOrLatestTerminalTab.terminalId,
        ))
      : worktreeTerminals[0];
    const currentTerminal =
      activeMobileTab?.kind === "terminal" ? activeOrLatestTerminal : undefined;
    const currentPath = currentTerminal?.worktreePath ?? readingPath;
    const location =
      currentPath && !samePath(currentPath, target.worktree.path)
        ? (openWorktrees.find(
            (item) =>
              item.host.publicKey === currentHostKey &&
              samePath(item.worktree.path, currentPath),
          ) ?? target)
        : target;
    const worktreeAttentionCount = attentionItems.filter(
      (item) =>
        item.host.publicKey === currentHostKey &&
        samePath(
          item.terminal.worktreePath ?? item.terminal.cwd,
          target.worktree.path,
        ),
    ).length;
    const hasBoard =
      tabs.some((tab) => tab.kind === "board") ||
      (mobileBoards.boards[currentHostKey] ?? []).some((board) =>
        samePath(board.cwd, target.worktree.path),
      ) ||
      worktreeTerminals.some((term) => Boolean(term.teamConversation));
    const isGitRepo = Boolean(
      target.folder.worktrees?.length ||
      target.worktree.branch ||
      target.worktree.detached ||
      tabs.some((tab) => tab.kind === "git"),
    );
    const terminalLabel =
      activeOrLatestTerminal?.teamName ||
      activeOrLatestTerminal?.runCommand?.name ||
      (activeOrLatestTerminal?.cli ? t("Conversation") : t("Terminal"));
    const viewTabs: MobileViewTab[] = [
      {
        id: "mobile-view-terminal",
        label: terminalLabel,
        kind: "terminal",
        active: activeMobileTab?.kind === "terminal",
        badge: worktreeAttentionCount > 0 ? worktreeAttentionCount : undefined,
        onSelect: () => {
          if (activeOrLatestTerminalTab) {
            onSelectTab(activeOrLatestTerminalTab.id);
          } else if (activeOrLatestTerminal) {
            onOpenTerminalSession(activeOrLatestTerminal);
          } else {
            onNewMobileTab();
          }
        },
      },
      ...(hasBoard
        ? [
            {
              id: "mobile-view-board",
              label: "Board",
              kind: "board" as const,
              active: activeMobileTab?.kind === "board",
              onSelect: () => onOpenView("board"),
            },
          ]
        : []),
      {
        id: "mobile-view-files",
        label: t("Files"),
        kind: "files",
        active: activeMobileTab?.kind === "files",
        onSelect: () => onOpenView("files"),
      },
      ...(isGitRepo
        ? [
            {
              id: "mobile-view-git",
              label: "Git",
              kind: "git" as const,
              active: activeMobileTab?.kind === "git",
              onSelect: () => onOpenView("git"),
            },
          ]
        : []),
      ...(hasIssues || tabs.some((tab) => tab.kind === "issues")
        ? [
            {
              id: "mobile-view-issues",
              label: "Issues",
              kind: "issues" as const,
              active: activeMobileTab?.kind === "issues",
              onSelect: () => onOpenView("issues"),
            },
          ]
        : []),
      ...(tabs.some((tab) => tab.kind === "ci")
        ? [
            {
              id: "mobile-view-ci",
              label: "PR / CI",
              kind: "ci" as const,
              active: activeMobileTab?.kind === "ci",
              onSelect: () => onOpenView("ci"),
            },
          ]
        : []),
    ];
    const sessions: MobileSessionItem[] = worktreeTerminals.map((terminal) => ({
      id: terminal.id,
      label: mobileSessionTitle(terminal),
      active:
        activeMobileTab?.kind === "terminal" &&
        activeMobileTab.terminalId === terminal.id,
      attention: attentionItems.some(
        (item) =>
          item.host.publicKey === currentHostKey &&
          item.terminal.id === terminal.id,
      ),
      onSelect: () => onOpenTerminalSession(terminal),
    }));
    return (
      <MobileWorkspace
        usage={mobileUsage}
        location={location}
        t={t}
        viewTabs={viewTabs}
        sessions={sessions}
        activeSession={
          activeMobileTab?.kind === "terminal"
            ? {
                label:
                  currentTerminal?.cli || activeMobileTab.childId
                    ? t("Conversation")
                    : t("Terminal"),
                title:
                  currentTerminal && !activeMobileTab.childId
                    ? mobileSessionTitle(currentTerminal)
                    : activeMobileTab.title,
              }
            : undefined
        }
        onStopChild={activeChild ? () => onStopChild(activeChild) : undefined}
        onSearchTerminal={currentTerminal ? onSearchTerminal : undefined}
        onNew={onNewMobileTab}
        onCloseView={
          activeMobileTab ? () => onCloseTab(activeMobileTab.id) : undefined
        }
      >
        {tabs.length === 0
          ? startScreen()
          : tabs.map((tab) => (
              <div
                key={tab.id}
                className="mobile-retained-view"
                hidden={tab.id !== activeMobileTab?.id}
                data-iori-mobile-view-kind={tab.kind}
                data-iori-workspace-panel={tab.id}
              >
                <PanelView
                  tab={tab}
                  panelId={`mobile:${tab.id}`}
                  renderPanel={renderAll}
                  visible={tab.id === activeMobileTab?.id}
                  t={t}
                />
              </div>
            ))}
      </MobileWorkspace>
    );
  }

  return (
    <div
      ref={dockRoot}
      className={cn(
        "workspace-dock-shell relative flex min-h-0 min-w-0 flex-1",
        maximizedGroup && "has-maximized",
      )}
    >
      {maximizedGroup && (
        <button
          type="button"
          className="fixed inset-0 z-[32] w-full border-0 bg-scrim"
          onClick={onCloseMaximize}
          aria-label={t("Restore pane")}
        />
      )}
      <DockLayout key={scope} context={dockContext} onReady={onDockReady} />
      {maximizedDockGroup &&
        createPortal(
          <>
            <div
              className="workspace-resize-handle absolute inset-y-0 left-0 z-[38] w-2 cursor-ew-resize touch-none"
              onPointerDown={onBeginMaximizedResize(
                kindOfGroup(maximizedDockGroup),
                "left",
              )}
            />
            <div
              className="workspace-resize-handle absolute inset-y-0 right-0 z-[38] w-2 cursor-ew-resize touch-none"
              onPointerDown={onBeginMaximizedResize(
                kindOfGroup(maximizedDockGroup),
                "right",
              )}
            />
          </>,
          dockGroupElement(maximizedDockGroup),
        )}
    </div>
  );
}
