import * as v from "valibot";
import { schema, identifier, integer, pathSchema } from "./primitives.ts";
import {
  fail,
  record,
  readable,
  nonEmptyString,
  string,
  hostPath,
  boolean,
  readableItems,
  nonNegativeInteger,
  type ValueSchema,
} from "./primitives.ts";
import {
  pendingNotificationKinds,
  type TerminalState,
  type TerminalSize,
  type TeamPlanSummary,
  type TerminalSummary,
  type TerminalShell,
  type TerminalWindowsPty,
  type TerminalListResult,
  type TerminalFinalScreenResult,
  type TerminalCreatedResult,
  type TerminalClosedResult,
  type TerminalCloseAllResult,
  type TerminalDefaultShellResult,
  type TerminalModes,
  type TerminalMouseTrackingMode,
  type TerminalOscLinkRange,
  type TerminalSnapshot,
  type TerminalServerMessage,
} from "./terminal.ts";
import {
  type CliSummary,
  parseCliUsage,
  parseCliStatus,
  parseCliUsageSourceInfo,
  parseUsageMappingRules,
  type CliListResult,
  isExternalSessionId,
  type CliSessionsListResult,
} from "./cli.ts";
import {
  parseCliSimpleDefinition,
  type CliSupport,
  CLI_FEATURES,
  type CliDefinitionFailure,
  type CliDefinitionReason,
} from "./cli-definitions.ts";
import { candidate } from "./teams.ts";

const pendingNotifications = schema(
  v.object({
    items: v.array(
      v.object({
        id: identifier,
        kind: v.picklist(pendingNotificationKinds),
        roleName: v.optional(v.string()),
        title: v.optional(v.string()),
        createdAt: integer(0),
      }),
    ),
    canSendNow: v.boolean(),
  }),
);
const candidateSchema = schema(candidate);
const displayNumberSchema = schema(integer(1));

export const parseCliSessionsListResult: (
  value: unknown,
) => CliSessionsListResult = schema(
  v.object({
    supported: v.boolean(),
    failed: v.optional(v.boolean()),
    sessions: v.array(
      v.object({
        cliId: identifier,
        cliName: identifier,
        sessionId: v.pipe(
          v.string(),
          v.check((value) => isExternalSessionId(value)),
        ),
        cwd: pathSchema,
        updatedAt: v.pipe(v.number(), v.finite()),
        title: v.optional(v.string()),
        branch: v.optional(v.string()),
        openTerminalId: v.optional(identifier),
        resumePending: v.optional(v.boolean()),
      }),
    ),
  }),
).parse;

function terminalDimension(value: unknown, field: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 65_535
  ) {
    return fail(`${field} must be an integer from 1 to 65535`);
  }
  return value;
}

function terminalState(value: unknown): TerminalState | undefined {
  if (value === "running" || value === "exited" || value === "error") {
    return value;
  }
  return undefined;
}

function parseTerminalSize(value: unknown, field: string): TerminalSize {
  const input = record(value);
  return {
    cols: terminalDimension(input.cols, `${field}.cols`),
    rows: terminalDimension(input.rows, `${field}.rows`),
  };
}

