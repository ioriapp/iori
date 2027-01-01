import {
  useState,
  useSyncExternalStore,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { cn } from "cn";
import { sidebarOrder } from "@iori/protocol";
import { Ellipsis, ExternalLink } from "lucide-react";
import { Spinner } from "../components/ui/spinner.tsx";
import { failureMessage } from "../settings/web-setup/actions.ts";
import { Button } from "../components/ui/button.tsx";
import { Badge } from "../components/ui/badge.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
} from "../components/ui/dropdown-menu.tsx";
import { PageBody, PageHeader } from "../components/page-layout.tsx";
import { Progress } from "../components/ui/progress.tsx";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import type { Translate } from "../settings/shared.tsx";
import source from "../../../../release-source.txt?raw";
import {
  useClientUpdate,
  checkUpdate,
  resumeInstallation,
} from "./controller.ts";
import { hostRelease, useLocalHostChannels } from "./releases.ts";
import {
  useHostOperations,
  inProgress,
  sendingMaintenance,
} from "./host-controller.ts";
import {
  failures,
  updateOutcome,
  HostMaintenanceProgress,
} from "./HostMaintenanceDetails.tsx";
import { changeChannel, prepare, useBatch, type Item } from "./batch.ts";
import { Instructions } from "./Instructions.tsx";
import { StopDialog } from "./StopDialog.tsx";

function useItems(t: Translate, development = false, hostOrder?: string[]) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  const { channels, options, available, web, webHostKeys, latest } =
    useClientUpdate();
  const localChannels = useLocalHostChannels();
  const compareHosts = sidebarOrder(hostOrder ?? []);
  const hosts: Item[] = [...(state.initial?.hosts ?? [])]
    .sort((a, b) => compareHosts(a.publicKey, b.publicKey))
    .map((initial) => {
      const key = initial.publicKey;
      const host = state.observedHosts[key] ?? initial;
      const release = hostRelease(host, channels, localChannels[key]);
      const offline =
        !state.connectedHosts.includes(key) || connection.isRevoked(key);
      const colocated = host.coLocatedWebUi;
      const webKey = webHostKeys?.[key];
      const currentWeb = !!(
        native.isProductWeb &&
        (!webKey || !web?.webPublicKey || webKey === web.webPublicKey) &&
        colocated?.installed &&
        colocated.publicUrl?.replace(/\/$/, "") === location.origin
      );
      return {
        key,
        host,
        name: host.hostName,
        offline,
        channel: release.channel,
        current: host.version,
        notes: release.latest?.notesUrl,
        source: currentWeb,
        unknown:
          !host.version ||
          !release.latest ||
          !!(colocated?.installed && !colocated.version),
        updateHost: release.updateHost,
        updateWeb: release.updateWeb,
        target:
          !offline &&
          !inProgress(state.removals[key]?.status) &&
          release.available
            ? release.latest?.version
            : undefined,
      };
    });
  const items: Item[] = [];
  if (!native.isProductWeb && options)
    items.push({
      key: "pc",
      name: "iori Client",
      current: options.version,
      channel: development ? "prerelease" : "stable",
      source: true,
      target: available?.version,
      notes: available?.notesUrl,
      unknown: !available && !latest,
    });
  if (native.isProductWeb && !hosts.some((item) => item.source))
    items.push({
      key: "web",
      source: true,
      name: t("This WebUI"),
      current: web?.version,
      channel: web?.channel ?? "stable",
      notes: web?.notesUrl,
      manual: !!web && web.installMode !== "service",
      unknown: !web?.latest || !!web.error,
      target:
        web?.updateAvailable && (!web.error || web.phase === "failed")
          ? ((web.installMode === "docker"
              ? (web.dockerVersion ?? web.latest)
              : web.latest) ?? undefined)
          : undefined,
    });
  return [...items, ...hosts];
}

