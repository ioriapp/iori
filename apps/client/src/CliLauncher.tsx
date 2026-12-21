import { useEffect, useRef, useState } from "react";
import {
  Play,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  Users,
  X,
} from "lucide-react";
import type {
  CliExternalSession,
  CliSessionsListResult,
  CliSummary,
  Team,
  TeamList,
  TerminalShell,
  TerminalSummary,
  WorkspaceCommand,
} from "@iori/protocol";
import { cn } from "cn";
import { Button } from "./components/ui/button.tsx";
import { connection } from "./connection.ts";
import { formatRelativeTime } from "./i18n.ts";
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

export type LauncherView = "files" | "git" | "ci" | "board" | "preview";

type Props = {
  hostKey: string;
  cwd?: string;
  locale?: string;
  onResumeSession?: (session: CliExternalSession) => void;
  onTeam: (team: Team) => void;
  t: (key: string) => string;
  shells: TerminalShell[];
  clis: CliSummary[];
  cliError?: boolean;
  cliLoading?: boolean;
  onCli: (cli: CliSummary) => void;
  onAddCli: () => void;
  onOpenTeams: (teamId?: string) => void;
  onClosePane?: () => void;
  onEscape?: () => void;
  maximized?: boolean;
  focusSearch?: boolean;
  defaultShellId?: string;
  status: ShellStatus;
  large?: boolean;
  active?: boolean;
  onOpen?: () => void;
  onRetry: () => void;
  onShell: (shell: TerminalShell) => void;
  readingViews?: LauncherView[];
  onView?: (kind: LauncherView) => void;
  commands?: WorkspaceCommand[];
  commandsStatus?: CommandsStatus;
  commandTerminals?: TerminalSummary[];
  onRunCommand?: (command: WorkspaceCommand) => void;
  onRestartCommand?: (terminalId: string) => void;
  onStopCommand?: (terminalId: string) => void;
  onOpenTerminal?: (terminal: TerminalSummary) => void;
  onEditCommands?: () => void;
  /** The launcher item whose start waits for the Host. */
  pending?: string;
  /** Teams already fetched by the parent dialog to avoid duplicate `teams.list` calls. */
  preloadedTeams?: TeamList;
  className?: string;
};

