import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { XIcon } from "lucide-react";
import { inviteQrSegments, type Invite } from "@iori/protocol";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "./components/ui/dialog.tsx";

function QrImage({
  url,
  modules,
  fullscreen,
}: {
  url: string;
  modules: number;
  fullscreen?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const header = element.parentElement?.querySelector<HTMLElement>(
        ".invitation-qr-dialog-header",
      );
      const available = fullscreen
        ? Math.min(
            window.innerWidth - 48,
            window.innerHeight - 48 - (header?.clientHeight ?? 0),
          )
        : element.clientWidth;
      setSize(Math.floor(available / modules) * modules);
    });
    observer.observe(fullscreen ? document.documentElement : element);
    if (fullscreen) {
      const header = element.parentElement?.querySelector<HTMLElement>(
        ".invitation-qr-dialog-header",
      );
      if (header) observer.observe(header);
    }
    return () => observer.disconnect();
  }, [fullscreen, modules]);
  return (
    <div
      ref={container}
      className={
        fullscreen
          ? "invitation-qr-dialog-area flex items-center justify-center"
          : "w-full min-w-0"
      }
    >
      {size > 0 && (
        <img
          className="block [image-rendering:pixelated]"
          src={url}
          alt=""
          width={size}
          height={size}
        />
      )}
    </div>
  );
}

export function InviteQr({
  invite,
  caption,
  isUrl = false,
  t,
  onNestedBack,
}: {
  invite: Invite | string;
  caption?: string;
  isUrl?: boolean;
  t: (key: string) => string;
  onNestedBack: (close?: () => void) => void;
}) {
  const [qr, setQr] = useState<{
    invite: Invite | string;
    image?: { url: string; modules: number };
  }>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    onNestedBack(() => setOpen(false));
    return () => onNestedBack(undefined);
  }, [onNestedBack, open]);
  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(async () => {
        const segments =
          typeof invite === "string" ? invite : inviteQrSegments(invite);
        const modules =
          QRCode.create(segments, { errorCorrectionLevel: "M" }).modules.size +
          8;
        const url = await QRCode.toDataURL(segments, {
          scale: 1,
          margin: 4,
          errorCorrectionLevel: "M",
        });
        if (active) setQr({ invite, image: { url, modules } });
      })
      .catch(() => {
        if (active) {
          setOpen(false);
          setQr({ invite });
        }
      });
    return () => {
      active = false;
    };
  }, [invite]);
  if (qr?.invite !== invite) return null;
  if (!qr.image)
    return (
      <p
        role="status"
        className="m-0 text-sm leading-relaxed text-muted-foreground"
      >
        {t(
          isUrl
            ? "Could not create the QR code. Copy the URL below."
            : "Could not create the QR code. Copy the invitation code below.",
        )}
      </p>
    );
  const label = t(
    isUrl
      ? "Enlarge URL QR code"
      : typeof invite === "string"
        ? "Enlarge browser invitation QR code"
        : "Enlarge Host invitation QR code",
  );
  return (
    <>
      {caption && (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {caption}
        </p>
      )}
      <button
        type="button"
        className="block w-[min(22.5rem,100%)] min-w-0 cursor-pointer border-0 bg-transparent p-0"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <QrImage {...qr.image} />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="z-[61] flex max-h-[calc(100dvh-3rem)] w-max max-w-[calc(100vw-3rem)] flex-col items-center gap-0 overflow-visible rounded-none border-0 bg-white p-0 shadow-none sm:max-w-[calc(100vw-3rem)]"
          showCloseButton={false}
          aria-describedby={undefined}
          onClick={(event) => {
            if (
              event.target === event.currentTarget ||
              (event.target as HTMLElement).classList.contains(
                "invitation-qr-dialog-area",
              )
            )
              setOpen(false);
          }}
        >
          <DialogTitle className="sr-only">
            {t(isUrl ? "URL" : "Invitation")}
          </DialogTitle>
          <div className="invitation-qr-dialog-header flex-[0_0_2.5rem] self-stretch" />
          <DialogClose asChild>
            <Button
              variant="ghost"
              className="absolute top-2 right-2 text-[#171717] hover:bg-neutral-200 hover:text-[#171717]"
              size="icon-sm"
              aria-label={t("Close")}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </DialogClose>
          <QrImage {...qr.image} fullscreen />
        </DialogContent>
      </Dialog>
    </>
  );
}
