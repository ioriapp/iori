import { useEffect, useState } from "react";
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
  type WebSetupStatus,
  type WebSetupTailscaleStatus,
} from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";
import {
  CopyValue,
  funnelWarning,
  LocalHostAccess,
  Option,
} from "./Fields.tsx";

function httpsOrigin(value: string) {
  const text = value.trim();
  // Check the raw path before URL normalizes dot segments or empty credentials.
  if (!/^https:\/\/[^\s/?#@\\]+\/?$/iu.test(text)) return;
  try {
    return new URL(text).origin;
  } catch {
    return;
  }
}

export function SetupDialog({
  status,
  mac,
  localHost,
  t,
  progress,
  error,
  onClose,
  onSubmit,
}: {
  status: WebSetupStatus;
  mac: boolean;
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
  ) => void;
}) {
  const [change] = useState(status.installed);
  const [manual, setManual] = useState(false);
  const [url, setUrl] = useState(status.publicUrl ?? "");
  const [addHost, setAddHost] = useState(false);
  const [trustedHost, setTrustedHost] = useState<string>();
  const [tailscale, setTailscale] = useState<WebSetupTailscaleStatus>();
  const [reading, setReading] = useState(true);
  const [readError, setReadError] = useState(false);
  const [request, setRequest] = useState<{ port?: number }>({});
  useEffect(() => {
    let active = true;
    setReading(true);
    void native
      .webSetupTailscaleStatus(request.port)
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
  }, [request]);

  // Keep the port shown to the user. A new scan without it would skip the new forwarding rule.
  const port =
    tailscale?.suggestedLocalPort ??
    Number(status.listen?.split(":").at(-1) ?? 8787);
  const rule = tailscale?.matchedRule;
  const blocked = tailscale?.funnelOnTarget || rule?.funnel;
  const custom = httpsOrigin(url);
  const destination = manual ? custom : rule?.publicUrl;
  const host = tailscale?.dnsName ?? (rule && new URL(rule.publicUrl).hostname);
  const needsTrust =
    tailscale?.otherHttpsServicesOnHost &&
    (!manual || (custom && new URL(custom).hostname === host));
  const trusted = !!trustedHost && trustedHost === (host ?? "tailscale");
  const failed =
    readError || tailscale?.statusReadError || tailscale?.serveReadError;
  const unavailable =
    !manual && (failed || !tailscale?.installed || !tailscale.loggedIn);
  const canSubmit =
    !!destination &&
    !blocked &&
    !reading &&
    !unavailable &&
    (!needsTrust || trusted) &&
    (!change || destination !== status.publicUrl);
  const trust = needsTrust && (
    <Warning>
      <p>
        {t(
          "Browsers may share sign-in cookies across ports on the same hostname. Use a dedicated hostname or another server if you don’t trust every service.",
        )}
      </p>
      <Option
        checked={trusted}
        onChange={(value) =>
          setTrustedHost(value ? (host ?? "tailscale") : undefined)
        }
        label={t("I manage and trust the other HTTPS services on this host")}
      />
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
      title={t(change ? "Change destination" : "Set up WebUI")}
      description={
        change
          ? t(
              "A running WebUI will restart. You may need to add it to your home screen and register your browsers again.",
            )
          : undefined
      }
      panel={
        progress ? (
          <Status>{t(progress)}</Status>
        ) : (
          <>
            <Tabs
              value={manual ? "manual" : "serve"}
              onValueChange={(value) => setManual(value === "manual")}
            >
              <TabsList variant="line" className="max-w-full">
                <TabsTrigger value="serve">Tailscale Serve</TabsTrigger>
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
                        mac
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
                      <div className="grid gap-1 font-mono [overflow-wrap:anywhere]">
                        <span>{rule.publicUrl}</span>
                        <span className="text-muted-foreground">
                          → {rule.target}
                        </span>
                      </div>
                    ) : null}
                    {trust}
                    {!rule &&
                      tailscale.recommendedCommand &&
                      (!needsTrust || trusted) && (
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
                    onChange={(event) => setUrl(event.target.value)}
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
                <Text>
                  {t(
                    "Forward to this address. Keep the Host header, enable WebSockets for /ws and limit access to a trusted LAN or VPN.",
                  )}
                </Text>
                {reading ? (
                  <Status>{t("Checking")}</Status>
                ) : (
                  <CopyValue
                    value={`http://127.0.0.1:${port}`}
                    label="Copy URL"
                    t={t}
                  />
                )}
                {blocked ? <Warning>{t(funnelWarning)}</Warning> : trust}
              </TabsContent>
            </Tabs>
            {!change && localHost && (
              <div className="grid gap-1.5 border-t border-border pt-3">
                <Option
                  checked={addHost}
                  onChange={setAddHost}
                  label={t(
                    mac
                      ? "Add this Mac’s Host “{name}” to the WebUI"
                      : "Add this PC’s Host “{name}” to the WebUI",
                  ).replace("{name}", () => localHost.hostName)}
                />
                <Text muted>
                  <LocalHostAccess host={localHost} t={t} />
                </Text>
              </div>
            )}
            <ErrorMessage message={error} />
          </>
        )
      }
      footer={{
        primary: t(change ? "Save" : "webSetup.install"),
        primaryDisabled: !!progress || !canSubmit,
        cancelDisabled: !!progress,
        onCancel: onClose,
        onPrimary: () => {
          if (canSubmit)
            onSubmit(destination, port, !!localHost && addHost, manual);
        },
      }}
      onOpenChange={(open) => {
        if (!open && !progress) onClose();
      }}
    />
  );
}
