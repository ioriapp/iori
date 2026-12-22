import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import type {
  CliListResult,
  CliSummary,
  CliUsageSourceInfo,
  Event,
  UsageMappingRule,
} from "@iori/protocol";
import { updateCliIconDefinitions } from "./cli-icon-images.ts";
import { connection, type HostResponse } from "./connection.ts";
import { refreshUsage as refreshCliUsage } from "./usage/refresh.ts";

/** New selections exclude hidden and unavailable CLIs; saved values keep using all. */
export function pickerClis<T extends CliSummary>(clis: T[]): T[] {
  return clis.filter((cli) => !cli.hidden && !cli.missing);
}

type CliListEvent = Extract<
  Event,
  {
    type:
      | "cli.version"
      | "cli.order.changed"
      | "cli.usage"
      | "cli.usage.mappings.changed"
      | "cli.hidden.changed"
      | "terminal.created";
  }
>;

function applyChange(list: CliListResult, event: CliListEvent): CliListResult {
  if (event.type === "cli.version") {
    if (list.shell !== event.shell) return list;
    return {
      ...list,
      clis: list.clis.map((cli) =>
        cli.id === event.cliId
          ? {
              ...cli,
              version: event.version,
              ...(event.launchEffort === undefined
                ? {}
                : { launchEffort: event.launchEffort }),
            }
          : cli,
      ),
    };
  }
  if (event.type === "terminal.created")
    return event.terminal.cli
      ? { ...list, lastUsedId: event.terminal.cli.id }
      : list;
  if (event.type === "cli.order.changed") {
    const positions = new Map(event.order.map((id, index) => [id, index]));
    return {
      ...list,
      clis: [...list.clis].sort(
        (a, b) =>
          (positions.get(a.id) ?? event.order.length) -
          (positions.get(b.id) ?? event.order.length),
      ),
    };
  }
  if (event.type === "cli.usage") {
    const updateUsage = event.usage !== undefined || !event.pending;
    const usageSources = list.usageSources?.map((source) => {
      if (source.cli !== event.cliId) return source;
      let next: CliUsageSourceInfo =
        event.pending !== undefined
          ? { ...source, pending: event.pending }
          : event.usage
            ? { ...source, pending: false }
            : source;
      if (event.usagePools !== undefined) {
        const extraGroups = event.usagePools
          .map((pool) => pool.name)
          .filter((name) => name.length > 0);
        const namedGroups =
          extraGroups.length > 0
            ? [...new Set([...(next.namedGroups ?? []), ...extraGroups])]
            : next.namedGroups;
        next = {
          ...next,
          usagePools: event.usagePools,
          ...(namedGroups !== undefined ? { namedGroups } : {}),
        };
      }
      return next;
    });
    return {
      ...list,
      clis: updateUsage
        ? list.clis.map((cli) =>
            cli.id === event.cliId ? { ...cli, usage: event.usage } : cli,
          )
        : list.clis,
      ...(usageSources ? { usageSources } : {}),
    };
  }
  const fields =
    event.type === "cli.usage.mappings.changed"
      ? { usageMappings: event.mappings }
      : { hidden: event.hidden };
  return {
    ...list,
    clis: list.clis.map((cli) =>
      cli.id === event.cliId ? { ...cli, ...fields } : cli,
    ),
  };
}

type ListState = {
  hostKey: string;
  list: CliListResult;
  error: boolean;
  pendingChanges?: CliListEvent[];
};
type ListUpdate =
  | { type: "reading" | "failed" }
  | { type: "received"; list: CliListResult }
  | { type: "changed"; event: CliListEvent };

/** Only events received during a scan take precedence over that snapshot. */
export function updateCliList(
  current: ListState,
  hostKey: string,
  update: ListUpdate,
): ListState {
  switch (update.type) {
    case "reading":
      return {
        ...(current.hostKey === hostKey
          ? current
          : { hostKey, list: empty, error: false }),
        pendingChanges: [],
      };
    case "received":
      return {
        hostKey,
        list: (current.pendingChanges ?? []).reduce(applyChange, update.list),
        error: false,
      };
    case "failed":
      return {
        hostKey,
        list: current.hostKey === hostKey ? current.list : empty,
        error: true,
      };
    case "changed":
      if (current.hostKey !== hostKey) return current;
      return {
        ...current,
        // A change alone does not complete the first scan.
        list:
          current.list === empty
            ? empty
            : applyChange(current.list, update.event),
        pendingChanges: current.pendingChanges?.concat(update.event),
      };
  }
}

const empty: CliListResult = { clis: [] };
type CliResponse = HostResponse<CliListResult>;

