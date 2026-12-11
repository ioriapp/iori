import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { relative } from "node:path";
import {
  cliWorkState,
  creationOrder,
  type RequestParamsByMethod,
  type Response,
  type TerminalCloseAllResult,
  type TerminalCloseWorking,
  type TerminalSummary,
} from "@iori/protocol";
import type { HostServices } from "../handlers/context.ts";
import type { StoreContext } from "../store.ts";
import type { TeamChild } from "../teams/records.ts";

type Params = RequestParamsByMethod["terminal.closeAll"];
type Target = { summary: TerminalSummary; children: TeamChild[] };
const unfinished = (child: TeamChild) =>
  child.state !== "finished" && child.state !== "stopped";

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
    if (summary.teamChild || childTerminalIds.has(terminal.id)) return [];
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

const workOrder = { running: 0, approval: 1, question: 2 };

async function workingItems(host: HostServices, targets: Target[]) {
  const found: (TerminalCloseWorking & { at: number })[] = [];
  const seen = new Set<string>();
  for (const { summary, children } of targets) {
    const item = await terminalWorking(host, summary);
    if (item) found.push({ ...item, at: summary.createdAt });
    for (const child of children) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const status = child.terminalId
        ? host.terminalManager.summary(child.terminalId)?.cliStatus
        : undefined;
      const state = cliWorkState(status, child);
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

async function closeTarget(
  host: HostServices,
  context: StoreContext,
  { summary, children }: Target,
): Promise<boolean> {
  for (const child of children) {
    const stopped = await host.teamManager.stopChild(
      { ...context, operationId: randomUUID() },
      child.id,
    );
    if (
      !stopped.ok &&
      host.store.teamChildren().some((c) => c.id === child.id && unfinished(c))
    )
      return false;
  }
  const closed = await host.terminalManager.closeTerminal(
    { ...context, operationId: randomUUID() },
    summary.id,
    true,
  );
  return closed.ok;
}

async function inspectAndClose(
  host: HostServices,
  context: StoreContext,
  params: Params,
): Promise<Response<TerminalCloseAllResult>> {
  const targets = await closeTargets(host, params.paths);
  const result: TerminalCloseAllResult = {
    closedIds: [],
    failedIds: [],
    totalCount: targets.length,
  };
  const working = await workingItems(host, targets);
  const confirmed = params.confirmedIds
    ? new Set(params.confirmedIds)
    : undefined;
  if (
    working.length &&
    (!confirmed || working.some((item) => !confirmed.has(item.id)))
  ) {
    return {
      ok: true,
      result: { ...result, confirmationRequired: true, working },
    };
  }
  for (const target of targets) {
    const closed = await closeTarget(host, context, target).catch(() => false);
    (closed ? result.closedIds : result.failedIds).push(target.summary.id);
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
    // A concurrent preview may still need confirmation with these IDs.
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
