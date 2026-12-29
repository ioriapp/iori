import { randomBytes } from "node:crypto";
import { historyPage } from "../automations/history.ts";
import type {
  Automation,
  AutomationParams,
  AutomationRun,
  Response,
} from "@iori/protocol";
import {
  type Connection,
  type StoreContext,
  succeeded,
  failure,
} from "./connection.ts";

export function parseStoredAutomation(json: string) {
  const automation = JSON.parse(json) as Automation;
  return { ...automation, version: automation.version ?? 1 };
}

export function createAutomationsRepository({
  database,
  transaction,
  readOperation,
  saveOperation,
}: Connection) {
  function automations() {
    return (
      database
        .prepare(
          "SELECT a.value_json, t.token FROM automations a LEFT JOIN automation_webhook_tokens t ON t.automation_id = a.id ORDER BY a.rowid",
        )
        .all() as { value_json: string; token: string | null }[]
    ).map((row) => ({
      ...parseStoredAutomation(row.value_json),
      ...(row.token === null ? {} : { webhookToken: row.token }),
    }));
  }
  function replayAutomationOperation(
    context: StoreContext,
  ): Response<{ automation: Automation }> | undefined {
    const previous = readOperation<{ automationId: string }>(
      context.clientPublicKey,
      context.operationId,
    );
    if (!previous?.automationId) return undefined;
    const automation = automations().find(
      (item) => item.id === previous.automationId,
    );
    return automation ? succeeded({ automation }) : failure("invalid_request");
  }
  function putAutomation(value: Automation, context?: StoreContext): void {
    const { webhookToken, ...definition } = value;
    transaction(() => {
      const old = automations().find(
        (automation) => automation.id === value.id,
      );
      database
        .prepare(
          "INSERT INTO automations VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json",
        )
        .run(value.id, JSON.stringify(definition));
      if (
        value.issue &&
        (old?.issue?.label !== value.issue.label ||
          old.cwd !== value.cwd ||
          (value.enabled && !old.enabled))
      ) {
        database
          .prepare(
            "INSERT INTO automation_issue_start VALUES (?, ?) ON CONFLICT(automation_id) DO UPDATE SET started_at = excluded.started_at",
          )
          .run(value.id, Date.now());
        database
          .prepare(
            "DELETE FROM automation_issue_targets WHERE automation_id = ?",
          )
          .run(value.id);
      }
      if (value.webhook) {
        database
          .prepare(
            "INSERT OR IGNORE INTO automation_webhook_tokens VALUES (?, ?)",
          )
          .run(value.id, webhookToken ?? randomBytes(32).toString("base64url"));
      }
      if (context)
        saveOperation(context, succeeded({ automationId: value.id }));
    });
  }
  function automationIssueStart(id: string): number | undefined {
    const row = database
      .prepare(
        "SELECT started_at FROM automation_issue_start WHERE automation_id = ?",
      )
      .get(id) as { started_at: number } | undefined;
    return row?.started_at;
  }
  function observeIssueTarget(id: string, target: string, since: number) {
    const previous = database
      .prepare(
        "SELECT target FROM automation_issue_targets WHERE automation_id = ?",
      )
      .get(id);
    if (previous?.target === target) return since;
    // A remote may change in place, including while the Host is stopped.
    return transaction(() => {
      database
        .prepare(
          "INSERT OR REPLACE INTO automation_issue_targets VALUES (?, ?)",
        )
        .run(id, target);
      if (!previous) return since;
      const now = Date.now();
      database
        .prepare(
          "UPDATE automation_issue_start SET started_at = ? WHERE automation_id = ?",
        )
        .run(now, id);
      return now;
    });
  }
  function regenerateAutomationToken(id: string, context: StoreContext): void {
    transaction(() => {
      database
        .prepare(
          "UPDATE automation_webhook_tokens SET token = ? WHERE automation_id = ?",
        )
        .run(randomBytes(32).toString("base64url"), id);
      saveOperation(context, succeeded({ automationId: id }));
    });
  }
  function deleteAutomation(id: string): void {
    database.prepare("DELETE FROM automations WHERE id = ?").run(id);
  }
  // Skipped runs have no start time. Use the same key for the cursor and both views.
  const runTime =
    "COALESCE(json_extract(r.value_json, '$.startedAt'), r.scheduled_at)";
  function automationHistory({
    id,
    before,
    limit = 50,
  }: AutomationParams["automation.history"]) {
    const cursor = before
      ? `AND (${runTime}, r.rowid) < (SELECT ${runTime}, r.rowid FROM automation_runs r WHERE r.automation_id = ? AND r.id = ?)`
      : "";
    const rows = database
      .prepare(
        `SELECT r.value_json, json_extract(c.value_json, '$.terminalId') AS parent
         FROM automation_runs r LEFT JOIN team_conversations c ON c.id = json_extract(r.value_json, '$.conversationId')
         WHERE r.automation_id = ? ${cursor} ORDER BY ${runTime} DESC, r.rowid DESC LIMIT ?`,
      )
      .iterate(id, ...(before ? [id, before] : []), limit + 1);
    return historyPage(
      rows.map((row) => {
        const run: AutomationRun = JSON.parse(String(row.value_json));
        if (typeof row.parent === "string") run.terminalId = row.parent;
        return run;
      }),
      limit,
    );
  }
  function automationHasIssueRun(
    id: string,
    target: string,
    issue: { number: number; url: string },
    at: number,
  ) {
    // Older runs predate target keys. Their URL still identifies the repository.
    return !!database
      .prepare(
        `SELECT 1 FROM automation_runs WHERE automation_id = ? AND trigger = 'issue' AND scheduled_at = ?
      AND json_extract(value_json, '$.issue.number') = ?
      AND (json_extract(value_json, '$.issueTarget') = ? OR
        (json_extract(value_json, '$.issueTarget') IS NULL AND json_extract(value_json, '$.issue.url') = ?)) LIMIT 1`,
      )
      .get(id, at, issue.number, target, issue.url);
  }
  function latestAutomationRun(id: string): AutomationRun | undefined {
    const row = database
      .prepare(
        `SELECT r.value_json FROM automation_runs r WHERE r.automation_id = ? ORDER BY ${runTime} DESC, r.rowid DESC LIMIT 1`,
      )
      .get(id) as { value_json: string } | undefined;
    return row ? JSON.parse(row.value_json) : undefined;
  }
  function automationHasTerminalRun(
    id: string,
    terminalId: string,
    conversationId?: string,
    previousId?: string,
  ): boolean {
    return !!database
      .prepare(
        `SELECT 1 FROM automation_runs WHERE json_extract(value_json, '$.terminalId') IN (?, ?) AND automation_id = ?
         UNION ALL SELECT 1 FROM automation_runs WHERE json_extract(value_json, '$.conversationId') = ? AND automation_id = ? LIMIT 1`,
      )
      .get(terminalId, previousId ?? null, id, conversationId ?? null, id);
  }
  function automationRun(id: string): AutomationRun | undefined {
    const row = database
      .prepare("SELECT value_json FROM automation_runs WHERE id = ?")
      .get(id) as { value_json: string } | undefined;
    return row ? JSON.parse(row.value_json) : undefined;
  }
  function legacyIssueSetups() {
    return database
      .prepare(
        `SELECT s.terminal_id AS terminalId, r.automation_id AS automationId, r.id AS runId
      FROM terminal_setups s CROSS JOIN automation_runs r ON json_extract(r.value_json, '$.terminalId') = s.terminal_id
      WHERE r.trigger = 'issue' AND json_extract(s.value_json,'$.automation') IS NULL`,
      )
      .all() as { terminalId: string; automationId: string; runId: string }[];
  }
  function recordAutomationSetup(
    runId: string,
    setupFailure?: AutomationRun["setupFailure"],
  ) {
    const run = automationRun(runId);
    if (run) putAutomationRun({ ...run, setupFailure });
  }
  function claimAutomationRun(value: AutomationRun): boolean {
    return (
      database
        .prepare("INSERT OR IGNORE INTO automation_runs VALUES (?, ?, ?, ?, ?)")
        .run(
          value.id,
          value.automationId,
          value.scheduledAt,
          value.trigger,
          JSON.stringify(value),
        ).changes !== 0
    );
  }
  function putAutomationRun(value: AutomationRun): void {
    database
      .prepare("UPDATE automation_runs SET value_json = ? WHERE id = ?")
      .run(JSON.stringify(value), value.id);
  }
  return {
    automations,
    replayAutomationOperation,
    putAutomation,
    automationIssueStart,
    observeIssueTarget,
    regenerateAutomationToken,
    deleteAutomation,
    automationHistory,
    automationHasIssueRun,
    latestAutomationRun,
    automationHasTerminalRun,
    automationRun,
    claimAutomationRun,
    recordAutomationSetup,
    legacyIssueSetups,
    putAutomationRun,
  };
}
