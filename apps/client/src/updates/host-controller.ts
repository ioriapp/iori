import { useSyncExternalStore } from "react";
import { uninstallFlow } from "./uninstall-flow.ts";
import {
  type MaintenanceParams,
  type MaintenanceKind,
  type MaintenancePlan,
  type MaintenanceStatus,
} from "@iori/protocol";
import release from "../../../../release-version.json";
import { connection } from "../connection.ts";
import { checkUpdate } from "./controller.ts";
import { randomUuid } from "../random-uuid.ts";

export const clientVersion = release.version;
type Target = MaintenanceParams["host.update.prepare"];
export function needsStop(plan: MaintenancePlan) {
  return (
    plan.targets.length > 0 || (!plan.canContinue && plan.hasOpenTerminals)
  );
}
type Operation = {
  status: MaintenanceStatus;
  instanceId?: string;
  sentOn?: string;
  /** This Client asked for it: only then can "unknown" mean the request was lost. */
  requestedHere?: boolean;
  includeWebUi?: boolean;
};
let operations: Record<string, Operation> = {};
const listeners = new Set<() => void>();
function change(hostKey: string, operation: Operation) {
  const current = operations[hostKey];
  // A ready, reconnected instance is stronger evidence than a late reply from
  // the previous instance. Keep that result when messages cross in flight.
  if (
    current?.status.operationId === operation.status.operationId &&
    current.status.phase === "succeeded" &&
    (operation.status.phase !== "succeeded" || !operation.status.webUiError)
  )
    return;
  const mismatch = (status: MaintenanceStatus) =>
    status.reason === "version_mismatch" ||
    status.webUiError === "version_mismatch";
  if (
    mismatch(operation.status) &&
    (current?.status.operationId !== operation.status.operationId ||
      !mismatch(current.status))
  )
    void checkUpdate(true);
  operations = { ...operations, [hostKey]: operation };
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useHostMaintenance(hostKey: string) {
  return useSyncExternalStore(subscribe, () => operations[hostKey]);
}
export function useHostOperations() {
  return useSyncExternalStore(subscribe, () => operations);
}
export function inProgress(status?: MaintenanceStatus) {
  return (
    !!status &&
    !status.plan &&
    status.phase !== "failed" &&
    status.phase !== "succeeded"
  );
}
export function sendingMaintenance(key: string, operation = operations[key]) {
  return Boolean(
    operation?.sentOn &&
    operation.sentOn === connection.connectionIdOf(key) &&
    inProgress(operation.status),
  );
}
export function startHostMaintenance() {
  const stop = connection.subscribeHostEvents((hostKey, event) => {
    const current = operations[hostKey];
    if (
      event.type === "host.maintenance.changed" &&
      event.status.kind === "uninstall"
    )
      return;
    if (event.type === "host.maintenance.changed") {
      change(hostKey, {
        instanceId:
          current?.status.operationId === event.status.operationId
            ? current.instanceId
            : connection.getSnapshot().observedHosts[hostKey]?.instanceId,
        sentOn:
          current?.status.operationId === event.status.operationId
            ? current.sentOn
            : undefined,
        requestedHere:
          current?.status.operationId === event.status.operationId &&
          current.requestedHere,
        includeWebUi:
          current?.status.operationId === event.status.operationId &&
          current.includeWebUi,
        status: event.status,
      });
    } else if (event.type === "snapshot" && current) {
      if (current.status.kind === "uninstall") {
        operations = { ...operations };
        delete operations[hostKey];
        for (const listener of listeners) listener();
        return;
      }
      const { status } = current;
      if (status.phase === "succeeded") return;
      if (
        (status.kind === "update" &&
          !current.includeWebUi &&
          event.host.version === status.version) ||
        (status.kind === "restart" &&
          event.host.instanceId &&
          event.host.instanceId !== current.instanceId)
      ) {
        change(hostKey, {
          ...current,
          status: {
            operationId: status.operationId,
            kind: status.kind,
            phase: "succeeded",
            ...(status.version ? { version: status.version } : {}),
          },
        });
        return;
      }
      void connection
        .requestHost(hostKey, "host.maintenance.status", {
          operationId: status.operationId,
        })
        .then((result) => {
          if (
            operations[hostKey]?.status.operationId !== status.operationId ||
            !result?.ok
          )
            return;
          if (result.result.status)
            change(hostKey, {
              ...operations[hostKey],
              status: result.result.status,
            });
          else if (
            operations[hostKey]?.status === status &&
            current.includeWebUi &&
            event.host.version === status.version &&
            status.phase !== "failed"
          )
            change(hostKey, {
              ...current,
              status: { ...status, phase: "succeeded", completed: ["host"] },
            });
          else if (
            operations[hostKey]?.status === status &&
            current.requestedHere &&
            status.phase !== "failed" &&
            !sendingMaintenance(hostKey)
          )
            // A received operation may briefly fail here before its status event arrives.
            change(hostKey, {
              ...operations[hostKey],
              status: { ...status, phase: "failed", reason: "request" },
            });
        })
        .catch(() => {});
    }
  });
  const stopConnection = connection.subscribe(() => {
    for (const [hostKey, operation] of Object.entries(operations)) {
      if (
        operation.sentOn &&
        (!connection.getSnapshot().connectedHosts.includes(hostKey) ||
          operation.sentOn !== connection.connectionIdOf(hostKey))
      )
        change(hostKey, { ...operation, sentOn: undefined });
    }
  });
  return () => {
    stopConnection();
    stop();
  };
}
export async function prepareHostMaintenance(
  hostKey: string,
  kind: MaintenanceKind,
  target?: Target,
): Promise<MaintenancePlan> {
  if (kind === "update" && !target) throw new Error("Missing update target");
  const result =
    kind === "update"
      ? await connection.requestHost(hostKey, "host.update.prepare", target!)
      : kind === "uninstall"
        ? await connection.requestHost(hostKey, "host.uninstall.prepare", {})
        : await connection.requestHost(hostKey, "host.restart.prepare", {});
  if (!result?.ok) throw new Error(result?.error.code ?? "prepare");
  return result.result;
}
export async function performHostMaintenance(
  hostKey: string,
  kind: MaintenanceKind,
  plan: MaintenancePlan,
  deleteData = false,
  target?: Target,
) {
  if (kind === "uninstall") {
    await uninstallFlow.open(hostKey);
    await uninstallFlow.start(hostKey, { deleteData });
    return;
  }
  if (kind === "update" && !target) throw new Error("Missing update target");
  // All entry points share the same reservation, made before the first await.
  if (
    sendingMaintenance(hostKey) ||
    inProgress(connection.getSnapshot().removals[hostKey]?.status) ||
    connection.isRevoked(hostKey) ||
    !connection.getSnapshot().connectedHosts.includes(hostKey)
  )
    return;
  const operationId = randomUuid();
  const status: MaintenanceStatus = {
    operationId,
    kind,
    phase: kind === "update" ? "downloading" : "restarting",
    ...(kind === "update" ? { version: target!.version } : {}),
  };
  const operation = {
    status,
    requestedHere: true,
    includeWebUi: target?.includeCoLocatedWebUi,
    sentOn: connection.connectionIdOf(hostKey),
    instanceId: connection.getSnapshot().observedHosts[hostKey]?.instanceId,
  };
  change(hostKey, operation);
  try {
    const input = {
      canContinue: plan.canContinue,
      targets: plan.targets.map((target) => target.id),
      hasOpenTerminals: plan.hasOpenTerminals,
      ...(plan.targets.every((target) => target.generation !== undefined)
        ? {
            generations: Object.fromEntries(
              plan.targets.map((target) => [target.id, target.generation!]),
            ),
          }
        : {}),
    };
    const result =
      kind === "update"
        ? await connection.requestHost(
            hostKey,
            "host.update",
            { ...input, ...target! },
            operationId,
          )
        : await connection.requestHost(
            hostKey,
            "host.restart",
            input,
            operationId,
          );
    if (operations[hostKey]?.status.operationId !== operationId) return;
    if (result?.ok) {
      change(hostKey, {
        ...operations[hostKey],
        sentOn:
          result.result.operationId === operationId
            ? operations[hostKey]?.sentOn
            : undefined,
        status: result.result,
      });
      return result.result.plan;
    }
    if (result && !result.ok) {
      const failed: MaintenanceStatus = {
        ...status,
        phase: "failed",
        reason:
          result.error.code === "version_mismatch"
            ? "version_mismatch"
            : "request",
      };
      change(hostKey, { ...operation, status: failed });
    }
  } catch {
    // A disconnected response is not an operation failure. Reconnection reads
    // the outcome; it never resends the update or restart.
  }
}

export function clearWebUiFailure(key: string) {
  const current = operations[key];
  if (
    !current ||
    current.status.kind !== "update" ||
    !current.status.webUiError
  )
    return;
  operations = { ...operations };
  delete operations[key];
  for (const listener of listeners) listener();
}

export function waitForHostUpdate(key: string) {
  const id = operations[key]?.status.operationId;
  return new Promise<MaintenanceStatus | undefined>((resolve) => {
    function done() {
      const status = operations[key]?.status;
      if (
        status?.operationId !== id ||
        !inProgress(status) ||
        (!sendingMaintenance(key) &&
          (status?.phase !== "restarting" ||
            connection.getSnapshot().connectedHosts.includes(key))) ||
        !connection
          .getSnapshot()
          .initial?.hosts.some((host) => host.publicKey === key)
      ) {
        stop();
        unsubscribe();
        resolve(status);
      }
    }
    const stop = subscribe(done);
    const unsubscribe = connection.subscribe(done);
    done();
  });
}
