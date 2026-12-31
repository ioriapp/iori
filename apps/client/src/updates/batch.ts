import { useSyncExternalStore } from "react";
import {
  type HostInfo,
  type MaintenancePlan,
  type UpdateChannel,
} from "@iori/protocol";
import { connection } from "../connection.ts";
import {
  hasWebEdits,
  webUpdates,
  type WebUpdates,
  WebRequestError,
} from "../web-session.ts";
import {
  acceptWebStatus,
  checkUpdate,
  downloadUpdate,
  installUpdate,
} from "./controller.ts";
import { localHostChannel, setLocalHostChannel } from "./releases.ts";
import {
  needsStop,
  clearWebUiFailure,
  performHostMaintenance,
  prepareHostMaintenance,
  waitForHostUpdate,
} from "./host-controller.ts";

export type Item = {
  key: string;
  host?: HostInfo;
  name: string;
  current?: string;
  target?: string;
  notes?: string | null;
  channel: UpdateChannel;
  offline?: boolean;
  manual?: boolean;
  source?: boolean;
  updateWeb?: boolean;
  updateHost?: boolean;
  unknown?: boolean;
};
type Prepared = { item: Item; plan?: MaintenancePlan };
type State = {
  busy: boolean;
  errors: Record<string, string>;
  webErrors: Record<string, string | undefined>;
  channelFailures: Record<string, UpdateChannel | undefined>;
  pending: string[];
  dialog?: { plans: Prepared[]; bulk: boolean; trigger: HTMLButtonElement };
  webTarget?: string;
  reload?: string;
  beforeUpdate?: { plans: Prepared[]; bulk: boolean };
};
let state: State = {
  busy: false,
  errors: {},
  webErrors: {},
  channelFailures: {},
  pending: [],
};
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useBatch() {
  return useSyncExternalStore(subscribe, () => state);
}
function change(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}
function error(key: string, reason: string) {
  change({ errors: { ...state.errors, [key]: reason } });
}
function webError(key: string, code: string) {
  change({ webErrors: { ...state.webErrors, [key]: code } });
  if (code === "version_mismatch") void checkUpdate(true);
}
function webFailure(cause: unknown) {
  if (cause instanceof WebRequestError) {
    if (cause.status === 403) return "denied";
    if (cause.status === 502)
      return cause.code === "verification" ? "verification" : "source";
  }
  return "web";
}
export function cancelBatch() {
  change({
    dialog: undefined,
    beforeUpdate: undefined,
    pending: [],
    busy: false,
  });
}
export function requiresStop({ plan }: Prepared) {
  return !!plan && needsStop(plan);
}
function target(item: Item) {
  return {
    version: item.target!,
    ...(item.updateWeb ? { includeCoLocatedWebUi: true } : {}),
  };
}
export async function prepare(
  items: Item[],
  bulk: boolean,
  trigger: HTMLButtonElement,
) {
  if (state.busy || state.webTarget) return;
  const errors = { ...state.errors };
  const webErrors = { ...state.webErrors };
  const channelFailures = { ...state.channelFailures };
  const pending = items.map((item) => item.key);
  for (const key of pending) {
    delete errors[key];
    delete webErrors[key];
    delete channelFailures[key];
  }
  change({ busy: true, pending, errors, webErrors, channelFailures });
  const plans: Prepared[] = await Promise.all(
    items.map(async (item): Promise<Prepared> => {
      if (!item.updateHost) return { item };
      try {
        const plan = await prepareHostMaintenance(
          item.key,
          "update",
          target(item),
        );
        if (plan.error) error(item.key, plan.error);
        if (plan.error === "version_mismatch") void checkUpdate(true);
        return { item, plan };
      } catch (cause) {
        const mismatch =
          cause instanceof Error && cause.message === "version_mismatch";
        if (mismatch) void checkUpdate(true);
        error(item.key, mismatch ? "version_mismatch" : "request");
        return { item };
      }
    }),
  );
  const ready = plans.filter(({ item }) => !state.errors[item.key]);
  if (ready.some(requiresStop))
    change({ dialog: { plans: ready, bulk, trigger } });
  else await run(ready, bulk);
}
export function confirmBatch(skip: boolean) {
  if (!state.dialog) return;
  const { plans, bulk } = state.dialog;
  void run(
    plans.filter((p) => !skip || !requiresStop(p)),
    bulk,
  );
}
function run(plans: Prepared[], bulk: boolean) {
  if (
    plans.some(
      ({ item }) => item.source && (item.key === "web" || item.updateWeb),
    ) &&
    hasWebEdits()
  ) {
    change({ dialog: undefined, beforeUpdate: { plans, bulk } });
    return;
  }
  return executeBatch(plans, bulk);
}
export function resumeBatch() {
  if (!state.beforeUpdate) return;
  const { plans, bulk } = state.beforeUpdate;
  change({ beforeUpdate: undefined });
  void executeBatch(plans, bulk);
}
async function executeBatch(plans: Prepared[], bulk: boolean) {
  change({ dialog: undefined, pending: plans.map((p) => p.item.key) });
  const execute = async ({ item, plan }: Prepared) => {
    const { key, host } = item;
    try {
      if (
        host &&
        (!connection.getSnapshot().connectedHosts.includes(key) ||
          connection.isRevoked(key))
      )
        throw new Error("disconnected");
      if (key === "pc") {
        if (bulk) await downloadUpdate();
        else await installUpdate();
      } else if (host && plan) {
        const changed = await performHostMaintenance(
          key,
          "update",
          plan,
          false,
          target(item),
        );
        if (!changed) {
          const result = await waitForHostUpdate(key);
          // Persist a locally selected or auto-followed prerelease channel once
          // a pre-0.1.207 Host upgrades to a version that supports it.
          const desired =
            !host.updateChannel && item.channel === "prerelease"
              ? "prerelease"
              : localHostChannel(key);
          if (desired && result?.phase === "succeeded") {
            const saved = await connection
              .requestHost(key, "host.update.channel.set", { channel: desired })
              .catch(() => null);
            if (saved?.ok) {
              connection.updateHostInfo(key, {
                updateChannel: saved.result.channel,
              });
              setLocalHostChannel(key, undefined);
            }
          }
          if (
            item.source &&
            item.updateWeb &&
            result &&
            !result.plan &&
            !result.webUiError &&
            result.phase !== "failed"
          )
            change({ webTarget: item.target });
        }
      } else if (host) {
        if (item.source) change({ webTarget: item.target });
        const response = await connection.requestHost(key, "webUi.update", {
          version: item.target,
        });
        if (!response?.ok) {
          if (item.source && !response) return;
          if (item.source) change({ webTarget: undefined });
          webError(key, response?.error.code ?? "request_failed");
          return;
        }
        clearWebUiFailure(key);
        const { installed, running, publicUrl, version } = response.result;
        connection.updateHostInfo(key, {
          coLocatedWebUi: { installed, running, publicUrl, version },
        });
      } else {
        try {
          const result = await webUpdates.apply(item.target!);
          change({ webTarget: item.target });
          webProgress(result);
        } catch (cause) {
          if (
            cause instanceof TypeError ||
            (cause instanceof WebRequestError &&
              !cause.code &&
              [502, 503].includes(cause.status))
          ) {
            change({ webTarget: item.target });
          } else throw cause;
        }
      }
    } catch (cause) {
      if (
        cause instanceof WebRequestError &&
        cause.code &&
        cause.status !== 403
      )
        webError(key, cause.code);
      else error(key, host ? "request" : webFailure(cause));
    } finally {
      change({ pending: state.pending.filter((k) => k !== key) });
    }
  };
  await Promise.all(plans.filter((p) => !p.item.source).map(execute));
  await Promise.all(plans.filter((p) => p.item.source).map(execute));
  change({ busy: false });
}
export function webProgress(result: WebUpdates) {
  acceptWebStatus(result);
  if (result.phase === "failed") {
    webError("web", result.error ?? "web");
    change({ webTarget: undefined, busy: false });
  } else if (result.version === state.webTarget || result.phase === "succeeded")
    change({ webTarget: undefined, reload: state.webTarget, busy: false });
}
export async function changeChannel(item: Item, channel: UpdateChannel) {
  const { key, host } = item;
  if (state.busy || state.webTarget) return;
  change({
    busy: true,
    errors: { ...state.errors, [key]: "" },
    webErrors: { ...state.webErrors, [key]: undefined },
    channelFailures: { ...state.channelFailures, [key]: undefined },
  });
  try {
    if (host) {
      const result = await connection.requestHost(
        key,
        "host.update.channel.set",
        { channel },
      );
      if (!result?.ok) {
        // Pre-0.1.207 Hosts do not implement host.update.channel.set yet. Keep
        // the selection locally so the user can still update the Host to a
        // newer version, then persist it on the Host right after upgrade.
        const code = result?.error.code;
        if (
          host.updateChannel === undefined &&
          (code === "unsupported" || code === "invalid_request")
        ) {
          setLocalHostChannel(key, channel);
          await checkUpdate(true);
          return;
        }
        throw new Error();
      }
      setLocalHostChannel(key, undefined);
      connection.updateHostInfo(key, { updateChannel: result.result.channel });
    } else acceptWebStatus(await webUpdates.channel(channel));
    await checkUpdate(true);
  } catch (cause) {
    change({ channelFailures: { ...state.channelFailures, [key]: channel } });
    error(key, host ? "request" : webFailure(cause));
  } finally {
    change({ busy: false });
  }
}
