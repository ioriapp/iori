import { ItemButton } from "./components/ui/item-button.tsx";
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
  t,
  onNestedBack,
}: {
  invite: Invite | string;
  caption?: string;
  t: (key: string) => string;
  onNestedBack: (close?: () => void) => void;
}) {
  const [qr, setQr] = useState<{
    invite: Invite | string;
    image?: { url: string; modules: number };
  }>();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Reveal the code in scrolled settings without moving focus from the invitation action.
    if (qr?.invite === invite && qr.image)
      trigger.current?.scrollIntoView({ block: "nearest" });
  }, [qr, invite]);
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
  const image = qr?.invite === invite ? qr.image : undefined;
  if (qr?.invite === invite && !image)
    return (
      <p
        role="status"
        className="m-0 text-sm leading-relaxed text-muted-foreground"
      >
        {t("Could not create the QR code. Copy the invitation code below.")}
      </p>
    );
  const label = t(
    typeof invite === "string"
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
      <ItemButton
        kind="inline"
        ref={trigger}
        className="grid aspect-square w-90 max-w-full place-items-center p-0 [&_img]:mx-auto"
        disabled={!image}
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        {image && <QrImage {...image} />}
      </ItemButton>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          // eslint-disable-next-line shadcn/no-restyle -- Keep the QR quiet zone white in both themes.
          className="z-61 flex max-h-[calc(100dvh-3rem)] w-max max-w-[calc(100vw-3rem)] flex-col items-center gap-0 overflow-visible rounded-none border-0 bg-qr-paper p-0 shadow-none sm:max-w-[calc(100vw-3rem)]"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus({ preventScroll: true });
          }}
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
          <DialogTitle className="sr-only">{t("Invitation")}</DialogTitle>
          <div className="invitation-qr-dialog-header h-10 shrink-0 self-stretch" />
          <DialogClose asChild>
            <Button
              variant="ghost"
              // eslint-disable-next-line shadcn/no-restyle -- Use fixed contrast on the white QR background.
              className="absolute top-2 right-2 text-qr-ink hover:bg-qr-hover hover:text-qr-ink"
              size="icon"
              aria-label={t("Close")}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </DialogClose>
          {image && <QrImage {...image} fullscreen />}
        </DialogContent>
      </Dialog>
    </>
  );
}
