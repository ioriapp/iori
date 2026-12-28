import type { HostInfo } from "@iori/protocol";
import { connection } from "../connection.ts";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { TriangleAlert } from "lucide-react";
import {
  resumeConnectedHostUpdate,
  connectedHostUpdates,
  confirmConnectedHostUpdate,
  watchConnectedHostUpdates,
  type ConnectedHostUpdate,
} from "./connected-hosts.ts";
import {
  clientVersion,
  useHostMaintenance,
  needsStop,
  sendingMaintenance,
  canUpdateHost,
  prepareHostMaintenance,
  performHostMaintenance,
  useHostOperations,
} from "./host-controller.ts";
import {
  failures,
  updateSteps,
  HostMaintenanceStopWarning,
  HostMaintenanceProgress,
  HostMaintenanceWork,
} from "./HostMaintenanceDetails.tsx";

export function ConnectedHostUpdates({
  t,
  onOpenTerminal,
}: {
  t: (key: string) => string;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
}) {
  const items = useSyncExternalStore(
    connectedHostUpdates.subscribe,
    connectedHostUpdates.getSnapshot,
  );
  const [dismissed, setDismissed] = useState(false);
  const dismiss = () => setDismissed(true);
  useEffect(() => {
    void resumeConnectedHostUpdate().catch(() => {});
  }, []);
  useEffect(() => {
    if (dismissed) return;
    return watchConnectedHostUpdates();
  }, [dismissed]);
  return (
    <HostUpdatesDialog
      items={items}
      open={!dismissed && items.length > 0}
      dismiss={dismiss}
      onConfirm={(item) => void confirmConnectedHostUpdate(item.host.publicKey)}
      onOpenTerminal={onOpenTerminal}
      t={t}
    />
  );
}

type DialogProps = {
  trigger?: HTMLButtonElement;
  t: (key: string) => string;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
  dismiss: () => void;
};
export function HostBulkUpdateDialog({
  hosts,
  ...props
}: DialogProps & { hosts: HostInfo[] }) {
  const [items, setItems] = useState<ConnectedHostUpdate[]>(() =>
    hosts.map((host) => ({ host, state: "checking" })),
  );
  const [started, setStarted] = useState(false);
  const operations = useHostOperations();
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  function change(key: string, patch: Partial<ConnectedHostUpdate>) {
    setItems((rows) =>
      rows.map((row) =>
        row.host.publicKey === key ? { ...row, ...patch } : row,
      ),
    );
  }
  async function check(host: HostInfo, retry = false) {
    const key = host.publicKey;
    change(key, { state: "checking", error: undefined, plan: undefined });
    try {
      const plan = await prepareHostMaintenance(key, "update");
      if (plan.error) change(key, { state: "failed", error: plan.error });
      else if (retry && !needsStop(plan))
        submit({ host, state: "confirmation", plan });
      else change(key, { state: "confirmation", plan });
    } catch {
      change(key, { state: "failed", error: "request" });
    }
  }
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    for (const host of hosts) void check(host);
  }, [hosts]);
  function submit(item: ConnectedHostUpdate) {
    const key = item.host.publicKey;
    if (!item.plan || !canUpdateHost(key)) return;
    setStarted(true);
    change(key, { state: "submitted", error: undefined });
    void performHostMaintenance(key, "update", item.plan).then((plan) => {
      if (plan) change(key, { state: "confirmation", plan });
    });
  }
  const rows = items.map((item): ConnectedHostUpdate => {
    const key = item.host.publicKey;
    if (sendingMaintenance(key, operations[key]))
      return { ...item, state: "submitted", error: undefined };
    if (item.state === "submitted") return item;
    if (!state.connectedHosts.includes(key))
      return { ...item, state: "disconnected", error: undefined };
    if (!canUpdateHost(key)) {
      if (state.observedHosts[key]?.maintenanceAvailable === false)
        return { ...item, state: "failed", error: "service" };
      return { ...item, state: "current", error: undefined };
    }
    return item;
  });
  return (
    <HostUpdatesDialog
      {...props}
      open
      items={rows}
      started={started}
      onConfirm={submit}
      onRetry={(host) => void check(host, true)}
    />
  );
}

