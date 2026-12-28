import { useEffect, useRef, useState } from "react";
import { FlowDialog } from "../../components/flow/FlowDialog.tsx";
import { Status, Text, Warning } from "../../components/flow/Notice.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../components/ui/tabs.tsx";
import {
  native,
  type ClientOs,
  type ListenScope,
  type WebSetupRemoteEnv,
  type WebSetupStatus,
  type WebSetupTailscaleStatus,
} from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";
import {
  CopyValue,
  ForegroundWarning,
  LingerWarning,
  funnelWarning,
  invitationWarning,
  LocalHostAccess,
  Option,
  ReverseProxy,
} from "./Fields.tsx";

function httpsOrigin(value: string) {
  const text = value.trim();
  // Check the raw path before URL normalizes dot segments or empty credentials.
  if (!/^https:\/\/[^\s/?#@\\]+\/?$/iu.test(text)) return;
  try {
    return new URL(text);
  } catch {
    return;
  }
}

export function SetupDialog({
  status,
  remote,
  recheck,
  clientOs,
  localHost,
  t,
  progress,
  error,
  onClose,
  onSubmit,
}: {
  status?: WebSetupStatus;
  remote?: WebSetupRemoteEnv;
  recheck?: () => void;
  clientOs?: ClientOs;
  localHost?: WebSetupStatus["localHost"];
  t: Translate;
  progress?: string;
  error?: string;
  onClose: () => void;
  onSubmit: (
    url: string,
    port: number,
    addHost: boolean,
    manual: boolean,
    listenScope: ListenScope,
  ) => void;
}) {
  const mac = !remote && clientOs === "macos";
  const [change] = useState(!!status?.installed);
  const currentScope =
    change && status?.listen?.startsWith("0.0.0.0:") ? "any" : "loopback";
  const [manual, setManual] = useState(currentScope === "any");
  const [proxyScope, setProxyScope] = useState<ListenScope>(currentScope);
  const listenScope = manual ? proxyScope : "loopback";
  const probeScope = remote || change ? undefined : listenScope;
  const [url, setUrl] = useState(status?.publicUrl ?? "");
  const [hostKey, setHostKey] = useState<string>();
  const addHost = !!hostKey && hostKey === localHost?.publicKey;
  const trustCheckbox = useRef<HTMLButtonElement>(null);
  const [trustRequired, setTrustRequired] = useState(false);
  const [trusted, setTrusted] = useState(false);
  const trustedHostname = useRef<string | undefined>(undefined);
  const [trustedServeHost, setTrustedServeHost] = useState<string>();
  const [tailscale, setTailscale] = useState<
    WebSetupTailscaleStatus | undefined
  >(remote?.tailscale);
  const [reading, setReading] = useState(!remote?.tailscale);
  const [readError, setReadError] = useState(false);
  const [request, setRequest] = useState<{ port?: number }>({});
  useEffect(() => {
    if (!request.port && remote?.tailscale) {
      setTailscale(remote.tailscale);
      setReading(false);
      return;
    }
    let active = true;
    setReading(true);
    void (
      remote
        ? native.webSetupSshTailscaleStatus(remote.session, request.port)
        : native.webSetupTailscaleStatus(request.port, probeScope)
    )
      .then(
        (result) => {
          if (!active) return;
          setReadError(false);
          setTailscale(result);
        },
        () => {
          if (active) setReadError(true);
        },
      )
      .finally(() => {
        if (active) setReading(false);
      });
    return () => {
      active = false;
    };
  }, [request, remote, probeScope]);

  // Keep the port shown to the user. A new scan without it would skip the new forwarding rule.
  const port =
    change && status?.listen
      ? Number(status.listen.split(":").at(-1))
      : (tailscale?.suggestedLocalPort ?? 8787);
  const rule = tailscale?.matchedRule;
  const blocked = tailscale?.funnelOnTarget || rule?.funnel;
  const custom = httpsOrigin(url);
  const destination = manual ? custom?.origin : rule?.publicUrl;
  const needsTrust = manual || tailscale?.otherHttpsServicesOnHost;
  const serveHost = tailscale?.dnsName ?? rule?.publicUrl ?? "tailscale";
  const confirmed = manual ? trusted : trustedServeHost === serveHost;
  const failed =
    readError || tailscale?.statusReadError || tailscale?.serveReadError;
  const unavailable =
    !manual && (failed || !tailscale?.installed || !tailscale.loggedIn);
  const canSubmit =
    !!destination &&
    !blocked &&
    !reading &&
    !unavailable &&
    !(remote && !change && !manual && tailscale?.foregroundOnlyOnTarget) &&
    (manual || !needsTrust || confirmed) &&
    (!change ||
      destination !== status?.publicUrl ||
      listenScope !== currentScope);
  const trust = needsTrust && (
    <Warning>
      <p>
        {t(
          "Browsers may share sign-in cookies across ports on the same hostname. Use a dedicated hostname or another server if you don’t trust every service.",
        )}
      </p>
      <Option
        ref={trustCheckbox}
        invalid={trustRequired}
        checked={confirmed}
        onChange={(value) => {
          if (manual) {
            setTrustRequired(false);
            setTrusted(value);
            trustedHostname.current = value ? custom?.hostname : undefined;
          } else setTrustedServeHost(value ? serveHost : undefined);
        }}
        label={t(
          manual
            ? "I use a dedicated hostname for this WebUI or manage and trust all other HTTPS services on this hostname"
            : "I manage and trust the other HTTPS services on this host",
        )}
      />
      {trustRequired && (
        <ErrorMessage
          message={t("Check the confirmation above to continue.")}
        />
      )}
    </Warning>
  );
  const check = () => setRequest({ port });
  const serveError = t(
    "Could not read Tailscale Serve settings. Check that you can run tailscale serve status.",
  );
  return (
    <FlowDialog
      kind="setup"
      t={t}
      title={t(change ? "Change WebUI URL" : "Set up WebUI")}
      description={
        change
          ? t(
              "A running WebUI will restart. You may need to add it to your home screen and register your browsers again.",
            )
          : undefined
      }
      fields={remote && <Text>{remote.destination}</Text>}
      panel={
        progress ? (
          <Status>{t(progress)}</Status>
        ) : (
          <>
            {remote && recheck && (
              <LingerWarning
                env={remote}
                t={t}
                onCheck={recheck}
                busy={reading}
              />
            )}
            {remote?.manualInstallDetected && !change && (
              <Text muted>
                {t(
                  "A manual installation was found in another folder. It will run independently and won’t be stopped or overwritten.",
                )}
              </Text>
            )}
            <Tabs
              className="min-w-0"
              value={manual ? "manual" : "serve"}
              onValueChange={(value) => {
                setTrustRequired(false);
                setManual(value === "manual");
                setTrustedServeHost(undefined);
              }}
            >
              <span className="font-medium">
                {t("How to access the WebUI")}
              </span>
              <TabsList
                variant="line"
                aria-label={t("How to access the WebUI")}
                className="max-w-full justify-start overflow-x-auto"
              >
                <TabsTrigger value="serve">
                  {t("Tailscale Serve (recommended)")}
                </TabsTrigger>
                <TabsTrigger value="manual">{t("My HTTPS URL")}</TabsTrigger>
              </TabsList>
              <TabsContent value="serve" className="grid min-w-0 gap-3">
                <Text muted>
                  {t("iori won’t change your Tailscale settings.")}
                </Text>
                {reading ? (
                  <Status>{t("Checking")}</Status>
                ) : blocked ? (
                  <Warning>{t(funnelWarning)}</Warning>
                ) : readError || !tailscale ? (
                  <ErrorMessage message={serveError} />
                ) : !tailscale.installed ? (
                  <>
                    <Text>
                      {t(
                        remote
                          ? "Install Tailscale on the server and your smartphone."
                          : mac
                            ? "Tailscale was not found. Install Tailscale on both this Mac and your smartphone."
                            : "Tailscale was not found. Install Tailscale on both this PC and your smartphone.",
                      )}
                    </Text>
                    <Button
                      className="justify-self-start"
                      variant="link"
                      onClick={() =>
                        void native.openUrl("https://tailscale.com/download")
                      }
                    >
                      {t("Download Tailscale")}
                    </Button>
                  </>
                ) : tailscale.statusReadError ? (
                  <ErrorMessage
                    message={t(
                      "Could not read the Tailscale status. Make sure Tailscale is running, then check again.",
                    )}
                  />
                ) : !tailscale.loggedIn ? (
                  <Text>{t("Sign in to Tailscale, then check again.")}</Text>
                ) : failed ? (
                  <ErrorMessage message={serveError} />
                ) : (
                  <>
                    {rule ? (
                      <div className="grid gap-1 font-mono wrap-anywhere">
                        <span>{rule.publicUrl}</span>
                        <span className="text-muted-foreground">
                          → {rule.target}
                        </span>
                      </div>
                    ) : null}
                    <ForegroundWarning
                      serve={tailscale}
                      t={t}
                      required={!!remote && !change}
                    />
                    {trust}
                    {!rule &&
                      tailscale.recommendedCommand &&
                      (!needsTrust || confirmed) && (
                        <>
                          <Text>
                            {t(
                              tailscale.httpsAvailable === false
                                ? "Enable HTTPS Certificates in the DNS settings of the Tailscale admin console, then run this command."
                                : "Run this command in a terminal, then check again.",
                            )}
                          </Text>
                          <Text muted>
                            {t(
                              "The machine name in the certificate will be public.",
                            )}
                          </Text>
                          <CopyValue
                            value={tailscale.recommendedCommand}
                            label="Copy command"
                            t={t}
                          />
                        </>
                      )}
                  </>
                )}
                <Button
                  className="justify-self-start"
                  variant="outline"
                  pending={reading}
                  onClick={check}
                >
                  {t("Check again")}
                </Button>
              </TabsContent>
              <TabsContent value="manual" className="grid min-w-0 gap-3">
                <label className="grid gap-1.5">
                  {t("HTTPS URL")}
                  <Input
                    type="url"
                    placeholder="https://"
                    value={url}
                    onChange={(event) => {
                      const next = event.target.value;
                      setTrustRequired(false);
                      setUrl(next);
                      if (!trusted) return;
                      // A first hostname typed after checking is valid even at
                      // "https://a". Bind it on blur or when replacing it.
                      const { data } = event.nativeEvent as InputEvent;
                      if (!data || next !== url + data)
                        trustedHostname.current ??= custom?.hostname;
                      const hostname = httpsOrigin(next)?.hostname;
                      if (
                        hostname &&
                        trustedHostname.current &&
                        hostname !== trustedHostname.current
                      ) {
                        setTrusted(false);
                      }
                    }}
                    onBlur={() => {
                      if (trusted) trustedHostname.current ??= custom?.hostname;
                    }}
                    aria-invalid={(!!url && !custom) || undefined}
                  />
                </label>
                {url && !custom && (
                  <ErrorMessage
                    message={t(
                      "Enter an HTTPS URL without credentials, a path, a query or a fragment.",
                    )}
                  />
                )}
                <ReverseProxy
                  scope={proxyScope}
                  port={reading ? undefined : port}
                  ipv4Addresses={[
                    ...(remote?.ipv4Addresses ?? []),
                    ...(tailscale?.ipv4Addresses ?? []),
                  ]}
                  onChange={setProxyScope}
                  t={t}
                />
                {blocked ? <Warning>{t(funnelWarning)}</Warning> : trust}
              </TabsContent>
            </Tabs>
            {!change && localHost && (
              <div className="grid gap-1.5 border-t border-border pt-3">
                <Option
                  checked={addHost}
                  onChange={(checked) =>
                    setHostKey(checked ? localHost.publicKey : undefined)
                  }
                  label={t(
                    remote
                      ? "Add this server’s Host “{name}” to the WebUI (optional)"
                      : mac
                        ? "Add this Mac’s Host “{name}” to the WebUI (optional)"
                        : clientOs === "windows"
                          ? "Add this Windows PC’s Host “{name}” to the WebUI (optional)"
                          : "Add this Linux machine’s Host “{name}” to the WebUI (optional)",
                  ).replace("{name}", () => localHost.hostName)}
                />
                {remote && (
                  <Text muted>
                    <LocalHostAccess host={localHost} t={t} />
                  </Text>
                )}
              </div>
            )}
            {!change && (
              <Text muted>
                {localHost && !remote ? (
                  <LocalHostAccess installing host={localHost} t={t} />
                ) : (
                  t(invitationWarning)
                )}
              </Text>
            )}
            <ErrorMessage message={error} />
          </>
        )
      }
      footer={{
        primary: t(change ? "Save" : "Install and invite"),
        primaryDisabled: !!progress || !canSubmit,
        cancelDisabled: !!progress,
        onCancel: onClose,
        onPrimary: () => {
          if (!canSubmit || progress) return;
          if (needsTrust && !confirmed) {
            setTrustRequired(true);
            const checkbox = trustCheckbox.current;
            checkbox
              ?.closest('[role="alert"]')
              ?.scrollIntoView({ block: "center" });
            checkbox?.focus({ preventScroll: true });
            return;
          }
          onSubmit(
            destination,
            port,
            !!localHost && addHost,
            manual,
            listenScope,
          );
        },
      }}
      onOpenChange={(open) => {
        if (!open && !progress) onClose();
      }}
    />
  );
}
