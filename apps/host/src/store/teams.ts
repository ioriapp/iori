import {
  ProtocolValidationError,
  limitKey,
  nameOrder,
  type Automation,
  type TaskMessageEvent,
  type TaskEventsData,
  type TaskAttachmentMeta,
  type RecordedCandidate,
  type ReplacedModelRef,
  type ReplacedModelSummary,
  type Team,
  type TeamDefinition,
  type TeamHistory,
  type TeamHistorySummary,
  type TeamVersionListResult,
  type TeamVersionReadResult,
  type TeamRecord,
  type TeamSettings,
  type TeamMethod,
  type TeamModelReplaceConflict,
  type TeamModelReplaceResult,
  type TeamParamsByMethod,
  type TeamResultByMethod,
  type TerminalState,
  type Response,
} from "@iori/protocol";
import { randomUUID } from "node:crypto";
import { cliDefinitions } from "../cli/definitions.ts";
import type {
  TeamChild,
  TeamConversation,
  TeamTask,
} from "../teams/records.ts";
import { parentInstructionChanged, teamChanges } from "../team-changes.ts";
import { englishTemplates, templates } from "../team-templates.ts";
import { parseStoredAutomation } from "./automations.ts";
import {
  type Connection,
  type StoreContext,
  succeeded,
  failure,
} from "./connection.ts";

type TeamRow = {
  id: string;
  definition_json: string;
  version: number;
  updated: string;
  hidden: number;
};
type VersionRow = {
  value_json: string;
};
function parseHistory(row: VersionRow): TeamHistory {
  return JSON.parse(row.value_json);
}
function currentTeam(row: TeamRow): { saved: Team; hidden: boolean } {
  return {
    hidden: row.hidden === 1,
    saved: {
      ...(JSON.parse(row.definition_json) as TeamDefinition),
      id: row.id,
      version: row.version,
      updated: row.updated,
    },
  };
}

function teamCandidates(team: TeamDefinition) {
  return [
    team.parent,
    ...team.roles.flatMap((role) => Object.values(role.candidates).flat()),
  ];
}

function cliNames(teams: Team[], history: TeamHistory[] = []) {
  const names = new Map(cliDefinitions.map(({ id, name }) => [id, name]));
  for (const { replacedModel } of history) {
    if (!replacedModel) continue;
    for (const ref of [replacedModel.from, replacedModel.to])
      if (ref.cliName) names.set(ref.cli, ref.cliName);
  }
  for (const team of teams) {
    for (const candidate of teamCandidates(team)) {
      if (candidate.cliName) names.set(candidate.cli, candidate.cliName);
    }
  }
  return Object.fromEntries(names);
}

// Preserve the first conversation / last child in SQLite's row scan order.
function terminalIndex<
  T extends {
    id: string;
    terminalId?: string;
    previousParentTerminalId?: string;
  },
>(values: T[], lastMatch: boolean) {
  const byId = new Map<string, T>();
  const byTerminal = new Map<string, T>();
  const previousParents = new Set<string>();
  const groups = new Map<string, Map<string, T>>();
  function refresh(terminalId: string, group: Map<string, T>) {
    if (!group.size) {
      groups.delete(terminalId);
      byTerminal.delete(terminalId);
    } else {
      let match = group.values().next().value!;
      if (lastMatch) for (const value of group.values()) match = value;
      byTerminal.set(terminalId, match);
    }
  }
  function remove(id: string) {
    const value = byId.get(id);
    const terminalId = value?.terminalId;
    if (value?.previousParentTerminalId)
      previousParents.delete(value.previousParentTerminalId);
    byId.delete(id);
    if (!terminalId) return;
    const group = groups.get(terminalId)!;
    group.delete(id);
    refresh(terminalId, group);
  }
  function put(value: T) {
    remove(value.id);
    byId.set(value.id, value);
    if (value.previousParentTerminalId)
      previousParents.add(value.previousParentTerminalId);
    if (!value.terminalId) return;
    let group = groups.get(value.terminalId);
    if (!group) groups.set(value.terminalId, (group = new Map()));
    group.set(value.id, value);
    refresh(value.terminalId, group);
  }
  for (const value of values) put(value);
  return { byId, byTerminal, previousParents, put, remove };
}

