import { useEffect, useState } from "react";
import { Play, Plus, Search, Terminal, Users, X } from "lucide-react";
import type {
  CliSummary,
  Team,
  TeamList,
  TerminalShell,
  TerminalSummary,
  WorkspaceCommand,
} from "@iori/protocol";
import { cn } from "cn";
import { Button } from "./components/ui/button.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "./components/ui/input-group.tsx";
import { StatusDot } from "./components/StatusDot.tsx";
import { pickerTeams } from "./teams/team-data.ts";
import {
  requestTeamsList,
  subscribeTeamsList,
} from "./teams/teams-list-cache.ts";
import { viewIcons } from "./workspace-panel.tsx";
import { CliIcon } from "./CliIcon.tsx";
import type { CommandsStatus } from "./workspace/use-workspace-commands.ts";

export type ShellStatus = "loading" | "loaded" | "error";

type Props = {
  hostKey: string;
  onTeam: (team: Team) => void;
  t: (key: string) => string;
  shells: TerminalShell[];
  clis: CliSummary[];
  cliError?: boolean;
  onCli: (cli: CliSummary) => void;
  onAddCli: () => void;
  onOpenTeams: (teamId?: string) => void;
  onClosePane?: () => void;
  defaultShellId?: string;
  status: ShellStatus;
  large?: boolean;
  active?: boolean;
  onOpen?: () => void;
  onRetry: () => void;
  onShell: (shell: TerminalShell) => void;
  readingViews?: ("files" | "git" | "ci" | "board")[];
  onView?: (kind: "files" | "git" | "ci" | "board") => void;
  commands?: WorkspaceCommand[];
  commandsStatus?: CommandsStatus;
  commandTerminals?: TerminalSummary[];
  onRunCommand?: (command: WorkspaceCommand) => void;
  onRestartCommand?: (terminalId: string) => void;
  onStopCommand?: (terminalId: string) => void;
  onOpenTerminal?: (terminal: TerminalSummary) => void;
  onEditCommands?: () => void;
  /** The item (`cli:…`, `team:…`, `shell:…`, `command:…`) whose start waits for the Host. */
  pending?: string;
  /** Teams already fetched by the parent dialog to avoid duplicate `teams.list` calls. */
  preloadedTeams?: TeamList;
  className?: string;
};

