import * as v from "valibot";
import {
  schema,
  record,
  method,
  hostResult,
  emptyParams,
  identifier,
  integer,
  decoded,
  hasMethod,
  paramsOf,
  type ResultSchemas,
  type Params,
  type Results,
} from "./primitives.ts";
import {
  parseChildrenResult,
  parseTerminalSummary,
} from "./terminal-values.ts";
import type { Automation } from "./automations.ts";
import {
  candidate,
  teamDefinition,
  teamSettingsUpdate,
  type CliModels,
  type TeamHistorySummary,
  type TeamRecord,
  type TeamList,
  type TeamSettings,
  type TeamVersionListResult,
  type TeamVersionReadResult,
} from "./teams.ts";
import type {
  BoardData,
  BoardSummary,
  RecordsData,
  TaskAttachmentImageData,
  TaskContentData,
  TaskContentSearchData,
  TaskEventsData,
  TaskHistoryData,
} from "./board.ts";
import type {
  TeamStorageInfo,
  TeamStorageDeletePreview,
  TeamStorageDeleteResult,
  TeamStorageRetentionResult,
} from "./team-storage.ts";

const handoffResult = v.object({
  conversationId: identifier,
  previousTerminalId: identifier,
  terminal: decoded(parseTerminalSummary),
  previousScreenAvailable: v.boolean(),
});
export type TeamHandoffResult = v.InferOutput<typeof handoffResult>;

export type TeamModelReplaceConflict =
  | { kind: "team"; teamId: string; conflict: "changed"; current: TeamRecord }
  | { kind: "team"; teamId: string; conflict: "deleted" }
  | {
      kind: "automation";
      automationId: string;
      conflict: "changed" | "deleted";
    };

export type TeamModelReplaceResult =
  | { teams: TeamRecord[]; automations: Automation[]; settings?: TeamSettings }
  | { conflicts: TeamModelReplaceConflict[] };

const includeHistory = v.optional(v.boolean());
const modelRef = v.object({
  cli: identifier,
  cliName: v.optional(v.string()),
  model: v.string(),
});
const replaceModel = v.pipe(
  v.object({
    includeHistory,
    from: modelRef,
    to: modelRef,
    teams: v.pipe(
      v.array(
        v.object({
          teamId: identifier,
          definition: teamDefinition,
          baseVersion: integer(1),
          replacedCount: integer(1),
        }),
      ),
      v.check(
        (items) =>
          new Set(items.map((item) => item.teamId)).size === items.length,
      ),
    ),
    automations: v.optional(
      v.pipe(
        v.array(
          v.object({
            id: identifier,
            expectedCli: identifier,
            expectedModel: v.string(),
            expectedVersion: v.optional(integer(1)),
            candidate,
          }),
        ),
        v.check(
          (items) =>
            new Set(items.map((item) => item.id)).size === items.length,
        ),
      ),
    ),
    limitCopy: v.optional(
      v.object({
        cli: identifier,
        model: identifier,
        limit: v.pipe(v.string(), v.regex(/^[1-9][0-9]*$/u)),
      }),
    ),
  }),
  v.check(
    ({ teams, automations, limitCopy }) =>
      teams.length > 0 ||
      (automations?.length ?? 0) > 0 ||
      limitCopy !== undefined,
  ),
);

const boardFilter = v.pipe(
  v.object({
    startAt: v.optional(v.pipe(v.number(), v.finite())),
    endAt: v.optional(v.pipe(v.number(), v.finite())),
    days: v.optional(v.picklist([7, 30, 90])),
    version: v.optional(integer(1)),
    difficulty: v.optional(v.picklist(["high", "medium", "low"])),
    teamId: v.optional(identifier),
  }),
  v.check(
    ({ startAt, endAt }) =>
      startAt === undefined || endAt === undefined || startAt <= endAt,
  ),
);

const taskContentTarget = {
  taskId: identifier,
  eventId: identifier,
  attachmentId: v.optional(identifier),
  section: v.optional(v.picklist(["body", "quoted"])),
};
const taskContent = v.pipe(
  v.object({
    ...taskContentTarget,
    startLine: v.optional(integer(1)),
    endLine: v.optional(integer(1)),
  }),
  v.check(
    ({ startLine, endLine }) =>
      startLine === undefined || endLine === undefined || startLine <= endLine,
  ),
);
const storageDays = v.picklist([30, 90]);
const retentionDays = v.nullable(storageDays);
const storageDeleteFilter = {
  olderThanDays: v.optional(storageDays),
  includeLegacyRevisions: v.optional(v.boolean()),
};

