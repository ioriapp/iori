import type {
  ComponentProps,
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
import {
  MobileHome,
  conversationStartLabel,
  type OpenWorktree,
} from "../MobileHome.tsx";
import { duplicateGoalStarts } from "../mobile-home-model.ts";
import {
  MobileWorkspace,
  type MobileConversationSwitchItem,
  type MobileViewTab,
} from "../MobileWorkspace.tsx";
import { navigationSessionTitle } from "../navigation/quick-open-model.ts";
import { randomUuid } from "../random-uuid.ts";
import { Board } from "../teams/Board.tsx";
import { childStatus } from "../teams/children.ts";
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
  mobileHome,
  mobileContext,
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
  onQuickOpen,
  onRetryLoadLayout,
  onDiscardLayout,
  onStopChild,
  onNewMobileTab,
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
  mobileHome: Pick<
    ComponentProps<typeof MobileHome>,
    | "onStart"
    | "onChild"
    | "onView"
    | "pinnedKeys"
    | "archivedKeys"
    | "recentWorktreeKeys"
  >;
  mobileContext: {
    lastTerminalId?: string;
    boardConversation?: unknown;
    tabHistory: string[];
  };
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
  onQuickOpen: () => void;
  onRetryLoadLayout: () => void;
  onDiscardLayout: () => void;
  onStopChild: (child: ChildSummary) => void;
  onNewMobileTab: () => void;
  onOpenView: (
    kind: Exclude<WorkspaceViewKind, "terminal">,
    conversation?: string,
  ) => void;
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
      (isMobile || hosts.length > 0) && (
        <div className="flex flex-col items-center gap-2 py-4 text-center text-sm text-muted-foreground">
          {hosts.length > 0 &&
            t("Open a folder with Add folder in the sidebar.")}
          <Button
            className="mobile:min-h-11 pointer-coarse:min-h-10"
            onClick={() => onAddFolder()}
          >
            <Plus aria-hidden="true" />
            {t(hosts.length ? "Add folder" : "Add iori Host")}…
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
        {...mobileHome}
        terminalLists={terminalLists}
        childrenByHost={childrenByHost}
        onAddFolder={onAddFolder}
        onBoard={onBoard}
        attention={attentionItems}
        onAttention={onAttention}
        onOpen={onOpenWorktree}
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
    const worktreeTerminals = sessionsFor(currentHostKey, target.worktree.path);
    const allTerminals = terminalLists[currentHostKey]?.terminals ?? [];
    const byId = new Map(
      allTerminals.map((terminal) => [terminal.id, terminal]),
    );
    const parents = new Map(
      worktreeTerminals.flatMap((terminal) =>
        terminal.teamConversation
          ? [[terminal.teamConversation, terminal] as const]
          : [],
      ),
    );
    const children = childrenByHost[currentHostKey] ?? [];
    const starts = duplicateGoalStarts(parents.values(), t("Terminal"));
    const byChildId = new Map(children.map((child) => [child.id, child]));
    const byTerminalId = new Map(
      children.map((child) => [child.terminalId, child]),
    );
    const childOf = (terminal: TerminalSummary) =>
      byTerminalId.get(terminal.id) ??
      (terminal.teamChild ? byChildId.get(terminal.teamChild) : undefined);
    const conversationOf = (terminal: TerminalSummary) =>
      childOf(terminal)?.conversation ?? terminal.teamConversation;
    const currentTerminal =
      activeMobileTab?.kind === "terminal" && activeMobileTab.terminalId
        ? byId.get(activeMobileTab.terminalId)
        : undefined;
    const currentChild = currentTerminal && childOf(currentTerminal);
    const activeChild =
      currentChild &&
      !["finished", "stopped", "failed"].includes(currentChild.state)
        ? currentChild
        : undefined;
    // Board has its own goal. It never replaces the conversation the user
    // last visited, including when returning via Files or Git.
    const sessionTabs = new Map(
      tabs
        .filter((tab) => tab.kind === "terminal" || tab.kind === "board")
        .map((tab) => [tab.id, tab]),
    );
    const visited = [...mobileContext.tabHistory].reverse();
    const previous = visited.find((id) => sessionTabs.has(id));
    const context =
      sessionTabs.get(activeMobileTab?.id ?? "") ??
      (previous ? sessionTabs.get(previous) : undefined);
    const boardParent =
      context?.kind === "board" &&
      typeof mobileContext.boardConversation === "string"
        ? parents.get(mobileContext.boardConversation)
        : undefined;
    const previousTerminal = visited.find(
      (id) => sessionTabs.get(id)?.kind === "terminal",
    );
    const session =
      currentTerminal ??
      byId.get(sessionTabs.get(previousTerminal ?? "")?.terminalId ?? "") ??
      byId.get(mobileContext.lastTerminalId ?? "") ??
      boardParent ??
      worktreeTerminals[0];
    const conversation =
      boardParent?.teamConversation ?? (session && conversationOf(session));
    const parent = conversation ? parents.get(conversation) : undefined;
    const sessionTitle = (terminal: TerminalSummary) =>
      childOf(terminal)?.title ??
      navigationSessionTitle(terminal, t("Terminal"));
    const currentGoal = parent && sessionTitle(parent);
    const currentChildren = parent
      ? allTerminals.filter(
          (terminal) =>
            terminal.id !== parent.id &&
            conversationOf(terminal) === conversation,
        )
      : [];
    const ordered = parent
      ? [
          parent,
          ...currentChildren,
          ...worktreeTerminals.filter((terminal) => terminal.id !== parent.id),
        ]
      : worktreeTerminals;
    const conversationItems: MobileConversationSwitchItem[] = ordered.map(
      (terminal) => {
        const child = childOf(terminal);
        const cliStatus = terminal.cliStatus ?? child?.cliStatus;
        return {
          group: (
            parent
              ? conversationOf(terminal) === conversation
              : terminal.id === session?.id
          )
            ? "current"
            : "other",
          id: terminal.id,
          terminalId: terminal.id,
          title: sessionTitle(terminal),
          subtitle:
            conversationStartLabel(starts.get(terminal.id), t) ??
            (terminal.cli ? "" : terminal.shell),
          role: child?.role,
          cli: terminal.cli ?? child?.cli,
          childStatus:
            child && cliStatus?.outcome !== "failure"
              ? childStatus({ ...child, cliStatus })
              : undefined,
          cliStatus,
          isChild: Boolean(child || terminal.teamChild),
          isParent: Boolean(
            terminal.teamConversation && !terminal.teamChild && !child,
          ),
          active: session?.id === terminal.id,
          elapsedSinceMs:
            cliStatus?.since ?? child?.startedAt ?? terminal.createdAt,
          onSelect: () => onOpenTerminalSession(terminal),
        };
      },
    );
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
        (samePath(
          item.terminal.worktreePath ?? item.terminal.cwd,
          target.worktree.path,
        ) ||
          parents.has(conversationOf(item.terminal) ?? "")),
    ).length;
    const hasBoard =
      tabs.some((tab) => tab.kind === "board") || parents.size > 0;
    const isGitRepo = Boolean(
      target.folder.worktrees?.length ||
      target.worktree.branch ||
      target.worktree.detached ||
      tabs.some((tab) => tab.kind === "git"),
    );
    const terminalLabel =
      session?.runCommand?.name ||
      (session?.cli || session?.teamChild || session?.teamConversation
        ? t("Conversation")
        : t("Terminal"));
    const viewTabs: MobileViewTab[] = [
      {
        id: "mobile-view-terminal",
        label: terminalLabel,
        kind: "terminal",
        active: activeMobileTab?.kind === "terminal",
        badge: worktreeAttentionCount > 0 ? worktreeAttentionCount : undefined,
        onSelect: () => {
          if (session) onOpenTerminalSession(session);
          else onNewMobileTab();
        },
      },
      ...(hasBoard
        ? [
            {
              id: "mobile-view-board",
              label: "Board",
              kind: "board" as const,
              active: activeMobileTab?.kind === "board",
              onSelect: () => onOpenView("board", parent?.teamConversation),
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
    return (
      <MobileWorkspace
        usage={mobileUsage}
        location={location}
        t={t}
        viewTabs={viewTabs}
        conversationItems={conversationItems}
        currentGoal={currentGoal}
        activeSession={
          activeMobileTab?.kind === "terminal"
            ? {
                label:
                  currentTerminal?.cli || activeMobileTab.childId
                    ? t("Conversation")
                    : t("Terminal"),
                title: currentTerminal
                  ? sessionTitle(currentTerminal)
                  : activeMobileTab.title,
              }
            : currentGoal
              ? { label: t("Goal"), title: currentGoal }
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
