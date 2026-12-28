import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Check } from "lucide-react";
import { inviteToText, type Device, type Invite } from "@iori/protocol";
import { connection } from "../connection.ts";
import { registeredDateMessage, registeredMessage } from "../i18n.ts";
import { InviteQr } from "../InviteQr.tsx";
import { native } from "../native.ts";
import {
  FieldRow,
  SettingsSection as Section,
} from "../components/page-layout.tsx";
import { Badge } from "../components/ui/badge.tsx";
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
import { Textarea } from "../components/ui/textarea.tsx";
import { ErrorMessage, type Translate } from "./shared.tsx";

function RevokeDialog({
  device,
  currentDevice,
  busy,
  onClose,
  onRevoke,
  t,
}: {
  device?: Device;
  currentDevice: boolean;
  busy: boolean;
  onClose: () => void;
  onRevoke: () => void;
  t: Translate;
}) {
  return (
    <Dialog
      open={Boolean(device)}
      onOpenChange={(open) => !open && !busy && onClose()}
    >
      <DialogContent
        className="w-[min(27.5rem,calc(100vw-2rem))] max-w-[min(27.5rem,calc(100vw-2rem))]"
        data-iori-view="revoke-confirmation"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{t("Revoke registration")}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {device?.name}
          </DialogDescription>
        </DialogHeader>
        <p className="m-0 text-sm leading-relaxed text-muted-foreground">
          {t(
            currentDevice && native.isProductWeb
              ? "All browsers using this iori-web server will lose access to this Host. Files and work on the Host, and data in iori-web, are not deleted."
              : "This device will no longer connect to this Host. Files and work on the Host, and data on this device, are not deleted.",
          )}
          {!currentDevice && (
            <span className="block">
              {t(
                "If this device is an iori-web server, all browsers using it will lose access to this Host.",
              )}
            </span>
          )}
        </p>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={busy}>
              {t("Cancel")}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            data-iori-action="confirm-revoke"
            pending={busy}
            onClick={onRevoke}
          >
            {t("Revoke registration")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Invitation({
  invite,
  status,
  device,
  busy,
  pending,
  onRevoke,
  onNewInvite,
  onNestedBack,
  t,
  language,
}: {
  invite: Invite;
  status?: "expired" | "invalidated";
  device?: Device;
  busy: boolean;
  pending: boolean;
  onRevoke: (device: Device) => void;
  onNewInvite: () => void;
  onNestedBack: (close?: () => void) => void;
  t: Translate;
  language: string;
}) {
  const [copy, setCopy] = useState(false);
  const [error, setError] = useState<string>();
  const codeId = useId();
  const value = inviteToText(invite);
  return (
    <section
      className="grid justify-items-start gap-2"
      data-iori-view="invitation"
    >
      {device ? (
        <>
          <p
            className="m-0 flex items-center gap-2 text-sm text-foreground wrap-anywhere"
            data-iori-state="device-registered"
          >
            <Check
              className="size-4 shrink-0 text-status-running-text"
              aria-hidden="true"
            />
            {registeredMessage(language, device.name)}
          </p>
          <Button
            onClick={() => onRevoke(device)}
            data-iori-action="undo-registration"
          >
            {t("Revoke")}
          </Button>
        </>
      ) : status ? (
        <>
          <p className="m-0 text-sm text-foreground">
            {t(
              status === "expired"
                ? "This invitation has expired."
                : "This invitation was invalidated by a newer invitation.",
            )}
          </p>
          <Button
            data-iori-action="new-invitation"
            disabled={busy}
            pending={pending}
            onClick={onNewInvite}
          >
            {t("Create a new invitation")}
          </Button>
        </>
      ) : (
        <div className="flex w-full min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
          <InviteQr invite={invite} t={t} onNestedBack={onNestedBack} />
          <div className="grid min-w-0 flex-1 basis-60 gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor={codeId}
                className="text-sm font-medium text-foreground"
              >
                {t("Invitation")}
              </label>
              <Button
                variant="outline"
                data-iori-action="copy-invitation"
                onClick={() => {
                  void native
                    .clipboardWrite(value)
                    .then(() => {
                      setCopy(true);
                      setError(undefined);
                    })
                    .catch(() => {
                      setCopy(false);
                      setError(
                        t("Could not copy. Select the text and copy it."),
                      );
                    });
                }}
              >
                {t(copy ? "Copied" : "Copy invitation")}
              </Button>
            </div>
            <ErrorMessage message={error} />
            <Textarea
              id={codeId}
              readOnly
              value={value}
              rows={3}
              className="min-w-0 field-sizing-fixed font-mono [font-variant-ligatures:none]"
              data-iori-field="issued-invitation"
            />
          </div>
        </div>
      )}
    </section>
  );
}

function seenDeviceKey(device: Device) {
  return `${device.publicKey}:${device.registeredAt}`;
}

function readSeen(hostKey: string): string[] {
  try {
    return JSON.parse(
      localStorage.getItem(`iori-devices-seen-${hostKey}`) ?? "[]",
    ) as string[];
  } catch {
    return [];
  }
}

function saveSeen(hostKey: string, devices: Device[]) {
  try {
    localStorage.setItem(
      `iori-devices-seen-${hostKey}`,
      JSON.stringify(devices.map(seenDeviceKey)),
    );
  } catch {
    // Keep the new-device mark for this session when local storage is unavailable.
  }
}

export function DevicesSettings({
  hostKey,
  onOpenMobileWebUi,
  t,
  language,
  onNestedBack,
}: {
  t: Translate;
  language: string;
  hostKey: string;
  onOpenMobileWebUi?: () => void;
  onNestedBack: (close?: () => void) => void;
}) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  const { devices, invitation, error, pending } = connection.devicesOf(hostKey);
  const connected = state.connectedHosts.includes(hostKey);
  const revoked = connection.isRevoked(hostKey);
  const host = state.initial?.hosts.find((item) => item.publicKey === hostKey);
  const [busy, setBusy] = useState<"invite" | "new-invitation">();
  const [revoking, setRevoking] = useState(false);
  const [revoke, setRevoke] = useState<Device>();
  const [seen, setSeen] = useState(() => new Set(readSeen(hostKey)));
  const [revokeErrors, setRevokeErrors] = useState<Set<string>>(
    () => new Set(),
  );
  const list = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const displayStarted = useRef(false);
  // Device data is live. Only mark registrations read when the list comes into view.
  useEffect(() => {
    if (!list.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(list.current);
    return () => observer.disconnect();
  }, []);
  const canInvite = connected && !revoked;
  // Once the registration is gone, neither the success message nor the used invitation applies.
  const invited = invitation?.device;
  const showInvitation =
    !invited ||
    devices.some((device) => seenDeviceKey(device) === seenDeviceKey(invited));

  useEffect(() => {
    onNestedBack(revoke ? () => !revoking && setRevoke(undefined) : undefined);
    return () => onNestedBack(undefined);
  }, [onNestedBack, revoke, revoking]);

  useLayoutEffect(() => {
    if (displayStarted.current || !visible) return;
    const justRegistered = state.registrationReadHostKey === hostKey;
    if (justRegistered && !connected) return;
    if (!justRegistered && !connected && devices.length === 0) return;

    if (justRegistered) {
      const visible = new Set(seen);
      for (const device of devices) visible.add(seenDeviceKey(device));
      setSeen(visible);
      connection.markRegistrationDevicesRead(hostKey);
    }
    saveSeen(hostKey, devices);
    displayStarted.current = true;
  }, [
    hostKey,
    connected,
    devices,
    visible,
    state.registrationReadHostKey,
    seen,
  ]);

  return (
    <Section data-iori-view="devices">
      {onOpenMobileWebUi && (
        <FieldRow label={t("Register a browser")}>
          <Button variant="outline" onClick={onOpenMobileWebUi}>
            {t("Mobile and WebUI")}
          </Button>
        </FieldRow>
      )}
      {host?.connectionScope === "loopback" ? (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {t(
            state.initial?.canSetupHost
              ? "This PC can connect. To connect from other devices, select “Allow connections from other devices” in Connection settings."
              : "On the PC running the Host, open Connection settings in iori and select “Allow connections from other devices”.",
          )}
        </p>
      ) : (
        <FieldRow
          label={t("Invite a new device")}
          description={
            <>
              {native.isProductWeb && (
                <span className="block">
                  {t(
                    "Invite a device to connect to this Host. To add a browser, open Browsers in Settings.",
                  )}
                </span>
              )}
              {t(
                "An invitation can be used once within 10 minutes of creation. A new invitation invalidates the previous one for this Host.",
              )}
              {!canInvite && (
                <span className="block" role="status">
                  {revoked
                    ? t("Get a new invitation and register again.")
                    : t("Reconnect to this Host to create an invitation.")}
                </span>
              )}
            </>
          }
        >
          <Button
            data-iori-action="invite"
            disabled={!canInvite || pending || Boolean(busy)}
            pending={busy === "invite"}
            onClick={() => {
              setBusy("invite");
              void connection
                .createInvite(hostKey)
                .finally(() => setBusy(undefined));
            }}
          >
            {t("Invite a new device")}
          </Button>
        </FieldRow>
      )}
      {error && <ErrorMessage message={t(error)} />}
      {host?.connectionScope !== "loopback" && showInvitation && invitation && (
        <Invitation
          key={invitation.invite.secret}
          invite={invitation.invite}
          status={invitation.status}
          device={invited}
          busy={!canInvite || pending || Boolean(busy)}
          pending={busy === "new-invitation"}
          onRevoke={setRevoke}
          onNestedBack={onNestedBack}
          onNewInvite={() => {
            setBusy("new-invitation");
            void connection
              .createInvite(hostKey)
              .finally(() => setBusy(undefined));
          }}
          t={t}
          language={language}
        />
      )}
      <div
        ref={list}
        className="section-rows"
        role="list"
        data-iori-list="devices"
      >
        {devices.map((device) => (
          <FieldRow
            key={device.publicKey}
            role="listitem"
            data-iori-row="device"
          >
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="truncate text-sm font-medium text-foreground"
                  data-iori-value="device-name"
                >
                  {device.name}
                </span>
                {device.publicKey === state.initial?.publicKey ? (
                  <Badge variant="outline" data-iori-state="this-device">
                    {t("This device")}
                  </Badge>
                ) : !seen.has(seenDeviceKey(device)) ? (
                  <Badge variant="secondary" data-iori-state="new-device">
                    {t("New")}
                  </Badge>
                ) : null}
              </div>
              <p
                className="mt-0.5 mb-0 text-xs text-muted-foreground"
                data-iori-value="device-registered-date"
              >
                {registeredDateMessage(language, device.registeredAt)}
              </p>
            </div>
            <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
              {revokeErrors.has(device.publicKey) && (
                <ErrorMessage
                  message={t("Could not revoke this registration. Retry.")}
                />
              )}
              <Button
                variant="outline"
                data-iori-action="revoke-device"
                onClick={() => setRevoke(device)}
              >
                {t("Revoke registration")}
              </Button>
            </div>
          </FieldRow>
        ))}
      </div>
      <RevokeDialog
        device={revoke}
        busy={revoking}
        currentDevice={revoke?.publicKey === state.initial?.publicKey}
        t={t}
        onClose={() => setRevoke(undefined)}
        onRevoke={async () => {
          if (!revoke) return;
          setRevoking(true);
          const ok = await connection.revoke(hostKey, revoke.publicKey);
          setRevokeErrors((current) => {
            const next = new Set(current);
            if (ok) next.delete(revoke.publicKey);
            else next.add(revoke.publicKey);
            return next;
          });
          setRevoking(false);
          setRevoke(undefined);
        }}
      />
    </Section>
  );
}
