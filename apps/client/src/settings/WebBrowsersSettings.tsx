import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { FieldRow, SettingsSection } from "../components/page-layout.tsx";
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
import { Input } from "../components/ui/input.tsx";
import { InviteQr } from "../InviteQr.tsx";
import { native } from "../native.ts";
import {
  blockWebSession,
  inviteWebBrowser,
  listWebBrowsers,
  revokeWebBrowser,
  type WebBrowser,
  type WebInvitation,
} from "../web-session.ts";
import { BrowserDates } from "./web-setup/BrowserList.tsx";
import { ErrorMessage, type Translate } from "./shared.tsx";

function InvitationField({
  label,
  value,
  action,
  t,
}: {
  label: string;
  value: string;
  action: string;
  t: Translate;
}) {
  const [result, setResult] = useState<"copied" | "error">();
  return (
    <FieldRow stacked label={label}>
      <div className="flex min-w-0 items-center gap-2">
        <Input
          className="font-mono"
          aria-label={label}
          readOnly
          value={value}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          variant="outline"
          onClick={() => {
            void native.clipboardWrite(value).then(
              () => setResult("copied"),
              () => setResult("error"),
            );
          }}
        >
          {result === "copied" ? t("Copied") : action}
        </Button>
      </div>
      {result === "error" && (
        <ErrorMessage
          message={t("Could not copy. Select the text and copy it.")}
        />
      )}
    </FieldRow>
  );
}

