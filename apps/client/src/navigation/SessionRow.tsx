import { navSelection } from "../components/NavList.tsx";
import { ItemButton } from "../components/ui/item-button.tsx";
import {
  ChevronRight,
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
import {
  SidebarMenuButton,
  SidebarMenuItem,
} from "../components/ui/sidebar.tsx";
import { ChildRows, type ChildRowProps } from "../teams/ChildRows.tsx";
import { ParentSessionMenuItems } from "../teams/ParentSessionMenuItems.tsx";
import { keepDialogFocus } from "../teams/editor/EditorPrimitives.tsx";
import { CliIcon } from "../CliIcon.tsx";
import { RepeatedOutputLabel } from "../RepeatedOutput.tsx";
import {
  CliElapsed,
  CliStateDot,
  RunCommandStateDot,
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
  childRows: ChildRowProps;
  childrenOfParent: ChildSummary[];
  terminalError?: string;
  onDragView: NavigationProps["onDragView"];
  onOpenTerminal: NavigationProps["onOpenTerminal"];
  onCloseTerminal: NavigationProps["onCloseTerminal"];
  onRestartCommand?: NavigationProps["onRestartCommand"];
  onStopCommand?: NavigationProps["onStopCommand"];
  mobileChildren?: ChildSummary[];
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
  const stateLabel = isTeamParent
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

  const meta = isTeamParent && (
    <span
      className={cn(
        "nav-child-detail nav-session-detail flex min-w-0 items-center pl-3 text-2xs leading-tight font-normal [&>.cli-icon]:mr-1 [&>.cli-icon]:shrink-0",
        isCurrent ? "text-muted-foreground" : "text-sidebar-muted-foreground",
      )}
    >
      {terminal.cli ? (
        <CliIcon hostKey={host.publicKey} cli={terminal.cli} size={12} />
      ) : (
        <Terminal
          className="cli-icon mr-1 size-3 shrink-0"
          aria-hidden="true"
        />
      )}
      <span className="nav-child-model min-w-0 shrink truncate">
        {conversationTitle ? teamName || terminal.cli?.name : titleText}
      </span>
      {stateLabel && (
        <>
          <span className="mx-1 shrink-0" aria-hidden="true">
            ·
          </span>
          <span className="nav-child-state max-w-13/20 min-w-0 shrink-0 truncate">
            {stateLabel}
          </span>
        </>
      )}
    </span>
  );
  return (
    <SidebarMenuItem className="[&:has(.nav-session_.state-dot)>.nav-children]:ml-4.5">
      <div
        className={cn(
          "group/session flex items-center",
          onBoard && "relative grid grid-cols-[minmax(0,1fr)_auto]",
        )}
      >
        <ContextMenu>
          <ContextMenuTrigger asChild disabled={removing}>
            <SidebarMenuButton
              className={cn(
                "nav-session flex h-auto min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 pr-1.5 pl-2 text-compact text-sidebar-muted-foreground transition-colors mobile:min-h-touch pointer-coarse:min-h-touch",
                "[&>.cli-icon]:size-4 [&>.cli-icon]:shrink-0 [&>.cli-icon>img]:size-4 [&>.cli-icon>img]:shrink-0 [&_.cli-icon]:opacity-80",
                isTeamParent &&
                  "is-team-parent flex-col items-stretch gap-0 [&:not(:has(.state-dot))_.nav-session-detail]:pl-0",
                onBoard &&
                  "col-start-1 row-start-1 justify-center after:absolute after:inset-y-0 after:right-touch after:left-0",
                isCurrent && navSelection,
                isCurrent &&
                  "is-current font-semibold text-foreground [&>svg:not(.state-dot_svg)]:text-primary [&_.nav-session-line>svg:not(.state-dot_svg)]:text-primary [&_.cli-icon]:opacity-100",
                removing && "removal-disabled pointer-events-none opacity-50",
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
              {isTeamParent ? (
                <>
                  <span className="nav-session-line flex w-full min-w-0 items-center gap-1.5 leading-normal">
                    <CliStateDot status={terminal.cliStatus} t={t} />
                    <Users
                      className="nav-session-team-icon size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="nav-session-copy flex min-w-0 flex-1 items-baseline gap-1 overflow-hidden">
                      {onBoard ? (
                        <MiddleEllipsis
                          text={
                            numberedTitle?.title ??
                            (conversationTitle || teamName || titleText)
                          }
                          twoLines
                          className={cn(
                            "nav-session-title min-w-0 font-semibold leading-snug text-foreground/80",
                            numberedTitle ? "pointer-events-none" : "w-full",
                          )}
                        />
                      ) : (
                        <span
                          className={cn(
                            "nav-session-title truncate leading-snug",
                            isCurrent
                              ? "font-semibold text-foreground"
                              : "font-medium text-foreground/75",
                          )}
                        >
                          {numberedTitle?.title ??
                            (conversationTitle || teamName)}
                        </span>
                      )}
                      <TerminalNumber value={numberedTitle?.displayNumber} />
                    </span>
                    <CliElapsed status={terminal.cliStatus} />
                  </span>
                  {!onBoard && meta}
                  {started && (
                    <span className="text-2xs text-muted-foreground">
                      {started}
                    </span>
                  )}
                  <RepeatedOutputLabel
                    host={host.publicKey}
                    terminalId={terminal.id}
                    t={t}
                    className="pl-3"
                  />
                </>
              ) : (
                <>
                  {terminal.runCommand ? (
                    <RunCommandStateDot
                      runCommand={terminal.runCommand}
                      t={t}
                    />
                  ) : (
                    <CliStateDot status={terminal.cliStatus} t={t} />
                  )}
                  {terminal.cli ? (
                    <CliIcon
                      hostKey={host.publicKey}
                      cli={terminal.cli}
                      size={14}
                    />
                  ) : (
                    <Terminal
                      className="size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span className="nav-session-copy flex min-w-0 flex-1 flex-col overflow-hidden">
                    <span className="flex min-w-0 items-baseline gap-1 leading-snug">
                      <NameEllipsis
                        text={numberedTitle?.title ?? titleText}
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
                  {!terminal.runCommand &&
                    (terminal.state === "exited" ||
                      terminal.state === "error") && (
                      <span className="nav-session-exited shrink-0 text-xs text-muted-foreground">
                        {t("Exited")}
                      </span>
                    )}
                </>
              )}
            </SidebarMenuButton>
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
        {onBoard && activity && (
          <div className="col-span-2 col-start-1 row-start-2 flex min-w-0 items-center gap-x-1.5 px-2">
            {meta}
            <ItemButton
              kind="row"
              disabled={removing}
              aria-label={[
                "Board",
                displayName ?? (conversationTitle || teamName || titleText),
                started,
              ]
                .filter(Boolean)
                .join(" · ")}
              className="relative ml-auto min-h-touch touch-manipulation active:bg-primary/20 motion-safe:active:scale-97 transition-transform motion-reduce:transition-none max-w-12/20 shrink-0 rounded-md text-xs font-medium"
              onClick={onBoard}
            >
              <span className="inline-flex max-w-full flex-wrap items-center gap-x-1 rounded-md border border-border px-1.5 py-1.5">
                Board
                {activity.running > 0 && (
                  <span>
                    · {t("Running")} {activity.running}
                  </span>
                )}
                {activity.failed > 0 && (
                  <span className="text-status-failed-text">
                    · {t("Failed")} {activity.failed}
                  </span>
                )}
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </span>
            </ItemButton>
          </div>
        )}
        {!removing && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-focus-within/session:opacity-100 group-hover/session:opacity-100 data-[state=open]:opacity-100 mobile:size-touch mobile:opacity-100 pointer-coarse:size-touch pointer-coarse:opacity-100"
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
        openBoardIfMissing={Boolean(onBoard)}
      />
    </SidebarMenuItem>
  );
}
