import {
  workRowAction,
  workRowButton,
  workTreeToggle,
  workTreeToggleSpace,
} from "../components/NavList.tsx";
import {
  EditorMenuItems,
  preserveEditorDialogFocus,
  useExternalEditorActions,
} from "../external-editor/menu-actions.tsx";
import { useEffect, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { creationOrder, definitionOrder } from "@iori/protocol";
import type {
  ChildSummary,
  CliSummary,
  FolderHistoryItem,
  ForgeStatus,
  HostInfo,
  TerminalSummary,
  Worktree,
} from "@iori/protocol";
import {
  Archive,
  ArchiveRestore,
  CircleDot,
  Folder,
  FolderMinus,
  GitBranch,
  GitPullRequest,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Settings,
  Trash2,
  Workflow,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Button } from "../components/ui/button.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/ui/collapsible.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../components/ui/context-menu.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../components/ui/sidebar.tsx";
import { SortableSidebarItem, useSidebarSortHandle } from "../SidebarSort.tsx";
import { ForgeMarks } from "../ForgeMarks.tsx";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { hostPathKey } from "../host-path.ts";
import type { NumberedTitles } from "../terminal/terminal-disambiguation.ts";
import { duplicateGoalStarts } from "../mobile-attention.ts";
import {
  groupChildrenByParent,
  type mobileWorktreeRows,
} from "./sidebar-organization.ts";
import { basename, terminalTitle, worktreeLabel } from "../workspace-panel.tsx";
import { WorktreeActivity } from "./WorktreeActivity.tsx";
import { isEndedChild } from "../teams/ChildRows.tsx";
import { SessionRow } from "./SessionRow.tsx";
import { conversationExpandKey } from "./status-view-model.ts";
import type { ActivityGroup, NavigationProps } from "./types.ts";

export function matchesWorktreeNeedle({
  host,
  folder,
  item,
  terminals,
  children,
  needle,
}: {
  host: HostInfo;
  folder: FolderHistoryItem;
  item: Worktree;
  terminals: readonly TerminalSummary[];
  children: readonly ChildSummary[];
  needle: string;
}): boolean {
  if (!needle) return true;
  const matching = (value: string) =>
    value.toLocaleLowerCase().includes(needle);
  return (
    matching(
      `${host.hostName} ${folder.path} ${item.branch ?? ""} ${item.path}`,
    ) ||
    terminals.some(({ title, cli, teamName, teamGoal, runCommand }) =>
      matching(
        `${terminalTitle(title)} ${cli?.name ?? ""} ${teamName ?? ""} ${teamGoal ?? ""} ${runCommand?.name ?? ""}`,
      ),
    ) ||
    children.some(({ role, title, model, cli }) =>
      matching(`${role} ${title} ${model ?? ""} ${cli?.name ?? ""}`),
    )
  );
}

export const FORGE_MARKS_CLASS = cn(
  "[&_.nav-forge-passed]:text-status-running-text [&_.nav-forge-open]:text-status-running-text",
  "[&_.nav-forge-failed]:text-status-failed-text [&_.nav-forge-closed]:text-status-failed-text",
  "[&_.nav-forge-running]:text-muted-foreground [&_.nav-forge-running_svg]:stroke-[2.6]",
  "[&_.nav-forge-draft]:text-muted-foreground [&_.nav-forge-merged]:text-muted-foreground [&_.nav-forge-other]:text-muted-foreground [&_.nav-forge-cancelled]:text-muted-foreground",
);

export const SORTABLE_ITEM_CLASS = cn(
  "relative",
  "data-[sidebar-sorting=true]:z-(--z-sticky) data-[sidebar-sorting=true]:rounded-md data-[sidebar-sorting=true]:bg-popover data-[sidebar-sorting=true]:shadow-md [&[data-sidebar-sorting=true]_button]:cursor-grabbing",
);

export function SortableRowButton({
  sortable,
  ...props
}: ComponentProps<typeof SidebarMenuButton> & {
  sortable: boolean;
}) {
  const handle = useSidebarSortHandle(sortable);
  return <SidebarMenuButton {...props} {...handle} />;
}

function WorkspaceSidebarItem({
  sortable,
  id,
  disabled,
  className,
  ...props
}: ComponentProps<typeof SidebarMenuItem> & {
  sortable: boolean;
  id: string;
  disabled: boolean;
}) {
  return sortable ? (
    <SortableSidebarItem
      id={id}
      disabled={disabled}
      className={cn(SORTABLE_ITEM_CLASS, className)}
      {...props}
    />
  ) : (
    <SidebarMenuItem className={className} {...props} />
  );
}

// Rotation can leave the menu outside the viewport. Dismissing the search
// keyboard only changes the height and should leave the menu open.
export function WorktreeMenu({
  dropdown,
  children,
}: {
  dropdown?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const width = window.innerWidth;
    const orientation = window.screen.orientation;
    const close = () => setOpen(false);
    const onResize = () => {
      if (window.innerWidth !== width) close();
    };
    window.addEventListener("resize", onResize);
    orientation?.addEventListener("change", close);
    return () => {
      window.removeEventListener("resize", onResize);
      orientation?.removeEventListener("change", close);
    };
  }, [open]);

  const Menu = dropdown ? DropdownMenu : ContextMenu;
  return (
    <Menu open={open} onOpenChange={setOpen}>
      {children}
    </Menu>
  );
}

