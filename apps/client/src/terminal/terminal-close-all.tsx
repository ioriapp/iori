import { useLayoutEffect, useRef, useState } from "react";
import { CornerDownRight } from "lucide-react";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import type {
  TerminalCloseItem,
  TerminalListResult,
  TerminalSummary,
} from "@iori/protocol";
import { Warning } from "../components/flow/Notice.tsx";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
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
import { hostPathKey } from "../host-path.ts";
import { basename } from "../workspace-panel.tsx";
import { randomUuid } from "../random-uuid.ts";
import { terminalRequest, TerminalRequestError } from "./terminal-api.ts";
import { TerminalNumber } from "./TerminalNumber.tsx";
import {
  terminalClosePreview,
  withTerminalNumber,
  type ClosePreview,
} from "./terminal-disambiguation.ts";

type CloseTarget = {
  hostKey: string;
  paths: string[];
  label: string;
  worktreeLabels?: Record<string, string>;
};

type Confirmation = CloseTarget &
  ClosePreview & {
    operationId: string;
    revision: number;
  };

const workStates = {
  running: "Running",
  approval: "Approval",
  question: "Question",
};

// The close preview only reports work that needs confirmation.
function inactiveState(terminal: TerminalSummary) {
  const { cliStatus, runCommand } = terminal;
  if (runCommand?.state === "exited")
    return runCommand.exitCode === undefined
      ? "Stopped"
      : runCommand.exitCode === 0
        ? "Done"
        : "Failed";
  if (
    terminal.state === "error" ||
    terminal.setup?.state === "failed" ||
    cliStatus?.outcome === "failure"
  )
    return "Failed";
  if (terminal.state === "exited") return "Exited";
  if (
    terminal.cliResumePending ||
    terminal.restartPending ||
    cliStatus?.state === "stopped"
  )
    return "Stopped";
  if (cliStatus?.state === "done") return "Done";
  if (
    cliStatus?.state === "idle" ||
    (!terminal.cli && !runCommand && terminal.state === "running")
  )
    return "Idle";
}

const clock = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const monthDay = new Intl.DateTimeFormat("en-US", {
  month: "numeric",
  day: "numeric",
});

function formatStartTime(createdAt: number) {
  const date = new Date(createdAt);
  const time = clock.format(date);
  return date.toDateString() === new Date().toDateString()
    ? time
    : `${monthDay.format(date)} ${time}`;
}

function closeParams({ paths, items, selectedIds }: Confirmation) {
  const confirmedIds: string[] = [];
  for (const item of items) {
    if (!selectedIds.has(item.id)) continue;
    if (item.state) confirmedIds.push(item.id);
    for (const child of item.workingChildren ?? []) confirmedIds.push(child.id);
  }
  return { paths, terminalIds: [...selectedIds], confirmedIds };
}

