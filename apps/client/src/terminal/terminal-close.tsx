import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { randomUuid } from "../random-uuid.ts";
import { connection } from "../connection.ts";
import { terminalRequest, TerminalRequestError } from "./terminal-api.ts";

type Pending = {
  hostKey: string;
  terminalId: string;
  command?: string;
  error?: string;
};

/**
 * "Close" for a Terminal: ends its process and removes its screen, history and
 * row. The Host asks for one confirmation while a command is running. The same
 * operation id is reused for the confirmed request, and a failure is reported
 * beside the Terminal instead of being retried.
 */
export function useTerminalClose({
  onClosed,
  onRefresh,
  onError,
  t,
}: {
  onClosed: (hostKey: string, terminalId: string) => void;
  onRefresh: (hostKey: string) => void;
  onError: (error: string) => void;
  t: (key: string) => string;
}) {
  const [confirmation, setConfirmation] = useState<Pending>();
  const [busy, setBusy] = useState(false);
  const operationIds = useRef(new Map<string, string>());

  const close = useCallback(
    async (
      hostKey: string,
      terminalId: string,
      confirm: boolean,
      report = onError,
    ) => {
      const showError = (error: string) => {
        if (confirm)
          setConfirmation((current) => current && { ...current, error });
        else report(error);
      };
      const connectionId = connection.connectionIdOf(hostKey);
      if (
        !connectionId ||
        !connection.getSnapshot().connectedHosts.includes(hostKey)
      ) {
        showError("Reconnect to the Host to close terminals.");
        return;
      }
      const key = `${hostKey}:${terminalId}`;
      const operationId = operationIds.current.get(key) ?? randomUuid();
      operationIds.current.set(key, operationId);
      setBusy(true);
      showError("");
      try {
        const result = await terminalRequest(
          connectionId,
          "terminal.close",
          { terminalId, ...(confirm ? { confirm: true } : {}) },
          operationId,
        );
        if (result.confirmationRequired === true && !confirm) {
          setConfirmation({
            hostKey,
            terminalId,
            command: result.command,
          });
          return;
        }
        operationIds.current.delete(key);
        setConfirmation(undefined);
        onClosed(hostKey, terminalId);
      } catch (error) {
        if (!(error instanceof TerminalRequestError)) {
          setConfirmation(undefined);
          onRefresh(hostKey);
          return;
        }
        showError(
          "Could not close this terminal. Choose Close terminal again.",
        );
      } finally {
        setBusy(false);
      }
    },
    [onClosed, onRefresh, onError],
  );

  const request = useCallback(
    (hostKey: string, terminalId: string, report?: (error: string) => void) =>
      void close(hostKey, terminalId, false, report),
    [close],
  );

  const cancel = () => {
    if (confirmation)
      operationIds.current.delete(
        `${confirmation.hostKey}:${confirmation.terminalId}`,
      );
    setConfirmation(undefined);
  };

  const dialog = (
    <Dialog
      open={Boolean(confirmation)}
      onOpenChange={(open) => {
        if (!open && !busy) cancel();
      }}
    >
      <DialogContent
        data-iori-dialog="terminal-close-confirmation"
        showCloseButton={false}
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md"
      >
        <DialogHeader className="pr-0">
          <DialogTitle>
            {confirmation?.command
              ? t("{command} is running").replace(
                  "{command}",
                  () => confirmation.command!,
                )
              : t("A command is running")}
          </DialogTitle>
          <DialogDescription>
            {t(
              "Closing this terminal will stop its process and remove its saved screen.",
            )}
          </DialogDescription>
        </DialogHeader>
        {confirmation?.error && (
          <p role="alert" className="m-0 text-xs text-status-failed-text">
            {t(confirmation.error)}
          </p>
        )}
        <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            variant="outline"
            data-iori-action="terminal-cancel-close"
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            disabled={busy}
            onClick={cancel}
          >
            {t("Cancel")}
          </Button>
          <Button
            variant="destructive"
            data-iori-action="terminal-confirm-close"
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            pending={busy}
            onClick={() =>
              confirmation &&
              void close(confirmation.hostKey, confirmation.terminalId, true)
            }
          >
            {t("Close terminal")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { request, busy, dialog };
}
