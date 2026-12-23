import { parse, type ParseError } from "jsonc-parser";
import { isV2, models } from "./models.ts";
// Launch/detection definition derived from Orca tui-agent-config.ts.
// Copyright (c) 2026 Lovecast Inc.; MIT license: ../ORCA-LICENSE.txt.
// Official icon provenance: apps/client/third-party/cli-icons/README.md.
import type { CliCode } from "../definitions.ts";
import { hooks } from "./hooks.ts";
import { object } from "../hooks.ts";
import { monitorUsage } from "./usage.ts";
import { prepareSession } from "./session.ts";
import { listOpenCodeSessions } from "./sessions.ts";
// Session extraction and resume argv adapted from Orca agent-session-resume.ts
// and agent-resume-argv.ts; MIT license: ../ORCA-LICENSE.txt.
// The name, command, launch arguments and resume are in definition.json.
function existingConfig(): Record<string, unknown> | undefined {
  const errors: ParseError[] = [];
  const config = parse(process.env.OPENCODE_CONFIG_CONTENT ?? "{}", errors, {
    allowTrailingComma: true,
  });
  return errors.length ? undefined : object(config);
}
export const code: CliCode = {
  id: "opencode",
  worktreeContext: "instructions-file",
  deliversInstructions: true,
  waitForBracketedPaste: true,
  waitForInputCursor: true,
  modelCatalog: models,
  supportsUsage: true,
  usageMonitor: monitorUsage,
  launchEffortForVersion: isV2,
  resumeWithTeamPrompt: isV2,
  prepareSession,
  listSessionsNeedsVersion: true,
  listSessions: listOpenCodeSessions,
  launchArguments: (version) => (isV2(version) ? ["--standalone"] : []),
  teamArguments: (launch, file) => [
    ...file.permission,
    ...(isV2(launch.version) ? [] : file.model),
    ...(isV2(launch.version) ? [] : file.effort),
    ...file.instructionFile,
    ...file.directories,
    ...file.prompt,
  ],
  teamEnvironment: ({ teamFilesDirectory }) => ({
    IORI_TEAM_FILES_DIRECTORY: teamFilesDirectory,
  }),
  launchEnvironment: (launch, contextFile): Record<string, string> => {
    const files = [launch?.instructionFile, contextFile].filter(Boolean);
    const model = isV2(launch?.version) && launch?.candidate.model;
    const effort = launch?.candidate.effort;
    if (!files.length && !model) return {};
    const existing = existingConfig();
    // Keep the CLI's error for an invalid user config on a standalone launch.
    if (!existing && !launch?.instructionFile && !model) return {};
    const config = existing ?? {};
    if (files.length)
      config.instructions = [
        ...(Array.isArray(config.instructions) ? config.instructions : []),
        ...files,
      ];
    if (model) config.model = effort ? `${model}#${effort}` : model;
    return { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) };
  },
  session: (payload) =>
    typeof payload.sessionID === "string" && payload.sessionID.trim()
      ? { id: payload.sessionID }
      : undefined,
  hooks,
};