export function CliLauncher({
  hostKey,
  onTeam,
  t,
  shells,
  clis,
  cliError,
  onCli,
  onAddCli,
  onOpenTeams,
  onClosePane,
  defaultShellId,
  status,
  large = false,
  active = true,
  onOpen,
  onRetry,
  onShell,
  readingViews,
  onView,
  commands = [],
  commandsStatus = "loaded",
  commandTerminals = [],
  onRunCommand,
  onRestartCommand,
  onStopCommand,
  onOpenTerminal,
  onEditCommands,
  pending,
  preloadedTeams,
  className,
}: Props) {
  useEffect(() => {
    if (active) onOpen?.();
  }, [active, onOpen]);

  const [teamList, setTeamList] = useState<
    { host: string; value: TeamList } | undefined
  >(() =>
    preloadedTeams ? { host: hostKey, value: preloadedTeams } : undefined,
  );
  const [teamError, setTeamError] = useState(false);
  const [teamReload, setTeamReload] = useState(0);

  useEffect(() => {
    if (preloadedTeams) {
      setTeamList({ host: hostKey, value: preloadedTeams });
      setTeamError(false);
    }
  }, [hostKey, preloadedTeams]);

  useEffect(() => {
    if (!hostKey) return;
    return subscribeTeamsList(hostKey, (value) => {
      setTeamList({ host: hostKey, value });
      setTeamError(false);
    });
  }, [hostKey]);

  useEffect(() => {
    if (preloadedTeams && teamReload === 0) return;
    let current = true;
    setTeamError(false);
    if (hostKey && active)
      void requestTeamsList(hostKey)
        .then((response) => {
          if (!current) return;
          if (response?.ok)
            setTeamList({ host: hostKey, value: response.result });
          else setTeamError(true);
        })
        .catch(() => {
          if (current) setTeamError(true);
        });
    return () => {
      current = false;
    };
  }, [hostKey, teamReload, active, preloadedTeams]);

  const teams =
    teamList?.host === hostKey
      ? pickerTeams(teamList.value.teams)
          .map((r) => r.saved)
          .sort(
            (a, b) =>
              Number(b.id === teamList.value.defaultTeam) -
              Number(a.id === teamList.value.defaultTeam),
          )
      : [];

  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();

  const filteredClis = clis.filter((cli) =>
    cli.name.toLocaleLowerCase().includes(needle),
  );
  const filteredTeams = teams.filter((team) =>
    `${team.name} ${team.description}`.toLocaleLowerCase().includes(needle),
  );
  const filteredCommands = commands.filter((command) =>
    `${command.name} ${command.command}`.toLocaleLowerCase().includes(needle),
  );
  const matches = shells
    .filter((shell) =>
      `${shell.label} ${shell.id}`.toLocaleLowerCase().includes(needle),
    )
    .sort(
      (a, b) =>
        Number(b.id === defaultShellId) - Number(a.id === defaultShellId),
    );
  const viewLabel = (kind: "files" | "git" | "ci" | "board") =>
    kind === "files"
      ? "Files"
      : kind === "git"
        ? "Git"
        : kind === "ci"
          ? "PR / CI"
          : "Board";
  const filteredViews = (readingViews ?? []).filter((kind) =>
    `${viewLabel(kind)} ${kind}`.toLocaleLowerCase().includes(needle),
  );

  const hasCommandsSection = Boolean(onRunCommand || onEditCommands);
  const showEmptyTeams = !needle && !teamError && teams.length === 0;
  const twoColumn = !large && !needle;

  const sectionClass = large ? "p-0 [&+section]:mt-8" : "py-1";
  const dividerSectionClass = large
    ? "mt-6 p-0"
    : "mt-1.5 border-t border-border-subtle pt-2 pb-1";
  const headingRowClass = large
    ? "flex items-center justify-between gap-2 px-0 pb-2 text-xs font-medium text-muted-foreground"
    : "flex items-center justify-between gap-2 px-2.5 pt-1 pb-1.5 text-2xs font-medium text-muted-foreground";
  const headingActionClass =
    "h-5 gap-1 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-8";
  const optionsClass = large
    ? "grid grid-cols-1 gap-2 @[26rem]:grid-cols-2"
    : "grid gap-0.5";
  const itemClass = cn(
    "w-full min-w-0 justify-start font-normal hover:bg-accent [@media(pointer:coarse)]:min-h-11 [&_svg]:shrink-0",
    large
      ? "h-[3.25rem] gap-3 rounded-md border border-border bg-transparent px-4 text-sm max-[480px]:h-[2.875rem]"
      : "h-8 gap-2.5 px-2.5 text-xs",
  );
  const recoveryClass = cn(
    "m-0 flex items-center justify-between gap-3 text-muted-foreground",
    large ? "p-0 text-sm" : "px-2.5 py-1 text-xs",
  );
  const emptyClass = cn(
    "m-0 text-muted-foreground",
    large ? "p-0 text-sm" : "px-2.5 py-1 text-xs",
  );
  const footerActionClass = cn(
    "mt-1.5 h-[2.125rem] justify-start gap-2.5 px-2.5 text-xs font-normal text-muted-foreground hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:min-h-11",
    large ? "mt-4.5 w-auto" : "w-full",
  );

  const runningTerminalFor = (commandId: string) =>
    commandTerminals.find(
      (terminal) =>
        terminal.runCommand?.commandId === commandId &&
        terminal.runCommand.state === "running",
    );

  const cliSection = (!needle || filteredClis.length > 0) && (
    <section className={sectionClass}>
      <div className={headingRowClass}>
        <span>CLI</span>
        <Button
          variant="ghost"
          size="xs"
          className={headingActionClass}
          data-iori-action="add-cli"
          title={t("Add CLI")}
          onClick={onAddCli}
        >
          <Plus size={12} aria-hidden="true" />
          {t("Add")}
        </Button>
      </div>
      {filteredClis.length === 0 ? (
        <p className={emptyClass}>{t("No CLIs registered")}</p>
      ) : (
        <div className={optionsClass}>
          {filteredClis.map((cli) => (
            <Button
              key={cli.id}
              variant="ghost"
              className={itemClass}
              data-iori-cli-id={cli.id}
              disabled={Boolean(pending)}
              pending={pending === `cli:${cli.id}`}
              onClick={() => onCli(cli)}
            >
              <CliIcon hostKey={hostKey} cli={cli} size={large ? 20 : 16} />
              <span className="min-w-0 truncate">{cli.name}</span>
            </Button>
          ))}
        </div>
      )}
    </section>
  );

  const teamsSection = teamList?.host === hostKey &&
    ((large && showEmptyTeams) || filteredTeams.length > 0) && (
      <section className={large ? sectionClass : dividerSectionClass}>
        <div className={headingRowClass}>
          <span>{t("Teams")}</span>
        </div>
        {showEmptyTeams && (
          <div className={recoveryClass}>
            <span>{t("No teams yet")}</span>
            <Button
              variant="outline"
              size="sm"
              className="[@media(pointer:coarse)]:min-h-10"
              data-iori-action="launcher-open-teams"
              onClick={() => onOpenTeams()}
            >
              {t("AI Agents/Teams")}
            </Button>
          </div>
        )}
        <div className={optionsClass}>
          {filteredTeams.map((team) => (
            <Button
              key={team.id}
              variant="ghost"
              className={cn(
                itemClass,
                "min-w-0 [&>.inline-flex]:w-full [&>.inline-flex]:min-w-0",
                !team.parent.cli &&
                  (large
                    ? "min-h-[3.25rem] max-[480px]:min-h-[2.875rem]"
                    : "h-auto min-h-10 py-1"),
              )}
              title={
                team.description
                  ? `${team.name}\n${team.description}`
                  : team.name
              }
              data-iori-team-id={team.id}
              disabled={Boolean(pending)}
              pending={pending === `team:${team.id}`}
              onClick={() =>
                team.parent.cli ? onTeam(team) : onOpenTeams(team.id)
              }
            >
              <Users size={large ? 20 : 16} aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col items-start text-left leading-tight">
                <span className="block max-w-full truncate">{team.name}</span>
                {!team.parent.cli && (
                  <span className="max-w-full truncate text-xs text-muted-foreground">
                    {t("Choose an orchestrator CLI")}
                  </span>
                )}
              </span>
            </Button>
          ))}
        </div>
      </section>
    );

  const commandsSection = hasCommandsSection &&
    (!needle || filteredCommands.length > 0) && (
      <section
        className={
          large
            ? sectionClass
            : needle && (filteredClis.length > 0 || filteredTeams.length > 0)
              ? dividerSectionClass
              : sectionClass
        }
      >
        <div className={headingRowClass}>
          <span>{t("Commands")}</span>
          {onEditCommands && (
            <Button
              variant="ghost"
              size="xs"
              className={headingActionClass}
              data-iori-action="edit-workspace-commands"
              title={t("Edit commands")}
              onClick={onEditCommands}
            >
              {t("Edit")}
            </Button>
          )}
        </div>
        {commandsStatus === "error" && commands.length === 0 ? (
          <div className={recoveryClass} role="alert">
            <span className="text-status-failed-text">
              {t("Could not load commands. Retry.")}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="[@media(pointer:coarse)]:min-h-10"
              onClick={onRetry}
            >
              {t("Retry")}
            </Button>
          </div>
        ) : commands.length === 0 && !needle ? (
          onEditCommands ? (
            <Button
              variant="ghost"
              className={cn(
                itemClass,
                "text-muted-foreground hover:text-foreground",
              )}
              data-iori-action="add-workspace-command"
              onClick={onEditCommands}
            >
              <Plus size={large ? 18 : 14} aria-hidden="true" />
              <span className="min-w-0 truncate">{t("Add command…")}</span>
            </Button>
          ) : null
        ) : (
          <div className={optionsClass}>
            {filteredCommands.map((command) => {
              const running = runningTerminalFor(command.id);
              if (running) {
                return (
                  <div
                    key={command.id}
                    className={cn(
                      "flex min-w-0 items-center gap-0.5 rounded-md",
                      large && "border border-border pr-1.5",
                    )}
                    data-iori-command-row={command.id}
                  >
                    <Button
                      variant="ghost"
                      className={cn(
                        itemClass,
                        "min-w-0 flex-1",
                        large && "border-0",
                      )}
                      data-iori-command-id={command.id}
                      disabled={Boolean(pending)}
                      onClick={() =>
                        onOpenTerminal
                          ? onOpenTerminal(running)
                          : onRunCommand?.(command)
                      }
                    >
                      <StatusDot state="active" t={t} />
                      <span className="min-w-0 truncate">{command.name}</span>
                    </Button>
                    {onRestartCommand && (
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-7 shrink-0 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-2"
                        data-iori-action="workspace-command-restart"
                        data-iori-command-id={command.id}
                        disabled={Boolean(pending)}
                        onClick={() => onRestartCommand(running.id)}
                      >
                        {t("command.restart")}
                      </Button>
                    )}
                    {onStopCommand && (
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-7 shrink-0 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-2"
                        data-iori-action="workspace-command-stop"
                        data-iori-command-id={command.id}
                        disabled={Boolean(pending)}
                        onClick={() => onStopCommand(running.id)}
                      >
                        {t("Stop")}
                      </Button>
                    )}
                  </div>
                );
              }
              return (
                <Button
                  key={command.id}
                  variant="ghost"
                  className={itemClass}
                  title={command.command}
                  data-iori-command-id={command.id}
                  disabled={Boolean(pending)}
                  pending={pending === `command:${command.id}`}
                  onClick={() => onRunCommand?.(command)}
                >
                  <Play size={large ? 18 : 14} aria-hidden="true" />
                  <span className="min-w-0 truncate">{command.name}</span>
                </Button>
              );
            })}
          </div>
        )}
      </section>
    );

  const terminalSection = (!needle ||
    matches.length > 0 ||
    status === "error") && (
    <section
      className={
        large
          ? dividerSectionClass
          : hasCommandsSection || needle
            ? dividerSectionClass
            : sectionClass
      }
    >
      <div className={headingRowClass}>
        <span>{t("Terminal")}</span>
      </div>
      {status === "error" ? (
        <div className={recoveryClass} role="alert">
          <span className="text-status-failed-text">
            {t("Could not load shells. Retry.")}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="[@media(pointer:coarse)]:min-h-10"
            onClick={onRetry}
          >
            {t("Retry")}
          </Button>
        </div>
      ) : status === "loaded" && matches.length === 0 ? (
        <p className={emptyClass}>
          {t(shells.length ? "No shells found" : "No shells on this Host")}
        </p>
      ) : (
        <div className={optionsClass}>
          {matches.map((shell) => (
            <Button
              key={shell.id}
              variant="ghost"
              className={itemClass}
              title={shell.id}
              data-iori-shell-id={shell.id}
              disabled={Boolean(pending)}
              pending={pending === `shell:${shell.id}`}
              onClick={() => onShell(shell)}
            >
              <Terminal size={large ? 20 : 16} aria-hidden="true" />
              <span className="min-w-0 truncate">{shell.label}</span>
            </Button>
          ))}
        </div>
      )}
    </section>
  );

  const viewsSection = filteredViews.length > 0 && (
    <section className={dividerSectionClass}>
      <div className={optionsClass}>
        {filteredViews.map((kind) => {
          const Icon = viewIcons[kind];
          return (
            <Button
              key={kind}
              variant="ghost"
              className={itemClass}
              data-iori-action={`workspace-open-${kind}`}
              onClick={() => onView?.(kind)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{viewLabel(kind)}</span>
            </Button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div
      className={cn(
        "cli-launcher @container max-w-full text-foreground in-[[data-iori-view=shell-picker]]:w-full",
        large ? "w-full max-w-[40rem]" : "w-[29rem]",
        className,
      )}
      data-iori-teams-loaded={teamList?.host === hostKey ? "true" : "false"}
    >
      <InputGroup
        className={cn(
          "cli-launcher-search flex items-center gap-1.5 px-0 text-muted-foreground",
          large ? "mb-4 h-10 rounded-md bg-muted" : "mb-2",
        )}
      >
        <InputGroupAddon>
          <Search size={14} aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          className="h-7 min-w-0 border-0 bg-transparent px-2 text-xs shadow-none"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("Search")}
          aria-label={t("Search")}
        />
      </InputGroup>
      {teamError && (
        <div className={recoveryClass} role="alert">
          <span className="text-status-failed-text">
            {t("Could not load teams. Retry.")}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="[@media(pointer:coarse)]:min-h-10"
            onClick={() => setTeamReload((v) => v + 1)}
          >
            {t("Retry")}
          </Button>
        </div>
      )}
      {cliError && (
        <div className={recoveryClass} role="alert">
          <span className="text-status-failed-text">
            {t("Could not load CLIs. Retry.")}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="[@media(pointer:coarse)]:min-h-10"
            onClick={onRetry}
          >
            {t("Retry")}
          </Button>
        </div>
      )}
      {twoColumn ? (
        <div
          className="grid grid-cols-1 gap-x-3 gap-y-2 @[24rem]:grid-cols-2"
          data-iori-launcher-layout="two-column"
        >
          <div className="flex min-w-0 flex-col">
            {cliSection}
            {teamsSection}
          </div>
          <div className="flex min-w-0 flex-col">
            {commandsSection}
            {terminalSection}
            {viewsSection}
          </div>
        </div>
      ) : (
        <>
          {cliSection}
          {teamsSection}
          {commandsSection}
          {terminalSection}
          {viewsSection}
        </>
      )}
      {onClosePane && (
        <Button
          variant="ghost"
          className={footerActionClass}
          data-iori-action="workspace-close-pane"
          onClick={onClosePane}
        >
          <X size={15} aria-hidden="true" />
          {t("Close pane")}
        </Button>
      )}
    </div>
  );
}
