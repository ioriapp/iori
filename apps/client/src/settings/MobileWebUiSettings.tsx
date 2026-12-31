import { useState, useEffect, useRef, useCallback } from "react";
import { ChevronRight, Server, Monitor, ArrowLeft } from "lucide-react";
import { type WebUiStatus, type WebUiInvite } from "@iori/protocol";
import { connection, type ConnectionState } from "../connection.ts";
import type { HostInfo } from "../native.ts";
import {
  MasterDetailLayout,
  NavList,
  NavListSection,
  NavListItem,
} from "../components/NavList.tsx";
import { PageHeader, PageBody } from "../components/page-layout.tsx";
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
import { CopyValue } from "./web-setup/Fields.tsx";
import { webUi, failureMessage } from "./web-setup/actions.ts";
import { Instructions } from "../updates/Instructions.tsx";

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
  const [manual, setManual] = useState<HTMLButtonElement>();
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
  const locations = (
    <div className="grid gap-3">
      <div className="grid divide-y divide-border">
        {available.map((host) => (
          <Button
            key={host.publicKey}
            variant="ghost"
            className="h-auto min-h-touch-lg justify-start gap-3"
            onClick={() => {
              setError(undefined);
              setSetup(host);
            }}
          >
            {host.publicKey === state.localHostKey ? <Monitor /> : <Server />}
            <span className="min-w-0 flex-1 truncate text-left">
              {host.hostName}
            </span>
            <ChevronRight />
          </Button>
        ))}
      </div>
      {outdated.map((host) => (
        <div
          key={host.publicKey}
          className="grid justify-items-start gap-2 wrap-anywhere"
        >
          <strong>{host.hostName}</strong>
          <p>{t("Update the Host to manage the WebUI here.")}</p>
          <Button
            variant="outline"
            onClick={() => onOpenUpdates(host.publicKey)}
          >
            {t("Open Updates")}
          </Button>
        </div>
      ))}
      {!available.length && !outdated.length && (
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => onOpenHost()}
        >
          {t("Open Host settings")}
        </Button>
      )}
      <Button
        variant="link"
        className="h-auto justify-self-start whitespace-normal"
        onClick={(event) => setManual(event.currentTarget)}
      >
        {t(
          "Install manually on another server using Docker or a standalone binary",
        )}
      </Button>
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
            <PageHeader title={choose} />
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
            <DialogBody>{locations}</DialogBody>
            <DialogFooter>
              <Button variant="outline" onClick={() => setAdding(false)}>
                {t("Cancel")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {manual && (
        <Instructions
          setup
          trigger={manual}
          close={() => setManual(undefined)}
          t={t}
        />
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