export function WorktreeMenuContent({
  host,
  folder,
  item,
  dropdown,
  onIssues,
  onCreate,
  pinned = false,
  archived = false,
  t,
  onNewTab,
  disconnected,
  onTogglePin,
  onToggleArchive,
  onSettings,
  onCloseAll,
  onDeleteWorktree,
  onRemoveFolder,
}: {
  host: HostInfo;
  folder: FolderHistoryItem;
  item?: Worktree;
  dropdown?: boolean;
  onIssues?: () => void;
  onCreate?: () => void;
  pinned?: boolean;
  archived?: boolean;
  t: (key: string) => string;
  onNewTab?: () => void;
  disconnected?: boolean;
  onTogglePin?: () => void;
  onToggleArchive?: () => void;
  onSettings: NavigationProps["onSettings"];
  onCloseAll?: () => void;
  onDeleteWorktree: NavigationProps["onDeleteWorktree"];
  onRemoveFolder: NavigationProps["onRemoveFolder"];
}) {
  const editorActions = useExternalEditorActions(host.publicKey, t);
  const openInEditor = item ? editorActions(item.path, "folder") : [];
  const hasSettings = !item || folder.kind !== "git";
  const hasPin = Boolean(item && !archived && onTogglePin);
  const hasArchive = Boolean(
    folder.kind === "git" && item && !item.primary && onToggleArchive,
  );
  const hasDelete = folder.kind === "git" && (!item || !item.primary);
  const hasRemove = !item || item.primary || folder.kind !== "git";
  const hasPrimaryActions = hasSettings || hasPin || hasArchive;
  const hasDestructive = hasDelete || hasRemove;

  const MenuContent = dropdown ? DropdownMenuContent : ContextMenuContent;
  const MenuItem = dropdown ? DropdownMenuItem : ContextMenuItem;
  const MenuSeparator = dropdown ? DropdownMenuSeparator : ContextMenuSeparator;
  return (
    <MenuContent
      {...(dropdown ? { align: "end" as const } : {})}
      onCloseAutoFocus={preserveEditorDialogFocus}
    >
      {item && (
        <ContextMenuLabel className="nav-folder-menu-name max-w-88 wrap-anywhere">
          {basename(item.path)}
        </ContextMenuLabel>
      )}
      {onIssues && (
        <MenuItem onSelect={onIssues}>
          <CircleDot aria-hidden="true" />
          Issues
        </MenuItem>
      )}
      {onCreate && (
        <MenuItem disabled={disconnected} onSelect={onCreate}>
          <Plus aria-hidden="true" />
          {t("New worktree")}
        </MenuItem>
      )}
      {onNewTab && (
        <MenuItem disabled={disconnected} onSelect={onNewTab}>
          <Plus className="size-3.5" aria-hidden="true" />
          {t("New tab")}
        </MenuItem>
      )}
      {hasSettings && (
        <MenuItem
          data-iori-action="workspace-settings"
          onSelect={() => {
            onSettings(host.publicKey, folder.workspacePath);
          }}
        >
          <Settings className="size-3.5" aria-hidden="true" />
          {t("Workspace settings…")}
        </MenuItem>
      )}
      {hasPin && (
        <MenuItem
          data-iori-action={pinned ? "worktree-unpin" : "worktree-pin"}
          onSelect={() => onTogglePin?.()}
        >
          {pinned ? (
            <PinOff className="size-3.5" aria-hidden="true" />
          ) : (
            <Pin className="size-3.5" aria-hidden="true" />
          )}
          {t(pinned ? "Unpin" : "Pin")}
        </MenuItem>
      )}
      {hasArchive && (
        <MenuItem
          data-iori-action={
            archived ? "worktree-unarchive" : "worktree-archive"
          }
          onSelect={() => onToggleArchive?.()}
        >
          {archived ? (
            <ArchiveRestore className="size-3.5" aria-hidden="true" />
          ) : (
            <Archive className="size-3.5" aria-hidden="true" />
          )}
          {t(archived ? "Unarchive" : "Archive")}
        </MenuItem>
      )}
      <EditorMenuItems actions={openInEditor} />
      {(hasPrimaryActions || openInEditor.length > 0) &&
        (onCloseAll || hasDestructive) && <MenuSeparator />}
      {onCloseAll && (
        <MenuItem
          data-iori-action="terminals-close-all"
          onSelect={() => {
            onCloseAll();
          }}
        >
          <X className="size-3.5" aria-hidden="true" />
          {t("Close all terminals…")}
        </MenuItem>
      )}
      {onCloseAll && hasDestructive && <MenuSeparator />}
      {hasDelete && (
        <MenuItem
          variant="destructive"
          data-iori-action={item ? "worktree-delete" : "worktree-cleanup"}
          onSelect={() =>
            onDeleteWorktree(
              host,
              item?.path ?? folder.workspacePath,
              !item,
              item
                ? worktreeLabel(item.branch, item.path, folder.workspacePath)
                : undefined,
            )
          }
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
          {t(item ? "Delete worktree" : "Delete merged worktrees…")}
        </MenuItem>
      )}
      {hasRemove && (
        <MenuItem
          variant="destructive"
          data-iori-action="sidebar-remove"
          onSelect={() => onRemoveFolder(host.publicKey, folder)}
        >
          <FolderMinus className="size-3.5" aria-hidden="true" />
          {t("Remove from sidebar")}
        </MenuItem>
      )}
    </MenuContent>
  );
}