export function CliLauncher({
  hostKey,
  cwd,
  locale = "en",
  onResumeSession,
  onTeam,
  t,
  shells,
  clis,
  cliError,
  cliLoading,
  onCli,
  onAddCli,
  onOpenTeams,
  onClosePane,
  onEscape,
  maximized,
  focusSearch,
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
    if (!hostKey || !active) return;
    return subscribeTeamsList(hostKey, (value) => {
      setTeamList({ host: hostKey, value });
      setTeamError(false);
    });
  }, [hostKey, active]);

  useEffect(() => {
    if (!active || !hostKey || (preloadedTeams && teamReload === 0)) return;
    let current = true;
    setTeamError(false);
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

  const launcher = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (active && focusSearch && !matchMedia("(pointer: coarse)").matches)
      search.current?.focus({ preventScroll: true });
  }, [active, focusSearch]);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();

  const [sessionReload, setSessionReload] = useState(0);
  const [requestLimit, setRequestLimit] = useState(20);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [sessionList, setSessionList] = useState<{
    hostKey: string;
    cwd: string;
    revision: number;
    limit: number;
    result?: CliSessionsListResult;
  }>();
  const canListSessions = active && Boolean(onResumeSession);
  useEffect(() => {
    setShowAllSessions(false);
    setSessionList(undefined);
  }, [hostKey, cwd, canListSessions]);
  useEffect(() => {
    if (!hostKey || !cwd || !canListSessions) return;
    const controller = new AbortController();
    const receive = (result?: CliSessionsListResult) => {
      if (!controller.signal.aborted)
        setSessionList({
          hostKey,
          cwd,
          revision: sessionReload,
          limit: requestLimit,
          result,
        });
    };
    void connection
      .requestHost(
        hostKey,
        "cli.sessions.list",
        { cwd, limit: requestLimit },
        undefined,
        controller.signal,
      )
      .then((response) => receive(response?.ok ? response.result : undefined))
      .catch(() => receive());
    return () => controller.abort();
  }, [hostKey, cwd, canListSessions, sessionReload, requestLimit]);

  const listed =
    sessionList?.hostKey === hostKey && sessionList.cwd === cwd
      ? sessionList
      : undefined;
  const sessions = listed?.result?.sessions ?? [];
  const sessionsLoading =
    listed?.revision !== sessionReload || listed.limit !== requestLimit;
  const filteredSessions = sessions.filter((session) =>
    [session.title, session.cliName, session.branch, session.sessionId].some(
      (field) => field?.toLocaleLowerCase().includes(needle),
    ),
  );
  const sessionsLimit = large ? 5 : 3;
  const visibleSessions =
    needle || showAllSessions
      ? filteredSessions
      : filteredSessions.slice(0, sessionsLimit);
  const sessionsInRightColumn = large && !needle;

  const sessionsFailed =
    listed && (!listed.result || listed.result.failed) && !sessions.length;
  const reloadSessions = () => setSessionReload((revision) => revision + 1);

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
  const viewLabels: Record<LauncherView, string> = {
    preview: t("Web Preview"),
    files: "Files",
    git: "Git",
    ci: "PR / CI",
    board: "Board",
  };
  const filteredViews = (readingViews ?? []).filter((kind) => {
    const keywords =
      kind === "preview"
        ? "localhost port ポート preview プレビュー web"
        : kind;
    return `${viewLabels[kind]} ${keywords}`
      .toLocaleLowerCase()
      .includes(needle);
  });

  const hasCommandsSection = Boolean(onRunCommand || onEditCommands);
  const teamsLoading = !teamError && teamList?.host !== hostKey;
  const showEmptyTeams = !needle && !teamError && teams.length === 0;
  const waitingForResults =
    cliLoading ||
    teamsLoading ||
    status === "loading" ||
    (hasCommandsSection && commandsStatus === "loading") ||
    (canListSessions && cwd && sessionsLoading);
  const searchEmpty =
    needle &&
    !filteredClis.length &&
    !filteredTeams.length &&
    !visibleSessions.length &&
    !matches.length &&
    !filteredViews.length &&
    !(hasCommandsSection && filteredCommands.length);

  const sectionClass = large ? "p-0 [&+section]:mt-5" : "py-1";
  const dividerSectionClass = large
    ? sectionClass
    : "mt-1.5 border-t border-border-subtle pt-2 pb-1";
  const headingRowClass = large
    ? "flex items-center justify-between gap-2 px-0 pb-2 text-xs font-medium text-muted-foreground"
    : "flex items-center justify-between gap-2 px-2.5 pt-1 pb-1.5 text-2xs font-medium text-muted-foreground";
  const headingActionClass =
    "h-5 gap-1 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-8";
  const optionsClass = "grid min-w-0 gap-0.5";
  const itemClass = cn(
    "w-full min-w-0 justify-start font-normal hover:bg-accent [@media(pointer:coarse)]:min-h-11 [&_svg]:shrink-0",
    large ? "h-10 gap-2.5 px-2.5 text-sm" : "h-8 gap-2.5 px-2.5 text-xs",
  );
  const recoveryClass = cn(
    "m-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-muted-foreground",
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

  const loading = (
    <p className={emptyClass} role="status">
      {t("Loading")}
    </p>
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
        cliLoading ? (
          loading
        ) : (
          !cliError && (
            <p className={emptyClass}>
              {t("No CLIs are available to select.")}
            </p>
          )
        )
      ) : (
        <div className={optionsClass}>
          {filteredClis.map((cli) => (
            <Button
              key={cli.id}
              variant="ghost"
              className={itemClass}
              data-iori-launcher-result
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

  const sessionsSection = canListSessions &&
    hostKey &&
    cwd &&
    onResumeSession &&
    listed?.result?.supported !== false &&
    (sessionsFailed || visibleSessions.length > 0) && (
      <section className={large ? sectionClass : dividerSectionClass}>
        <div className={headingRowClass}>
          <span>{t("Recent conversations")}</span>
          {sessions.length > 0 && (
            <Button
              variant="ghost"
              size="xs"
              className={cn(
                headingActionClass,
                "[@media(pointer:coarse)]:min-h-11",
              )}
              data-iori-action="reload-cli-sessions"
              pending={sessionsLoading}
              onClick={reloadSessions}
            >
              <RefreshCw size={12} aria-hidden="true" />
              {t("Reload")}
            </Button>
          )}
        </div>
        {sessionsFailed ? (
          <div className={recoveryClass} role="alert">
            <span className="text-status-failed-text">
              {t("Could not load conversations. Retry.")}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="[@media(pointer:coarse)]:min-h-11"
              pending={sessionsLoading}
              onClick={reloadSessions}
            >
              {t("Retry")}
            </Button>
          </div>
        ) : (
          <div className={optionsClass}>
            {visibleSessions.map((session) => {
              const key = `${session.cliId}:${session.sessionId}`;
              const title =
                session.title ||
                `${session.cliName} (${session.sessionId.slice(0, 8)})`;
              const statusLabel = session.openTerminalId
                ? t(session.resumePending ? "Resume" : "Open in a terminal")
                : undefined;
              return (
                <Button
                  key={key}
                  variant="ghost"
                  className={cn(
                    itemClass,
                    "h-10 py-1 [&>.inline-flex]:w-full [&>.inline-flex]:min-w-0",
                  )}
                  data-iori-launcher-result
                  data-iori-external-session={key}
                  disabled={Boolean(pending)}
                  pending={pending === `session:${key}`}
                  onClick={() => onResumeSession(session)}
                >
                  <CliIcon
                    hostKey={hostKey}
                    size={large ? 20 : 16}
                    cli={
                      clis.find((cli) => cli.id === session.cliId) ?? {
                        id: session.cliId,
                        name: session.cliName,
                      }
                    }
                  />
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left leading-tight">
                    <span className="max-w-full truncate" title={title}>
                      {title}
                    </span>
                    <span className="flex max-w-full items-center gap-1.5 truncate text-2xs text-muted-foreground">
                      {large && (
                        <span className="truncate">{session.cliName}</span>
                      )}
                      {session.branch && (
                        <span className="truncate" title={session.branch}>
                          {session.branch}
                        </span>
                      )}
                      <span className="shrink-0">
                        {formatRelativeTime(
                          session.updatedAt,
                          Date.now(),
                          locale,
                        )}
                      </span>
                      {!large && statusLabel && (
                        <span className="shrink-0">{statusLabel}</span>
                      )}
                    </span>
                  </span>
                  {large && statusLabel && (
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {statusLabel}
                    </span>
                  )}
                </Button>
              );
            })}
            {!needle && sessions.length > sessionsLimit && (
              <Button
                variant="ghost"
                size="sm"
                className="justify-self-start font-normal text-muted-foreground [@media(pointer:coarse)]:min-h-11"
                aria-expanded={showAllSessions}
                onClick={() => {
                  setRequestLimit(100);
                  setShowAllSessions((shown) => !shown);
                }}
              >
                {t(showAllSessions ? "Show less" : "Show all")}
              </Button>
            )}
          </div>
        )}
      </section>
    );

  const teamsSection = (showEmptyTeams || filteredTeams.length > 0) && (
    <section className={large ? sectionClass : dividerSectionClass}>
      <div className={headingRowClass}>
        <span>{t("Teams")}</span>
      </div>
      {teamsLoading
        ? loading
        : showEmptyTeams && (
            <div className={recoveryClass}>
              <span>{t("No teams are available to select.")}</span>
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
              !team.parent.cli && "h-10 py-1",
            )}
            title={
              team.description ? `${team.name}\n${team.description}` : team.name
            }
            data-iori-launcher-result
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
    (!needle || filteredCommands.length > 0 || commandsStatus === "error") && (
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
        {commandsStatus === "error" && (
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
        )}
        {commandsStatus === "loading" && !commands.length ? (
          loading
        ) : commandsStatus === "loaded" && commands.length === 0 && !needle ? (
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
                    className="flex min-w-0 items-center gap-0.5"
                    data-iori-command-row={command.id}
                  >
                    <Button
                      variant="ghost"
                      className={cn(itemClass, "min-w-0 flex-1")}
                      data-iori-launcher-result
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
                  data-iori-launcher-result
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
      ) : status === "loading" && !matches.length ? (
        loading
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
              data-iori-launcher-result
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
              data-iori-launcher-result
              data-iori-action={`workspace-open-${kind}`}
              onClick={() => onView?.(kind)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{viewLabels[kind]}</span>
            </Button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div
      ref={launcher}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          maximized ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229
        )
          return;
        if (!query && !onEscape) return;
        event.preventDefault();
        event.stopPropagation();
        if (query) {
          setQuery("");
          search.current?.focus();
        } else onEscape?.();
      }}
      className={cn(
        "cli-launcher @container max-w-full text-foreground in-[[data-iori-view=shell-picker]]:w-full",
        large ? "w-full max-w-[52rem]" : "w-[29rem]",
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
          ref={search}
          onChange={(event) => {
            const value = event.target.value;
            setQuery(value);
            if (value.trim()) setRequestLimit(100);
          }}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              !needle ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return;
            event.preventDefault();
            launcher.current
              ?.querySelector<HTMLButtonElement>("[data-iori-launcher-result]")
              ?.click();
          }}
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
      {cliError && !cliLoading && (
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
      {searchEmpty &&
        (waitingForResults
          ? loading
          : !teamError &&
            !cliError &&
            !sessionsFailed &&
            status !== "error" &&
            commandsStatus !== "error" && (
              <p className={emptyClass} role="status">
                {t("No matches")}
              </p>
            ))}
      <div
        className={cn(
          "grid grid-cols-1 gap-x-6",
          large ? "gap-y-5" : "gap-y-2",
          !needle && large && "@[40rem]:grid-cols-2",
        )}
      >
        <div className="flex min-w-0 flex-col empty:hidden">
          {cliSection}
          {teamsSection}
          {!sessionsInRightColumn && sessionsSection}
        </div>
        <div className="flex min-w-0 flex-col empty:hidden">
          {commandsSection}
          {terminalSection}
          {viewsSection}
          {sessionsInRightColumn && sessionsSection}
        </div>
      </div>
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
