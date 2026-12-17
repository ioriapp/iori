import {
  useEffectEvent,
  useLayoutEffect,
  useState,
  type ReactElement,
} from "react";
import { XIcon } from "lucide-react";
import type { Invite } from "@iori/protocol";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog.tsx";
import { Spinner } from "./components/ui/spinner.tsx";
import type { Translate } from "./settings/shared.tsx";
import { scanWebQrInvitation } from "./web-qr-scanner.ts";

export function WebQrScannerDialog({
  children,
  t,
  onInvite,
}: {
  children: ReactElement;
  t: Translate;
  onInvite: (value: string, invite: Invite) => void;
}) {
  const [open, setOpen] = useState(false);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<"starting" | "scanning" | "invalid">(
    "starting",
  );
  const [error, setError] = useState<string>();
  const accept = useEffectEvent(onInvite);

  useLayoutEffect(() => {
    if (!open || !video) return;
    const controller = new AbortController();
    const { signal } = controller;
    const closeIfHidden = () => {
      if (document.hidden) {
        controller.abort();
        setOpen(false);
      }
    };
    document.addEventListener("visibilitychange", closeIfHidden, { signal });
    if (document.hidden) return closeIfHidden();
    void scanWebQrInvitation(video, signal, setStatus).then((result) => {
      if (signal.aborted || !result) return;
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setOpen(false);
      accept(result.value, result.invite);
    });
    return () => controller.abort();
  }, [open, video]);

  const warning =
    error ??
    (status === "invalid"
      ? "Scan an iori Host invitation QR code. Choose Cancel to paste the invitation code instead."
      : undefined);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setStatus("starting");
          setError(undefined);
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        data-iori-view="web-qr-scanner"
        showCloseButton={false}
        className={error ? undefined : "grid-rows-[auto_minmax(0,1fr)_auto]"}
      >
        <DialogHeader>
          <DialogTitle>{t("Scan QR code")}</DialogTitle>
          <DialogDescription
            className={warning ? "text-status-failed-text" : undefined}
            role={warning ? "alert" : "status"}
          >
            {warning ? (
              t(warning)
            ) : status === "starting" ? (
              <span className="inline-flex items-center gap-2">
                <Spinner aria-hidden="true" />
                {t("Starting camera")}
              </span>
            ) : (
              t("Scan the Host’s QR code with your camera.")
            )}
          </DialogDescription>
        </DialogHeader>
        {!error && (
          <video
            ref={setVideo}
            autoPlay
            muted
            playsInline
            className="aspect-square max-h-full min-h-0 w-full min-w-0 rounded-md bg-muted object-contain"
          />
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t(error ? "Close" : "Cancel")}
            </Button>
          </DialogClose>
        </DialogFooter>
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute top-3 right-3"
            aria-label={t("Close")}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
