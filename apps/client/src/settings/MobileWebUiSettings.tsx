import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Device } from "@iori/protocol";
import { Monitor, Plus, Server } from "lucide-react";
import {
  MasterDetailLayout,
  NavList,
  NavListItem,
  NavListSection,
} from "../components/NavList.tsx";
import { Status, Text } from "../components/flow/Notice.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  LoadRecovery,
  PageBody,
  PageHeader,
} from "../components/page-layout.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import {
  native,
  type ClientOs,
  type ListenScope,
  type WebSetupHost,
  type WebSetupInvite,
  type WebSetupRemoteEnv,
  type WebSetupStatus,
  type WebSetupTailscaleStatus,
  type WebSetupTarget,
  type WebSetupVerification,
} from "../native.ts";
import { ErrorMessage, type Translate } from "./shared.tsx";
import {
  ConfirmDialog,
  type Confirmation,
} from "./web-setup/ConfirmDialog.tsx";
import { CopyValue } from "./web-setup/Fields.tsx";
import { InviteDialog } from "./web-setup/InviteDialog.tsx";
import {
  Locations,
  SshDestinationDialog,
  canInstall,
  hostForSetup,
  introduction,
  type KnownHost,
  type Preselect,
} from "./web-setup/Locations.tsx";
import { SetupDialog } from "./web-setup/SetupDialog.tsx";
import { useWebSsh } from "./web-setup/SshConnection.tsx";
import {
  WebUiDetails,
  addElsewhere,
  type ManagementAction,
} from "./web-setup/WebUiDetails.tsx";
import {
  failureMessage,
  newEntry,
  remoteAction,
  remoteFor,
  stages,
  uncertain,
  updated,
  verificationMessages,
  type Action,
  type Entry,
} from "./web-setup/actions.ts";

type DialogState =
  | { kind: "locations"; initial?: Preselect }
  | "local"
  | "change"
  | "invite"
  | {
      kind: "ssh";
      initial?: Preselect;
      change?: WebSetupTarget;
      env?: WebSetupRemoteEnv;
    }
  | { kind: "install"; env: WebSetupRemoteEnv; initial?: Preselect }
  | { kind: "confirm"; confirm: Confirmation };
const localTarget: WebSetupTarget = { kind: "local", id: "local" };

