import { useEffect, useState } from "react";
import type { Device } from "@iori/protocol";
import { Ellipsis, ExternalLink } from "lucide-react";
import source from "../../../../release-source.txt?raw";
import { Status, Text, Warning } from "../components/flow/Notice.tsx";
import {
  FieldRow,
  PageHeader,
  SettingsSection,
} from "../components/page-layout.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import {
  native,
  type WebSetupBrowser,
  type WebSetupStatus,
  type WebSetupVerification,
} from "../native.ts";
import { ErrorMessage, type Translate } from "./shared.tsx";
import { BrowserDates, BrowserList } from "./web-setup/BrowserList.tsx";
import {
  CopyValue,
  funnelWarning,
  LocalHostAccess,
  Option,
} from "./web-setup/Fields.tsx";
import { InviteDialog, type PendingInvite } from "./web-setup/InviteDialog.tsx";
import { SetupDialog } from "./web-setup/SetupDialog.tsx";

const stages = {
  download: "Downloading",
  verify: "Verifying",
  configure: "Configuring",
  start: "Starting",
};
const verificationMessages: Record<WebSetupVerification, string> = {
  ok: "Connected to this WebUI.",
  different_service:
    "Another service responded or the Host header was not forwarded correctly. Check the forwarding address and reverse proxy settings.",
  funnel_blocked: funnelWarning,
  tls_error:
    "Could not establish a secure connection. Check the HTTPS certificate.",
  unreachable:
    "Could not reach the WebUI. Check the network and forwarding address.",
  redirect:
    "This URL redirects to another page. Use the direct URL of the WebUI.",
};
function blocksInvitation(result?: WebSetupVerification) {
  return (
    result === "funnel_blocked" ||
    result === "different_service" ||
    result === "redirect"
  );
}

const failures = {
  setup: "Could not set up the WebUI. Try again.",
  update: "Could not update the WebUI. Retry.",
  start: "Could not start the WebUI. Retry.",
  stop: "Could not stop the WebUI. Retry.",
  restart: "Could not restart the WebUI. Retry.",
  uninstall: "Could not uninstall the WebUI. Retry.",
  add: "Could not add this Host. Try again.",
  revoke: "Could not revoke this registration. Retry.",
};
type Action = keyof typeof failures;

function failureMessage(action: Action, cause: unknown) {
  switch (cause) {
    case "port_in_use":
      return "The port is in use. Close the app using it and try again.";
    case "download":
      return "Could not download the WebUI. Check your connection and retry.";
    case "verify":
      return "Could not verify the WebUI. Retry downloading.";
    case "start":
      return failures.start;
    case "local":
    case "connect_failed":
      return "Could not connect to the Host. Check that the Host is running, then try again.";
    case "invite_rejected":
    case "invalid_invite":
      return "The Host rejected the invitation. Try again.";
    default:
      return failures[action];
  }
}

