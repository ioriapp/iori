import { useState } from "react";
import type { TerminalCloseWorking } from "@iori/protocol";
import { FieldRow, SettingsSection } from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx";
import { notices } from "../notices.ts";
import { terminalRequest, TerminalRequestError } from "./terminal-api.ts";

type CloseTarget = {
  hostKey: string;
  paths: string[];
  label: string;
};

type Confirmation = CloseTarget & {
  operationId: string;
  totalCount: number;
  working: TerminalCloseWorking[];
};

const workStates = {
  running: "Running",
  approval: "Approval",
  question: "Question",
};

export function useTerminalCloseAll({
  connectionIdOf,
  onClosed,
  onRefresh,
  t,
}: {
  connectionIdOf: (hostKey: string) => string | undefined;
  onClosed: (hostKey: string, terminalIds: string[]) => void;
  onRefresh: (hostKey: string) => void;
  t: (key: string) => string;
}) {
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);

  const close = async (target: CloseTarget | Confirmation) => {
    const { hostKey, paths, label } = target;
    const previous = "operationId" in target ? target : undefined;
    const connectionId = connectionIdOf(hostKey);
    if (!connectionId) {
      if (previous) {
        setConfirmation(undefined);
        onRefresh(hostKey);
      }
      return;
    }
    const operationId = previous?.operationId ?? crypto.randomUUID();
    const notify = (text: string) =>
      notices.show({
        key: `terminal-close-all:${hostKey}`,
        title: label,
        text,
        dismissible: true,
      });
    setBusy(true);
    try {
      const result = await terminalRequest(
        connectionId,
        "terminal.closeAll",
        previous
          ? { paths, confirmedIds: previous.working.map((work) => work.id) }
          : { paths },
        operationId,
      );
      if (result.confirmationRequired === true) {
        setConfirmation({
          hostKey,
          paths,
          label,
          operationId,
          totalCount: result.totalCount,
          working: result.working ?? [],
        });
        return;
      }
      if (result.closedIds.length) onClosed(hostKey, result.closedIds);
      const failed = result.failedIds.length;
      if (failed) {
        notify(
          failed === 1
            ? t("Could not close 1 terminal.")
            : t("Could not close {count} terminals.").replace(
                "{count}",
                String(failed),
              ),
        );
      }
      setConfirmation(undefined);
    } catch (error) {
      setConfirmation(undefined);
      if (error instanceof TerminalRequestError) {
        notify(t("Could not close terminals. Try again."));
      } else {
        onRefresh(hostKey);
      }
    } finally {
      setBusy(false);
    }
  };

  const request = (hostKey: string, paths: string[], label: string) => {
    if (paths.length && !busy && !confirmation) {
      void close({ hostKey, paths, label });
    }
  };

  const dialog = confirmation && (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) setConfirmation(undefined);
      }}
    >
      <DialogContent
        data-iori-dialog="terminal-close-all-confirmation"
        showCloseButton={false}
        className="overflow-hidden max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md"
      >
        <DialogHeader className="min-w-0 shrink-0 pr-0">
          <DialogTitle className="[overflow-wrap:anywhere]">
            {t("Close all terminals in {name}?").replace(
              "{name}",
              () => confirmation.label,
            )}
          </DialogTitle>
          <DialogDescription>
            {confirmation.totalCount === 1
              ? t(
                  "Close 1 terminal. Its process will be stopped and its saved screen will be removed.",
                )
              : t(
                  "Close {count} terminals. Their processes will be stopped and their saved screens will be removed.",
                ).replace("{count}", String(confirmation.totalCount))}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="max-md:-mx-4 max-md:px-4">
          <SettingsSection
            data-iori-close-all-working=""
            title={t("Work in progress will be stopped")}
          >
            <div className="section-rows">
              {confirmation.working.map((work) => (
                <FieldRow
                  key={work.id}
                  data-iori-close-all-work={work.id}
                  label={
                    <span
                      className="block min-w-0 flex-1 truncate"
                      title={work.name}
                    >
                      {work.name}
                    </span>
                  }
                >
                  <span
                    data-iori-close-all-work-state={work.state}
                    className="[overflow-wrap:anywhere]"
                  >
                    {work.command
                      ? t("Running {command}").replace(
                          "{command}",
                          () => work.command!,
                        )
                      : t(workStates[work.state])}
                  </span>
                </FieldRow>
              ))}
            </div>
          </SettingsSection>
        </DialogBody>
        <DialogFooter className="shrink-0 max-md:flex-col-reverse">
          <Button
            variant="outline"
            data-iori-action="terminal-close-all-cancel"
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            disabled={busy}
            onClick={() => setConfirmation(undefined)}
          >
            {t("Cancel")}
          </Button>
          <Button
            variant="destructive"
            data-iori-action="terminal-close-all-confirm"
            className="max-md:min-h-11 max-md:w-full max-md:text-sm"
            pending={busy}
            onClick={() => void close(confirmation)}
          >
            {t("Close all")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { request, busy, dialog };
}
