import {
  workTabSelection,
  workSessionIndent,
  workChildIndent,
  workSingleLine,
  workConversationButton,
  workConversationDetail,
  workConversationTitle,
  workTitleWithMenu,
  workElapsed,
  workRowMenu,
  workRowAction,
} from "../components/NavList.tsx";
import { ItemButton } from "../components/ui/item-button.tsx";
import {
  LayoutDashboard,
  MoreHorizontal,
  Play,
  RotateCw,
  Square,
  Terminal,
  Users,
  X,
} from "lucide-react";
import type {
  ChildSummary,
  FolderHistoryItem,
  HostInfo,
  TerminalSummary,
  Worktree,
} from "@iori/protocol";
import { cn } from "cn";
import { Button } from "../components/ui/button.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "../components/ui/context-menu.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { SidebarMenuItem } from "../components/ui/sidebar.tsx";
import { ChildRows, type ChildRowsProps } from "../teams/ChildRows.tsx";
import { ParentSessionMenuItems } from "../teams/ParentSessionMenuItems.tsx";
import { keepDialogFocus } from "../teams/editor/EditorPrimitives.tsx";
import { CliIcon } from "../CliIcon.tsx";
import { RepeatedOutputLabel } from "../RepeatedOutput.tsx";
import {
  CliElapsed,
  SessionStateDot,
  withStalledDescription,
} from "../CliStatus.tsx";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { conversationStartLabel } from "../mobile-attention.ts";
import { NameEllipsis } from "../reading/PathEllipsis.tsx";
import { TerminalNumber } from "../terminal/TerminalNumber.tsx";
import {
  teamConversationTitle,
  withTerminalNumber,
  type NumberedTitle,
} from "../terminal/terminal-disambiguation.ts";
import { sessionStatus } from "../terminal/session-status.ts";
import { teamActivity } from "./sidebar-organization.ts";
import { terminalTitle } from "../workspace-panel.tsx";
import { parentStateLabel, type NavigationProps } from "./types.ts";