export function MobileWebUiSettings({
  status,
  localDevices,
  refresh,
  failed,
  language,
  clientOs,
  t,
  onInviteFromHost,
  onOpenDevices,
  onNestedBack,
  knownHosts = [],
  mobile = false,
  preselect,
  onConsumePreselect,
}: {
  status?: WebSetupStatus;
  localDevices?: Device[];
  refresh: () => Promise<WebSetupStatus | undefined>;
  failed: boolean;
  language: string;
  clientOs?: ClientOs;
  t: Translate;
  onInviteFromHost?: () => void;
  onOpenDevices?: (key: string) => void;
  onNestedBack: (close?: () => void) => void;
  knownHosts?: KnownHost[];
  mobile?: boolean;
  preselect?: Preselect;
  onConsumePreselect?: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [load, setLoad] = useState(0);
  const [selected, setSelected] = useState<string>();
  const [dialog, setDialog] = useState<DialogState>();
  const [busy, setBusy] = useState<Action>();
  const [progress, setProgress] = useState<string>();
  const [error, setError] = useState<string>();
  const [uninstalled, setUninstalled] = useState<{ removeCommand?: string }>();
  const [invitations, setInvitations] = useState<
    Record<string, WebSetupInvite | undefined>
  >({});
  const [issueFailed, setIssueFailed] = useState(false);
  const [retryHost, setRetryHost] = useState<WebSetupHost>();
  const [verification, setVerification] = useState<WebSetupVerification>();
  const [revision, setRevision] = useState(0);
  const [localServe, setLocalServe] = useState<WebSetupTailscaleStatus>();
  const ssh = useWebSsh(t);
  const dates = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const localName = t(clientOs === "macos" ? "This Mac" : "This PC");

  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    void native.webSetupTargetsList().then(
      (targets) => {
        if (active) setEntries(targets.map((target) => ({ target })));
      },
      () => {
        if (active) setLoadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [load]);

  const previousPreselect = useRef<Preselect | undefined>(undefined);
  useEffect(() => {
    if (preselect && preselect !== previousPreselect.current) {
      const sshDestination =
        preselect.sshDestination ??
        knownHosts.find((host) => host.publicKey === preselect.hostPublicKey)
          ?.sshDestination;
      if (sshDestination)
        setDialog({ kind: "ssh", initial: { ...preselect, sshDestination } });
      else setDialog({ kind: "locations", initial: preselect });
      onConsumePreselect?.();
    }
    previousPreselect.current = preselect;
  }, [preselect, onConsumePreselect, knownHosts]);

  const localInstalled =
    status?.installed ??
    entries?.some((item) => item.target.kind === "local") ??
    false;
  const targets = entries?.filter((item) => item.target.kind === "ssh") ?? [];
  if (localInstalled) targets.unshift({ target: localTarget, status });
  const entry =
    targets.find((item) => item.target.id === selected) ?? targets[0];
  const disconnected = !!entry?.env && !ssh.active(entry.env.session);
  const id = entry?.target.id;
  const scroll = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [id]);
  const multiple = targets.length > 1;
  const detail = !!selected && selected === id;
  const sshTarget = entry?.target.kind === "ssh";
  const host = entry?.status?.localHost;
  const added =
    !!host &&
    !!entry?.status?.hosts.some((item) => item.publicKey === host.publicKey) &&
    (sshTarget ||
      !entry.status.webPublicKey ||
      !localDevices ||
      localDevices.some(
        (device) => device.publicKey === entry.status?.webPublicKey,
      ));
  const serve = sshTarget ? entry.env?.tailscale : localServe;
  const result = serve?.funnelOnTarget ? "funnel_blocked" : verification;
  const setup =
    typeof dialog === "object" && dialog.kind === "install"
      ? dialog
      : undefined;
  const setupHost = setup
    ? hostForSetup(setup.env, knownHosts, setup.initial)
    : status?.localHost;
  const remote = entry && remoteFor(entry);
  const onInvite = useCallback(
    (next?: WebSetupInvite) => {
      if (id) setInvitations((current) => ({ ...current, [id]: next }));
    },
    [id],
  );

  useEffect(() => {
    if (!status?.running || id !== "local") return;
    let active = true;
    void native.webSetupTailscaleStatus().then(
      (value) => {
        if (active) setLocalServe(value);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [status?.running, id, status?.publicUrl]);

  useEffect(() => {
    if (!mobile || !multiple || !detail || dialog) return;
    onNestedBack(() => {
      if (!busy) select();
    });
    return () => onNestedBack(undefined);
  }, [mobile, multiple, detail, dialog, busy, onNestedBack]);

  function select(next?: string) {
    setSelected(next);
    setVerification(undefined);
    setError(undefined);
    setRetryHost(undefined);
    setIssueFailed(false);
    setUninstalled(undefined);
  }
  function save(next: Entry) {
    setEntries((current) => {
      const list = current ?? [];
      return list.some((item) => item.target.id === next.target.id)
        ? list.map((item) => (item.target.id === next.target.id ? next : item))
        : [...list, next];
    });
    return next;
  }
  function manageNew(target: WebSetupTarget, env: WebSetupRemoteEnv) {
    const old = entries?.find((item) => item.target.id === target.id);
    if (old?.env && old.env.session !== env.session)
      ssh.release(old.env.session);
    select(target.id);
    setDialog(undefined);
    return save(newEntry(target, env));
  }
  function close() {
    if (
      dialog === "invite" ||
      (typeof dialog === "object" && dialog.kind === "confirm")
    )
      setRevision((value) => value + 1);
    if (setup) ssh.release(setup.env.session);
    setDialog(undefined);
    setError(undefined);
    setRetryHost(undefined);
  }
  function confirm(value: Confirmation) {
    setSelected(id);
    setError(undefined);
    setDialog({ kind: "confirm", confirm: value });
  }

  async function run(
    action: Action,
    operation: (remember: (current: Entry) => void) => Promise<void>,
  ) {
    let current = entry;
    setBusy(action);
    if (dialog !== "invite") setError(undefined);
    let unsubscribe: (() => void) | undefined;
    try {
      if (action === "setup" || action === "change" || action === "update") {
        setProgress(dialog === "change" ? "Configuring" : "Downloading");
        unsubscribe = await native.onWebSetupStage((value) =>
          setProgress(stages[value]),
        );
      }
      await operation((checked) => {
        current = checked;
      });
    } catch (cause) {
      setError(failureMessage(action, cause));
      const session = setup?.env.session ?? current?.env?.session;
      if (cause === "disconnected") ssh.release(session);
      if (dialog === "local" || (!sshTarget && !setup && action !== "check")) {
        const next = await refresh();
        if (dialog === "local" && next?.installed) setDialog(undefined);
      } else if (session && ssh.active(session) && action !== "remove") {
        setVerification(undefined);
        try {
          if (setup) {
            const env = await native.webSetupSshCheckEnv(session);
            setDialog(
              canInstall(env)
                ? { ...setup, env }
                : { kind: "ssh", env, initial: setup.initial },
            );
          } else if (current) {
            const status = await native.webSetupSshAction<WebSetupStatus>(
              session,
              current.target.id,
              "status",
            );
            save(updated(current, status));
          }
        } catch {
          // Keep the action error. A failed status check cannot confirm that
          // the service is still running.
          if (!setup) ssh.release(session);
        }
      }
    } finally {
      unsubscribe?.();
      setProgress(undefined);
      setBusy(undefined);
    }
  }

  // Status is checked against the saved WebUI key before opening a remote
  // confirmation or acting on the saved metadata for the first time.
  async function connected(current: Entry, recheck = false) {
    const { target, env } = current;
    if (target.kind === "local") return current;
    if (!target.sshDestination) throw "disconnected";
    const reuse = env && ssh.active(env.session);
    if (reuse && !recheck) return current;
    const next = reuse
      ? await native.webSetupSshCheckEnv(env.session)
      : await ssh.connect(target.sshDestination);
    if (!next) return;
    try {
      const verified = await native.webSetupSshAction<WebSetupStatus>(
        next.session,
        target.id,
        "status",
      );
      const checked = save(updated(newEntry(target, next), verified));
      setVerification(undefined);
      return checked;
    } catch (cause) {
      ssh.release(next.session);
      throw cause;
    }
  }

  async function verify(current: Entry, forInvitation = false) {
    const connection = remoteFor(current);
    const publicUrl = current.status?.publicUrl ?? current.target.publicUrl;
    const [tailscale, checked] = await Promise.all([
      current.target.kind === "ssh"
        ? forInvitation && connection
          ? native.webSetupSshTailscaleStatus(connection.session)
          : undefined
        : native.webSetupTailscaleStatus().catch(() => undefined),
      (current.target.kind === "ssh"
        ? native.webSetupVerifyPublicUrl(
            publicUrl ?? "",
            connection && ssh.active(connection.session)
              ? current.status?.bootId
              : undefined,
          )
        : native.webSetupVerifyUrl()
      ).catch(() => "unreachable" as const),
    ]);
    if (tailscale) {
      if (current.env) save({ ...current, env: { ...current.env, tailscale } });
      else setLocalServe(tailscale);
    }
    const value = tailscale?.funnelOnTarget ? "funnel_blocked" : checked;
    setVerification(value);
    return value;
  }

  async function issue(current: Entry, override = false) {
    setBusy("issue");
    setIssueFailed(false);
    const connection = remoteFor(current);
    try {
      const checked = await verify(current, true);
      if (
        checked !== "ok" &&
        !(override && uncertain(checked) && checked === result)
      )
        return;
      const invite = connection
        ? await remoteAction<WebSetupInvite>(connection, "invite_create")
        : await native.webSetupInviteCreate();
      setInvitations((all) => ({ ...all, [current.target.id]: invite }));
    } catch (cause) {
      if (
        cause === "funnel_blocked" ||
        cause === "different_service" ||
        cause === "redirect"
      )
        setVerification(cause);
      else setIssueFailed(true);
    }
  }

  async function addHost(current: Entry, expected: WebSetupHost) {
    const connection = remoteFor(current);
    if (connection) {
      const after = await remoteAction<WebSetupStatus>(
        connection,
        "add_local_host",
        { expectedPublicKey: expected.publicKey },
      );
      return save(updated(current, after));
    }
    await native.webSetupAddLocalHost();
    return { ...current, status: await refresh() };
  }

  async function submit(
    url: string,
    port: number,
    add: boolean,
    custom: boolean,
    listenScope: ListenScope,
  ) {
    const options = {
      publicUrl: url,
      localPort: port,
      listenScope,
      accessMode: custom ? ("custom" as const) : ("tailscale" as const),
    };
    if (dialog === "change" && entry) {
      let next: Entry;
      if (remote) {
        const changed = await remoteAction<WebSetupStatus>(
          remote,
          "change_url",
          options,
        );
        next = save(updated(entry, changed));
      } else {
        await native.webSetupChangeUrl(url, listenScope);
        next = { ...entry, status: await refresh() };
      }
      onInvite(undefined);
      setVerification(undefined);
      setDialog(undefined);
      if (next.status?.running) await verify(next, true);
      return;
    }
    let current: Entry;
    if (setup) {
      const installed = await native.webSetupSshInstall(
        setup.env.session,
        options,
      );
      current = manageNew(installed.target, {
        ...setup.env,
        status: installed.status,
        linger: installed.linger,
        lingerCommand: installed.lingerCommand,
        installed: true,
        running: installed.status.running,
      });
    } else {
      await native.webSetupInstall(url, port, listenScope);
      const next = await refresh();
      select("local");
      current = { target: localTarget, status: next };
    }
    if (add && setupHost) {
      try {
        current = await addHost(current, setupHost);
      } catch (cause) {
        setRetryHost(setupHost);
        setError(failureMessage("add", cause));
      }
    }
    if (current.status?.running) {
      setDialog("invite");
      await issue(current);
    } else setDialog(undefined);
  }

  function manage(action: ManagementAction) {
    if (!entry) return;
    setSelected(entry.target.id);
    const expected = entry.status?.localHost ?? entry.target.coLocatedHost;
    void run(
      action === "invite"
        ? "issue"
        : action === "stop" ||
            action === "start" ||
            action === "restart" ||
            action === "add"
          ? action
          : "refresh",
      async (remember) => {
        if (action === "refresh" && !sshTarget) {
          await refresh();
          return;
        }
        const current = await connected(entry, action === "refresh");
        if (!current) return;
        remember(current);
        const connection = remoteFor(current);
        switch (action) {
          case "refresh":
          case "browsers":
            return;
          case "change":
            setDialog("change");
            return;
          case "update":
            if (current.status?.updateAvailable) confirm("update");
            return;
          case "uninstall":
            confirm("uninstall");
            return;
          case "invite":
            if (
              !current.status?.running ||
              !current.status.publicUrl ||
              current.env?.tailscale?.funnelOnTarget
            )
              return;
            setDialog("invite");
            if (!invitations[current.target.id]) await issue(current);
            return;
          case "add":
            if (expected && current.status?.running)
              await addHost(current, expected);
            return;
          default:
            if (connection) {
              save(
                updated(
                  current,
                  await remoteAction<WebSetupStatus>(connection, action),
                ),
              );
            } else {
              await {
                start: native.webSetupStart,
                stop: native.webSetupStop,
                restart: native.webSetupRestart,
              }[action]();
              await refresh();
            }
            setVerification(undefined);
        }
      },
    );
  }

  function submitConfirmation(value: Confirmation, deleteData: boolean) {
    if (!entry) return;
    void run(typeof value === "object" ? "revoke" : value, async () => {
      if (typeof value === "object") {
        if (remote)
          await remoteAction(remote, "browser_revoke", { id: value.id });
        else await native.webSetupBrowsersRevoke(value.id);
      } else if (value === "update") {
        if (remote)
          save(
            updated(
              entry,
              await remoteAction<WebSetupStatus>(remote, "update"),
            ),
          );
        else {
          await native.webSetupUpdate();
          await refresh();
        }
        setVerification(undefined);
      } else {
        let removed: { removeCommand?: string } | undefined;
        if (value === "remove")
          await native.webSetupTargetRemove(entry.target.id);
        else if (remote)
          removed = await remoteAction(remote, "uninstall", { deleteData });
        else {
          removed = await native.webSetupUninstall(deleteData);
          await refresh();
        }
        ssh.release(remote?.session);
        setEntries((current) =>
          current?.filter((item) => item.target.id !== entry.target.id),
        );
        onInvite(undefined);
        select();
        setUninstalled(removed);
      }
      close();
    });
  }
  const locations = (
    <Locations
      installed={localInstalled}
      local={status}
      localName={localName}
      failed={failed}
      onLocal={() => {
        setError(undefined);
        setDialog("local");
      }}
      onRemote={() => {
        setError(undefined);
        setDialog({
          kind: "ssh",
          initial:
            typeof dialog === "object" && dialog.kind === "locations"
              ? dialog.initial
              : undefined,
        });
      }}
      retry={() => void refresh()}
      onInviteFromHost={
        onInviteFromHost &&
        (() => {
          close();
          onInviteFromHost();
        })
      }
      language={language}
      t={t}
    />
  );
  const message = error && t(error);
  const details = entry && (
    <>
      {!dialog && (
        <ErrorMessage
          message={
            message || (disconnected ? t("SSH connection closed") : undefined)
          }
        />
      )}
      {sshTarget || status ? (
        <WebUiDetails
          key={id}
          entry={disconnected ? { ...entry, status: undefined } : entry}
          localName={localName}
          failed={!sshTarget && failed}
          added={added && !disconnected}
          busy={busy}
          revision={revision}
          verification={result}
          serve={serve}
          t={t}
          dates={dates}
          onOpenDevices={
            !knownHosts.some((item) => item.publicKey === host?.publicKey)
              ? undefined
              : onOpenDevices
          }
          onCheck={() => {
            setSelected(id);
            void run("check", async () => {
              await verify(entry);
            });
          }}
          onBack={mobile && multiple ? () => select() : undefined}
          onManage={manage}
          onChangeDestination={() => {
            setSelected(id);
            setDialog({ kind: "ssh", change: entry.target });
          }}
          onAdd={() => setDialog({ kind: "locations" })}
          onRemove={() => confirm("remove")}
          onRevoke={confirm}
        />
      ) : (
        <>
          <PageHeader title={t("Mobile and WebUI")} />
          {failed ? (
            <LoadRecovery
              message={t("Could not check the WebUI status.")}
              retryLabel={t("Retry")}
              onRetry={() => void refresh()}
            />
          ) : (
            <Status>{t("Loading")}</Status>
          )}
          <Button
            variant="outline"
            onClick={() => setDialog({ kind: "locations" })}
          >
            {t(addElsewhere)}
          </Button>
        </>
      )}
    </>
  );
  const body = (
    <section
      ref={scroll}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background px-8 pt-6 pb-14 mobile:px-4 mobile:pt-4 mobile:pb-12"
    >
      <PageBody>
        {uninstalled && (
          <div className="mb-6 grid gap-2">
            <p role="status">{t("The WebUI was uninstalled.")}</p>
            {uninstalled.removeCommand && (
              <>
                <Text>{t("Run this command to stop forwarding.")}</Text>
                <CopyValue
                  value={uninstalled.removeCommand}
                  label="Copy command"
                  t={t}
                />
              </>
            )}
          </div>
        )}
        {!entries ? (
          loadFailed ? (
            <LoadRecovery
              message={t("Could not check the WebUI status.")}
              retryLabel={t("Retry")}
              onRetry={() => setLoad((value) => value + 1)}
            />
          ) : (
            <Status>{t("Loading")}</Status>
          )
        ) : entry ? (
          details
        ) : (
          <>
            <PageHeader
              title={t("Mobile and WebUI")}
              description={t(introduction)}
            />
            {!dialog && <ErrorMessage message={message} />}
            {locations}
          </>
        )}
      </PageBody>
    </section>
  );
  if (!entries) return body;
  return (
    <>
      {multiple ? (
        <MasterDetailLayout mobileDetail={detail}>
          <NavList aria-label={t("Mobile and WebUI")}>
            <NavListSection>
              {targets.map(({ target }) => (
                <NavListItem
                  key={target.id}
                  active={id === target.id && (!mobile || detail)}
                  icon={target.kind === "local" ? Monitor : Server}
                  label={target.sshDestination ?? localName}
                  disabled={!!busy}
                  onClick={() => select(target.id)}
                />
              ))}
            </NavListSection>
            <NavListItem
              icon={Plus}
              label={t("Add another location…")}
              disabled={!!busy}
              onClick={() => setDialog({ kind: "locations" })}
            />
          </NavList>
          {body}
        </MasterDetailLayout>
      ) : (
        body
      )}
      {typeof dialog === "object" && dialog.kind === "locations" && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogContent frame="work-compact">
            <DialogHeader>
              <DialogTitle>{t("Add a WebUI in another location")}</DialogTitle>
              <DialogDescription>{t(introduction)}</DialogDescription>
            </DialogHeader>
            <DialogBody>{locations}</DialogBody>
          </DialogContent>
        </Dialog>
      )}
      {typeof dialog === "object" && dialog.kind === "ssh" && (
        <SshDestinationDialog
          knownHosts={knownHosts}
          t={t}
          language={language}
          initial={
            dialog.initial?.sshDestination ?? dialog.change?.sshDestination
          }
          initialEnv={dialog.env}
          change={dialog.change}
          connect={ssh.connect}
          release={ssh.release}
          onSetup={(env) =>
            setDialog({ kind: "install", env, initial: dialog.initial })
          }
          onManage={manageNew}
          onClose={close}
        />
      )}
      {(dialog === "local" || dialog === "change" || setup) && (
        <SetupDialog
          status={
            setup
              ? setup.env.status
              : dialog === "change"
                ? entry?.status
                : status
          }
          remote={setup?.env ?? (dialog === "change" ? entry?.env : undefined)}
          recheck={
            setup
              ? () =>
                  void run("refresh", async () => {
                    const env = await native.webSetupSshCheckEnv(
                      setup.env.session,
                    );
                    setDialog(
                      canInstall(env)
                        ? { ...setup, env }
                        : { kind: "ssh", env, initial: setup.initial },
                    );
                  })
              : undefined
          }
          localHost={setupHost}
          t={t}
          clientOs={clientOs}
          progress={progress ?? (busy === "refresh" ? "Checking" : undefined)}
          error={message}
          onClose={close}
          onSubmit={(...args) =>
            void run(dialog === "change" ? "change" : "setup", () =>
              submit(...args),
            )
          }
        />
      )}
      {entry && dialog === "invite" && (
        <InviteDialog
          language={language}
          dates={dates}
          t={t}
          remote={remote}
          notice={message}
          adding={busy === "add"}
          host={sshTarget && !added ? host : undefined}
          retryAdd={() =>
            void run("add", async () => {
              const expected = retryHost ?? host;
              if (expected) await addHost(entry, expected);
              setError(undefined);
              setRetryHost(undefined);
            })
          }
          invite={invitations[entry.target.id]}
          onInvite={onInvite}
          onNestedBack={onNestedBack}
          warning={
            result && result !== "ok"
              ? t(verificationMessages[result])
              : undefined
          }
          canOverride={uncertain(result)}
          issuing={busy === "issue"}
          issueFailed={issueFailed}
          issue={(override) => void run("issue", () => issue(entry, override))}
          onClose={close}
          onRevoke={confirm}
        />
      )}
      {entry && typeof dialog === "object" && dialog.kind === "confirm" && (
        <ConfirmDialog
          confirm={dialog.confirm}
          entry={entry}
          localName={localName}
          t={t}
          dates={dates}
          busy={!!busy}
          progress={progress}
          error={message}
          onClose={close}
          onSubmit={submitConfirmation}
        />
      )}
      {ssh.dialog}
    </>
  );
}
