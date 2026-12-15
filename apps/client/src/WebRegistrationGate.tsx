import {
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { translator } from "./i18n.ts";
import { ErrorMessage } from "./settings/shared.tsx";
import {
  acceptWebInvitation,
  getWebSession,
  onWebSessionProblem,
  readWebInvitation,
  webInvitationCode,
  webSessionProblem,
  WebRequestError,
  type WebSession,
} from "./web-session.ts";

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
      setSession(current);
    } catch {
      setError(
        "Could not connect to iori-web. Check your connection and try again.",
      );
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
    const readInvitation = () => {
      const invitation = readWebInvitation();
      if (invitation) {
        setCode(invitation);
        if (session) setError(undefined);
      }
    };
    applyTheme();
    readInvitation();
    scheme.addEventListener("change", applyTheme);
    window.addEventListener("hashchange", readInvitation);
    return () => {
      scheme.removeEventListener("change", applyTheme);
      window.removeEventListener("hashchange", readInvitation);
    };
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
            : status === 400 || status === 413
              ? "Could not register this browser. Check the invitation and device name."
              : "Could not connect to iori-web. Check your connection and try again.",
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
      <section className="grid w-full max-w-[32.5rem] gap-4 py-6">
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
              <p role="alert" className="m-0 text-sm text-status-failed-text">
                {t(
                  "Your browser registration has expired or been revoked. Register again with a new invitation.",
                )}
              </p>
            )}
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              {t(
                "Use an invitation from iori-web invite or Settings → Browsers in a registered browser.",
              )}
            </p>
            {session.httpWarning && (
              <p className="m-0 border-l-2 border-status-waiting pl-3 text-sm leading-relaxed">
                {t(
                  window.isSecureContext
                    ? "This connection is not encrypted. Use HTTPS to protect your data."
                    : "This connection is not encrypted. Use HTTPS to protect your data. Your browser may restrict features such as clipboard access.",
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
              <label className="grid min-w-0 gap-2 text-sm font-medium">
                {t("Invitation")}
                <Input
                  required
                  className="font-mono"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={code}
                  onChange={(event) =>
                    setCode(webInvitationCode(event.target.value))
                  }
                />
              </label>
              <label className="grid gap-2 text-sm font-medium">
                {t("Device name")}
                <Input
                  required
                  autoComplete="off"
                  value={deviceName}
                  onChange={(event) => setDeviceName(event.target.value)}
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
