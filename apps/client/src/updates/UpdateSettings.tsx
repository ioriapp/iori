import { cn } from "cn";
import { Switch } from "../components/ui/switch.tsx";
import type { ReactNode } from "react";
import { Checkbox } from "../components/ui/checkbox.tsx";
import { connectedHostsToUpdate } from "./connected-hosts.ts";
import { SettingsSection, FieldRow } from "../components/page-layout.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { Progress } from "../components/ui/progress.tsx";
import { Button } from "../components/ui/button.tsx";
import { native } from "../native.ts";
import { useSyncExternalStore } from "react";
import { connection } from "../connection.ts";
import { hostNeedsUpdate } from "./host-controller.ts";
import {
  selectConnectedHostUpdate,
  checkUpdate,
  installUpdate,
  resumeInstallation,
  useClientUpdate,
} from "./controller.ts";

export function UpdateMark({
  t,
  available,
  corner = false,
}: {
  t: (key: string) => string;
  available?: boolean;
  corner?: boolean;
}) {
  const update = useClientUpdate();
  return (available ?? Boolean(update.available)) ? (
    <span
      role="img"
      className={cn(
        "size-1.5 shrink-0 rounded-full bg-primary",
        corner && "pointer-events-none absolute -top-1 -right-1",
      )}
      aria-label={t("Update available")}
      data-iori-state="update-available"
    />
  ) : null;
}

export function SettingsUpdateMark({ t }: { t: (key: string) => string }) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  const update = useClientUpdate();
  return (
    <UpdateMark
      corner
      t={t}
      available={
        Boolean(update.available) ||
        Object.values(state.observedHosts).some(hostNeedsUpdate)
      }
    />
  );
}