export function WorktreeItem({
  host,
  folder,
  item,
  needle,
  activeOnly,
  isMobile,
  isSelected,
  pinned,
  archived,
  inArchivedSection = false,
  removing,
  isRemoving,
  collapsed,
  toggle,
  cliOrder,
  forgeStatus,
  childRows,
  sessions,
  numberedTitles,
  activeTerminalId,
  activeBoardConversation,
  terminalErrors,
  dragViews,
  now,
  t,
  onSelectWorktree,
  checking,
  onTogglePin,
  onToggleArchive,
  onCreate,
  onNewTab,
  onOpenBoard,
  mobileRows,
  disconnected,
  expandedChildren,
  onToggleChildren,
  forceExpandChildren = false,
  onOpenCi,
  onDragView,
  onOpenTerminal,
  onCloseTerminal,
  onCloseAllTerminals,
  onRestartCommand,
  onStopCommand,
  onDeleteWorktree,
  onRemoveFolder,
  onSettings,
}: {
  host: HostInfo;
  folder: FolderHistoryItem;
  item: Worktree;
  needle: string;
  activeOnly: boolean;
  isMobile: boolean;
  isSelected: boolean;
  pinned: boolean;
  archived: boolean;
  inArchivedSection?: boolean;
  removing: boolean;
  isRemoving: (hostKey: string, path: string) => boolean;
  collapsed: Set<string>;
  toggle: (id: string, open: boolean) => void;
  cliOrder: string[];
  forgeStatus?: ForgeStatus;
  childRows: ReturnType<NavigationProps["childRows"]>;
  sessions: ReturnType<NavigationProps["sessionsFor"]>;
  numberedTitles?: NumberedTitles;
  activeTerminalId?: string;
  activeBoardConversation?: string;
  terminalErrors: Record<string, string>;
  dragViews: boolean;
  now: number;
  t: (key: string) => string;
  onSelectWorktree: NavigationProps["onSelectWorktree"];
  checking: boolean;
  onTogglePin: () => void;
  onToggleArchive: () => void;
  onCreate: NavigationProps["onCreate"];
  onNewTab: NavigationProps["onNewTab"];
  onOpenBoard: NavigationProps["onOpenBoard"];
  mobileRows?: ReturnType<typeof mobileWorktreeRows>;
  disconnected: boolean;
  expandedChildren?: ReadonlySet<string>;
  onToggleChildren?: (conversationKey: string, expanded: boolean) => void;
  forceExpandChildren?: boolean;
  onOpenCi: NavigationProps["onOpenCi"];
  onDragView: NavigationProps["onDragView"];
  onOpenTerminal: NavigationProps["onOpenTerminal"];
  onCloseTerminal: NavigationProps["onCloseTerminal"];
  onCloseAllTerminals?: NavigationProps["onCloseAllTerminals"];
  onRestartCommand?: NavigationProps["onRestartCommand"];
  onStopCommand?: NavigationProps["onStopCommand"];
  onDeleteWorktree: NavigationProps["onDeleteWorktree"];
  onRemoveFolder: NavigationProps["onRemoveFolder"];
  onSettings: NavigationProps["onSettings"];
}) {
  const openInEditor = useExternalEditorActions(host.publicKey, t)(
    item.path,
    "folder",
  );
  const [expandedParents, setExpandedParents] = useState<Set<string>>(
    () => new Set(),
  );
  const plain = folder.kind !== "git";
  const newTab = () => onNewTab(host, folder, item);
  const starts = isMobile
    ? duplicateGoalStarts(
        sessions.filter((session) => session.teamConversation),
        t("Terminal"),
      )
    : undefined;
  const terminals = [...(mobileRows?.sessions ?? sessions)].sort(
    (a, b) =>
      (a.teamConversationStartedAt ?? a.createdAt) -
        (b.teamConversationStartedAt ?? b.createdAt) ||
      (a.teamConversation ?? a.id).localeCompare(b.teamConversation ?? b.id),
  );
  const childrenByParent = groupChildrenByParent(
    [...childRows.children].sort(creationOrder),
  );

  if (
    !isMobile &&
    !matchesWorktreeNeedle({
      host,
      folder,
      item,
      terminals,
      children: childRows.children,
      needle,
    })
  )
    return null;

  const folderName = basename(item.path);
  const label = plain
    ? folderName
    : worktreeLabel(item.branch, item.path, folder.workspacePath);
  const id = `worktree:${host.publicKey}:${folder.workspacePath}:${item.path}`;
  const visibleChildren = mobileRows?.children ?? childRows.children;
  const hasRows =
    !inArchivedSection && (terminals.length > 0 || visibleChildren.length > 0);
  const forceOpen = !isMobile && Boolean(needle || activeOnly);
  const open = !hasRows || !collapsed.has(id) || forceOpen;

  const activity = new Map<string, ActivityGroup>();
  const addActivity = (cli?: CliSummary) => {
    const key = cli?.id ?? "terminal";
    const group = activity.get(key);
    if (group) group.count++;
    else activity.set(key, { cli, count: 1 });
  };
  for (const terminal of terminals)
    if (terminal.state === "running" && !terminal.cliResumePending)
      addActivity(terminal.cli);
  for (const child of [...visibleChildren].sort(creationOrder))
    if (
      child.terminalId &&
      child.cli &&
      ["running", "reported", "question"].includes(child.state)
    )
      addActivity(child.cli);

  const hasDelete = !plain && !item.primary;
  const closeAll =
    sessions.length > 0 && onCloseAllTerminals
      ? () =>
          onCloseAllTerminals(host, [item.path], label, {
            [hostPathKey(item.path)]: label,
          })
      : undefined;
  const hasRemove = plain || item.primary;
  const hasPin = !archived;
  const hasArchive = !plain && !item.primary;
  const effectiveSelected = !inArchivedSection && isSelected;

  // A finished child's final screen has no active Terminal, but the child
  // list still receives its original Terminal ID from WorkspaceFrame.
  const currentId =
    effectiveSelected && open
      ? (activeTerminalId ?? childRows.activeTerminalId)
      : undefined;
  const currentChild = currentId
    ? visibleChildren.find((child) => child.terminalId === currentId)
    : undefined;
  const currentChildParent = currentChild
    ? terminals.find(
        (terminal) => terminal.id === currentChild.parentTerminalId,
      )
    : undefined;
  const currentChildConversationExpanded = currentChildParent?.teamConversation
    ? forceExpandChildren ||
      Boolean(
        expandedChildren?.has(
          conversationExpandKey(
            host.publicKey,
            currentChildParent.teamConversation,
          ),
        ),
      )
    : true;
  const currentBoard =
    effectiveSelected && open && activeBoardConversation
      ? terminals.find(
          (terminal) => terminal.teamConversation === activeBoardConversation,
        )
      : undefined;
  const tabVisible =
    currentBoard ||
    (currentId &&
      terminals.some(
        ({ id }) => id === (currentChild?.parentTerminalId ?? currentId),
      ) &&
      (!currentChild ||
        !currentChildConversationExpanded ||
        !isEndedChild(currentChild) ||
        expandedParents.has(currentChild.parentTerminalId)));

  const button = (
    <SortableRowButton
      sortable={plain && !needle && !removing}
      className={cn(
        // Reserve the icon button height before Forge status arrives.
        "nav-worktree-button h-auto min-h-7 min-w-0 flex-1 self-stretch touch-manipulation py-0.5 pr-1.5 pl-0 text-left transition-colors mobile:min-h-touch pointer-coarse:min-h-touch",
        workRowButton,
        !hasRows && workTreeToggleSpace,
        plain
          ? "text-sm font-semibold tracking-[-0.01em] text-foreground"
          : cn(
              "text-compact font-normal",
              inArchivedSection
                ? "text-muted-foreground"
                : "text-sidebar-muted-foreground",
            ),
        effectiveSelected && "is-selected font-semibold text-foreground",
        removing &&
          "is-deleting pointer-events-none cursor-default text-sidebar-muted-foreground opacity-100",
      )}
      disabled={removing}
      aria-current={effectiveSelected && !tabVisible ? "page" : undefined}
      aria-busy={checking || undefined}
      title={removing ? undefined : `${label}\n${folderName}\n${item.path}`}
      data-iori-worktree-path={item.path}
      data-iori-workspace-path={plain ? folder.workspacePath : undefined}
      data-iori-host-key={host.publicKey}
      onClick={() => {
        if (!isMobile && !forceOpen) toggle(id, true);
        onSelectWorktree(host, folder, item);
      }}
    >
      <span className="nav-worktree-titleline flex w-full min-w-0 items-center gap-1">
        {removing || checking ? (
          <Spinner aria-hidden="true" className="shrink-0" />
        ) : pinned && !archived ? (
          <Pin
            className={cn(
              "size-3.5 shrink-0",
              effectiveSelected
                ? "text-primary"
                : plain
                  ? "text-foreground/85"
                  : "text-sidebar-muted-foreground/80",
            )}
            aria-hidden="true"
          />
        ) : plain ? (
          <Folder
            className={cn(
              "size-3.5 shrink-0",
              effectiveSelected ? "text-primary" : "text-foreground/85",
            )}
            fill="currentColor"
            strokeWidth={1.25}
            aria-hidden="true"
          />
        ) : (
          <GitBranch
            className={cn(
              "size-3.5 shrink-0",
              effectiveSelected
                ? "text-primary"
                : inArchivedSection
                  ? "text-muted-foreground"
                  : "text-sidebar-muted-foreground/80",
            )}
            aria-hidden="true"
          />
        )}
        {checking ? (
          <span
            role="status"
            className="min-w-0 whitespace-normal wrap-anywhere"
          >
            {t("Checking {name}").replace("{name}", () => label)}
          </span>
        ) : (
          <MiddleEllipsis
            key={plain || effectiveSelected ? "selected" : "unselected"}
            className={cn(
              "nav-worktree-name min-w-0 flex-1 overflow-hidden whitespace-nowrap",
              plain || effectiveSelected ? "font-semibold" : "font-normal",
              removing && "text-sidebar-muted-foreground",
            )}
            text={label}
          />
        )}
        {item.merged && forgeStatus?.pullRequest?.state !== "merged" && (
          <span
            className="nav-branch ml-auto max-w-26 shrink-0 truncate text-xs font-normal text-muted-foreground"
            data-iori-worktree-merged="true"
          >
            Merged
          </span>
        )}
        {!open && activity.size > 0 && (
          <WorktreeActivity
            hostKey={host.publicKey}
            groups={[...activity.values()].sort((a, b) =>
              definitionOrder(cliOrder)(a.cli?.id ?? "", b.cli?.id ?? ""),
            )}
            t={t}
          />
        )}
      </span>
    </SortableRowButton>
  );

  const overflowMenu = !removing && (
    <WorktreeMenu dropdown>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          className={
            plain
              ? "text-muted-foreground hover:text-foreground"
              : workRowAction
          }
          aria-label={`${label} ${t("Menu")}`}
          data-iori-action="worktree-menu"
        >
          <MoreHorizontal className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={preserveEditorDialogFocus}
      >
        <DropdownMenuLabel className="nav-folder-menu-name max-w-88 wrap-anywhere">
          {folderName}
        </DropdownMenuLabel>
        {isMobile && (
          <DropdownMenuItem disabled={disconnected} onSelect={newTab}>
            <Plus className="size-3.5" aria-hidden="true" />
            {t("New tab")}
          </DropdownMenuItem>
        )}
        {isMobile && forgeStatus?.pullRequest && (
          <DropdownMenuItem
            data-iori-forge="pull-request"
            onSelect={() => {
              onOpenCi(host, folder, item, "pr");
            }}
          >
            <GitPullRequest className="size-3.5" aria-hidden="true" />
            PR #{forgeStatus.pullRequest.number}
          </DropdownMenuItem>
        )}
        {isMobile && forgeStatus?.checks && (
          <DropdownMenuItem
            data-iori-forge="ci"
            onSelect={() => {
              onOpenCi(host, folder, item, "ci");
            }}
          >
            <Workflow className="size-3.5" aria-hidden="true" />
            CI
          </DropdownMenuItem>
        )}
        {plain && (
          <DropdownMenuItem
            data-iori-action="workspace-settings"
            onSelect={() => {
              onSettings(host.publicKey, folder.workspacePath);
            }}
          >
            <Settings className="size-3.5" aria-hidden="true" />
            {t("Workspace settings…")}
          </DropdownMenuItem>
        )}
        {hasPin && (
          <DropdownMenuItem
            data-iori-action={pinned ? "worktree-unpin" : "worktree-pin"}
            onSelect={onTogglePin}
          >
            {pinned ? (
              <PinOff className="size-3.5" aria-hidden="true" />
            ) : (
              <Pin className="size-3.5" aria-hidden="true" />
            )}
            {t(pinned ? "Unpin" : "Pin")}
          </DropdownMenuItem>
        )}
        {hasArchive && (
          <DropdownMenuItem
            data-iori-action={
              archived ? "worktree-unarchive" : "worktree-archive"
            }
            onSelect={onToggleArchive}
          >
            {archived ? (
              <ArchiveRestore className="size-3.5" aria-hidden="true" />
            ) : (
              <Archive className="size-3.5" aria-hidden="true" />
            )}
            {t(archived ? "Unarchive" : "Archive")}
          </DropdownMenuItem>
        )}
        <EditorMenuItems actions={openInEditor} dropdown />
        {(plain || hasPin || hasArchive || openInEditor.length > 0) &&
          (closeAll || hasDelete || hasRemove) && <DropdownMenuSeparator />}
        {closeAll && (
          <DropdownMenuItem
            data-iori-action="terminals-close-all"
            onSelect={() => {
              closeAll();
            }}
          >
            <X className="size-3.5" aria-hidden="true" />
            {t("Close all terminals…")}
          </DropdownMenuItem>
        )}
        {closeAll && (hasDelete || hasRemove) && <DropdownMenuSeparator />}
        {hasDelete && (
          <DropdownMenuItem
            variant="destructive"
            data-iori-action="worktree-delete"
            onSelect={() =>
              onDeleteWorktree(
                host,
                item.path,
                false,
                worktreeLabel(item.branch, item.path, folder.workspacePath),
              )
            }
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            {t("Delete worktree")}
          </DropdownMenuItem>
        )}
        {hasRemove && (
          <DropdownMenuItem
            variant="destructive"
            data-iori-action="sidebar-remove"
            onSelect={() => onRemoveFolder(host.publicKey, folder)}
          >
            <FolderMinus className="size-3.5" aria-hidden="true" />
            {t("Remove from sidebar")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </WorktreeMenu>
  );

  return (
    <WorkspaceSidebarItem
      sortable={plain}
      id={folder.workspacePath}
      disabled={Boolean(needle)}
      className={cn(
        "nav-worktree mb-0",
        plain &&
          "nav-workspace nav-plain-folder mx-1.5 mt-1.5 [.nav-workspace~&]:mt-3",
      )}
    >
      <Collapsible open={open} onOpenChange={(value) => toggle(id, value)}>
        <div
          className={cn(
            "nav-worktree-row group/row relative flex min-h-row items-center rounded-md mobile:min-h-touch pointer-coarse:min-h-touch",
            !plain && "pl-2",
            !removing && "hover:bg-sidebar-accent/60",
            effectiveSelected &&
              "before:pointer-events-none before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:bg-primary",
            FORGE_MARKS_CLASS,
          )}
          data-active={effectiveSelected || undefined}
          role="group"
          title={
            removing
              ? t("Deleting {name}").replace("{name}", () => label)
              : undefined
          }
          aria-label={
            removing
              ? t("Deleting {name}").replace("{name}", () => label)
              : undefined
          }
          data-iori-worktree-removing={removing ? "true" : undefined}
          onContextMenu={
            removing ? (event) => event.preventDefault() : undefined
          }
        >
          {hasRows && (
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className={workTreeToggle}
                disabled={removing || forceOpen}
                aria-label={t(
                  open ? "Collapse {name}" : "Expand {name}",
                ).replace("{name}", label)}
                data-iori-action="worktree-toggle"
              >
                <CollapsibleChevron open={open} />
              </Button>
            </CollapsibleTrigger>
          )}
          {removing ? (
            button
          ) : (
            <WorktreeMenu>
              <ContextMenuTrigger asChild>{button}</ContextMenuTrigger>
              <WorktreeMenuContent
                host={host}
                folder={folder}
                item={item}
                pinned={pinned}
                archived={archived}
                t={t}
                onTogglePin={onTogglePin}
                onToggleArchive={onToggleArchive}
                onSettings={onSettings}
                onCloseAll={closeAll}
                onDeleteWorktree={onDeleteWorktree}
                onRemoveFolder={onRemoveFolder}
                onNewTab={isMobile ? newTab : undefined}
                disconnected={disconnected}
              />
            </WorktreeMenu>
          )}
          {!inArchivedSection && (
            <ForgeMarks
              status={removing ? undefined : forgeStatus}
              t={t}
              onOpenPr={() => onOpenCi(host, folder, item, "pr")}
              onOpenCi={() => onOpenCi(host, folder, item, "ci")}
            />
          )}
          {plain && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t(isMobile ? "New tab" : "Start CLI or team")}
              title={t(isMobile ? "New tab" : "Start CLI or team")}
              disabled={disconnected || removing}
              className="nav-folder-start text-muted-foreground hover:text-foreground"
              data-iori-action="folder-start-cli"
              data-iori-folder-path={folder.path}
              onClick={isMobile ? newTab : () => onCreate(host, folder)}
            >
              <Plus className="size-3.5" aria-hidden="true" />
            </Button>
          )}
          {overflowMenu}
        </div>
        <CollapsibleContent>
          {hasRows && (
            <SidebarMenu className="nav-session-list gap-0 pb-0.5">
              {terminals.map((terminal) => (
                <SessionRow
                  key={terminal.id}
                  host={host}
                  folder={folder}
                  item={item}
                  terminal={terminal}
                  numberedTitle={numberedTitles?.get(terminal.id)}
                  removing={removing}
                  isRemoving={isRemoving}
                  activeTerminalId={currentId}
                  dragViews={dragViews}
                  now={now}
                  t={t}
                  childRows={{
                    ...childRows,
                    activeTerminalId: currentId,
                    expanded: expandedParents.has(terminal.id),
                    onExpandedChange: (expanded) =>
                      setExpandedParents((parents) => {
                        const next = new Set(parents);
                        if (expanded) next.add(terminal.id);
                        else next.delete(terminal.id);
                        return next;
                      }),
                  }}
                  childrenOfParent={childrenByParent.get(terminal.id) ?? []}
                  terminalError={terminalErrors[terminal.id]}
                  onDragView={onDragView}
                  onOpenTerminal={onOpenTerminal}
                  onCloseTerminal={onCloseTerminal}
                  onRestartCommand={onRestartCommand}
                  onStopCommand={onStopCommand}
                  isMobile={isMobile}
                  boardSelected={terminal === currentBoard}
                  mobileChildren={mobileRows?.children}
                  forceExpandChildren={forceExpandChildren}
                  parentStartedAt={starts?.get(terminal.id)}
                  childrenExpanded={
                    terminal.teamConversation
                      ? forceExpandChildren ||
                        Boolean(
                          expandedChildren?.has(
                            conversationExpandKey(
                              host.publicKey,
                              terminal.teamConversation,
                            ),
                          ),
                        )
                      : true
                  }
                  onChildrenExpandedChange={
                    terminal.teamConversation && onToggleChildren
                      ? (expanded) =>
                          onToggleChildren(
                            conversationExpandKey(
                              host.publicKey,
                              terminal.teamConversation!,
                            ),
                            expanded,
                          )
                      : undefined
                  }
                  onBoard={
                    terminal.teamConversation
                      ? () =>
                          onOpenBoard(
                            host,
                            folder,
                            item,
                            terminal.teamConversation!,
                          )
                      : undefined
                  }
                  disconnected={disconnected}
                />
              ))}
            </SidebarMenu>
          )}
        </CollapsibleContent>
      </Collapsible>
    </WorkspaceSidebarItem>
  );
}
