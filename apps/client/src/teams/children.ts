import { useEffect, useMemo, useState } from "react";
import {
  childWorkState,
  type ChildSummary,
  type Event as HostEvent,
  type CliStatus,
  type TerminalListResult,
} from "@iori/protocol";
import { connection } from "../connection.ts";
import { isStalledCliStatus } from "../CliStatus.tsx";
import { isProblemChild } from "../navigation/status-view-model.ts";

export { isProblemChild };

// The visible list merges the snapshot with events that arrived while it was
// loading. Keep their identities separately for the initial notification seed.
const liveUpdates = new WeakMap<ChildSummary[], Set<string>>();
const partialLists = new WeakSet<ChildSummary[]>();
/** Some conversation has not delivered its first list, so a child found in
 * this list may be old rather than new. */
export function isPartialChildList(children: ChildSummary[]) {
  return partialLists.has(children);
}
export function isLiveChildUpdate(children: ChildSummary[], id: string) {
  return liveUpdates.get(children)?.has(id) ?? false;
}

export function useTeamChildren(
  connectedHosts: string[],
  terminals: Record<string, TerminalListResult>,
) {
  const [lists, setLists] = useState<Record<string, ChildSummary[]>>({});
  const scopes = useMemo(
    () =>
      connectedHosts.map((host) => {
        const list = terminals[host];
        const conversations = new Set<string>();
        for (const terminal of list?.terminals ?? []) {
          if (terminal.teamConversation && !terminal.teamChild)
            conversations.add(terminal.teamConversation);
        }
        return { host, conversations: [...conversations], known: !!list };
      }),
    [connectedHosts, terminals],
  );
  const scopeKey = JSON.stringify(scopes);
  useEffect(() => {
    let active = true;
    const handlers = new Map<string, (event: HostEvent) => void>();
    const stop = connection.subscribeHostEvents((host, event) =>
      handlers.get(host)?.(event),
    );
    for (const { host, conversations, known } of scopes) {
      const missing = new Set(conversations);
      const changed = new Set<string>();
      let pending = false;
      let individual = conversations.length === 1;
      const show = (
        children: ChildSummary[],
        live = false,
        removed: string[] = [],
      ) => {
        const partial = !known || missing.size > 0;
        setLists((current) => {
          // Retain closed-conversation identities until explicitly removed.
          const merged = new Map(
            (current[host] ?? []).map((child) => [child.id, child]),
          );
          const ids = new Set(liveUpdates.get(current[host]));
          for (const id of removed) {
            merged.delete(id);
            ids.delete(id);
          }
          for (const child of children) {
            merged.set(child.id, child);
            if (live) ids.add(child.id);
          }
          const list = [...merged.values()];
          liveUpdates.set(list, ids);
          if (partial) partialLists.add(list);
          return { ...current, [host]: list };
        });
      };
      const fetchMissing = async () => {
        pending = true;
        try {
          if (!individual) {
            const result = await connection.requestHost(
              host,
              "teams.children",
              {},
            );
            if (!active) return;
            if (result?.ok) {
              const children = result.result.children.filter(
                (child) =>
                  missing.has(child.conversation) && !changed.has(child.id),
              );
              missing.clear();
              show(children);
              return;
            }
            if (result?.error.code !== "invalid_request") return;
            // Older Hosts that require a conversation still publish one batch.
            individual = true;
          }
          const results = await Promise.all(
            [...missing].map(async (conversation) => {
              const result = await connection
                .requestHost(host, "teams.children", { conversation })
                .catch(() => undefined);
              return result?.ok
                ? { conversation, children: result.result.children }
                : undefined;
            }),
          );
          if (!active) return;
          const children: ChildSummary[] = [];
          for (const result of results) {
            if (!result) continue;
            missing.delete(result.conversation);
            for (const child of result.children)
              if (!changed.has(child.id)) children.push(child);
          }
          if (children.length || !missing.size) show(children);
        } finally {
          pending = false;
          if (!missing.size) changed.clear();
        }
      };
      handlers.set(host, (event) => {
        if (event.type === "teams.children.removed") {
          if (missing.size) {
            for (const id of event.ids) changed.add(id);
          }
          show([], false, event.ids);
        } else if (
          event.type === "teams.child.updated" ||
          event.type === "teams.children"
        ) {
          const children =
            event.type === "teams.child.updated"
              ? [event.child]
              : event.children;
          // Updates and removals win over an older in-flight snapshot.
          if (missing.size) {
            for (const child of children) changed.add(child.id);
          }
          show(children, true);
        }
        // Retry a failed request on a later event, never on a timer.
        if (missing.size && !pending) void fetchMissing().catch(() => {});
      });
      if (missing.size) void fetchMissing().catch(() => {});
      else show([]);
    }
    return () => {
      active = false;
      stop();
    };
  }, [scopeKey]);
  return lists;
}
export function childStatus(
  child: Pick<ChildSummary, "state" | "cliStatus" | "waiting" | "stoppedBy">,
): {
  label: string;
  description?: string;
  stalledSince?: number;
  state: "active" | "waiting" | "stopped" | "done" | "failed";
} {
  if (child.state === "finished")
    return {
      state: "done",
      label: "Finished",
    };
  if (child.state === "stopped")
    return {
      state: "stopped",
      label: "Stopped",
      description: child.stoppedBy
        ? (
            {
              user: "User action",
              parent: "Orchestrator action",
              host_restart: "Host restart",
              parent_exit: "Orchestrator exited",
            } as const
          )[child.stoppedBy]
        : undefined,
    };
  if (child.state === "failed") return { state: "failed", label: "Failed" };
  if (child.state === "starting") return { state: "active", label: "Starting" };
  if (child.state === "waiting")
    return {
      state: "stopped",
      label: "Waiting",
      description:
        child.waiting === "capacity"
          ? "No free slot"
          : child.waiting === "candidates"
            ? "No available candidate"
            : undefined,
    };
  const work = childWorkState(child);
  if (work === "approval" || work === "question")
    return {
      state: "waiting",
      label: work === "question" ? "Question" : "Approval",
    };
  if (child.state === "reported" && work !== "running")
    return { state: "done", label: "Reported" };
  if (work === "running") {
    const description =
      child.state === "reported" || child.state === "question"
        ? child.state === "reported"
          ? "Reported"
          : "Question"
        : undefined;
    if (isStalledCliStatus(child.cliStatus)) {
      return {
        state: "waiting",
        label: "Not responding",
        stalledSince: child.cliStatus.stalledSince,
        description,
      };
    }
    return {
      state: "active",
      label: "Running",
      description,
    };
  }
  return { state: "active", label: "Running" };
}
export function childCliStatus(child: ChildSummary): CliStatus {
  const status = childStatus(child);
  if (status.stalledSince !== undefined) {
    return {
      state: "active",
      since: child.startedAt ?? 0,
      stalledSince: status.stalledSince,
    };
  }
  return {
    state: status.state === "failed" ? "done" : status.state,
    since: child.startedAt ?? 0,
    ...(status.state === "failed" ? { outcome: "failure" } : {}),
  };
}

export function visibleChildrenWhenCollapsed(
  children: readonly ChildSummary[],
  activeTerminalId?: string,
): ChildSummary[] {
  return children.filter(
    (child) =>
      isProblemChild(child) ||
      Boolean(activeTerminalId && child.terminalId === activeTerminalId),
  );
}

export function childRank(
  child: Pick<ChildSummary, "state" | "decision">,
): number {
  return (child.state === "reported" && !child.decision) ||
    child.state === "question" ||
    child.state === "failed"
    ? 0
    : child.state === "waiting"
      ? 2
      : 1;
}
