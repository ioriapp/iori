import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  TeamRetentionDays,
  TeamStorageDeletePreview,
  TeamStorageInfo,
  TeamStorageDeleteResult,
} from "@iori/protocol";
import { connection } from "../connection.ts";
import { FieldRow, SettingsSection } from "../components/page-layout.tsx";
import { AsyncState } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import { formatBytes } from "../reading/format.ts";
import { Copy } from "../teams/history/Copy.tsx";
import {
  errorKey,
  resultOf,
  unsupported,
  type Translate,
} from "../teams/history/history-state.ts";

type Days = Exclude<TeamRetentionDays, null>;
type Intent = { change: boolean; days: Days; include: boolean };
type Confirmation = Intent & {
  preview: TeamStorageDeletePreview;
  protectedItems: boolean;
  conflict: boolean;
};
type Outcome = {
  result: TeamStorageDeleteResult;
  days: Days;
  include: boolean;
};
const keep =
  "Decisions and reasons, input, statistics and agents’ final screens will be kept.";
function hasTargets(preview: TeamStorageDeletePreview) {
  return (
    preview.affectedMessages > 0 ||
    preview.affectedAttachments > 0 ||
    preview.affectedTasks > 0
  );
}
function filter({ days, include }: Intent) {
  return { olderThanDays: days, includeLegacyRevisions: include };
}

