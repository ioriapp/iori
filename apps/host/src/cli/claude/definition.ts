import { listClaudeSessions, readClaudeSessionTitle } from "./sessions.ts";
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
import { startupArgumentWords } from "../team-startup-arguments.ts";

function supportsFileChangedRewake(version?: string): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\s|$)/u.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major !== 2) return major > 2;
  if (minor !== 1) return minor > 1;
  return Number(match[3]) >= 83;
}

function roleFastMode({ candidate }: TeamLaunch) {
  if (candidate.serviceTier === "fast") return true;
  if (candidate.serviceTier === "default") return false;
  return undefined;
}

// undefined: no --settings. null: a file path or other non-mergeable value.
function inlineSettings({
  startupArguments,
  startupShell,
}: TeamLaunch): Record<string, unknown> | null | undefined {
  if (!startupArguments) return undefined;
  if (!startupShell) return null;
  const words = startupArgumentWords(startupArguments, startupShell);
  if (!words) return null;
  let value: string | undefined;
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!.value;
    if (word === "--") break;
    if (word === "--settings") value = words[i + 1]?.value ?? "";
    else if (word.startsWith("--settings="))
      value = word.slice("--settings=".length);
  }
  if (value === undefined) return undefined;
  if (!value.trimStart().startsWith("{")) return null;
  try {
    return object(JSON.parse(value));
  } catch {
    return null;
  }
}

function settingsArguments(
  launch: TeamLaunch,
  directoryArguments: readonly string[],
): readonly string[] {
  const { commandMailboxDirectory, teamFilesDirectory } = launch;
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
  const fastMode = roleFastMode(launch);
  const notify = launch.isParent && launch.notifyHookCommand;
  const inline = inlineSettings(launch);
  if (fastMode === undefined) {
    if (inline === null) return directoryArguments;
    if (!notify && (!useDirectoriesInSettings || inline !== undefined))
      return directoryArguments;
  }
  const settings = inline ?? {};
  if (fastMode !== undefined) settings.fastMode = fastMode;
  if (notify) {
    const hooks = object(settings.hooks);
    const existing = hooks.FileChanged;
    hooks.FileChanged = [
      ...(Array.isArray(existing) ? existing : []),
      {
        hooks: [
          { type: "command", command: notify, asyncRewake: true, timeout: 30 },
        ],
      },
    ];
    settings.hooks = hooks;
  }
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
  // With an explicit speed, role settings already replace a file path.
  // Otherwise keep the user's file and don't register a watcher without a hook.
  officialTeamNotify(version, launch) {
    if (!supportsFileChangedRewake(version)) return undefined;
    if (
      launch &&
      roleFastMode(launch) === undefined &&
      inlineSettings(launch) === null
    )
      return undefined;
    return "claude-file-changed";
  },
  listSessions: listClaudeSessions,
  sessionTitle: ({ session, cwd }) => readClaudeSessionTitle(session, cwd),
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
      ...file.options,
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
