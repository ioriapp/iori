import type { HostInfo, MaintenanceStatus } from "@iori/protocol";
import { connection } from "../connection.ts";
import {
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { FieldRow } from "../components/page-layout.tsx";
import { Check, TriangleAlert } from "lucide-react";
import {
  resumeConnectedHostUpdate,
  connectedHostUpdates,
  confirmConnectedHostUpdate,
  watchConnectedHostUpdates,
  type ConnectedHostUpdate,
} from "./connected-hosts.ts";
import {
  clientVersion,
  inProgress,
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
  const operations = useHostOperations();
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
      operations={operations}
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
      operations={operations}
      started={started}
      onConfirm={submit}
      onRetry={(host) => void check(host, true)}
    />
  );
}

export function HostUpdatesDialog({
  items,
  operations,
  toolbar,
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
  operations: Record<string, { status: MaintenanceStatus }>;
  toolbar?: ReactNode;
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
        frame={
          items.length > 2
            ? "work"
            : !onRetry && items.length === 1
              ? "confirm"
              : "work-compact"
        }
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
        {toolbar}
        <DialogBody>
          <div className="min-w-0 divide-y divide-border">
            {items.map((item) => (
              <HostUpdateRow
                key={item.host.publicKey}
                item={item}
                status={
                  item.state === "submitted"
                    ? operations[item.host.publicKey]?.status
                    : undefined
                }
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
        </DialogBody>
        <DialogFooter className="shrink-0 md:flex-wrap">
          <DialogClose asChild>
            <Button variant="outline" ref={cancel} className="md:min-w-24">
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
          {(ready.length > 0 || (started && stop.length === 0)) && (
            <Button
              className={
                ready.length
                  ? "md:min-w-24"
                  : "invisible hidden md:inline-flex md:min-w-24"
              }
              disabled={!ready.length}
              onClick={() => ready.forEach(onConfirm)}
            >
              {t("Update ({count})").replace("{count}", String(ready.length))}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function HostUpdateCheck({
  state,
  t,
}: {
  state: "checking" | "current";
  t: (key: string) => string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p
        className="m-0 flex min-h-7 items-center gap-2 text-muted-foreground"
        role="status"
        data-iori-state={`host-${state}`}
      >
        {state === "checking" ? (
          <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
        ) : (
          <Check
            aria-hidden="true"
            className="size-3.5 shrink-0 text-status-complete"
          />
        )}
        {t(state === "checking" ? "Checking" : "You are up to date")}
      </p>
      <div className="h-1 w-full" aria-hidden="true" />
    </div>
  );
}

function HostUpdateRow({
  item,
  status,
  t,
  onOpenTerminal,
  onConfirm,
  onRetry,
}: {
  onRetry?: (host: HostInfo) => void;
  item: ConnectedHostUpdate;
  status?: MaintenanceStatus;
  onConfirm: () => void;
  t: (key: string) => string;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
}) {
  const reason = item.error ?? status?.reason;
  const retry = onRetry && (() => onRetry(item.host));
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
        {(item.state === "checking" || item.state === "current") && (
          <HostUpdateCheck state={item.state} t={t} />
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
            <p className="m-0 min-h-10">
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
            pending={inProgress(status)}
            onRetry={status.phase === "failed" ? retry : undefined}
            t={t}
          />
        )}
        {item.error && (
          <FieldRow
            className="min-h-7"
            label={<span role="status">{t("Could not update iori Host")}</span>}
          >
            {retry && (
              <Button variant="outline" onClick={retry}>
                {t("Retry")}
              </Button>
            )}
          </FieldRow>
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
        {retry && item.state === "disconnected" && (
          <div className="flex justify-end">
            <Button variant="outline" onClick={retry}>
              {t("Retry")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