export function MobileWebUiSettings({
  status,
  localDevices,
  refresh,
  failed,
  language,
  mac,
  t,
  onInviteFromHost,
  onOpenDevices,
  onNestedBack,
}: {
  status: WebSetupStatus;
  localDevices?: Device[];
  refresh: () => Promise<WebSetupStatus | undefined>;
  failed: boolean;
  language: string;
  mac: boolean;
  t: Translate;
  onInviteFromHost?: () => void;
  onOpenDevices?: (key: string) => void;
  onNestedBack: (close?: () => void) => void;
}) {
  const [dialog, setDialog] = useState<
    "setup" | "invite" | "update" | "uninstall" | WebSetupBrowser
  >();
  const [busy, setBusy] = useState<Action | "check" | "refresh">();
  const [progress, setProgress] = useState<string>();
  const [error, setError] = useState<string>();
  const [deleteData, setDeleteData] = useState(false);
  const [uninstalled, setUninstalled] = useState<{ removeCommand?: string }>();
  const [pendingInvite, setPendingInvite] = useState<PendingInvite>();
  const [verification, setVerification] = useState<WebSetupVerification>();
  const [revision, setRevision] = useState(0);
  const { localHost, running, publicUrl, installed } = status;
  const added =
    status.hosts.some((host) => host.publicKey === localHost?.publicKey) &&
    (!status.webPublicKey ||
      !localDevices ||
      localDevices.some((device) => device.publicKey === status.webPublicKey));
  const dates = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const japanese = language.toLowerCase().startsWith("ja");
  const guide =
    source.trim().replace(/\/releases\/?$/u, "") +
    "/blob/main/guides/self-hosted-webui" +
    (japanese ? ".ja.md" : ".md");
  const blocked = blocksInvitation(verification);
  const uncertain =
    verification === "unreachable" || verification === "tls_error";
  // When setup changes the URL, its own verification replaces the initial check.
  const [configuredHere, setConfiguredHere] = useState(false);

  useEffect(() => {
    if (!running || configuredHere) return;
    let active = true;
    void native.webSetupTailscaleStatus().then(
      (result) => {
        if (active && result.funnelOnTarget) {
          setVerification("funnel_blocked");
          setDialog((current) => (current === "invite" ? undefined : current));
        }
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [running, configuredHere]);

  async function verify(skipServe = false) {
    const [serve, result] = await Promise.all([
      skipServe
        ? undefined
        : native.webSetupTailscaleStatus().catch(() => undefined),
      native.webSetupVerifyUrl().catch(() => "unreachable" as const),
    ]);
    const checked = serve?.funnelOnTarget ? "funnel_blocked" : result;
    setVerification(checked);
    return checked;
  }

  async function check() {
    setBusy("check");
    const result = await verify();
    if (blocksInvitation(result)) setDialog(undefined);
    setBusy(undefined);
  }

  function close() {
    if (dialog === "invite" || typeof dialog === "object")
      setRevision((value) => value + 1);
    setDialog(undefined);
    setError(undefined);
    setDeleteData(false);
  }

  async function run(
    action: Action,
    operation: () => Promise<unknown>,
    addHost = false,
    custom = false,
  ) {
    setBusy(action);
    const retryingAdd = action === "add" && dialog === "invite";
    if (!retryingAdd) setError(undefined);
    let unsubscribe: (() => void) | undefined;
    try {
      if (action === "setup" || action === "update") {
        setProgress(
          action === "setup" && installed ? "Configuring" : "Downloading",
        );
        unsubscribe = await native.onWebSetupStage((value) =>
          setProgress(stages[value]),
        );
      }
      await operation();
      if (retryingAdd) setError(undefined);
      if (action === "setup" || action === "uninstall") {
        setPendingInvite(undefined);
      }
      if (addHost) {
        try {
          await native.webSetupAddLocalHost();
        } catch (cause) {
          setError(failureMessage("add", cause));
        }
      }
      if (action === "revoke") setRevision((value) => value + 1);
      if (action === "setup") setConfiguredHere(true);
      if (action === "stop") setConfiguredHere(false);
      if (action === "uninstall" || action === "setup" || action === "stop")
        setVerification(undefined);
      const next = await refresh();
      setDeleteData(false);
      if (action === "setup") {
        setUninstalled(undefined);
        if (next?.running) {
          setProgress("Checking");
          const result = await verify(custom);
          if (!installed && !blocksInvitation(result)) {
            setDialog("invite");
            return;
          }
        }
      }
      if (!retryingAdd) setDialog(undefined);
    } catch (cause) {
      const next = await refresh();
      if (action === "setup" && next?.installed && !installed)
        setDialog(undefined);
      setError(failureMessage(action, cause));
    } finally {
      unsubscribe?.();
      setProgress(undefined);
      setBusy(undefined);
    }
  }

  const invite = installed && (
    <Button
      disabled={!running || blocked || !!busy || !publicUrl}
      onClick={() => {
        setError(undefined);
        setDialog("invite");
      }}
    >
      {t("Invite a new browser")}
    </Button>
  );
  const revoke = typeof dialog === "object" ? dialog : undefined;
  const uninstall = dialog === "uninstall";
  const updating = dialog === "update";
  const message = error && t(error);
  return (
    <>
      <PageHeader
        title={t("Mobile and WebUI")}
        actions={invite}
        description={
          installed
            ? undefined
            : t("Control multiple Hosts from your smartphone or browser.")
        }
      />
      {(failed || status.controlError || busy === "refresh") && (
        <Warning>
          <p>{t("Could not check the WebUI status.")}</p>
          <Button
            variant="outline"
            disabled={!!busy}
            pending={busy === "refresh"}
            onClick={() => {
              setBusy("refresh");
              void refresh().finally(() => setBusy(undefined));
            }}
          >
            {t(status.controlError ? "Check again" : "Retry")}
          </Button>
        </Warning>
      )}
      {!dialog && <ErrorMessage message={message} />}
      {!installed ? (
        <>
          <SettingsSection>
            <div className="grid justify-items-start gap-2">
              <Button
                disabled={!!busy}
                onClick={() => {
                  setError(undefined);
                  setDialog("setup");
                }}
              >
                {t(
                  mac
                    ? "Set up WebUI on this Mac…"
                    : "Set up WebUI on this PC…",
                )}
              </Button>
              {status.manualInstallDetected && (
                <Text muted>
                  {t(
                    "A manual installation was found in another folder. It will run independently and won’t be stopped or overwritten.",
                  )}
                </Text>
              )}
            </div>
            {uninstalled && (
              <div className="grid gap-2">
                <p role="status">{t("The WebUI was uninstalled.")}</p>
                {uninstalled.removeCommand && (
                  <>
                    <Text>{t("Run this command to stop forwarding.")}</Text>
                    <CopyValue
                      value={uninstalled.removeCommand}
                      label="Copy command"
                      t={t}
                    />
                  </>
                )}
              </div>
            )}
          </SettingsSection>
          <SettingsSection title={t("Use another server")}>
            <FieldRow className="justify-start">
              <Button
                variant="link"
                onClick={() =>
                  void native.openUrl(
                    guide +
                      (japanese
                        ? "#1-tailscale-serve-で-https-を設定する"
                        : "#1-set-up-https-with-tailscale-serve"),
                  )
                }
              >
                Tailscale Serve <ExternalLink aria-hidden="true" />
              </Button>
              <Button
                variant="link"
                onClick={() => void native.openUrl(guide + "#docker-compose")}
              >
                Docker Compose <ExternalLink aria-hidden="true" />
              </Button>
              {onInviteFromHost && (
                <Button variant="outline" onClick={onInviteFromHost}>
                  {t("Invite from Host…")}
                </Button>
              )}
            </FieldRow>
          </SettingsSection>
        </>
      ) : (
        <>
          <SettingsSection>
            <FieldRow>
              <div className="flex items-center gap-2 text-sm">
                <Badge variant={running ? "running" : "neutral"}>
                  {t(running ? "Running" : "Stopped")}
                </Badge>
                {status.version && (
                  <span>
                    {t("Version")} {status.version}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {status.updateAvailable && (
                  <Button
                    variant="outline"
                    disabled={!!busy}
                    onClick={() => {
                      setError(undefined);
                      setDialog("update");
                    }}
                  >
                    {t("webSetup.update")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={!!busy}
                  pending={busy === "stop" || busy === "start"}
                  onClick={() =>
                    void (running
                      ? run("stop", native.webSetupStop)
                      : run("start", native.webSetupStart))
                  }
                >
                  {t(running ? "Stop" : "webSetup.start")}
                </Button>
                <Button
                  variant="outline"
                  disabled={!running || !!busy}
                  pending={busy === "restart"}
                  onClick={() => void run("restart", native.webSetupRestart)}
                >
                  {t("command.restart")}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon"
                      variant="outline"
                      aria-label={t("More actions")}
                      disabled={!!busy}
                    >
                      <Ellipsis aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() => {
                        setError(undefined);
                        setDialog("setup");
                      }}
                    >
                      {t("Change destination…")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => {
                        setError(undefined);
                        setDialog("uninstall");
                      }}
                    >
                      {t("Uninstall…")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </FieldRow>
            {publicUrl && (
              <FieldRow stacked label={t("WebUI URL")}>
                <CopyValue value={publicUrl} label="Copy URL" t={t}>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!running || !!busy}
                    pending={busy === "check"}
                    onClick={() => void check()}
                  >
                    {t("Check again")}
                  </Button>
                </CopyValue>
                {verification &&
                  (verification === "funnel_blocked" || uncertain ? (
                    <Warning>{t(verificationMessages[verification])}</Warning>
                  ) : verification === "ok" ? (
                    <p
                      role="status"
                      className="text-xs text-status-running-text"
                    >
                      {t(verificationMessages.ok)}
                    </p>
                  ) : (
                    <ErrorMessage
                      message={t(verificationMessages[verification])}
                    />
                  ))}
              </FieldRow>
            )}
            {localHost && (
              <FieldRow
                label={
                  <span className="[overflow-wrap:anywhere]">
                    {localHost.hostName}
                  </span>
                }
                description={
                  added && !onOpenDevices
                    ? t("Register this Host with this app to open Devices.")
                    : running &&
                      !added && <LocalHostAccess host={localHost} t={t} />
                }
              >
                {added ? (
                  <>
                    <Badge variant="outline">{t("webSetup.added")}</Badge>
                    <Button
                      variant="outline"
                      disabled={!onOpenDevices}
                      onClick={() => onOpenDevices?.(localHost.publicKey)}
                    >
                      {t("Open Devices")}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="outline"
                    disabled={!running || !!busy}
                    pending={busy === "add"}
                    onClick={() => void run("add", native.webSetupAddLocalHost)}
                  >
                    {t("Add this Host")}
                  </Button>
                )}
              </FieldRow>
            )}
          </SettingsSection>
          {running && (
            <BrowserList
              key={revision}
              t={t}
              dates={dates}
              disabled={!!busy}
              onRevoke={(browser) => {
                setError(undefined);
                setDialog(browser);
              }}
            />
          )}
        </>
      )}
      {dialog === "setup" && (
        <SetupDialog
          status={status}
          localHost={added ? undefined : localHost}
          t={t}
          mac={mac}
          progress={progress}
          error={message}
          onClose={close}
          onSubmit={(url, port, addHost, custom) =>
            void run(
              "setup",
              () =>
                installed
                  ? native.webSetupChangeUrl(url)
                  : native.webSetupInstall(url, port),
              addHost,
              custom,
            )
          }
        />
      )}
      {dialog === "invite" && !blocked && publicUrl && (
        <InviteDialog
          url={publicUrl}
          language={language}
          dates={dates}
          t={t}
          notice={message}
          adding={busy === "add"}
          retryAdd={() => void run("add", native.webSetupAddLocalHost)}
          invite={pendingInvite}
          onInvite={setPendingInvite}
          onNestedBack={onNestedBack}
          warning={
            uncertain ? t(verificationMessages[verification]) : undefined
          }
          check={check}
          checking={busy === "check"}
          verify={async () => {
            const result = await verify();
            if (blocksInvitation(result)) {
              close();
              return false;
            }
            // If the PC cannot verify the URL, show the warning before the user chooses to proceed.
            return result === "ok" || uncertain;
          }}
          onClose={close}
          onRevoke={(browser) => {
            setError(undefined);
            setDialog(browser);
          }}
        />
      )}
      {(updating || uninstall || revoke) && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) close();
          }}
        >
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle className="[overflow-wrap:anywhere]">
                {revoke
                  ? t("Revoke the registration for “{name}”?").replace(
                      "{name}",
                      () => revoke.name,
                    )
                  : t(uninstall ? "Uninstall the WebUI?" : "Update the WebUI?")}
              </DialogTitle>
              <DialogDescription>
                {revoke && (
                  <span className="mb-2 block">
                    <BrowserDates browser={revoke} dates={dates} t={t} />
                  </span>
                )}
                {t(
                  revoke
                    ? "The browser will disconnect immediately and stop receiving push notifications. Any unused invitations it issued will become invalid. To use iori in that browser again, register it with a new invitation."
                    : uninstall
                      ? "Browsers will lose access to this WebUI."
                      : "Browsers will disconnect during the update. Reconnect and reload the page after the update.",
                )}
              </DialogDescription>
            </DialogHeader>
            {uninstall && !busy && (
              <>
                <Option
                  label={t("Also delete WebUI data")}
                  checked={deleteData}
                  onChange={setDeleteData}
                />
                {deleteData && (
                  <Warning>
                    {t(
                      "All WebUI registrations, keys, settings and drafts will be permanently deleted.",
                    )}
                  </Warning>
                )}
              </>
            )}
            {progress && <Status>{t(progress)}</Status>}
            <ErrorMessage message={message} />
            <DialogFooter>
              <Button variant="outline" disabled={!!busy} onClick={close}>
                {t("Cancel")}
              </Button>
              <Button
                variant={updating ? "default" : "destructive"}
                pending={!!busy}
                onClick={() => {
                  if (revoke)
                    void run("revoke", () =>
                      native.webSetupBrowsersRevoke(revoke.id),
                    );
                  else if (uninstall)
                    void run("uninstall", async () =>
                      setUninstalled(
                        await native.webSetupUninstall(deleteData),
                      ),
                    );
                  else void run("update", native.webSetupUpdate);
                }}
              >
                {t(
                  revoke
                    ? "Revoke registration"
                    : uninstall
                      ? "Uninstall"
                      : "webSetup.update",
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
