import { useLayoutEffect, useRef, useState } from "react";
import { AsyncState } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { ErrorMessage, type Translate } from "../settings/shared.tsx";
import type { EditorDialogState } from "./controller.ts";
import { EditorListState } from "./EditorListState.tsx";
import { availableEditorsForMode } from "./selection.ts";
import { validateSshDestination } from "./ssh-destination.ts";
import { ExtensionHint, SshDestinationField } from "./SshDestinationField.tsx";
import {
  externalEditorStore as store,
  useExternalEditorStore,
} from "./store.ts";

type Props = {
  t: Translate;
  onDefaultEditorChange: (editorId: string) => Promise<boolean | void> | void;
};

function failureMessage(
  t: Translate,
  failure: NonNullable<EditorDialogState["failure"]>,
) {
  const { kind, editor, code } = failure;
  if (kind === "destination")
    return t("Could not save the SSH destination. Try again.");
  if (kind === "preference") return t("Could not save settings. Retry saving.");
  if (kind === "saved")
    return t(
      "The SSH destination was saved, but {editor} could not be started.",
    ).replace("{editor}", editor);
  if (code === "target_not_found")
    return t("The file or folder was not found.");
  if (code === "permission_denied")
    return t("You do not have permission to complete this operation.");
  if (code === "editor_not_found")
    return t("{editor} was not found.").replace("{editor}", editor);
  if (code === "launch_failed")
    return t("Could not start {editor}.").replace("{editor}", editor);
  return t("Could not open in {editor}.").replace("{editor}", editor);
}

export function ExternalEditorDialog(props: Props) {
  const { dialog } = useExternalEditorStore();
  return dialog ? (
    <OpenDialog key={dialog.id} dialog={dialog} {...props} />
  ) : null;
}