const teamSource = schema(
  v.pipe(
    v.object({
      includeHistory,
      template: v.optional(identifier),
      sourceId: v.optional(identifier),
      definition: v.optional(teamDefinition),
      language: v.optional(v.picklist(["en", "ja"])),
      parent: v.optional(candidate),
      name: v.optional(identifier),
    }),
    v.check(
      (input) =>
        [input.template, input.sourceId, input.definition].filter(
          (x) => x !== undefined,
        ).length === 1 &&
        (input.template === undefined || input.language !== undefined),
    ),
  ),
);
const createTeam = decoded((value) => {
  const { language, parent, ...source } = record(value);
  // Only the template source consumes a language and an optional parent.
  return teamSource.parse({
    ...source,
    ...(source.template === undefined
      ? {}
      : { language, ...(parent === undefined ? {} : { parent }) }),
  });
});
export const teamMethods = {
  "teams.handoffCandidate": method(
    v.object({ conversationId: identifier }),
    schema(candidate),
  ),
  "team.handoff": method(
    v.object({
      conversationId: identifier,
      expectedTerminalId: identifier,
      candidate: v.optional(candidate),
      note: v.optional(v.pipe(v.string(), v.maxLength(16_000))),
    }),
    schema(handoffResult),
  ),
  "teams.board": method(v.object({ cwd: identifier }), hostResult<BoardData>()),
  "teams.boards": method(emptyParams, hostResult<{ boards: BoardSummary[] }>()),
  "teams.records": method(boardFilter, hostResult<RecordsData>()),
  "teams.task.history": method(
    v.object({ taskId: identifier, childId: v.optional(identifier) }),
    hostResult<TaskHistoryData>(),
  ),
  "teams.task.events": method(
    v.object({
      taskId: identifier,
      childId: v.optional(identifier),
      beforeSeq: v.optional(integer(1)),
      limit: v.optional(integer(1)),
    }),
    hostResult<TaskEventsData>(),
  ),
  "teams.task.content": method(taskContent, hostResult<TaskContentData>()),
  "teams.task.imageRead": method(
    v.object({
      taskId: identifier,
      eventId: identifier,
      attachmentId: identifier,
      offset: integer(0),
      length: integer(1, 1_048_576),
    }),
    hostResult<TaskAttachmentImageData>(),
  ),
  "teams.task.search": method(
    v.object({ ...taskContentTarget, query: v.string() }),
    hostResult<TaskContentSearchData>(),
  ),
  "teams.storage.info": method(emptyParams, hostResult<TeamStorageInfo>()),
  "teams.storage.retention.preview": method(
    v.object({ retentionDays }),
    hostResult<TeamStorageDeletePreview>(),
  ),
  "teams.storage.retention.set": method(
    v.object({
      retentionDays,
      applyImmediately: v.optional(v.boolean()),
      expectedGeneration: v.optional(identifier),
    }),
    hostResult<TeamStorageRetentionResult>(),
  ),
  "teams.storage.delete.preview": method(
    v.object(storageDeleteFilter),
    hostResult<TeamStorageDeletePreview>(),
  ),
  "teams.storage.delete": method(
    v.object({
      ...storageDeleteFilter,
      expectedGeneration: v.optional(identifier),
    }),
    hostResult<TeamStorageDeleteResult>(),
  ),
  "teams.children": method(
    v.object({
      conversation: v.optional(identifier),
      cwd: v.optional(identifier),
    }),
    { parse: parseChildrenResult },
  ),
  "teams.child.stop": method(
    v.object({ childId: identifier }),
    hostResult<{ childId: string }>(),
  ),
  "teams.list": method(v.object({ includeHistory }), hostResult<TeamList>()),
  "teams.read": method(
    v.object({ teamId: identifier, includeHistory }),
    hostResult<TeamRecord>(),
  ),
  "teams.versions.list": method(
    v.object({
      teamId: identifier,
      beforeVersion: v.optional(integer(1)),
      limit: v.optional(integer(1, 200)),
    }),
    hostResult<TeamVersionListResult>(),
  ),
  "teams.version.read": method(
    v.object({ teamId: identifier, version: integer(1) }),
    hostResult<TeamVersionReadResult>(),
  ),
  "teams.create": method(createTeam, hostResult<TeamRecord>()),
  "teams.model.replace": method(
    replaceModel,
    hostResult<TeamModelReplaceResult>(),
  ),
  "teams.save": method(
    v.object({
      teamId: identifier,
      definition: teamDefinition,
      baseVersion: v.optional(integer(1)),
      editedFrom: v.optional(integer(1)),
      includeHistory,
    }),
    hostResult<
      | TeamRecord
      | {
          conflict: "changed";
          current: TeamRecord;
          latestHistory?: TeamHistorySummary;
        }
      | { conflict: "deleted" }
    >(),
  ),
  "teams.memo": method(
    v.object({
      teamId: identifier,
      version: integer(1),
      memo: v.string(),
      includeHistory,
    }),
    hostResult<TeamRecord & { updatedHistory?: TeamHistorySummary }>(),
  ),
  "teams.restore": method(
    v.object({ teamId: identifier, version: integer(1), includeHistory }),
    hostResult<TeamRecord>(),
  ),
  "teams.duplicate": method(
    v.object({
      teamId: identifier,
      name: v.optional(identifier),
      includeHistory,
    }),
    hostResult<TeamRecord>(),
  ),
  "teams.hidden.set": method(
    v.object({ teamId: identifier, hidden: v.boolean() }),
    hostResult<{ teamId: string; hidden: boolean }>(),
  ),
  "teams.delete": method(
    v.object({ teamId: identifier }),
    hostResult<{ teamId: string }>(),
  ),
  "teams.settings": method(teamSettingsUpdate, hostResult<TeamSettings>()),
  "cli.models": method(
    v.object({ cliId: identifier }),
    hostResult<CliModels>(),
  ),
};

export type TeamMethod = keyof typeof teamMethods;
export type TeamParamsByMethod = Params<typeof teamMethods>;
export type TeamResultByMethod = Results<typeof teamMethods>;
export function isTeamMethod(value: unknown): value is TeamMethod {
  return hasMethod(teamMethods, value);
}
export function parseTeamParams<M extends TeamMethod>(
  key: M,
  value: unknown,
): TeamParamsByMethod[M] {
  return paramsOf<TeamParamsByMethod, M>(
    teamMethods,
    key,
    key === "teams.list" && value === undefined ? {} : value,
  );
}
// Keep the domain-only result readers compatible with stored Host values.
export const teamResultSchemas: ResultSchemas<TeamResultByMethod> = {
  ...teamMethods,
  "teams.children": hostResult<TeamResultByMethod["teams.children"]>(),
};
