import { listClaudeSessions } from "./sessions.ts";
import { sessionContext } from "../worktree-context.ts";
import { monitorUsage } from "./usage.ts";
import { teamCommandPermissions } from "./team-permissions.ts";
import { sessionTokens } from "./session-tokens.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { models } from "./models.ts";
// Launch/detection definition derived from Orca tui-agent-config.ts.
// Copyright (c) 2026 Lovecast Inc.; MIT license: ../ORCA-LICENSE.txt.
// Official icon provenance: apps/client/third-party/cli-icons/README.md.
import type { CliCode, TeamLaunch } from "../definitions.ts";
import { hooks } from "./hooks.ts";
import { object } from "../hooks.ts";
import {
  startupArgumentWords,
  startupArgumentsSet,
} from "../team-startup-arguments.ts";

function inlineSettings({
  startupArguments,
  startupShell,
}: TeamLaunch): Record<string, unknown> {
  if (!startupArguments || !startupShell) return {};
  const words = startupArgumentWords(startupArguments, startupShell) ?? [];
  let value: string | undefined;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!.value;
    if (word === "--") break;
    if (word === "--settings") value = words[i + 1]?.value;
    else if (word.startsWith("--settings="))
      value = word.slice("--settings=".length);
  }
  if (!value) return {};
  try {
    return object(JSON.parse(value));
  } catch {
    // A file path supplies no inline settings to merge.
    return {};
  }
}

function settingsArguments(
  launch: TeamLaunch,
  directoryArguments: readonly string[],
): readonly string[] {
  const {
    candidate,
    commandMailboxDirectory,
    teamFilesDirectory,
    startupArguments,
    startupShell,
  } = launch;
  const directories = [
    ...new Set([
      commandMailboxDirectory || teamFilesDirectory,
      teamFilesDirectory,
    ]),
  ].filter(Boolean);
  const defaultArguments = directories.flatMap((directory) => [
    "--add-dir",
    directory,
  ]);
  const useDirectoriesInSettings =
    directories.length > 0 &&
    directoryArguments.length === defaultArguments.length &&
    directoryArguments.every((arg, index) => arg === defaultArguments[index]);
  const fastMode =
    candidate.serviceTier === "fast"
      ? true
      : candidate.serviceTier === "default"
        ? false
        : undefined;
  if (
    fastMode === undefined &&
    (!useDirectoriesInSettings ||
      (startupArguments &&
        (!startupShell ||
          startupArgumentsSet(startupArguments, startupShell, {
            names: ["--settings"],
          }))))
  )
    return directoryArguments;
  const settings: Record<string, unknown> =
    fastMode === undefined ? {} : { ...inlineSettings(launch), fastMode };
  if (useDirectoriesInSettings) {
    const permissions = object(settings.permissions);
    const existing = permissions.additionalDirectories;
    settings.permissions = {
      ...permissions,
      additionalDirectories: [
        ...new Set([
          ...(Array.isArray(existing) ? existing : []),
          ...directories,
        ]),
      ],
    };
  }
  return [
    "--settings",
    JSON.stringify(settings),
    ...(useDirectoriesInSettings ? [] : directoryArguments),
  ];
}

// Session extraction and resume argv adapted from Orca agent-session-resume.ts
// and agent-resume-argv.ts; MIT license: ../ORCA-LICENSE.txt.
// The name, command, launch arguments and resume are in definition.json.
// Its managedArguments drop the user's --allowedTools and --add-dir: Claude
// Code may merge repeated values there, but that is unconfirmed; keep the
// role's tools and directories authoritative until it is.
export const code: CliCode = {
  id: "claude",
  listSessions: listClaudeSessions,
  worktreeContext: {
    hook: sessionContext,
    role: { names: ["--append-system-prompt-file", "--append-system-prompt"] },
  },
  supportsUsage: true,
  usageMonitor: monitorUsage,
  waitForBracketedPaste: true,
  modelCatalog: models,
  sessionTokens,
  teamCommandDirectory: () =>
    join(
      process.env.CLAUDE_CODE_TMPDIR ??
        (process.platform === "darwin" ? "/tmp" : tmpdir()),
      process.platform === "win32" ? "claude" : `claude-${process.getuid!()}`,
    ),
  observedModel: (payload) =>
    typeof payload.model === "string" ? payload.model : undefined,
  teamArguments: (launch, file) => {
    const { commandDirectory } = launch;
    return [
      ...file.model,
      ...file.effort,
      ...file.permission,
      ...file.instructionFile,
      ...(commandDirectory
        ? [
            "--allowedTools",
            ...teamCommandPermissions(
              commandDirectory,
              process.platform === "win32",
            ),
          ]
        : []),
      ...settingsArguments(launch, file.directories),
      // Variadic options must end before a prompt; resume flags remain options.
      ...file.prompt,
    ];
  },
  session: (payload) =>
    typeof payload.session_id === "string" && payload.session_id.trim()
      ? {
          id: payload.session_id,
          ...(typeof payload.transcript_path === "string"
            ? { file: payload.transcript_path }
            : {}),
        }
      : undefined,
  hooks,
};
