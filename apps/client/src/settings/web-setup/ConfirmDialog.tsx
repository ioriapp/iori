import { useRef, useState } from "react";
import { Warning } from "../../components/flow/Notice.tsx";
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

export type Confirmation = "uninstall" | WebSetupBrowser;

export function ConfirmDialog({
  confirm,
  url,
  localName,
  t,
  dates,
  busy,
  error,
  onClose,
  restoreFocus,
  onSubmit,
}: {
  confirm: Confirmation;
  url?: string;
  localName: string;
  t: Translate;
  dates: Intl.DateTimeFormat;
  busy: boolean;
  error?: string;
  onClose: () => void;
  restoreFocus: () => void;
  onSubmit: (confirm: Confirmation, deleteData: boolean) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const [deleteData, setDeleteData] = useState(false);
  const revoke = typeof confirm === "object" ? confirm : undefined;
  const uninstall = confirm === "uninstall";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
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
              : t("Uninstall the WebUI?")}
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
                : "Browsers will lose access to this WebUI.",
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="wrap-anywhere">
          {!revoke && (
            <div className="grid gap-1">
              <span>{localName}</span>
              <span>{url}</span>
            </div>
          )}
          {uninstall && (
            <>
              {
                <p>
                  {t(
                    "The Host, manually installed WebUI, linger and other forwarding settings won’t change.",
                  )}
                </p>
              }
              <Option
                disabled={busy}
                label={t("Also delete WebUI data")}
                checked={deleteData}
                onChange={setDeleteData}
              />
            </>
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
            variant="destructive"
            pending={busy}
            disabled={busy}
            onClick={() => onSubmit(confirm, deleteData)}
          >
            {t(revoke ? "Revoke registration" : "Uninstall")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
