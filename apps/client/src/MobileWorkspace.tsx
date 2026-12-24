import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { CliStatus, CliSummary } from "@iori/protocol";
import type { childStatus } from "./teams/children.ts";
import { usePreviewShares } from "./preview/BrowserPreviewShareBar.tsx";
import { cn } from "cn";
import {
  Bot,
  Check,
  ChevronDown,
  CircleDot,
  FileCode,
  GitBranch,
  Globe,
  LayoutDashboard,
  MoreHorizontal,
  Plus,
  Search,
  Terminal,
  Workflow,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "./components/ui/dropdown-menu.tsx";
import { Button } from "./components/ui/button.tsx";
import { CliIcon } from "./CliIcon.tsx";
import { useCurrentIconDefinition } from "./cli-icon-images.ts";
import { CliStateDot, isStalledCliStatus, useTick } from "./CliStatus.tsx";
import { elapsedTime } from "./teams/board-i18n.ts";
import type { OpenWorktree } from "./mobile-attention.ts";
import { basename, worktreeLabel } from "./workspace-panel.tsx";
import { MobileListBack } from "./MobileListBack.tsx";
import { NameEllipsis } from "./reading/PathEllipsis.tsx";
import { TerminalNumber } from "./terminal/TerminalNumber.tsx";
import { withTerminalNumber } from "./terminal/terminal-disambiguation.ts";
import { StatusDot } from "./components/StatusDot.tsx";
import { hasWindowChrome } from "./native.ts";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover.tsx";
import { useHorizontalWheelScroll } from "./components/ui/horizontal-tab-scroll.tsx";

export type MobileViewTabKind =
  "terminal" | "preview" | "board" | "files" | "git" | "issues" | "ci";

export type MobileViewTab = {
  id: string;
  label: string;
  kind: MobileViewTabKind;
  active: boolean;
  badge?: number;
  onSelect: () => void;
};

export type MobileSessionItem = {
  id: string;
  label: string;
  active: boolean;
  attention?: boolean;
  onSelect: () => void;
};

export type MobileConversationSwitchItem = {
  group: "current" | "other";
  id: string;
  terminalId: string;
  title: string;
  displayNumber?: number;
  subtitle: string;
  role?: string;
  cli?: CliSummary;
  childStatus?: ReturnType<typeof childStatus>;
  cliStatus?: CliStatus;
  isChild?: boolean;
  isParent?: boolean;
  active: boolean;
  /** Timestamp in milliseconds, as in Quick Open. */
  elapsedSinceMs?: number;
  onSelect: () => void;
};

const VIEW_TAB_ICONS: Record<MobileViewTabKind, typeof Terminal> = {
  terminal: Terminal,
  preview: Globe,
  board: LayoutDashboard,
  files: FileCode,
  git: GitBranch,
  issues: CircleDot,
  ci: Workflow,
};

function statusLabel(status: CliStatus) {
  if (isStalledCliStatus(status)) return "Not responding";
  switch (status.state) {
    case "waiting":
      return status.attention?.kind === "question" ? "Question" : "Approval";
    case "active":
      return "Running";
    case "done":
      return status.outcome === "failure" ? "Failed" : "Done";
    case "stopped":
      return "Stopped";
    case "idle":
      return "Idle";
  }
}

function ConversationRow({
  item,
  hostKey,
  now,
  t,
}: {
  item: MobileConversationSwitchItem;
  hostKey: string;
  now: number;
  t: (key: string) => string;
}) {
  const { childStatus, cliStatus } = item;
  const cli = useCurrentIconDefinition(
    hostKey,
    item.cli ?? { id: "", name: "" },
  );
  const since =
    childStatus?.stalledSince ?? item.elapsedSinceMs ?? cliStatus?.since;
  const details = [
    item.role || (item.isParent && t("Orchestrator")),
    item.cli && (cli.name || "CLI"),
    item.subtitle,
    childStatus ? t(childStatus.label) : cliStatus && t(statusLabel(cliStatus)),
  ].filter(Boolean);
  return (
    <DropdownMenuItem
      data-iori-mobile-session={item.terminalId}
      aria-current={item.active || undefined}
      onSelect={item.onSelect}
      textValue={withTerminalNumber(item.title, item.displayNumber)}
      className={cn(
        "min-h-[44px] items-start gap-2 py-2",
        item.isChild && "pl-6",
        item.active && "bg-primary/10",
      )}
    >
      <span className="flex h-5 w-4 shrink-0 items-center justify-center">
        {item.cli ? (
          <CliIcon cli={cli} hostKey={hostKey} />
        ) : (
          <Terminal className="size-4" aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="block text-sm font-medium whitespace-pre-wrap">
          {item.title}
          <TerminalNumber value={item.displayNumber} />
        </span>
        <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="min-w-0">
            {(childStatus || cliStatus) && (
              <span aria-hidden="true" className="mr-1.5">
                {childStatus ? (
                  <StatusDot
                    state={childStatus.state}
                    label={t(childStatus.label)}
                  />
                ) : (
                  <CliStateDot status={cliStatus} t={t} />
                )}
              </span>
            )}
            {[...new Set(details)].join(" · ")}
          </span>
          {since !== undefined && (
            <time className="tabular-nums">{elapsedTime(now - since)}</time>
          )}
        </span>
      </span>
      {item.active && <Check className="mt-0.5 size-4" aria-hidden="true" />}
    </DropdownMenuItem>
  );
}

function ConversationGroups({
  items,
  hostKey,
  t,
}: {
  items: MobileConversationSwitchItem[];
  hostKey: string;
  t: (key: string) => string;
}) {
  const now = useTick(
    items.some((item) => item.elapsedSinceMs !== undefined || item.cliStatus),
  );
  const current = items
    .filter((item) => item.group === "current")
    .sort((a, b) => Number(Boolean(b.isParent)) - Number(Boolean(a.isParent)));
  const other = items.filter((item) => item.group === "other");
  const row = (item: MobileConversationSwitchItem) => (
    <ConversationRow
      key={item.id}
      item={item}
      hostKey={hostKey}
      now={now}
      t={t}
    />
  );
  return (
    <>
      {current.length > 0 && (
        <DropdownMenuGroup>{current.map(row)}</DropdownMenuGroup>
      )}
      {current.length > 0 && other.length > 0 && <DropdownMenuSeparator />}
      {other.length > 0 && (
        <DropdownMenuGroup>{other.map(row)}</DropdownMenuGroup>
      )}
    </>
  );
}

function MobileSessionSwitch({
  sessions,
  conversationItems,
  hostKey,
  t,
}: {
  sessions?: MobileSessionItem[];
  conversationItems?: MobileConversationSwitchItem[];
  hostKey: string;
  t: (key: string) => string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="h-auto w-10 min-w-[40px] text-inherit"
          data-iori-action="mobile-session-switch"
          aria-label={t("Switch terminals")}
          title={t("Switch terminals")}
        >
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-w-[min(20rem,calc(var(--iori-safe-width)-1.5rem))]"
      >
        {conversationItems ? (
          <ConversationGroups
            items={conversationItems}
            hostKey={hostKey}
            t={t}
          />
        ) : (
          sessions?.map((session) => (
            <DropdownMenuItem
              key={session.id}
              data-iori-mobile-session={session.id}
              onSelect={session.onSelect}
              className="min-h-[40px] gap-2"
            >
              {session.attention ? (
                <StatusDot state="waiting" t={t} />
              ) : (
                <Check
                  className={cn(
                    "size-3.5 shrink-0",
                    !session.active && "opacity-0",
                  )}
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {session.label}
              </span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function MobileWorkspace({
  usage,
  location,
  t,
  onNew,
  onCloseView,
  onStopChild,
  onSearchTerminal,
  viewTabs,
  sessions,
  conversationItems,
  currentGoal,
  activeSession,
  children,
}: {
  usage: ReactNode;
  location: OpenWorktree;
  t: (key: string) => string;
  /** Opens the list of shells to start a new View in this worktree. */
  onNew?: () => void;
  /** Closes the shown View, as a tab's × does; a Terminal keeps running. */
  onCloseView?: () => void;
  onStopChild?: () => void;
  onSearchTerminal?: () => void;
  viewTabs?: MobileViewTab[];
  sessions?: MobileSessionItem[];
  conversationItems?: MobileConversationSwitchItem[];
  currentGoal?: string;
  activeSession?: { label: string; title: string; displayNumber?: number };
  children: ReactNode;
}) {
  const { host, folder, worktree } = location;
  const shares = usePreviewShares()?.shares;
  const project = basename(folder.workspacePath);
  const branch =
    folder.kind === "git"
      ? worktreeLabel(worktree.branch, worktree.path, folder.workspacePath)
      : undefined;
  const viewTabsRef = useRef<HTMLElement>(null);
  const openAfterMenu = useRef<() => void>(undefined);
  useHorizontalWheelScroll(viewTabsRef);
  const activeTab = viewTabs?.find((tab) => tab.active);
  const activeTitle =
    activeSession &&
    withTerminalNumber(activeSession.title, activeSession.displayNumber);
  const sessionCount = (conversationItems ?? sessions)?.length ?? 0;
  useLayoutEffect(() => {
    const strip = viewTabsRef.current;
    const selected = strip?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    )?.parentElement;
    if (!strip || !selected) return;
    const showSelected = () => {
      const bounds = strip.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right)
        strip.scrollLeft += tab.right - bounds.right;
    };
    showSelected();
    const resize = new ResizeObserver(showSelected);
    resize.observe(strip);
    resize.observe(selected);
    return () => resize.disconnect();
  }, [activeTab?.id]);

  return (
    <div className="mobile-workspace flex h-full min-h-0 min-w-0 flex-col bg-background">
      <header
        className="mobile-location flex min-w-0 shrink-0 flex-wrap items-center gap-x-1 border-b border-border bg-background px-1 text-xs text-muted-foreground short-landscape:flex-nowrap"
        data-iori-part="mobile-location"
      >
        <MobileListBack t={t} />
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="mobile-location-label flex min-h-[44px] min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-sm px-1 py-0.5 text-left font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring short-landscape:flex-[0_1_28%]"
              title={[project, branch, activeTitle].filter(Boolean).join(" · ")}
            >
              <span className="flex w-full min-w-0 items-baseline gap-1">
                <NameEllipsis text={project} />
                {branch && (
                  <>
                    <span aria-hidden="true" className="text-muted-foreground">
                      ·
                    </span>
                    <NameEllipsis text={branch} className="flex-[1_0_45%]" />
                  </>
                )}
              </span>
              {activeSession && (
                <span className="flex w-full min-w-0 items-baseline gap-1 text-2xs font-normal text-muted-foreground">
                  <NameEllipsis text={activeSession.title} />
                  <TerminalNumber value={activeSession.displayNumber} />
                </span>
              )}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="max-w-[calc(var(--iori-safe-width)-1.5rem)] text-xs"
          >
            <dl className="grid gap-0.5 select-text [overflow-wrap:anywhere] [&_dt]:text-2xs [&_dt]:text-muted-foreground [&_dt:not(:first-child)]:mt-1.5">
              <dt>{t("Host")}</dt>
              <dd>{host.hostName}</dd>
              <dt>{t("Workspace")}</dt>
              <dd>{folder.workspacePath}</dd>
              {folder.kind === "git" && (
                <>
                  <dt>{t("Worktree")}</dt>
                  <dd>
                    {worktree.branch && (
                      <span className="block font-medium">
                        {worktree.branch}
                      </span>
                    )}
                    {worktree.path}
                  </dd>
                </>
              )}
              {currentGoal && (
                <>
                  <dt>{t("Goal")}</dt>
                  <dd className="whitespace-pre-wrap">
                    {currentGoal}
                    {currentGoal === activeSession?.title && (
                      <TerminalNumber value={activeSession.displayNumber} />
                    )}
                  </dd>
                </>
              )}
              {activeSession && activeSession.title !== currentGoal && (
                <>
                  <dt>{activeSession.label}</dt>
                  <dd>
                    {activeSession.title}
                    <TerminalNumber value={activeSession.displayNumber} />
                  </dd>
                </>
              )}
            </dl>
          </PopoverContent>
        </Popover>
        {hasWindowChrome && (
          <div className="window-mobile-drag-region" data-tauri-drag-region />
        )}
        {viewTabs && viewTabs.length > 0 && (
          <nav
            ref={viewTabsRef}
            aria-label={t("Workspace")}
            data-iori-part="mobile-view-tabs"
            className="no-scrollbar order-last flex min-h-[40px] min-w-0 basis-full items-stretch gap-0.5 overflow-x-auto overscroll-x-contain border-t border-border short-landscape:order-none short-landscape:self-stretch short-landscape:flex-1 short-landscape:border-t-0"
          >
            {viewTabs.map((tab) => {
              const Icon = VIEW_TAB_ICONS[tab.kind];
              const switchable = tab.kind === "terminal" && sessionCount > 1;
              return (
                <div
                  key={tab.id}
                  className={cn(
                    "relative flex shrink-0 items-stretch",
                    tab.kind === "terminal" && "max-w-[min(8.5rem,38vw)]",
                    tab.kind === "preview" && "max-w-full",
                    tab.active &&
                      "text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary",
                  )}
                >
                  <button
                    type="button"
                    aria-current={tab.active ? "page" : undefined}
                    data-iori-mobile-view-tab={tab.kind}
                    data-active={tab.active ? "true" : undefined}
                    title={tab.label}
                    onClick={tab.onSelect}
                    className={cn(
                      "inline-flex min-h-[40px] min-w-[40px] items-center gap-1 px-2 font-medium whitespace-nowrap outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [@media(hover:hover)]:hover:text-foreground",
                      switchable && "pr-0",
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    {tab.kind === "preview" &&
                      shares?.some((share) => share.tabId === tab.id) && (
                        <>
                          <Bot
                            className="size-3.5 shrink-0 text-status-running"
                            aria-hidden
                          />
                          <span className="sr-only">{t("Sharing")}</span>
                        </>
                      )}
                    <span className="min-w-0 truncate">{tab.label}</span>
                    {tab.badge !== undefined && tab.badge > 0 && (
                      <span className="inline-flex min-w-4 shrink-0 items-center justify-center rounded-sm bg-muted px-1 text-2xs tabular-nums">
                        {tab.badge}
                      </span>
                    )}
                  </button>
                  {switchable && (
                    <MobileSessionSwitch
                      sessions={sessions}
                      conversationItems={conversationItems}
                      hostKey={host.publicKey}
                      t={t}
                    />
                  )}
                </div>
              );
            })}
          </nav>
        )}
        {usage}
        <Button
          variant="ghost"
          size="icon"
          className="size-11 min-h-[44px] min-w-[44px] shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={t("New tab")}
          title={t("New tab")}
          data-iori-action="workspace-add-tab"
          disabled={!onNew}
          onClick={onNew}
        >
          <Plus className="size-4" aria-hidden="true" />
        </Button>
        {(onSearchTerminal || onStopChild || onCloseView) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-11 min-h-[44px] min-w-[44px] shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={t("More actions")}
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="[&_[role=menuitem]]:min-h-[40px]"
              onCloseAutoFocus={(event) => {
                const open = openAfterMenu.current;
                if (!open) return;
                openAfterMenu.current = undefined;
                event.preventDefault();
                open();
              }}
            >
              {onSearchTerminal && (
                <DropdownMenuItem
                  onSelect={() => {
                    openAfterMenu.current = onSearchTerminal;
                  }}
                >
                  <Search aria-hidden="true" />
                  {t("Search terminal output")}
                </DropdownMenuItem>
              )}
              {onCloseView && (
                <DropdownMenuItem
                  data-iori-action="workspace-close-tab"
                  onSelect={onCloseView}
                >
                  <X aria-hidden="true" />
                  {t("Close tab")}
                </DropdownMenuItem>
              )}
              {onStopChild && (
                <DropdownMenuItem
                  data-iori-action="child-tab-stop"
                  onSelect={onStopChild}
                >
                  {t("Stop child")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      <div
        className={cn(
          "mobile-view-content flex min-h-0 flex-1 flex-col overflow-hidden",
          "[&>.mobile-retained-view:not([hidden])]:flex [&>.mobile-retained-view:not([hidden])]:min-h-0 [&>.mobile-retained-view:not([hidden])]:flex-1 [&>.mobile-retained-view:not([hidden])]:flex-col [&>.mobile-retained-view:not([hidden])]:overflow-hidden",
          "[&>.mobile-retained-view[hidden]]:hidden",
        )}
      >
        {children}
      </div>
    </div>
  );
}