function parseCliSummary(value: unknown): CliSummary {
  const input = record(value);
  const usage = parseCliUsage(input.usage);
  const defaultUsageMappings = Array.isArray(input.defaultUsageMappings)
    ? parseUsageMappingRules(input.defaultUsageMappings)
    : undefined;
  const usageMappings = Array.isArray(input.usageMappings)
    ? parseUsageMappingRules(input.usageMappings)
    : undefined;
  const usageGroups = Array.isArray(input.usageGroups)
    ? input.usageGroups.filter(
        (group): group is string => typeof group === "string",
      )
    : undefined;
  const icon = readable(record, input.icon);
  const support = parseCliSupport(input.support);
  const simple = readable(parseCliSimpleDefinition, input.simple);
  const files = Array.isArray(input.files)
    ? input.files.flatMap((value): import("./cli.ts").CliDefinitionFile[] => {
        const item = readable(record, value);
        return typeof item?.name === "string" &&
          item.name.length > 0 &&
          (item.kind === "usage" ||
            item.kind === "tokens" ||
            item.kind === "plugin")
          ? [{ name: item.name, kind: item.kind }]
          : [];
      })
    : undefined;
  return {
    id: nonEmptyString(input.id, "cli.id"),
    name: nonEmptyString(input.name, "cli.name"),
    ...(typeof input.hidden === "boolean" ? { hidden: input.hidden } : {}),
    ...(typeof icon?.light === "string"
      ? {
          icon: {
            light: icon.light,
            ...(icon.source === "host" ? { source: "host" as const } : {}),
            ...(typeof icon.dark === "string" ? { dark: icon.dark } : {}),
          },
        }
      : {}),
    ...(typeof input.version === "string" && input.version
      ? { version: input.version }
      : {}),
    ...(typeof input.supportsUsage === "boolean"
      ? { supportsUsage: input.supportsUsage }
      : {}),
    ...(typeof input.launchEffort === "boolean"
      ? { launchEffort: input.launchEffort }
      : {}),
    ...(usage ? { usage } : {}),
    ...(defaultUsageMappings ? { defaultUsageMappings } : {}),
    ...(usageMappings ? { usageMappings } : {}),
    ...(usageGroups ? { usageGroups } : {}),
    ...(typeof input.usageNamedGroupsOnly === "boolean"
      ? { usageNamedGroupsOnly: input.usageNamedGroupsOnly }
      : {}),
    ...(typeof input.startupArguments === "string"
      ? { startupArguments: input.startupArguments }
      : {}),
    ...(input.source === "official" ||
    input.source === "bundled" ||
    input.source === "user" ||
    input.source === "override"
      ? { source: input.source }
      : {}),
    ...(input.missing === true ? { missing: true } : {}),
    ...(input.customIcon === true ? { customIcon: true } : {}),
    ...(support ? { support } : {}),
    ...(typeof input.definition === "string"
      ? { definition: input.definition }
      : {}),
    ...(simple ? { simple } : {}),
    ...(files ? { files } : {}),
  };
}
const supportValues: CliSupport[] = ["available", "unavailable", "undefined"];
function parseCliSupport(value: unknown): CliSummary["support"] {
  const input = readable(record, value);
  if (!input) return undefined;
  const entries = CLI_FEATURES.map(
    (feature) => [feature, input[feature]] as const,
  );
  return entries.every(([, support]) =>
    supportValues.includes(support as CliSupport),
  )
    ? (Object.fromEntries(entries) as CliSummary["support"])
    : undefined;
}
function parseCliDefinitionFailure(value: unknown): CliDefinitionFailure {
  const input = record(value);
  return {
    folder: nonEmptyString(input.folder, "folder"),
    reason: record(input.reason) as CliDefinitionReason,
    definition: string(input.definition, "definition"),
  };
}
function parseCapacityWaitingReason(
  value: unknown,
): import("./teams.ts").CapacityWaitingReason | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (
    input.scope !== "role" &&
    input.scope !== "cli" &&
    input.scope !== "usage" &&
    input.scope !== "provider" &&
    input.scope !== "model"
  )
    return undefined;
  if (
    typeof input.used !== "number" ||
    !Number.isSafeInteger(input.used) ||
    input.used < 0 ||
    typeof input.limit !== "string" ||
    input.limit.length === 0
  )
    return undefined;
  if (
    (input.cli !== undefined && typeof input.cli !== "string") ||
    (input.cliName !== undefined && typeof input.cliName !== "string") ||
    (input.name !== undefined && typeof input.name !== "string")
  )
    return undefined;
  return {
    scope: input.scope,
    ...(typeof input.cli === "string" ? { cli: input.cli } : {}),
    ...(typeof input.cliName === "string" ? { cliName: input.cliName } : {}),
    ...(typeof input.name === "string" ? { name: input.name } : {}),
    used: input.used,
    limit: input.limit,
  };
}
export function parseChildSummary(
  value: unknown,
): import("./teams.ts").ChildSummary {
  const input = record(value);
  const state = input.state;
  if (
    state !== "waiting" &&
    state !== "starting" &&
    state !== "running" &&
    state !== "reported" &&
    state !== "question" &&
    state !== "stopped" &&
    state !== "failed" &&
    state !== "finished"
  )
    return fail("invalid child state");
  if (
    input.waiting !== undefined &&
    input.waiting !== "capacity" &&
    input.waiting !== "candidates"
  )
    return fail("invalid child waiting reason");
  if (
    input.stoppedBy !== undefined &&
    input.stoppedBy !== "parent" &&
    input.stoppedBy !== "user" &&
    input.stoppedBy !== "host_restart" &&
    input.stoppedBy !== "parent_exit"
  )
    return fail("invalid child stop reason");
  if (
    input.decision !== undefined &&
    input.decision !== "accept" &&
    input.decision !== "reject"
  )
    return fail("invalid child decision");
  const optionalNumber = (field: string) => {
    const value = input[field];
    if (value === undefined) return {};
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      return fail(`invalid child ${field}`);
    return { [field]: value };
  };
  const optionalText = (field: string) =>
    input[field] === undefined
      ? {}
      : { [field]: string(input[field], `child.${field}`) };
  const cliStatus = parseCliStatus(input.cliStatus);
  const capacityReasons = Array.isArray(input.capacityReasons)
    ? input.capacityReasons.flatMap((item) => {
        const reason = parseCapacityWaitingReason(item);
        return reason ? [reason] : [];
      })
    : undefined;
  return {
    id: nonEmptyString(input.id, "child.id"),
    createdAt: nonNegativeInteger(input.createdAt, "child.createdAt"),
    conversation: nonEmptyString(input.conversation, "child.conversation"),
    parentTerminalId: nonEmptyString(
      input.parentTerminalId,
      "child.parentTerminalId",
    ),
    parentCwd: hostPath(input.parentCwd, "child.parentCwd"),
    teamId: nonEmptyString(input.teamId, "child.teamId"),
    role: string(input.role, "child.role"),
    title: string(input.title, "child.title"),
    state,
    ...optionalText("terminalId"),
    ...(input.finalScreenAvailable === undefined
      ? {}
      : {
          finalScreenAvailable: boolean(
            input.finalScreenAvailable,
            "child.finalScreenAvailable",
          ),
        }),
    ...(input.createdWorktree === undefined
      ? {}
      : {
          createdWorktree: boolean(
            input.createdWorktree,
            "child.createdWorktree",
          ),
        }),
    ...(input.worktreeRemoved === undefined
      ? {}
      : {
          worktreeRemoved: boolean(
            input.worktreeRemoved,
            "child.worktreeRemoved",
          ),
        }),
    ...optionalText("repositoryName"),
    ...optionalText("branch"),
    ...(input.cwd === undefined
      ? {}
      : { cwd: hostPath(input.cwd, "child.cwd") }),
    ...(input.cli === undefined
      ? {}
      : { cli: readable(parseCliSummary, input.cli) }),
    ...(cliStatus ? { cliStatus } : {}),
    ...optionalText("model"),
    ...optionalText("reason"),
    ...optionalText("failure"),
    ...optionalNumber("startedAt"),
    ...optionalNumber("elapsedMs"),
    ...(input.waiting === undefined ? {} : { waiting: input.waiting }),
    ...(capacityReasons ? { capacityReasons } : {}),
    ...(input.stoppedBy === undefined ? {} : { stoppedBy: input.stoppedBy }),
    ...(input.decision === undefined ? {} : { decision: input.decision }),
    ...(input.notified === undefined
      ? {}
      : {
          notified:
            typeof input.notified === "boolean"
              ? input.notified
              : fail("invalid child.notified"),
        }),
  };
}
export function parseChildrenResult(value: unknown): {
  children: import("./teams.ts").ChildSummary[];
} {
  const input = record(value);
  if (!Array.isArray(input.children)) return fail("children must be an array");
  return { children: readableItems(parseChildSummary, input.children) };
}
export function parseCliListResult(value: unknown): CliListResult {
  const input = record(value);
  if (!Array.isArray(input.clis)) return fail("clis must be an array");
  const usageSources = Array.isArray(input.usageSources)
    ? input.usageSources.flatMap((value) => {
        const source = readable(parseCliUsageSourceInfo, value);
        return source ? [source] : [];
      })
    : undefined;
  return {
    ...(typeof input.shell === "string" ? { shell: input.shell } : {}),
    ...(input.orderable === true ? { orderable: true as const } : {}),
    clis: readableItems(parseCliSummary, input.clis).map((cli) => ({
      ...cli,
      hidden: cli.hidden === true,
    })),
    ...(typeof input.lastUsedId === "string"
      ? { lastUsedId: input.lastUsedId }
      : {}),
    ...(Array.isArray(input.failed)
      ? { failed: readableItems(parseCliDefinitionFailure, input.failed) }
      : {}),
    ...(usageSources ? { usageSources } : {}),
  };
}
export function cliStartupArguments(value: unknown): string {
  const text = string(value, "arguments");
  if (text.length > 4096 || /[\u0000-\u001f\u007f]/u.test(text))
    return fail("arguments is invalid");
  return text;
}

