import { ExternalEditorSshSettings } from "../external-editor/ExternalEditorSshSettings.tsx";
import { useExternalEditorStore } from "../external-editor/store.ts";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Terminal } from "lucide-react";
import {
  MAX_DISPLAY_NAME_CODE_POINTS,
  relayUrl,
  type HostInfo,
} from "@iori/protocol";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import { AsyncState } from "../components/AsyncState.tsx";
import {
  FieldRow,
  useSettingsRead,
  LoadRecovery,
  SectionSave,
  SettingsSection as Section,
} from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { LocalHostConnections } from "../host-setup/HostSetupDialog.tsx";
import {
  settingsField,
  type RegisterSettingsEditor,
} from "../settings-save.ts";
import {
  ErrorMessage,
  saveFailureMessage,
  useSaveableSettingsEditor,
  type Translate,
} from "./shared.tsx";

function HostDisplayNameSettings({
  hostKey,
  observed,
  connected,
  revoked,
  t,
  registerEditor,
}: {
  hostKey: string;
  observed?: HostInfo;
  connected: boolean;
  revoked: boolean;
  t: Translate;
  registerEditor: RegisterSettingsEditor;
}) {
  const descriptionId = useId();
  const savedCustomName = observed?.customHostName;
  const defaultHostName = observed?.defaultHostName;
  const unsupported = !!observed && defaultHostName === undefined;
  const disabled = !observed || revoked || unsupported;
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{
    saved?: string;
    value: string;
    conflict?: boolean;
    message?: string;
    error?: boolean;
  }>({ saved: savedCustomName, value: savedCustomName ?? "" });
  const normalizedDraft = edit.value.trim() || undefined;
  const dirty = normalizedDraft !== savedCustomName;

  // Keep a local change unless the incoming name already matches it.
  if (!busy && edit.saved !== savedCustomName) {
    const conflict = dirty && normalizedDraft !== edit.saved;
    setEdit({
      saved: savedCustomName,
      value: conflict ? edit.value : (savedCustomName ?? ""),
      conflict,
    });
  }

  const discard = () => {
    if (!busy)
      setEdit({ saved: savedCustomName, value: savedCustomName ?? "" });
  };
  const save = async () => {
    if (busy || disabled) return false;
    if (!dirty) return true;
    const fail = (message: string) => {
      setEdit({ ...edit, error: true, message });
      return false;
    };
    if (!connected) return fail(t(saveFailureMessage()));
    if (
      /[\p{Cc}\p{Bidi_Control}]/u.test(edit.value) ||
      (normalizedDraft && !/[^\s\p{Cf}]/u.test(normalizedDraft))
    )
      return fail(
        t("The display name contains control characters. Retype the name."),
      );
    if (
      normalizedDraft &&
      [...normalizedDraft].length > MAX_DISPLAY_NAME_CODE_POINTS
    )
      return fail(
        t("Enter a display name of {max} characters or fewer.").replace(
          "{max}",
          String(MAX_DISPLAY_NAME_CODE_POINTS),
        ),
      );
    setBusy(true);
    setEdit({ ...edit, error: false, message: undefined });
    try {
      if (!(await connection.updateHostName(hostKey, normalizedDraft)))
        return fail(t(saveFailureMessage()));
      setEdit({
        saved: normalizedDraft,
        value: normalizedDraft ?? "",
        message: t("Settings saved"),
      });
      return true;
    } catch {
      return fail(t(saveFailureMessage()));
    } finally {
      setBusy(false);
    }
  };
  useSaveableSettingsEditor(
    dirty,
    () => busy || dirty,
    registerEditor,
    discard,
    save,
  );

  const hint = unsupported
    ? t("Update iori Host to change the display name.")
    : savedCustomName === undefined
      ? undefined
      : normalizedDraft
        ? t("Clear the field and save to use the default name.")
        : t("Saving will restore “{name}”.").replace(
            "{name}",
            () => defaultHostName!,
          );
  const conflict =
    edit.conflict && dirty && observed && !unsupported
      ? t(
          "The display name changed to “{name}”. Saving will overwrite it.",
        ).replace("{name}", () => observed.hostName)
      : undefined;

  return (
    <Section
      title={t("Host display name")}
      description={t("Shown on all registered devices and in new invitations.")}
      data-iori-view="host-display-name"
      onSave={() => {
        if (dirty) void save();
      }}
    >
      <FieldRow stacked label={t("Host display name")} hideLabel>
        <Input
          data-iori-field="host-display-name"
          aria-label={t("Host display name")}
          aria-describedby={hint || conflict ? descriptionId : undefined}
          disabled={disabled}
          readOnly={busy}
          value={edit.value}
          placeholder={
            savedCustomName === undefined && defaultHostName && !edit.value
              ? t("Default ({name})").replace("{name}", () => defaultHostName)
              : undefined
          }
          onChange={(event) => {
            const value = event.target.value;
            setEdit({
              saved: savedCustomName,
              value,
              conflict:
                edit.conflict &&
                (value.trim() || undefined) !== savedCustomName,
            });
          }}
        />
        {(hint || conflict) && (
          <div
            id={descriptionId}
            className="text-xs leading-relaxed text-muted-foreground wrap-anywhere"
          >
            {hint && <p className="m-0">{hint}</p>}
            {conflict && (
              <p role="status" className="m-0 text-status-waiting-text">
                {conflict}
              </p>
            )}
          </div>
        )}
      </FieldRow>
      <SectionSave
        t={t}
        action="save-host-display-name"
        dirty={dirty}
        busy={busy}
        disabled={disabled || !connected}
        error={edit.error}
        message={edit.message}
        onDiscard={discard}
        onSave={() => void save()}
      />
    </Section>
  );
}

