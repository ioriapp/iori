import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Camera } from "lucide-react";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { translator } from "./i18n.ts";
import { ErrorMessage } from "./settings/shared.tsx";
import { webNotifications } from "./web-push.ts";
import { canUseWebQrScanner } from "./web-qr-scanner.ts";
import { WebQrScannerDialog } from "./WebQrScannerDialog.tsx";
import {
  acceptWebInvitation,
  getWebSession,
  isIosWeb,
  onWebSessionProblem,
  watchWebInvitations,
  webInvitationCode,
  webSessionProblem,
  WebRequestError,
  type WebSession,
} from "./web-session.ts";

function webError(cause: unknown) {
  if (cause instanceof WebRequestError) {
    if (cause.status === 403)
      return "Access to iori-web was denied. Check the address you used to open iori-web.";
    if (cause.status >= 500)
      return "The server could not complete the request. Try again later.";
  }
  return "Could not connect to iori-web. Check your connection and try again.";
}

export function WebRegistrationGate({
  children,
  initialCode,
}: {
  children: ReactNode;
  initialCode: string;
}) {
  const problem = useSyncExternalStore(onWebSessionProblem, webSessionProblem);
  const [session, setSession] = useState<WebSession>();
  const [code, setCode] = useState(initialCode);
  const invitationId = useId();
  const deviceField = useRef<HTMLInputElement>(null);
  const [deviceName, setDeviceName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const showClient = session?.authenticated === true && problem !== "expired";
  const t = translator(
    problem === "outdated"
      ? document.documentElement.lang || navigator.language
      : navigator.language,
  );

  async function load() {
    setError(undefined);
    try {
      const current = await getWebSession();
      if (current.authenticated) setCode("");
      else webNotifications.cancel();
      setSession(current);
    } catch (cause) {
      setError(webError(cause));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useLayoutEffect(() => {
    if (showClient) return;
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      document.documentElement.classList.toggle("dark", scheme.matches);
    };
    applyTheme();
    scheme.addEventListener("change", applyTheme);
    return () => scheme.removeEventListener("change", applyTheme);
  }, [showClient]);

  useLayoutEffect(() => {
    if (showClient) return watchWebInvitations();
    return watchWebInvitations((invitation) => {
      setCode(invitation);
      if (session) setError(undefined);
    });
  }, [showClient, session]);

  useLayoutEffect(() => {
    const screen = deviceField.current?.closest("main");
    if (!screen || !isIosWeb()) return;
    const observer = new ResizeObserver(() => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && screen.contains(field))
        field.scrollIntoView({ block: "nearest" });
    });
    observer.observe(screen);
    return () => observer.disconnect();
  }, [showClient, session]);

  async function register() {
    setBusy(true);
    setError(undefined);
    try {
      const current = await acceptWebInvitation(code.trim(), deviceName.trim());
      if (problem === "expired") {
        // Start the new registration with fresh in-memory Client state.
        location.reload();
        return;
      }
      setCode("");
      setDeviceName("");
      setSession(current);
    } catch (cause) {
      const status =
        cause instanceof WebRequestError ? cause.status : undefined;
      setError(
        status === 401
          ? "This invitation cannot be used. Create a new invitation."
          : status === 429
            ? "Too many registration attempts. Try again later."
            : status === 413
              ? "The invitation code or device name is too long. Check both and try again."
              : status === 400
                ? "Could not register this browser. Check the invitation and device name."
                : webError(cause),
      );
    } finally {
      setBusy(false);
    }
  }

  if (showClient) {
    return (
      <>
        {children}
        {problem === "outdated" && (
          <div
            role="alert"
            className="pointer-events-auto fixed inset-x-0 top-0 z-(--z-toast) flex flex-wrap items-center justify-center gap-3 border-b border-status-waiting bg-card p-3 text-sm"
          >
            {t(
              "This page and iori-web use different versions. Copy any unsaved drafts before reloading.",
            )}
            <Button onClick={() => location.reload()}>
              {t("Reload page")}
            </Button>
          </div>
        )}
      </>
    );
  }
  return (
    <main className="onboarding-screen grid h-full w-full place-items-center overflow-auto p-6 mobile:p-4">
      <section className="grid w-full max-w-[32.5rem] min-w-0 gap-4 py-6">
        <span className="font-heading text-lg font-semibold tracking-tight">
          iori
        </span>
        {!session ? (
          error ? (
            <>
              <ErrorMessage message={t(error)} />
              <Button
                className="justify-self-start"
                onClick={() => void load()}
              >
                {t("Retry")}
              </Button>
            </>
          ) : (
            <p role="status">{t("Loading")}</p>
          )
        ) : (
          <>
            <h1 className="m-0 font-heading text-xl font-semibold">
              {t("Register this browser")}
            </h1>
            {problem === "expired" && (
              <div className="grid justify-items-start gap-2">
                <p role="alert" className="m-0 text-sm text-status-failed-text">
                  {t(
                    "This browser’s registration may have expired, been revoked, or changed in another tab. Reload the page. If needed, register again with a new invitation.",
                  )}
                </p>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => location.reload()}
                >
                  {t("Reload page")}
                </Button>
              </div>
            )}
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              {t(
                code.trim()
                  ? "Enter a device name to register this browser."
                  : "Use an invitation from iori-web invite or Settings → Browsers in a registered browser.",
              )}
            </p>
            {session.httpWarning && (
              <p className="m-0 border-l-2 border-status-waiting pl-3 text-sm leading-relaxed">
                {t(
                  window.isSecureContext
                    ? "This connection is not encrypted. Use HTTPS to protect your data."
                    : "This connection is not encrypted. Camera QR scanning and push notifications are unavailable. Clipboard access may also be restricted. Use HTTPS to protect your data.",
                )}
              </p>
            )}
            <form
              className="grid gap-4 border-t border-border pt-4"
              onSubmit={(event) => {
                event.preventDefault();
                void register();
              }}
            >
              <div className="grid min-w-0 gap-2 text-sm font-medium">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={invitationId}>{t("Invitation")}</label>
                  {canUseWebQrScanner() && (
                    <WebQrScannerDialog
                      mode="browser"
                      t={t}
                      onCode={(invitation) => {
                        setCode(invitation);
                        setError(undefined);
                      }}
                      focusDeviceName={() => {
                        deviceField.current?.focus({ preventScroll: true });
                        deviceField.current?.scrollIntoView({
                          block: "nearest",
                        });
                      }}
                    >
                      <Button
                        type="button"
                        variant="outline"
                        className="h-auto min-h-10 max-w-full py-1 whitespace-normal"
                        disabled={busy}
                      >
                        <Camera aria-hidden="true" />
                        {t("Scan QR code")}
                      </Button>
                    </WebQrScannerDialog>
                  )}
                </div>
                <Input
                  id={invitationId}
                  required
                  className="font-mono"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={code}
                  onChange={(event) => {
                    setCode(webInvitationCode(event.target.value));
                    setError(undefined);
                  }}
                />
              </div>
              <label className="grid min-w-0 gap-2 text-sm font-medium">
                {t("Device name")}
                <Input
                  ref={deviceField}
                  required
                  autoComplete="off"
                  value={deviceName}
                  onChange={(event) => {
                    setDeviceName(event.target.value);
                    setError(undefined);
                  }}
                />
              </label>
              <ErrorMessage message={error ? t(error) : undefined} />
              <Button
                className="justify-self-start"
                type="submit"
                pending={busy}
                disabled={!code.trim() || !deviceName.trim()}
              >
                {t("web.Register")}
              </Button>
            </form>
          </>
        )}
      </section>
    </main>
  );
}
