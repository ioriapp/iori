import {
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
import { terminalTitle } from "../workspace-panel.tsx";
import { parentStateLabel, type NavigationProps } from "./types.ts";

export function SessionRow({
  host,
  folder,
  item,
  terminal,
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
  onCloseMobile,
}: {
  host: HostInfo;
  folder: FolderHistoryItem;
  item: Worktree;
  terminal: TerminalSummary;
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
  onCloseMobile: () => void;
}) {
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
  const rawTitle = title.trim();
  const oscTitle =
    rawTitle && rawTitle !== terminal.cli?.name && rawTitle !== terminal.shell
      ? rawTitle
      : "";
  const conversationTitle = isTeamParent
    ? terminal.teamGoal?.trim() || oscTitle
    : "";
  const tooltip = isTeamParent
    ? [...new Set([conversationTitle, teamName, stateLabel])]
        .filter(Boolean)
        .join(" · ")
    : withStalledDescription(titleText, terminal.cliStatus, t, now);

  return (
    <SidebarMenuItem className="[&:has(.nav-session_.state-dot)>.nav-children]:ml-4.5">
      <div className="group/session flex items-center">
        <ContextMenu>
          <ContextMenuTrigger asChild disabled={removing}>
            <SidebarMenuButton
              className={cn(
                "nav-session flex h-auto min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded-md py-0.5 pr-1.5 pl-2 text-[0.8125rem] text-sidebar-muted-foreground transition-colors [@media(pointer:coarse)]:min-h-10",
                "[&>.cli-icon]:size-4 [&>.cli-icon]:shrink-0 [&>.cli-icon>img]:size-4 [&>.cli-icon>img]:shrink-0 [&_.cli-icon]:opacity-80",
                isTeamParent &&
                  "is-team-parent flex-col items-stretch gap-0 [&:not(:has(.state-dot))_.nav-session-detail]:pl-0",
                isCurrent &&
                  "is-current bg-primary/15 font-semibold text-foreground [&>svg:not(.state-dot_svg)]:text-primary [&_.nav-session-line>svg:not(.state-dot_svg)]:text-primary [&_.cli-icon]:opacity-100",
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
              onClick={() => {
                onOpenTerminal(terminal.id, host.publicKey);
                onCloseMobile();
              }}
            >
              {isTeamParent ? (
                <>
                  <span className="nav-session-line flex w-full min-w-0 items-center gap-1.5 leading-normal">
                    <CliStateDot status={terminal.cliStatus} t={t} />
                    <Users
                      className="nav-session-team-icon size-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="nav-session-copy flex min-w-0 flex-1 overflow-hidden">
                      <span
                        className={cn(
                          "nav-session-title truncate leading-snug",
                          isCurrent
                            ? "font-semibold text-foreground"
                            : "font-medium text-foreground/75",
                        )}
                      >
                        {conversationTitle || teamName}
                      </span>
                    </span>
                    <CliElapsed status={terminal.cliStatus} />
                  </span>
                  <span
                    className={cn(
                      "nav-child-detail nav-session-detail flex min-w-0 items-center pl-3 text-2xs leading-tight font-normal [&>.cli-icon]:mr-1 [&>.cli-icon]:shrink-0",
                      isCurrent
                        ? "text-muted-foreground"
                        : "text-sidebar-muted-foreground",
                    )}
                  >
                    {terminal.cli ? (
                      <CliIcon
                        hostKey={host.publicKey}
                        cli={terminal.cli}
                        size={12}
                      />
                    ) : (
                      <Terminal
                        className="cli-icon mr-1 size-3 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="nav-child-model min-w-0 shrink truncate">
                      {conversationTitle
                        ? teamName || terminal.cli?.name
                        : titleText}
                    </span>
                    {stateLabel && (
                      <>
                        <span className="mx-1 shrink-0" aria-hidden="true">
                          ·
                        </span>
                        <span className="nav-child-state max-w-[65%] min-w-0 shrink-0 truncate">
                          {stateLabel}
                        </span>
                      </>
                    )}
                  </span>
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
                    <span className="nav-session-title truncate leading-snug">
                      {titleText}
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
              onSelect={() => onCloseTerminal(terminal.id)}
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
                size="icon-sm"
                className="size-7 shrink-0 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-focus-within/session:opacity-100 group-hover/session:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:-my-0.5 [@media(pointer:coarse)]:size-11 [@media(pointer:coarse)]:opacity-100"
                aria-label={`${t("Terminal actions")} ${conversationTitle || titleText}`}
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
                onSelect={() => onCloseTerminal(terminal.id)}
              >
                <X className="size-3.5" aria-hidden="true" />
                {t("Close terminal")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <ChildRows
        {...childRows}
        isRemoving={(path) => removing || isRemoving(host.publicKey, path)}
        children={childrenOfParent}
      />
      {terminalError && (
        <p
          className="nav-inline-error mx-3 my-1 text-xs text-status-failed-text"
          role="alert"
        >
          {terminalError}
        </p>
      )}
    </SidebarMenuItem>
  );
}