export function SettingsUpdateMark({
  t,
  corner = true,
}: {
  t: Translate;
  corner?: boolean;
}) {
  const items = useItems(t);
  return items.some((i) => i.target) ? (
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

const errors: Record<string, string> = {
  source:
    "Could not reach the update source. Check your connection and try again.",
  verification:
    "The update could not be verified. Try checking for updates again.",
  download: "Could not download the update. Try again.",
  install: "Could not install the update. Try again.",
  appimagelocation:
    "Cannot update the AppImage in this location. Move it to a folder you can write to, then open it again.",
  cancelled: "Installation cancelled.",
  denied:
    "Access to iori-web was denied. Check the address you used to open iori-web.",
  web: "Could not update the WebUI. Retry.",
};
export function UpdateSettings({
  language,
  t,
  hostOrder,
  receiveDevelopmentVersions,
  onDevelopmentVersionsChange,
  preferenceError,
  onOpenTerminal,
  focusKey,
}: {
  language: string;
  t: Translate;
  hostOrder?: string[];
  receiveDevelopmentVersions: boolean;
  onDevelopmentVersionsChange: (value: boolean) => void;
  preferenceError?: ReactNode;
  onOpenTerminal: (key: string, id: string) => void;
  focusKey?: string;
}) {
  const update = useClientUpdate();
  const items = useItems(t, receiveDevelopmentVersions, hostOrder);
  const operations = useHostOperations();
  const batch = useBatch();
  const [instructions, setInstructions] = useState<HTMLButtonElement>();
  const heading = useRef<HTMLElement>(null);
  function focusHeading() {
    heading.current?.focus({ preventScroll: true });
  }
  const focus = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    focus.current?.focus({ preventScroll: true });
    focus.current?.scrollIntoView({ block: "center" });
  }, [focusKey]);
  const candidates = items.filter((item) => item.target);
  const automatic = candidates.filter(
    (item) =>
      !item.manual &&
      (item.key !== "web" || update.web?.canSelfUpdate) &&
      (!item.updateHost || item.host?.maintenanceAvailable !== false) &&
      !(item.key === "pc" && update.phase === "ready"),
  );
  const offline = items.filter((item) => item.offline).length;
  const unknown = items.some((item) => !item.offline && item.unknown);
  const busy =
    batch.busy ||
    !!batch.webTarget ||
    update.phase === "downloading" ||
    update.phase === "installing" ||
    update.phase === "permission";
  const summary = update.checking
    ? t("Checking for updates")
    : busy && !batch.dialog && !batch.beforeUpdate
      ? t("Updating")
      : candidates.length
        ? t(
            candidates.length === 1
              ? "1 update available"
              : "{n} updates available",
          ).replace("{n}", String(candidates.length))
        : unknown
          ? t("Could not check for updates.")
          : offline
            ? t("Checked items are up to date.") +
              " · " +
              t("Offline: {n}").replace("{n}", String(offline))
            : t("You’re up to date");
  const manual = items.some((item) => item.manual);
  return (
    <section
      className="min-w-0 flex-1 overflow-y-auto bg-background px-8 pt-6 pb-14 mobile:px-4 mobile:pt-4"
      data-iori-view="client-update"
    >
      <PageBody>
        <PageHeader
          ref={heading}
          tabIndex={-1}
          title={t("Updates")}
          description={<span role="status">{summary}</span>}
          actions={
            <>
              <Button
                variant="outline"
                data-iori-action="update-check"
                pending={update.checking}
                disabled={busy}
                onClick={() => void checkUpdate(true)}
              >
                {t("Check for updates")}
              </Button>
              {!!automatic.length && (
                <Button
                  disabled={busy || update.checking}
                  onClick={(event) => {
                    focusHeading();
                    void prepare(automatic, true, event.currentTarget);
                  }}
                >
                  {t(manual ? "Update all Hosts" : "Update all")}
                </Button>
              )}
            </>
          }
        />
        {preferenceError}
        <div className="divide-y divide-border">
          {items.map((item) => {
            const { key, host, channel, offline, target, current } = item;
            const pc = key === "pc";
            const web = key === "web";
            const operation = operations[key];
            const status =
              operation?.status.kind === "update"
                ? operation.status
                : undefined;
            const pending =
              (!batch.dialog &&
                !batch.beforeUpdate &&
                batch.pending.includes(key)) ||
              sendingMaintenance(key, operation);
            const phase = pc ? update.phase : undefined;
            const downloading = phase === "downloading";
            const installing = phase === "installing";
            const progress =
              downloading && update.progress?.total
                ? Math.floor(
                    (update.progress.received * 100) / update.progress.total,
                  )
                : null;
            const retryChannel = batch.channelFailures[key];
            const reason =
              !offline &&
              (batch.errors[key] ||
                (host && item.updateHost && host.maintenanceAvailable === false
                  ? "service"
                  : status?.phase === "failed"
                    ? (status.reason ?? "request")
                    : undefined));
            const webError = batch.webErrors[key];
            const outcome =
              !offline &&
              !batch.errors[key] &&
              !webError &&
              !status?.plan &&
              updateOutcome(status, t);
            const error = webError
              ? failureMessage("update", webError)
              : status?.plan && !offline
                ? "New work started while confirming. Review the list and confirm again."
                : reason
                  ? host
                    ? (failures[reason] ?? failures.request)
                    : (errors[reason] ?? errors.web)
                  : !host && update.error
                    ? errors[update.error]
                    : web && update.web?.error
                      ? (errors[update.web.error] ??
                        failureMessage("update", update.web.error))
                      : undefined;
            const colocated = host?.coLocatedWebUi;
            const url =
              (target ? item.notes : null) ??
              (target || current
                ? source.trim() + "/tag/v" + (target ?? current)
                : undefined);
            const ready =
              phase === "ready" && update.options?.restartsAfterInstall;
            const waiting =
              pc && pending && batch.pending.some((k) => k !== "pc");
            const action = waiting
              ? "Waiting"
              : ready &&
                  (!error ||
                    update.error === "source" ||
                    update.error === "verification")
                ? "Restart now"
                : installing && update.confirmationAvailable
                  ? "Continue installation"
                  : downloading
                    ? "Downloading update"
                    : installing
                      ? "Installing update"
                      : item.manual && target
                        ? "Update instructions"
                        : error || outcome
                          ? "Retry"
                          : phase === "permission" || phase === "ready"
                            ? "Continue installation"
                            : pc
                              ? update.options?.restartsAfterInstall
                                ? "Restart to update"
                                : "Download and install"
                              : status?.plan
                                ? "Stop and update"
                                : "webSetup.update";
            return (
              <div
                key={key}
                ref={focusKey === key ? focus : undefined}
                tabIndex={-1}
                data-iori-update-host={host?.publicKey}
                data-iori-update-source={
                  pc ? "client" : web ? "web" : undefined
                }
                className="flex min-w-0 flex-col gap-2 py-3 outline-offset-2 focus:outline-2 focus:outline-ring"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <div className="min-w-0 flex-1 basis-28">
                    <div
                      className={cn(
                        "flex flex-wrap items-center gap-1.5 font-medium wrap-anywhere",
                        offline && "text-muted-foreground",
                      )}
                    >
                      {item.name}
                      {host && (
                        <Badge variant="outline">
                          {colocated?.installed ? "Host · WebUI" : "Host"}
                        </Badge>
                      )}
                      {web && update.web?.installMode === "docker" && (
                        <Badge variant="outline">Docker</Badge>
                      )}
                    </div>
                    <div
                      role="status"
                      className="text-xs leading-relaxed wrap-anywhere text-muted-foreground tabular-nums"
                    >
                      {current}
                      {target && (!host || item.updateHost) && (
                        <>
                          {" "}
                          →{" "}
                          <span
                            data-iori-state={pc ? "update-version" : undefined}
                          >
                            {target}
                          </span>
                        </>
                      )}
                      {colocated?.installed && (
                        <>
                          {" "}
                          {current && "· "}
                          {colocated.version ? (
                            <>
                              WebUI {colocated.version}
                              {target && item.updateWeb && " → " + target}
                            </>
                          ) : (
                            t("Could not check the WebUI")
                          )}
                        </>
                      )}
                      {channel === "prerelease" &&
                        (current || colocated?.installed ? " · " : "") +
                          t("Development versions")}
                      {offline
                        ? (current || channel === "prerelease" ? " · " : "") +
                          t("Offline")
                        : ready
                          ? " · " + t("Ready to restart")
                          : !target && !outcome && !item.unknown && !error
                            ? " · " + t("Up to date")
                            : null}
                    </div>
                  </div>
                  {!offline && (
                    <div className="ml-auto flex items-center gap-1">
                      {(target || error || outcome) && reason !== "service" && (
                        <Button
                          variant={ready ? "default" : "outline"}
                          data-iori-action={
                            pc
                              ? "update-install"
                              : host
                                ? "host-update"
                                : undefined
                          }
                          pending={
                            pending &&
                            !waiting &&
                            !(item.source && batch.webTarget) &&
                            !downloading &&
                            !installing &&
                            !inProgress(status)
                          }
                          disabled={
                            !(installing && update.confirmationAvailable) &&
                            (busy ||
                              update.checking ||
                              !!(
                                item.updateHost &&
                                host?.maintenanceAvailable === false
                              ) ||
                              (web &&
                                !!target &&
                                !item.manual &&
                                !update.web?.canSelfUpdate))
                          }
                          onClick={(event) => {
                            if (installing && update.confirmationAvailable)
                              void resumeInstallation();
                            else if (retryChannel)
                              void changeChannel(item, retryChannel);
                            else if (!target) void checkUpdate(true);
                            else if (item.manual)
                              setInstructions(event.currentTarget);
                            else
                              void prepare([item], false, event.currentTarget);
                          }}
                        >
                          {t(action)}
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={t("More actions for {name}").replace(
                              "{name}",
                              () => item.name,
                            )}
                          >
                            <Ellipsis />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            disabled={!url || !url.startsWith("https://")}
                            onSelect={() => {
                              if (url) void native.openUrl(url);
                            }}
                          >
                            {t("Release notes")}
                            <ExternalLink />
                          </DropdownMenuItem>
                          {!item.manual && (
                            <DropdownMenuCheckboxItem
                              checked={channel === "prerelease"}
                              data-iori-action="receive-development-versions"
                              disabled={busy || !!ready || update.checking}
                              onCheckedChange={(checked) => {
                                if (pc) onDevelopmentVersionsChange(checked);
                                else
                                  void changeChannel(
                                    item,
                                    checked ? "prerelease" : "stable",
                                  );
                              }}
                            >
                              {t("Receive development versions")}
                            </DropdownMenuCheckboxItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                </div>
                {(error || outcome) && (
                  <p
                    role="alert"
                    className="m-0 text-xs text-status-failed-text"
                  >
                    {outcome || (error && t(error))}
                  </p>
                )}
                {pc && target && update.options?.administratorApproval && (
                  <p className="m-0 text-xs text-muted-foreground">
                    {t("Updating asks for administrator approval.")}
                  </p>
                )}
                {phase === "permission" && (
                  <p>
                    {t(
                      "Allow apps from this source in Android settings, then return to continue. If a list of apps appears, select iori.",
                    )}
                  </p>
                )}
                {(downloading || installing) && (
                  <Progress value={progress} aria-label={t(action)} />
                )}
                {status && inProgress(status) && (
                  <HostMaintenanceProgress
                    hostKey={key}
                    status={status}
                    pending
                    t={t}
                  />
                )}
                {item.source && batch.webTarget && !inProgress(status) && (
                  <span role="status" className="flex items-center gap-2">
                    <Spinner aria-hidden="true" />
                    {t(
                      update.web?.phase === "downloading"
                        ? "Downloading update"
                        : update.web?.phase === "installing"
                          ? "Installing update"
                          : "Reconnecting…",
                    )}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </PageBody>
      <StopDialog
        focusHeading={focusHeading}
        t={t}
        onOpenTerminal={onOpenTerminal}
      />
      {instructions && (
        <Instructions
          language={language}
          t={t}
          binary={update.web?.installMode === "manual"}
          trigger={instructions}
          close={() => setInstructions(undefined)}
        />
      )}
    </section>
  );
}