export function useTerminalCloseAll({
  connectionIdOf,
  terminalLists,
  childTerminalIdsOf,
  onClosed,
  onRefresh,
  t,
}: {
  connectionIdOf: (hostKey: string) => string | undefined;
  terminalLists: Record<string, TerminalListResult>;
  childTerminalIdsOf: (hostKey: string) => ReadonlySet<string>;
  onClosed: (hostKey: string, terminalIds: string[]) => void;
  onRefresh: (hostKey: string) => void;
  t: (key: string) => string;
}) {
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [busy, setBusy] = useState(false);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [readyRevision, setReadyRevision] = useState(0);
  const revision = confirmation?.revision ?? 0;
  useLayoutEffect(() => {
    if (revision === 0) {
      setReadyRevision(0);
      return;
    }
    // A second click must not confirm work that was missing from the first list.
    cancelButton.current?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => setReadyRevision(revision), 800);
    return () => window.clearTimeout(timer);
  }, [revision]);

  const latest = useRef({ terminalLists, childTerminalIdsOf });
  latest.current = { terminalLists, childTerminalIdsOf };

  const close = async (target: CloseTarget | Confirmation) => {
    const { hostKey, paths, label, worktreeLabels } = target;
    const previous = "operationId" in target ? target : undefined;
    const notify = (text: string) =>
      notices.show({
        key: `terminal-close-all:${hostKey}`,
        title: label,
        text,
        dismissible: true,
      });
    const connectionId = connectionIdOf(hostKey);
    if (!connectionId) {
      if (previous) setConfirmation(undefined);
      notify(t("Reconnect to the Host to close terminals."));
      return;
    }
    setBusy(true);
    try {
      const result = await terminalRequest(
        connectionId,
        "terminal.closeAll",
        previous ? closeParams(previous) : { paths, preview: true },
        previous?.operationId ?? randomUuid(),
      );
      if (result.totalCount === 0) {
        setConfirmation(undefined);
        onRefresh(hostKey);
        return;
      }
      if (result.confirmationRequired === true) {
        setConfirmation({
          hostKey,
          paths,
          label,
          worktreeLabels,
          operationId: previous?.operationId ?? randomUuid(),
          ...terminalClosePreview(
            result.items ?? [],
            latest.current.terminalLists[hostKey],
            latest.current.childTerminalIdsOf(hostKey),
            previous,
          ),
          revision: previous ? previous.revision + 1 : 0,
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

  const request = (
    hostKey: string,
    paths: string[],
    label: string,
    worktreeLabels?: Record<string, string>,
  ) => {
    if (paths.length && !busy && !confirmation) {
      void close({ hostKey, paths, label, worktreeLabels });
    }
  };

  const selectedCount = confirmation?.selectedIds.size ?? 0;
  const includesTeam = confirmation?.items.some(
    (item) => item.isTeamParent && confirmation.selectedIds.has(item.id),
  );

  const summaries = new Map(
    confirmation
      ? terminalLists[confirmation.hostKey]?.terminals.map((item) => [
          item.id,
          item,
        ])
      : [],
  );
  const workLabel = ({ state, command, id }: TerminalCloseItem) => {
    if (!state) {
      const summary = summaries.get(id);
      const key = summary && inactiveState(summary);
      return key && t(key);
    }
    return command
      ? t("Running {command}").replace("{command}", () => command)
      : t(workStates[state]);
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
        className="overflow-hidden max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md short-landscape:gap-2 short-landscape:pb-2 short-landscape:max-w-2xl"
      >
        <DialogHeader className="min-w-0 shrink-0 pr-0">
          <DialogTitle className="min-w-0" title={confirmation.label}>
            <MiddleEllipsis
              className="block min-w-0 flex-1 overflow-hidden whitespace-nowrap"
              text={t("Close terminals in {name}?").replace(
                "{name}",
                () => confirmation.label,
              )}
            />
          </DialogTitle>
        </DialogHeader>
        {/* Start at the new warning even after scrolling through a long list. */}
        <DialogBody
          key={confirmation.revision}
          className="max-h-[min(50dvh,22.5rem)] min-w-0 grid-cols-1 auto-rows-max gap-3 max-md:-mx-4 max-md:px-4 short-landscape:max-h-none short-landscape:gap-2"
        >
          <DialogDescription>
            {selectedCount === 0
              ? t("Select at least one terminal to close.")
              : selectedCount === 1
                ? t(
                    "Close 1 terminal and remove its saved screen. Any running processes will stop.",
                  )
                : t(
                    "Close {count} terminals and remove their saved screens. Any running processes will stop.",
                  ).replace("{count}", String(selectedCount))}
          </DialogDescription>
          {confirmation.revision > 0 && (
            <Warning>
              {t(
                "New work started while confirming. Review the list and confirm again.",
              )}
            </Warning>
          )}
          {includesTeam && (
            <Warning>
              {t(
                "Closing the orchestrator stops all unfinished child agents, including idle ones. You can't resume this team conversation. Work files and records are kept.",
              )}
            </Warning>
          )}
          <div className="min-w-0 divide-y divide-border-subtle">
            {confirmation.items.map((item) => (
              <label
                key={item.id}
                data-iori-close-all-item={item.id}
                className="flex min-h-11 min-w-0 cursor-pointer items-start gap-3 py-2 hover:bg-accent"
              >
                <Checkbox
                  className="mt-0.5"
                  checked={confirmation.selectedIds.has(item.id)}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    const selectedIds = new Set(confirmation.selectedIds);
                    if (checked) selectedIds.add(item.id);
                    else selectedIds.delete(item.id);
                    setConfirmation({ ...confirmation, selectedIds });
                  }}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-baseline justify-between gap-2">
                    <span
                      className="min-w-0 font-medium [overflow-wrap:anywhere]"
                      title={withTerminalNumber(
                        item.name,
                        confirmation.displayNumbers.get(item.id),
                      )}
                    >
                      {item.name}
                      <TerminalNumber
                        value={confirmation.displayNumbers.get(item.id)}
                      />
                    </span>
                    <span
                      data-iori-close-all-work={
                        item.state ? item.id : undefined
                      }
                      data-iori-close-all-work-state={item.state}
                      className={
                        item.state
                          ? "ml-auto max-w-1/2 shrink-0 text-right text-xs font-medium text-status-waiting-text [overflow-wrap:anywhere]"
                          : "ml-auto max-w-full shrink-0 text-xs text-muted-foreground [overflow-wrap:anywhere]"
                      }
                    >
                      {workLabel(item)}
                    </span>
                  </span>
                  <span className="text-2xs text-muted-foreground [overflow-wrap:anywhere]">
                    {[
                      item.subtitle,
                      confirmation.worktreeLabels?.[
                        hostPathKey(item.worktreePath)
                      ] ?? basename(item.worktreePath),
                      t("Started {time}").replace(
                        "{time}",
                        formatStartTime(item.createdAt),
                      ),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {item.workingChildren?.map((child) => (
                    <span
                      key={child.id}
                      data-iori-close-all-work={child.id}
                      data-iori-close-all-work-state={child.state}
                      className="mt-1 flex min-w-0 items-center gap-1.5 pl-2 text-xs"
                    >
                      <CornerDownRight
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span
                        className="min-w-0 flex-1 [overflow-wrap:anywhere]"
                        title={child.name}
                      >
                        {child.name}
                      </span>
                      <span className="shrink-0 font-medium text-status-waiting-text">
                        {t(workStates[child.state])}
                      </span>
                    </span>
                  ))}
                </span>
              </label>
            ))}
          </div>
        </DialogBody>
        <DialogFooter className="shrink-0 short-landscape:flex-row short-landscape:justify-end">
          <Button
            ref={cancelButton}
            variant="outline"
            data-iori-action="terminal-close-all-cancel"
            className="max-sm:min-h-11 max-sm:w-full max-sm:text-sm short-landscape:w-auto"
            disabled={busy}
            onClick={() => setConfirmation(undefined)}
          >
            {t("Cancel")}
          </Button>
          <Button
            variant="destructive"
            data-iori-action="terminal-close-all-confirm"
            className="max-sm:min-h-11 max-sm:w-full max-sm:text-sm short-landscape:w-auto"
            pending={busy}
            disabled={busy || selectedCount === 0 || revision > readyRevision}
            onClick={() => void close(confirmation)}
          >
            {selectedCount === 1
              ? t("Close 1 terminal")
              : t("Close {count} terminals").replace(
                  "{count}",
                  String(selectedCount),
                )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { request, busy, dialog };
}
