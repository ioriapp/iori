import { useState, useEffect, useRef, useCallback } from "react";
import { Server, Monitor, ArrowLeft } from "lucide-react";
import { type WebUiStatus, type WebUiInvite } from "@iori/protocol";
import { connection, type ConnectionState } from "../connection.ts";
import type { HostInfo } from "../native.ts";
import {
  MasterDetailLayout,
  NavList,
  NavListSection,
  NavListItem,
} from "../components/NavList.tsx";
import {
  PageHeader,
  PageBody,
  SettingsSection,
  FieldRow,
} from "../components/page-layout.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogBody,
  DialogFooter,
} from "../components/ui/dialog.tsx";
import {
  type Translate,
  type MobileWebUiPreselect,
  ErrorMessage,
} from "./shared.tsx";
import { SetupDialog } from "./web-setup/SetupDialog.tsx";
import { WebUiDetails } from "./web-setup/WebUiDetails.tsx";
import { CopyValue, WebUiGuide } from "./web-setup/Fields.tsx";
import { webUi, failureMessage } from "./web-setup/actions.ts";

export function MobileWebUiSettings({
  hosts,
  state,
  mobile,
  preselect,
  onConsumePreselect,
  onOpenHost,
  onOpenUpdates,
  onNestedBack,
  language,
  t,
}: {
  hosts: HostInfo[];
  state: ConnectionState;
  mobile: boolean;
  preselect?: MobileWebUiPreselect;
  onConsumePreselect: () => void;
  onOpenHost: (key?: string) => void;
  onOpenUpdates: (key: string) => void;
  onNestedBack: (close?: () => void) => void;
  language: string;
  t: Translate;
}) {
  const [selected, select] = useState(preselect?.hostPublicKey);
  const [adding, setAdding] = useState(false);
  const [setup, setSetup] = useState<HostInfo>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [inviteAfter, setInviteAfter] = useState<string>();
  const [removed, setRemoved] = useState<{
    command: string;
    hostName: string;
  }>();
  const [details, setDetails] = useState<Record<string, WebUiStatus>>({});
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const invites = useRef(new Map<string, WebUiInvite>());
  const save = useCallback((key: string, status: WebUiStatus) => {
    const { installed, running, version, publicUrl } = status;
    setDetails((old) => ({ ...old, [key]: status }));
    setFailed((old) => ({ ...old, [key]: false }));
    connection.updateHostInfo(key, {
      coLocatedWebUi: { installed, running, version, publicUrl },
    });
  }, []);
  const refresh = useCallback(
    async (key: string) => {
      const id = connection.connectionIdOf(key);
      try {
        const status = await webUi(key, "webUi.status", {});
        if (connection.connectionIdOf(key) === id) save(key, status);
      } catch {
        if (connection.connectionIdOf(key) === id)
          setFailed((old) => ({ ...old, [key]: true }));
      }
    },
    [save],
  );
  const online = (key: string) => state.connectedHosts.includes(key);
  const installed = hosts.filter((host) => host.coLocatedWebUi?.installed);
  const available = hosts.filter(
    (host) =>
      host.coLocatedWebUi?.installed === false && online(host.publicKey),
  );
  const outdated = hosts.filter(
    (host) => host.coLocatedWebUi === undefined && online(host.publicKey),
  );
  const offlineHosts = hosts.filter(
    (host) => !host.coLocatedWebUi?.installed && !online(host.publicKey),
  );
  const multiple = installed.length > 1;
  const active =
    installed.find((item) => item.publicKey === selected) ??
    (!mobile || !multiple ? installed[0] : undefined);
  const key = active?.publicKey;
  const connected = !!key && online(key);
  const activeId = key && connection.connectionIdOf(key);
  useEffect(() => {
    if (key && connected) void refresh(key);
  }, [key, activeId, connected, refresh]);
  useEffect(() => {
    if (!preselect) return;
    const host = available.find(
      (item) => item.publicKey === preselect.hostPublicKey,
    );
    if (host) setSetup(host);
    onConsumePreselect();
  }, [preselect, onConsumePreselect, available]);
  useEffect(() => {
    onNestedBack(
      setup
        ? () => {
            if (!busy) setSetup(undefined);
          }
        : adding
          ? () => setAdding(false)
          : mobile && multiple && active
            ? () => select(undefined)
            : undefined,
    );
    return () => onNestedBack();
  }, [active, adding, setup, busy, mobile, multiple, onNestedBack]);
  const choose = t("Choose a Host to enable WebUI");
  const hostIcon = (host: HostInfo) =>
    host.publicKey === state.localHostKey ? (
      <Monitor
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    ) : (
      <Server
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
    );
  const hostLabel = (host: HostInfo, muted = false) => (
    <span
      className={
        muted
          ? "inline-flex items-center gap-2 text-muted-foreground"
          : "inline-flex items-center gap-2"
      }
    >
      {hostIcon(host)}
      <span className="min-w-0 truncate">{host.hostName}</span>
      {host.publicKey === state.localHostKey && (
        <Badge variant="outline">{t("This PC")}</Badge>
      )}
    </span>
  );
  const hostRows = (includeOffline: boolean) => (
    <>
      {available.map((host) => (
        <FieldRow
          key={host.publicKey}
          label={hostLabel(host)}
          description={host.version}
        >
          <Button
            variant="outline"
            onClick={() => {
              setError(undefined);
              setSetup(host);
            }}
          >
            {t("Set up")}
          </Button>
        </FieldRow>
      ))}
      {outdated.map((host) => (
        <FieldRow
          key={host.publicKey}
          label={hostLabel(host)}
          description={
            (host.version ? host.version + " · " : "") +
            t("Update the Host to manage the WebUI here.")
          }
        >
          <Button
            variant="outline"
            onClick={() => onOpenUpdates(host.publicKey)}
          >
            {t("Open Updates")}
          </Button>
        </FieldRow>
      ))}
      {includeOffline &&
        offlineHosts.map((host) => (
          <FieldRow
            key={host.publicKey}
            label={hostLabel(host, true)}
            description={
              (host.version ? host.version + " · " : "") + t("Offline")
            }
          >
            <Button
              variant="outline"
              onClick={() => onOpenHost(host.publicKey)}
            >
              {t("Open Host settings")}
            </Button>
          </FieldRow>
        ))}
      {!available.length &&
        !outdated.length &&
        (!includeOffline || !offlineHosts.length) && (
          <FieldRow label={t("Add a Host to enable WebUI.")}>
            <Button variant="outline" onClick={() => onOpenHost()}>
              {t("Open Host settings")}
            </Button>
          </FieldRow>
        )}
    </>
  );
  const manualRow = (
    <FieldRow
      label={t(
        "Install manually on another server using Docker or a standalone binary",
      )}
      description={t("Run WebUI on a server without a Host.")}
    >
      <WebUiGuide language={language} section="install" t={t} />
    </FieldRow>
  );
  const locations = (
    <>
      <SettingsSection title={choose}>{hostRows(true)}</SettingsSection>
      <SettingsSection title={t("Use on another server")}>
        {manualRow}
      </SettingsSection>
    </>
  );
  const dialogLocations = (
    <div className="divide-y divide-border-subtle [&>*]:py-3 first:[&>*]:pt-0">
      {hostRows(false)}
      {manualRow}
    </div>
  );
  const back =
    mobile && multiple ? (
      <Button variant="ghost" onClick={() => select(undefined)}>
        <ArrowLeft />
        {t("Back to list")}
      </Button>
    ) : undefined;
  const body = (
    <section className="min-w-0 flex-1 overflow-y-auto bg-background px-8 pt-6 pb-14 mobile:px-4 mobile:pt-4">
      <PageBody>
        {!installed.length ? (
          <>
            <PageHeader
              title={t("Mobile and WebUI")}
              description={t(
                "Enable WebUI on a connected Host to use iori from your phone or another browser.",
              )}
            />
            {locations}
          </>
        ) : active && key ? (
          <WebUiDetails
            key={key}
            host={active}
            hosts={hosts}
            status={details[key]}
            failed={failed[key]}
            connected={connected}
            back={back}
            t={t}
            language={language}
            onChange={() => {
              setError(undefined);
              setSetup(active);
            }}
            onAdd={() => setAdding(true)}
            canAdd={!!available.length || !!outdated.length}
            onRefresh={() => void refresh(key)}
            onSave={(status) => save(key, status)}
            onOpenHost={onOpenHost}
            onOpenUpdates={() => onOpenUpdates(key)}
            onRemoved={(command) => {
              setRemoved(
                command ? { command, hostName: active.hostName } : undefined,
              );
              invites.current.delete(key);
              save(key, { installed: false, running: false, hosts: [] });
              select(undefined);
            }}
            inviteAfter={inviteAfter === key}
            consume={() => setInviteAfter(undefined)}
            invites={invites.current}
            onNestedBack={onNestedBack}
          />
        ) : null}
      </PageBody>
    </section>
  );
  return (
    <>
      {multiple ? (
        <MasterDetailLayout mobileDetail={!!active}>
          <NavList aria-label={t("Mobile and WebUI")}>
            <NavListSection>
              {installed.map((host) => (
                <NavListItem
                  key={host.publicKey}
                  active={host.publicKey === key}
                  label={host.hostName}
                  title={host.hostName}
                  icon={Server}
                  onClick={() => select(host.publicKey)}
                />
              ))}
            </NavListSection>
          </NavList>
          {body}
        </MasterDetailLayout>
      ) : (
        body
      )}
      {adding && !setup && (
        <Dialog open onOpenChange={setAdding}>
          <DialogContent frame="work-compact" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{choose}</DialogTitle>
            </DialogHeader>
            <DialogBody>{dialogLocations}</DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAdding(false)}>
                {t("Cancel")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {removed && (
        <Dialog open onOpenChange={() => setRemoved(undefined)}>
          <DialogContent aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{t("WebUI uninstalled")}</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <p>
                {t(
                  "To remove the Tailscale Serve forwarding rule, run this command in a terminal on {hostName}.",
                ).replace("{hostName}", () => removed.hostName)}
              </p>
              <CopyValue value={removed.command} label="Copy command" t={t} />
            </DialogBody>
            <DialogFooter>
              <Button onClick={() => setRemoved(undefined)}>
                {t("Close")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {setup && (
        <SetupDialog
          localHost={setup}
          status={details[setup.publicKey]}
          recheck={() => void refresh(setup.publicKey)}
          t={t}
          progress={busy ? "Configuring" : undefined}
          error={error}
          onClose={() => {
            setSetup(undefined);
            setError(undefined);
          }}
          onSubmit={(
            publicUrl,
            localPort,
            addCoLocatedHost,
            manual,
            listenScope,
          ) => {
            const id = setup.publicKey;
            const change = details[id]?.installed;
            const params = {
              publicUrl,
              localPort,
              listenScope,
              accessMode: manual ? ("custom" as const) : ("tailscale" as const),
            };
            setBusy(true);
            setError(undefined);
            void (
              change
                ? webUi(id, "webUi.changeUrl", params)
                : webUi(id, "webUi.setup", { ...params, addCoLocatedHost })
            )
              .then(
                (status) => {
                  save(id, status);
                  select(id);
                  setSetup(undefined);
                  setAdding(false);
                  invites.current.delete(id);
                  if (!change) setInviteAfter(id);
                },
                (cause) =>
                  setError(
                    t(failureMessage(change ? "change" : "setup", cause)),
                  ),
              )
              .finally(() => setBusy(false));
          }}
        />
      )}
      {!setup && error && <ErrorMessage message={error} />}
    </>
  );
}
