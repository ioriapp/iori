import type { MobileWebUiPreselect } from "../settings/shared.tsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  compareVersions,
  inviteSchema,
  type Invite,
  type HostInfo,
} from "@iori/protocol";
import { native } from "../native.ts";
import { connection } from "../connection.ts";
import { useWebSetupStatus } from "../settings/web-setup/status.ts";
import { notices } from "../notices.ts";
import { clientVersion } from "../updates/host-controller.ts";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import { Separator } from "../components/ui/separator.tsx";
import { FlowDialog } from "../components/flow/FlowDialog.tsx";
import {
  Command,
  Failure,
  P,
  Status,
  Summary,
  Text,
  Warning,
} from "../components/flow/Notice.tsx";
import { Progress, steps } from "../components/flow/Progress.tsx";
import { SetupFields } from "./SetupFields.tsx";
import { SshSetup } from "./SshSetup.tsx";
import {
  message,
  setupLabels,
  setupStep,
  shellArgument,
} from "./ssh-errors.ts";
import type { SetupCompletion, SshStage } from "./ssh-events.ts";
export type { SetupCompletion } from "./ssh-events.ts";

export type LocalHost = {
  installed: boolean;
  canAllowConnections: boolean;
  user?: string;
  host?: HostInfo | null;
  version?: string;
  name?: string;
};

function localStatusError() {
  return connection.getSnapshot().initial?.clientOs === "macos"
    ? "Could not check iori Host on this Mac."
    : "Could not check iori Host on this PC.";
}

