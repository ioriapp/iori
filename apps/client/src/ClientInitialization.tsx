import { useRef, useState } from "react";
import { native } from "./native.ts";
import { ErrorMessage } from "./Settings.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";

export function ClientInitialization({
  error,
  t,
  onRetry,
  onReset,
}: {
  error?: string;
  t: (key: string) => string;
  onRetry: () => Promise<void>;
  onReset: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  const [resetError, setResetError] = useState(false);
  const [resetting, setResetting] = useState(false);
  const resetButton = useRef<HTMLButtonElement>(null);
  const canReset =
    !native.isProductWeb &&
    (error === "Cannot read iori's key from the system keyring." ||
      error === "Cannot read iori's key on this device." ||
      error === "Cannot read iori's key from the macOS Keychain.");
  async function reset() {
    setResetting(true);
    setResetError(false);
    try {
      await native.resetRegistration();
      setConfirm(false);
      await onReset();
    } catch {
      setResetError(true);
    } finally {
      setResetting(false);
    }
  }
  return (
    <main
      className="onboarding-screen grid h-full w-full place-items-center overflow-auto p-6 max-[700px]:items-start max-[700px]:p-4.5 in-[.has-window-chrome]:pt-(--window-caption-height)"
      data-iori-view="initializing"
    >
      <section className="grid w-full max-w-[32.5rem] gap-4 py-6 max-[700px]:my-auto max-[700px]:py-4">
        <span className="w-fit font-heading text-lg font-semibold tracking-tight text-foreground">
          iori
        </span>
        {error ? (
          <ErrorMessage
            message={t(
              native.isProductWeb
                ? "Could not load data from iori-web. Check your connection and try again."
                : error,
            )}
          />
        ) : (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            {t("Loading")}
          </p>
        )}
        {canReset && (
          <p className="m-0 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
            {t(
              "To use iori on this device again, reset its registration. You will need to register with each Host again from its invitation.",
            )}
          </p>
        )}
        {error && (
          <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-11 [@media(pointer:coarse)]:[&>button]:min-h-11">
            <Button
              onClick={() => void onRetry()}
              data-iori-action="retry-initial"
            >
              {t("Retry")}
            </Button>
            {canReset && (
              <Button
                ref={resetButton}
                variant="destructive"
                onClick={() => {
                  setResetError(false);
                  setConfirm(true);
                }}
                data-iori-action="reset-registration"
              >
                {t("Reset registration…")}
              </Button>
            )}
          </div>
        )}
      </section>
      <Dialog
        open={confirm}
        onOpenChange={(open) => {
          if (!resetting) setConfirm(open);
        }}
      >
        <DialogContent
          className="[&_[data-iori-state=error]]:text-pretty [&_[data-iori-state=error]]:[word-break:auto-phrase] [&_[data-slot=dialog-description]]:text-pretty [&_[data-slot=dialog-description]]:[word-break:auto-phrase]"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            resetButton.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("Reset this device's registration?")}</DialogTitle>
            <DialogDescription>
              {t(
                "This deletes the list of Hosts and the settings saved on this device. To connect to a Host, register again from its invitation.",
              )}
            </DialogDescription>
          </DialogHeader>
          <div
            className={resetError ? undefined : "invisible"}
            aria-hidden={!resetError}
          >
            <ErrorMessage
              message={t(
                "Could not reset this device's registration. Reset it again.",
              )}
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={resetting}
              onClick={() => setConfirm(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              pending={resetting}
              onClick={() => void reset()}
              data-iori-action="confirm-reset-registration"
            >
              {t("Reset")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
