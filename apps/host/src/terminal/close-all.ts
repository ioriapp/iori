import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { relative } from "node:path";
import {
  cliWorkState,
  creationOrder,
  type RequestParamsByMethod,
  type Response,
  type TerminalCloseAllResult,
  type TerminalClosedResult,
  type TerminalCloseItem,
  type TerminalCloseWorking,
  type TerminalSummary,
} from "@iori/protocol";
import type { HostServices } from "../handlers/context.ts";
import type { StoreContext } from "../store.ts";
import type { TeamChild } from "../teams/records.ts";

type Params = RequestParamsByMethod["terminal.closeAll"];
type Target = { summary: TerminalSummary; children: TeamChild[] };
const unfinished = (child: TeamChild) => child.state !== "finished";

async function pathCandidates(path: string) {
  return [path, await realpath(path).catch(() => path)];
}

async function closeTargets(
  host: HostServices,
  paths: string[],
): Promise<Target[]> {
  const { store, terminalManager } = host;
  const selected = (
    await Promise.all([...new Set(paths)].map(pathCandidates))
  ).flat();
  const byFolder = Map.groupBy(
    store.listTerminals(),
    (terminal) => store.terminalWorktree(terminal.id) ?? terminal.cwd,
  );
  const matching = (
    await Promise.all(
      [...byFolder].map(async ([folder, terminals]) => {
        const candidates = await pathCandidates(folder);
        return candidates.some((a) =>
          selected.some((b) => relative(a, b) === ""),
        )
          ? terminals
          : [];
      }),
    )
  )
    .flat()
    .sort(creationOrder);
  const children = store.teamChildren();
  const childTerminalIds = new Set(
    children.flatMap((child) => (child.terminalId ? [child.terminalId] : [])),
  );
  const byConversation = Map.groupBy(
    children.filter(unfinished).sort(creationOrder),
    (child) => child.conversation,
  );
  const conversations = new Map(
    store.teamConversations().map((c) => [c.terminalId, c.id]),
  );
  return matching.flatMap((terminal) => {
    const summary = terminalManager.summary(terminal.id) ?? terminal;
    if (
      summary.teamPreviousParent ||
      summary.teamChild ||
      childTerminalIds.has(terminal.id)
    )
      return [];
    const conversation =
      conversations.get(terminal.id) ?? summary.teamConversation;
    return [
      {
        summary,
        children: conversation ? (byConversation.get(conversation) ?? []) : [],
      },
    ];
  });
}

export function terminalWorkState(
  summary: TerminalSummary,
): TerminalCloseWorking["state"] | "check-shell" | undefined {
  if (summary.setup?.state === "running") return "running";
  if (summary.state !== "running") return undefined;
  if (summary.cli)
    return summary.cliResumePending
      ? undefined
      : cliWorkState(summary.cliStatus);
  if (summary.runCommand)
    return summary.runCommand.state === "running" ? "running" : undefined;
  return "check-shell";
}

async function terminalWorking(
  host: HostServices,
  summary: TerminalSummary,
): Promise<TerminalCloseWorking | undefined> {
  const state = terminalWorkState(summary);
  if (!state) return undefined;
  const name =
    summary.runCommand?.name ??
    (summary.teamConversation && !summary.teamChild && summary.teamName
      ? summary.teamName
      : summary.title || summary.shell);
  const { id } = summary;
  if (state !== "check-shell") return { id, name, state };
  const { busy, command } = await host.terminalManager.shellActivity(id);
  if (busy)
    return { id, name, state: "running", ...(command ? { command } : {}) };
}

const workOrder = { running: 0, approval: 1, question: 2, team: 3, idle: 4 };

function childWorking(host: HostServices, child: TeamChild) {
  if (child.state === "finished") return;
  const id = child.terminalId;
  const status = id ? host.terminalManager.summary(id)?.cliStatus : undefined;
  if (
    child.state === "reported" ||
    child.state === "failed" ||
    child.state === "stopped"
  )
    return id && host.terminalManager.isCliRunning(id)
      ? (cliWorkState(status) ?? "running")
      : undefined;
  return cliWorkState(status, child) ?? "running";
}

async function workingItems(host: HostServices, targets: Target[]) {
  const found: (TerminalCloseWorking & { at: number })[] = [];
  const seen = new Set<string>();
  for (const { summary, children } of targets) {
    const item = await terminalWorking(host, summary);
    if (item) found.push({ ...item, at: summary.createdAt });
    for (const child of children) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const state = childWorking(host, child);
      if (state)
        found.push({
          id: child.id,
          name: child.title,
          state,
          at: child.createdAt,
        });
    }
  }
  return found
    .sort((a, b) => workOrder[a.state] - workOrder[b.state] || a.at - b.at)
    .map(({ at: _at, ...item }) => item);
}

function closeTitle(summary: TerminalSummary, isTeamParent: boolean) {
  if (summary.runCommand) return { name: summary.runCommand.name };
  const cliName = summary.cli?.name;
  const rawTitle = summary.title.replace(/^\s*\|\s*/u, "").trim();
  if (!isTeamParent) return { name: rawTitle || cliName || summary.shell };

  const oscTitle =
    rawTitle !== cliName && rawTitle !== summary.shell ? rawTitle : "";
  const title = summary.teamGoal?.trim() || oscTitle;
  if (title) return { name: title, subtitle: summary.teamName || cliName };
  const name = summary.teamName || rawTitle || summary.shell;
  return { name, subtitle: cliName && cliName !== name ? cliName : undefined };
}

function closeOrder(item: TerminalCloseItem) {
  return Math.min(
    workOrder[item.state ?? (item.isTeamParent ? "team" : "idle")],
    workOrder[item.workingChildren?.[0]?.state ?? "idle"],
  );
}