export function createTeamsRepository({
  database,
  transaction,
  terminalOperationResult,
  saveTerminalOperationResult,
}: Connection) {
  function teamConversations(): TeamConversation[] {
    return (
      database.prepare("SELECT value_json FROM team_conversations").all() as {
        value_json: string;
      }[]
    ).map((row) => JSON.parse(row.value_json));
  }
  function teamTasks(): TeamTask[] {
    return (
      database.prepare("SELECT value_json FROM team_tasks").all() as {
        value_json: string;
      }[]
    ).map((row) => JSON.parse(row.value_json));
  }
  function teamChildren(): TeamChild[] {
    return (
      database.prepare("SELECT value_json FROM team_children").all() as {
        value_json: string;
      }[]
    ).map((row) => JSON.parse(row.value_json));
  }
  const childIdentity = ({ id, terminalId, conversation }: TeamChild) => ({
    id,
    terminalId,
    conversation,
  });
  const readChildIndex = () =>
    terminalIndex(teamChildren().map(childIdentity), true);
  const readConversationIndex = () => terminalIndex(teamConversations(), false);
  let childIndex: ReturnType<typeof readChildIndex> | undefined;
  let conversationIndex: ReturnType<typeof readConversationIndex> | undefined;
  // Do not retain uncommitted data: a transaction can roll back after a write.
  const getChildIndex = () =>
    database.isTransaction
      ? readChildIndex()
      : (childIndex ??= readChildIndex());
  const getConversationIndex = () =>
    database.isTransaction
      ? readConversationIndex()
      : (conversationIndex ??= readConversationIndex());
  function teamChildIdentityByTerminal(terminalId: string) {
    const value = getChildIndex().byTerminal.get(terminalId);
    return value && { child: value.id, conversation: value.conversation };
  }
  function teamConversationByTerminal(
    terminalId: string,
  ): TeamConversation | undefined {
    const value = getConversationIndex().byTerminal.get(terminalId);
    return value && structuredClone(value);
  }
  function isPreviousParent(terminalId: string): boolean {
    return getConversationIndex().previousParents.has(terminalId);
  }
  function teamConversation(id: string): TeamConversation | undefined {
    const value = getConversationIndex().byId.get(id);
    return value && structuredClone(value);
  }
  function putTeamConversation(value: TeamConversation): void {
    // A live manager can hold a snapshot from before migration or closure.
    const prior = database
      .prepare("SELECT value_json FROM team_conversations WHERE id = ?")
      .get(value.id);
    if (prior) {
      const saved = JSON.parse(String(prior.value_json)) as TeamConversation;
      if (saved.closedAt !== undefined)
        value = {
          ...value,
          closedAt: saved.closedAt,
          closedReason: saved.closedReason,
          migrationGraceStartAt:
            saved.migrationGraceStartAt ?? value.migrationGraceStartAt,
        };
    }
    const json = JSON.stringify(value);
    database
      .prepare(
        `INSERT INTO team_conversations (id, value_json) VALUES (?, ?)
        ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(value.id, json);
    if (database.isTransaction) conversationIndex = undefined;
    else conversationIndex?.put(JSON.parse(json) as TeamConversation);
  }
  function putTeamTask(value: TeamTask): void {
    database
      .prepare(
        `INSERT INTO team_tasks (id, value_json) VALUES (?, ?)
        ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(value.id, JSON.stringify(value));
  }
  function putTeamChild(value: TeamChild): void {
    database
      .prepare(
        `INSERT INTO team_children (id, value_json) VALUES (?, ?)
        ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(value.id, JSON.stringify(value));
    if (database.isTransaction) childIndex = undefined;
    else childIndex?.put(childIdentity(value));
  }

  function teamSettings(): TeamSettings {
    const row = database
      .prepare("SELECT value_json FROM team_settings WHERE singleton = 1")
      .get() as { value_json: string } | undefined;
    if (!row) return { defaultTeam: "", limits: {} };
    // Older rows also hold `enabled`, which is no longer used.
    const { defaultTeam, limits } = JSON.parse(row.value_json) as TeamSettings;
    return { defaultTeam, limits };
  }
  function saveTeamSettings(settings: TeamSettings): void {
    database
      .prepare(
        "INSERT OR REPLACE INTO team_settings(singleton, value_json) VALUES (1, ?)",
      )
      .run(
        JSON.stringify({
          defaultTeam: settings.defaultTeam,
          limits: settings.limits,
        }),
      );
  }
  function readTeamCurrent(id: string) {
    const row = database
      .prepare(
        "SELECT id, definition_json, version, updated, hidden FROM teams WHERE id = ?",
      )
      .get(id) as TeamRow | undefined;
    return row && currentTeam(row);
  }
  function readTeam(id: string) {
    const current = readTeamCurrent(id);
    if (!current) return undefined;
    const versions = database
      .prepare(
        "SELECT value_json FROM team_versions WHERE team_id = ? ORDER BY version DESC",
      )
      .all(id) as VersionRow[];
    return { ...current, history: versions.map(parseHistory) };
  }
  function listCurrentTeams() {
    const rows = database
      .prepare(
        "SELECT id, definition_json, version, updated, hidden FROM teams",
      )
      .all() as TeamRow[];
    return rows.map(currentTeam);
  }
  function readTeamVersion(
    teamId: string,
    version: number,
  ): TeamHistory | undefined {
    const row = database
      .prepare(
        "SELECT value_json FROM team_versions WHERE team_id = ? AND version = ?",
      )
      .get(teamId, version) as VersionRow | undefined;
    return row && parseHistory(row);
  }
  function readTeamVersionDetail(
    teamId: string,
    version: number,
  ): TeamVersionReadResult | undefined {
    const entry = readTeamVersion(teamId, version);
    return entry && { entry, cliNames: cliNames([entry.team], [entry]) };
  }
  function historySummary(
    { team, editedFrom, ...summary }: TeamHistory & { editedFrom?: number },
    previous?: TeamHistory,
  ): TeamHistorySummary {
    // Older entries lack the flag. The list supplies the previous version
    // even at the page boundary; a memo or conflict only has one entry.
    if (summary.parentInstructionChanged === undefined) {
      const original =
        summary.overwrote !== undefined && editedFrom !== undefined
          ? readTeamVersion(team.id, editedFrom)
          : undefined;
      const before =
        original ??
        previous ??
        (team.version > 1
          ? readTeamVersion(team.id, team.version - 1)
          : undefined);
      summary.parentInstructionChanged = parentInstructionChanged(
        before?.team,
        team,
      );
    }
    return { version: team.version, updated: team.updated, ...summary };
  }
  function listTeamVersions(
    teamId: string,
    {
      beforeVersion,
      limit = 50,
    }: { beforeVersion?: number; limit?: number } = {},
  ): TeamVersionListResult | undefined {
    if (!database.prepare("SELECT 1 FROM teams WHERE id = ?").get(teamId))
      return undefined;
    const size = Math.min(limit, 200);
    const rows = database
      .prepare(
        `SELECT value_json FROM team_versions WHERE team_id = ?
        ${beforeVersion === undefined ? "" : "AND version < ?"}
        ORDER BY version DESC LIMIT ?`,
      )
      .all(
        teamId,
        ...(beforeVersion === undefined ? [] : [beforeVersion]),
        size + 1,
      ) as VersionRow[];
    const versions = rows.map(parseHistory);
    const page = versions.slice(0, size);
    return {
      entries: page.map((entry, index) =>
        historySummary(entry, versions[index + 1]),
      ),
      ...(versions.length > size
        ? { nextBeforeVersion: page.at(-1)!.team.version }
        : {}),
      cliNames: cliNames(
        page.map((entry) => entry.team),
        page,
      ),
    };
  }
  function listTeams(includeHistory = true): TeamResultByMethod["teams.list"] {
    const rows = listCurrentTeams();
    const versions = includeHistory
      ? (database
          .prepare(
            "SELECT team_id, value_json FROM team_versions ORDER BY team_id, version DESC",
          )
          .all() as (VersionRow & { team_id: string })[])
      : [];
    const history = Map.groupBy(versions, (row) => row.team_id);
    const conversations = database
      .prepare(
        `SELECT json_extract(c.value_json, '$.teamId') AS teamId, COUNT(*) AS count
         FROM team_conversations c
         JOIN terminals t ON t.id = json_extract(c.value_json, '$.terminalId')
         GROUP BY teamId`,
      )
      .all() as { teamId: string; count: number }[];
    const counts = new Map(
      conversations.map(({ teamId, count }) => [teamId, count]),
    );
    const teams = rows
      .map((row) => ({
        ...row,
        ...(includeHistory
          ? { history: (history.get(row.saved.id) ?? []).map(parseHistory) }
          : {}),
        conversationCount: counts.get(row.saved.id) ?? 0,
      }))
      .sort((a, b) => nameOrder(a.saved, b.saved));
    return {
      ...teamSettings(),
      teams,
      templates,
      usageClis: cliDefinitions
        .filter((cli) => cli.supportsUsage)
        .map((cli) => cli.id),
      cliNames: cliNames(
        teams.flatMap((record) => [
          ...(record.history ?? []).map((entry) => entry.team),
          record.saved,
        ]),
      ),
    };
  }

  function replaceModels(
    params: TeamParamsByMethod["teams.model.replace"],
  ): TeamModelReplaceResult {
    const conflicts: TeamModelReplaceConflict[] = [];
    const currentTeams = params.teams.map(({ teamId, baseVersion }) => {
      const current = readTeamCurrent(teamId);
      if (!current)
        conflicts.push({ kind: "team", teamId, conflict: "deleted" });
      else if (current.saved.version !== baseVersion)
        conflicts.push({
          kind: "team",
          teamId,
          conflict: "changed",
          current:
            params.includeHistory === false ? current : readTeam(teamId)!,
        });
      return current;
    });
    const automations: Automation[] = [];
    const withName = <T extends ReplacedModelRef>(value: T): T => {
      const cliName =
        value.cliName ??
        cliDefinitions.find((cli) => cli.id === value.cli)?.name;
      return cliName ? { ...value, cliName } : value;
    };
    for (const {
      id,
      expectedCli,
      expectedModel,
      expectedVersion,
      candidate,
    } of params.automations ?? []) {
      const row = database
        .prepare("SELECT value_json FROM automations WHERE id = ?")
        .get(id) as { value_json: string } | undefined;
      if (!row) {
        conflicts.push({
          kind: "automation",
          automationId: id,
          conflict: "deleted",
        });
        continue;
      }
      const current = parseStoredAutomation(row.value_json);
      const { target } = current;
      if (
        target.kind !== "cli" ||
        target.candidate.cli !== expectedCli ||
        target.candidate.model !== expectedModel ||
        (expectedVersion !== undefined && current.version !== expectedVersion)
      ) {
        conflicts.push({
          kind: "automation",
          automationId: id,
          conflict: "changed",
        });
        continue;
      }
      automations.push({
        ...current,
        version: current.version + 1,
        target: { ...target, candidate: withName(candidate) },
      });
    }
    if (conflicts.length) return { conflicts };

    const from = withName(params.from);
    const to = withName(params.to);
    const teams = params.teams.map(
      ({ teamId, definition, replacedCount }, index) =>
        writeTeam(teamId, definition, {
          before: currentTeams[index],
          includeHistory: params.includeHistory,
          replacedModel: { from, to, count: replacedCount },
        }),
    );
    for (const automation of automations)
      database
        .prepare("UPDATE automations SET value_json = ? WHERE id = ?")
        .run(JSON.stringify(automation), automation.id);
    if (params.limitCopy) {
      const { cli, model, limit } = params.limitCopy;
      const settings = teamSettings();
      const key = limitKey(cli, "model", model);
      if (!settings.limits[key]) {
        settings.limits[key] = limit;
        saveTeamSettings(settings);
        return { teams, automations, settings };
      }
    }
    return { teams, automations };
  }

  /** Synchronous SQLite transaction owns definitions, history and operation result together. */
  function teamOperation<M extends Exclude<TeamMethod, "cli.models">>(
    context: StoreContext,
    method: M,
    params: TeamParamsByMethod[M],
  ): Response<TeamResultByMethod[M]> {
    const p = params as TeamParamsByMethod["teams.save"] &
      TeamParamsByMethod["teams.memo"] &
      TeamParamsByMethod["teams.versions.list"] &
      TeamParamsByMethod["teams.create"] &
      TeamParamsByMethod["teams.hidden.set"] &
      TeamSettings;
    if (method === "teams.list")
      return succeeded(listTeams(p.includeHistory)) as Response<
        TeamResultByMethod[M]
      >;
    if (method === "teams.versions.list" || method === "teams.version.read") {
      const result =
        method === "teams.versions.list"
          ? listTeamVersions(p.teamId, p)
          : readTeamVersionDetail(p.teamId, p.version);
      return result
        ? (succeeded(result) as Response<TeamResultByMethod[M]>)
        : failure("invalid_request");
    }
    if (method === "teams.read") {
      const team =
        p.includeHistory === false
          ? readTeamCurrent(p.teamId)
          : readTeam(p.teamId);
      return team
        ? (succeeded(team) as Response<TeamResultByMethod[M]>)
        : failure("invalid_request");
    }
    const previous = terminalOperationResult<TeamResultByMethod[M]>(context);
    if (previous) return succeeded(previous);
    return transaction(() => {
      let result: unknown;
      if (method === "teams.model.replace") {
        result = replaceModels(
          params as TeamParamsByMethod["teams.model.replace"],
        );
      } else if (method === "teams.settings") {
        const update = params as TeamParamsByMethod["teams.settings"];
        const settings = "patch" in update ? teamSettings() : update;
        if ("patch" in update) {
          settings.defaultTeam =
            update.patch.defaultTeam ?? settings.defaultTeam;
          for (const [key, value] of Object.entries(
            update.patch.limits ?? {},
          )) {
            if (value === null) delete settings.limits[key];
            else settings.limits[key] = value;
          }
        }
        const current =
          settings.defaultTeam && readTeamCurrent(settings.defaultTeam);
        result = {
          defaultTeam: current && !current.hidden ? settings.defaultTeam : "",
          limits: settings.limits,
        };
        saveTeamSettings(result as TeamSettings);
      } else if (method === "teams.create" || method === "teams.duplicate") {
        const definition =
          method === "teams.duplicate"
            ? readTeamCurrent(p.teamId)?.saved
            : (p.definition ??
              (p.template
                ? (p.language === "en" ? englishTemplates : templates)[
                    p.template
                  ]
                : readTeamCurrent(p.sourceId!)?.saved));
        if (!definition || duplicateRoles(definition))
          return failure("invalid_request");
        const fresh = structuredClone(definition);
        if (p.name !== undefined) fresh.name = p.name;
        if (
          method === "teams.create" &&
          p.template &&
          !p.sourceId &&
          !p.definition &&
          p.parent
        )
          fresh.parent = { ...p.parent, minimum: "" };
        fresh.parent.id = randomUUID();
        for (const role of fresh.roles) {
          role.id = randomUUID();
          for (const candidate of Object.values(role.candidates).flat())
            candidate.id = randomUUID();
        }
        result = writeTeam(randomUUID(), fresh, {
          includeHistory: p.includeHistory,
        });
      } else {
        const record = readTeamCurrent(p.teamId);
        if (!record) {
          if (method === "teams.save" && p.baseVersion !== undefined)
            result = { conflict: "deleted" };
          else return failure("invalid_request");
        } else if (
          method === "teams.save" &&
          p.baseVersion !== undefined &&
          p.baseVersion !== record.saved.version
        ) {
          result =
            p.includeHistory === false
              ? {
                  conflict: "changed",
                  current: record,
                  latestHistory: historySummary(
                    readTeamVersion(p.teamId, record.saved.version)!,
                  ),
                }
              : { conflict: "changed", current: readTeam(p.teamId)! };
        } else if (method === "teams.hidden.set") {
          database
            .prepare("UPDATE teams SET hidden = ? WHERE id = ?")
            .run(p.hidden ? 1 : 0, p.teamId);
          const settings = teamSettings();
          if (p.hidden && settings.defaultTeam === p.teamId)
            saveTeamSettings({ ...settings, defaultTeam: "" });
          result = { teamId: p.teamId, hidden: p.hidden };
        } else if (method === "teams.save") {
          if (duplicateRoles(p.definition)) return failure("invalid_request");
          result = writeTeam(p.teamId, p.definition, {
            before: record,
            editedFrom: p.editedFrom,
            includeHistory: p.includeHistory,
          });
        } else if (method === "teams.delete") {
          database.prepare("DELETE FROM teams WHERE id = ?").run(p.teamId);
          const settings = teamSettings();
          if (settings.defaultTeam === p.teamId)
            saveTeamSettings({ ...settings, defaultTeam: "" });
          result = { teamId: p.teamId };
        } else {
          const entry = readTeamVersion(p.teamId, p.version);
          if (!entry) return failure("invalid_request");
          if (method === "teams.restore" && duplicateRoles(entry.team))
            return failure("invalid_request");
          if (method === "teams.restore")
            result = writeTeam(p.teamId, entry.team, {
              before: record,
              restoredFrom: p.version,
              includeHistory: p.includeHistory,
            });
          else {
            entry.memo = p.memo;
            database
              .prepare(
                "UPDATE team_versions SET value_json = ? WHERE team_id = ? AND version = ?",
              )
              .run(JSON.stringify(entry), p.teamId, p.version);
            result =
              p.includeHistory === false
                ? { ...record, updatedHistory: historySummary(entry) }
                : readTeam(p.teamId);
          }
        }
      }
      saveTerminalOperationResult(context, result);
      return succeeded(result as TeamResultByMethod[M]);
    });
  }
  function duplicateRoles(team: TeamDefinition) {
    return (
      new Set(team.roles.map((role) => role.name.trim())).size !==
      team.roles.length
    );
  }
  function writeTeam(
    id: string,
    definition: TeamDefinition,
    {
      before,
      includeHistory,
      restoredFrom,
      editedFrom,
      replacedModel,
    }: {
      before?: TeamRecord;
      includeHistory?: boolean;
      restoredFrom?: number;
      editedFrom?: number;
      replacedModel?: ReplacedModelSummary;
    },
  ): TeamRecord {
    const {
      name,
      description,
      parent,
      instruction,
      roles,
      parentInput,
      checkMinutes,
      backgroundWakeMinutes,
    } = definition;
    const clean = structuredClone({
      name,
      description,
      parent,
      instruction,
      roles,
      ...(parentInput ? { parentInput } : {}),
      ...(checkMinutes ? { checkMinutes } : {}),
      ...(backgroundWakeMinutes !== undefined ? { backgroundWakeMinutes } : {}),
    });
    if (!before || name !== before.saved.name) {
      const used = new Set(
        listCurrentTeams()
          .filter((team) => team.saved.id !== id)
          .map((team) => team.saved.name.trim()),
      );
      for (let number = 2; used.has(clean.name.trim()); number++)
        clean.name = `${name.trim()} (${number})`;
    }
    const names = new Map(cliDefinitions.map(({ id, name }) => [id, name]));
    for (const candidate of teamCandidates(clean)) {
      const cliName = names.get(candidate.cli);
      if (cliName) candidate.cliName = cliName;
    }
    const team: Team = {
      ...clean,
      id,
      version: (before?.saved.version ?? 0) + 1,
      updated: new Date().toISOString(),
    };
    const original =
      editedFrom === undefined
        ? undefined
        : readTeamVersion(id, editedFrom)?.team;
    const history: TeamHistory = {
      team,
      summary: before ? "" : "Team created",
      parentInstructionChanged: parentInstructionChanged(
        original ?? before?.saved,
        team,
      ),
      ...(replacedModel ? { replacedModel } : {}),
      ...(restoredFrom === undefined
        ? before
          ? {
              changes: teamChanges(original ?? before.saved, team),
              ...(editedFrom === undefined
                ? {}
                : { overwrote: before.saved.version }),
            }
          : {}
        : { restoredFrom }),
    };
    database
      .prepare(
        "INSERT INTO teams(id, definition_json, version, updated) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET definition_json = excluded.definition_json, version = excluded.version, updated = excluded.updated",
      )
      .run(id, JSON.stringify(clean), team.version, team.updated);
    database
      .prepare(
        "INSERT INTO team_versions(team_id, version, value_json) VALUES (?, ?, ?)",
      )
      .run(id, team.version, JSON.stringify(history));
    return includeHistory === false ? readTeamCurrent(id)! : readTeam(id)!;
  }
  function removeTeamConversation(id: string): void {
    database.prepare("DELETE FROM team_conversations WHERE id = ?").run(id);
    if (database.isTransaction) conversationIndex = undefined;
    else conversationIndex?.remove(id);
  }
  function removeTeamChild(id: string): void {
    database.prepare("DELETE FROM team_children WHERE id = ?").run(id);
    if (database.isTransaction) childIndex = undefined;
    else childIndex?.remove(id);
  }
  function removeTeamTask(id: string): void {
    database.prepare("DELETE FROM team_tasks WHERE id = ?").run(id);
  }
  return {
    markConversationClosed(id: string, closedAt: number, reason: string) {
      transaction(() => {
        const current = teamConversation(id);
        if (!current || !Number.isFinite(closedAt))
          throw new Error("Invalid conversation closure");
        if (current.closedAt === undefined)
          putTeamConversation({ ...current, closedAt, closedReason: reason });
      });
    },
    teamConversations,
    teamConversationByTerminal,
    isPreviousParent,
    teamConversation,
    teamChildIdentityByTerminal,
    teamTasks,
    teamChildren,
    putTeamConversation,
    putTeamTask,
    putTeamChild,
    teamSettings,
    readTeamCurrent,
    listCurrentTeams,
    readTeamVersion,
    listTeamVersions,
    readTeamVersionDetail,
    readTeam,
    listTeams,
    teamOperation,
    removeTeamConversation,
    removeTeamChild,
    removeTeamTask,
  };
}

export type EventRecord = Pick<
  TaskMessageEvent,
  | "at"
  | "childId"
  | "kind"
  | "sender"
  | "recipientChildId"
  | "replyToEventId"
  | "handoffFromChildId"
  | "candidate"
  | "difficulty"
  | "deliveryStatus"
  | "parentNoticePending"
> & {
  taskId: string;
  conversationId: string;
  sourceKey?: string;
  legacyRevision?: boolean;
  inputIndex?: number;
};

export type EventFile = {
  file_id: string;
  role: "message" | "quoted" | "attachment" | "legacy_composite";
  name: string;
  title: string | null;
  mime_type: string | null;
  storage_rel_path: string | null;
  byte_length: number;
  line_count: number | null;
  is_text: number;
  content_status: TaskMessageEvent["contentStatus"] | "deleting";
  preview: string;
};

type EventRow = {
  event_id: string;
  seq: number;
  at: number | null;
  kind: TaskMessageEvent["kind"];
  child_id: string;
  sender: TaskMessageEvent["sender"];
  recipient_child_id: string | null;
  reply_to_event_id: string | null;
  handoff_from_child_id: string | null;
  candidate_json: string | null;
  difficulty: TeamChild["difficulty"] | null;
  delivery_status: TaskMessageEvent["deliveryStatus"] | null;
  parent_notice_pending: number;
  has_quoted_section: number;
  input_index: number | null;
};

function recordedCandidate(
  candidate?: RecordedCandidate,
): RecordedCandidate | undefined {
  if (!candidate) return;
  const { cli, cliName, model, effort, serviceTier, options } = candidate;
  return { cli, cliName, model, effort, serviceTier, options };
}

export function publicFileStatus(
  file: EventFile,
): TaskAttachmentMeta["contentStatus"] {
  return file.content_status === "deleting" ||
    file.content_status === "unrecorded"
    ? "missing"
    : file.content_status;
}

export function createTaskJournal({ database }: Connection) {
  const insert = database.prepare(`INSERT INTO team_task_events (
    event_id, task_id, conversation_id, seq, at, child_id, kind, sender,
    recipient_child_id, reply_to_event_id, handoff_from_child_id, candidate_json, difficulty,
    has_quoted_section, is_legacy_revision, delivery_status, parent_notice_pending, source_key, input_index)
    VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq),0)+1 FROM team_task_events WHERE task_id=?),
      ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING seq`);
  const putFile = database.prepare(`INSERT INTO team_event_files
    (file_id,event_id,role,sort_order,name,title,mime_type,storage_rel_path,byte_length,line_count,is_text,content_status,preview)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const byEvent = database.prepare(
    "SELECT * FROM team_event_files WHERE event_id=? ORDER BY sort_order",
  );
  const filesFor = (id: string) => byEvent.all(id) as EventFile[];
  function append(
    record: EventRecord,
    files: EventFile[],
    eventId: string = randomUUID(),
  ) {
    const row = insert.get(
      eventId,
      record.taskId,
      record.conversationId,
      record.taskId,
      record.at ?? null,
      record.childId,
      record.kind,
      record.sender,
      record.recipientChildId ?? null,
      record.replyToEventId ?? null,
      record.handoffFromChildId ?? null,
      JSON.stringify(recordedCandidate(record.candidate)) ?? null,
      record.difficulty ?? null,
      Number(files.some((f) => f.role === "quoted")),
      Number(!!record.legacyRevision),
      record.deliveryStatus ?? null,
      Number(!!record.parentNoticePending),
      record.sourceKey ?? null,
      record.inputIndex ?? null,
    )!;
    files.forEach((f, index) =>
      putFile.run(
        f.file_id,
        eventId,
        f.role,
        index,
        f.name,
        f.title,
        f.mime_type,
        f.storage_rel_path,
        f.byte_length,
        f.line_count,
        f.is_text,
        f.content_status,
        f.preview,
      ),
    );
    return { eventId, seq: Number(row.seq) };
  }
  function child(id: string) {
    const row = database
      .prepare("SELECT value_json FROM team_children WHERE id=?")
      .get(id);
    return row && (JSON.parse(String(row.value_json)) as TeamChild);
  }
  function inline(row: EventRow, owner?: TeamChild) {
    if (row.input_index !== null) return owner?.inputs?.[row.input_index]?.body;
    if (row.kind === "decision") return owner?.reason;
  }
  function content(taskId: string, eventId: string) {
    const row = database
      .prepare("SELECT * FROM team_task_events WHERE event_id=? AND task_id=?")
      .get(eventId, taskId) as EventRow | undefined;
    if (!row)
      throw new ProtocolValidationError(
        "invalid_request",
        "Unknown task event",
      );
    return { files: filesFor(eventId), text: inline(row, child(row.child_id)) };
  }
  function message(row: EventRow, owner?: TeamChild): TaskMessageEvent {
    const files = filesFor(row.event_id);
    const main = files.find(
      (f) => f.role === "message" || f.role === "legacy_composite",
    );
    const text = inline(row, owner);
    return {
      eventId: row.event_id,
      seq: row.seq,
      at: row.at ?? undefined,
      kind: row.kind,
      childId: row.child_id,
      sender: row.sender,
      recipientChildId: row.recipient_child_id ?? undefined,
      replyToEventId: row.reply_to_event_id ?? undefined,
      handoffFromChildId: row.handoff_from_child_id ?? undefined,
      candidate: row.candidate_json
        ? JSON.parse(row.candidate_json)
        : undefined,
      difficulty: row.difficulty ?? undefined,
      deliveryStatus: row.delivery_status ?? undefined,
      parentNoticePending: !!row.parent_notice_pending,
      hasQuotedSection: !!row.has_quoted_section,
      preview:
        main?.content_status === "available"
          ? main.preview
          : !main && text
            ? text.split("\n", 1)[0]!.slice(0, 160)
            : "",
      lineCount: main?.line_count ?? undefined,
      byteLength: main?.byte_length,
      contentStatus: main
        ? main.content_status === "unrecorded"
          ? "unrecorded"
          : publicFileStatus(main)
        : text === undefined
          ? "unrecorded"
          : "available",
      attachments: files
        .filter((f) => f.role === "attachment")
        .map((f) => ({
          attachmentId: f.file_id,
          name: f.name,
          title: f.title ?? undefined,
          mimeType: f.mime_type ?? undefined,
          lineCount: f.line_count ?? undefined,
          byteLength: f.byte_length,
          isText: !!f.is_text,
          contentStatus: publicFileStatus(f),
        })),
    };
  }
  function queryTaskEvents(
    taskId: string,
    opts: Omit<TeamParamsByMethod["teams.task.events"], "taskId"> = {},
  ): TaskEventsData {
    const taskRow = database
      .prepare("SELECT value_json FROM team_tasks WHERE id=?")
      .get(taskId);
    if (!taskRow)
      throw new ProtocolValidationError("invalid_request", "Unknown task");
    const task = JSON.parse(String(taskRow.value_json)) as TeamTask;
    const children = database
      .prepare(
        `SELECT value_json FROM team_children
      WHERE json_extract(value_json,'$.task')=? AND json_extract(value_json,'$.conversation')=?
      ORDER BY json_extract(value_json,'$.createdAt'), rowid`,
      )
      .all(taskId, task.conversation)
      .map((r) => JSON.parse(String(r.value_json)) as TeamChild);
    const byId = new Map(children.map((c) => [c.id, c]));
    const last = children.at(-1);
    if (!last)
      throw new ProtocolValidationError(
        "invalid_request",
        "Task has no assignee",
      );
    const current = byId.get(task.currentChild ?? "") ?? last;
    const parent = database
      .prepare(
        `SELECT 1 FROM team_conversations c JOIN terminals t ON t.id=json_extract(c.value_json,'$.terminalId')
      WHERE c.id=? AND json_extract(c.value_json,'$.closedAt') IS NULL`,
      )
      .get(task.conversation);
    const screen =
      database.prepare(`SELECT EXISTS(SELECT 1 FROM team_final_screens WHERE terminal_id=?) AS saved,
      EXISTS(SELECT 1 FROM terminals WHERE id=? AND snapshot_json IS NOT NULL) AS snapshot,
      (SELECT state FROM terminals WHERE id=?) AS terminalState`);
    const participants = children.map((c, index) => {
      const id = c.terminalId ?? null;
      const status = screen.get(id, id, id)!;
      const hasFinalScreen =
        !!status.saved || (c.state === "finished" && !!status.snapshot);
      const termState = status.terminalState as TerminalState | null;
      const isLiveTerminal = termState !== null && !hasFinalScreen;
      return {
        childId: c.id,
        order: index + 1,
        roleName: c.role?.name ?? c.roleName,
        candidate: recordedCandidate(c.candidate),
        state: c.state,
        terminalId: c.terminalId,
        decision: c.decision,
        reason: c.reason,
        decidedAt: c.decidedAt,
        stoppedBy: c.stoppedBy,
        failure: c.failure,
        ...(c.tokens ? { tokens: c.tokens } : {}),
        ...(c.changes ? { changes: c.changes } : {}),
        hasFinalScreen,
        isLiveTerminal,
        terminalState: isLiveTerminal ? termState : undefined,
      };
    });
    const page = database
      .prepare(
        `SELECT * FROM team_task_events WHERE task_id=? AND seq<? ORDER BY seq DESC LIMIT ?`,
      )
      .all(
        taskId,
        opts.beforeSeq ?? Number.MAX_SAFE_INTEGER,
        opts.limit === undefined ? -1 : opts.limit + 1,
      ) as EventRow[];
    const hasMore = opts.limit !== undefined && page.length > opts.limit;
    if (hasMore) page.pop();
    page.reverse();
    const events: TaskMessageEvent[] = [];
    const undated = new Map<string, TaskMessageEvent[]>();
    for (const row of page) {
      const entry = message(row, byId.get(row.child_id));
      if (row.at !== null) events.push(entry);
      else {
        const list = undated.get(row.child_id) ?? [];
        list.push(entry);
        undated.set(row.child_id, list);
      }
    }
    return {
      task: {
        id: task.id,
        title: current.title,
        roleName: current.role?.name ?? current.roleName,
        ...(task.difficulty ? { difficulty: task.difficulty } : {}),
        plan: task.plan,
        status: current.state,
        decision: task.decision,
        reason: task.reason,
        decidedAt: task.decidedAt,
      },
      participants,
      events,
      undatedEvents: children.flatMap((c) => undated.get(c.id) ?? []),
      hasMore,
      nextBeforeSeq: hasMore ? page[0]?.seq : undefined,
      revision: Number(
        database
          .prepare(
            "SELECT SUM(version) AS n FROM team_task_events WHERE task_id=?",
          )
          .get(taskId)!.n,
      ),
      orchestratorConversationId: task.conversation,
      orchestratorAvailable: !!parent,
      finalScreenChildId:
        opts.childId === undefined ? last.id : byId.get(opts.childId)?.id,
    };
  }
  function updateEventDelivery(
    eventId: string,
    status: NonNullable<TaskMessageEvent["deliveryStatus"]>,
  ) {
    database
      .prepare(
        "UPDATE team_task_events SET delivery_status=?, version=version+1 WHERE event_id=? AND delivery_status IS NOT ?",
      )
      .run(status, eventId, status);
  }
  function updateParentNoticePending(childId: string, pending: boolean) {
    database
      .prepare(
        `UPDATE team_task_events SET parent_notice_pending=?, version=version+1
      WHERE child_id=? AND sender='child' AND parent_notice_pending<>?`,
      )
      .run(Number(pending), childId, Number(pending));
  }
  return {
    append,
    child,
    content,
    queryTaskEvents,
    updateEventDelivery,
    updateParentNoticePending,
  };
}
