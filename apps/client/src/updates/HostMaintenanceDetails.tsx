import type {
  CliSummary,
  MaintenanceKind,
  MaintenancePlan,
  MaintenanceStatus,
} from "@iori/protocol";
import { createContext, useContext } from "react";
import { CliIcon } from "../CliIcon.tsx";
import { Bot, Check, CircleAlert, Terminal, TriangleAlert } from "lucide-react";
import { WorkRow } from "../components/flow/WorkRow.tsx";
import { SettingsSection, FieldRow } from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { Progress } from "../components/ui/progress.tsx";
import { failureMessage } from "../settings/web-setup/actions.ts";
import { connection } from "../connection.ts";

export const failures: Record<string, string> = {
  version_mismatch: failureMessage("update", "version_mismatch"),
  webUi: failureMessage("update", "webUi"),
  service:
    "This iori Host is not running as a service. Start it using the installation script to update or restart it here.",
  source:
    "The Host could not reach the release source. Retry, or run the installation script on the Host machine.",
  verification: "The Host update could not be verified. Retry the update.",
  download: "The Host could not download the update. Retry the update.",
  startup:
    "The new version of iori Host could not start, so iori Host was returned to the previous version. Saved data is unchanged.",
  restore:
    "The previous iori Host could not start. Check the service on the Host machine, then reconnect.",
  "restore-data":
    "The saved data could not be restored. Check the Host and its backup on the Host machine before retrying.",
  install:
    "The Host update could not be installed. Check the service on the Host machine, then retry.",
  restart:
    "Could not restart iori Host. On the iori Host's machine, check that iori Host is running, then try again.",
  updater:
    "The Host update process exited without leaving a result. Retry the update.",
  request: "The Host could not complete this operation. Retry.",
  uninstall:
    "Could not finish uninstalling iori Host. Check the failed step, then retry.",
};
export const stages: Record<string, string> = {
  "prepare-removal": "Could not prepare the uninstall request",
  "save-removal": "Could not save uninstall progress",
  stop: "Stopping iori Host",
  terminals: "Stopping Terminals and agents",
  hooks: "Removing iori CLI hooks",
  registration: "Removing automatic startup",
  program: "Removing iori Host program files",
  data: "Removing iori Host saved data",
};
export const updateSteps: Record<string, string> = {
  download: "Download the Host update",
  extract: "Extract files",
  prepare: "Prepare the Host update",
  stop: "Stop iori Host",
  backup: "Back up iori Host",
  replace: "Replace iori Host",
  start: "Start iori Host",
  restore: "Restore iori Host",
};
export function updateOutcome(
  status: MaintenanceStatus | undefined,
  t: (key: string) => string,
) {
  if (!status || status.kind !== "update") return;
  const webOnly = status.stage === "webUi";
  const webError =
    status.webUiError ??
    (webOnly && status.phase === "failed"
      ? (status.reason ?? "webUi")
      : undefined);
  const failed = status.phase === "failed";
  if (!webError && !failed) return;
  const messages: string[] = [];
  if (status.completed?.includes("host")) messages.push(t("Host updated."));
  if (status.completed?.includes("webUi")) messages.push(t("WebUI updated."));
  if (failed && !webOnly) {
    messages.push(t(failures[status.reason ?? "request"] ?? failures.request));
    if (status.restored && status.reason !== "startup")
      messages.push(t("The previous Host version was restored."));
    if (status.restored === false && status.reason !== "restore")
      messages.push(t(failures.restore));
  }
  if (webError) {
    const restored =
      status.webUiRestored ?? (webOnly ? status.restored : undefined);
    messages.push(t("Could not update the WebUI."));
    const reason = failureMessage("update", webError);
    if (reason !== "Could not update the WebUI. Retry.")
      messages.push(t(reason));
    if (restored) messages.push(t("The previous WebUI version was restored."));
    if (restored === false && webError !== "rollback_failed")
      messages.push(t(failureMessage("update", "rollback_failed")));
  }
  return messages.join(" ");
}
export function HostMaintenanceProgress({
  hostKey,
  status,
  pending,
  waitingForHost = false,
  showReconnect = false,
  onReconnect = () => void connection.waitForHost(hostKey),
  onRetry,
  t,
}: {
  hostKey: string;
  status: MaintenanceStatus;
  pending: boolean;
  waitingForHost?: boolean;
  showReconnect?: boolean;
  onReconnect?: () => void;
  onRetry?: () => void;
  t: (key: string) => string;
}) {
  if (status.plan) return null;
  const progress =
    status.phase === "downloading" && status.total
      ? Math.floor(((status.received ?? 0) * 100) / status.total)
      : null;
  const action = t(
    status.stage === "webUi"
      ? "Updating the WebUI"
      : status.kind === "update"
        ? "Updating iori Host"
        : status.kind === "restart"
          ? "Restarting iori Host"
          : "Uninstalling iori Host",
  );
  const label =
    status.phase === "failed"
      ? t(
          {
            update:
              status.stage === "webUi"
                ? "Could not update the WebUI."
                : "Could not update iori Host",
            restart: "Could not restart iori Host",
            uninstall: "Could not uninstall iori Host",
          }[status.kind],
        )
      : status.phase === "succeeded"
        ? t(
            {
              update: "iori Host updated",
              restart: "iori Host restarted",
              uninstall: "iori Host uninstalled",
            }[status.kind],
          )
        : status.phase === "removing"
          ? t("Uninstall requested")
          : action;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <FieldRow
        className="host-maintenance-status min-h-7"
        label={
          <span
            className="flex items-center gap-2 tabular-nums"
            role="status"
            data-iori-state={`host-${status.phase}`}
          >
            {pending ? (
              <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
            ) : status.phase === "succeeded" ? (
              <Check
                aria-hidden="true"
                className="size-3.5 shrink-0 text-status-complete"
              />
            ) : (
              <CircleAlert
                aria-hidden="true"
                className="size-3.5 shrink-0 text-status-failed-text"
              />
            )}
            {label}
            {progress !== null ? ` ${progress}%` : ""}
          </span>
        }
      >
        {showReconnect && (
          <Button
            variant="outline"
            data-iori-action="host-maintenance-reconnect"
            onClick={onReconnect}
          >
            {t("Reconnect")}
          </Button>
        )}
        {onRetry && (
          <Button variant="outline" onClick={onRetry}>
            {t("Retry")}
          </Button>
        )}
      </FieldRow>
      {pending ? (
        <Progress
          value={progress}
          aria-label={
            status.phase === "downloading"
              ? t("Downloading the Host update")
              : action
          }
        />
      ) : (
        <div className="h-1 w-full" aria-hidden="true" />
      )}
      {waitingForHost && (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {t(
            "The Host has not reconnected yet. You can keep waiting, or check the service on the Host machine.",
          )}
        </p>
      )}
    </div>
  );
}