export function SessionRow({
  host,
  folder,
  item,
  terminal: session,
  numberedTitle,
  removing,
  isRemoving,
  activeTerminalId,
  dragViews,
  now,
  t,
  childRows,
  childrenOfParent,
  terminalError,
  onDragView,
  onOpenTerminal,
  onCloseTerminal,
  onRestartCommand,
  onStopCommand,
  mobileChildren,
  isMobile,
  boardSelected,
  onBoard,
  parentStartedAt,
  disconnected,
}: {
  host: HostInfo;
  folder: FolderHistoryItem;
  item: Worktree;
  terminal: TerminalSummary;
  numberedTitle?: NumberedTitle;
  removing: boolean;
  isRemoving: (hostKey: string, path: string) => boolean;
  activeTerminalId?: string;
  dragViews: boolean;
  now: number;
  t: (key: string) => string;
  childRows: ChildRowsProps;
  childrenOfParent: ChildSummary[];
  terminalError?: string;
  onDragView: NavigationProps["onDragView"];
  onOpenTerminal: NavigationProps["onOpenTerminal"];
  onCloseTerminal: NavigationProps["onCloseTerminal"];
  onRestartCommand?: NavigationProps["onRestartCommand"];
  onStopCommand?: NavigationProps["onStopCommand"];
  mobileChildren?: ChildSummary[];
  isMobile: boolean;
  boardSelected: boolean;
  onBoard?: () => void;
  parentStartedAt?: number;
  disconnected: boolean;
}) {
  const activity = onBoard
    ? teamActivity(session, childrenOfParent)
    : undefined;
  const terminal = activity?.displayParent ?? session;
  const started = conversationStartLabel(parentStartedAt, t);
  const close = () => onCloseTerminal(host.publicKey, terminal.id);
  const isTeamParent =
    terminal.teamConversation &&
    !terminal.teamChild &&
    !terminal.teamPreviousParent;
  const teamName = terminal.teamName;
  const isConversation = isTeamParent || (terminal.cli && !terminal.runCommand);
  const stateLabel = isConversation
    ? parentStateLabel(terminal, t, now)
    : undefined;
  const isCurrent = terminal.id === activeTerminalId;
  const title = terminalTitle(terminal.title);
  const titleText = terminal.runCommand?.name ?? title;
  const conversationTitle = isTeamParent ? teamConversationTitle(terminal) : "";
  const displayName =
    numberedTitle &&
    withTerminalNumber(numberedTitle.title, numberedTitle.displayNumber);
  const closeLabel = displayName && `${t("Close terminal")} ${displayName}`;
  const tooltip = isTeamParent
    ? [
        ...new Set([
          displayName ?? conversationTitle,
          numberedTitle?.title === teamName ? undefined : teamName,
          stateLabel,
        ]),
      ]
        .filter(Boolean)
        .join(" · ")
    : withStalledDescription(
        displayName ?? titleText,
        terminal.cliStatus,
        t,
        now,
      );

  const sessionTitle =
    numberedTitle?.title ??
    (conversationTitle || (isTeamParent && teamName) || titleText);
  const statusDot =
    terminal.cliStatus || terminal.runCommand ? (
      <SessionStateDot status={sessionStatus(terminal)} t={t} />
    ) : (
      <span className="size-3 shrink-0" aria-hidden="true" />
    );
  const cliIcon = (size: number) =>
    terminal.cli ? (
      <CliIcon hostKey={host.publicKey} cli={terminal.cli} size={size} />
    ) : (
      <Terminal
        className={cn(
          "cli-icon shrink-0",
          isCurrent && !isTeamParent && "text-primary",
        )}
        size={size}
        aria-hidden="true"
      />
    );
  const titleIcon = (
    <span className="flex size-4 shrink-0 items-center justify-center [&>.cli-icon]:max-h-full [&>.cli-icon]:max-w-full">
      {cliIcon(16)}
    </span>
  );
  const exited = terminal.state === "exited" || terminal.state === "error";
  return (
    <SidebarMenuItem>
      <div
        className={cn(
          "nav-session-row group/row relative flex items-center rounded-md text-compact",
          removing && "removal-disabled pointer-events-none opacity-50",
          isCurrent
            ? workTabSelection
            : !removing && "hover:bg-sidebar-accent/60",
        )}
      >
        <ContextMenu>
          <ContextMenuTrigger asChild disabled={removing}>
            <ItemButton
              kind="row"
              className={cn(
                isConversation
                  ? workConversationButton
                  : [
                      "flex-1 items-center gap-1 rounded-md py-0.5 pr-1.5 text-sidebar-muted-foreground",
                      workSingleLine,
                    ],
                workSessionIndent,
                isCurrent && "font-semibold text-foreground",
              )}
              aria-current={isCurrent ? "page" : undefined}
              title={tooltip}
              disabled={removing}
              draggable={!removing && dragViews}
              onDragStart={onDragView("terminal", terminal.id, {
                hostKey: host.publicKey,
                workspacePath: folder.workspacePath,
                worktreePath: item.path,
              })}
              data-iori-terminal-row={terminal.id}
              data-iori-row-cli={terminal.cli?.id}
              data-iori-row-command={terminal.runCommand?.commandId}
              onClick={() => onOpenTerminal(terminal.id, host.publicKey)}
            >
              {isConversation ? (
                <>
                  <span
                    className={cn(
                      "nav-session-line",
                      workConversationTitle,
                      !removing && workTitleWithMenu,
                    )}
                  >
                    {statusDot}
                    {isTeamParent ? (
                      <Users
                        className={cn(
                          "nav-session-team-icon size-4 shrink-0",
                          isCurrent && "text-primary",
                        )}
                        aria-hidden="true"
                      />
                    ) : (
                      titleIcon
                    )}
                    <span className="nav-session-copy flex min-w-0 flex-1 items-baseline gap-1">
                      <MiddleEllipsis
                        text={sessionTitle}
                        twoLines
                        className={cn(
                          "nav-session-title min-w-0 flex-1",
                          !isCurrent &&
                            (isTeamParent
                              ? "font-medium text-foreground/80"
                              : "text-foreground/75"),
                        )}
                      />
                      <TerminalNumber value={numberedTitle?.displayNumber} />
                    </span>
                  </span>
                  <span
                    className={cn(
                      "nav-session-detail",
                      workConversationDetail,
                      isCurrent && "text-muted-foreground",
                    )}
                  >
                    {isTeamParent && cliIcon(12)}
                    <span className="nav-child-model min-w-0 max-w-max flex-1 truncate">
                      {isTeamParent
                        ? (conversationTitle && teamName) ||
                          terminal.cli?.name ||
                          titleText
                        : terminal.cli?.name}
                    </span>
                    {stateLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className={cn(
                            "nav-child-state min-w-0 truncate",
                            exited && "nav-session-exited",
                          )}
                        >
                          {stateLabel}
                        </span>
                      </>
                    )}
                    <CliElapsed
                      status={terminal.cliStatus}
                      className={workElapsed}
                    />
                  </span>
                  {started && (
                    <span className="text-2xs text-muted-foreground">
                      {started}
                    </span>
                  )}
                  <RepeatedOutputLabel
                    host={host.publicKey}
                    terminalId={terminal.id}
                    t={t}
                    className="pl-4"
                  />
                </>
              ) : (
                <>
                  {statusDot}
                  {titleIcon}
                  <span className="nav-session-copy flex min-w-0 flex-1 flex-col overflow-hidden">
                    <span className="flex min-w-0 items-baseline gap-1 leading-snug">
                      <NameEllipsis
                        text={sessionTitle}
                        className="nav-session-title"
                      />
                      <TerminalNumber value={numberedTitle?.displayNumber} />
                    </span>
                    <RepeatedOutputLabel
                      host={host.publicKey}
                      terminalId={terminal.id}
                      t={t}
                    />
                  </span>
                  <CliElapsed status={terminal.cliStatus} />
                  {!terminal.runCommand && exited && (
                    <span className="nav-session-exited shrink-0 text-xs text-muted-foreground">
                      {t("Exited")}
                    </span>
                  )}
                </>
              )}
            </ItemButton>
          </ContextMenuTrigger>
          <ContextMenuContent onCloseAutoFocus={keepDialogFocus}>
            {isTeamParent && (
              <ParentSessionMenuItems
                sidebar
                hostKey={host.publicKey}
                terminalId={terminal.id}
                t={t}
              />
            )}
            {terminal.runCommand &&
              (terminal.runCommand.state === "running" ? (
                <>
                  {onRestartCommand && (
                    <ContextMenuItem
                      disabled={disconnected}
                      data-iori-action="workspace-command-restart"
                      onSelect={() =>
                        onRestartCommand(host.publicKey, terminal.id)
                      }
                    >
                      <RotateCw className="size-3.5" aria-hidden="true" />
                      {t("command.restart")}
                    </ContextMenuItem>
                  )}
                  {onStopCommand && (
                    <ContextMenuItem
                      data-iori-action="workspace-command-stop"
                      onSelect={() =>
                        onStopCommand(host.publicKey, terminal.id)
                      }
                    >
                      <Square className="size-3.5" aria-hidden="true" />
                      {t("Stop")}
                    </ContextMenuItem>
                  )}
                </>
              ) : (
                onRestartCommand && (
                  <ContextMenuItem
                    disabled={disconnected}
                    data-iori-action="workspace-command-rerun"
                    onSelect={() =>
                      onRestartCommand(host.publicKey, terminal.id)
                    }
                  >
                    <Play className="size-3.5" aria-hidden="true" />
                    {t("Rerun")}
                  </ContextMenuItem>
                )
              ))}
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
        {!removing && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                className={isConversation ? workRowMenu : workRowAction}
                aria-label={`${t("Terminal actions")} ${displayName ?? (conversationTitle || titleText)}`}
                data-iori-action="terminal-menu"
              >
                <MoreHorizontal className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={keepDialogFocus}>
              {isTeamParent && (
                <ParentSessionMenuItems
                  sidebar
                  dropdown
                  hostKey={host.publicKey}
                  terminalId={terminal.id}
                  t={t}
                />
              )}
              {terminal.runCommand &&
                (terminal.runCommand.state === "running" ? (
                  <>
                    {onRestartCommand && (
                      <DropdownMenuItem
                        disabled={disconnected}
                        data-iori-action="workspace-command-restart"
                        onSelect={() =>
                          onRestartCommand(host.publicKey, terminal.id)
                        }
                      >
                        <RotateCw className="size-3.5" aria-hidden="true" />
                        {t("command.restart")}
                      </DropdownMenuItem>
                    )}
                    {onStopCommand && (
                      <DropdownMenuItem
                        data-iori-action="workspace-command-stop"
                        onSelect={() =>
                          onStopCommand(host.publicKey, terminal.id)
                        }
                      >
                        <Square className="size-3.5" aria-hidden="true" />
                        {t("Stop")}
                      </DropdownMenuItem>
                    )}
                  </>
                ) : (
                  onRestartCommand && (
                    <DropdownMenuItem
                      disabled={disconnected}
                      data-iori-action="workspace-command-rerun"
                      onSelect={() =>
                        onRestartCommand(host.publicKey, terminal.id)
                      }
                    >
                      <Play className="size-3.5" aria-hidden="true" />
                      {t("Rerun")}
                    </DropdownMenuItem>
                  )
                ))}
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
        )}
      </div>
      {onBoard && activity && (
        <ItemButton
          kind="row"
          disabled={removing}
          aria-current={boardSelected ? "page" : undefined}
          aria-label={["Board", displayName ?? sessionTitle, started]
            .filter(Boolean)
            .join(" · ")}
          className={cn(
            // Match the shell row's icon-xs menu even at compact density.
            "h-6 w-full items-center gap-1 rounded-md pr-1.5 text-xs text-sidebar-muted-foreground disabled:opacity-40",
            workChildIndent,
            workSingleLine,
            boardSelected
              ? [workTabSelection, "font-semibold text-foreground"]
              : !removing && "hover:bg-sidebar-accent/60",
          )}
          onClick={onBoard}
        >
          <LayoutDashboard
            className={cn("size-4 shrink-0", boardSelected && "text-primary")}
            aria-hidden="true"
          />
          Board
          {(activity.running > 0 || activity.failed > 0) && (
            <span className="min-w-0 truncate text-2xs font-normal">
              {activity.running > 0 && (
                <span>
                  {t("Running")} {activity.running}
                </span>
              )}
              {activity.running > 0 && activity.failed > 0 && " · "}
              {activity.failed > 0 && (
                <span className="text-status-failed-text">
                  {t("Failed")} {activity.failed}
                </span>
              )}
            </span>
          )}
        </ItemButton>
      )}
      {terminalError && (
        <p
          className="nav-inline-error mx-3 my-1 text-xs text-status-failed-text"
          role="alert"
        >
          {t(terminalError)}
        </p>
      )}
      <ChildRows
        {...childRows}
        isRemoving={(path) => removing || isRemoving(host.publicKey, path)}
        children={
          mobileChildren
            ? childrenOfParent.filter((child) => mobileChildren.includes(child))
            : childrenOfParent
        }
        openBoardIfMissing={isMobile && Boolean(onBoard)}
      />
    </SidebarMenuItem>
  );
}
