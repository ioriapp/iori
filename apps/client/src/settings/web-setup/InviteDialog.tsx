import { useEffect, useState } from "react";
import { InviteQr } from "../../InviteQr.tsx";
import { registeredMessage } from "../../i18n.ts";
import { Status, Text, Warning } from "../../components/flow/Notice.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import {
  native,
  type WebSetupBrowser,
  type WebSetupInvite,
  type WebSetupInviteStatus,
  type WebSetupHost,
} from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";
import { remoteAction, type Remote } from "./actions.ts";
import { CopyValue, LocalHostAccess } from "./Fields.tsx";

export function InviteDialog({
  t,
  language,
  dates,
  onClose,
  onRevoke,
  onNestedBack,
  notice,
  host,
  remote,
  retryAdd,
  adding,
  invite,
  onInvite,
  warning,
  canOverride,
  issue,
  issuing,
  issueFailed,
}: {
  t: Translate;
  language: string;
  dates: Intl.DateTimeFormat;
  onClose: () => void;
  onRevoke: (browser: WebSetupBrowser) => void;
  onNestedBack: (close?: () => void) => void;
  notice?: string;
  remote?: Remote;
  host?: WebSetupHost;
  retryAdd: () => void;
  adding: boolean;
  invite?: WebSetupInvite;
  onInvite: (next?: WebSetupInvite) => void;
  warning?: string;
  canOverride: boolean;
  issue: (override: boolean) => void;
  issuing: boolean;
  issueFailed: boolean;
}) {
  const [restoring, setRestoring] = useState(!!invite);
  const [result, setResult] = useState<WebSetupInviteStatus>();
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string>();
  const [pollFailed, setPollFailed] = useState(false);
  const browser = result?.browser;
  const busy = issuing || cancelling || adding;

  useEffect(() => {
    if (!invite || cancelling) return;
    let active = true;
    let timer: number;
    function finish(next: WebSetupInviteStatus) {
      onInvite(undefined);
      setRestoring(false);
      setResult(next);
      setPollFailed(false);
      setError(undefined);
    }
    const poll = async () => {
      try {
        const next = remote
          ? await remoteAction<WebSetupInviteStatus>(remote, "invite_status", {
              id: invite.id,
            })
          : await native.webSetupInviteStatus(invite.id);
        if (!active) return;
        setPollFailed(false);
        if (next.status !== "pending") {
          finish(next);
          return;
        }
        setRestoring(false);
      } catch (cause) {
        if (!active) return;
        if (cause === "not_found") {
          finish({ status: "expired" });
          return;
        }
        setPollFailed(true);
      }
      if (invite.expiresAt <= Date.now()) {
        finish({ status: "expired" });
      } else {
        timer = window.setTimeout(poll, 2000);
      }
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [invite, onInvite, cancelling, remote?.session, remote?.id]);

  async function cancel() {
    if (!invite) return;
    setCancelling(true);
    setError(undefined);
    try {
      if (remote) {
        // The SSH command has no result. Poll for cancellation or registration.
        await remoteAction(remote, "invite_cancel", { id: invite.id });
        return;
      }
      const response = await native.webSetupInviteCancel(invite.id);
      // Registration may have won the race. In that case, resume polling.
      if (response.cancelled) {
        onInvite(undefined);
        setResult({ status: "cancelled" });
        setPollFailed(false);
      }
    } catch {
      setError("Could not cancel the invitation. Retry.");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        className="dialog-top [--dialog-min-height:36rem] sm:max-w-136"
        aria-describedby={undefined}
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>{t("Register a browser")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid content-start gap-3 wrap-anywhere">
          {host && !notice && (
            <div className="grid gap-1.5">
              <Text>{host.hostName}</Text>
              <Text muted>
                <LocalHostAccess host={host} t={t} />
              </Text>
              <Button
                className="justify-self-start"
                variant="outline"
                pending={adding}
                disabled={busy}
                onClick={retryAdd}
              >
                {t("Add this Host")}
              </Button>
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <ErrorMessage message={notice} />
              </div>
              <Button
                variant="outline"
                pending={adding}
                disabled={busy}
                onClick={retryAdd}
              >
                {t("Retry")}
              </Button>
            </div>
          )}
          {restoring || issuing ? (
            <Status>{t("Checking")}</Status>
          ) : browser ? (
            <p role="status">
              {registeredMessage(language, browser.name)}{" "}
              {dates.format(browser.createdAt)}
            </p>
          ) : result ? (
            <p role="status">
              {t(
                result.status === "cancelled"
                  ? "Invitation cancelled."
                  : "This invitation has expired.",
              )}
            </p>
          ) : invite ? (
            <>
              <ol className="m-0 list-decimal pl-5">
                <li>{t("Scan the QR code with your phone’s camera.")}</li>
                <li>
                  {t(
                    "Enter a device name on the page that opens and select Register.",
                  )}
                </li>
              </ol>
              <div className="mx-auto w-full max-w-72">
                <InviteQr
                  invite={invite.inviteUrl}
                  t={t}
                  onNestedBack={onNestedBack}
                />
              </div>
              <Text muted>
                {t("Valid once for 10 minutes. Expires at {time}.").replace(
                  "{time}",
                  dates.format(invite.expiresAt),
                )}
              </Text>
              <CopyValue value={invite.inviteUrl} label="Copy link" t={t} />
              <CopyValue
                value={invite.code}
                label="Copy invitation code"
                t={t}
              />
            </>
          ) : warning ? (
            <Warning>
              <p>{warning}</p>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => issue(false)}
              >
                {t("Check again")}
              </Button>
            </Warning>
          ) : null}
          <ErrorMessage
            message={
              issueFailed
                ? t("Could not create the invitation. Retry.")
                : error
                  ? t(error)
                  : pollFailed
                    ? t("Could not check the registration. Retrying.")
                    : undefined
            }
          />
        </DialogBody>
        <DialogFooter className="flex-wrap">
          {invite && !restoring && (
            <Button
              variant="outline"
              disabled={busy}
              pending={cancelling}
              onClick={() => void cancel()}
            >
              {t("Cancel invitation")}
            </Button>
          )}
          {browser && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => onRevoke(browser)}
            >
              {t("Revoke registration")}
            </Button>
          )}
          {result ? (
            <Button
              disabled={busy}
              onClick={() => {
                setResult(undefined);
                issue(false);
              }}
            >
              {t("webSetup.newInvitation")}
            </Button>
          ) : !invite && !issuing && (canOverride || issueFailed) ? (
            <Button disabled={busy} onClick={() => issue(canOverride)}>
              {t(canOverride ? "Issue invitation code" : "Retry")}
            </Button>
          ) : null}
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t("Close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
