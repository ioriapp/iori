import { cn } from "cn";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Copy, X } from "lucide-react";
import {
  DndContext,
  type SensorDescriptor,
  type SensorOptions,
} from "@dnd-kit/core";
import {
  defaultBackgroundWakeMinutes,
  type TeamDefinition,
  type TeamRecord as SavedRecord,
} from "@iori/protocol";
import { UnsavedChangesDialog } from "../../components/UnsavedChangesDialog.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../../components/ui/command.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import { Label } from "../../components/ui/label.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../components/ui/sheet.tsx";
import { connection } from "../../connection.ts";
import { useCliName, useI18n, useModelLabel } from "../context.tsx";
import { MiddleEllipsis } from "../../MiddleEllipsis.tsx";
import { useIsMobile } from "../../hooks/use-mobile.ts";
import { useWebBackDepth } from "../../hooks/use-web-back.ts";
import {
  TeamHistoryEntry,
  TeamHistoryMemo,
  type TeamMemoDraft,
} from "../TeamHistoryEntry.tsx";
import { historySummary } from "../team-history.ts";
import type { Candidate, Team } from "../team-data.ts";
import { ExecutionRow } from "./CandidateControls.tsx";
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_LEVELS,
  hasServiceTierOption,
  serviceTierLabel,
  type ConfirmationState,
  type EditableTeamRecord,
  type SaveConflictState,
  type WorkingAction,
} from "./types.ts";

