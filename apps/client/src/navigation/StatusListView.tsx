import { MoreHorizontal, Users, X } from "lucide-react";
import { cn } from "cn";
import {
  workActionColumns,
  workConversationButton,
  workConversationDetail,
  workConversationTitle,
  workElapsed,
  workRowMenu,
  workTabSelection,
  workTitleWithMenu,
} from "../components/NavList.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuTrigger,
} from "../components/ui/context-menu.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { ItemButton } from "../components/ui/item-button.tsx";
import { SidebarMenu, SidebarMenuItem } from "../components/ui/sidebar.tsx";
import { CliIcon } from "../CliIcon.tsx";
import {
  CliElapsed,
  SessionStateDot,
  withStalledDescription,
} from "../CliStatus.tsx";
import { ForgeMarks } from "../ForgeMarks.tsx";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { RepeatedOutputLabel } from "../RepeatedOutput.tsx";
import { ParentSessionMenuItems } from "../teams/ParentSessionMenuItems.tsx";
import { keepDialogFocus } from "../teams/editor/EditorPrimitives.tsx";
import { TerminalNumber } from "../terminal/TerminalNumber.tsx";
import { withTerminalNumber } from "../terminal/terminal-disambiguation.ts";
import {
  statusConversationDetail,
  type StatusConversationEntry,
} from "./status-view-model.ts";
import { parentStateLabel, type NavigationProps } from "./types.ts";
import { FORGE_MARKS_CLASS } from "./WorktreeItem.tsx";