function parseSetupState(
  value: unknown,
): NonNullable<TerminalSummary["setup"]> {
  const input = record(value);
  if (input.state !== "running" && input.state !== "failed")
    return fail("Unsupported setup state");
  if (
    input.exitCode !== undefined &&
    (typeof input.exitCode !== "number" ||
      !Number.isSafeInteger(input.exitCode))
  )
    return fail("Invalid setup exit code");
  return {
    state: input.state,
    ...(input.exitCode === undefined
      ? {}
      : { exitCode: input.exitCode as number }),
  };
}

function parseTeamPlan(value: unknown): TeamPlanSummary | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (
    typeof input.completed !== "number" ||
    !Number.isSafeInteger(input.completed) ||
    input.completed < 0 ||
    typeof input.total !== "number" ||
    !Number.isSafeInteger(input.total) ||
    input.total < 0
  )
    return undefined;
  const activeTask =
    typeof input.activeTask === "string" ? input.activeTask.trim() : "";
  return {
    completed: input.completed,
    total: input.total,
    ...(activeTask ? { activeTask } : {}),
  };
}

function parseRunCommand(
  value: unknown,
): NonNullable<TerminalSummary["runCommand"]> {
  const input = record(value);
  if (input.state !== "running" && input.state !== "exited")
    return fail("Invalid command state");
  if (
    input.exitCode !== undefined &&
    (typeof input.exitCode !== "number" ||
      !Number.isSafeInteger(input.exitCode))
  )
    return fail("Invalid exit code");
  return {
    commandId: nonEmptyString(input.commandId, "commandId"),
    name: string(input.name, "name"),
    command: string(input.command, "command"),
    state: input.state,
    ...(input.exitCode === undefined ? {} : { exitCode: input.exitCode }),
  };
}
export function parseTerminalSummary(value: unknown): TerminalSummary {
  const input = record(value);
  const cliStatus =
    input.cliStatus === undefined ? undefined : parseCliStatus(input.cliStatus);
  const teamPlan =
    input.teamPlan === undefined
      ? undefined
      : readable(parseTeamPlan, input.teamPlan);
  return {
    id: nonEmptyString(input.id, "terminal.id"),
    ...(input.displayNumber === undefined
      ? {}
      : { displayNumber: displayNumberSchema.parse(input.displayNumber) }),
    createdAt: nonNegativeInteger(input.createdAt, "terminal.createdAt"),
    ...(typeof input.lastUserInputAt === "number" &&
    Number.isSafeInteger(input.lastUserInputAt) &&
    input.lastUserInputAt >= 0
      ? { lastUserInputAt: input.lastUserInputAt }
      : {}),
    shell: nonEmptyString(input.shell, "terminal.shell"),
    cwd: nonEmptyString(input.cwd, "terminal.cwd"),
    ...(typeof input.worktreePath === "string"
      ? { worktreePath: input.worktreePath }
      : {}),
    ...(input.cwdFromShell === true ? { cwdFromShell: true } : {}),
    title: string(input.title, "terminal.title"),
    ...(input.cli === undefined
      ? {}
      : { cli: readable(parseCliSummary, input.cli) }),
    ...(cliStatus ? { cliStatus } : {}),
    ...(input.pendingNotifications === undefined
      ? {}
      : {
          pendingNotifications: pendingNotifications.parse(
            input.pendingNotifications,
          ),
        }),
    ...(input.runCommand === undefined
      ? {}
      : { runCommand: parseRunCommand(input.runCommand) }),
    ...(input.setup === undefined
      ? {}
      : { setup: parseSetupState(input.setup) }),
    state: terminalState(input.state),
    ...(input.exitCode === null ||
    (typeof input.exitCode === "number" && Number.isSafeInteger(input.exitCode))
      ? { exitCode: input.exitCode }
      : {}),
    cols: terminalDimension(input.cols, "terminal.cols"),
    rows: terminalDimension(input.rows, "terminal.rows"),
    lastDesktopSize: parseTerminalSize(
      input.lastDesktopSize,
      "terminal.lastDesktopSize",
    ),
    ...(typeof input.teamConversation === "string"
      ? { teamConversation: input.teamConversation }
      : {}),
    ...(typeof input.teamConversationStartedAt === "number" &&
    Number.isSafeInteger(input.teamConversationStartedAt) &&
    input.teamConversationStartedAt >= 0
      ? { teamConversationStartedAt: input.teamConversationStartedAt }
      : {}),
    ...(typeof input.previousParentTerminalId === "string" &&
    input.previousParentTerminalId
      ? { previousParentTerminalId: input.previousParentTerminalId }
      : {}),
    ...(typeof input.teamPreviousParent === "boolean"
      ? { teamPreviousParent: input.teamPreviousParent }
      : {}),
    ...(input.teamParentCandidate === undefined
      ? {}
      : {
          teamParentCandidate: readable(
            candidateSchema.parse,
            input.teamParentCandidate,
          ),
        }),
    ...(typeof input.teamName === "string" && input.teamName
      ? { teamName: input.teamName }
      : {}),
    ...(typeof input.teamGoal === "string" && input.teamGoal
      ? { teamGoal: input.teamGoal }
      : {}),
    ...(teamPlan ? { teamPlan } : {}),
    ...(typeof input.teamChild === "string" && input.teamChild
      ? { teamChild: input.teamChild }
      : {}),
    ...(input.cliResumeReason === "exit"
      ? { cliResumeReason: "exit" as const }
      : {}),
    ...(input.cliResumePending === true ? { cliResumePending: true } : {}),
    ...(input.restartPending === true ? { restartPending: true } : {}),
  };
}

