import {
  limitKey,
  nameOrder,
  type Automation,
  type ReplacedModelRef,
  type ReplacedModelSummary,
  type Team,
  type TeamDefinition,
  type TeamRecord,
  type TeamSettings,
  type TeamMethod,
  type TeamModelReplaceConflict,
  type TeamModelReplaceResult,
  type TeamParamsByMethod,
  type TeamResultByMethod,
  type Response,
} from "@iori/protocol";
import { randomUUID } from "node:crypto";
import { cliDefinitions } from "../cli/definitions.ts";
import type {
  TeamChild,
  TeamConversation,
  TeamTask,
} from "../teams/records.ts";
import { teamChanges } from "../team-changes.ts";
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
function teamRecord(
  row: TeamRow,
  versions: VersionRow[],
): TeamRecord & { hidden: boolean } {
  return {
    hidden: row.hidden === 1,
    saved: {
      ...(JSON.parse(row.definition_json) as TeamDefinition),
      id: row.id,
      version: row.version,
      updated: row.updated,
    },
    history: versions.map((version) => JSON.parse(version.value_json)),
  };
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
    const json = JSON.stringify(value);
    database
      .prepare("INSERT OR REPLACE INTO team_conversations VALUES (?, ?)")
      .run(value.id, json);
    if (database.isTransaction) conversationIndex = undefined;
    else conversationIndex?.put(JSON.parse(json) as TeamConversation);
  }
  function putTeamTask(value: TeamTask): void {
    database
      .prepare("INSERT OR REPLACE INTO team_tasks VALUES (?, ?)")
      .run(value.id, JSON.stringify(value));
  }
  function putTeamChild(value: TeamChild): void {
    database
      .prepare("INSERT OR REPLACE INTO team_children VALUES (?, ?)")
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
  function readTeam(
    id: string,
  ): (TeamRecord & { hidden: boolean }) | undefined {
    const row = database
      .prepare(
        "SELECT id, definition_json, version, updated, hidden FROM teams WHERE id = ?",
      )
      .get(id) as TeamRow | undefined;
    if (!row) return undefined;
    const versions = database
      .prepare(
        "SELECT value_json FROM team_versions WHERE team_id = ? ORDER BY version DESC",
      )
      .all(id) as VersionRow[];
    return teamRecord(row, versions);
  }
  function listTeams(): TeamResultByMethod["teams.list"] {
    const rows = database
      .prepare(
        "SELECT id, definition_json, version, updated, hidden FROM teams",
      )
      .all() as TeamRow[];
    const versions = database
      .prepare(
        "SELECT team_id, value_json FROM team_versions ORDER BY team_id, version DESC",
      )
      .all() as (VersionRow & { team_id: string })[];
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
        ...teamRecord(row, history.get(row.id) ?? []),
        conversationCount: counts.get(row.id) ?? 0,
      }))
      .sort((a, b) => nameOrder(a.saved, b.saved));
    return {
      ...teamSettings(),
      teams,
      templates,
      usageClis: cliDefinitions
        .filter((cli) => cli.supportsUsage)
        .map((cli) => cli.id),
      cliNames: Object.fromEntries([
        ...cliDefinitions.map((cli) => [cli.id, cli.name]),
        ...teams
          .flatMap((record) => [
            ...record.history.map((entry) => entry.team),
            record.saved,
          ])
          .flatMap((team) => [
            team.parent,
            ...team.roles.flatMap((role) =>
              Object.values(role.candidates).flat(),
            ),
          ])
          .filter((candidate) => candidate.cliName)
          .map((candidate) => [candidate.cli, candidate.cliName!]),
      ]),
    };
  }

  function replaceModels(
    params: TeamParamsByMethod["teams.model.replace"],
  ): TeamModelReplaceResult {
    const conflicts: TeamModelReplaceConflict[] = [];
    const currentTeams = params.teams.map(({ teamId, baseVersion }) => {
      const current = readTeam(teamId);
      if (!current)
        conflicts.push({ kind: "team", teamId, conflict: "deleted" });
      else if (current.saved.version !== baseVersion)
        conflicts.push({ kind: "team", teamId, conflict: "changed", current });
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
        writeTeam(
          teamId,
          definition,
          currentTeams[index],
          undefined,
          undefined,
          { from, to, count: replacedCount },
        ),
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
    if (method === "teams.list")
      return succeeded(listTeams()) as Response<TeamResultByMethod[M]>;
    const p = params as TeamParamsByMethod["teams.save"] &
      TeamParamsByMethod["teams.memo"] &
      TeamParamsByMethod["teams.create"] &
      TeamParamsByMethod["teams.hidden.set"] &
      TeamSettings;
    if (method === "teams.read") {
      const team = readTeam(p.teamId);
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
        const settings = params as TeamSettings;
        result = {
          defaultTeam:
            settings.defaultTeam &&
            readTeam(settings.defaultTeam) &&
            !readTeam(settings.defaultTeam)!.hidden
              ? settings.defaultTeam
              : "",
          limits: settings.limits,
        };
        saveTeamSettings(result as TeamSettings);
      } else if (method === "teams.create" || method === "teams.duplicate") {
        const definition =
          method === "teams.duplicate"
            ? readTeam(p.teamId)?.saved
            : (p.definition ??
              (p.template
                ? (p.language === "en" ? englishTemplates : templates)[
                    p.template
                  ]
                : readTeam(p.sourceId!)?.saved));
        if (!definition) return failure("invalid_request");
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
        result = writeTeam(randomUUID(), fresh);
      } else {
        const record = readTeam(p.teamId);
        if (!record) {
          if (method === "teams.save" && p.baseVersion !== undefined)
            result = { conflict: "deleted" };
          else return failure("invalid_request");
        } else if (
          method === "teams.save" &&
          p.baseVersion !== undefined &&
          p.baseVersion !== record.saved.version
        ) {
          result = { conflict: "changed", current: record };
        } else if (method === "teams.hidden.set") {
          database
            .prepare("UPDATE teams SET hidden = ? WHERE id = ?")
            .run(p.hidden ? 1 : 0, p.teamId);
          const settings = teamSettings();
          if (p.hidden && settings.defaultTeam === p.teamId)
            saveTeamSettings({ ...settings, defaultTeam: "" });
          result = { teamId: p.teamId, hidden: p.hidden };
        } else if (method === "teams.save")
          result = writeTeam(
            p.teamId,
            p.definition,
            record,
            undefined,
            p.editedFrom,
          );
        else if (method === "teams.delete") {
          database.prepare("DELETE FROM teams WHERE id = ?").run(p.teamId);
          const settings = teamSettings();
          if (settings.defaultTeam === p.teamId)
            saveTeamSettings({ ...settings, defaultTeam: "" });
          result = { teamId: p.teamId };
        } else {
          const entry = record.history.find(
            (h) => h.team.version === p.version,
          );
          if (!entry) return failure("invalid_request");
          if (method === "teams.restore")
            result = writeTeam(p.teamId, entry.team, record, p.version);
          else {
            entry.memo = p.memo;
            database
              .prepare(
                "UPDATE team_versions SET value_json = ? WHERE team_id = ? AND version = ?",
              )
              .run(JSON.stringify(entry), p.teamId, p.version);
            result = readTeam(p.teamId);
          }
        }
      }
      saveTerminalOperationResult(context, result);
      return succeeded(result as TeamResultByMethod[M]);
    });
  }
  function writeTeam(
    id: string,
    definition: TeamDefinition,
    before?: TeamRecord,
    restoredFrom?: number,
    editedFrom?: number,
    replacedModel?: ReplacedModelSummary,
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
    const names = new Map([
      ...cliDefinitions.map((cli) => [cli.id, cli.name] as const),
    ]);
    for (const candidate of [
      clean.parent,
      ...clean.roles.flatMap((role) => Object.values(role.candidates).flat()),
    ]) {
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
      editedFrom !== undefined
        ? before?.history.find((entry) => entry.team.version === editedFrom)
            ?.team
        : undefined;
    const history = {
      team,
      summary: before ? "" : "Team created",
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
    return readTeam(id)!;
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
    readTeam,
    listTeams,
    teamOperation,
    removeTeamConversation,
    removeTeamChild,
    removeTeamTask,
  };
}