function OpenDialog({
  dialog,
  t,
  onDefaultEditorChange,
}: Props & { dialog: EditorDialogState }) {
  const { target, installerDestination, failure } = dialog;
  const { hostKey, mode } = target;
  const { editors, editorsStatus, destinations } = useExternalEditorStore();
  const selection = dialog.selectedId;
  const [makeDefault, setMakeDefault] = useState(false);
  const [draft, setDraft] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const busy = submitting || !!dialog.waitingForSave;
  const locked = submitting && !dialog.waitingForSave;
  const choices = availableEditorsForMode(editors, mode);
  const editor =
    choices.find(({ id }) => id === selection) ??
    (choices.length === 1 ? choices[0] : undefined);
  const ready = editorsStatus === "ready" && choices.length > 0;
  const ssh = mode === "ssh";
  const destination = destinations.get(hostKey);
  const saved = destination?.status === "ready" ? destination.value : null;
  const editDestination = ssh && destination?.status === "ready" && !saved;
  const value = draft ?? installerDestination ?? "";
  const valid =
    !editDestination || typeof validateSshDestination(value) !== "string";
  const preferenceOnly = failure?.kind === "preference";
  const canSubmit =
    ready && editor && valid && (!ssh || destination?.status === "ready");
  const retry = !!failure;
  const notice = useRef<HTMLDivElement>(null);
  const warnUnsaved =
    !preferenceOnly && ready && !dialog.waitingForSave && target.unsavedInFiles;
  useLayoutEffect(() => {
    if (failure || warnUnsaved)
      notice.current?.scrollIntoView({ block: "nearest" });
  }, [failure, warnUnsaved]);
  const showSettings =
    failure &&
    (failure.kind === "preference" ||
      (failure.kind !== "destination" &&
        (!failure.code ||
          failure.code === "editor_not_found" ||
          failure.code === "editor_ssh_unsupported" ||
          failure.code === "launch_failed")));
  const submit = async () => {
    if (busy || !editor || !canSubmit) return;
    setSubmitting(true);
    try {
      if (preferenceOnly) {
        await store.saveDefault(dialog, editor, onDefaultEditorChange);
      } else {
        await store.launch(dialog, editor, {
          destination: editDestination ? value : undefined,
          setDefault: makeDefault ? onDefaultEditorChange : undefined,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };
  const settings = () =>
    store.openSettings({ section: "general", focus: "external-editor" });
  const sshSettings = () =>
    store.openSettings({
      section: "connection",
      hostKey,
      focus: "external-editor-ssh",
    });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) store.closeDialog();
      }}
    >
      <DialogContent
        className="dialog-top [--dialog-min-height:20rem] overflow-hidden sm:max-w-lg"
        showCloseButton={!locked}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (
            dialog.returnFocus?.isConnected &&
            document.activeElement === document.body
          )
            dialog.returnFocus.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if (event.isComposing || locked) event.preventDefault();
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.defaultPrevented &&
            !event.nativeEvent.isComposing &&
            event.target instanceof HTMLInputElement
          ) {
            event.preventDefault();
            void submit();
          }
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("Open in External Editor")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid-cols-[minmax(0,1fr)] auto-rows-max pb-2 [overflow-wrap:anywhere]">
          <DialogDescription>
            <span className="block">{target.hostLabel}</span>
            <span className="block font-mono text-xs">{target.path}</span>
          </DialogDescription>
          <EditorListState
            t={t}
            status={editorsStatus}
            empty={!choices.length}
            ssh={ssh}
          >
            {!preferenceOnly && (
              <>
                <fieldset className="grid min-w-0 gap-2" disabled={busy}>
                  <legend className="mb-2 text-sm font-medium">
                    {t("Editor")}
                  </legend>
                  {choices.map((choice) => (
                    <label
                      key={choice.id}
                      className="flex min-w-0 items-start gap-2"
                    >
                      <input
                        type="radio"
                        name="external-editor"
                        value={choice.id}
                        className="mt-0.5 size-4 shrink-0 accent-primary scheme-light dark:scheme-dark"
                        checked={choice.id === editor?.id}
                        onChange={() => store.selectEditor(choice.id)}
                      />
                      <span className="min-w-0">
                        {choice.name}
                        {choice.showPath && (
                          <span className="block font-mono text-xs text-muted-foreground">
                            {choice.path}
                          </span>
                        )}
                      </span>
                    </label>
                  ))}
                </fieldset>
                {(mode === "local" || editor?.supportsRemoteSsh) && (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      disabled={busy}
                      checked={makeDefault}
                      onCheckedChange={(checked) =>
                        setMakeDefault(checked === true)
                      }
                    />
                    {t("Set as Default")}
                  </label>
                )}
                {ssh && (
                  <AsyncState
                    t={t}
                    compact
                    mode={destination?.status ?? "loading"}
                    emptyTitle=""
                    errorTitle={t("Could not load the SSH destination.")}
                    onRetry={() => void store.loadHostSshDestination(hostKey)}
                  >
                    {editDestination && (
                      <SshDestinationField
                        t={t}
                        value={value}
                        installerDestination={installerDestination}
                        onChange={setDraft}
                        disabled={busy}
                      />
                    )}
                    <ExtensionHint editor={editor} t={t} />
                  </AsyncState>
                )}
              </>
            )}
          </EditorListState>
          {(failure || warnUnsaved) && (
            <div ref={notice} className="grid gap-2">
              {failure && <ErrorMessage message={failureMessage(t, failure)} />}
              {failure && ssh && !preferenceOnly && (
                <Button
                  className="justify-self-start"
                  variant="outline"
                  disabled={busy}
                  onClick={sshSettings}
                >
                  {t("Change SSH destination…")}
                </Button>
              )}
              {warnUnsaved && (
                <p role="status" className="text-xs text-status-waiting-text">
                  {t(
                    "Unsaved changes in Files won’t appear in {editor}.",
                  ).replace("{editor}", editor?.name ?? t("External editor"))}
                </p>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter className="shrink-0 flex-wrap">
          {(showSettings || (ssh && destination?.status === "error")) && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={
                ssh && destination?.status === "error" ? sshSettings : settings
              }
            >
              {t("Open Settings")}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={locked}
            onClick={store.closeDialog}
          >
            {!ready || preferenceOnly ? t("Close") : t("Cancel")}
          </Button>
          {ready && (!ssh || destination?.status === "ready") && (
            <Button
              disabled={!canSubmit}
              pending={busy}
              onClick={() => void submit()}
            >
              {retry
                ? t("Retry")
                : editDestination
                  ? t("Save destination and open")
                  : t("Open")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
