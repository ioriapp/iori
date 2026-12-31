import { WebRestart } from "./updates/WebRestart.tsx";
import { ItemButton } from "./components/ui/item-button.tsx";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Camera, XIcon } from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  CollapsibleChevron,
} from "./components/ui/collapsible.tsx";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { translator } from "./i18n.ts";
import { native } from "./native.ts";
import { ErrorMessage, type Translate } from "./settings/shared.tsx";
import { webNotifications } from "./web-push.ts";
import { canUseWebQrScanner } from "./web-qr-scanner.ts";
import { WebQrScannerDialog } from "./WebQrScannerDialog.tsx";
import {
  acceptWebInvitation,
  getWebSession,
  isIosWeb,
  isStandaloneWebApp,
  onWebSessionProblem,
  readWebInvitation,
  removeWebInvitation,
  verifyWebRegistration,
  watchWebInvitations,
  webInvitationCode,
  webSessionProblem,
  WebRequestError,
  type WebSession,
} from "./web-session.ts";

function installationHint() {
  if (!window.isSecureContext || isStandaloneWebApp()) return;
  if (isIosWeb())
    return "This browser is registered. To receive push notifications, tap Share → Add to Home Screen in Safari, turn on Open as Web App, tap Add, then open iori from the Home Screen.";
  if (/Android/i.test(navigator.userAgent))
    return "This browser is registered. To use it as an app, install iori from the Chrome menu.";
}

function webError(cause: unknown) {
  if (cause instanceof WebRequestError) {
    if (cause.status === 403)
      return "Access to iori-web was denied. Check the address you used to open iori-web.";
    if (cause.status >= 500)
      return "The server could not complete the request. Try again later.";
  }
  return "Could not connect to iori-web. Check your connection and try again.";
}

const signInError =
  "This browser could not stay signed in. Check your cookie and reverse proxy settings, then try again with a new invitation.";
const alreadyRegistered =
  "This browser is already registered. Open the invitation link in the browser you want to register.";

function InvitationLink({
  code,
  busy,
  t,
}: {
  code: string;
  busy: boolean;
  t: Translate;
}) {
  const [result, setResult] = useState<"copied" | "error">();
  const url =
    location.origin +
    location.pathname +
    location.search +
    "#invite=" +
    encodeURIComponent(code);
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      <p className="m-0 font-mono text-sm wrap-anywhere">{location.origin}</p>
      <p className="m-0 text-sm leading-relaxed text-balance text-muted-foreground [word-break:auto-phrase]">
        {t(
          "This will register this browser. To use another browser, copy the link and open it there.",
        )}
      </p>
      <Button
        variant="outline"
        aria-live="polite"
        disabled={busy}
        onClick={() => {
          void native.clipboardWrite(url).then(
            () => setResult("copied"),
            () => setResult("error"),
          );
        }}
      >
        {t(result === "copied" ? "Copied" : "Copy link")}
      </Button>
      {result === "error" && (
        <ErrorMessage
          message={t(
            "Could not copy. Copy the full URL from the address bar and open it in the browser you want to use.",
          )}
        />
      )}
    </div>
  );
}