function parseTerminalShell(value: unknown): TerminalShell {
  const input = record(value);
  return {
    id: nonEmptyString(input.id, "shell.id"),
    label: nonEmptyString(input.label, "shell.label"),
  };
}

function parseTerminalWindowsPty(value: unknown): TerminalWindowsPty {
  const input = record(value);
  if (input.backend !== "conpty" && input.backend !== "winpty") {
    return fail("windowsPty.backend is unsupported");
  }
  return {
    backend: input.backend,
    ...(typeof input.buildNumber === "number" &&
    Number.isSafeInteger(input.buildNumber) &&
    input.buildNumber > 0
      ? { buildNumber: input.buildNumber }
      : {}),
  };
}

export function parseTerminalListResult(value: unknown): TerminalListResult {
  const input = record(value);
  if (!Array.isArray(input.terminals))
    return fail("terminals must be an array");
  if (!Array.isArray(input.shells)) return fail("shells must be an array");
  return {
    terminals: readableItems(parseTerminalSummary, input.terminals),
    shells: readableItems(parseTerminalShell, input.shells),
    defaultShell: nonEmptyString(input.defaultShell, "defaultShell"),
    homeDirectory: nonEmptyString(input.homeDirectory, "homeDirectory"),
    ...(input.windowsPty === undefined
      ? {}
      : { windowsPty: readable(parseTerminalWindowsPty, input.windowsPty) }),
  };
}

