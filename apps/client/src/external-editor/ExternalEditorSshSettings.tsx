import { useEffect, useState } from "react";
import { AsyncState } from "../components/AsyncState.tsx";
import {
  LoadRecovery,
  useSettingsSnapshot,
  saveOnEnter,
  SectionSave,
  SettingsSection as Section,
} from "../components/page-layout.tsx";
import type { HostInfo } from "../native.ts";

import type { RegisterSettingsEditor } from "../settings-save.ts";
import {
  useSaveableSettingsEditor,
  type Translate,
} from "../settings/shared.tsx";
import type { ExternalEditor } from "./types.ts";
import { resolveExternalEditorEntry } from "./selection.ts";
import {
  normalizeInstallerSshDestination,
  validateSshDestination,
} from "./ssh-destination.ts";
import { ExtensionHint, SshDestinationField } from "./SshDestinationField.tsx";
import { externalEditorStore, useExternalEditorStore } from "./store.ts";

export function ExternalEditorSshSettings({
  host,
  localHostKey,
  defaultEditorId,
  registerEditor,
  t,
}: {
  host: HostInfo;
  localHostKey?: string;
  defaultEditorId?: string;
  registerEditor: RegisterSettingsEditor;
  t: Translate;
}) {
  const state = useExternalEditorStore();
  const hostKey = host.publicKey;
  const visible = state.enabled && localHostKey !== hostKey;
  useEffect(() => {
    if (visible) void externalEditorStore.loadHostSshDestination(hostKey, true);
  }, [visible, hostKey]);
  const destination = state.destinations.get(hostKey);
  const saved = useSettingsSnapshot(
    "sshDestination",
    hostKey,
    destination?.status === "ready" ? destination : undefined,
  );
  if (!visible) return null;
  const retry = () => void externalEditorStore.loadHostSshDestination(hostKey);
  const editor = resolveExternalEditorEntry({
    ...state,
    mode: "ssh",
    defaultEditorId,
    hasSavedSshDestination: false,
  }).primary.editor;
  return (
    <Section
      title={t("External editor")}
      id="external-editor-ssh"
      className="[&>.section-body]:min-h-40"
      tabIndex={-1}
    >
      <AsyncState
        compact
        mode={saved ? "ready" : (destination?.status ?? "loading")}
        skeletonRows={2}
        t={t}
        emptyTitle=""
        errorTitle={t("Could not load the SSH destination.")}
        onRetry={retry}
      >
        {destination?.status === "error" && (
          <LoadRecovery
            message={t("Could not load the SSH destination.")}
            retryLabel={t("Retry")}
            onRetry={retry}
          />
        )}
        {saved && (
          <DestinationEditor
            key={hostKey}
            saved={saved.value ?? ""}
            host={host}
            registerEditor={registerEditor}
            t={t}
            editor={editor}
          />
        )}
      </AsyncState>
    </Section>
  );
}

function DestinationEditor({
  saved,
  host,
  registerEditor,
  t,
  editor,
}: {
  saved: string;
  host: HostInfo;
  registerEditor: RegisterSettingsEditor;
  t: Translate;
  editor?: ExternalEditor;
}) {
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<"saved" | "error">();
  const value = draft ?? saved;
  const parsed = validateSshDestination(value);
  const valid = parsed === "empty" || typeof parsed !== "string";
  const dirty = value.trim() !== saved;
  const change = (next?: string) => {
    setDraft(next);
    setResult(undefined);
  };
  async function save() {
    if (busy || !valid) return false;
    if (!dirty) return true;
    setBusy(true);
    setResult(undefined);
    const ok = await externalEditorStore.saveHostSshDestination(
      host.publicKey,
      value.trim() || null,
    );
    setBusy(false);
    if (ok) setDraft(undefined);
    setResult(ok ? "saved" : "error");
    return ok;
  }
  useSaveableSettingsEditor(
    dirty,
    () => dirty,
    registerEditor,
    () => change(),
    save,
  );
  return (
    <>
      <div
        className="grid gap-2"
        onKeyDown={(event) => saveOnEnter(event, () => void save())}
      >
        <SshDestinationField
          t={t}
          value={value}
          onChange={change}
          installerDestination={normalizeInstallerSshDestination(
            host.sshDestination,
          )}
          disabled={busy}
          clearable
        />
        <ExtensionHint editor={editor} t={t} />
      </div>
      <SectionSave
        t={t}
        dirty={dirty}
        busy={busy}
        disabled={!valid}
        error={result === "error"}
        message={
          result === "saved"
            ? t("Settings saved")
            : result === "error"
              ? t("Could not save the SSH destination. Try again.")
              : undefined
        }
        onDiscard={() => change()}
        onSave={() => void save()}
      />
    </>
  );
}