export function UpdateSettings({
  t,
  receiveDevelopmentVersions,
  onDevelopmentVersionsChange,
  preferenceError,
}: {
  t: (key: string) => string;
  receiveDevelopmentVersions: boolean;
  onDevelopmentVersionsChange: (checked: boolean) => void;
  preferenceError?: ReactNode;
}) {
  const update = useClientUpdate();
  useSyncExternalStore(connection.subscribe, connection.getSnapshot);
  const hostCount = update.available
    ? connectedHostsToUpdate(update.available.version).length
    : 0;
  if (!update.options) return null;
  const busy = update.phase === "downloading" || update.phase === "installing";
  const canResumeInstallation =
    update.phase === "installing" && update.confirmationAvailable;
  const progress =
    update.phase === "downloading" && update.progress?.total
      ? Math.floor((update.progress.received / update.progress.total) * 100)
      : undefined;
  const progressLabel = t(
    update.phase === "downloading" ? "Downloading update" : "Installing update",
  );
  const hasUpdate = Boolean(update.available) || update.phase === "installing";
  const feedback =
    update.error === "cancelled" ? (
      <p
        className="m-0 text-xs leading-relaxed text-muted-foreground"
        role="status"
        data-iori-state="update-cancelled"
      >
        {t("Installation cancelled.")}
      </p>
    ) : (
      update.error && (
        <p
          className="m-0 text-xs leading-relaxed text-status-failed-text"
          role="alert"
          data-iori-state="update-error"
        >
          {t(
            update.error === "host-preparation"
              ? "Could not prepare the iori Host update. Try again."
              : update.error === "appimagelocation"
                ? "Cannot update the AppImage in this location. Move it to a folder you can write to, then open it again."
                : update.error === "verification"
                  ? "The update could not be verified. Try checking for updates again."
                  : update.error === "source"
                    ? "Could not reach the update source. Check your connection and try again."
                    : update.error === "download"
                      ? "Could not download the update. Try again."
                      : "Could not install the update. Try again.",
          )}
        </p>
      )
    );
  return (
    <SettingsSection title={t("Updates")} data-iori-view="client-update">
      <div className="flex min-w-0 flex-col gap-2">
        <FieldRow
          label={t("Current version")}
          description={
            <span className="block min-h-lh">
              {update.checking
                ? t("Checking for updates")
                : update.latest && !update.available && !update.error
                  ? t("You are up to date")
                  : null}
            </span>
          }
        >
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {update.options.version}
            </span>
            <Button
              variant="outline"
              data-iori-action="update-check"
              disabled={
                update.phase === "installing" || update.phase === "permission"
              }
              pending={update.checking}
              onClick={() => void checkUpdate(true)}
            >
              {t("Check for updates")}
            </Button>
          </div>
        </FieldRow>
        {!hasUpdate && feedback}
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <FieldRow
          label={
            <label htmlFor="receive-development-versions">
              {t("Receive development versions")}
            </label>
          }
          className="flex-nowrap"
        >
          <Switch
            id="receive-development-versions"
            aria-describedby="receive-development-versions-description"
            data-iori-action="receive-development-versions"
            checked={receiveDevelopmentVersions}
            disabled={update.phase === "installing"}
            onCheckedChange={onDevelopmentVersionsChange}
          />
        </FieldRow>
        <p
          id="receive-development-versions-description"
          className="m-0 text-xs leading-relaxed text-muted-foreground"
        >
          {t("Also update to versions that are still being tested.")}
        </p>
        {preferenceError}
      </div>
      {hasUpdate && (
        <div className="flex min-w-0 flex-col gap-2">
          <FieldRow
            label={
              update.available ? (
                <>
                  {t("New version")}{" "}
                  <span
                    className="font-mono tabular-nums"
                    data-iori-state="update-version"
                  >
                    {update.available.version}
                  </span>
                </>
              ) : (
                t("Installing update")
              )
            }
          >
            {update.available && (
              <Button
                variant="link"
                onClick={() => {
                  void native.openUrl(update.available!.notesUrl);
                }}
              >
                {t("Release notes")}
              </Button>
            )}
          </FieldRow>
          {update.available && update.options.administratorApproval && (
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">
              {t("Updating asks for administrator approval.")}
            </p>
          )}
          {update.available && hostCount > 0 && (
            <FieldRow
              label={
                <label htmlFor="update-connected-hosts">
                  {t("Also update connected iori Hosts ({count})").replace(
                    "{count}",
                    String(hostCount),
                  )}
                </label>
              }
            >
              <Checkbox
                id="update-connected-hosts"
                data-iori-field="update-connected-hosts"
                checked={update.updateConnectedHosts}
                disabled={busy}
                onCheckedChange={(checked) =>
                  selectConnectedHostUpdate(checked === true)
                }
              />
            </FieldRow>
          )}
          <div className="flex justify-end">
            {canResumeInstallation ? (
              <Button
                data-iori-action="update-resume-installation"
                onClick={() => void resumeInstallation()}
              >
                {t("Continue installation")}
              </Button>
            ) : (
              <Button
                data-iori-action="update-install"
                disabled={busy}
                onClick={() => void installUpdate()}
              >
                {busy && (
                  <Spinner
                    aria-hidden="true"
                    data-icon="inline-start"
                    className="size-3 motion-reduce:animate-none"
                  />
                )}
                {t(
                  update.phase === "downloading"
                    ? "Downloading update"
                    : update.phase === "installing"
                      ? "Installing update"
                      : update.phase === "permission" ||
                          (update.phase === "ready" &&
                            !update.options.restartsAfterInstall)
                        ? "Continue installation"
                        : update.options.restartsAfterInstall
                          ? "Restart to update"
                          : "Download and install",
                )}
              </Button>
            )}
          </div>
          {update.phase === "permission" && (
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">
              {t(
                "Allow apps from this source in Android settings, then return to continue. If a list of apps appears, select iori.",
              )}
            </p>
          )}
          {busy && (
            <div className="space-y-2">
              <p
                className="m-0 text-xs leading-relaxed text-muted-foreground tabular-nums"
                role="status"
              >
                {progressLabel}
                {progress !== undefined ? ` ${progress}%` : ""}
              </p>
              <Progress value={progress ?? null} aria-label={progressLabel} />
            </div>
          )}
          {feedback}
        </div>
      )}
    </SettingsSection>
  );
}
