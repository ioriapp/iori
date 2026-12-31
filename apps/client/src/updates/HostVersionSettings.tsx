import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type HostInfo, type MaintenancePlan } from "@iori/protocol";
import {
  failures,
  updateOutcome,
  HostMaintenanceStopWarning,
  HostMaintenanceProgress,
  HostMaintenanceWork,
} from "./HostMaintenanceDetails.tsx";
import {
  HostUninstallDialog,
  type UninstallActions,
} from "./HostUninstallDialog.tsx";
import type { UninstallFlow } from "./uninstall-flow-types.ts";
import { SettingsSection, FieldRow } from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "../components/ui/dialog.tsx";
import { connection } from "../connection.ts";
import {
  needsStop,
  inProgress,
  sendingMaintenance,
  prepareHostMaintenance,
  performHostMaintenance,
  useHostMaintenance,
} from "./host-controller.ts";

/** store の購読と、設定を閉じる・結果を開く配線は Settings / App が持つ。 */
export type HostUninstallSettings = {
  flow?: UninstallFlow;
  actions: UninstallActions;
  onClose: () => void;
};

export function HostVersionSettings({
  onOpenTerminal,
  host,
  mobile,
  t,
  onClientUpdate,
  onNestedBack,
  disconnectedSeconds,
  onLeave,
  uninstall,
}: {
  host: HostInfo;
  mobile: boolean;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
  t: (key: string) => string;
  onClientUpdate: () => void;
  onNestedBack: (close?: () => void) => void;
  disconnectedSeconds: number;
  onLeave: (action: () => void) => void;
  uninstall: HostUninstallSettings;
}) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  const connected = state.connectedHosts.includes(host.publicKey);

  const operation = useHostMaintenance(host.publicKey);
  const status =
    operation?.status?.kind !== "uninstall" ? operation?.status : undefined;
  const pending = inProgress(status);
  const [confirmation, setConfirmation] = useState<{
    kind: "restart";
    plan: MaintenancePlan;
  }>();
  const [preparing, setPreparing] = useState<"restart">();
  const [error, setError] = useState<{
    kind: "restart";
    reason: string;
  }>();
  const preparation = useRef(0);
  const confirmationTrigger = useRef<HTMLButtonElement>(null);
  const cancelConfirmation = useRef<HTMLButtonElement>(null);
  const unavailable = !connected || host.maintenanceAvailable === false;
  const sending = sendingMaintenance(host.publicKey, operation);
  const busy = Boolean(preparing) || sending;
  const flow = uninstall.flow;
  const mobileConfirmation = mobile && flow?.phase.type === "confirming";
  const closeConfirmation = useCallback(() => {
    preparation.current++;
    setPreparing(undefined);
    setConfirmation(undefined);
  }, []);
  const closeUninstall = useCallback(() => {
    if (!uninstall.flow) return;
    const phase = uninstall.flow.phase.type;
    if (
      !uninstall.flow.operationId &&
      ["confirming", "sshConnecting", "sshPrompt", "sshFailed"].includes(phase)
    )
      void uninstall.actions.cancel(host.publicKey);
    else uninstall.actions.close(host.publicKey);
    uninstall.onClose();
  }, [uninstall, host.publicKey]);
  useEffect(() => {
    if (mobileConfirmation) {
      closeUninstall();
      return;
    }
    onNestedBack(
      flow && !flow.closed
        ? closeUninstall
        : confirmation
          ? closeConfirmation
          : undefined,
    );
    return () => onNestedBack(undefined);
  }, [
    flow,
    mobileConfirmation,
    confirmation,
    onNestedBack,
    closeUninstall,
    closeConfirmation,
  ]);
  async function prepare(kind: "restart", trigger: HTMLButtonElement) {
    confirmationTrigger.current = trigger;
    const source = kind;
    const request = ++preparation.current;
    setPreparing(source);
    setError(undefined);
    try {
      const plan = await prepareHostMaintenance(host.publicKey, kind);
      if (request !== preparation.current) return;
      if (plan.error) setError({ kind: source, reason: plan.error });
      else setConfirmation({ kind, plan });
    } catch {
      if (request === preparation.current)
        setError({ kind: source, reason: "request" });
    } finally {
      if (request === preparation.current) setPreparing(undefined);
    }
  }
  async function start() {
    if (!confirmation) return;
    const selected = confirmation;
    const request = preparation.current;
    setConfirmation(undefined);
    try {
      const plan = await performHostMaintenance(
        host.publicKey,
        selected.kind,
        selected.plan,
        false,
      );
      if (plan && request === preparation.current)
        setConfirmation({ kind: selected.kind, plan });
    } catch {
      setError({ kind: selected.kind, reason: "request" });
    }
  }
  const serviceUnavailable = host.maintenanceAvailable === false;
  const reason = error?.reason ?? status?.reason;
  const outcome = !error && updateOutcome(status, t);
  const waitingForHost = pending && disconnectedSeconds > 10;
  const showReconnect = waitingForHost || reason === "restore";
  const feedback = preparing ? (
    <p className="m-0 text-xs text-muted-foreground" role="status">
      {t("Preparing confirmation")}
    </p>
  ) : (
    <>
      {!error && status && (
        <HostMaintenanceProgress
          hostKey={host.publicKey}
          status={status}
          pending={pending}
          waitingForHost={waitingForHost}
          showReconnect={showReconnect}
          t={t}
        />
      )}
      {(outcome || reason) && !(serviceUnavailable && reason === "service") && (
        <p
          role="alert"
          className="m-0 text-xs leading-relaxed text-status-failed-text"
          data-iori-state="host-maintenance-error"
        >
          {outcome || t(failures[reason ?? "request"] ?? failures.request!)}
        </p>
      )}
    </>
  );
  const feedbackKind = preparing ?? error?.kind ?? status?.kind;
  return (
    <SettingsSection data-iori-view="host-version" title="iori Host">
      <FieldRow label={t("Current version")}>
        <span
          className="font-mono text-xs text-muted-foreground tabular-nums"
          data-iori-value="host-version"
        >
          {host.version}
        </span>
        <Button variant="link" onClick={onClientUpdate}>
          {t("Open Updates")}
        </Button>
      </FieldRow>
      {serviceUnavailable && (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {t(failures.service!)}
        </p>
      )}
      <FieldRow
        label={t("Restart iori Host")}
        description={
          !serviceUnavailable &&
          t("Restart iori Host on {host}.").replace(
            "{host}",
            () => host.hostName,
          )
        }
      >
        <Button
          variant="outline"
          data-iori-action="host-restart"
          disabled={busy || unavailable}
          pending={
            preparing === "restart" || (sending && status?.kind === "restart")
          }
          onClick={(event) => void prepare("restart", event.currentTarget)}
        >
          {t("Restart")}
        </Button>
      </FieldRow>
      <FieldRow
        label={t("Uninstall iori Host")}
        description={t(
          host.maintenanceAvailable === false
            ? "This iori Host is not running as a service. Uninstall it on the Host machine."
            : mobile
              ? "Uninstall iori Host from a PC using iori."
              : "Remove the iori Host program and automatic startup registration from {host}.",
        ).replace("{host}", () => host.hostName)}
      >
        {!mobile && (
          <Button
            variant="destructive"
            data-iori-action="host-uninstall"
            disabled={busy || unavailable}
            onClick={() =>
              onLeave(() => void uninstall.actions.open(host.publicKey))
            }
          >
            {t("Uninstall")}
          </Button>
        )}
      </FieldRow>
      {(feedbackKind === "update" || feedbackKind === "restart") && (
        <div className="flex flex-col gap-2">{feedback}</div>
      )}
      {host.terminalDaemonCanContinue === false && (
        <p className="m-0 text-xs text-status-failed-text">
          {t("Running Terminals will stop, and work in progress will be lost.")}
        </p>
      )}
      {flow && !flow.closed && !mobileConfirmation && (
        <HostUninstallDialog
          key={flow.hostKey}
          flow={flow}
          actions={uninstall.actions}
          connected={connected}
          onOpenTerminal={onOpenTerminal}
          onClose={uninstall.onClose}
          t={t}
        />
      )}
      <Dialog
        open={Boolean(confirmation)}
        onOpenChange={(open) => {
          if (!open) closeConfirmation();
        }}
      >
        <DialogContent
          className="max-h-[calc(100dvh-1.5rem)] w-[min(35rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border border-border bg-popover shadow-md sm:max-w-140 [&_[data-slot=dialog-description]]:wrap-anywhere [&_[data-slot=dialog-footer]]:flex-wrap [&_[data-slot=dialog-header]]:pr-7"
          showCloseButton={false}
          data-iori-view="host-maintenance-confirmation"
          onCloseAutoFocus={(event) => {
            const trigger = confirmationTrigger.current;
            if (!trigger?.isConnected) return;
            event.preventDefault();
            trigger.focus({ preventScroll: true });
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelConfirmation.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("Restart iori Host")}</DialogTitle>
            <DialogDescription className="text-popover-foreground">
              {t("{name} will be restarted.").replace(
                "{name}",
                () => host.hostName,
              )}
            </DialogDescription>
          </DialogHeader>
          {confirmation && needsStop(confirmation.plan) && (
            <div
              data-slot="dialog-body"
              className="-mx-5 flex min-h-0 flex-1 overflow-y-auto px-5"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-4">
                <HostMaintenanceStopWarning
                  plan={confirmation.plan}
                  kind={confirmation.kind}
                  t={t}
                />
                <HostMaintenanceWork
                  plan={confirmation.plan}
                  hostKey={host.publicKey}
                  onOpenTerminal={onOpenTerminal}
                  t={t}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button
                variant="outline"
                ref={cancelConfirmation}
                data-iori-action="host-maintenance-close"
              >
                {t("Cancel")}
              </Button>
            </DialogClose>
            <Button
              data-iori-action="host-maintenance-confirm"
              variant={
                confirmation && needsStop(confirmation.plan)
                  ? "destructive"
                  : "default"
              }
              disabled={busy || !connected}
              onClick={() => void start()}
            >
              {t(
                confirmation?.plan.targets.length
                  ? "Stop and restart"
                  : "Restart",
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
