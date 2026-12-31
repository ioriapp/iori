import type {
  HostInfo,
  MaintenanceStatus,
  MaintenancePlan,
} from "@iori/protocol";

import { type ReactNode, useRef } from "react";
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
type ConnectedHostUpdate = {
  host: HostInfo;
  state:
    | "checking"
    | "disconnected"
    | "current"
    | "unknown-version"
    | "confirmation"
    | "submitted"
    | "failed";
  plan?: MaintenancePlan;
  error?: string;
};
import { clientVersion, inProgress, needsStop } from "./host-controller.ts";
import {
  failures,
  updateOutcome,
  updateSteps,
  HostMaintenanceStopWarning,
  HostMaintenanceProgress,
  HostMaintenanceWork,
} from "./HostMaintenanceDetails.tsx";

type DialogProps = {
  trigger?: HTMLButtonElement;
  t: (key: string) => string;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
  dismiss: () => void;
};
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
        frame="work"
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
          {ready.length > 0 && (
            <Button
              className="md:min-w-24"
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
  const reason = item.error ?? status?.reason ?? status?.webUiError;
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
            <p className="m-0 only:min-h-10">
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
            {updateOutcome(status, t) ??
              t(failures[reason] ?? failures.request!)}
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
