import {
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import { Check, Ellipsis, Globe, Server, PanelsTopLeft } from "lucide-react";
import type { WebUiStatus, WebUiInvite, WebUiBrowser } from "@iori/protocol";
import {
  native,
  type WebSetupVerification,
  type HostInfo,
} from "../../native.ts";
import { Button } from "../../components/ui/button.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "../../components/ui/tabs.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "../../components/ui/dropdown-menu.tsx";
import { Status, Warning } from "../../components/flow/Notice.tsx";
import {
  PageHeader,
  SettingsSection,
  FieldRow,
} from "../../components/page-layout.tsx";
import { ErrorMessage, type Translate } from "../shared.tsx";
import { useClientUpdate } from "../../updates/controller.ts";
import { hostRelease } from "../../updates/releases.ts";
import { InviteDialog } from "./InviteDialog.tsx";
import { ConfirmDialog, type Confirmation } from "./ConfirmDialog.tsx";
import { BrowserDates } from "./BrowserList.tsx";
import {
  CopyValue,
  invitationWarning,
  LingerWarning,
  LocalHostAccess,
} from "./Fields.tsx";
import {
  webUi,
  type Action,
  failureMessage,
  verificationMessages,
  blocksInvitation,
  uncertain,
} from "./actions.ts";

export function WebUiDetails({
  host,
  hosts,
  status,
  failed,
  connected,
  back,
  t,
  language,
  onChange,
  onAdd,
  canAdd,
  onRefresh,
  onSave,
  onOpenHost,
  onOpenUpdates,
  onRemoved,
  inviteAfter,
  consume,
  invites,
  onNestedBack,
}: {
  host: HostInfo;
  hosts: HostInfo[];
  status?: WebUiStatus;
  failed?: boolean;
  connected: boolean;
  back?: ReactNode;
  t: Translate;
  language: string;
  onChange: () => void;
  onAdd: () => void;
  canAdd: boolean;
  onRefresh: () => void;
  onSave: (status: WebUiStatus) => void;
  onOpenHost: (key: string) => void;
  onOpenUpdates: () => void;
  onRemoved: (command?: string) => void;
  inviteAfter: boolean;
  consume: () => void;
  invites: Map<string, WebUiInvite>;
  onNestedBack: (close?: () => void) => void;
}) {
  const key = host.publicKey;
  const menu = useRef<HTMLButtonElement>(null);
  const inviteButton = useRef<HTMLButtonElement>(null);
  const revokeButton = useRef<HTMLButtonElement>(null);
  function restoreFocus(trigger: HTMLButtonElement | null) {
    const target =
      trigger?.isConnected && !trigger.disabled ? trigger : menu.current;
    target?.focus({ preventScroll: true });
  }
  const [tab, setTab] = useState("browsers");
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState<string>();
  const [confirm, setConfirm] = useState<Confirmation>();
  const [browsers, setBrowsers] = useState<WebUiBrowser[]>();
  const [listError, setListError] = useState(false);
  const [revision, reload] = useState(0);
  const [checked, setChecked] = useState(false);
  const [verify, setVerify] = useState<WebSetupVerification>();
  const [inviting, setInviting] = useState(false);
  const [invite, setInvite] = useState(invites.get(key));
  const [issueFailed, setIssueFailed] = useState<string>();
  const saveInvite = useCallback(
    (next?: WebUiInvite) => {
      setInvite(next);
      if (next) invites.set(key, next);
      else invites.delete(key);
    },
    [key, invites],
  );
  const registered = useCallback((browser: WebUiBrowser) => {
    setBrowsers((old) => [
      browser,
      ...(old ?? []).filter((b) => b.id !== browser.id),
    ]);
    reload((n) => n + 1);
  }, []);
  const dates = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const live = connected && status?.running && !status.controlError;
  const url = status?.publicUrl;
  const boot = status?.bootId;
  const update = hostRelease(host, useClientUpdate().channels).available;
  const coHost = status?.coLocatedHost ?? host;
  const hasHost =
    status?.coLocatedHostAdded ||
    status?.hosts.some((h) => h.publicKey === key);
  const check = useCallback(async () => {
    if (!url || !live) return;
    return native
      .webSetupVerifyPublicUrl(url, boot)
      .catch(() => "unreachable" as const);
  }, [url, boot, live]);
  useEffect(() => {
    let active = true;
    setVerify(undefined);
    setChecked(false);
    void check().then((value) => {
      if (active) setVerify(value);
    });
    return () => {
      active = false;
    };
  }, [check]);
  useEffect(() => {
    if (!live) return;
    let active = true;
    setListError(false);
    void webUi(key, "webUi.browsers.list", {}).then(
      ({ browsers }) => {
        if (active) setBrowsers(browsers);
      },
      () => {
        if (active) setListError(true);
      },
    );
    return () => {
      active = false;
    };
  }, [key, live, boot, revision]);
  async function run(action: Action, task: () => Promise<void>) {
    if (busy) return;
    setBusy(action);
    setError(undefined);
    try {
      await task();
    } catch (cause) {
      setError(t(failureMessage(action, cause)));
    } finally {
      setBusy(undefined);
    }
  }
  function service(action: "stop" | "start" | "restart") {
    void run(action, async () => {
      onSave(await webUi(key, `webUi.${action}`, {}));
    });
  }
  function addHost() {
    void run("add", async () => {
      onSave(await webUi(key, "webUi.host.add", { expectedPublicKey: key }));
    });
  }
  function issue(override = false) {
    setIssueFailed(undefined);
    void run("issue", async () => {
      const result = await check();
      setVerify(result);
      if (
        !result ||
        blocksInvitation(result) ||
        (!override && uncertain(result))
      )
        return;
      try {
        saveInvite(await webUi(key, "webUi.invite.create", {}));
      } catch (cause) {
        setIssueFailed(failureMessage("issue", cause));
      }
    });
  }
  function openInvite() {
    setInviting(true);
    setIssueFailed(undefined);
    if (!invite) issue();
  }
  const started = useRef(false);
  useEffect(() => {
    if (inviteAfter && live && !started.current) {
      started.current = true;
      consume();
      openInvite();
    }
  });
  const disabled = !connected || !status || !!busy;
  const bad = !url || (!!verify && verify !== "ok");
  const switchUrl = () => setTab("server");
  const warning = !connected ? (
    t("{name} is offline").replace("{name}", () => host.hostName)
  ) : failed || status?.controlError ? (
    <>
      {t("Could not check the WebUI status.")}
      <Button variant="outline" onClick={onRefresh}>
        {t("Retry")}
      </Button>
    </>
  ) : !status ? null : !status.running ? (
    <>
      {t("The WebUI is stopped.")}
      <Button
        variant="outline"
        disabled={disabled}
        onClick={() => service("start")}
      >
        {t("webSetup.start")}
      </Button>
    </>
  ) : bad ? (
    <>
      {t(!url ? "The WebUI URL is not set." : verificationMessages[verify!])}
      <Button
        variant="outline"
        disabled={disabled}
        onClick={tab === "server" ? onChange : switchUrl}
      >
        {t(tab === "server" ? "Change WebUI URL…" : "Check the WebUI URL")}
      </Button>
    </>
  ) : null;
  const nodes = [
    {
      id: "browsers",
      icon: Globe,
      title: "Browsers",
      detail:
        live && browsers
          ? t("{n} registered").replace("{n}", String(browsers.length))
          : null,
    },
    {
      id: "server",
      icon: PanelsTopLeft,
      title: "WebUI",
      detail: !connected
        ? t("Offline")
        : !status
          ? null
          : t(
              !status.running
                ? "Stopped"
                : update
                  ? "webSetup.updateAvailable"
                  : "Running",
            ),
    },
    {
      id: "hosts",
      icon: Server,
      title: "Available Hosts",
      detail:
        connected && status
          ? t(status.hosts.length === 1 ? "1 Host" : "{n} Hosts").replace(
              "{n}",
              String(status.hosts.length),
            )
          : null,
    },
  ];
  return (
    <>
      <PageHeader
        title={t("WebUI on {name}").replace("{name}", () => host.hostName)}
        back={back}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                ref={menu}
                aria-label={t("More actions")}
              >
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={disabled} onSelect={onChange}>
                {t("Change WebUI URL…")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canAdd} onSelect={onAdd}>
                {t("Enable WebUI on another Host…")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={disabled}
                variant="destructive"
                onSelect={() => {
                  setError(undefined);
                  setConfirm("uninstall");
                }}
              >
                {t("Uninstall…")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      {warning && (
        <Warning>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {warning}
          </div>
        </Warning>
      )}
      {!confirm && !inviting && <ErrorMessage message={error} />}
      <Tabs
        value={tab}
        onValueChange={setTab}
        className={warning ? "mt-4 gap-6" : "gap-6"}
      >
        <TabsList variant="connections" aria-label={t("WebUI connections")}>
          {nodes.map(({ id, icon: Icon, title, detail }) => (
            <TabsTrigger
              key={id}
              value={id}
              className="h-auto min-w-0 flex-col justify-start gap-1 px-1 py-3 text-sm whitespace-normal mobile:text-xs"
            >
              <Icon className="mb-1 size-5" />
              <span>{t(title)}</span>
              <span className="min-h-4 text-xs font-normal text-muted-foreground">
                {detail}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        {!connected && (
          <div className="grid justify-items-start gap-3">
            <p>{t("Check the connection in Host settings.")}</p>
            <Button variant="outline" onClick={() => onOpenHost(key)}>
              {t("Open Host settings")}
            </Button>
          </div>
        )}
        {connected && !status && !failed && <Status>{t("Checking")}</Status>}
        <TabsContent value="browsers">
          {connected && status && (
            <SettingsSection
              title={t("Registered browsers")}
              description={
                live && (
                  <>
                    {t(invitationWarning)}
                    {status.hosts.length === 0 && (
                      <span className="block">
                        {t("No Hosts have been added yet.")}{" "}
                        <Button variant="link" onClick={() => setTab("hosts")}>
                          {t("Add Host")}
                        </Button>
                      </span>
                    )}
                  </>
                )
              }
              actions={
                live && (
                  <Button
                    disabled={disabled || !url || blocksInvitation(verify)}
                    ref={inviteButton}
                    onClick={openInvite}
                  >
                    {t("Invite a new browser")}
                  </Button>
                )
              }
            >
              {!live ? (
                <p>{t("Start the WebUI to view registered browsers.")}</p>
              ) : listError ? (
                <FieldRow
                  label={t("Could not load the list of browsers. Retry.")}
                >
                  <Button
                    variant="outline"
                    onClick={() => reload((n) => n + 1)}
                  >
                    {t("Retry")}
                  </Button>
                </FieldRow>
              ) : !browsers ? (
                <Status>{t("Loading")}</Status>
              ) : browsers.length === 0 ? (
                <p className="text-muted-foreground">
                  {t("There are no registered browsers.")}
                </p>
              ) : (
                browsers.map((browser) => (
                  <FieldRow
                    key={browser.id}
                    label={browser.name}
                    description={
                      <BrowserDates browser={browser} t={t} dates={dates} />
                    }
                  >
                    <Button
                      variant="outline"
                      disabled={disabled}
                      onClick={(event) => {
                        revokeButton.current = event.currentTarget;
                        setError(undefined);
                        setConfirm(browser);
                      }}
                    >
                      {t("Revoke registration")}
                    </Button>
                  </FieldRow>
                ))
              )}
            </SettingsSection>
          )}
        </TabsContent>
        <TabsContent value="server">
          {connected && status && (
            <>
              <SettingsSection title="WebUI">
                <FieldRow
                  label={
                    <>
                      {t("Version")} {status.version}{" "}
                      {update && (
                        <Button variant="link" onClick={onOpenUpdates}>
                          {t("Open Updates")}
                        </Button>
                      )}
                    </>
                  }
                >
                  {status.running && (
                    <>
                      <Button
                        variant="outline"
                        disabled={disabled}
                        onClick={() => service("stop")}
                      >
                        {t("Stop")}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={disabled}
                        onClick={() => service("restart")}
                      >
                        {t("command.restart")}
                      </Button>
                    </>
                  )}
                </FieldRow>
              </SettingsSection>
              <SettingsSection title={t("WebUI URL")}>
                {url && (
                  <div>
                    <CopyValue value={url} label="Copy URL" t={t}>
                      <Button
                        variant="outline"
                        disabled={!live || disabled}
                        onClick={() =>
                          void run("check", async () => {
                            setVerify(await check());
                            setChecked(true);
                          })
                        }
                      >
                        {t("Check connection")}
                      </Button>
                    </CopyValue>
                  </div>
                )}
                {checked && verify === "ok" && (
                  <p
                    role="status"
                    className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground"
                  >
                    <Check
                      className="size-3.5 shrink-0 text-status-running-text"
                      aria-hidden="true"
                    />
                    {t(verificationMessages.ok)}
                  </p>
                )}

                <FieldRow
                  label={t("Accepts connections from")}
                  description={status.listen}
                />
                <LingerWarning
                  hostName={host.hostName}
                  env={status}
                  t={t}
                  busy={!!busy}
                  onCheck={onRefresh}
                />
              </SettingsSection>
            </>
          )}
        </TabsContent>
        <TabsContent value="hosts">
          {connected && status && (
            <SettingsSection title={t("Available Hosts")}>
              {status.hosts.map((target) => {
                const known = hosts.find(
                  (h) => h.publicKey === target.publicKey,
                );
                return (
                  <FieldRow
                    key={target.publicKey}
                    label={
                      <span className="flex flex-wrap items-center gap-2">
                        {known?.hostName ?? target.hostName}
                        {target.publicKey === key && (
                          <Badge variant="outline">
                            {t("On the same machine as the WebUI")}
                          </Badge>
                        )}
                      </span>
                    }
                    description={
                      !known &&
                      t(
                        "You can’t open settings for this Host because it isn’t registered in this Client.",
                      )
                    }
                  >
                    {known && (
                      <Button
                        variant="outline"
                        onClick={() => onOpenHost(target.publicKey)}
                      >
                        {t("Open Host settings")}
                      </Button>
                    )}
                  </FieldRow>
                );
              })}
              {!hasHost && live && (
                <FieldRow
                  label={host.hostName}
                  description={<LocalHostAccess host={host} t={t} />}
                >
                  <Button
                    disabled={disabled}
                    variant="outline"
                    onClick={addHost}
                  >
                    {t("Add this Host")}
                  </Button>
                </FieldRow>
              )}
              {!status.hosts.length && (
                <p className="text-muted-foreground">
                  {t(
                    live
                      ? "To add a Host on another machine, go to Settings → Host in a registered browser."
                      : "Start the WebUI to view this information.",
                  )}
                </p>
              )}
            </SettingsSection>
          )}
        </TabsContent>
      </Tabs>
      {inviting && (
        <InviteDialog
          t={t}
          language={language}
          dates={dates}
          onClose={() => {
            setInviting(false);
            setError(undefined);
          }}
          restoreFocus={() => restoreFocus(inviteButton.current)}
          onChange={() => {
            setInviting(false);
            setError(undefined);
            onChange();
          }}
          onRevoke={(browser, trigger) => {
            revokeButton.current = trigger;
            setConfirm(browser);
          }}
          onNestedBack={onNestedBack}
          hostKey={key}
          host={!hasHost ? coHost : undefined}
          notice={error}
          adding={busy === "add"}
          retryAdd={addHost}
          invite={invite}
          onInvite={saveInvite}
          onRegistered={registered}
          warning={
            verify && verify !== "ok"
              ? t(verificationMessages[verify])
              : undefined
          }
          canOverride={uncertain(verify)}
          issue={issue}
          issuing={busy === "issue"}
          issueFailed={issueFailed}
        />
      )}
      {confirm && (
        <ConfirmDialog
          confirm={confirm}
          restoreFocus={() =>
            restoreFocus(
              confirm === "uninstall" ? menu.current : revokeButton.current,
            )
          }
          localName={host.hostName}
          url={url}
          dates={dates}
          t={t}
          busy={!!busy}
          error={error}
          onClose={() => {
            setConfirm(undefined);
            setError(undefined);
          }}
          onSubmit={(value, deleteData) => {
            if (value === "uninstall")
              void run("uninstall", async () => {
                const result = await webUi(key, "webUi.uninstall", {
                  deleteData,
                });
                onRemoved(result.removeCommand);
              });
            else
              void run("revoke", async () => {
                await webUi(key, "webUi.browsers.revoke", { id: value.id });
                setBrowsers((old) => old?.filter((b) => b.id !== value.id));
                setConfirm(undefined);
                setInviting(false);
              });
          }}
        />
      )}
    </>
  );
}