export function HostStorageSettings({
  host,
  hostName,
  connected,
  t,
  language,
}: {
  host: string;
  hostName: string;
  connected: boolean;
  t: Translate;
  language: string;
}) {
  const [info, setInfo] = useState<TeamStorageInfo>();
  const [once, setOnce] = useState<Days>(90);
  const [available, setAvailable] = useState<TeamStorageDeletePreview>();
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  const [loadError, setLoadError] = useState<string>();
  const [notSupported, setNotSupported] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation>();
  const [error, setError] = useState<string>();
  const [failedRetention, setFailedRetention] = useState<
    TeamRetentionDays | undefined
  >(undefined);
  const [hasFailedRetention, setHasFailedRetention] = useState(false);
  const [busy, setBusy] = useState<"preview" | "saving" | "deleting">();
  const [outcome, setOutcome] = useState<Outcome>();
  const cancelButton = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const sequence = useRef(0);
  const period = info?.retentionDays;
  const days = period ?? once;
  const size = (value: number) => formatBytes(value, language);
  const summary = (tasks: number, bytes: number) =>
    t(tasks === 1 ? "1 task · {size}" : "{count} tasks · {size}")
      .replace("{count}", String(tasks))
      .replace("{size}", size(bytes));
  const counts = (messages: number, attachments: number) =>
    t("Messages {messages} · Attachments {attachments}")
      .replace("{messages}", String(messages))
      .replace("{attachments}", String(attachments));
  useEffect(() => {
    const stop = connection.subscribeHostEvents((key, event) => {
      if (key === host && event.type === "teams.storage.changed") refresh();
    });
    return () => {
      stop();
    };
  }, [host]);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoadError(undefined);
    setNotSupported(false);
    async function load() {
      const response = await connection.requestHost(
        host,
        "teams.storage.info",
        {},
        undefined,
        signal,
      );
      if (signal.aborted) return;
      if (response && !response.ok && unsupported(response.error)) {
        setNotSupported(true);
        return;
      }
      const latest = resultOf(response);
      let nextAvailable: TeamStorageDeletePreview | undefined;
      if (latest.retentionDays === null) {
        nextAvailable = resultOf(
          await connection.requestHost(
            host,
            "teams.storage.delete.preview",
            { olderThanDays: once },
            undefined,
            signal,
          ),
        );
        if (signal.aborted) return;
      }
      setInfo(latest);
      setAvailable(nextAvailable);
    }
    void load().catch((reason) => {
      if (!signal.aborted) {
        setAvailable(undefined);
        setLoadError(errorKey(reason));
      }
    });
    return () => controller.abort();
  }, [host, revision, connected, once]);
  const committing = busy === "saving" || busy === "deleting";
  const locked = !!busy || !!info?.activeDeleteJob || !connected || !!loadError;
  useLayoutEffect(() => {
    if (confirm?.conflict) cancelButton.current?.focus();
  }, [confirm?.conflict]);
  function cancel() {
    if (committing) return;
    sequence.current++;
    setConfirm(undefined);
    setBusy(undefined);
    setError(undefined);
  }
  async function preview(intent: Intent, conflict = false) {
    const id = ++sequence.current;
    setBusy("preview");
    setError(undefined);
    setHasFailedRetention(false);
    setOutcome(undefined);
    if (!confirm) trigger.current = document.activeElement as HTMLElement;
    try {
      const next = resultOf(
        intent.change
          ? await connection.requestHost(
              host,
              "teams.storage.retention.preview",
              { retentionDays: intent.days },
            )
          : await connection.requestHost(
              host,
              "teams.storage.delete.preview",
              filter(intent),
            ),
      );
      if (id !== sequence.current) return;
      if (intent.change && !conflict && !hasTargets(next)) {
        await save(intent.days, next.generation);
        return;
      }
      const protectedItems =
        next.legacyRevisionsProtectedBytes > 0 ||
        !!(period && info?.legacyRevisionsTasks) ||
        intent.include ||
        !!confirm?.protectedItems;
      setConfirm({
        ...intent,
        preview: next,
        protectedItems,
        conflict: conflict || !!confirm?.conflict,
      });
      setBusy(undefined);
    } catch (reason) {
      if (sequence.current === id) {
        setBusy(undefined);
        setError(errorKey(reason));
      }
    }
  }
  async function save(
    value: TeamRetentionDays,
    expectedGeneration: string,
    intent?: Intent,
  ) {
    setBusy(intent ? "deleting" : "saving");
    if (confirm?.conflict) setConfirm({ ...confirm, conflict: false });
    setError(undefined);
    setHasFailedRetention(false);
    setOutcome(undefined);
    try {
      let result: TeamStorageDeleteResult | undefined;
      if (intent && !intent.change) {
        result = resultOf(
          await connection.requestHost(host, "teams.storage.delete", {
            ...filter(intent),
            expectedGeneration,
          }),
        );
      } else {
        const saved = resultOf(
          await connection.requestHost(host, "teams.storage.retention.set", {
            retentionDays: value,
            applyImmediately: !!intent,
            expectedGeneration,
          }),
        );
        result = saved.deleteResult;
        if (value === null && period) setOnce(period);
        setAvailable(undefined);
        setInfo(
          (previous) =>
            previous && {
              ...previous,
              retentionDays: saved.retentionDays,
              generation: saved.generation,
            },
        );
      }
      if (result)
        setOutcome({
          result,
          days: intent?.days ?? days,
          include: intent?.include ?? false,
        });
      setConfirm(undefined);
      setBusy(undefined);
      refresh();
    } catch (reason) {
      if (reason instanceof Error && reason.message === "file_conflict") {
        refresh();
        if (intent || value !== null) {
          await preview(
            intent ?? { change: true, days: value!, include: false },
            true,
          );
          return;
        }
        setError("Deletion targets changed. Review them again.");
      } else {
        if (!intent) {
          setFailedRetention(value);
          setHasFailedRetention(true);
        }
        setError(
          errorKey(
            reason,
            intent && !intent.change ? "Could not delete." : "Could not save.",
          ),
        );
      }
      setBusy(undefined);
    }
  }
  function choose(value: TeamRetentionDays) {
    if (!info) return;
    setHasFailedRetention(false);
    if (value && (!period || value < period))
      void preview({ change: true, days: value, include: false });
    else void save(value, info.generation);
  }
  const target = confirm?.preview;
  const job = info?.activeDeleteJob;
  const bytes = period ? info?.reclaimableBytes : available?.affectedBytes;
  const tasks = period ? info?.reclaimableTasks : available?.affectedTasks;
  const legacy = period
    ? info?.legacyRevisionsBytes
    : available?.legacyRevisionsProtectedBytes;
  const failure = connected ? loadError : "Not connected to this Host.";
  const result = outcome?.result;
  const retry = () => {
    setError(undefined);
    if (hasFailedRetention && info) {
      setHasFailedRetention(false);
      choose(failedRetention ?? null);
      return;
    }
    refresh();
  };
  return (
    <SettingsSection title={t("Task messages and attachments")}>
      {notSupported ? (
        <p className="text-sm text-muted-foreground">
          {t("This Host does not support storage management.")}
        </p>
      ) : (
        <AsyncState
          t={t}
          compact
          align="start"
          mode={info ? "ready" : failure ? "error" : "loading"}
          emptyTitle=""
          errorTitle={t(failure ?? "Could not load.")}
          onRetry={connected ? retry : undefined}
        >
          {info && (
            <>
              <FieldRow
                label={t("Storage location")}
                description={
                  <code className="wrap-anywhere">{info.location}</code>
                }
              >
                <Copy
                  label={t("Copy path")}
                  text={info.location}
                  variant="outline"
                />
              </FieldRow>
              <FieldRow
                label={t("Storage used")}
                description={
                  <span className="grid gap-1 tabular-nums">
                    <span>
                      <strong className="font-medium text-foreground">
                        {t("Reclaimable")}{" "}
                        {size(bytes ?? info.reclaimableBytes)}
                      </strong>{" "}
                      ·{" "}
                      {t(
                        "Messages and attachments older than the selected period",
                      )}
                    </span>
                    <span>
                      <strong className="font-medium text-foreground">
                        {t("Protected")}{" "}
                        {size(
                          Math.max(
                            0,
                            info.protectedBytes +
                              info.legacyRevisionsBytes +
                              info.reclaimableBytes -
                              (bytes ?? info.reclaimableBytes),
                          ),
                        )}
                      </strong>{" "}
                      ·{" "}
                      {t(
                        "Active or resumable conversations, items within the retention period and earlier revision requests",
                      )}
                    </span>
                    <span>
                      <strong className="font-medium text-foreground">
                        {t("Excluded")} {size(info.excludedBytes)}
                      </strong>{" "}
                      · {t("Files not linked to records eligible for deletion")}
                    </span>
                  </span>
                }
              >
                <strong className="text-sm font-medium tabular-nums">
                  {size(info.totalBytes)} ·{" "}
                  {t(
                    info.totalFiles === 1 ? "1 file" : "{count} files",
                  ).replace("{count}", String(info.totalFiles))}
                </strong>
              </FieldRow>
              <FieldRow
                label={t("Retention period")}
                description={
                  period
                    ? t(
                        "When the retention period after closing the Orchestrator conversation expires, messages and attachments are automatically deleted, including those for tasks without a decision.",
                      ) +
                      (language.startsWith("ja") ? "" : " ") +
                      t(keep)
                    : t(
                        "Messages and attachments are not automatically deleted after the Orchestrator conversation closes. You can delete them manually when needed.",
                      )
                }
              >
                <Select
                  disabled={locked}
                  value={String(period ?? 0)}
                  onValueChange={(value) =>
                    choose(value === "30" ? 30 : value === "90" ? 90 : null)
                  }
                >
                  <SelectTrigger
                    aria-label={t("Retention period")}
                    className="w-56 max-w-full max-sm:w-full"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="30">{t("30 days")}</SelectItem>
                    <SelectItem value="90">{t("90 days (default)")}</SelectItem>
                    <SelectItem value="0">
                      {t("Never delete automatically")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </FieldRow>
              <FieldRow
                label={t(
                  period
                    ? "Expired messages and attachments"
                    : "Delete manually",
                )}
                description={
                  tasks === undefined || bytes === undefined
                    ? t("Loading")
                    : summary(tasks, bytes) +
                      (legacy
                        ? t(
                            " (plus {size} of earlier revision requests)",
                          ).replace("{size}", size(legacy))
                        : "")
                }
              >
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {!period && (
                    <Select
                      value={String(once)}
                      disabled={locked}
                      onValueChange={(value) => {
                        setAvailable(undefined);
                        setOnce(value === "30" ? 30 : 90);
                        setOutcome(undefined);
                      }}
                    >
                      <SelectTrigger
                        aria-label={t("Deletion period")}
                        className="max-w-full"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="30">
                          {t("Older than 30 days")}
                        </SelectItem>
                        <SelectItem value="90">
                          {t("Older than 90 days")}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                  <Button
                    variant="outline"
                    disabled={
                      locked ||
                      (!tasks &&
                        !legacy &&
                        !(period && info.legacyRevisionsTasks))
                    }
                    onClick={() =>
                      void preview({ change: false, days, include: false })
                    }
                  >
                    {t("Delete now…")}
                  </Button>
                </div>
              </FieldRow>
              {job && (
                <p role="status">
                  {t("Deleting…")} {job.processedFiles} / {job.totalFiles}
                </p>
              )}
              {!confirm && busy && <p role="status">{t("Loading")}</p>}
              {!confirm && (failure || error) && (
                <div role="alert" className="flex items-center gap-2 text-xs">
                  {t(failure ?? error!)}
                  {connected && (
                    <Button variant="outline" onClick={retry}>
                      {t("Retry")}
                    </Button>
                  )}
                </div>
              )}
              {result && outcome && (
                <div
                  role="status"
                  className="space-y-2 text-xs text-muted-foreground"
                >
                  <p>
                    {t("Deleted {counts} ({size})")
                      .replace(
                        "{counts}",
                        counts(
                          result.deletedMessages,
                          result.deletedAttachments,
                        ),
                      )
                      .replace("{size}", size(result.deletedBytes))}
                  </p>
                  {result.failedCount > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {t("Files that could not be deleted: {count}").replace(
                        "{count}",
                        String(result.failedCount),
                      )}
                      <Button
                        variant="outline"
                        disabled={locked}
                        onClick={() =>
                          void preview({
                            change: false,
                            days: outcome.days,
                            include: outcome.include,
                          })
                        }
                      >
                        {t("Retry")}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </AsyncState>
      )}
      {confirm && target && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) cancel();
          }}
        >
          <DialogContent
            closeDisabled={committing}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              cancelButton.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              if (trigger.current) {
                event.preventDefault();
                trigger.current.focus({ preventScroll: true });
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t(
                  confirm.change
                    ? "Change retention to {days} days and delete?"
                    : period
                      ? "Delete expired messages and attachments?"
                      : "Delete saved messages and attachments?",
                ).replace("{days}", String(confirm.days))}
              </DialogTitle>
              <DialogDescription>
                {hostName} ·{" "}
                {target.cutoffAt !== undefined &&
                  t("Cutoff date {date}").replace(
                    "{date}",
                    new Date(target.cutoffAt).toLocaleDateString(language),
                  )}{" "}
                {t(
                  confirm.days === 30
                    ? "(older than 30 days)"
                    : "(older than 90 days)",
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <strong className="tabular-nums">
                {summary(target.affectedTasks, target.affectedBytes)}
              </strong>
              <p>
                {counts(target.affectedMessages, target.affectedAttachments)}
              </p>
              {confirm.change ? (
                <p>
                  {t("Earlier revision request messages will not be deleted.")}
                </p>
              ) : (
                confirm.protectedItems && (
                  <label className="flex items-start gap-2">
                    <Checkbox
                      className="mt-0.5"
                      checked={confirm.include}
                      disabled={locked}
                      onCheckedChange={(value) =>
                        void preview({ ...confirm, include: value === true })
                      }
                    />
                    <span>
                      {t("Also delete earlier revision request messages")}
                      {period && info
                        ? " · " +
                          summary(
                            info.legacyRevisionsTasks,
                            info.legacyRevisionsBytes,
                          )
                        : !confirm.include &&
                          " · " + size(target.legacyRevisionsProtectedBytes)}
                      <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                        {t(
                          "Revision request messages recorded before this feature was added (protected by default)",
                        )}
                      </span>
                    </span>
                  </label>
                )
              )}
              <p className="text-xs leading-relaxed text-muted-foreground">
                {t(keep)}
              </p>
              <p>{t("This action cannot be undone.")}</p>
              {confirm.conflict && (
                <p role="alert">
                  {t("Deletion targets changed. Review them again.")}
                </p>
              )}
              {(failure || error) && (
                <div role="alert" className="flex items-center gap-2">
                  {t(failure ?? error!)}
                  {connected && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        refresh();
                        void preview(confirm, false);
                      }}
                    >
                      {t("Retry")}
                    </Button>
                  )}
                </div>
              )}
            </div>
            <DialogFooter>
              <Button
                ref={cancelButton}
                variant="outline"
                disabled={committing}
                onClick={cancel}
              >
                {t("Cancel")}
              </Button>
              <Button
                variant="destructive"
                pending={busy === "preview"}
                disabled={locked || !!error || !hasTargets(target)}
                onClick={() =>
                  void save(confirm.days, target.generation, confirm)
                }
              >
                {t(committing ? "Deleting…" : "Delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </SettingsSection>
  );
}