function HostUpdatesDialog({
  items,
  open,
  dismiss,
  t,
  onConfirm,
  onRetry,
  onOpenTerminal,
  started = true,
  trigger,
}: DialogProps & {
  items: ConnectedHostUpdate[];
  open: boolean;
  started?: boolean;
  onConfirm: (item: ConnectedHostUpdate) => void;
  onRetry?: (host: HostInfo) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const stop = items.filter(
    (item) =>
      item.state === "confirmation" && item.plan && needsStop(item.plan),
  );
  const ready = items.filter(
    (item) =>
      item.state === "confirmation" && item.plan && !needsStop(item.plan),
  );
  return (
    <Dialog open={open} onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        className="max-h-[min(43.75rem,calc(100dvh-1.5rem))] w-[min(35rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-lg border border-border bg-popover text-sm shadow-md sm:max-w-140 [&_[data-slot=dialog-footer]]:flex-wrap"
        showCloseButton={false}
        data-iori-view={onRetry ? "host-bulk-update" : "connected-host-updates"}
        onCloseAutoFocus={(event) => {
          if (!trigger?.isConnected) return;
          event.preventDefault();
          trigger.focus({ preventScroll: true });
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("Update iori Host")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("Update iori Host")}
          </DialogDescription>
        </DialogHeader>
        <div
          data-slot="dialog-body"
          className="-mx-5 grid min-h-0 flex-1 content-start gap-0 divide-y divide-border overflow-y-auto px-5"
        >
          {items.map((item) => (
            <HostUpdateRow
              key={item.host.publicKey}
              item={item}
              t={t}
              onConfirm={() => onConfirm(item)}
              onRetry={onRetry}
              onOpenTerminal={(hostKey, terminalId) => {
                dismiss();
                onOpenTerminal(hostKey, terminalId);
              }}
            />
          ))}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" ref={cancel}>
              {t(started ? "Close" : "Cancel")}
            </Button>
          </DialogClose>
          {stop.length >= 2 && (
            <Button
              variant="destructive"
              onClick={() => {
                stop.forEach(onConfirm);
              }}
            >
              {t("Stop all and update")}
            </Button>
          )}
          {ready.length > 0 && (
            <Button onClick={() => ready.forEach(onConfirm)}>
              {t("Update ({count})").replace("{count}", String(ready.length))}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HostUpdateRow({
  item,
  t,
  onOpenTerminal,
  onConfirm,
  onRetry,
}: {
  onRetry?: (host: HostInfo) => void;
  item: ConnectedHostUpdate;
  onConfirm: () => void;
  t: (key: string) => string;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
}) {
  const operation = useHostMaintenance(item.host.publicKey);
  const status = item.state === "submitted" ? operation?.status : undefined;
  const reason = item.error ?? status?.reason;
  const pending = Boolean(
    status && status.phase !== "failed" && status.phase !== "succeeded",
  );
  return (
    <section
      className="min-w-0 py-4 first:pt-0 last:pb-0"
      data-iori-update-host={item.host.publicKey}
    >
      <div className="pb-3">
        <h2
          className="m-0 font-heading text-sm font-semibold wrap-anywhere text-foreground"
          title={item.host.hostName}
        >
          {item.host.hostName}
        </h2>
      </div>
      <div className="grid gap-3 wrap-anywhere">
        {item.state === "checking" && (
          <p
            className="m-0 inline-flex items-center gap-2 text-muted-foreground"
            role="status"
            data-iori-state="host-checking"
          >
            <Spinner aria-hidden="true" />
            {t("Checking")}
          </p>
        )}
        {item.state === "current" && (
          <p className="m-0" role="status" data-iori-state="host-current">
            {t("You are up to date")}
          </p>
        )}
        {item.state === "unknown-version" && (
          <p
            role="alert"
            className="m-0 text-xs leading-relaxed text-status-failed-text wrap-anywhere"
          >
            {t(
              "Could not check the iori Host version. Try updating from Version in settings.",
            )}
          </p>
        )}
        {item.state === "disconnected" && (
          <div
            className="grid grid-cols-[1rem_minmax(0,1fr)] items-start gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/35 p-3 text-sm"
            role="alert"
            data-iori-state="host-disconnected"
          >
            <TriangleAlert
              className="mt-0.5 size-4 text-status-failed-text"
              aria-hidden="true"
            />
            <div className="grid min-w-0 gap-1">
              <p className="m-0 font-semibold text-status-failed-text">
                {t("Could not connect to the Host.")}
              </p>
              <p className="m-0 text-foreground">
                {t("Check that the Host is running.")}
              </p>
            </div>
          </div>
        )}
        {item.state === "confirmation" && item.plan && (
          <>
            <p className="m-0">
              {t("{name} will be updated from {from} to {to}.").replace(
                /\{(name|from|to)\}/gu,
                (_, key: "name" | "from" | "to") =>
                  ({
                    name: item.host.hostName,
                    from: item.host.version ?? "",
                    to: clientVersion,
                  })[key],
              )}
            </p>
            {needsStop(item.plan) && (
              <>
                <HostMaintenanceStopWarning
                  plan={item.plan}
                  kind="update"
                  t={t}
                />
                <HostMaintenanceWork
                  plan={item.plan}
                  hostKey={item.host.publicKey}
                  t={t}
                  onOpenTerminal={onOpenTerminal}
                />
                <div className="flex justify-end">
                  <Button
                    variant="destructive"
                    data-iori-action="connected-hosts-confirm"
                    onClick={onConfirm}
                  >
                    {t("Stop and update")}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        {status && (
          <HostMaintenanceProgress
            hostKey={item.host.publicKey}
            status={status}
            pending={pending}
            t={t}
          />
        )}
        {item.error && (
          <p className="m-0" role="status">
            {t("Could not update iori Host")}
          </p>
        )}
        {reason && (
          <p
            role="alert"
            className="m-0 text-xs leading-relaxed text-status-failed-text wrap-anywhere"
            data-iori-state="host-maintenance-error"
          >
            {t(failures[reason] ?? failures.request!)}
            {status?.stage && updateSteps[status.stage] && (
              <span className="block">
                {t(updateSteps[status.stage]!)} · {t("Failed")}
                {status.osError && status.osError !== "unknown"
                  ? ` (${status.osError})`
                  : ""}
              </span>
            )}
          </p>
        )}
        {onRetry &&
          (item.state === "failed" ||
            item.state === "disconnected" ||
            status?.phase === "failed") && (
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => onRetry(item.host)}>
                {t("Retry")}
              </Button>
            </div>
          )}
      </div>
    </section>
  );
}
