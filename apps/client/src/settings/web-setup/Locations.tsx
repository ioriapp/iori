import { useEffect, useState } from "react";
import { ExternalLink, Monitor, Server } from "lucide-react";
import source from "../../../../../release-source.txt?raw";
import { NavListItem } from "../../components/NavList.tsx";
import { FlowDialog } from "../../components/flow/FlowDialog.tsx";
import { Status, Text, Warning } from "../../components/flow/Notice.tsx";
import { FieldRow, SettingsSection } from "../../components/page-layout.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { parseDestination } from "../../host-setup/ssh-errors.ts";
import {
  native,
  type WebSetupHost,
  type WebSetupRemoteEnv,
  type WebSetupStatus,
  type WebSetupTarget,
} from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";
import { LingerWarning } from "./Fields.tsx";

export type KnownHost = WebSetupHost & { sshDestination?: string };
export type Preselect = {
  sshDestination?: string;
  hostPublicKey?: string;
  hostName?: string;
};

export function hostForSetup(
  env: WebSetupRemoteEnv,
  knownHosts: KnownHost[],
  preselect?: Preselect,
) {
  if (env.status?.localHost) return env.status.localHost;
  if (
    preselect?.hostPublicKey &&
    (!preselect.sshDestination || preselect.sshDestination === env.destination)
  ) {
    const publicKey = preselect.hostPublicKey;
    const hostName =
      preselect.hostName ??
      knownHosts.find((host) => host.publicKey === publicKey)?.hostName;
    return { publicKey, hostName: hostName ?? env.destination };
  }
  const matches = knownHosts.filter(
    (host) => host.sshDestination === env.destination,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function Guides({
  language,
  t,
  dockerOnly = false,
}: {
  language: string;
  t: Translate;
  dockerOnly?: boolean;
}) {
  const japanese = language.toLowerCase().startsWith("ja");
  const guide =
    source.trim().replace(/\/releases\/?$/u, "") +
    "/blob/main/guides/self-hosted-webui" +
    (japanese ? ".ja.md" : ".md");
  return (
    <>
      {!dockerOnly && (
        <Button
          variant="link"
          onClick={() =>
            void native.openUrl(
              guide +
                (japanese
                  ? "#1-tailscale-serve-で-https-を設定する"
                  : "#1-set-up-https-with-tailscale-serve"),
            )
          }
        >
          {t("Manual installation")} <ExternalLink aria-hidden="true" />
        </Button>
      )}
      <Button
        variant="link"
        onClick={() => void native.openUrl(guide + "#docker-compose")}
      >
        Docker Compose <ExternalLink aria-hidden="true" />
      </Button>
    </>
  );
}

const manualWarning =
  "A manual installation was found in another folder. It will run independently and won’t be stopped or overwritten.";
export const introduction =
  "Add multiple Hosts to one WebUI and use them from your smartphone or browser.";

export function Locations({
  local,
  localName,
  installed,
  failed,
  onLocal,
  onRemote,
  retry,
  onInviteFromHost,
  language,
  t,
}: {
  local?: WebSetupStatus;
  localName: string;
  installed: boolean;
  failed: boolean;
  onLocal: () => void;
  onRemote: () => void;
  retry: () => void;
  onInviteFromHost?: () => void;
  language: string;
  t: Translate;
}) {
  return (
    <SettingsSection>
      {!installed && (
        <div>
          <NavListItem
            aria-label={localName}
            label={localName}
            icon={Monitor}
            chevron
            description={t("You can’t connect while it’s asleep.")}
            disabled={!local}
            onClick={onLocal}
          />
          {local?.manualInstallDetected && (
            <Text muted>{t(manualWarning)}</Text>
          )}
          {failed ? (
            <Warning>
              <p>{t("Could not check the WebUI status.")}</p>
              <Button variant="outline" onClick={retry}>
                {t("Retry")}
              </Button>
            </Warning>
          ) : (
            !local && <Status>{t("Loading")}</Status>
          )}
        </div>
      )}
      <div>
        <NavListItem
          aria-label={t("Remote Linux server (SSH)")}
          label={t("Remote Linux server (SSH)")}
          icon={Server}
          chevron
          description={t(
            "To keep using it when you close your PC, keep the WebUI and Host running.",
          )}
          onClick={onRemote}
        />
      </div>
      <FieldRow className="justify-start">
        <Guides language={language} t={t} />
        {onInviteFromHost && (
          <Button variant="outline" onClick={onInviteFromHost}>
            {t("Invite from Host…")}
          </Button>
        )}
      </FieldRow>
    </SettingsSection>
  );
}

export function canInstall(env: WebSetupRemoteEnv) {
  return (
    env.os === "linux" &&
    env.arch === "x64" &&
    env.systemdAvailable &&
    !env.installed
  );
}

export function SshDestinationDialog({
  knownHosts,
  initial,
  initialEnv,
  change,
  t,
  language,
  connect,
  release,
  onSetup,
  onManage,
  onClose,
}: {
  knownHosts: KnownHost[];
  initial?: string;
  initialEnv?: WebSetupRemoteEnv;
  change?: WebSetupTarget;
  t: Translate;
  language: string;
  connect: (destination: string) => Promise<WebSetupRemoteEnv | undefined>;
  release: (session: string) => void;
  onSetup: (env: WebSetupRemoteEnv) => void;
  onManage: (target: WebSetupTarget, env: WebSetupRemoteEnv) => void;
  onClose: () => void;
}) {
  const [aliases, setAliases] = useState<string[]>([]);
  const [input, setInput] = useState(initial ?? "");
  const [query, setQuery] = useState("");
  const [env, setEnv] = useState(initialEnv);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!initialEnv) void native.sshCandidates().then(setAliases, () => {});
  }, [initialEnv]);
  const destinations = new Map<string, string>();
  for (const { hostName, sshDestination } of knownHosts) {
    if (sshDestination && !destinations.has(sshDestination))
      destinations.set(sshDestination, hostName);
  }
  for (const alias of aliases)
    if (!destinations.has(alias)) destinations.set(alias, "");
  const filtered = [...destinations].filter(([address, name]) =>
    (address + " " + name).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const parsed = parseDestination(input);
  const unsupported = env && (env.os !== "linux" || env.arch !== "x64");
  function close() {
    if (busy) return;
    if (env) release(env.session);
    onClose();
  }
  function inspect(next: WebSetupRemoteEnv) {
    if (canInstall(next)) onSetup(next);
    else setEnv(next);
  }
  async function choose(destination: string) {
    setBusy(true);
    setInput(destination);
    setError(undefined);
    const next = await connect(destination);
    try {
      if (!next) return;
      if (!change) return inspect(next);
      const result = await native.webSetupTargetUpdateDestination(
        change.id,
        next.session,
      );
      if ("conflict" in result) {
        release(next.session);
        setError(differentWebUi);
        return;
      }
      onManage(result.target, next);
    } catch {
      if (next) release(next.session);
      setError("Could not save the SSH destination. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function check(current: WebSetupRemoteEnv, register = false) {
    setBusy(true);
    setError(undefined);
    try {
      if (register) {
        const { target, status } = await native.webSetupSshRegister(
          current.session,
        );
        onManage(target, { ...current, status });
      } else inspect(await native.webSetupSshCheckEnv(current.session));
    } catch {
      setError(
        register
          ? "Could not complete registration. Retry registration."
          : "Could not check the WebUI status.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <FlowDialog
      kind="setup"
      t={t}
      title={t(change ? "Change SSH destination" : "Remote Linux server (SSH)")}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      fields={
        env ? (
          <Text>{env.destination}</Text>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (parsed && !busy) void choose(parsed);
            }}
          >
            <label className="grid gap-1.5">
              {t("SSH destination")}
              <Input
                value={input}
                autoComplete="off"
                disabled={busy}
                onChange={(e) => setInput(e.target.value)}
                placeholder={t("Example: user@192.168.1.24")}
                aria-invalid={(!!input && !parsed) || undefined}
              />
            </label>
            {input && !parsed && (
              <ErrorMessage
                message={t("Enter host, user@host, or ssh://user@host:port.")}
              />
            )}
          </form>
        )
      }
      panel={
        <>
          <ErrorMessage message={error && t(error)} />
          {env ? (
            unsupported ? (
              <>
                <Warning>
                  <Text>{t("WebUI setup over SSH requires Linux x64.")}</Text>
                </Warning>
                <FieldRow className="justify-start">
                  <Guides
                    language={language}
                    t={t}
                    dockerOnly={env.arch === "arm64"}
                  />
                </FieldRow>
              </>
            ) : !env.systemdAvailable ? (
              <>
                <Warning>{t("systemd is unavailable on this server.")}</Warning>
                <FieldRow className="justify-start">
                  <Guides language={language} t={t} />
                </FieldRow>
              </>
            ) : (
              <>
                <Text>
                  {t(
                    "The WebUI is already installed. Add it to this PC’s list without reinstalling it.",
                  )}
                </Text>
                {env.status?.publicUrl && <Text>{env.status.publicUrl}</Text>}
                <LingerWarning
                  env={env}
                  t={t}
                  onCheck={() => void check(env)}
                  busy={busy}
                />
              </>
            )
          ) : (
            destinations.size > 0 && (
              <>
                <Input
                  aria-label={t("Filter SSH destinations")}
                  placeholder={t("Filter SSH destinations")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <div className="min-w-0 divide-y divide-border-subtle">
                  {filtered.map(([destination, name]) => (
                    <NavListItem
                      key={destination}
                      chevron
                      label={destination}
                      description={name || undefined}
                      disabled={busy}
                      onClick={() => void choose(destination)}
                    />
                  ))}
                  {!filtered.length && (
                    <Text muted>
                      {t("No destinations match “{query}”.").replace(
                        "{query}",
                        () => query,
                      )}
                    </Text>
                  )}
                </div>
              </>
            )
          )}
          {busy && <Status>{t("Checking")}</Status>}
        </>
      }
      footer={{
        primary: !env
          ? t("Connect")
          : unsupported || !env.systemdAvailable
            ? null
            : t("Add to list"),
        cancelDisabled: busy,
        primaryDisabled: busy || (!env && !parsed),
        onCancel: close,
        onPrimary: () => {
          if (env) void check(env, true);
          else if (parsed) void choose(parsed);
        },
      }}
    />
  );
}
export const differentWebUi =
  "This destination has a different WebUI. The SSH destination hasn’t changed.";
