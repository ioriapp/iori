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
} from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";
import { CopyValue } from "./Fields.tsx";

export type PendingInvite = WebSetupInvite & { mode: "home" | "browser" };

export function InviteDialog({
  url,
  t,
  language,
  dates,
  onClose,
  onRevoke,
  onNestedBack,
  verify,
  notice,
  retryAdd,
  adding,
  invite,
  onInvite,
  warning,
  check,
  checking,
}: {
  url: string;
  t: Translate;
  language: string;
  dates: Intl.DateTimeFormat;
  onClose: () => void;
  onRevoke: (browser: WebSetupBrowser) => void;
  onNestedBack: (close?: () => void) => void;
  verify: () => Promise<boolean>;
  notice?: string;
  retryAdd: () => void;
  adding: boolean;
  invite?: PendingInvite;
  onInvite: (next?: PendingInvite) => void;
  warning?: string;
  check: () => void;
  checking: boolean;
}) {
  const [step, setStep] = useState<
    | "home"
    | "restore"
    | "code"
    | (WebSetupInviteStatus & { mode: PendingInvite["mode"] })
  >(invite ? "restore" : "home");
  const home = step === "home";
  const result = typeof step === "object" ? step : undefined;
  const [busy, setBusy] = useState<"issue" | "cancel">();
  const [error, setError] = useState<string>();
  const [pollFailed, setPollFailed] = useState(false);
  const browser = result?.browser;

  useEffect(() => {
    if (!invite || busy) return;
    const { mode } = invite;
    let active = true;
    let timer: number;
    function finish(next: WebSetupInviteStatus) {
      onInvite(undefined);
      setStep((current) =>
        current === "restore" ? "home" : { ...next, mode },
      );
      setPollFailed(false);
      setError(undefined);
    }
    const poll = async () => {
      try {
        const next = await native.webSetupInviteStatus(invite.id);
        if (!active) return;
        setPollFailed(false);
        if (next.status !== "pending") {
          finish(next);
          return;
        }
        if (invite.expiresAt > Date.now()) {
          setStep((current) => (current === "restore" ? "code" : current));
        }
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
  }, [invite, onInvite, busy]);

  async function issue(nextMode: PendingInvite["mode"]) {
    if (invite) {
      setStep("code");
      return;
    }
    setBusy("issue");
    setError(undefined);
    try {
      if (!(await verify())) return;
      const next = await native.webSetupInviteCreate();
      onInvite({ ...next, mode: nextMode });
      setStep("code");
    } catch {
      setError("Could not create the invitation. Retry.");
    } finally {
      setBusy(undefined);
    }
  }

  async function cancel() {
    if (!invite) return;
    setBusy("cancel");
    setError(undefined);
    try {
      const response = await native.webSetupInviteCancel(invite.id);
      // Registration may have won the race. In that case, resume polling.
      if (response.cancelled) {
        onInvite(undefined);
        setStep({ status: "cancelled", mode: invite.mode });
        setPollFailed(false);
      }
    } catch {
      setError("Could not cancel the invitation. Retry.");
    } finally {
      setBusy(undefined);
    }
  }

  const pending = !!invite && step !== "restore";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy && !adding) onClose();
      }}
    >
      <DialogContent
        className="dialog-top [--dialog-min-height:36rem] sm:max-w-[34rem]"
        aria-describedby={undefined}
        showCloseButton={!busy && !adding}
      >
        <DialogHeader>
          <DialogTitle>
            {t(home ? "Add to Home Screen" : "Register a browser")}
          </DialogTitle>
        </DialogHeader>
        <DialogBody
          className="grid gap-3 [overflow-wrap:anywhere]"
          key={home ? "url" : "invite"}
        >
          {step === "restore" ? (
            <Status>{t("Checking")}</Status>
          ) : home ? (
            <>
              <div className="mx-auto w-full max-w-60">
                <InviteQr
                  isUrl
                  invite={url}
                  t={t}
                  onNestedBack={onNestedBack}
                />
              </div>
              <CopyValue value={url} label="Copy URL" t={t} />
              <Text>
                {t(
                  "iPhone: Open in Safari, tap Share → Add to Home Screen, turn on Open as Web App, then open iori from the Home Screen.",
                )}
              </Text>
              <Text>
                {t("Android: In the Chrome menu, select Add to Home screen.")}
              </Text>
              {notice && (
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <ErrorMessage message={notice} />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    pending={adding}
                    disabled={!!busy || checking}
                    onClick={retryAdd}
                  >
                    {t("Retry")}
                  </Button>
                </div>
              )}
            </>
          ) : browser ? (
            <>
              <p role="status">
                {registeredMessage(language, browser.name)}{" "}
                {dates.format(browser.createdAt)}
              </p>
              <Button
                variant="outline"
                className="justify-self-start"
                onClick={() => onRevoke(browser)}
              >
                {t("Revoke registration")}
              </Button>
            </>
          ) : result ? (
            <p role="status">
              {t(
                result.status === "cancelled"
                  ? "Invitation cancelled."
                  : "This invitation has expired.",
              )}
            </p>
          ) : (
            invite && (
              <>
                <Text>
                  {t(
                    invite.mode === "browser"
                      ? "Scan the QR code with your phone’s camera and register on the page that opens."
                      : "In iori opened from the Home Screen, choose “Scan QR code”.",
                  )}
                </Text>
                <div className="mx-auto w-full max-w-72">
                  <InviteQr
                    invite={invite.inviteUrl}
                    t={t}
                    onNestedBack={onNestedBack}
                  />
                </div>
                <CopyValue
                  value={invite.code}
                  label="Copy invitation code"
                  t={t}
                />
                <Text muted>
                  {t("Valid once for 10 minutes. Expires at {time}.").replace(
                    "{time}",
                    dates.format(invite.expiresAt),
                  )}
                </Text>
              </>
            )
          )}
          {warning && !invite && !browser && (
            <Warning>
              <p>{warning}</p>
              <Button
                variant="outline"
                size="sm"
                pending={checking}
                disabled={!!busy || adding}
                onClick={check}
              >
                {t("Check again")}
              </Button>
            </Warning>
          )}
          {(home || (result && !browser)) && (
            <Text muted>
              {t(
                "A registered browser can control all Hosts registered with this WebUI. Invite only browsers you trust.",
              )}
            </Text>
          )}
          <ErrorMessage
            message={
              error
                ? t(error)
                : pollFailed && !result
                  ? t("Could not check the registration. Retrying.")
                  : undefined
            }
          />
        </DialogBody>
        <DialogFooter className="flex-wrap">
          {!home && step !== "restore" && !browser && (
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() => setStep("home")}
            >
              {t("Back")}
            </Button>
          )}
          {pending && (
            <Button
              variant="outline"
              pending={busy === "cancel"}
              onClick={() => void cancel()}
            >
              {t("Cancel invitation")}
            </Button>
          )}
          {home && !pending && (
            <Button
              variant="outline"
              disabled={!!busy || checking || adding}
              onClick={() => void issue("browser")}
            >
              {t("Use in browser")}
            </Button>
          )}
          {browser ? (
            <Button onClick={onClose}>{t("Close")}</Button>
          ) : (
            (home || result) && (
              <Button
                pending={busy === "issue"}
                disabled={!!busy || checking || adding}
                onClick={() => void issue(result?.mode ?? "home")}
              >
                {t(
                  pending
                    ? "Continue"
                    : result
                      ? "webSetup.newInvitation"
                      : "Issue invitation code",
                )}
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