function StatusConversationRow({
  entry,
  now,
  isMobile,
  t,
  onOpenTerminal,
  onCloseTerminal,
  onOpenCi,
}: {
  entry: StatusConversationEntry;
  now: number;
  isMobile: boolean;
  t: (key: string) => string;
  onOpenTerminal: NavigationProps["onOpenTerminal"];
  onCloseTerminal: NavigationProps["onCloseTerminal"];
  onOpenCi: NavigationProps["onOpenCi"];
}) {
  const {
    host,
    folder,
    worktree,
    terminal,
    displayTerminal,
    isTeamParent,
    numberedTitle,
    title,
    locationLabel,
    forgeStatus,
    connected,
    isSelected,
    bucket,
    dotStatus,
  } = entry;
  const unreadDone = bucket === "done";
  const stateLabel = parentStateLabel(displayTerminal, t, now);
  const { activityText, detailText, secondaryState } = statusConversationDetail(
    {
      terminal,
      displayTerminal,
      isTeamParent,
      bucket,
      title,
      stateLabel,
      t,
    },
  );
  const plan = isTeamParent ? terminal.teamPlan : undefined;
  const exited = terminal.state === "exited" || terminal.state === "error";
  const displayName =
    numberedTitle &&
    withTerminalNumber(numberedTitle.title, numberedTitle.displayNumber);
  const fullLabel = displayName ?? title;
  const closeLabel = displayName && `${t("Close terminal")} ${displayName}`;
  const open = () => onOpenTerminal(terminal.id, host.publicKey);
  const close = () => onCloseTerminal(host.publicKey, terminal.id);
  const hasForge = Boolean(
    forgeStatus && (forgeStatus.pullRequest || forgeStatus.checks),
  );
  const tooltip = withStalledDescription(
    [
      fullLabel,
      locationLabel,
      detailText,
      secondaryState !== detailText ? secondaryState : undefined,
    ]
      .filter(Boolean)
      .join(" · "),
    displayTerminal.cliStatus,
    t,
    now,
  );

  return (
    <SidebarMenuItem>
      <div
        className={cn(
          "nav-status-row group/row relative mx-1.5 flex scroll-my-10 flex-col rounded-md text-compact",
          !connected && "opacity-75",
          isSelected ? workTabSelection : "hover:bg-sidebar-accent/60",
          FORGE_MARKS_CLASS,
        )}
        data-iori-status-section={bucket}
        data-iori-unread={unreadDone ? "true" : undefined}
      >
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div className="flex min-w-0 flex-col">
              <ItemButton
                kind="row"
                className={cn(
                  workConversationButton,
                  "min-w-0 pl-2 pb-0.5",
                  (isSelected || unreadDone) && "font-semibold text-foreground",
                )}
                aria-current={isSelected ? "page" : undefined}
                title={tooltip}
                data-iori-terminal-row={terminal.id}
                data-iori-row-cli={terminal.cli?.id}
                onClick={open}
              >
                <span
                  className={cn(
                    "nav-session-line",
                    workConversationTitle,
                    workTitleWithMenu,
                  )}
                >
                  <SessionStateDot status={dotStatus} t={t} />
                  {isTeamParent ? (
                    <Users
                      className={cn(
                        "nav-session-team-icon size-4 shrink-0",
                        isSelected && "text-primary",
                      )}
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="flex size-4 shrink-0 items-center justify-center [&>.cli-icon]:max-h-full [&>.cli-icon]:max-w-full">
                      {terminal.cli && (
                        <CliIcon
                          hostKey={host.publicKey}
                          cli={terminal.cli}
                          size={16}
                        />
                      )}
                    </span>
                  )}
                  <span className="nav-session-copy flex min-w-0 flex-1 items-baseline gap-1">
                    <MiddleEllipsis
                      text={title}
                      twoLines
                      className={cn(
                        "nav-session-title min-w-0 flex-1",
                        isSelected || unreadDone
                          ? "font-semibold text-foreground"
                          : isTeamParent
                            ? "font-medium text-foreground/85"
                            : "text-foreground/80",
                      )}
                    />
                    <TerminalNumber value={numberedTitle?.displayNumber} />
                  </span>
                </span>
                <span
                  className={cn(
                    "nav-session-detail",
                    workConversationDetail,
                    isSelected && "text-muted-foreground",
                  )}
                >
                  {isTeamParent && terminal.cli && (
                    <CliIcon
                      hostKey={host.publicKey}
                      cli={terminal.cli}
                      size={12}
                    />
                  )}
                  {plan && (
                    <span className="shrink-0 tabular-nums font-medium text-foreground/80">
                      {`${plan.completed}/${plan.total}`}
                    </span>
                  )}
                  {plan && detailText && <span aria-hidden="true">·</span>}
                  {detailText && (
                    <span
                      className={cn(
                        "nav-child-model min-w-0 max-w-max flex-1 truncate",
                        bucket === "failed" &&
                          !activityText &&
                          "text-status-failed-text",
                        exited && !activityText && "nav-session-exited",
                      )}
                    >
                      {detailText}
                    </span>
                  )}
                  {secondaryState && secondaryState !== detailText && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={cn(
                          "nav-child-state shrink-0",
                          exited && "nav-session-exited",
                        )}
                      >
                        {secondaryState}
                      </span>
                    </>
                  )}
                  <CliElapsed
                    status={displayTerminal.cliStatus}
                    className={workElapsed}
                  />
                </span>
                <RepeatedOutputLabel
                  host={host.publicKey}
                  terminalId={terminal.id}
                  t={t}
                  className="pl-4"
                />
              </ItemButton>
              <div className="flex min-w-0 items-center gap-1 pr-1.5 pb-1 pl-6 mobile:pr-1 pointer-coarse:pr-1">
                <div className="flex min-w-0 flex-1 items-center gap-1 mobile:pr-touch-lg pointer-coarse:pr-touch-lg">
                  <ItemButton
                    kind="row"
                    tabIndex={-1}
                    title={tooltip}
                    className="min-w-0 flex-1 items-center gap-1 text-2xs text-sidebar-muted-foreground"
                    onClick={open}
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-1 leading-3.5">
                      {!connected && (
                        <span className="shrink-0">{t("Disconnected")} ·</span>
                      )}
                      <span className="min-w-0 truncate">{locationLabel}</span>
                    </span>
                  </ItemButton>
                  {hasForge && (
                    <ForgeMarks
                      status={forgeStatus}
                      t={t}
                      onOpenPr={() => onOpenCi(host, folder, worktree, "pr")}
                      onOpenCi={() => onOpenCi(host, folder, worktree, "ci")}
                    />
                  )}
                </div>
              </div>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent onCloseAutoFocus={keepDialogFocus}>
            <ContextMenuLabel className="max-w-88 wrap-anywhere">
              {fullLabel}
              {isMobile && locationLabel && (
                <span className="mt-0.5 block text-2xs font-normal text-muted-foreground">
                  {locationLabel}
                </span>
              )}
            </ContextMenuLabel>
            {isTeamParent && (
              <ParentSessionMenuItems
                sidebar
                hostKey={host.publicKey}
                terminalId={terminal.id}
                t={t}
              />
            )}
            <ContextMenuItem
              data-iori-action="terminal-close"
              aria-label={closeLabel}
              onSelect={close}
            >
              <X className="size-3.5" aria-hidden="true" />
              {t("Close terminal")}
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              className={workRowMenu}
              aria-label={`${t("Terminal actions")} ${fullLabel}`}
              data-iori-action="terminal-menu"
            >
              <MoreHorizontal className="size-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={keepDialogFocus}>
            <DropdownMenuLabel className="max-w-88 wrap-anywhere">
              {fullLabel}
              {isMobile && locationLabel && (
                <span className="mt-0.5 block text-2xs font-normal text-muted-foreground">
                  {locationLabel}
                </span>
              )}
            </DropdownMenuLabel>
            {isTeamParent && (
              <ParentSessionMenuItems
                sidebar
                dropdown
                hostKey={host.publicKey}
                terminalId={terminal.id}
                t={t}
              />
            )}
            <DropdownMenuItem
              data-iori-action="terminal-close"
              aria-label={closeLabel}
              onSelect={close}
            >
              <X className="size-3.5" aria-hidden="true" />
              {t("Close terminal")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </SidebarMenuItem>
  );
}

export function StatusListView({
  items,
  now,
  isMobile,
  t,
  onOpenTerminal,
  onCloseTerminal,
  onOpenCi,
}: {
  items: readonly StatusConversationEntry[];
  now: number;
  isMobile: boolean;
  t: (key: string) => string;
  onOpenTerminal: NavigationProps["onOpenTerminal"];
  onCloseTerminal: NavigationProps["onCloseTerminal"];
  onOpenCi: NavigationProps["onOpenCi"];
}) {
  if (items.length === 0) return null;
  return (
    <div
      className={cn("nav-status-list flex flex-col pb-2", workActionColumns)}
      data-iori-view="sidebar-recent-list"
    >
      <SidebarMenu className="gap-0">
        {items.map((entry) => (
          <StatusConversationRow
            key={entry.id}
            entry={entry}
            now={now}
            isMobile={isMobile}
            t={t}
            onOpenTerminal={onOpenTerminal}
            onCloseTerminal={onCloseTerminal}
            onOpenCi={onOpenCi}
          />
        ))}
      </SidebarMenu>
    </div>
  );
}
