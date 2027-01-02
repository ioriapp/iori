import { writeAntigravityTeamRules } from "./team-rules.ts";
import { models } from "./models.ts";
// Launch/detection definition derived from Orca tui-agent-config.ts.
// Copyright (c) 2026 Lovecast Inc.; MIT license: ../ORCA-LICENSE.txt.
// Official icon provenance: apps/client/third-party/cli-icons/README.md.
import type { CliCode } from "../definitions.ts";
import { hooks, isSubagent } from "./hooks.ts";
import { monitorUsage } from "./usage.ts";
// Session extraction and resume argv adapted from Orca agent-session-resume.ts
// and agent-resume-argv.ts; MIT license: ../ORCA-LICENSE.txt.
// The name, command, launch arguments, the first instruction and resume are
// in definition.json.
export const code: CliCode = {
  id: "antigravity",
  teamRules: {
    write: writeAntigravityTeamRules,
    // Antigravity lists rules by path only once they exceed its token budget.
    initialHook: { event: "SessionStart", format: "inject-steps" },
  },
  worktreeContext: { hook: { event: "SessionStart", format: "inject-steps" } },
  // Later team input is pasted once the prompt enables bracketed paste.
  waitForBracketedPaste: true,
  resumeSkipsSessionStart: true,
  deliversInstructions: true,
  launchEnvironment: () => ({
    AGY_CLI_OSC7501: "on",
  }),
  modelCatalog: models,
  supportsUsage: true,
  usageMonitor: monitorUsage,
  session: (payload) =>
    !isSubagent(payload) &&
    typeof payload.conversationId === "string" &&
    payload.conversationId.trim()
      ? { id: payload.conversationId }
      : undefined,
  hooks,
  // Antigravity asks to trust each new folder before it reads input, which
  // would hold a team child in its workspace. The trust is for this launch
  // only; Antigravity's own settings stay as they are.
  teamArguments: (launch, file) => [
    ...file.model,
    ...file.effort,
    ...file.serviceTier,
    ...file.options,
    ...file.permission,
    ...file.directories,
    ...file.instructionFile,
    ...(launch.cwd && launch.trustWorkspace
      ? [
          "--settings",
          JSON.stringify({
            trustedWorkspaces: [
              ...new Set(
                [
                  launch.cwd,
                  launch.commandMailboxDirectory,
                  launch.teamFilesDirectory,
                ].filter((path): path is string => Boolean(path)),
              ),
            ],
          }),
        ]
      : []),
    ...file.prompt,
  ],
};
