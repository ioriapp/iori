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
import { PanelSlot, RetainedPanels } from "./panel-portal.tsx";
import type { DockviewApi, SerializedDockview } from "dockview-react";
import type {
  ChildSummary,
  HostInfo,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import { useSidebar } from "../components/ui/sidebar.tsx";
import { Button } from "../components/ui/button.tsx";
import { connection } from "../connection.ts";
import { DockLayout, type DockContextValue } from "../DockLayout.tsx";
import { samePath } from "../host-path.ts";
import {
  conversationStartLabel,
  duplicateGoalStarts,
  type OpenWorktree,
} from "../mobile-attention.ts";
import { MobileListBack } from "../MobileListBack.tsx";
import {
  MobileWorkspace,
  type MobileConversationSwitchItem,
  type MobileViewTab,
} from "../MobileWorkspace.tsx";
import { navigationSessionTitle } from "../navigation/quick-open-model.ts";
import type { NumberedTitles } from "../terminal/terminal-disambiguation.ts";
import { randomUuid } from "../random-uuid.ts";
import {
  BrowserPreviewPane,
  defaultBrowserPreviewStrings,
} from "../preview/index.ts";
import type { useWorkspaceTabs } from "./use-workspace-tabs.ts";
import { FinalScreenView } from "../terminal/FinalScreenView.tsx";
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
  browserPreview,
  onOpenBrowserPreviewSettings,
  registerPreviewClose,
  colorScheme,
  settingsOpen,
  isMobile,
  teamsHost,
  t,
  language,
  terminalLists,
  dataNotices,
  openAttention,
  openFinalScreen,
  onOpenBoard,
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
  browserPreview: ReturnType<typeof useWorkspaceTabs>["browserPreview"] & {
    available: boolean;
    close: (id: string) => void;
  };
  onOpenBrowserPreviewSettings: (hostKey: string) => void;
  registerPreviewClose: (
    id: string,
    handler: (() => Promise<void>) | undefined,
  ) => void;
  colorScheme: "light" | "dark";
  settingsOpen: boolean;
  isMobile: boolean;
  teamsHost?: HostInfo;
  t: (key: string) => string;
  language: string;
  terminalLists: Record<string, TerminalListResult>;
  dataNotices: HostDataNotice[];
  openAttention: (item?: AttentionRequest) => Promise<void>;
  openFinalScreen: (terminalId: string, child?: ChildSummary) => void;
  onOpenBoard: (conversation: string) => void;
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
    if (props.kind === "preview")
      return (
        <BrowserPreviewPane
          key={props.tabId}
          tabId={props.tabId}
          terminals={terminalLists[props.host.publicKey]?.terminals ?? []}
          childrenOnHost={childrenByHost[props.host.publicKey] ?? []}
          hostKey={props.host.publicKey}
          hostName={props.host.hostName}
          hostConnected={connectedHosts.includes(props.host.publicKey)}
          worktreePath={props.worktreePath}
          url={props.preview?.url}
          sessionId={props.preview?.sessionId}
          strings={defaultBrowserPreviewStrings(language)}
          mobile={mobileInput}
          colorScheme={colorScheme}
          visible={
            props.visible &&
            !teamsHost &&
            !settingsOpen &&
            foreground &&
            !openingNotification
          }
          onOpenUrl={(url) => browserPreview.openUrl(props.tabId, url)}
          onOpenSettings={() =>
            onOpenBrowserPreviewSettings(props.host.publicKey)
          }
          onOpenTerminal={browserPreview.openTerminal}
          onRegisterBackHandler={props.onBackHandler}
          onRegisterCloseHandler={(handler) =>
            registerPreviewClose(props.tabId, handler)
          }
          onClose={() => browserPreview.close(props.tabId)}
          onSessionChange={(sessionId) =>
            browserPreview.update(props.tabId, { sessionId })
          }
          onPageChange={(url, pageTitle) =>
            browserPreview.update(props.tabId, { url, pageTitle })
          }
        />
      );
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
          onOpenTerminal={(id, screen) => {
            const terminal = terminalLists[
              props.host.publicKey
            ]?.terminals.find((item) => item.id === id);
            if (screen && (screen.archived || !terminal))
              openFinalScreen(id, screen.child);
            else if (terminal)
              void openAttention({ host: props.host, terminal });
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
    if (props.kind === "finalScreen" && props.finalScreenId)
      return (
        <FinalScreenView
          key={props.tabId}
          hostKey={props.host.publicKey}
          terminalId={props.finalScreenId}
          t={t}
          mobile={mobileInput}
          fontFamily={terminalFontFamily}
          fontSize={terminalFontSize}
          rightClick={terminalRightClick}
          visible={props.visible && !teamsHost}
          searchHandle={props.visible ? mobileTerminalSearch : undefined}
          onBackHandler={props.onBackHandler}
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
        ({ host, source }) =>
          host.publicKey === hostKey && source !== "folders",
      );
      // Desktop recovery lives in the sidebar or above the workspace when
      // the sidebar is hidden, never in each individual terminal pane.
      if (!isMobile && notices.some(({ phase }) => phase === "revoked"))
        return null;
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
        onOpenBoard={onOpenBoard}
        onOpenBrowserPreview={
          browserPreview.available ? browserPreview.open : undefined
        }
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
  panels,
  activeMobileTab,
  openWorktrees,
  dataNotices,
  mobileContext,
  terminalLists,
  sessionsFor,
  numberedTitles,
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
  panels?: SerializedDockview["panels"];
  activeMobileTab?: WorkspaceTab;
  openWorktrees: OpenWorktree[];
  dataNotices: HostDataNotice[];
  mobileContext: {
    lastTerminalId?: string;
    boardConversation?: unknown;
    tabHistory: string[];
  };
  terminalLists: Record<string, TerminalListResult>;
  sessionsFor: (hostKey: string, path: string) => TerminalSummary[];
  numberedTitles?: NumberedTitles;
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
  onRetryLoadLayout: () => void;
  onDiscardLayout: () => void;
  onStopChild: (child: ChildSummary) => void;
  onNewMobileTab?: () => void;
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
  const { open: sidebarOpen } = useSidebar();
  if (!target) {
    if (isMobile) return null;
    return (
      <WorkspaceEmptySurface
        toggleLabel={t("Toggle sidebar")}
        message={
          !sidebarOpen && dataNotices.length ? (
            <HostDataNotices notices={dataNotices} t={t} />
          ) : sidebarHasFolders ? (
            t("Select a folder or worktree in the sidebar.")
          ) : !sidebarOpen && hosts.length > 0 ? (
            <Button onClick={() => onAddFolder()}>
              <Plus aria-hidden="true" />
              {t("Add folder")}…
            </Button>
          ) : null
        }
      />
    );
  }

  if (layoutError === "load" && !layoutLoading) {
    return (
      <WorkspaceInlineAlert>
        <MobileListBack t={t} />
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

  const withPanels = (layout: ReactNode) => (
    <RetainedPanels
      key={scope}
      tabs={tabs}
      panels={panels}
      renderPanel={renderAll}
      t={t}
    >
      {layout}
    </RetainedPanels>
  );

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
    const finalScreen =
      activeMobileTab?.kind === "finalScreen" ? activeMobileTab : undefined;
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
      finalScreen?.teamConversation ??
      boardParent?.teamConversation ??
      (session && conversationOf(session));
    const parent = conversation ? parents.get(conversation) : undefined;
    const sessionTitle = (terminal: TerminalSummary) =>
      childOf(terminal)?.title ??
      numberedTitles?.get(terminal.id)?.title ??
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
          displayNumber: numberedTitles?.get(terminal.id)?.displayNumber,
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
          active: !finalScreen && session?.id === terminal.id,
          elapsedSinceMs:
            cliStatus?.since ?? child?.startedAt ?? terminal.createdAt,
          onSelect: () => onOpenTerminalSession(terminal),
        };
      },
    );
    for (const tab of tabs) {
      if (!tab.finalScreenId) continue;
      conversationItems.push({
        group: tab.teamConversation === conversation ? "current" : "other",
        id: tab.id,
        terminalId: tab.finalScreenId,
        title: tab.title,
        subtitle: t("Read-only"),
        isChild: true,
        active: finalScreen?.id === tab.id,
        onSelect: () => dockContext.setActiveTab(tab.id),
      });
    }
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
        label: finalScreen ? t("Final screen") : terminalLabel,
        kind: "terminal",
        active: Boolean(finalScreen) || activeMobileTab?.kind === "terminal",
        badge: worktreeAttentionCount > 0 ? worktreeAttentionCount : undefined,
        onSelect: () => {
          if (finalScreen) return;
          if (session) onOpenTerminalSession(session);
          else {
            const screen = tabs.find((tab) => tab.finalScreenId);
            if (screen) dockContext.setActiveTab(screen.id);
            else onNewMobileTab?.();
          }
        },
      },
      ...tabs
        .filter((tab) => tab.kind === "preview")
        .map((tab) => ({
          id: tab.id,
          kind: "preview" as const,
          label: tab.title,
          active: activeMobileTab?.id === tab.id,
          onSelect: () => dockContext.setActiveTab(tab.id),
        })),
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
    return withPanels(
      <MobileWorkspace
        usage={mobileUsage}
        location={location}
        t={t}
        viewTabs={viewTabs}
        conversationItems={conversationItems}
        currentGoal={currentGoal}
        activeSession={
          finalScreen
            ? { label: t("Final screen"), title: finalScreen.title }
            : activeMobileTab?.kind === "terminal"
              ? {
                  label:
                    currentTerminal?.cli || activeMobileTab.childId
                      ? t("Conversation")
                      : t("Terminal"),
                  title: currentTerminal
                    ? sessionTitle(currentTerminal)
                    : activeMobileTab.title,
                  displayNumber: activeMobileTab.displayNumber,
                }
              : currentGoal
                ? { label: t("Goal"), title: currentGoal }
                : undefined
        }
        onStopChild={activeChild ? () => onStopChild(activeChild) : undefined}
        onSearchTerminal={
          currentTerminal || finalScreen ? onSearchTerminal : undefined
        }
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
                <PanelSlot
                  tab={tab}
                  panelId={`mobile:${tab.id}`}
                  renderPanel={renderAll}
                  visible={tab.id === activeMobileTab?.id}
                  t={t}
                />
              </div>
            ))}
      </MobileWorkspace>,
    );
  }

  return withPanels(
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
      <DockLayout context={dockContext} onReady={onDockReady} />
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
    </div>,
  );
}
