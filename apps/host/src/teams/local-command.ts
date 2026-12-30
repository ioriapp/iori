import {
  CommandReceiver,
  commandFailure,
} from "../terminal/daemon/command-receiver.ts";
import {
  parseCommand,
  commandHelp,
  forgeCommandHelp,
  worktreeSetupHelp,
  isTeamCommand,
  type TeamCommand,
} from "./commands.ts";
import { parseForgeCommand, type ForgeCommand } from "../forge-commands.ts";
import type {
  Caller as TeamCaller,
  CommandResult,
  ReceivedCommand,
} from "../terminal/daemon/command-receiver.ts";
export { commandFailure };
export type { CommandResult };
export type Caller = TeamCaller & { parentRouteId?: string };
export function commandKey(caller: Caller) {
  return caller.child ?? caller.parentRouteId ?? caller.conversation;
}
/** A CLI that iori started outside a team, named by its Terminal. */
export type CliCaller = { terminal: string };
/** The CLI that called `iori`. The Host gave it this identity with its route. */
export type CommandCaller = Caller | CliCaller;
export type CommandHandlers = {
  preview?: (
    caller: CommandCaller,
    argv: string[],
    commandSessionId: string,
  ) => Promise<CommandResult>;
  team: (
    caller: Caller,
    command: TeamCommand,
    commandSessionId: string,
  ) => Promise<CommandResult>;
  forge: (
    caller: CommandCaller,
    command: ForgeCommand,
  ) => Promise<CommandResult>;
};
/** Every CLI may read the Forge; only a team's parent and children use the team commands. */
export function executeRawCommand(
  handlers: CommandHandlers,
  caller: CommandCaller,
  input: unknown,
  commandSessionId: string,
): Promise<CommandResult> {
  try {
    // The daemon forwards old argument arrays and enriches only commands
    // with resolved uploads or an explicit read output preference.
    const received = (
      Array.isArray(input) ? { argv: input } : input
    ) as ReceivedCommand;
    const { argv, attachments, jsonRequested } = received;
    if (Array.isArray(argv) && argv[0] === "preview") {
      if (!handlers.preview || !argv.every((arg) => typeof arg === "string"))
        return Promise.resolve({
          ok: false,
          text: "Web Preview is not available.",
        });
      return handlers
        .preview(caller, argv, commandSessionId)
        .catch(commandFailure);
    }
    const team = "conversation" in caller;
    if (Array.isArray(argv) && (!argv.length || argv.includes("--help")))
      return Promise.resolve({
        ok: true,
        text: `${team ? commandHelp : forgeCommandHelp}\n\n${worktreeSetupHelp}`,
      });
    const forge = parseForgeCommand(argv);
    if (forge) return handlers.forge(caller, forge).catch(commandFailure);
    if (!team)
      return Promise.resolve({
        ok: false,
        text:
          Array.isArray(argv) && isTeamCommand(argv[0])
            ? `Only a CLI in an iori team conversation can use iori ${String(argv[0])}.\n${forgeCommandHelp}`
            : forgeCommandHelp,
      });
    return handlers
      .team(
        caller,
        parseCommand(argv, { child: caller.child, attachments, jsonRequested }),
        commandSessionId,
      )
      .catch(commandFailure);
  } catch (error) {
    return Promise.resolve(commandFailure(error));
  }
}
export class LocalTeamCommand extends CommandReceiver {
  constructor(
    execute: (caller: Caller, command: TeamCommand) => Promise<CommandResult>,
  ) {
    super((caller, argv, session) =>
      executeRawCommand(
        {
          team: execute,
          forge: () =>
            Promise.resolve({ ok: false, text: "No Forge in this receiver." }),
        },
        caller,
        argv,
        session,
      ),
    );
  }
}
