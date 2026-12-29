import type {
  TerminalPendingNotificationKind,
  TerminalPendingNotificationsState,
} from "@iori/protocol";
import { useCallback, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { connection } from "../connection.ts";

const labels: Record<TerminalPendingNotificationKind, string> = {
  report: "Report",
  question: "Question",
  no_report: "Waiting for report",
  failed: "Failed",
  unresponsive: "Not responding",
  check: "Check",
  no_candidate: "No candidate",
  resume: "Resume",
  answer: "Answer",
  request: "Additional request",
  revise: "Revise",
  background_wake: "Check",
};

export function PendingNotificationsDialog({
  hostKey,
  terminalId,
  notifications: { items, canSendNow },
  connected,
  onOpenBoard,
  t,
}: {
  hostKey: string;
  terminalId: string;
  notifications: TerminalPendingNotificationsState;
  connected: boolean;
  onOpenBoard?: () => void;
  t: (key: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);

  const sendButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button)
        closeButton.current?.focus({ preventScroll: true });
    };
  }, []);

  async function sendNow() {
    setFailed(false);
    setSending(true);
    try {
      const response = await connection.requestHost(
        hostKey,
        "terminal.notifications.send",
        { terminalId },
      );
      if (
        response?.ok &&
        (response.result.sent || response.result.remaining === 0)
      )
        setOpen(false);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setFailed(false);
          previousFocus.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
        }
        setOpen(next);
      }}
    >
      <div
        role="status"
        data-iori-state="pending-notifications"
        className="absolute top-2 right-2 z-(--z-sticky) flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-md border border-border bg-popover py-0.5 pr-0.5 pl-3 text-xs text-popover-foreground shadow-md"
      >
        <span className="min-w-0 flex-1 truncate">
          {t(
            items.length === 1
              ? "{count} pending notification"
              : "{count} pending notifications",
          ).replace("{count}", String(items.length))}
        </span>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            data-iori-action="pending-notifications-details"
            onMouseDown={(event) => event.preventDefault()}
          >
            {t("Details")}
          </Button>
        </DialogTrigger>
      </div>
      <DialogContent
        frame="work-compact"
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          closeButton.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          previousFocus.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader className="pr-0">
          <DialogTitle>{t("Pending notifications")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="min-w-0 grid-cols-1">
          <ul className="divide-y divide-border-subtle">
            {items.map(({ id, kind, roleName, title }) => (
              <li
                key={id}
                className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0 wrap-anywhere"
              >
                <Badge variant="outline">{t(labels[kind])}</Badge>
                {roleName && <span className="font-medium">{roleName}</span>}
                {title && <span>{title}</span>}
              </li>
            ))}
          </ul>
        </DialogBody>
        {failed && (
          <p role="alert" className="text-status-failed-text">
            {t("Could not send.")}
          </p>
        )}
        <p className="min-h-4 text-xs text-status-waiting-text">
          {canSendNow && t("Unsent input will be sent too.")}
        </p>
        <DialogFooter>
          {onOpenBoard && (
            <Button
              variant="outline"
              className="md:mr-auto"
              onClick={() => {
                previousFocus.current = null;
                setOpen(false);
                onOpenBoard();
              }}
            >
              {t("Open Board")}
            </Button>
          )}
          <DialogClose asChild>
            <Button ref={closeButton} variant="outline">
              {t("Close")}
            </Button>
          </DialogClose>
          {canSendNow && (
            <Button
              ref={sendButton}
              disabled={!connected}
              pending={sending}
              onClick={sendNow}
            >
              {t("Send now")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