export function parseTerminalCreatedResult(
  value: unknown,
): TerminalCreatedResult {
  const input = record(value);
  return { terminal: parseTerminalSummary(input.terminal) };
}

const closeWorking = v.object({
  id: identifier,
  name: v.string(),
  state: v.picklist(["running", "approval", "question"]),
  command: v.optional(identifier),
});
const closeTeam = v.object({
  isTeamParent: v.optional(v.boolean()),
  workingChildren: v.optional(v.array(closeWorking)),
});
const parseCloseTeam = schema(closeTeam).parse;

export function parseTerminalClosedResult(
  value: unknown,
): TerminalClosedResult {
  const input = record(value);
  return {
    terminalId: nonEmptyString(input.terminalId, "terminalId"),
    ...parseCloseTeam(input),
    ...(input.command === undefined
      ? {}
      : { command: nonEmptyString(input.command, "command") }),
    ...(input.confirmationRequired === true
      ? { confirmationRequired: true }
      : {}),
  };
}

const closeItem = v.object({
  ...closeWorking.entries,
  ...closeTeam.entries,
  displayNumber: v.optional(integer(1)),
  state: v.optional(closeWorking.entries.state),
  subtitle: v.optional(v.string()),
  worktreePath: pathSchema,
  createdAt: integer(0),
});

