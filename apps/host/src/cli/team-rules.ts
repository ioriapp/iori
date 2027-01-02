import { join } from "node:path";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import type { CliDefinition, TeamLaunch } from "./definition-builder.ts";
import type { ContextHook } from "./worktree-context.ts";

export interface TeamRules {
  write: (directory: string, text: string) => Promise<void>;
  /** Also delivers the role through this hook on a new launch. */
  initialHook?: ContextHook;
  resumeHook?: ContextHook;
}

export function teamRequestPrompt(
  definition: CliDefinition | undefined,
  instruction: string,
  request: string,
) {
  return definition?.teamRules
    ? `Read ${request} and follow its instructions.`
    : `Read ${instruction} and follow its instructions. Then read ${request} and follow its instructions.`;
}

export function writeAgentsFile(directory: string, text: string) {
  return writeFileAtomic(join(directory, "AGENTS.md"), text);
}

export async function writeTeamRules(
  rules: TeamRules,
  team: TeamLaunch,
  context?: string,
) {
  const text = [team.instructions, context].filter(Boolean).join("\n\n");
  await rules.write(team.teamFilesDirectory, text);
}