function closeItems(targets: Target[], working: TerminalCloseWorking[]) {
  const byId = new Map(working.map((item) => [item.id, item]));
  const items = targets.map(({ summary, children }): TerminalCloseItem => {
    const isTeamParent = Boolean(
      summary.teamConversation && !summary.teamChild,
    );
    const own = byId.get(summary.id);
    // Children are already in creation order within each state.
    const workingChildren = children
      .flatMap(({ id }) => byId.get(id) ?? [])
      .sort((a, b) => workOrder[a.state] - workOrder[b.state]);
    return {
      id: summary.id,
      ...(summary.displayNumber !== undefined
        ? { displayNumber: summary.displayNumber }
        : {}),
      ...closeTitle(summary, isTeamParent),
      worktreePath: summary.worktreePath ?? summary.cwd,
      createdAt: summary.createdAt,
      isTeamParent,
      ...(own ? { state: own.state, command: own.command } : {}),
      ...(workingChildren.length ? { workingChildren } : {}),
    };
  });
  return items.sort(
    (a, b) => closeOrder(a) - closeOrder(b) || creationOrder(a, b),
  );
}

export async function closeTerminal(
  host: HostServices,
  context: StoreContext,
  {
    terminalId,
    confirm = false,
    confirmedIds,
  }: RequestParamsByMethod["terminal.close"],
): Promise<Response<TerminalClosedResult>> {
  const previous =
    host.store.terminalOperationResult<TerminalClosedResult>(context);
  if (previous) return { ok: true, result: previous };
  const parent = host.store.teamConversationByTerminal(terminalId);
  if (!parent || !host.store.terminalSummary(terminalId)) {
    if (
      host.store.isPreviousParent(terminalId) ||
      host.store.teamChildIdentityByTerminal(terminalId)
    )
      return { ok: false, error: { code: "invalid_request" } };
    return host.terminalManager.closeTerminal(context, terminalId, confirm);
  }
  const confirmed = new Set(confirmedIds);
  const summary = host.terminalManager.summary(terminalId);
  const own = summary && (await terminalWorking(host, summary));
  const activity = !confirm
    ? await host.terminalManager.shellActivity(terminalId)
    : undefined;
  const workingChildren: TerminalCloseWorking[] = [];
  try {
    const closed = await host.teamManager.closeParent(
      parent.id,
      terminalId,
      (children) => {
        workingChildren.length = 0;
        for (const child of children.sort(creationOrder)) {
          const state = childWorking(host, child);
          if (state)
            workingChildren.push({ id: child.id, name: child.title, state });
        }
        return confirm
          ? workingChildren.every((item) => confirmed.has(item.id))
          : !own && !activity?.busy && !workingChildren.length;
      },
    );
    if (!closed) {
      return {
        ok: true,
        result: {
          terminalId,
          confirmationRequired: true,
          isTeamParent: true,
          command: activity?.command ?? own?.command,
          workingChildren,
        },
      };
    }
    const result = { terminalId };
    host.store.saveTerminalOperationResult(context, result);
    return { ok: true, result };
  } catch {
    return { ok: false, error: { code: "internal_error" } };
  }
}

async function inspectAndClose(
  host: HostServices,
  context: StoreContext,
  params: Params,
): Promise<Response<TerminalCloseAllResult>> {
  const matches = await closeTargets(host, params.paths);
  const selected = params.terminalIds ? new Set(params.terminalIds) : undefined;
  const targets = selected
    ? matches.filter(({ summary }) => selected.has(summary.id))
    : matches;
  const result: TerminalCloseAllResult = {
    closedIds: [],
    failedIds: [],
    totalCount: targets.length,
  };
  const working = await workingItems(host, targets);
  const confirmed = new Set(params.confirmedIds);
  if (params.preview || working.some((item) => !confirmed.has(item.id))) {
    return {
      ok: true,
      result: {
        ...result,
        confirmationRequired: targets.length > 0,
        working,
        items: closeItems(targets, working),
      },
    };
  }
  for (const target of targets) {
    const closed = await closeTerminal(
      host,
      { ...context, operationId: randomUUID() },
      {
        terminalId: target.summary.id,
        confirm: true,
        confirmedIds: params.confirmedIds,
      },
    ).catch(() => undefined);
    if (closed?.ok && closed.result.confirmationRequired) {
      const refreshed = await inspectAndClose(host, context, {
        ...params,
        preview: true,
        terminalIds: targets.map((t) => t.summary.id),
      });
      if (refreshed.ok)
        return {
          ok: true,
          result: {
            ...refreshed.result,
            closedIds: result.closedIds,
            failedIds: result.failedIds,
          },
        };
      return refreshed;
    }
    (closed?.ok ? result.closedIds : result.failedIds).push(target.summary.id);
  }
  host.store.saveTerminalOperationResult(context, result);
  return { ok: true, result };
}

const pending = new Map<string, Promise<Response<TerminalCloseAllResult>>>();

export async function closeAllTerminals(
  host: HostServices,
  context: StoreContext,
  params: Params,
): Promise<Response<TerminalCloseAllResult>> {
  if (params.preview) return inspectAndClose(host, context, params);
  const previous =
    host.store.terminalOperationResult<TerminalCloseAllResult>(context);
  if (previous) return { ok: true, result: previous };
  const key = JSON.stringify([
    host.root,
    context.clientPublicKey,
    context.operationId,
  ]);
  const active = pending.get(key);
  if (active) {
    // The active request may return without closing if it needs confirmation.
    await active;
    return closeAllTerminals(host, context, params);
  }
  const operation = inspectAndClose(host, context, params);
  pending.set(key, operation);
  try {
    return await operation;
  } finally {
    pending.delete(key);
  }
}