export function WebRegistrationGate({ children }: { children: ReactNode }) {
  const problem = useSyncExternalStore(onWebSessionProblem, webSessionProblem);
  const [session, setSession] = useState<WebSession>();
  const [retrySession, setRetrySession] = useState<WebSession>();
  const [linkCode, setLinkCode] = useState("");
  const [code, setCode] = useState("");
  const [invitationError, setInvitationError] = useState<string>();
  const [notice, setNotice] = useState<string>();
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

  async function load(accepted?: WebSession) {
    setError(undefined);
    try {
      const result = accepted
        ? await verifyWebRegistration(accepted)
        : ({ kind: "ok", session: await getWebSession() } as const);
      setRetrySession(undefined);
      if (result.kind === "unauthenticated") {
        setLinkCode(readWebInvitation());
        setCode("");
        setError(signInError);
        return;
      }
      if (result.kind === "changed" || (accepted && problem === "expired")) {
        // Start the new registration with fresh in-memory Client state.
        location.reload();
        return;
      }
      const current = result.session;
      if (accepted) {
        setNotice(installationHint());
        setLinkCode("");
        setCode("");
        setDeviceName("");
      }
      if (current.authenticated) {
        // Clean the URL before restoring a mobile workspace adds history entries.
        const invitation = readWebInvitation();
        removeWebInvitation();
        if (invitation) setNotice(alreadyRegistered);
      } else webNotifications.cancel();
      setSession(current);
    } catch (cause) {
      setRetrySession(accepted);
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
    return watchWebInvitations(showClient, (invitation) => {
      if (showClient) {
        if (invitation) setNotice(alreadyRegistered);
        return;
      }
      setLinkCode(invitation);
      if (!invitation) return;
      setCode("");
      setInvitationError(undefined);
      if (session && !retrySession) setError(undefined);
    });
  }, [session, showClient, retrySession]);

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
  }, [showClient, session, retrySession]);

  function changeInvitation(value: string) {
    const next = webInvitationCode(value, location.origin);
    setCode(typeof next === "string" ? next : value);
    setInvitationError(
      typeof next === "string"
        ? undefined
        : next.error === "other_origin"
          ? "This invitation link is for another WebUI. Check the destination."
          : "Check the invitation and paste it again.",
    );
    setError(undefined);
  }

  async function register() {
    if (invitationError) return;
    setBusy(true);
    setError(undefined);
    try {
      const current = await acceptWebInvitation(
        linkCode || code.trim(),
        deviceName.trim(),
      );
      if (linkCode && readWebInvitation() === linkCode) removeWebInvitation();
      await load(current);
    } catch (cause) {
      const status =
        cause instanceof WebRequestError ? cause.status : undefined;
      if (status === 401) {
        if (readWebInvitation() !== linkCode) return;
        removeWebInvitation();
        setLinkCode("");
        setInvitationError(
          "This invitation cannot be used. Create a new invitation.",
        );
        return;
      }
      setError(
        status === 429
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
        <div className="iori-web-viewport fixed flex flex-col">
          {notice && (
            <div
              role="status"
              className="flex shrink-0 items-start gap-2 border-b border-border bg-card px-3 py-2 text-sm text-card-foreground"
            >
              <span className="my-auto min-w-0 flex-1 wrap-anywhere">
                {t(notice)}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("Close")}
                onClick={() => setNotice(undefined)}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
          )}
          {children}
        </div>
        <WebRestart
          version={session.version}
          t={t}
          outdated={problem === "outdated"}
        />
      </>
    );
  }
  return (
    <main className="onboarding-screen grid h-full w-full place-items-center overflow-auto p-6 mobile:p-4">
      <section className="grid w-full max-w-130 min-w-0 gap-4 py-6">
        <span className="font-heading text-lg font-semibold tracking-tight">
          iori
        </span>
        {!session || retrySession ? (
          error ? (
            <>
              <ErrorMessage message={t(error)} />
              <Button
                className="justify-self-start"
                onClick={() => void load(retrySession)}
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
            {problem === "expired" && error !== signInError && (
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
            {linkCode ? (
              <InvitationLink
                key={linkCode}
                code={linkCode}
                busy={busy}
                t={t}
              />
            ) : (
              <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                {t(
                  "In iori Client, open Mobile and WebUI and choose Invite a new browser.",
                )}
              </p>
            )}
            {session.httpWarning &&
              !["127.0.0.1", "localhost", "[::1]"].includes(
                location.hostname,
              ) && (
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
              {!linkCode && (
                <div className="grid min-w-0 gap-2 text-sm font-medium">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor={invitationId}>{t("Invitation")}</label>
                    {canUseWebQrScanner() && (
                      <WebQrScannerDialog
                        mode="browser"
                        t={t}
                        onCode={changeInvitation}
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
                          className="h-auto min-h-7 max-w-full whitespace-normal"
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
                    aria-invalid={!!invitationError}
                    aria-describedby={
                      invitationError ? invitationId + "-error" : undefined
                    }
                    onChange={(event) => changeInvitation(event.target.value)}
                  />
                  {invitationError && (
                    <div id={invitationId + "-error"}>
                      <ErrorMessage message={t(invitationError)} />
                    </div>
                  )}
                </div>
              )}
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
                disabled={
                  !!invitationError ||
                  (!linkCode && !code.trim()) ||
                  !deviceName.trim()
                }
              >
                {t("web.Register")}
              </Button>
            </form>
            {!linkCode && (
              <Collapsible className="text-sm leading-relaxed text-muted-foreground">
                <CollapsibleTrigger asChild>
                  <ItemButton
                    kind="row"
                    className="items-center gap-1.5 mobile:min-h-touch pointer-coarse:min-h-touch text-foreground"
                  >
                    <CollapsibleChevron />
                    <span>{t("Other ways to get an invitation")}</span>
                  </ItemButton>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <p className="mt-2">
                    {t(
                      "In a registered browser, choose Settings → Browsers → Invite a new browser.",
                    )}
                  </p>
                  <p className="mt-2">
                    {t(
                      "For a manual setup, run iori-web invite on the server. For Docker, run it in the running container.",
                    )}
                  </p>
                </CollapsibleContent>
              </Collapsible>
            )}
          </>
        )}
      </section>
    </main>
  );
}