export const parseTerminalCloseAllResult: (
  value: unknown,
) => TerminalCloseAllResult = schema(
  v.pipe(
    v.object({
      closedIds: v.array(identifier),
      failedIds: v.array(identifier),
      totalCount: integer(0),
      confirmationRequired: v.optional(v.boolean()),
      working: v.optional(v.array(closeWorking)),
      items: v.optional(v.array(closeItem)),
    }),
    v.transform(({ confirmationRequired, ...rest }) => ({
      ...rest,
      ...(confirmationRequired ? { confirmationRequired: true } : {}),
    })),
  ),
).parse;

export function parseTerminalDefaultShellResult(
  value: unknown,
): TerminalDefaultShellResult {
  const input = record(value);
  return { shell: nonEmptyString(input.shell, "shell") };
}

function parseTerminalModes(value: unknown): TerminalModes {
  const input = record(value);
  const trackingMode = input.mouseTrackingMode;
  return {
    bracketedPaste: input.bracketedPaste === true,
    mouseTracking: input.mouseTracking === true,
    ...(["none", "x10", "vt200", "drag", "any"].includes(String(trackingMode))
      ? { mouseTrackingMode: trackingMode as TerminalMouseTrackingMode }
      : {}),
    sgrMouseMode: input.sgrMouseMode === true,
    sgrMousePixelsMode: input.sgrMousePixelsMode === true,
    applicationCursor: input.applicationCursor === true,
    alternateScreen: input.alternateScreen === true,
    kittyKeyboardFlags:
      typeof input.kittyKeyboardFlags === "number" &&
      Number.isSafeInteger(input.kittyKeyboardFlags)
        ? input.kittyKeyboardFlags
        : 0,
  };
}

function parseTerminalOscLinkRange(value: unknown): TerminalOscLinkRange {
  const input = record(value);
  return {
    row: nonNegativeInteger(input.row, "oscLink.row"),
    startCol: nonNegativeInteger(input.startCol, "oscLink.startCol"),
    endCol: nonNegativeInteger(input.endCol, "oscLink.endCol"),
    uri: nonEmptyString(input.uri, "oscLink.uri"),
  };
}

