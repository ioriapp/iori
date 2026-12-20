import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { CornerDownRight } from "lucide-react";
import { Warning } from "../components/flow/Notice.tsx";
import {
  closeConfirmation,
  closeParams,
  type CloseConfirmation,
} from "./terminal-close-confirmation.ts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { randomUuid } from "../random-uuid.ts";
import { connection } from "../connection.ts";
import { terminalRequest, TerminalRequestError } from "./terminal-api.ts";

type Pending = CloseConfirmation & {
  hostKey: string;
  error?: string;
};

/**
 * "Close" for a Terminal: ends its process and removes its screen, history and
 * row. The Host may renew confirmation if more work would stop. The same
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

  const cancelButton = useRef<HTMLButtonElement>(null);
  const revision = confirmation?.revision;
  useLayoutEffect(() => {
    if (revision) cancelButton.current?.focus({ preventScroll: true });
  }, [revision]);

  const close = useCallback(
    async (
      hostKey: string,
      terminalId: string,
      previous?: Pending,
      report = onError,
    ) => {
      const showError = (error: string) => {
        if (previous)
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
          closeParams(terminalId, previous),
          operationId,
        );
        const next = closeConfirmation(result, previous);
        if (next) {
          setConfirmation({ ...next, hostKey });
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
      void close(hostKey, terminalId, undefined, report),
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
        className="overflow-hidden max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md"
      >
        <DialogHeader className="min-w-0 shrink-0 pr-0">
          <DialogTitle className="[overflow-wrap:anywhere]">
            {confirmation?.isTeamParent
              ? t("Close terminal")
              : confirmation?.command
                ? t("{command} is running").replace(
                    "{command}",
                    () => confirmation.command!,
                  )
                : t("A command is running")}
          </DialogTitle>
        </DialogHeader>
        <DialogBody
          key={revision}
          className="min-w-0 grid-cols-1 auto-rows-max gap-3 max-md:-mx-4 max-md:px-4"
        >
          {!confirmation?.isTeamParent && (
            <DialogDescription>
              {t(
                "Closing this terminal will stop its process and remove its saved screen.",
              )}
            </DialogDescription>
          )}
          {!!revision && (
            <Warning>
              {t(
                "New work started while confirming. Review the list and confirm again.",
              )}
            </Warning>
          )}
          {confirmation?.isTeamParent && (
            <>
              <Warning>
                <DialogDescription className="text-inherit">
                  {t("{warning} Child worktrees are kept.").replace(
                    "{warning}",
                    t(
                      "Closing the orchestrator stops all unfinished child agents, including idle ones. You can't resume this team conversation. Work files and records are kept.",
                    ),
                  )}
                </DialogDescription>
              </Warning>
              {confirmation.command && (
                <span className="text-xs font-medium text-status-waiting-text [overflow-wrap:anywhere]">
                  {t("Running {command}").replace(
                    "{command}",
                    () => confirmation.command!,
                  )}
                </span>
              )}
              {confirmation.workingChildren?.map((child) => (
                <div
                  key={child.id}
                  className="flex min-w-0 items-center gap-1.5 pl-2 text-xs"
                >
                  <CornerDownRight
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    {child.name}
                  </span>
                  <span className="shrink-0 font-medium text-status-waiting-text">
                    {t(
                      {
                        running: "Running",
                        approval: "Approval",
                        question: "Question",
                      }[child.state],
                    )}
                  </span>
                </div>
              ))}
            </>
          )}
          {confirmation?.error && (
            <p role="alert" className="m-0 text-xs text-status-failed-text">
              {t(confirmation.error)}
            </p>
          )}
        </DialogBody>
        <DialogFooter className="mt-1 flex shrink-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            ref={cancelButton}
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
              void close(
                confirmation.hostKey,
                confirmation.terminalId,
                confirmation,
              )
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
