import { type ComponentProps, useRef, useState } from "react";
import { Status, Warning } from "../../components/flow/Notice.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import type { WebSetupBrowser } from "../../native.ts";
import { ErrorMessage, type Translate } from "../shared.tsx";
import { BrowserDates } from "./BrowserList.tsx";
import { Option } from "./Fields.tsx";
import type { Entry } from "./actions.ts";

export type Confirmation = "update" | "uninstall" | "remove" | WebSetupBrowser;

export function ConfirmDialog({
  confirm,
  entry,
  localName,
  t,
  dates,
  busy,
  progress,
  error,
  onClose,
  onSubmit,
}: {
  confirm: Confirmation;
  entry: Entry;
  localName: string;
  t: Translate;
  dates: Intl.DateTimeFormat;
  busy: boolean;
  progress?: string;
  error?: string;
  onClose: () => void;
  onSubmit: (confirm: Confirmation, deleteData: boolean) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [deleteData, setDeleteData] = useState(false);
  const revoke = typeof confirm === "object" ? confirm : undefined;
  const uninstall = confirm === "uninstall";
  const remove = confirm === "remove";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <ConfirmationContent
        confirm={confirm}
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">
            {revoke
              ? t("Revoke the registration for “{name}”?").replace(
                  "{name}",
                  () => revoke.name,
                )
              : t(
                  remove
                    ? "Remove from list"
                    : uninstall
                      ? "Uninstall the WebUI?"
                      : "Update the WebUI?",
                )}
          </DialogTitle>
          <DialogDescription>
            {revoke && (
              <>
                <span className="mb-2 block">
                  <BrowserDates browser={revoke} dates={dates} t={t} />
                </span>
                <span className="block">
                  {t(
                    "All browsers and Home Screen apps using this registration will disconnect.",
                  )}
                </span>
              </>
            )}
            {t(
              revoke
                ? "The browser will disconnect immediately and stop receiving push notifications. Any unused invitations it issued will become invalid. To use iori in that browser again, register it with a new invitation."
                : remove
                  ? "This only removes the WebUI from this PC’s list. It won’t stop or uninstall the WebUI."
                  : uninstall
                    ? "Browsers will lose access to this WebUI."
                    : "Browsers will disconnect during the update. Reconnect and reload the page after the update.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="wrap-anywhere">
          {!revoke && (
            <div className="grid gap-1">
              <span>{entry.target.sshDestination ?? localName}</span>
              <span>{entry.status?.publicUrl ?? entry.target.publicUrl}</span>
            </div>
          )}
          {uninstall && (
            <>
              {entry.env && (
                <p>
                  {t(
                    "The Host, manually installed WebUI, linger and other forwarding settings won’t change.",
                  )}
                </p>
              )}
              <Option
                disabled={busy}
                label={t("Also delete WebUI data")}
                checked={deleteData}
                onChange={setDeleteData}
              />
            </>
          )}
          {confirm === "update" && (
            <div className="min-h-lh text-sm">
              {progress && <Status>{t(progress)}</Status>}
            </div>
          )}
          <ErrorMessage message={error} />
        </DialogBody>
        {deleteData && (
          <Warning>
            {t(
              "All WebUI registrations, keys, settings and drafts will be permanently deleted.",
            )}
          </Warning>
        )}
        <DialogFooter className={uninstall ? "pt-2" : undefined}>
          <Button
            ref={cancel}
            variant="outline"
            disabled={busy}
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            variant={confirm === "update" ? "default" : "destructive"}
            pending={busy}
            disabled={busy}
            onClick={() => onSubmit(confirm, deleteData)}
          >
            {t(
              revoke
                ? "Revoke registration"
                : remove
                  ? "Remove from list"
                  : uninstall
                    ? "Uninstall"
                    : "webSetup.update",
            )}
          </Button>
        </DialogFooter>
      </ConfirmationContent>
    </Dialog>
  );
}

function ConfirmationContent({
  confirm,
  ...props
}: Omit<ComponentProps<typeof DialogContent>, "frame"> & {
  confirm: Confirmation;
}) {
  if (confirm === "uninstall") return <DialogContent {...props} frame="work" />;
  if (confirm === "update")
    return <DialogContent {...props} frame="work-compact" />;
  return <DialogContent {...props} frame="confirm" />;
}