function AddressSettings({
  host,
  t,
  registerEditor,
}: {
  host: HostInfo;
  t: Translate;
  registerEditor: RegisterSettingsEditor;
}) {
  const [address, setAddress] = useState(host.addresses.join("\n") ?? "");
  const saved = useRef(address);
  const draft = useRef(address);
  draft.current = address;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState(false);

  const dirty = address !== saved.current;

  const discard = () => {
    draft.current = saved.current;
    setAddress(saved.current);
    setMessage(undefined);
    setError(false);
  };

  const save = async (): Promise<boolean> => {
    if (busy) return false;
    const submitted = draft.current;
    const addresses = submitted
      .split(/\r?\n/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (
      !addresses.length &&
      !connection
        .getSnapshot()
        .initial?.hosts.find((item) => item.publicKey === host.publicKey)?.relay
    ) {
      setError(true);
      setMessage(t("Enter an address and port."));
      return false;
    }
    setBusy(true);
    setMessage(undefined);
    setError(false);
    try {
      if (error || JSON.stringify(addresses) !== JSON.stringify(host.addresses))
        await connection.updateAddresses(host.publicKey, addresses);
      saved.current = submitted;
      if (draft.current !== submitted) return false;
      setMessage(t("Settings saved"));
      return true;
    } catch {
      setError(true);
      setMessage(t("Could not update the Host address. Retry saving."));
      return false;
    } finally {
      setBusy(false);
    }
  };

  useSaveableSettingsEditor(
    dirty,
    () => draft.current !== saved.current,
    registerEditor,
    discard,
    save,
  );

  return (
    <Section
      title={t("Address")}
      data-iori-view="connection"
      onSave={() => {
        if (dirty || error) void save();
      }}
    >
      <FieldRow
        stacked
        label={t("Address")}
        hideLabel
        description={t(
          "IP address or name, including port. One address per line.",
        )}
      >
        <Textarea
          data-iori-field="address"
          aria-label={t("Address")}
          rows={3}
          className="font-mono [font-variant-ligatures:none]"
          value={address}
          onChange={(event) => {
            draft.current = event.target.value;
            setAddress(event.target.value);
            setMessage(undefined);
            setError(false);
          }}
          placeholder={t("Example: my-host:49171")}
        />
      </FieldRow>
      <SectionSave
        t={t}
        busy={busy}
        dirty={dirty}
        error={error}
        message={message}
        action="save-address"
        onDiscard={discard}
        onSave={() => void save()}
      />
    </Section>
  );
}

function RelaySettings({
  host,
  state,
  t,
  registerEditor,
}: {
  host: HostInfo;
  state: ReturnType<typeof connection.getSnapshot>;
  t: Translate;
  registerEditor: RegisterSettingsEditor;
}) {
  const [url, setUrl] = useState(host.relay?.url ?? "");
  const [token, setToken] = useState(host.relay?.token ?? "");
  const [status, setStatus] = useState<
    "saved" | "error" | "url-required" | "disconnected"
  >();
  const [busy, setBusy] = useState(false);
  const saved = useRef({ url, token });
  const draft = useRef({ url, token });
  draft.current = { url, token };

  const dirty = url !== saved.current.url || token !== saved.current.token;
  const error = status !== undefined && status !== "saved";

  useEffect(() => {
    const next = {
      url: host.relay?.url ?? "",
      token: host.relay?.token ?? "",
    };
    const clean =
      draft.current.url === saved.current.url &&
      draft.current.token === saved.current.token;
    saved.current = next;
    if (clean && !busy) {
      draft.current = next;
      setUrl(next.url);
      setToken(next.token);
    }
  }, [host.relay?.url, host.relay?.token, busy]);

  const discard = () => {
    draft.current = saved.current;
    setUrl(saved.current.url);
    setToken(saved.current.token);
    setStatus(undefined);
  };

  const save = async (): Promise<boolean> => {
    if (busy) return false;
    const currentUrl = draft.current.url;
    const currentToken = draft.current.token;
    if (
      !currentUrl.trim() &&
      currentToken &&
      currentToken !== saved.current.token
    ) {
      setStatus("url-required");
      return false;
    }
    const submitted = { url: currentUrl, token: currentToken };
    setBusy(true);
    setStatus(undefined);
    try {
      const relay = currentUrl.trim()
        ? {
            url: relayUrl(currentUrl.trim()),
            ...(currentToken ? { token: currentToken } : {}),
          }
        : undefined;
      const next = { url: relay?.url ?? "", token: relay?.token ?? "" };
      if (
        (next.url !== saved.current.url ||
          next.token !== saved.current.token) &&
        !(await connection.updateRelay(host.publicKey, relay))
      )
        throw new Error("save failed");
      saved.current = next;
      if (
        draft.current.url !== submitted.url ||
        draft.current.token !== submitted.token
      )
        return false;
      draft.current = next;
      setUrl(next.url);
      setToken(next.token);
      setStatus("saved");
      return true;
    } catch {
      setStatus(
        connection.getSnapshot().connectedHosts.includes(host.publicKey)
          ? "error"
          : "disconnected",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  useSaveableSettingsEditor(
    dirty,
    () =>
      draft.current.url !== saved.current.url ||
      draft.current.token !== saved.current.token,
    registerEditor,
    discard,
    save,
  );

  return (
    <Section
      title="Relay"
      description={
        <>
          <span className="block">
            {t(
              "Use a Relay you provide to connect outside your LAN or VPN. Clear the URL to use direct connections only.",
            )}
          </span>
          {t(
            "Devices registered with this Host share these settings. Changing them briefly disconnects the devices and other Hosts on this Client. They reconnect automatically.",
          )}
          {host.connectionScope === "loopback" && (
            <span className="block">
              {t(
                state.initial?.canSetupHost
                  ? "Only this PC can connect. Relay settings take effect when you allow connections from other devices."
                  : "Relay settings take effect when you allow connections from other devices in iori on the PC running the Host.",
              )}
            </span>
          )}
        </>
      }
      data-iori-view="relay"
      onSave={() => {
        if (dirty || error) void save();
      }}
    >
      <FieldRow
        stacked
        label={<label htmlFor="relay-url">{t("Relay URL")}</label>}
      >
        <Input
          id="relay-url"
          data-iori-field="relay-url"
          className="font-mono [font-variant-ligatures:none]"
          value={url}
          onChange={(event) => {
            draft.current = { ...draft.current, url: event.target.value };
            setUrl(event.target.value);
            setStatus(undefined);
          }}
          placeholder="https://relay.example.com"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </FieldRow>
      <FieldRow
        stacked
        label={
          <label htmlFor="relay-token">
            {t("Relay access token (only if required)")}
          </label>
        }
      >
        <Input
          id="relay-token"
          data-iori-field="relay-token"
          type="password"
          className="font-mono [font-variant-ligatures:none]"
          value={token}
          onChange={(event) => {
            draft.current = { ...draft.current, token: event.target.value };
            setToken(event.target.value);
            setStatus(undefined);
          }}
          autoComplete="off"
        />
        {token && url.trim().toLowerCase().startsWith("http:") && (
          <p
            className="m-0 text-xs leading-relaxed text-status-waiting-text"
            role="alert"
          >
            {t(
              "With HTTP, the Relay access token is sent without encryption. Use HTTPS to protect it.",
            )}
          </p>
        )}
      </FieldRow>
      {host.relay &&
        state.connectedHosts.includes(host.publicKey) &&
        state.routes[host.publicKey] && (
          <p
            className="m-0 text-xs leading-relaxed text-muted-foreground"
            data-iori-state="connection-route"
            data-iori-route={state.routes[host.publicKey] ?? undefined}
          >
            {t(
              state.routes[host.publicKey] === "relay"
                ? "Connection: Relay"
                : "Connection: Direct",
            )}
          </p>
        )}
      <SectionSave
        t={t}
        busy={busy}
        dirty={dirty}
        action="save-relay"
        onDiscard={discard}
        onSave={() => void save()}
        error={error}
        state={status === "saved" ? "relay-saved" : undefined}
        message={
          status === "saved"
            ? t("Settings saved")
            : status === "url-required"
              ? t("Enter a Relay URL to use an access token.")
              : status === "disconnected"
                ? t(
                    "Could not save Relay settings. Reconnect to this Host and try again.",
                  )
                : status === "error"
                  ? t(
                      "Could not save Relay settings. Check the URL and token, then save again.",
                    )
                  : undefined
        }
      />
    </Section>
  );
}

function DefaultShellSettings({
  hostKey,
  t,
  onDefaultShellChange,
}: {
  hostKey: string;
  t: Translate;
  onDefaultShellChange: (hostKey: string) => void;
}) {
  const { data, failed, load, apply } = useSettingsRead(
    "terminal.list",
    hostKey,
    useCallback(async () => {
      const response = await connection.requestHost(
        hostKey,
        "terminal.list",
        {},
      );
      if (!response?.ok) return response;
      const { shells, defaultShell } = response.result;
      return { ok: true, result: { shells, defaultShell } };
    }, [hostKey]),
  );
  const shells = data?.shells ?? [];
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);

  const changeDefault = async (shellId: string) => {
    setSaving(true);
    setError(false);
    try {
      const response = await connection.requestHost(
        hostKey,
        "terminal.defaultShell.set",
        { shell: shellId },
      );
      if (!response?.ok) {
        setError(true);
        return;
      }
      apply({ shells, defaultShell: response.result.shell });
      onDefaultShellChange(hostKey);
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };

  const loading = !data && !failed;
  return (
    <div data-section-flush="" className="min-h-15 max-sm:min-h-22">
      {failed && (
        <LoadRecovery
          message={t("Could not load shells. Retry.")}
          retryLabel={t("Retry")}
          onRetry={() => void load()}
        />
      )}
      <FieldRow
        className="py-3.5"
        label={
          <label htmlFor="default-shell-select">{t("Default shell")}</label>
        }
        error={
          error ? (
            <ErrorMessage
              message={t(
                "Could not change the default shell. Choose it again to retry.",
              )}
            />
          ) : undefined
        }
      >
        <Select
          value={data?.defaultShell ?? ""}
          onValueChange={(value) => void changeDefault(value)}
          disabled={saving || !shells.length}
        >
          <SelectTrigger
            id="default-shell-select"
            aria-busy={loading}
            className="w-56 max-w-full max-sm:w-full"
            data-iori-action="default-shell-select"
          >
            <SelectValue
              placeholder={
                loading
                  ? t("Loading available shells")
                  : data && shells.length
                    ? t("Select a shell")
                    : undefined
              }
            />
          </SelectTrigger>
          <SelectContent>
            {shells.map((shell) => (
              <SelectItem
                key={shell.id}
                value={shell.id}
                data-iori-shell-id={shell.id}
              >
                {shell.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldRow>
      {data && !shells.length && (
        <AsyncState
          align="start"
          mode="empty"
          t={t}
          compact
          emptyIcon={<Terminal className="size-4" aria-hidden="true" />}
          emptyTitle={t("No available shells were found on this Host.")}
          errorTitle={t("Could not load shells. Retry.")}
          className="border-y-0 px-0"
        >
          {null}
        </AsyncState>
      )}
    </div>
  );
}

function removalDescription(t: Translate, removeSsh: boolean) {
  if (native.isProductWeb)
    return t(
      "Only this browser will disconnect from the Host and remove it from its list. Saved connection information stays in iori-web. Device registrations, data and programs on the Host stay unchanged. To use this Host again, connect with an invitation.",
    );
  const description = t(
    "This removes the Host from this device’s list and ends the connection. Saved connection information stays on this device. Device registrations, data and programs on the Host stay unchanged. To use this Host again, connect with an invitation.",
  );
  if (!removeSsh) return description;
  // Both translations start with disconnection and end with re-invitation.
  const sentences = description.split(/(?<=。)|(?<=\.) /);
  return [
    sentences[0],
    t(
      "The SSH destination for external editors will be removed. Other connection information and the Host’s device registrations, data, and programs will remain.",
    ),
    sentences.at(-1),
  ].join(description.includes("。") ? "" : " ");
}

export function ConnectionSettings({
  defaultEditorId,
  host,
  state,

  onDefaultShellChange,
  registerEditor,

  t,
}: {
  host: HostInfo;
  defaultEditorId?: string;
  state: ReturnType<typeof connection.getSnapshot>;

  onDefaultShellChange: (hostKey: string) => void;
  registerEditor: RegisterSettingsEditor;

  t: Translate;
}) {
  return (
    <>
      <Section data-iori-view="terminal-settings">
        <DefaultShellSettings
          hostKey={host.publicKey}
          t={t}
          onDefaultShellChange={onDefaultShellChange}
        />
      </Section>
      <HostDisplayNameSettings
        hostKey={host.publicKey}
        observed={state.observedHosts[host.publicKey]}
        connected={state.connectedHosts.includes(host.publicKey)}
        revoked={connection.isRevoked(host.publicKey)}
        t={t}
        registerEditor={settingsField(
          registerEditor,
          "Host display name",
          '[data-iori-view="host-display-name"]',
        )!}
      />
      <AddressSettings
        host={host}
        t={t}
        registerEditor={settingsField(
          registerEditor,
          "Address",
          '[data-iori-view="connection"]',
          "address",
        )!}
      />
      <RelaySettings
        host={host}
        state={state}
        t={t}
        registerEditor={settingsField(
          registerEditor,
          "Relay",
          '[data-iori-view="relay"]',
          "relay",
        )!}
      />
      {state.initial?.canSetupHost && (
        <LocalHostConnections
          hostKey={host.publicKey}
          connectionScope={host.connectionScope}
          t={t}
        />
      )}
      <ExternalEditorSshSettings
        host={host}
        localHostKey={state.localHostKey}
        defaultEditorId={defaultEditorId}
        registerEditor={settingsField(
          registerEditor,
          "External editor",
          "#external-editor-ssh",
        )!}
        t={t}
      />
    </>
  );
}

export function RemoveHost({
  host,
  onNestedBack,
  t,
  onLeave,
  onRemoved,
}: {
  host: HostInfo;
  onNestedBack: (close?: () => void) => void;
  t: Translate;
  onLeave: (action: () => void) => void;
  onRemoved: () => void;
}) {
  const [forgettingHost, setForgettingHost] = useState<HostInfo>();
  const editors = useExternalEditorStore();
  const destination =
    forgettingHost && editors.destinations.get(forgettingHost.publicKey);
  const [forgetBusy, setForgetBusy] = useState(false);
  const [forgetError, setForgetError] = useState(false);
  const closeDialog = useCallback(() => {
    if (!forgetBusy) setForgettingHost(undefined);
  }, [forgetBusy]);

  useEffect(() => {
    onNestedBack(forgettingHost ? closeDialog : undefined);
    return () => onNestedBack(undefined);
  }, [onNestedBack, forgettingHost, closeDialog]);

  return (
    <>
      <div className="mt-7 flex flex-wrap items-center gap-2 border-t border-border pt-4">
        <Button
          variant="outline"
          data-iori-action="host-forget"
          onClick={() => {
            setForgetError(false);
            onLeave(() => setForgettingHost(host));
          }}
        >
          {t("Remove from list")}
        </Button>
      </div>
      <Dialog
        open={Boolean(forgettingHost)}
        onOpenChange={(open) => !open && closeDialog()}
      >
        <DialogContent
          data-iori-view="host-forget-confirmation"
          closeDisabled={forgetBusy}
        >
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">
              {t("Remove “{name}” from the list?").replace(
                "{name}",
                () => forgettingHost?.hostName ?? "",
              )}
            </DialogTitle>
            <DialogDescription>
              {removalDescription(
                t,
                editors.enabled &&
                  destination?.status === "ready" &&
                  !!destination.value,
              )}
            </DialogDescription>
          </DialogHeader>
          {forgetError && (
            <ErrorMessage
              message={t("Could not remove this Host from the list. Retry.")}
            />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={forgetBusy}>
                {t("Cancel")}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              pending={forgetBusy}
              data-iori-action="host-forget-confirm"
              onClick={() => {
                if (!forgettingHost) return;
                setForgetBusy(true);
                setForgetError(false);
                void connection
                  .forgetHost(forgettingHost.publicKey)
                  .then(onRemoved)
                  .catch(() => setForgetError(true))
                  .finally(() => setForgetBusy(false));
              }}
            >
              {t("Remove from list")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