export function SaveConflictDialog({
  saveConflict,
  conflictError,
  working,
  workingOn,
  formatDate,
  onCancel,
  onReload,
  onOverwrite,
  onDiscardDeleted,
  onSaveAsNew,
}: {
  saveConflict: SaveConflictState | null;
  conflictError: boolean;
  working: boolean;
  workingOn?: WorkingAction;
  formatDate: (value: string) => string;
  onCancel: () => void;
  onReload: (current: SavedRecord) => void;
  onOverwrite: () => Promise<void>;
  onDiscardDeleted: () => void;
  onSaveAsNew: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      open={!!saveConflict}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-iori-view="team-save-conflict"
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document
            .querySelector<HTMLButtonElement>(
              ".team-surface:not([hidden]) .team-save-button",
            )
            ?.focus();
        }}
      >
        <DialogHeader className="pr-0">
          <DialogTitle>
            {t(
              saveConflict?.current
                ? "This team has changed."
                : "This team was deleted.",
            )}
          </DialogTitle>
          {saveConflict?.current && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {[
                t("Version {version}").replace(
                  "{version}",
                  String(saveConflict.current.saved.version),
                ),
                formatDate(saveConflict.current.saved.updated),
                historySummary(
                  saveConflict.current.history[0],
                  t,
                  saveConflict.current.history[1],
                ),
              ].join(" · ")}
            </p>
          )}
          <DialogDescription>
            {t(
              saveConflict?.current
                ? "Reloading discards unsaved changes on this device. Overwriting saves your changes as a new version and keeps the current version in History."
                : "To keep your changes, save them as a new team.",
            )}
          </DialogDescription>
        </DialogHeader>

        {conflictError && (
          <p role="alert" className="text-xs text-status-failed-text">
            {t("Could not save the team. Try again.")}
          </p>
        )}

        <DialogFooter className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button
            type="button"
            variant="outline"
            data-iori-action="team-conflict-cancel"
            disabled={working}
            className="max-md:min-h-11 max-md:w-full"
            onClick={onCancel}
          >
            {t("Cancel")}
          </Button>
          {saveConflict?.current ? (
            <>
              <Button
                type="button"
                variant="outline"
                data-iori-action="team-conflict-reload"
                disabled={working}
                className="max-md:min-h-11 max-md:w-full"
                onClick={() => onReload(saveConflict.current!)}
              >
                {t("Reload")}
              </Button>
              <Button
                type="button"
                variant="outline"
                data-iori-action="team-conflict-overwrite"
                disabled={working}
                pending={workingOn === "save"}
                className="max-md:min-h-11 max-md:w-full"
                onClick={() => void onOverwrite()}
              >
                {t("Overwrite")}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                data-iori-action="team-conflict-discard"
                disabled={working}
                className="max-md:min-h-11 max-md:w-full"
                onClick={onDiscardDeleted}
              >
                {t("Discard Changes")}
              </Button>
              <Button
                type="button"
                data-iori-action="team-conflict-create"
                disabled={working}
                pending={workingOn === "create"}
                className="max-md:min-h-11 max-md:w-full"
                onClick={() => void onSaveAsNew()}
              >
                {t("Save as New Team")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LeaveConfirmDialog({
  open,
  dirty,
  working,
  saving,
  onCancel,
  onDiscard,
  onSave,
}: {
  open: boolean;
  dirty: boolean;
  working: boolean;
  saving: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  if (dirty) {
    return (
      <UnsavedChangesDialog
        open={open}
        t={t}
        saving={saving}
        description={t("Changes to this team have not been saved.")}
        onCancel={onCancel}
        onDiscard={onDiscard}
        onSave={onSave}
      />
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-iori-view="team-discard-confirmation"
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 sm:max-w-md"
      >
        <DialogHeader className="pr-0">
          <DialogTitle>{t("Discard changes?")}</DialogTitle>
          <DialogDescription>
            {t("Changes to these settings have not been saved.")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button
            type="button"
            variant="outline"
            className="max-md:min-h-11 max-md:w-full"
            onClick={onCancel}
          >
            {t("Keep editing")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={working}
            data-iori-action="team-discard"
            className="max-md:min-h-11 max-md:w-full"
            onClick={onDiscard}
          >
            {t("Discard changes")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteConfirmDialog({
  confirmation,
  error,
  working,
  onClose,
  onConfirm,
}: {
  confirmation: ConfirmationState | null;
  error: string;
  working: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      open={!!confirmation}
      onOpenChange={(open) => {
        if (!open && !working) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 sm:max-w-md"
      >
        <DialogHeader className="pr-0">
          <DialogTitle>{t(confirmation?.title ?? "")}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {confirmation?.text}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p className="text-xs text-status-failed-text" role="alert">
            {t(error)}
          </p>
        )}
        <DialogFooter className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button
            type="button"
            variant="outline"
            className="max-md:min-h-11 max-md:w-full"
            disabled={working}
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-iori-action={
              confirmation?.title === "Delete team?"
                ? "team-delete-confirm"
                : "role-delete-confirm"
            }
            pending={working}
            className="max-md:min-h-11 max-md:w-full"
            onClick={() => void onConfirm()}
          >
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const TEMPLATE_LABELS: Record<string, string> = {
  development: "Development",
  research: "Research",
  writing: "Writing",
  minimal: "Minimal",
};

export function NewTeamDialog({
  open,
  error,
  onOpenChange,
  templates,
  teams,
  teamSource,
  onTeamSourceChange,
  newParent,
  onNewParentChange,
  selectableModels,
  availableClis,
  sensors,
  working,
  creating,
  onLimits,
  onCreate,
}: {
  open: boolean;
  error: string;
  onOpenChange: (open: boolean) => void;
  templates: Record<string, TeamDefinition>;
  teams: EditableTeamRecord[];
  teamSource: string;
  onTeamSourceChange: (value: string) => void;
  newParent: Candidate;
  onNewParentChange: (changes: Partial<Candidate>) => void;
  selectableModels: Record<string, string[]>;
  availableClis: string[];
  sensors: SensorDescriptor<SensorOptions>[];
  working: boolean;
  creating: boolean;
  onLimits: (cli: string) => void;
  onCreate: () => void;
}) {
  const { t, catalogs } = useI18n();
  const sourceListRef = useRef<HTMLDivElement>(null);
  const [sourceHasMore, setSourceHasMore] = useState(false);

  const updateSourceShadow = () => {
    const el = sourceListRef.current;
    if (el)
      setSourceHasMore(el.scrollHeight > el.clientHeight + el.scrollTop + 1);
  };

  const mountSourceList = useCallback((el: HTMLDivElement | null) => {
    sourceListRef.current = el;
    if (!el) return;
    const update = () =>
      setSourceHasMore(el.scrollHeight > el.clientHeight + el.scrollTop + 1);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    update();
    return () => observer.disconnect();
  }, []);

  const isExisting = teamSource.startsWith("existing:");
  const showServiceTier = hasServiceTierOption(newParent, catalogs);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!creating) onOpenChange(next);
      }}
    >
      <DialogContent
        showCloseButton={!creating}
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-[680px]"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("New team")}</DialogTitle>
          <DialogDescription>
            {t(
              teams.length
                ? "Start with a template or an existing team."
                : "Select a template.",
            )}
          </DialogDescription>
        </DialogHeader>

        <DialogBody
          inert={creating}
          className="flex min-h-0 flex-1 flex-col gap-4"
        >
          <Command className="flex min-h-44 flex-1 flex-col rounded-md border border-border bg-background p-0">
            <CommandInput placeholder={t("Search")} />
            <div className="relative flex min-h-0 flex-1 flex-col">
              <CommandList
                ref={mountSourceList}
                onScroll={updateSourceShadow}
                className="max-h-60 min-h-0"
              >
                <CommandGroup heading={t("Templates")}>
                  {Object.keys(templates).map((id) => {
                    const label = t(TEMPLATE_LABELS[id] ?? id);
                    const value = `template:${id}`;
                    return (
                      <CommandItem
                        key={id}
                        data-iori-template={id}
                        value={value}
                        keywords={[label]}
                        onSelect={() => onTeamSourceChange(value)}
                        className="justify-between"
                      >
                        <span>{label}</span>
                        {teamSource === value && (
                          <Check className="size-3.5 text-primary" />
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
                <CommandGroup heading={t("Existing teams")}>
                  {teams.map((record) => {
                    const value = `existing:${record.saved.id}`;
                    return (
                      <CommandItem
                        key={record.saved.id}
                        value={value}
                        keywords={[record.saved.name]}
                        onSelect={() => onTeamSourceChange(value)}
                        className="justify-between"
                      >
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {record.saved.name}
                        </span>
                        {teamSource === value && (
                          <Check className="size-3.5 text-primary" />
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              </CommandList>
              {sourceHasMore && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border shadow-xs"
                />
              )}
            </div>
          </Command>

          {!isExisting && (
            <div
              role="group"
              aria-labelledby="new-team-parent-label"
              aria-describedby="new-team-parent-description"
              className="flex shrink-0 flex-col gap-1.5"
            >
              <Label
                id="new-team-parent-label"
                className="text-xs font-medium text-foreground"
              >
                {t("Orchestrator")}
              </Label>
              <p
                id="new-team-parent-description"
                className="m-0 text-2xs text-muted-foreground"
              >
                {t("Roles without candidates also run with these settings.")}
              </p>
              <div className="min-w-0 border-y border-border">
                <DndContext sensors={sensors}>
                  <ExecutionRow
                    item={newParent}
                    parent
                    showServiceTier={showServiceTier}
                    onChange={onNewParentChange}
                    availableModels={selectableModels}
                    recent={[]}
                    limits={{}}
                    available={availableClis}
                    onLimits={onLimits}
                  />
                </DndContext>
              </div>
            </div>
          )}
        </DialogBody>

        {error && (
          <p role="alert" className="text-xs text-status-failed-text">
            {t(error)}
          </p>
        )}
        <DialogFooter className="shrink-0">
          <Button
            type="button"
            variant="outline"
            disabled={creating}
            onClick={() => onOpenChange(false)}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            disabled={working}
            pending={creating}
            data-iori-action="team-create"
            onClick={onCreate}
          >
            {t("Create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CopyToHostDialog({
  host,
  error,
  copyTeam,
  copyHost,
  working,
  copying,
  onCopyHostChange,
  onClose,
  onCopy,
}: {
  host: string;
  error: string;
  copyTeam: Team | null;
  copyHost: string;
  working: boolean;
  copying: boolean;
  onCopyHostChange: (hostKey: string) => void;
  onClose: () => void;
  onCopy: () => Promise<void>;
}) {
  const { t } = useI18n();
  const destinations =
    connection
      .getSnapshot()
      .initial?.hosts.filter((entry) => entry.publicKey !== host) ?? [];
  return (
    <Dialog
      open={!!copyTeam}
      onOpenChange={(open) => {
        if (!open && !copying) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!copying}>
        <DialogHeader>
          <DialogTitle>{t("Copy to another Host")}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {copyTeam?.name}
          </DialogDescription>
        </DialogHeader>
        {destinations.length ? (
          <>
            <p className="text-xs text-muted-foreground">
              {t(
                "Only the saved team will be copied. Unsaved changes are not included.",
              )}
            </p>
            <Select
              value={copyHost}
              disabled={copying}
              onValueChange={onCopyHostChange}
            >
              <SelectTrigger aria-label={t("Host")} className="w-full">
                <SelectValue placeholder={t("Select Host")} />
              </SelectTrigger>
              <SelectContent>
                {destinations.map((entry) => (
                  <SelectItem value={entry.publicKey} key={entry.publicKey}>
                    {entry.hostName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        ) : (
          <p className="text-sm">{t("There are no destination Hosts.")}</p>
        )}
        {error && (
          <p role="alert" className="text-xs text-status-failed-text">
            {t(error)}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={copying}
          >
            {t(destinations.length ? "Cancel" : "Close")}
          </Button>
          {!!destinations.length && (
            <Button
              type="button"
              disabled={
                !destinations.some(({ publicKey }) => publicKey === copyHost) ||
                working
              }
              pending={copying}
              onClick={() => void onCopy()}
            >
              <Copy className="size-3.5" aria-hidden="true" />
              {t("Copy to another Host")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TeamHistorySheet({
  open,
  error,
  onOpenChange,
  record,
  historyVersion,
  onSelectVersion,
  formatDate,
  working,
  restoring,
  onSaveMemo,
  onRestore,
}: {
  open: boolean;
  error: string;
  onOpenChange: (open: boolean) => void;
  record?: EditableTeamRecord;
  historyVersion: number | null;
  onSelectVersion: (version: number) => void;
  formatDate: (value: string) => string;
  working: boolean;
  restoring: boolean;
  onSaveMemo: (version: number, memo: string) => Promise<boolean>;
  onRestore: () => void;
}) {
  const { t, catalogs } = useI18n();
  const cliName = useCliName();
  const modelLabel = useModelLabel();
  const interval = (minutes?: number) =>
    minutes
      ? t(minutes === 1 ? "1 minute" : "{count} minutes").replace(
          "{count}",
          String(minutes),
        )
      : t("Disabled");
  const candidateSummary = (item: Candidate) => {
    const permissions = [item.permission, item.sandbox, ...item.tools]
      .filter(Boolean)
      .join(", ");
    return [
      `${cliName(item.cli) || item.cliName || item.cli} › ${item.model ? modelLabel(item.cli, item.model) : t("Default")}`,
      `Effort: ${item.effort ?? t("Not specified")}`,
      `${t("Speed")}: ${serviceTierLabel(item, catalogs) ?? t("Not specified")}`,
      `${t("Permissions")}: ${permissions || t("Not specified")}`,
    ].join(t(" · "));
  };
  const currentHistory =
    record?.history.find((entry) => entry.team.version === historyVersion) ??
    record?.history[0];

  const mobile = useIsMobile();
  const [showList, setShowList] = useState(false);
  const [memoDrafts, setMemoDrafts] = useState<
    Record<number, TeamMemoDraft | undefined>
  >({});
  const saveMemo = async (version: number, text: string) => {
    const pending = { text, saving: true };
    setMemoDrafts((current) => ({ ...current, [version]: pending }));
    const saved = await onSaveMemo(version, text);
    setMemoDrafts((current) =>
      current[version] === pending
        ? { ...current, [version]: saved ? undefined : { text, error: true } }
        : current,
    );
  };
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const detailOnly =
    mobile && historyVersion !== null && !showList && !!currentHistory;
  useWebBackDepth(Number(open && detailOnly));
  useLayoutEffect(() => {
    if (!open || !mobile || historyVersion === null) return;
    if (detailOnly) back.current?.focus({ preventScroll: true });
    else
      list.current
        ?.querySelector<HTMLButtonElement>('[aria-current="true"]')
        ?.focus();
  }, [open, mobile, historyVersion, detailOnly]);

  const version = currentHistory?.team.version;
  const versionTitle = currentHistory && (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 tabular-nums">
      <span>
        {t("Version {version}").replace("{version}", String(version))}
      </span>
      <time className="text-xs font-normal text-muted-foreground">
        ({formatDate(currentHistory.team.updated)})
      </time>
    </span>
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (restoring) return;
        if (!next) setMemoDrafts({});
        onOpenChange(next);
      }}
    >
      <SheetContent
        showCloseButton={false}
        className="min-w-0 data-[side=right]:w-full data-[side=right]:sm:max-w-none desktop:data-[side=right]:w-[min(60rem,100%)]"
        onEscapeKeyDown={(event) => {
          if (event.isComposing || restoring) event.preventDefault();
          else if (detailOnly) {
            event.preventDefault();
            setShowList(true);
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document
            .querySelector<HTMLButtonElement>(
              ".team-surface:not([hidden]) .team-history-button",
            )
            ?.focus();
        }}
      >
        <SheetHeader className="shrink-0 flex-row items-center gap-2 border-b border-border px-4 py-3 mobile:px-2 mobile:py-1.5 mobile:short-landscape:py-0.5">
          {detailOnly && (
            <Button
              type="button"
              ref={back}
              variant="ghost"
              size="icon-touch"
              className="size-[44px]"
              disabled={restoring}
              aria-label={t("Back")}
              onClick={() => setShowList(true)}
            >
              <ArrowLeft className="size-5" aria-hidden="true" />
            </Button>
          )}
          <div className={cn("min-w-0 flex-1", !detailOnly && "mobile:pl-2")}>
            <SheetTitle className="font-semibold">
              {detailOnly ? (
                versionTitle
              ) : (
                <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
                  {t("Team history")} ·{" "}
                  <MiddleEllipsis
                    text={record?.draft.name ?? ""}
                    className="min-w-0 flex-1 overflow-hidden"
                  />
                </span>
              )}
            </SheetTitle>
            <SheetDescription className={detailOnly ? "sr-only" : undefined}>
              {detailOnly
                ? record?.draft.name
                : t("Select a version to view its contents.")}
            </SheetDescription>
          </div>
          <SheetClose asChild>
            <Button
              type="button"
              variant="ghost"
              size={mobile ? "icon-touch" : "icon-sm"}
              className="mobile:size-[44px]"
              disabled={restoring}
              aria-label={t("Close")}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </SheetClose>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 [overflow-wrap:anywhere]">
          <div
            ref={list}
            className={cn(
              "min-w-0 flex-1 divide-y divide-border-subtle overflow-y-auto desktop:border-r desktop:border-border",
              detailOnly && "hidden",
            )}
            inert={restoring}
          >
            {record?.history.map((entry, index) => (
              <TeamHistoryEntry
                key={entry.team.version}
                entry={entry}
                previous={record.history[index + 1]}
                selected={
                  version === entry.team.version &&
                  (!mobile || historyVersion !== null)
                }
                date={formatDate(entry.team.updated)}
                onSelect={() => {
                  setShowList(false);
                  onSelectVersion(entry.team.version);
                }}
              />
            ))}
          </div>

          {(!mobile || detailOnly) &&
            currentHistory &&
            version !== undefined && (
              <div className="flex min-h-0 min-w-0 flex-[2] flex-col">
                {!mobile && (
                  <h2 className="shrink-0 border-b border-border px-5 py-3 font-heading text-sm font-semibold text-foreground">
                    {versionTitle}
                  </h2>
                )}
                <div
                  key={version}
                  className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-xs leading-relaxed mobile:px-4 mobile:py-3"
                  inert={restoring}
                >
                  {mobile && (
                    <p className="text-muted-foreground">
                      {historySummary(
                        currentHistory,
                        t,
                        record &&
                          record.history[
                            record.history.indexOf(currentHistory) + 1
                          ],
                      )}
                    </p>
                  )}
                  <TeamHistoryMemo
                    entry={currentHistory}
                    draft={memoDrafts[version]}
                    onChange={(text) =>
                      setMemoDrafts((current) => ({
                        ...current,
                        [version]: text === undefined ? undefined : { text },
                      }))
                    }
                    onSaveMemo={(memo) => void saveMemo(version, memo)}
                  />
                  <div className="flex flex-col gap-1">
                    <h3 className="font-heading text-xs font-semibold text-foreground">
                      {currentHistory.team.name}
                    </h3>
                    {currentHistory.team.description && (
                      <p className="whitespace-pre-wrap text-muted-foreground">
                        {currentHistory.team.description}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col gap-1 border-t border-border-subtle pt-3">
                    <h3 className="font-heading text-xs font-semibold text-foreground">
                      {t("Orchestrator")}
                    </h3>
                    <p className="text-muted-foreground">
                      {currentHistory.team.parent.cli
                        ? candidateSummary(currentHistory.team.parent)
                        : t("Not set")}
                    </p>
                    <p className="text-muted-foreground">
                      {t("Allow orchestrator input to children")}:{" "}
                      {t(
                        currentHistory.team.parentInput
                          ? "Enabled"
                          : "Disabled",
                      )}
                    </p>
                    <p className="text-muted-foreground">
                      {t("Check on working children")}:{" "}
                      {interval(currentHistory.team.checkMinutes)}
                    </p>
                    <p className="text-muted-foreground">
                      {t("Remind children waiting on background commands")}:{" "}
                      {interval(
                        currentHistory.team.backgroundWakeMinutes ??
                          defaultBackgroundWakeMinutes,
                      )}
                    </p>
                    {currentHistory.team.instruction && (
                      <p className="whitespace-pre-wrap text-muted-foreground">
                        {currentHistory.team.instruction}
                      </p>
                    )}
                  </div>

                  {currentHistory.team.roles.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-col gap-1.5 border-t border-border-subtle pt-3"
                    >
                      <h3 className="font-heading text-xs font-semibold text-foreground">
                        {r.name}
                      </h3>
                      {r.when && (
                        <p className="whitespace-pre-wrap text-muted-foreground">
                          {r.when}
                        </p>
                      )}
                      <p className="tabular-nums text-muted-foreground">
                        {t("Concurrency limit")}: {r.limit || t("Unlimited")} ·{" "}
                        {t("Reuse child sessions")}:{" "}
                        {t(r.reuse ? "Reuse" : "Do not reuse")} ·{" "}
                        {t("Separate by difficulty")}:{" "}
                        {t(r.split ? "Enabled" : "Disabled")}
                      </p>
                      {DIFFICULTY_LEVELS.map(
                        (level) =>
                          r.candidates[level].length > 0 && (
                            <div key={level} className="flex flex-col gap-0.5">
                              <h4 className="font-medium text-foreground">
                                {t(DIFFICULTY_LABELS[level])}
                              </h4>
                              {r.candidates[level].map((c, idx) => (
                                <p
                                  key={c.id}
                                  className="pl-4 -indent-4 tabular-nums text-muted-foreground"
                                >
                                  {idx + 1}. {candidateSummary(c)}
                                </p>
                              ))}
                            </div>
                          ),
                      )}
                      {r.instruction && (
                        <>
                          <h4 className="font-medium text-foreground">
                            {t("Child instructions")}
                          </h4>
                          <p className="whitespace-pre-wrap text-muted-foreground">
                            {r.instruction}
                          </p>
                        </>
                      )}
                      {r.request && (
                        <>
                          <h4 className="font-medium text-foreground">
                            {t("Request fields")}
                          </h4>
                          <p className="whitespace-pre-wrap text-muted-foreground">
                            {r.request}
                          </p>
                        </>
                      )}
                      {r.report && (
                        <>
                          <h4 className="font-medium text-foreground">
                            {t("Report fields")}
                          </h4>
                          <p className="whitespace-pre-wrap text-muted-foreground">
                            {r.report}
                          </p>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <div className="flex shrink-0 flex-col gap-2 border-t border-border px-5 py-3 mobile:px-4 short-landscape:flex-row short-landscape:items-center short-landscape:py-1.5">
                  <div className="min-w-0 flex-1">
                    {error && (
                      <p
                        role="alert"
                        className="text-xs text-status-failed-text"
                      >
                        {t(error)}
                      </p>
                    )}
                    <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                      {t(
                        "Restoring saves a new version. Started children keep their assigned version.",
                      )}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="h-auto min-h-8 self-end py-1 whitespace-normal mobile:min-h-11 mobile:w-full short-landscape:self-center mobile:short-landscape:w-auto"
                    disabled={
                      version === record?.saved.version ||
                      memoDrafts[version] !== undefined ||
                      working
                    }
                    pending={restoring}
                    data-iori-action="team-restore"
                    onClick={onRestore}
                  >
                    {t("Restore this version")}
                  </Button>
                </div>
              </div>
            )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
