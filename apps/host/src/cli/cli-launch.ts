import { instructionOncePath } from "./definition-builder.ts";
import {
  sessionContext,
  worktreeContextText,
  writeContextFile,
} from "./worktree-context.ts";
import { writeTeamRules } from "./team-rules.ts";
import {
  startupArgumentWords,
  startupArgumentsSet,
  teamStartupArguments,
} from "./team-startup-arguments.ts";
import type { CliHooks } from "./hooks.ts";
import type { CliSummary } from "@iori/protocol";
import type { ShellDefinition } from "../terminal/platform.ts";
import type { CliDefinition, TeamLaunch } from "./definitions.ts";
import { shellCommand, formatShellCommand } from "./shell-command.ts";

export interface LaunchOptions {
  browserPreviewReady?: boolean;
  cwd?: string;
  contextDirectory?: string;
  worktreeEnvironment?: Awaited<
    ReturnType<import("../store.ts").HostStore["worktreeEnvironment"]>
  >;
  waitForVersion?: boolean;
  prepareSession?: boolean;
  arguments?: readonly string[];
  execution?: {
    candidate: import("@iori/protocol").Candidate;
    initial?: string;
    teamFilesDirectory?: string;
  };
  /** The command directory of this CLI's session outside a team. */
  commandDirectory?: string;
}
export interface CliLaunch {
  officialNotifyMode?: ReturnType<
    NonNullable<CliDefinition["officialTeamNotify"]>
  >;
  cli: CliSummary;
  command: string;
  hooks?: CliHooks;
  initialInput?: string;
  storedCommand?: string;
  session?: import("@iori/protocol").CliSession;
  sessionTitle?: string;
  env?: Record<string, string>;
}
export async function buildCliLaunch(
  definition: CliDefinition,
  resolved: string,
  shell: ShellDefinition,
  savedArguments: string,
  version: string | undefined,
  hooksReady: boolean,
  team?: TeamLaunch,
  options?: LaunchOptions,
): Promise<CliLaunch> {
  // Only options that reach the CLI can override the generated role settings.
  const savedWords = startupArgumentWords(savedArguments, shell);
  if ((team || options?.execution) && !savedWords) savedArguments = "";
  const officialNotifyMode =
    team?.isParent && hooksReady
      ? definition.officialTeamNotify?.(version, {
          ...team,
          startupArguments: savedArguments,
          startupShell: shell,
        })
      : undefined;
  if (team?.notifyHookCommand && officialNotifyMode !== "claude-file-changed")
    team = { ...team, notifyHookCommand: undefined };
  const execution =
    team ??
    (options?.execution
      ? {
          ...options.execution,
          instructionFile: "",
          trustWorkspace: false,
          commandDirectory: "",
          commandMailboxDirectory: options.commandDirectory,
          teamFilesDirectory: options.execution.teamFilesDirectory ?? "",
          instructions: "",
        }
      : undefined);
  const {
    modelCatalog: _modelCatalog,
    session: _session,
    prepareSession: _prepareSession,
    officialTeamNotify: _officialTeamNotify,
    listSessions: _listSessions,
    listSessionsNeedsVersion: _listSessionsNeedsVersion,
    resumeArguments: _resumeArguments,
    resumeWithTeamPrompt: _resumeWithTeamPrompt,
    sessionTitle: _sessionTitle,
    command: _command,
    hooks,
    worktreeContext,
    teamRules,
    launchArguments,
    supportsHooks,
    observedModel: _observedModel,
    teamArguments,
    managedTeamArguments,
    teamEnvironment,
    launchEnvironment,
    teamInput,
    waitForBracketedPaste: _waitForBracketedPaste,
    waitForInputCursor: _waitForInputCursor,
    resumeSkipsSessionStart: _resumeSkipsSessionStart,
    teamCommandDirectory: _teamCommandDirectory,
    commandPathArguments,
    commandDirectoryArguments,
    aliases: _aliases,
    versionArguments: _versionArguments,
    matchesCommand: _matchesCommand,
    commandLine,
    ...cli
  } = definition;
  // The user's own setting of the option is kept (linked-agents.md).
  const commandPath =
    !team &&
    commandPathArguments &&
    !startupArgumentsSet(savedArguments, shell, commandPathArguments.option)
      ? commandPathArguments.arguments
      : [];
  // The session's directory belongs to this launch only, never to the
  // stored command that a resume starts from.
  const session =
    !execution && options?.commandDirectory
      ? (commandDirectoryArguments?.(
          options.commandDirectory,
          savedArguments,
          shell,
          options.cwd,
        ) ?? [])
      : [];
  const activeHooks =
    hooksReady && (supportsHooks?.(version) ?? true) ? hooks : undefined;
  const ruleOption = { names: ["--rules"] };
  const rulesViaHook =
    worktreeContext === "rules" &&
    (startupArgumentsSet(savedArguments, shell, ruleOption) ||
      savedWords?.some((word) => word.value === "--"));
  const text =
    options?.worktreeEnvironment && worktreeContext
      ? worktreeContextText(
          Number(options.worktreeEnvironment.IORI_PORT),
          options.browserPreviewReady,
          worktreeContext === "rules" && !rulesViaHook ? " " : "\n",
        )
      : undefined;
  const persistentRules = team?.instructionFile ? teamRules : undefined;
  if (team && persistentRules)
    await writeTeamRules(persistentRules, team, text);
  const rulesHook =
    activeHooks &&
    (team?.resume ? persistentRules?.resumeHook : persistentRules?.initialHook);

  const channel =
    typeof worktreeContext === "object"
      ? worktreeContext
      : rulesViaHook
        ? { hook: sessionContext, role: ruleOption }
        : undefined;
  const roleViaHook =
    rulesViaHook ||
    (channel?.role &&
      (channel.role === "hook"
        ? !!activeHooks
        : startupArgumentsSet(savedArguments, shell, channel.role)));
  const argumentExecution =
    execution && roleViaHook
      ? { ...execution, instructionFile: "", instructions: "" }
      : execution;
  const directory = team?.teamFilesDirectory ?? options?.contextDirectory;
  const contextFile =
    text && directory && worktreeContext === "instructions-file"
      ? await writeContextFile(directory, text)
      : undefined;
  const args = [
    ...(launchArguments?.(version, Boolean(team)) ?? []),
    ...commandPath,
    ...session,
    ...(argumentExecution
      ? (teamArguments?.({
          ...argumentExecution,
          cwd: options?.cwd,
          version,
          startupArguments: savedArguments,
          startupShell: shell,
        }) ?? [])
      : []),
  ];
  if (text && worktreeContext === "rules" && !rulesViaHook) {
    const index = team?.instructionFile ? args.indexOf("--rules") : -1;
    if (index >= 0) args[index + 1] += " " + text;
    else args.unshift("--rules", text);
  }
  const resumeArgs = [
    ...(launchArguments?.(version, Boolean(team)) ?? []),
    ...commandPath,
    ...(argumentExecution
      ? (teamArguments?.({
          ...argumentExecution,
          cwd: options?.cwd,
          version,
          initial: undefined,
          startupArguments: savedArguments,
          startupShell: shell,
          commandMailboxDirectory: undefined,
          teamFilesDirectory: "",
        }) ?? [])
      : []),
  ];
  const userArguments = (args: readonly string[]) =>
    execution
      ? teamStartupArguments(
          savedArguments,
          shell,
          // Without a role, a repeatable option has no team value to protect.
          team
            ? (managedTeamArguments ?? [])
            : (managedTeamArguments ?? [])
                .filter((option) => option.arity !== "many")
                .map((option) => ({
                  ...option,
                  alsoRemove: option.alsoRemove?.filter(
                    (alias) => alias.arity !== "many",
                  ),
                })),
          args,
        )
      : savedArguments;
  const launchArgs = [...args, ...(options?.arguments ?? [])];
  const hook = channel?.hook === "plugin" ? undefined : channel?.hook;
  return {
    cli,
    ...(officialNotifyMode && { officialNotifyMode }),
    env: {
      ...options?.worktreeEnvironment,
      ...(execution ? teamEnvironment?.(execution) : {}),
      ...launchEnvironment?.(
        execution
          ? {
              ...execution,
              version,
              ...(persistentRules && { instructionFile: "" }),
            }
          : undefined,
        contextFile,
      ),
      ...(activeHooks && text && channel && !persistentRules
        ? {
            IORI_CLI_HOOK_ENV_CONTEXT: text,
            IORI_CLI_HOOK_ENV_CLI: cli.id,
            ...(hook && {
              IORI_CLI_HOOK_ENV_EVENT: hook.event,
              IORI_CLI_HOOK_ENV_FORMAT: hook.format,
            }),
          }
        : {}),
      ...(rulesHook && team
        ? {
            IORI_CLI_HOOK_INSTRUCTION_FILE: team.instructionFile,
            IORI_CLI_HOOK_INSTRUCTION_CLI: cli.id,
            IORI_CLI_HOOK_INSTRUCTION_EVENT: rulesHook.event,
            IORI_CLI_HOOK_INSTRUCTION_FORMAT: rulesHook.format,
            ...(!team.resume && {
              IORI_CLI_HOOK_INSTRUCTION_ONCE: instructionOncePath(
                team.teamFilesDirectory,
              ),
            }),
          }
        : {}),
      ...(!persistentRules && roleViaHook && channel && team?.instructionFile
        ? {
            IORI_CLI_HOOK_INSTRUCTION_FILE: team.instructionFile,
            ...(hook && {
              IORI_CLI_HOOK_INSTRUCTION_CLI: cli.id,
              IORI_CLI_HOOK_INSTRUCTION_EVENT: hook.event,
              IORI_CLI_HOOK_INSTRUCTION_FORMAT: hook.format,
              IORI_CLI_HOOK_INSTRUCTION_ONCE: instructionOncePath(
                team.teamFilesDirectory,
              ),
            }),
          }
        : {}),
    },
    command: await shellCommand(resolved, launchArgs, shell, {
      commandLine: definition.commandLine,
      rawArguments: userArguments(args),
    }),
    // Persist the same CLI expression as before, never resolved Node paths.
    storedCommand: formatShellCommand(
      resolved,
      !team ? resumeArgs : [],
      shell,
      {
        commandLine: definition.commandLine,
        rawArguments: userArguments(resumeArgs),
        stored: true,
      },
    ),
    ...(execution && teamInput?.(execution) !== undefined
      ? { initialInput: teamInput(execution) }
      : {}),
    hooks: activeHooks,
  };
}