export function WebBrowsersSettings({
  t,
  language,
  onNestedBack,
}: {
  t: Translate;
  language: string;
  onNestedBack: (close?: () => void) => void;
}) {
  const revokeTrigger = useRef<HTMLButtonElement>(null);
  const reloadButton = useRef<HTMLButtonElement>(null);
  const [browsers, setBrowsers] = useState<WebBrowser[]>();
  const [invitation, setInvitation] = useState<WebInvitation | "expired">();
  const [inviteFailed, setInviteFailed] = useState(false);
  const [selected, setSelected] = useState<WebBrowser>();
  const [busy, setBusy] = useState<"invite" | "revoke">();
  const revoking = busy === "revoke";
  const [revokeFailed, setRevokeFailed] = useState(false);
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh((value) => value + 1);

  useEffect(() => {
    let active = true;
    window.addEventListener("focus", reload);
    void listWebBrowsers().then(
      ({ browsers }) => {
        if (active) {
          setBrowsers(browsers);
          setError(undefined);
        }
      },
      () => {
        if (active) setError("Could not load the list of browsers. Retry.");
      },
    );
    return () => {
      active = false;
      window.removeEventListener("focus", reload);
    };
  }, [refresh]);

  useEffect(() => {
    if (!invitation || invitation === "expired") return;
    const timer = window.setTimeout(
      () =>
        setInvitation((current) =>
          current === invitation ? "expired" : current,
        ),
      invitation.expiresAt - Date.now(),
    );
    return () => window.clearTimeout(timer);
  }, [invitation]);

  const closeDialog = useCallback(() => {
    if (!revoking) {
      setSelected(undefined);
      setRevokeFailed(false);
    }
  }, [revoking]);

  useEffect(() => {
    onNestedBack(selected ? closeDialog : undefined);
    return () => onNestedBack(undefined);
  }, [onNestedBack, selected, closeDialog]);

  async function invite() {
    setBusy("invite");
    setInviteFailed(false);
    try {
      setInvitation(await inviteWebBrowser());
    } catch {
      setInviteFailed(true);
    } finally {
      setBusy(undefined);
    }
  }

  async function revoke(browser: WebBrowser) {
    setBusy("revoke");
    setRevokeFailed(false);
    try {
      await revokeWebBrowser(browser.id);
      setSelected(undefined);
      if (browser.current) blockWebSession("expired");
      else {
        revokeTrigger.current = null;
        reload();
      }
    } catch {
      setRevokeFailed(true);
    } finally {
      setBusy(undefined);
    }
  }

  const dates = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const browserDates = (browser: WebBrowser) => (
    <BrowserDates
      browser={{ ...browser, lastUsedAt: browser.lastSeenAt }}
      dates={dates}
      t={t}
    />
  );
  return (
    <>
      <SettingsSection belowTabs>
        <FieldRow label={t("WebUI URL")}>
          <span className="select-text text-sm wrap-anywhere">
            {window.location.origin}
          </span>
        </FieldRow>
      </SettingsSection>
      <SettingsSection
        actions={
          <Button ref={reloadButton} variant="outline" onClick={reload}>
            {t("Reload")}
          </Button>
        }
        title={t("Registered browsers")}
      >
        {error && <ErrorMessage message={t(error)} />}
        {!browsers && !error && <p role="status">{t("Loading")}</p>}
        <div role="list" className="section-rows">
          {browsers?.map((browser) => (
            <FieldRow key={browser.id} role="listitem">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium wrap-anywhere">
                  {browser.name}
                  {browser.current && (
                    <Badge variant="outline">{t("This browser")}</Badge>
                  )}
                </div>
                <p className="mt-0.5 mb-0 text-xs text-muted-foreground">
                  {browserDates(browser)}
                </p>
              </div>
              <Button
                variant="outline"
                disabled={Boolean(busy)}
                onClick={(event) => {
                  revokeTrigger.current = event.currentTarget;
                  setSelected(browser);
                }}
              >
                {t("Revoke registration")}
              </Button>
            </FieldRow>
          ))}
        </div>
      </SettingsSection>
      <SettingsSection
        className="max-md:[&>.section-heading]:flex-col"
        description={
          <>
            <span className="block">
              {t(
                "A registered browser can control all Hosts registered with this iori-web server. Invite only browsers you trust.",
              )}
            </span>
            {t(
              "Each invitation can be used once within 10 minutes of creation. Creating a new invitation does not invalidate previous invitations.",
            )}
          </>
        }
        actions={
          <Button
            pending={busy === "invite"}
            disabled={Boolean(busy)}
            onClick={() => void invite()}
          >
            {t("Invite a new browser")}
          </Button>
        }
      >
        {inviteFailed && (
          <ErrorMessage
            message={t("Could not create the invitation. Retry.")}
          />
        )}
        {invitation === "expired" ? (
          <p role="status" className="text-sm text-foreground">
            {t("This invitation has expired.")}
          </p>
        ) : (
          invitation && (
            <Fragment key={invitation.code}>
              <FieldRow stacked className="empty:hidden">
                <InviteQr
                  invite={invitation.inviteUrl}
                  caption={t(
                    "Scan the QR code with your phone’s camera to open.",
                  )}
                  t={t}
                  onNestedBack={onNestedBack}
                />
              </FieldRow>
              <InvitationField
                label={t("Invitation link")}
                action={t("Copy link")}
                value={invitation.inviteUrl}
                t={t}
              />
              <InvitationField
                label={t("Invitation")}
                action={t("Copy invitation")}
                value={invitation.code}
                t={t}
              />
            </Fragment>
          )
        )}
      </SettingsSection>
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && closeDialog()}
      >
        <DialogContent
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const trigger = revokeTrigger.current;
            (trigger?.isConnected ? trigger : reloadButton.current)?.focus({
              preventScroll: true,
            });
          }}
        >
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">
              {selected?.current
                ? t("Revoke this browser’s registration?")
                : t("Revoke the registration for “{name}”?").replace(
                    "{name}",
                    () => selected?.name ?? "",
                  )}
            </DialogTitle>
            <DialogDescription>
              {selected?.current && (
                <span className="block wrap-anywhere">{selected.name}</span>
              )}
              {selected && (
                <span className="mb-2 block">{browserDates(selected)}</span>
              )}
              <span className="block">
                {t(
                  "All browsers and Home Screen apps using this registration will disconnect.",
                )}
              </span>
              {t(
                "The browser will disconnect immediately and stop receiving push notifications. Any unused invitations it issued will become invalid. To use iori in that browser again, register it with a new invitation.",
              )}
            </DialogDescription>
          </DialogHeader>
          {selected?.current && browsers?.length === 1 && (
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              {t(
                "No registered browsers will remain. To use the WebUI again, run iori-web invite on the server to create a new invitation.",
              )}
            </p>
          )}
          {revokeFailed && (
            <ErrorMessage
              message={t("Could not revoke this registration. Retry.")}
            />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={revoking}>
                {t("Cancel")}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              pending={revoking}
              onClick={() => selected && void revoke(selected)}
            >
              {t("Revoke registration")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
