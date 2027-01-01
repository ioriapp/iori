import {
  navSelection,
  workActionColumns,
  workTreeToggle,
  workTreeToggleWidth,
} from "./components/NavList.tsx";
import { ItemButton } from "./components/ui/item-button.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bot,
  CircleDot,
  Folder,
  ListFilter,
  MoreHorizontal,
  Plus,
  Search,
  Server,
  Settings,
  Zap,
} from "lucide-react";
import type {
  FolderHistoryItem,
  HostInfo,
  TerminalSummary,
  Worktree,
} from "@iori/protocol";
import { cn } from "cn";
import {
  useWorktreeRemovalFlow,
  locallyRemoving,
} from "./worktree-removal-flow.ts";
import ioriIcon from "./assets/iori-icon.svg";
import { hostPathKey } from "./host-path.ts";
import { MiddleEllipsis } from "./MiddleEllipsis.tsx";
import { connection } from "./connection.ts";
import { useForgeStatus, forgeKey } from "./forge-status.ts";
import { issueRepositoryKey } from "./issues/issue-repositories.ts";
import { SidebarSort, SortableSidebarItem } from "./SidebarSort.tsx";
import { SettingsUpdateMark } from "./updates/UpdateSettings.tsx";
import { hasWindowChrome } from "./native.ts";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover.tsx";
import { ToggleGroup, ToggleGroupItem } from "./components/ui/toggle-group.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./components/ui/collapsible.tsx";
import { DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";
import { ContextMenuTrigger } from "./components/ui/context-menu.tsx";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "./components/ui/sidebar.tsx";
import { basename } from "./workspace-panel.tsx";
import { disambiguateWorktreeLabels } from "./terminal/terminal-disambiguation.ts";
import {
  HostIndicator,
  HostDataNotices,
} from "./workspace/HostDataNotices.tsx";
import { isStalledCliStatus, useTick } from "./CliStatus.tsx";
import { StatusDot } from "./components/StatusDot.tsx";
import {
  worktreesOf,
  type NavigationProps,
  type SidebarFolder,
} from "./navigation/types.ts";
import {
  isWorktreeActive,
  mobileWorktreeRows,
  partitionWorktrees,
  pruneWorktreeOrgKeys,
  worktreeOrgKey,
} from "./navigation/sidebar-organization.ts";
import {
  matchesWorktreeNeedle,
  SORTABLE_ITEM_CLASS,
  SortableRowButton,
  WorktreeMenuContent,
  WorktreeItem,
  WorktreeMenu,
} from "./navigation/WorktreeItem.tsx";
import { StatusListView } from "./navigation/StatusListView.tsx";
import {
  buildRecentConversations,
  readExpandedTeamChildren,
  readSidebarGroupMode,
  writeExpandedTeamChildren,
  writeSidebarGroupMode,
  type SidebarGroupMode,
} from "./navigation/status-view-model.ts";

export { worktreesOf, type SidebarFolder };

export function indexWorktreeSessions(
  lists: Record<string, { terminals: TerminalSummary[] }>,
  children: Record<string, { terminalIds: ReadonlySet<string> }>,
): NavigationProps["sessionsFor"] {
  const hosts = new Map<string, Map<string, TerminalSummary[]>>();
  for (const [host, list] of Object.entries(lists)) {
    const paths = new Map<string, TerminalSummary[]>();
    hosts.set(host, paths);
    const childIds = children[host]?.terminalIds;
    for (const terminal of list.terminals) {
      if (
        terminal.teamPreviousParent ||
        terminal.teamChild ||
        childIds?.has(terminal.id)
      )
        continue;
      const key = hostPathKey(terminal.worktreePath ?? terminal.cwd);
      const sessions = paths.get(key);
      if (sessions) sessions.push(terminal);
      else paths.set(key, [terminal]);
    }
  }
  return (host, path) => hosts.get(host)?.get(hostPathKey(path)) ?? [];
}

export function Navigation({
  showForgeStatus,
  clisRevision,
  childRows: getChildRows,
  isChildWorktree,
  sessionsFor,
  numberedTitlesByHost,
  t,
  onReorderHosts,
  collapsedKeys,
  onCollapsedChange,
  pinnedKeys,
  onPinnedChange,
  archivedKeys,
  onArchivedChange,
  clientOs,
  onOpenQuickOpen,
  onReorderFolders,
  mobileListVisible,
  listScrollTop,
  mobileUsage,
  mobileAttention,
  pcAttention,
  attentionOpen = false,
  attentionHasRows = false,
  onAttentionOpenChange,
  teamsHostKey,
  onTeams,
  issueRepositories,
  folders,
  selected,
  removeError,
  dragViews,
  onSelectWorktree,
  onCreate,
  onOpenIssues,
  onDeleteWorktree,
  onOpenBoard,
  onNewTab,
  onOpenCi,
  onDragView,
  onAddFolder,
  onRegisterNewHost,
  onRemoveFolder,
  onSettings,
  attentionCount,
  onAttention,
  activeTerminalId,
  activeBoardConversation,
  terminalErrors,
  onOpenTerminal,
  onCloseTerminal,
  onCloseAllTerminals,
  onRestartCommand,
  onStopCommand,
  hosts,
  connectedHosts,
  loadedHistoryHosts,
  hasConfirmedFullHistory,
  dataNotices,
  checking,
}: NavigationProps & { activeBoardConversation?: string }) {
  const removalState = useWorktreeRemovalFlow();
  const isRemoving = (hostKey: string, path: string) =>
    locallyRemoving(removalState, hostKey, path) ||
    folders.some(
      (entry) =>
        entry.host.publicKey === hostKey &&
        entry.folder.worktrees?.some(
          (item) => item.path === path && item.removing,
        ),
    );
  const { isMobile, open: sidebarOpen } = useSidebar();
  const scroll = useRef<HTMLDivElement>(null);
  const attention = useRef<HTMLDivElement>(null);
  const [attentionOffscreen, setAttentionOffscreen] = useState(false);
  const [unreadOffscreen, setUnreadOffscreen] = useState({
    above: 0,
    below: 0,
  });
  const measureUnreadOffscreen = () => {
    const container = scroll.current;
    if (!container) {
      setUnreadOffscreen((current) =>
        current.above === 0 && current.below === 0
          ? current
          : { above: 0, below: 0 },
      );
      return;
    }
    const containerRect = container.getBoundingClientRect();
    let above = 0;
    let below = 0;
    for (const el of container.querySelectorAll<HTMLElement>(
      '[data-iori-unread="true"]',
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.bottom <= containerRect.top + 1) above++;
      else if (rect.top >= containerRect.bottom - 1) below++;
    }
    setUnreadOffscreen((current) =>
      current.above === above && current.below === below
        ? current
        : { above, below },
    );
  };
  const scrollToUnread = (direction: "above" | "below") => {
    const container = scroll.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const candidates: HTMLElement[] = [];
    for (const el of container.querySelectorAll<HTMLElement>(
      '[data-iori-unread="true"]',
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (direction === "above" && rect.bottom <= containerRect.top + 1)
        candidates.push(el);
      else if (direction === "below" && rect.top >= containerRect.bottom - 1)
        candidates.push(el);
    }
    const target =
      direction === "above" ? candidates[candidates.length - 1] : candidates[0];
    if (!target) return;
    target.scrollIntoView({
      block: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };
  const hasAttention = mobileListVisible && attentionCount > 0;
  useLayoutEffect(() => {
    if (mobileListVisible && scroll.current)
      scroll.current.scrollTop = listScrollTop.current;
  }, [mobileListVisible, listScrollTop]);
  useEffect(() => {
    if (!hasAttention || !scroll.current || !attention.current) {
      setAttentionOffscreen(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setAttentionOffscreen(!entry.isIntersecting);
      },
      { root: scroll.current },
    );
    observer.observe(attention.current);
    return () => observer.disconnect();
  }, [hasAttention]);
  const [cliOrders, setCliOrders] = useState<Record<string, string[]>>({});
  const now = useTick(
    folders.some((entry) =>
      worktreesOf(entry.folder).some((wt) =>
        sessionsFor(entry.host.publicKey, wt.path).some((terminal) =>
          isStalledCliStatus(terminal.cliStatus),
        ),
      ),
    ),
  );
  const connectedKey = JSON.stringify(connectedHosts);
  useEffect(() => {
    let active = true;
    for (const host of connectedHosts)
      void connection
        .requestHost(host, "cli.list", {})
        .then((result) => {
          if (active && result?.ok)
            setCliOrders((current) => ({
              ...current,
              [host]: result.result.clis.map((cli) => cli.id),
            }));
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [connectedKey, clisRevision]);

  const forgeTargets = hosts.map((host) => ({
    host: host.publicKey,
    paths: folders
      .filter(
        (entry) =>
          entry.host.publicKey === host.publicKey &&
          entry.folder.kind === "git",
      )
      .flatMap((entry) => worktreesOf(entry.folder).map((item) => item.path)),
  }));
  const forgeStatuses = useForgeStatus(
    forgeTargets,
    selected?.worktreePath,
    selected?.hostKey,
    showForgeStatus && (isMobile ? mobileListVisible : sidebarOpen),
  );
  const [query, setQuery] = useState("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [groupMode, setGroupMode] =
    useState<SidebarGroupMode>(readSidebarGroupMode);
  const [expandedChildren, setExpandedChildren] = useState<Set<string>>(
    readExpandedTeamChildren,
  );
  const [expandedArchiveRepos, setExpandedArchiveRepos] = useState<Set<string>>(
    () => new Set(),
  );
  const [filterCollapsed, setFilterCollapsed] = useState<Set<string>>(
    new Set(),
  );
  const changeGroupMode = (mode: SidebarGroupMode) => {
    setGroupMode(mode);
    writeSidebarGroupMode(mode);
    if (scroll.current) scroll.current.scrollTop = 0;
  };
  const toggleConversationChildren = (
    conversationKey: string,
    expanded: boolean,
  ) => {
    setExpandedChildren((current) => {
      if (current.has(conversationKey) === expanded) return current;
      const next = new Set(current);
      if (expanded) next.add(conversationKey);
      else next.delete(conversationKey);
      writeExpandedTeamChildren(next);
      return next;
    });
  };
  const needle = query.trim().toLocaleLowerCase();
  const forceOpen = !isMobile && Boolean(activeOnly || needle);
  const mobileFilter = isMobile && Boolean(activeOnly || needle);
  const collapsed = mobileFilter ? filterCollapsed : new Set(collapsedKeys);
  const changeFilter = (text: string, active: boolean) => {
    setQuery(text);
    setActiveOnly(active);
    if (isMobile) {
      setFilterCollapsed(new Set());
      if (scroll.current) scroll.current.scrollTop = 0;
    }
  };
  const pinnedSet = new Set(pinnedKeys);
  const archivedSet = new Set(archivedKeys);
  useEffect(() => {
    if (!collapsedKeys?.length) return;
    const existing = new Set(hosts.map((host) => `host:${host.publicKey}`));
    for (const { host, folder } of folders) {
      if (folder.kind === "git")
        existing.add(`repo:${host.publicKey}:${folder.workspacePath}`);
      for (const item of worktreesOf(folder))
        existing.add(
          `worktree:${host.publicKey}:${folder.workspacePath}:${item.path}`,
        );
    }
    const next = collapsedKeys.filter((id) => {
      const host = hosts.find(
        ({ publicKey }) =>
          id === `host:${publicKey}` ||
          id.startsWith(`repo:${publicKey}:`) ||
          id.startsWith(`worktree:${publicKey}:`),
      );
      // App discards removed Hosts even when the sidebar is unmounted.
      if (!host) return true;
      // An absent row is only gone after its connected Host sent its history.
      if (
        !connectedHosts.includes(host.publicKey) ||
        !loadedHistoryHosts.includes(host.publicKey)
      )
        return true;
      if (
        folders.some(
          ({ host: folderHost, folder }) =>
            folderHost.publicKey === host.publicKey &&
            folder.kind === "git" &&
            folder.worktrees === undefined &&
            id.startsWith(
              `worktree:${host.publicKey}:${folder.workspacePath}:`,
            ),
        )
      )
        return true;
      return existing.has(id);
    });
    if (next.length !== collapsedKeys.length) onCollapsedChange(next, true);
  }, [
    collapsedKeys,
    hosts,
    folders,
    connectedHosts,
    loadedHistoryHosts,
    onCollapsedChange,
  ]);

  useEffect(() => {
    if (!pinnedKeys?.length && !archivedKeys?.length) return;
    const pruneInput = {
      hosts,
      folders,
      connectedHosts,
      loadedHistoryHosts,
    };
    if (pinnedKeys?.length) {
      const nextPinned = pruneWorktreeOrgKeys(pinnedKeys, pruneInput);
      if (
        nextPinned.length !== pinnedKeys.length ||
        nextPinned.some((key, index) => key !== pinnedKeys[index])
      ) {
        onPinnedChange?.(nextPinned, true);
      }
    }
    if (archivedKeys?.length) {
      const nextArchived = pruneWorktreeOrgKeys(archivedKeys, pruneInput);
      if (
        nextArchived.length !== archivedKeys.length ||
        nextArchived.some((key, index) => key !== archivedKeys[index])
      ) {
        onArchivedChange?.(nextArchived, true);
      }
    }
  }, [
    pinnedKeys,
    archivedKeys,
    hosts,
    folders,
    connectedHosts,
    loadedHistoryHosts,
    onPinnedChange,
    onArchivedChange,
  ]);

  useEffect(() => {
    if (isMobile && !mobileListVisible) {
      setUnreadOffscreen((current) =>
        current.above === 0 && current.below === 0
          ? current
          : { above: 0, below: 0 },
      );
      return;
    }
    const container = scroll.current;
    if (!container) return;
    measureUnreadOffscreen();
    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(measureUnreadOffscreen)
        : undefined;
    mutationObserver?.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-iori-unread", "data-state"],
    });
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measureUnreadOffscreen)
        : undefined;
    resizeObserver?.observe(container);
    container.addEventListener("animationend", measureUnreadOffscreen);
    container.addEventListener("transitionend", measureUnreadOffscreen);
    return () => {
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      container.removeEventListener("animationend", measureUnreadOffscreen);
      container.removeEventListener("transitionend", measureUnreadOffscreen);
    };
  }, [isMobile, mobileListVisible, sidebarOpen, groupMode, query, activeOnly]);

  if (isMobile && !mobileListVisible) return null;
  const matching = (value: string) =>
    value.toLocaleLowerCase().includes(needle);
  const toggle = (id: string, open: boolean) => {
    if (collapsed.has(id) === !open) return;
    const next = new Set(collapsed);
    if (open) next.delete(id);
    else next.add(id);
    if (mobileFilter) setFilterCollapsed(next);
    else onCollapsedChange([...next]);
  };
  const togglePin = (key: string) => {
    const next = new Set(pinnedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onPinnedChange?.([...next]);
  };
  const toggleArchive = (key: string) => {
    const next = new Set(archivedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    onArchivedChange?.([...next]);
  };
  const toggleArchiveRepo = (repoKey: string) => {
    setExpandedArchiveRepos((current) => {
      const next = new Set(current);
      if (next.has(repoKey)) next.delete(repoKey);
      else next.add(repoKey);
      return next;
    });
  };
  let activeCount = 0;
  const mobileRows = new Map<Worktree, ReturnType<typeof mobileWorktreeRows>>();

  const renderWorktree = (
    host: HostInfo,
    folder: FolderHistoryItem,
    item: ReturnType<typeof worktreesOf>[number],
    inArchivedSection = false,
  ) => {
    const orgKey = worktreeOrgKey(
      host.publicKey,
      folder.workspacePath,
      item.path,
    );
    const pinned = pinnedSet.has(orgKey);
    const archived =
      folder.kind === "git" && !item.primary && archivedSet.has(orgKey);
    return (
      <WorktreeItem
        key={item.path}
        host={host}
        folder={folder}
        item={item}
        needle={needle}
        mobileRows={mobileRows.get(item)}
        disconnected={isMobile && !connectedHosts.includes(host.publicKey)}
        isMobile={isMobile}
        isSelected={
          selected?.hostKey === host.publicKey &&
          selected.workspacePath === folder.workspacePath &&
          selected.worktreePath === item.path
        }
        pinned={pinned}
        archived={archived}
        inArchivedSection={inArchivedSection}
        removing={isRemoving(host.publicKey, item.path)}
        isRemoving={isRemoving}
        collapsed={collapsed}
        toggle={toggle}
        cliOrder={cliOrders[host.publicKey] ?? []}
        forgeStatus={
          showForgeStatus
            ? forgeStatuses[forgeKey(host.publicKey, item.path)]
            : undefined
        }
        childRows={getChildRows(host.publicKey, item.path)}
        sessions={sessionsFor(host.publicKey, item.path)}
        activeOnly={activeOnly}
        numberedTitles={numberedTitlesByHost[host.publicKey]}
        activeTerminalId={activeTerminalId}
        activeBoardConversation={activeBoardConversation}
        terminalErrors={terminalErrors[host.publicKey] ?? {}}
        dragViews={dragViews}
        now={now}
        t={t}
        onSelectWorktree={onSelectWorktree}
        checking={
          checking?.hostKey === host.publicKey && checking.path === item.path
        }
        onTogglePin={() => togglePin(orgKey)}
        onToggleArchive={() => toggleArchive(orgKey)}
        onCreate={onCreate}
        onOpenBoard={onOpenBoard}
        expandedChildren={expandedChildren}
        onToggleChildren={toggleConversationChildren}
        forceExpandChildren={Boolean(needle)}
        onNewTab={onNewTab}
        onOpenCi={onOpenCi}
        onDragView={onDragView}
        onOpenTerminal={onOpenTerminal}
        onCloseTerminal={onCloseTerminal}
        onCloseAllTerminals={onCloseAllTerminals}
        onRestartCommand={onRestartCommand}
        onStopCommand={onStopCommand}
        onDeleteWorktree={onDeleteWorktree}
        onRemoveFolder={onRemoveFolder}
        onSettings={onSettings}
      />
    );
  };

  let visibleWorktreeCount = 0;

  const partitionFolderItems = (
    host: HostInfo,
    folder: FolderHistoryItem,
    items: Worktree[],
  ) => {
    const selectedTab = {
      terminalId: activeTerminalId,
      boardConversation: activeBoardConversation,
    };
    const filteredByQuery = isMobile
      ? items.filter((item) => {
          const pr =
            showForgeStatus &&
            forgeStatuses[forgeKey(host.publicKey, item.path)]?.pullRequest;
          const pathMatches = matching(
            [
              host.hostName,
              folder.workspacePath,
              folder.path,
              item.branch,
              item.path,
              pr ? "#" + pr.number : "",
            ].join(" "),
          );
          const filtered = mobileWorktreeRows(
            sessionsFor(host.publicKey, item.path),
            getChildRows(host.publicKey, item.path).children,
            activeOnly,
            needle,
            pathMatches,
            selectedTab,
          );
          activeCount += filtered.activeCount;
          mobileRows.set(item, filtered);
          return filtered.sessions.length > 0 || (!activeOnly && pathMatches);
        })
      : needle
        ? items.filter((item) =>
            matchesWorktreeNeedle({
              host,
              folder,
              item,
              terminals: sessionsFor(host.publicKey, item.path),
              children: getChildRows(host.publicKey, item.path).children,
              needle,
            }),
          )
        : activeOnly
          ? items.map((item) => {
              const filtered = mobileWorktreeRows(
                sessionsFor(host.publicKey, item.path),
                getChildRows(host.publicKey, item.path).children,
                true,
                "",
                false,
                selectedTab,
              );
              mobileRows.set(item, filtered);
              return item;
            })
          : items;
    return partitionWorktrees(filteredByQuery, {
      hostKey: host.publicKey,
      workspacePath: folder.workspacePath,
      pinnedKeys: pinnedSet,
      archivedKeys: archivedSet,
      activeOnly,
      hasQuery: Boolean(needle),
      selectedWorktreePath:
        selected?.hostKey === host.publicKey &&
        selected.workspacePath === folder.workspacePath
          ? selected.worktreePath
          : undefined,
      isActive: (item) =>
        isWorktreeActive(
          sessionsFor(host.publicKey, item.path),
          getChildRows(host.publicKey, item.path).children,
        ),
    });
  };

  const repository = (host: HostInfo, folder: FolderHistoryItem) => {
    const items = worktreesOf(folder).filter(
      (worktree) =>
        worktree.primary || !isChildWorktree(host.publicKey, worktree.path),
    );
    const { visible, archived } = partitionFolderItems(host, folder, items);
    if (visible.length === 0 && archived.length === 0) return null;
    const nonArchived = items.filter(
      (item) =>
        item.primary ||
        !archivedSet.has(
          worktreeOrgKey(host.publicKey, folder.workspacePath, item.path),
        ),
    );
    const hasCloseAll = nonArchived.some(
      (item) => sessionsFor(host.publicKey, item.path).length > 0,
    );
    visibleWorktreeCount += visible.length + archived.length;
    const rows = visible.map((item) =>
      renderWorktree(host, folder, item, false),
    );
    const archivedRows = archived.map((item) =>
      renderWorktree(host, folder, item, true),
    );
    const id = `repo:${host.publicKey}:${folder.workspacePath}`;
    const open = forceOpen || !collapsed.has(id);
    const archiveRepoKey = `${host.publicKey}:${folder.workspacePath}`;
    const archiveExpanded = expandedArchiveRepos.has(archiveRepoKey);
    const openIssues = issueRepositories[
      issueRepositoryKey(host.publicKey, folder.workspacePath)
    ]
      ? () => onOpenIssues(host, folder)
      : undefined;
    const repositoryMenu = (dropdown: boolean) => (
      <WorktreeMenuContent
        dropdown={dropdown}
        onIssues={openIssues}
        onCreate={() => onCreate(host, folder)}
        disconnected={isMobile && !connectedHosts.includes(host.publicKey)}
        host={host}
        folder={folder}
        t={t}
        onSettings={onSettings}
        onCloseAll={
          hasCloseAll && onCloseAllTerminals
            ? () =>
                onCloseAllTerminals(
                  host,
                  nonArchived.map((item) => item.path),
                  basename(folder.workspacePath),
                  disambiguateWorktreeLabels(nonArchived, folder.workspacePath),
                )
            : undefined
        }
        onDeleteWorktree={onDeleteWorktree}
        onRemoveFolder={onRemoveFolder}
      />
    );
    return (
      <SortableSidebarItem
        id={folder.workspacePath}
        disabled={Boolean(needle) || activeOnly}
        key={folder.workspacePath}
        className={cn(
          SORTABLE_ITEM_CLASS,
          "nav-workspace nav-repository mx-1.5 mt-1.5 mb-0 [.nav-workspace~&]:mt-3",
        )}
      >
        <Collapsible
          open={open}
          onOpenChange={(value) => !forceOpen && toggle(id, value)}
        >
          <div className="nav-repository-heading group/row flex items-center rounded-md hover:bg-sidebar-accent/60">
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className={workTreeToggle}
                disabled={forceOpen}
                aria-label={t(
                  open ? "Collapse {name}" : "Expand {name}",
                ).replace("{name}", basename(folder.workspacePath))}
                data-iori-action="repository-toggle"
              >
                <CollapsibleChevron open={open} />
              </Button>
            </CollapsibleTrigger>
            <WorktreeMenu>
              <ContextMenuTrigger asChild>
                <CollapsibleTrigger asChild>
                  <SortableRowButton
                    sortable={!needle && !activeOnly}
                    className="nav-repository-button h-auto min-h-6.5 min-w-0 flex-1 touch-manipulation gap-1 pl-0 pr-1.5 py-0.5 hover:bg-transparent data-open:hover:bg-transparent text-sm font-semibold tracking-[-0.01em] text-foreground disabled:opacity-100 aria-disabled:opacity-100 mobile:min-h-touch pointer-coarse:min-h-touch"
                    data-iori-repository-path={folder.workspacePath}
                    data-iori-workspace-path={folder.workspacePath}
                    title={folder.workspacePath}
                  >
                    <Folder
                      className="size-3.5 shrink-0 text-foreground/85"
                      fill="currentColor"
                      strokeWidth={1.25}
                      aria-hidden="true"
                    />
                    <MiddleEllipsis
                      text={basename(folder.workspacePath)}
                      className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                    />
                  </SortableRowButton>
                </CollapsibleTrigger>
              </ContextMenuTrigger>
              {repositoryMenu(false)}
            </WorktreeMenu>
            {openIssues && (
              <Button
                variant="ghost"
                size="icon"
                className="nav-repository-action text-muted-foreground hover:text-foreground"
                aria-label="Issues"
                title="Issues"
                data-iori-action="repository-issues"
                data-iori-repository-path={folder.workspacePath}
                onClick={openIssues}
              >
                <CircleDot className="size-3.5" aria-hidden="true" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              className="nav-repository-action text-muted-foreground hover:text-foreground"
              aria-label={t("New worktree")}
              title={t("New worktree")}
              disabled={isMobile && !connectedHosts.includes(host.publicKey)}
              data-iori-action="new-worktree"
              data-iori-repository-path={folder.workspacePath}
              onClick={() => onCreate(host, folder)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </Button>
            {!isMobile && (
              <WorktreeMenu dropdown>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="text-muted-foreground hover:text-foreground"
                    aria-label={`${basename(folder.workspacePath)} ${t("Menu")}`}
                    data-iori-action="repository-menu"
                  >
                    <MoreHorizontal className="size-3.5" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                {repositoryMenu(true)}
              </WorktreeMenu>
            )}
          </div>
          <CollapsibleContent>
            <SidebarMenu className="gap-0">
              {rows}
              {archivedRows.length > 0 && (
                <li className="mt-0.5">
                  <Collapsible
                    open={archiveExpanded}
                    onOpenChange={() => toggleArchiveRepo(archiveRepoKey)}
                  >
                    <CollapsibleTrigger asChild>
                      <ItemButton
                        kind="row"
                        data-iori-action="archived-toggle"
                        className="h-auto min-h-6 w-full items-center gap-1 rounded-md py-0.5 pr-1.5 pl-2 text-xs font-normal text-muted-foreground hover:bg-sidebar-accent hover:text-foreground mobile:min-h-touch pointer-coarse:min-h-touch"
                      >
                        <span
                          className={cn(
                            "flex shrink-0 justify-center -mr-1",
                            workTreeToggleWidth,
                          )}
                        >
                          <CollapsibleChevron open={archiveExpanded} />
                        </span>
                        <Archive
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 truncate">
                          {t("Archived")}
                        </span>
                        <span className="ml-auto flex shrink-0 items-center gap-1 text-2xs tabular-nums text-muted-foreground">
                          <span>{archivedRows.length}</span>
                        </span>
                      </ItemButton>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="flex w-full min-w-0 flex-col gap-0">
                        {archivedRows}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                </li>
              )}
            </SidebarMenu>
          </CollapsibleContent>
        </Collapsible>
      </SortableSidebarItem>
    );
  };

  const plainFolder = (host: HostInfo, folder: FolderHistoryItem) => {
    const { visible } = partitionFolderItems(host, folder, worktreesOf(folder));
    if (visible.length === 0) return null;
    visibleWorktreeCount += visible.length;
    return visible.map((item) => renderWorktree(host, folder, item, false));
  };

  const hostSection = (host: HostInfo) => {
    const notices = dataNotices.filter(
      (notice) => notice.host.publicKey === host.publicKey,
    );
    const own = folders.filter(
      (item) => item.host.publicKey === host.publicKey,
    );
    const rows = own.map(({ folder }) =>
      folder.kind === "git"
        ? repository(host, folder)
        : plainFolder(host, folder),
    );
    if (
      (needle || (isMobile && activeOnly)) &&
      notices.length === 0 &&
      !rows.flat().some(Boolean) &&
      ((isMobile && activeOnly) ||
        !matching(`${host.hostName} ${t("AI Agents/Teams")}`))
    )
      return null;
    const id = `host:${host.publicKey}`;
    const open = forceOpen || !collapsed.has(id);
    const connected = connectedHosts.includes(host.publicKey);
    const foldersReady = hasConfirmedFullHistory[host.publicKey];

    return (
      <SortableSidebarItem
        id={host.publicKey}
        disabled={Boolean(needle) || activeOnly}
        className={cn(
          SORTABLE_ITEM_CLASS,
          workActionColumns,
          "nav-host-section mt-4 first:mt-1",
        )}
        key={host.publicKey}
      >
        <Collapsible
          open={open}
          onOpenChange={(value) => !forceOpen && toggle(id, value)}
        >
          <div className="nav-host-row relative mx-1.5 flex items-center">
            <CollapsibleTrigger asChild>
              <SortableRowButton
                sortable={!needle && !activeOnly}
                className="nav-host-title flex h-auto min-h-6 min-w-0 flex-1 touch-manipulation items-center gap-1.5 px-1 py-1 text-xs font-medium tracking-[0.005em] text-muted-foreground disabled:opacity-100 aria-disabled:opacity-100 mobile:min-h-touch pointer-coarse:min-h-touch"
                disabled={forceOpen}
                data-iori-host-key={host.publicKey}
                title={host.hostName}
              >
                <span
                  className={cn(
                    "inline-flex shrink-0",
                    forceOpen && "opacity-45",
                  )}
                >
                  <CollapsibleChevron open={open} />
                </span>
                <MiddleEllipsis
                  text={host.hostName}
                  className="nav-host-name min-w-0 flex-1 overflow-hidden tracking-normal whitespace-nowrap"
                />
                <span className="ml-auto inline-flex shrink-0 items-center gap-2">
                  {host.os && (
                    <span className="nav-host-os shrink-0 text-2xs font-normal text-muted-foreground">
                      {host.os}
                    </span>
                  )}
                  <HostIndicator
                    notice={
                      open && connected
                        ? undefined
                        : (notices.find((notice) => !notice.loading) ??
                          notices[0])
                    }
                    t={t}
                  />
                </span>
              </SortableRowButton>
            </CollapsibleTrigger>
            <Button
              variant="ghost"
              size="icon"
              className="nav-host-settings text-muted-foreground hover:text-foreground"
              aria-label={t("Host settings")}
              title={t("Host settings")}
              data-iori-action="host-settings-open"
              data-iori-host-key={host.publicKey}
              onClick={() => onSettings(host.publicKey)}
            >
              <span className="relative inline-flex">
                <Settings className="size-3.5" aria-hidden="true" />
              </span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="nav-host-add text-muted-foreground hover:text-foreground"
              aria-label={t("Add folder")}
              title={t("Add folder")}
              disabled={isMobile && !connected}
              data-iori-action="sidebar-add-folder"
              data-iori-host-name={host.hostName}
              onClick={() => onAddFolder(host.publicKey)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
          <CollapsibleContent>
            <SidebarMenu
              className={cn(
                "gap-0",
                !connected && "[&>.nav-workspace]:opacity-85",
              )}
            >
              {(!isMobile ||
                matching(`${host.hostName} ${t("AI Agents/Teams")}`)) && (
                <SidebarMenuItem className="mx-1.5">
                  <SidebarMenuButton
                    isActive={teamsHostKey === host.publicKey}
                    aria-current={
                      teamsHostKey === host.publicKey ? "page" : undefined
                    }
                    className={cn(
                      "h-auto min-h-7 gap-2 px-2 py-1 text-compact text-sidebar-foreground/85 data-[active=true]:font-semibold data-[active=true]:[&>svg]:text-primary mobile:min-h-touch pointer-coarse:min-h-touch",
                      teamsHostKey === host.publicKey && navSelection,
                    )}
                    data-iori-action="open-agents-teams"
                    data-iori-host-key={host.publicKey}
                    onClick={() => onTeams(host)}
                  >
                    <Bot className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t("AI Agents/Teams")}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
              {(isMobile || sidebarOpen) && notices.length > 0 && (
                <li className="mx-3 empty:hidden">
                  <HostDataNotices notices={notices} showName={false} t={t} />
                </li>
              )}
              <SidebarSort
                ids={own.map(({ folder }) => folder.workspacePath)}
                disabled={Boolean(needle) || activeOnly}
                t={t}
                onReorder={(paths) => onReorderFolders(host.publicKey, paths)}
              >
                {rows}
              </SidebarSort>
              {own.length === 0 && foldersReady && !needle && !activeOnly && (
                <SidebarMenuItem className="nav-worktree mx-1.5">
                  <SidebarMenuButton
                    className="nav-add-folder h-auto min-h-8 gap-2 px-2 py-1 text-sm text-muted-foreground mobile:min-h-touch pointer-coarse:min-h-touch"
                    disabled={isMobile && !connected}
                    onClick={() => onAddFolder(host.publicKey)}
                  >
                    <Plus className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{t("Add folder")}…</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </CollapsibleContent>
        </Collapsible>
      </SortableSidebarItem>
    );
  };

  const isMac =
    clientOs === "macos" ||
    (typeof navigator !== "undefined" && /Mac/i.test(navigator.platform));
  const quickOpenLabel =
    isMobile || window.matchMedia("(pointer: coarse)").matches
      ? t("Quick Open")
      : `${t("Quick Open")} (${isMac ? "Cmd+Shift+K" : "Ctrl+Shift+K"})`;
  const isRecentView = groupMode === "recent";
  const renderedHosts = isRecentView ? [] : hosts.map(hostSection);
  const recentView = isRecentView
    ? buildRecentConversations({
        hosts,
        connectedHosts,
        folders,
        worktreesOf,
        sessionsFor,
        childrenFor: (hostKey, path) => getChildRows(hostKey, path).children,
        numberedTitlesByHost,
        forgeStatuses,
        showForgeStatus,
        needle,
        activeOnly: isMobile ? activeOnly : activeOnly && !needle,
        activeTerminalId,
        activeBoardConversation,
        isChildWorktree,
      })
    : undefined;
  if (recentView) activeCount = recentView.activeCount;
  const filterEmpty = isRecentView
    ? recentView!.items.length === 0 &&
      (Boolean(needle) || activeOnly) &&
      (isMobile || !dataNotices.length)
    : isMobile
      ? mobileFilter && !renderedHosts.some(Boolean)
      : !dataNotices.length && !visibleWorktreeCount && (activeOnly || needle);
  const attentionReady = dataNotices.every(
    ({ source }) => source === "folders",
  );

  const showActiveCount =
    isMobile && (activeCount > 0 || dataNotices.length === 0);
  const groupToggle = (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      spacing={0}
      value={groupMode}
      onValueChange={(value) => {
        if (value === "workspace" || value === "recent") changeGroupMode(value);
      }}
      aria-label={t("Group")}
      className="min-w-0 shrink-0"
    >
      <ToggleGroupItem
        value="workspace"
        title={t("Group by workspace")}
        data-iori-action="sidebar-group-workspace"
        className="min-w-0 px-2 text-xs mobile:min-h-touch pointer-coarse:min-h-touch"
      >
        <span className="truncate">{t("Workspace")}</span>
      </ToggleGroupItem>
      <ToggleGroupItem
        value="recent"
        title={t("Sort by recent input")}
        data-iori-action="sidebar-group-recent"
        className="min-w-0 px-2 text-xs mobile:min-h-touch pointer-coarse:min-h-touch"
      >
        <span className="truncate">{t("sidebar.recent")}</span>
      </ToggleGroupItem>
    </ToggleGroup>
  );
  const filterButton = (
    <Button
      type="button"
      variant="ghost"
      size={isMobile ? "default" : "xs"}
      aria-pressed={activeOnly}
      aria-label={
        showActiveCount
          ? `${t("Active only")} ${activeCount}`
          : t("Active only")
      }
      title={t("Active only")}
      data-iori-action="sidebar-active-filter"
      className={cn(
        "shrink-0 rounded-md px-2 text-xs transition-colors mobile:min-h-touch pointer-coarse:min-h-touch",
        activeOnly
          ? "bg-sidebar-primary text-sidebar-primary-foreground hover:bg-sidebar-primary/90 hover:text-sidebar-primary-foreground"
          : "border border-input text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
      )}
      onClick={() => changeFilter(query, !activeOnly)}
    >
      <ListFilter className="size-3 shrink-0" aria-hidden="true" />
      <span className="truncate">
        {t("Active only")}
        {showActiveCount && (
          <>
            {" "}
            <span className="tabular-nums">{activeCount}</span>
          </>
        )}
      </span>
    </Button>
  );
  const addHost = onRegisterNewHost && (
    <SidebarMenuItem className="mx-1.5 mb-1">
      <SidebarMenuButton
        className="h-auto min-h-8 gap-2 px-2 py-1 text-xs text-sidebar-muted-foreground mobile:min-h-touch pointer-coarse:min-h-touch"
        data-iori-action="sidebar-add-host"
        onClick={onRegisterNewHost}
      >
        <Server className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{t("Add iori Host")}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  return (
    <Sidebar
      className={cn(
        "nav-sidebar bg-sidebar text-sm text-sidebar-foreground",
        !isMobile && "border-r border-sidebar-border",
      )}
      collapsible="offcanvas"
    >
      <SidebarHeader className="gap-1.5 px-2 pt-2 pb-1.5">
        {hasWindowChrome && (
          <div className="window-sidebar-drag-strip" data-tauri-drag-region />
        )}
        {!isMobile && (
          <div
            className="nav-brand-row flex min-h-7 items-center gap-2"
            data-tauri-drag-region={hasWindowChrome ? "" : undefined}
          >
            <div
              className="nav-brand flex shrink-0 items-center gap-2 px-2"
              data-tauri-drag-region={hasWindowChrome ? "" : undefined}
            >
              <img
                src={ioriIcon}
                width={20}
                height={20}
                alt=""
                className="size-5 shrink-0"
                data-tauri-drag-region={hasWindowChrome ? "" : undefined}
              />
              <span
                className="app-wordmark font-heading text-sm font-semibold tracking-tight text-sidebar-foreground"
                data-tauri-drag-region={hasWindowChrome ? "" : undefined}
              >
                iori
              </span>
            </div>
          </div>
        )}
        <div className="flex items-center gap-1">
          <div
            className="nav-search flex min-h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-sidebar-border bg-sidebar-accent/60 px-2.5 text-muted-foreground focus-within:border-ring focus-within:ring-1 focus-within:ring-ring/40 mobile:min-h-touch pointer-coarse:min-h-touch"
            data-tauri-drag-region={hasWindowChrome ? "" : undefined}
          >
            {!isMobile && (
              <Search className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <Input
              placeholder={t("Search")}
              aria-label={t("Search")}
              className="h-auto min-h-7 border-0 bg-transparent dark:bg-transparent p-0 text-sm shadow-none mobile:min-h-touch mobile:text-editor pointer-coarse:min-h-touch focus-visible:border-transparent focus-visible:ring-0"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => changeFilter(event.target.value, activeOnly)}
            />
          </div>
          {isMobile && mobileUsage}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={quickOpenLabel}
            title={quickOpenLabel}
            data-iori-action="quick-open-all"
            className="size-7 shrink-0 rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
            onClick={onOpenQuickOpen}
          >
            {isMobile ? (
              <Search className="size-4" aria-hidden="true" />
            ) : (
              <Zap className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {groupToggle}
          {filterButton}
          {isMobile && hasAttention && attentionOffscreen && (
            <Button
              type="button"
              variant="outline"
              className="ml-auto border-status-waiting-border bg-status-waiting-bg px-2 text-status-waiting-text"
              onClick={() =>
                scroll.current?.scrollTo({
                  top: 0,
                  behavior: window.matchMedia(
                    "(prefers-reduced-motion: reduce)",
                  ).matches
                    ? "instant"
                    : "smooth",
                })
              }
            >
              {t("Attention")} {attentionCount}
              <ArrowUp className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
        {needle && !isMobile && (
          <p role="status" className="mx-2 my-1 text-xs text-muted-foreground">
            {t("“Active only” does not apply while searching.")}
          </p>
        )}
        {!isMobile && (
          <SidebarMenu className="gap-0">
            <SidebarMenuItem>
              {pcAttention && onAttentionOpenChange ? (
                <Popover
                  open={attentionOpen}
                  onOpenChange={onAttentionOpenChange}
                >
                  <PopoverTrigger asChild>
                    <SidebarMenuButton
                      className={cn(
                        "nav-pending flex h-auto min-h-8 items-center gap-2 rounded-md border border-transparent px-2 py-1 text-sm font-medium mobile:min-h-touch pointer-coarse:min-h-touch",
                        attentionCount > 0 &&
                          "border-status-waiting-border bg-status-waiting-bg/50 text-foreground",
                      )}
                      data-iori-action="attention-open"
                      data-iori-attention-count={attentionCount}
                      disabled={
                        attentionCount === 0 &&
                        !attentionOpen &&
                        !attentionHasRows
                      }
                    >
                      <StatusDot state="waiting" t={t} label={t("Attention")} />
                      <span>{t("Attention")}</span>
                      {(attentionReady || attentionCount > 0) && (
                        <span className="nav-count ml-auto text-xs tabular-nums text-muted-foreground">
                          {attentionCount}
                        </span>
                      )}
                    </SidebarMenuButton>
                  </PopoverTrigger>
                  <PopoverContent
                    side="right"
                    align="start"
                    sideOffset={8}
                    className="w-90 max-w-[calc(100vw-1.5rem)] p-0 py-2"
                  >
                    {pcAttention}
                  </PopoverContent>
                </Popover>
              ) : (
                <SidebarMenuButton
                  className={cn(
                    "nav-pending flex h-auto min-h-8 items-center gap-2 rounded-md border border-transparent px-2 py-1 text-sm font-medium mobile:min-h-touch pointer-coarse:min-h-touch",
                    attentionCount > 0 &&
                      "border-status-waiting-border bg-status-waiting-bg/50 text-foreground",
                  )}
                  data-iori-action="attention-open"
                  data-iori-attention-count={attentionCount}
                  onClick={onAttention}
                  disabled={attentionCount === 0}
                >
                  <StatusDot state="waiting" t={t} label={t("Attention")} />
                  <span>{t("Attention")}</span>
                  {(attentionReady || attentionCount > 0) && (
                    <span className="nav-count ml-auto text-xs tabular-nums text-muted-foreground">
                      {attentionCount}
                    </span>
                  )}
                </SidebarMenuButton>
              )}
            </SidebarMenuItem>
          </SidebarMenu>
        )}
      </SidebarHeader>

      <SidebarContent className="gap-0 overflow-hidden">
        <div className="relative flex min-h-0 flex-1 flex-col">
          {unreadOffscreen.above > 0 && (
            <div className="pointer-events-none absolute inset-x-0 top-1.5 z-(--z-sticky) flex justify-center">
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-iori-action="sidebar-unread-above"
                aria-label={t("{count} unread above").replace(
                  "{count}",
                  String(unreadOffscreen.above),
                )}
                onClick={() => scrollToUnread("above")}
                // eslint-disable-next-line shadcn/no-restyle -- Floating unread jump pill overlays the sidebar scroll area.
                className="pointer-events-auto gap-1.5 rounded-full bg-popover/95 px-2.5 text-xs font-medium text-foreground shadow-md backdrop-blur-xs hover:bg-accent tabular-nums"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-status-unread"
                />
                <ArrowUp className="size-3 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">
                  {t("{count} unread").replace(
                    "{count}",
                    String(unreadOffscreen.above),
                  )}
                </span>
              </Button>
            </div>
          )}
          <div
            ref={scroll}
            onScroll={(event) => {
              if (isMobile)
                listScrollTop.current = event.currentTarget.scrollTop;
              measureUnreadOffscreen();
            }}
            className="navigation-scroll flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto pr-1.5 mobile:pr-0"
          >
            {isMobile && (
              <div ref={attention} className="shrink-0 empty:hidden">
                {mobileAttention}
              </div>
            )}
            {removeError && (
              <p
                className="nav-inline-error mx-3 my-1 text-xs text-status-failed-text"
                role="alert"
              >
                {t(removeError)}
              </p>
            )}
            <SidebarMenu className="gap-0 pb-2">
              {!isMobile && addHost}
              {isRecentView ? (
                <>
                  {dataNotices.length > 0 && (
                    <li className="mx-3 mb-2 empty:hidden">
                      <HostDataNotices notices={dataNotices} showName t={t} />
                    </li>
                  )}
                  <StatusListView
                    items={recentView!.items}
                    now={now}
                    isMobile={isMobile}
                    t={t}
                    onOpenTerminal={onOpenTerminal}
                    onCloseTerminal={onCloseTerminal}
                    onOpenCi={onOpenCi}
                  />
                </>
              ) : (
                <SidebarSort
                  ids={hosts.map((host) => host.publicKey)}
                  disabled={Boolean(needle) || activeOnly}
                  t={t}
                  onReorder={onReorderHosts}
                >
                  {renderedHosts}
                </SidebarSort>
              )}
              {(filterEmpty || mobileFilter) && (
                <li
                  className="mt-4 flex flex-col items-start gap-2.5 px-3 py-2"
                  data-iori-part={
                    filterEmpty ? "sidebar-filter-empty" : undefined
                  }
                >
                  {filterEmpty && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {needle || isMobile
                        ? t("No matches")
                        : t("No active folders or worktrees.")}
                    </p>
                  )}
                  {(mobileFilter || (activeOnly && !needle)) && (
                    <Button
                      type="button"
                      variant="outline"
                      data-iori-action="sidebar-clear-active-filter"
                      onClick={() => changeFilter("", false)}
                    >
                      {t("Clear filter")}
                    </Button>
                  )}
                </li>
              )}
              {isMobile && addHost}
            </SidebarMenu>
          </div>
          {unreadOffscreen.below > 0 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-1.5 z-(--z-sticky) flex justify-center">
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-iori-action="sidebar-unread-below"
                aria-label={t("{count} unread below").replace(
                  "{count}",
                  String(unreadOffscreen.below),
                )}
                onClick={() => scrollToUnread("below")}
                // eslint-disable-next-line shadcn/no-restyle -- Floating unread jump pill overlays the sidebar scroll area.
                className="pointer-events-auto gap-1.5 rounded-full bg-popover/95 px-2.5 text-xs font-medium text-foreground shadow-md backdrop-blur-xs hover:bg-accent tabular-nums"
              >
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-status-unread"
                />
                <ArrowDown className="size-3 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap">
                  {t("{count} unread").replace(
                    "{count}",
                    String(unreadOffscreen.below),
                  )}
                </span>
              </Button>
            </div>
          )}
        </div>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border px-2 py-1">
        <div className="nav-footer-actions flex min-h-8 items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground hover:text-foreground"
            aria-label={t("Settings")}
            title={t("Settings")}
            data-iori-action="settings-open"
            onClick={() => onSettings()}
          >
            <span className="relative inline-flex">
              <Settings className="size-3.5" aria-hidden="true" />
              <SettingsUpdateMark t={t} />
            </span>
          </Button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
