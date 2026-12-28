import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  compareVersions,
  type HostInfo,
  type MaintenancePlan,
} from "@iori/protocol";
import {
  failures,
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
import { native } from "../native.ts";
import { useClientUpdate } from "./controller.ts";
import {
  clientVersion,
  hostNeedsUpdate,
  needsStop,
  inProgress,
  sendingMaintenance,
  hostReleaseNotes,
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

export type HeaderUpdate =
  { pending: true } | { pending: false; error: string };

export function HostVersionSettings({
  onOpenTerminal,
  host,
  mobile,
  t,
  onClientUpdate,
  onNestedBack,
  disconnectedSeconds,
  updateRef,
  onHeaderUpdate,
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
  onHeaderUpdate: (update?: HeaderUpdate) => void;
  updateRef: React.RefObject<((trigger: HTMLButtonElement) => void) | null>;
  onLeave: (action: () => void) => void;
  uninstall: HostUninstallSettings;
}) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  const connected = state.connectedHosts.includes(host.publicKey);
  const clientUpdate = useClientUpdate();
  const operation = useHostMaintenance(host.publicKey);
  const status =
    operation?.status?.kind !== "uninstall" ? operation?.status : undefined;
  const pending = inProgress(status);
  const [confirmation, setConfirmation] = useState<{
    kind: "update" | "restart";
    plan: MaintenancePlan;
  }>();
  const [preparing, setPreparing] = useState<"update" | "restart" | "header">();
  const [error, setError] = useState<{
    kind: "update" | "restart" | "header";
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
  async function prepare(
    kind: "update" | "restart",
    trigger: HTMLButtonElement,
    fromHeader = false,
  ) {
    confirmationTrigger.current = trigger;
    const source = fromHeader ? "header" : kind;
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
  const waitingForHost = pending && disconnectedSeconds > 10;
  const showReconnect = waitingForHost || reason === "restore";
  const needsUpdate = !host.version || hostNeedsUpdate(host);
  useImperativeHandle(updateRef, () => (trigger) => {
    if (needsUpdate && !busy && !unavailable)
      void prepare("update", trigger, true);
  });
  const headerError =
    error?.kind === "header"
      ? t(failures[error.reason] ?? failures.request!)
      : undefined;
  useLayoutEffect(() => {
    if (preparing === "header") onHeaderUpdate({ pending: true });
    else if (headerError)
      onHeaderUpdate({ pending: false, error: headerError });
    else return;
    return () => onHeaderUpdate();
  }, [preparing, headerError, onHeaderUpdate]);
  const showClientUpdate =
    clientUpdate.options &&
    host.version &&
    compareVersions(host.version, clientVersion) > 0;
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
      {reason && !(serviceUnavailable && reason === "service") && (
        <p
          role="alert"
          className="m-0 text-xs leading-relaxed text-status-failed-text"
          data-iori-state="host-maintenance-error"
        >
          {t(failures[reason] ?? failures.request!)}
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
      </FieldRow>
      {serviceUnavailable && (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {t(failures.service!)}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <FieldRow
          label={t("Update iori Host")}
          description={
            needsUpdate
              ? `${t("Update to")} ${clientVersion}`
              : host.version &&
                  compareVersions(host.version, clientVersion) === 0
                ? t("You are up to date")
                : undefined
          }
        >
          {needsUpdate && (
            <Button
              variant="link"
              disabled={!connected}
              onClick={() => void native.openUrl(hostReleaseNotes)}
            >
              {t("Release notes")}
            </Button>
          )}
          <Button
            variant={needsUpdate ? "default" : "outline"}
            data-iori-action="host-update"
            disabled={!needsUpdate || busy || unavailable}
            pending={
              preparing === "update" || (sending && status?.kind === "update")
            }
            onClick={(event) => void prepare("update", event.currentTarget)}
          >
            {t("Update iori Host")}
          </Button>
        </FieldRow>
        {feedbackKind === "update" && feedback}
      </div>
      {showClientUpdate && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {t(
              "This Host is newer than this Client. Update the Client in General settings.",
            )}
          </p>
          <Button
            variant="outline"
            disabled={!connected}
            onClick={onClientUpdate}
          >
            {t("Open Client updates")}
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-2">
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
        {feedbackKind === "restart" && feedback}
      </div>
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
            <DialogTitle>
              {t(
                confirmation?.kind === "update"
                  ? "Update iori Host"
                  : "Restart iori Host",
              )}
            </DialogTitle>
            <DialogDescription className="text-popover-foreground">
              {t(
                confirmation?.kind === "update"
                  ? host.version
                    ? "{name} will be updated from {from} to {to}."
                    : "{name} will be updated to {to}."
                  : "{name} will be restarted.",
              )
                .replace("{from}", () => host.version ?? "")
                .replace("{to}", clientVersion)
                .replace("{name}", () => host.hostName)}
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
                confirmation?.kind === "update"
                  ? needsStop(confirmation.plan)
                    ? "Stop and update"
                    : "Update"
                  : confirmation?.plan.targets.length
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