export const MaintenanceClisContext = createContext<
  () => Record<string, Record<string, CliSummary>>
>(() => ({}));

export function HostMaintenanceWork({
  plan,
  hostKey,
  onOpenTerminal,
  t,
}: {
  plan: MaintenancePlan;
  hostKey: string;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
  t: (key: string) => string;
}) {
  const clis = useContext(MaintenanceClisContext)()[hostKey];
  return (
    <>
      {plan.targets.length > 0 && (
        <SettingsSection
          data-iori-maintenance-working="true"
          framed
          title={
            <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
              {t("Work that will be interrupted")}
              <TriangleAlert
                className="size-3.5 shrink-0 text-destructive"
                aria-hidden="true"
              />
            </span>
          }
        >
          <div className="section-rows">
            {plan.targets.map((target) => (
              <WorkRow
                key={target.id}
                icon={
                  clis?.[target.id] ? (
                    <CliIcon
                      hostKey={hostKey}
                      cli={clis[target.id]}
                      size={15}
                    />
                  ) : target.command ? (
                    <Terminal size={15} />
                  ) : (
                    <Bot size={15} />
                  )
                }
                className="wrap-anywhere"
                title={
                  target.command
                    ? `${target.title} · ${target.command}`
                    : target.title
                }
                state={target.state}
                label={t(
                  {
                    running: "Running",
                    approval: "Approval",
                    question: "Question",
                  }[target.state],
                )}
                data-iori-maintenance-work={target.id}
                data-iori-maintenance-work-state={target.state}
                onClick={() => onOpenTerminal(hostKey, target.id)}
              />
            ))}
          </div>
        </SettingsSection>
      )}
    </>
  );
}

export function HostMaintenanceStopWarning({
  plan,
  kind,
  t,
}: {
  plan: MaintenancePlan;
  kind: MaintenanceKind;
  t: (key: string) => string;
}) {
  return (
    <>
      {!plan.canContinue && plan.hasOpenTerminals && (
        <p
          className="m-0 text-sm text-foreground"
          data-iori-maintenance-open="true"
        >
          {t(
            kind === "uninstall"
              ? "All open CLIs and Terminals will stop."
              : "All open CLIs and Terminals will stop. You can resume a conversation later if the CLI supports resuming and the conversation ID was saved.",
          )}
        </p>
      )}
    </>
  );
}
