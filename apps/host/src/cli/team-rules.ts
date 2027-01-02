import { join } from "node:path";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import type { TeamLaunch } from "./definition-builder.ts";

export interface TeamRules {
  write: (directory: string, text: string) => Promise<void>;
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
