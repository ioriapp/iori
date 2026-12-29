import {
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { XIcon } from "lucide-react";
import type { Invite } from "@iori/protocol";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog.tsx";
import { Spinner } from "./components/ui/spinner.tsx";
import { useWebBack } from "./hooks/use-web-back.ts";
import type { Translate } from "./settings/shared.tsx";
import {
  scanWebQrInvitation,
  type WebQrResult,
  type WebQrStatus,
} from "./web-qr-scanner.ts";

// The registered app already manages dialog history. Before registration
// the scanner is the only layer, and Back should return to the form.
function RegistrationBack({ setOpen }: { setOpen: (open: boolean) => void }) {
  const back = useRef(() => {
    setOpen(false);
    return true;
  });
  useWebBack(true, false, false, back);
  return null;
}

type Props = {
  children: ReactElement;
  t: Translate;
} & (
  | { mode?: "host"; onInvite: (value: string, invite: Invite) => void }
  | {
      mode: "browser";
      onCode: (code: string) => void;
      focusDeviceName: () => void;
    }
);

export function WebQrScannerDialog(props: Props) {
  const { children, t, mode } = props;
  const [open, setOpen] = useState(false);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<"starting" | WebQrStatus>("starting");
  const [error, setError] = useState<string>();
  const scanned = useRef(false);
  const accept = useEffectEvent((result: WebQrResult) => {
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setOpen(false);
    if (props.mode === "browser" && "code" in result) {
      scanned.current = true;
      props.onCode(result.code);
    } else if (props.mode !== "browser" && "invite" in result) {
      props.onInvite(result.value, result.invite);
    }
  });
  const start = () => {
    scanned.current = false;
    setStatus("starting");
    setError(undefined);
  };

  useLayoutEffect(() => {
    if (!open || !video) return;
    const controller = new AbortController();
    const { signal } = controller;
    const close = () => {
      controller.abort();
      setOpen(false);
    };
    const closeIfHidden = () => {
      if (document.hidden) close();
    };
    document.addEventListener("visibilitychange", closeIfHidden, { signal });
    window.addEventListener("pagehide", close, { signal });
    if (document.hidden) return closeIfHidden();
    void scanWebQrInvitation(video, signal, setStatus, mode).then((result) => {
      if (!signal.aborted && result) accept(result);
    });
    return () => controller.abort();
  }, [open, video, mode]);

  const instruction =
    mode === "browser"
      ? "Scan the browser invitation QR code with your camera."
      : "Scan the Host’s QR code with your camera.";
  const warnings = {
    starting: undefined,
    scanning: undefined,
    invalid:
      mode === "browser"
        ? instruction
        : "Scan an iori Host invitation QR code. Choose Cancel to paste the invitation code instead.",
    "other-origin": "Scan a browser invitation QR code for this iori-web.",
  };
  const warning = error ?? warnings[status];
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) start();
        setOpen(next);
      }}
    >
      {mode === "browser" && <RegistrationBack setOpen={setOpen} />}
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent
        data-iori-view="web-qr-scanner"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (props.mode !== "browser" || !scanned.current) return;
          event.preventDefault();
          props.focusDeviceName();
        }}
        frame="work"
      >
        <DialogHeader>
          <DialogTitle>{t("Scan QR code")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid-rows-[minmax(3lh,auto)_minmax(0,1fr)]">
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
              t(instruction)
            )}
          </DialogDescription>
          <div className="min-h-0 rounded-md bg-muted">
            {!error && (
              <video
                ref={setVideo}
                autoPlay
                muted
                playsInline
                className="size-full rounded-md object-contain"
              />
            )}
          </div>
        </DialogBody>
        <DialogFooter className="flex-row justify-end">
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t(error ? "Close" : "Cancel")}
            </Button>
          </DialogClose>
          {error && (
            <Button type="button" onClick={start}>
              {t("Retry")}
            </Button>
          )}
        </DialogFooter>
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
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