// Shared by direct callers and every hook on one Host event stream.
export class CliListStore {
  private state: ListState;
  private listeners = new Set<() => void>();
  private pending?: Promise<CliResponse>;
  private refreshing = false;
  private valid = false;
  private load?: (refresh: boolean) => Promise<CliResponse>;
  private versions = new Map<string, Extract<Event, { type: "cli.version" }>>();
  constructor(
    hostKey: string,
    load: (refresh: boolean) => Promise<CliResponse>,
    previousList: CliListResult = empty,
  ) {
    this.state = { hostKey, list: previousList, error: false };
    this.load = load;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.state;
  private update(action: ListUpdate) {
    this.state = updateCliList(this.state, this.state.hostKey, action);
    for (const listener of this.listeners) listener();
  }
  change(event: Event) {
    if (event.type === "cli.version")
      this.versions.set(JSON.stringify([event.shell, event.cliId]), event);
    if (
      event.type === "cli.version" ||
      event.type === "cli.order.changed" ||
      event.type === "cli.hidden.changed" ||
      event.type === "cli.usage" ||
      event.type === "cli.usage.mappings.changed" ||
      (event.type === "terminal.created" && event.terminal.cli)
    )
      this.update({ type: "changed", event });
  }
  invalidate() {
    this.versions.clear();
    this.valid = false;
    this.pending = undefined;
  }
  disconnect() {
    // Keep the last display value, but never send a read on the old stream.
    this.invalidate();
    this.load = undefined;
  }
  read(refresh = false, force = false): Promise<CliResponse> {
    if (!this.load) return Promise.resolve(undefined);
    if (this.pending) {
      if (refresh && !this.refreshing) {
        this.refreshing = true;
        void refreshCliUsage(this.state.hostKey);
      }
      return this.pending;
    }
    if (!force && !refresh && this.valid)
      return Promise.resolve({ ok: true, result: this.state.list });
    this.valid = false;
    this.refreshing = refresh;
    const pending = this.load(refresh)
      .then((response) => {
        if (this.pending !== pending) return;
        if (!response?.ok) {
          this.update({ type: "failed" });
          return response;
        }
        const list = {
          ...response.result,
          clis: response.result.clis.map((cli) => {
            const version = this.versions.get(
              JSON.stringify([response.result.shell, cli.id]),
            );
            return version
              ? {
                  ...cli,
                  version: version.version,
                  ...(version.launchEffort === undefined
                    ? {}
                    : { launchEffort: version.launchEffort }),
                }
              : cli;
          }),
        };
        this.valid = true;
        updateCliIconDefinitions(this.state.hostKey, list.clis);
        this.update({ type: "received", list });
        return { ok: true as const, result: this.state.list };
      })
      .catch((error) => {
        if (this.pending === pending) this.update({ type: "failed" });
        throw error;
      })
      .finally(() => {
        if (this.pending === pending) this.pending = undefined;
      });
    this.pending = pending;
    this.update({ type: "reading" });
    return pending;
  }
  async reloadAfterChange() {
    await this.pending?.catch(() => undefined);
    await this.read(false, true).catch(() => undefined);
  }
}

const noSubscription = () => () => {};
const noList = () => undefined;

/** The Host's CLIs. `list` has the CLIs that can be launched; `all` also
 * has the user's definitions whose command the Host does not find. */
export function useCliList(hostKey: string, revision?: unknown) {
  const store = useSyncExternalStore(connection.subscribe, () =>
    connection.cliListOf(hostKey),
  );
  const value = useSyncExternalStore(
    store?.subscribe ?? noSubscription,
    store?.getSnapshot ?? noList,
  );
  useEffect(() => {
    void store?.read().catch(() => undefined);
  }, [store, revision]);
  const reload = useCallback(
    async (refreshUsage = false) => {
      if (store) await store.read(refreshUsage, true).catch(() => undefined);
      else if (hostKey)
        await connection
          .requestHost(
            hostKey,
            "cli.list",
            refreshUsage ? { refreshUsage: true } : {},
          )
          .catch(() => undefined);
    },
    [store, hostKey],
  );
  const reloadAfterChange = useCallback(async () => {
    await store?.reloadAfterChange();
  }, [store]);
  const applyHidden = useCallback(
    (cliId: string, hidden: boolean) =>
      store?.change({ type: "cli.hidden.changed", cliId, hidden }),
    [store],
  );
  const applyUsageMappings = useCallback(
    (cliId: string, mappings: UsageMappingRule[]) =>
      store?.change({ type: "cli.usage.mappings.changed", cliId, mappings }),
    [store],
  );
  const all = value?.list ?? empty;
  const list = useMemo(
    () =>
      all.clis.some((cli) => cli.missing)
        ? { ...all, clis: all.clis.filter((cli) => !cli.missing) }
        : all,
    [all],
  );
  const usageSources: CliUsageSourceInfo[] = useMemo(
    () => all.usageSources ?? [],
    [all.usageSources],
  );
  return {
    list,
    pickers: useMemo(() => ({ ...all, clis: pickerClis(all.clis) }), [all]),
    all,
    usageSources,
    error: value?.error ?? false,
    reload,
    reloadAfterChange,
    loading:
      Boolean(hostKey) &&
      (!value || (all === empty && (!value.error || !!value.pendingChanges))),
    applyHidden,
    applyUsageMappings,
  };
}