function parseScreenContent(input: Record<string, unknown>): TerminalSnapshot {
  const snapshot: TerminalSnapshot = {
    snapshotAnsi: string(input.snapshotAnsi, "snapshotAnsi"),
    scrollbackAnsi: string(input.scrollbackAnsi, "scrollbackAnsi"),
    rehydrateSequences: string(input.rehydrateSequences, "rehydrateSequences"),
    modes: parseTerminalModes(input.modes),
    cols: terminalDimension(input.cols, "snapshot.cols"),
    rows: terminalDimension(input.rows, "snapshot.rows"),
    ...(typeof input.frameRestoreAnsi === "string"
      ? { frameRestoreAnsi: input.frameRestoreAnsi }
      : {}),
    ...(typeof input.pendingEscapeTailAnsi === "string"
      ? { pendingEscapeTailAnsi: input.pendingEscapeTailAnsi }
      : {}),
  };
  if (Array.isArray(input.oscLinks)) {
    snapshot.oscLinks = readableItems(
      parseTerminalOscLinkRange,
      input.oscLinks,
    );
  }
  return snapshot;
}

export function parseTerminalSnapshot(value: unknown): TerminalSnapshot {
  const input = record(value);
  const snapshot = parseScreenContent(input);
  if (input.scrollbackTruncated === true) snapshot.scrollbackTruncated = true;
  return snapshot;
}

export function parseTerminalFinalScreenResult(
  value: unknown,
): TerminalFinalScreenResult {
  const input = record(value);
  return {
    ...parseScreenContent(input),
    terminalId: nonEmptyString(input.terminalId, "terminalId"),
    title: string(input.title, "title"),
    ...(input.cliId === undefined
      ? {}
      : { cliId: string(input.cliId, "cliId") }),
    ...(input.cliName === undefined
      ? {}
      : { cliName: string(input.cliName, "cliName") }),
    ...(input.truncated === undefined
      ? {}
      : { truncated: boolean(input.truncated, "truncated") }),
    ...(input.windowsPty === undefined
      ? {}
      : { windowsPty: readable(parseTerminalWindowsPty, input.windowsPty) }),
  };
}

function parseTerminalServerMessage(
  value: unknown,
): TerminalServerMessage | undefined {
  const input = record(value);
  switch (input.kind) {
    case "terminal.snapshot":
      return {
        kind: "terminal.snapshot",
        terminal: parseTerminalSummary(input.terminal),
        snapshot: parseTerminalSnapshot(input.snapshot),
        sequence: typeof input.sequence === "number" ? input.sequence : 0,
        // No view has claimed a restarted PTY yet; Host represents that as "".
        sizeOwnerViewId: string(input.sizeOwnerViewId, "sizeOwnerViewId"),
        ...(input.submitResult === true ? { submitResult: true } : {}),
      };
    case "terminal.submitted":
      return {
        kind: "terminal.submitted",
        id: nonEmptyString(input.id, "id"),
        success: boolean(input.success, "success"),
      };
    case "terminal.output":
      return {
        kind: "terminal.output",
        data: string(input.data, "data"),
        sequence: typeof input.sequence === "number" ? input.sequence : 0,
      };
    case "terminal.size":
      return {
        kind: "terminal.size",
        cols: terminalDimension(input.cols, "cols"),
        rows: terminalDimension(input.rows, "rows"),
        lastDesktopSize: parseTerminalSize(
          input.lastDesktopSize,
          "lastDesktopSize",
        ),
        sizeOwnerViewId: string(input.sizeOwnerViewId, "sizeOwnerViewId"),
      };
    case "terminal.exit":
      return {
        kind: "terminal.exit",
        code: typeof input.code === "number" ? input.code : null,
        signal: typeof input.signal === "number" ? input.signal : null,
      };
    case "terminal.error":
      return {
        kind: "terminal.error",
        message: nonEmptyString(input.message, "message"),
      };
    default:
      return undefined;
  }
}

export const terminalServerMessageSchema: ValueSchema<
  TerminalServerMessage | undefined
> = {
  parse: parseTerminalServerMessage,
};