export function HostSetupDialog({
  open,
  deviceName,
  t,
  onClose,
  onCompleted,
  onInvitation,
  onOpenWindowsSettings,
  onOpenMobileWebUi,
}: {
  open: boolean;
  deviceName: string;
  t: (key: string) => string;
  onClose: (background?: boolean) => void;
  onCompleted?: (completion: SetupCompletion) => void;
  onInvitation?: () => void;
  onOpenWindowsSettings?: () => void;
  onOpenMobileWebUi?: (target: MobileWebUiPreselect) => void;
}) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  const webSetup = useWebSetupStatus(!state.initial?.mobile);
  const openWebUi = webSetup.status?.supported ? onOpenMobileWebUi : undefined;
  const [remote, setRemote] = useState(false);
  const [name, setName] = useState(deviceName);
  const [local, setLocal] = useState<LocalHost>();
  const [allow, setAllow] = useState(true);
  const [allowed, setAllowed] = useState<boolean | null>();
  const [linger, setLinger] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(false);
  const [stage, setStage] = useState<SshStage>("download");
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [invite, setInvite] = useState<Invite>();
  const [registered, setRegistered] = useState<string>();
  const [warning, setWarning] = useState(false);
  const complete = useRef(false);
  const localInfo = useRef(local);
  localInfo.current = local;
  const loggedStep = useRef<number | undefined>(undefined);
  const active = useRef(false);
  const listener = useRef<Promise<() => void> | undefined>(undefined);
  const localDestination =
    state.initial?.clientOs === "macos" ? "This Mac" : "This PC";
  const callbacks = useRef({ onCompleted, onClose, t, localDestination });
  callbacks.current = { onCompleted, onClose, t, localDestination };
  async function load() {
    setError(undefined);
    try {
      const result = await native.hostSetupStatus();
      setLocal(result ?? undefined);
      if (result?.canAllowConnections && result.installed)
        setAllowed(await native.hostFirewallStatus().catch(() => null));
      else setAllowed(null);
    } catch {
      setError(localStatusError());
    }
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    listener.current = Promise.all([
      native.onHostSetupStage((value) => {
        if (!active.current) return;
        const stage = value as SshStage;
        setStage(stage);
        const grouping = localInfo.current?.installed ? "register" : false;
        const windows = !!localInfo.current?.canAllowConnections;
        const labels = setupLabels(
          callbacks.current.t(callbacks.current.localDestination),
          windows,
          grouping,
          callbacks.current.t,
        );
        const next = setupStep(stage, windows, grouping);
        if (loggedStep.current !== next) {
          const previous = loggedStep.current;
          setLog((lines) => [
            ...lines,
            ...(previous === undefined
              ? []
              : [`${labels[previous]} · ${callbacks.current.t("Done")}`]),
            `${labels[next]} · ${callbacks.current.t("Running")}`,
          ]);
          loggedStep.current = next;
        }
      }),
      native.onHostSetupLinger(() => {
        if (active.current) setLinger(true);
      }),
    ]).then((stops) => () => stops.forEach((stop) => stop()));
    return () => {
      void listener.current?.then((stop) => stop());
    };
  }, []);
  useEffect(() => {
    if (
      !registered ||
      !state.connectedHosts.includes(registered) ||
      state.storageError ||
      complete.current ||
      allowed === undefined
    )
      return;
    complete.current = true;
    setLog((lines) => [
      ...lines,
      `${callbacks.current.t("Register this device")} · ${callbacks.current.t("Done")}`,
    ]);
    setBusy(false);
    setProgress(false);
    if (linger || allowed === false) {
      setWarning(true);
      return;
    }
    const host =
      state.initial?.hosts.find((host) => host.publicKey === registered) ??
      state.host;
    const completion: SetupCompletion = {
      type: local?.installed ? "registered" : "installed",
      hostKey: registered,
      hostName:
        host?.hostName ??
        callbacks.current.t(callbacks.current.localDestination),
    };
    notices.show({
      key: registered,
      action: openWebUi
        ? {
            label: callbacks.current.t("Use on a smartphone…"),
            run: () =>
              openWebUi({
                hostPublicKey: registered,
                hostName: host?.hostName,
              }),
          }
        : undefined,
      text: message(
        callbacks.current.t,
        local?.installed
          ? "Registered this device with iori Host on {host}."
          : "Installed iori Host on {host} and registered this device.",
        { host: callbacks.current.t(callbacks.current.localDestination) },
      ),
    });
    callbacks.current.onCompleted?.(completion);
    callbacks.current.onClose();
  }, [
    registered,
    openWebUi,
    state.connectedHosts,
    state.storageError,
    state.initial,
    state.host,
    allowed,
    linger,
    local?.installed,
  ]);
  async function submit() {
    if (busy) return;
    if (!local) {
      await load();
      return;
    }
    setError(undefined);
    setBusy(true);
    setProgress(true);
    active.current = true;
    loggedStep.current = undefined;
    setStage(local.installed ? "register" : "download");
    try {
      await listener.current;
      if (registered) {
        if (state.storageError) await connection.retrySave();
        else await connection.reconnect();
        return;
      }
      let invitation = invite;
      if (!invitation) {
        const permitted = await native.hostSetupInstall(allow);
        if (!local.installed && local.canAllowConnections)
          setAllowed(permitted);
        setStage("register");
        try {
          invitation = inviteSchema.parse(
            (await native.hostSetupInvite()).invite,
          );
        } catch {
          setError(
            localDestination === "This Mac"
              ? "Could not request an invitation from this Mac’s Host. Check that it is running and retry."
              : "Could not request an invitation from this PC’s Host. Check that it is running and retry.",
          );
          return;
        }
        setInvite(invitation);
      }
      const ok = await connection.pair(invitation, name);
      const current = connection.getSnapshot();
      if (
        ok ||
        (current.host?.publicKey === invitation.hostKey &&
          current.devices.length > 0)
      )
        setRegistered(invitation.hostKey);
      else if (current.error) {
        setError(current.error);
        if (current.error.includes("This invitation cannot be used"))
          setInvite(undefined);
      }
    } catch (cause) {
      const detail = /^LOCAL_SETUP_FAILED:([^\n]+)\n([\s\S]*)$/.exec(
        String(cause),
      );
      const key =
        detail?.[1] === "download"
          ? "Could not download iori Host. Check the connection and retry."
          : detail?.[1] === "verification"
            ? "Could not verify iori Host. Retry downloading."
            : "Could not install or start iori Host. Retry the installation.";
      setError(key);
      if (detail) setLog((lines) => [...lines, detail[2]!]);
    } finally {
      setBusy(false);
      active.current = false;
    }
  }
  function close() {
    if (warning && registered)
      onCompleted?.({ type: "closedAfterWarning", hostKey: registered });
    onClose(continuesAfterClose);
  }
  if (remote)
    return (
      <SshSetup
        open={open}
        name={name}
        t={t}
        onName={setName}
        onLocal={() => setRemote(false)}
        onClose={onClose}
        onOpenMobileWebUi={onOpenMobileWebUi}
        onCompleted={onCompleted}
        onInvitation={onInvitation}
        onOpenWindowsSettings={onOpenWindowsSettings}
      />
    );
  const host = t(localDestination);
  const version = local?.host?.version ?? local?.version;
  const currentError =
    (error ? t(error) : undefined) ??
    (registered && state.storageError
      ? t("Could not save the registration. Retry saving.")
      : registered && state.error
        ? t(state.error)
        : undefined);
  const continuesAfterClose =
    busy || Boolean(registered && !warning && !currentError);
  const names = [name, host, local?.user ?? ""];
  const m = (key: string) =>
    message(t, key, { host, version: version ?? "", user: local?.user ?? "" });
  let panel = !local ? (
    <Status>
      {t(
        localDestination === "This Mac"
          ? "Checking iori Host on this Mac"
          : "Checking iori Host on this PC",
      )}
    </Status>
  ) : local.installed ? (
    <div className="grid content-start gap-3">
      <Text>
        {version
          ? m(
              "iori Host {version} is already installed on {host}. This device will be registered with it.",
            )
          : t(
              "Register this device with the existing iori Host without reinstalling it.",
            )}
      </Text>
      {version && compareVersions(version, clientVersion) < 0 && (
        <Text muted>
          {t(
            "After registration, select “Update iori Host” in Settings to update to the latest version.",
          )}
        </Text>
      )}
    </div>
  ) : local.canAllowConnections ? (
    <div className="grid content-start gap-1.5">
      <label className="flex items-center gap-2.5 text-sm [@media(pointer:coarse)]:min-h-11">
        <Checkbox
          checked={allow}
          onCheckedChange={(value) => setAllow(value === true)}
        />
        <span>{t("Allow connections from other devices")}</span>
      </label>
      <Text muted>
        {t(
          allow
            ? "Windows will ask for administrator approval once during installation."
            : "Only this PC can use it.",
        )}
      </Text>
    </div>
  ) : (
    <></>
  );
  if (currentError)
    panel = (
      <Failure>
        <P>{currentError}</P>
      </Failure>
    );
  if (progress)
    panel = (
      <Progress
        t={t}
        names={names}
        items={steps(
          setupLabels(
            host,
            !!local?.canAllowConnections,
            local?.installed ? "register" : false,
            t,
          ),
          setupStep(
            stage,
            !!local?.canAllowConnections,
            local?.installed ? "register" : false,
          ),
          currentError ? "failed" : "current",
        )}
        log={log}
      >
        {currentError ? panel : null}
      </Progress>
    );
  if (warning)
    panel = (
      <div className="grid content-start gap-3">
        <Text>
          {m(
            local?.installed
              ? "Registered this device with iori Host on {host}."
              : "Installed iori Host on {host} and registered this device.",
          )}
        </Text>
        {openWebUi && (
          <Button
            variant="outline"
            className="justify-self-start"
            onClick={() => {
              close();
              openWebUi({
                hostPublicKey: registered,
                hostName: local?.host?.hostName,
              });
            }}
          >
            {t("Use on a smartphone…")}
          </Button>
        )}
        {allowed === false && (
          <Warning>
            <P>
              {t(
                "This PC can connect. To connect from other devices, select “Allow connections from other devices” in Connection settings.",
              )}
            </P>
          </Warning>
        )}
        {linger && (
          <Warning>
            <P names={names}>
              {m(
                local?.user
                  ? "iori Host will stop when {user} logs out of {host}. To keep it running after logout, run this command with administrator privileges."
                  : "iori Host will stop when you log out of {host}. To keep it running after logout, run this command with administrator privileges as the user running iori Host.",
              )}
            </P>
            <Command t={t}>
              {local?.user
                ? `sudo loginctl enable-linger ${shellArgument(local.user)}`
                : 'sudo loginctl enable-linger "$USER"'}
            </Command>
          </Warning>
        )}
      </div>
    );
  return (
    <FlowDialog
      open={open}
      kind="setup"
      title={t("Set up iori Host")}
      description={
        local && !progress && !warning
          ? t(
              local.installed
                ? "Register this device with iori Host."
                : "Install iori Host and register this device.",
            )
          : undefined
      }
      t={t}
      names={names}
      fields={
        progress || warning ? (
          <Summary names={names}>
            {message(t, "{host} · This device: {device}", {
              host,
              device: name,
            })}
          </Summary>
        ) : (
          <SetupFields
            name={name}
            remote={false}
            t={t}
            onName={setName}
            onRemote={setRemote}
          />
        )
      }
      panel={panel}
      footer={{
        cancel: warning || progress ? t("Close") : t("Cancel"),
        primary: warning
          ? null
          : t(
              currentError
                ? "Retry"
                : local?.installed
                  ? "Register with this iori Host"
                  : "Install",
            ),
        primaryDisabled:
          busy ||
          (progress && !currentError) ||
          !name.trim() ||
          (!local && !error),
        primaryOutline: !!currentError,
        note: continuesAfterClose
          ? t("Setup will continue after closing.")
          : !name.trim() && !busy
            ? t("Enter a name for this device")
            : undefined,
        onCancel: close,
        onPrimary: () => void submit(),
      }}
      onOpenChange={(visible) => {
        if (!visible) close();
      }}
    />
  );
}
export function LocalHostConnections({
  hostKey,
  connectionScope,
  t,
}: {
  hostKey: string;
  connectionScope?: HostInfo["connectionScope"];
  t: (s: string) => string;
}) {
  const [status, setStatus] = useState<"available" | "failed">();
  const [statusRetry, setStatusRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>();
  useEffect(() => {
    let cancelled = false;
    setStatus(undefined);
    void native.hostSetupStatus().then(
      (value) => {
        if (
          cancelled ||
          !value?.canAllowConnections ||
          value.host?.publicKey !== hostKey
        )
          return;
        setStatus("available");
        void native
          .hostFirewallStatus()
          .then((value) => {
            if (!cancelled) setAllowed(value);
          })
          .catch(() => {});
      },
      () => {
        if (!cancelled) setStatus("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [hostKey, statusRetry]);
  if (!status) return null;
  if (status === "failed")
    return (
      <>
        <Separator />
        <section
          className="grid max-w-full justify-items-start gap-2.5 pt-3"
          role="alert"
        >
          <p className="m-0 text-xs leading-relaxed text-status-failed-text wrap-anywhere">
            {t(localStatusError())}
          </p>
          <Button
            variant="outline"
            onClick={() => setStatusRetry((value) => value + 1)}
          >
            {t("Retry")}
          </Button>
        </section>
      </>
    );
  return (
    <>
      <Separator />
      <section className="grid max-w-full justify-items-start gap-2.5 pt-3">
        {allowed && connectionScope !== "loopback" ? (
          <p className="m-0 text-sm text-foreground">
            {t("Connections from other devices are allowed")}
          </p>
        ) : (
          <>
            <p className="m-0 text-xs leading-relaxed font-normal text-muted-foreground wrap-anywhere">
              {t(
                "Windows will ask for administrator approval to allow other devices to connect.",
              )}
            </p>
            <Button
              variant="outline"
              pending={busy}
              data-iori-action="allow-host-connections"
              onClick={() => {
                setBusy(true);
                setFailed(false);
                void native
                  .hostFirewall()
                  .then((allowed) => {
                    setAllowed((previous) => allowed || previous);
                    setFailed(!allowed);
                  })
                  .catch(() => setFailed(true))
                  .finally(() => setBusy(false));
              }}
            >
              {t("Allow connections from other devices")}
            </Button>
          </>
        )}
        {failed && (
          <p
            role="alert"
            className="m-0 text-xs leading-relaxed text-status-failed-text wrap-anywhere"
          >
            {t(
              "Could not allow connections. This PC can connect. To connect from other devices, select “Allow connections from other devices” in Connection settings.",
            )}
          </p>
        )}
      </section>
    </>
  );
}

export function HostSetupChoices({
  t,
  onLocal,
  onInvitation,
}: {
  t: (key: string) => string;
  onLocal: () => void;
  onInvitation: () => void;
}) {
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-2">
      <p className="basis-full text-sm text-muted-foreground">
        {t(
          "Set up iori Host to get started, or connect with an invitation if you have one.",
        )}
      </p>
      <Button data-iori-action="setup-host" onClick={onLocal}>
        {t("Set up iori Host")}
      </Button>
      <Button
        variant="outline"
        data-iori-action="connect-invitation"
        onClick={onInvitation}
      >
        {t("Connect with an invitation")}
      </Button>
    </div>
  );
}
