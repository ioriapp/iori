import { defaultFilter } from "cmdk";
import { cn } from "cn";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ArrowLeft, Check, Copy, X } from "lucide-react";
import {
  DndContext,
  type SensorDescriptor,
  type SensorOptions,
} from "@dnd-kit/core";
import {
  defaultBackgroundWakeMinutes,
  type Automation,
  type TeamDefinition,
  type TeamHistorySummary,
  type TeamVersionReadResult,
  type UsageWindowSelection,
} from "@iori/protocol";
import { AsyncState } from "../../components/AsyncState.tsx";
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
  dialogScrollClass,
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
import { formatUsageLength } from "../../usage-format.ts";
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
  optionEntriesSummary,
  serviceTierLabel,
  type ConfirmationState,
  type EditableTeamRecord,
  type SaveConflictState,
} from "./types.ts";

type SaveConflictProps = {
  conflictError: boolean;
  working: boolean;
  onCancel: () => void;
  onReload: () => void;
  onOverwrite: () => void;
  onDiscardDeleted: () => void;
  onSaveAsNew: () => void;
} & (
  | {
      kind: "team";
      saveConflict: SaveConflictState | null;
      formatDate: (value: string) => string;
    }
  | {
      kind: "automation";
      saveConflict: { current: Automation | null } | null;
      changedFields: { label: string; value?: string }[];
    }
);

export function SaveConflictDialog(props: SaveConflictProps) {
  const { t } = useI18n();
  const {
    kind,
    saveConflict,
    conflictError,
    working,
    onCancel,
    onReload,
    onOverwrite,
    onDiscardDeleted,
    onSaveAsNew,
  } = props;
  const team = kind === "team";
  const changed = !!saveConflict?.current;
  const latestHistory = team
    ? (saveConflict?.latestHistory ?? saveConflict?.current?.history?.[0])
    : undefined;
  const title = team
    ? changed
      ? "This team has changed."
      : "This team was deleted."
    : changed
      ? "This automation has changed."
      : "This automation was deleted.";
  const description = team
    ? changed
      ? "Reloading discards unsaved changes on this device. Overwriting saves your changes as a new version and keeps the current version in History."
      : "To keep your changes, save them as a new team."
    : changed
      ? "Reloading discards your unsaved changes. Overwriting discards the external changes."
      : "To keep your changes, save them as a new automation.";
  return (
    <Dialog
      open={!!saveConflict}
      onOpenChange={(open) => {
        if (!open && !working) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        data-iori-view={team ? "team-save-conflict" : undefined}
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (!team) return;
          event.preventDefault();
          document
            .querySelector<HTMLButtonElement>(
              ".team-surface:not([hidden]) .team-save-button",
            )
            ?.focus();
        }}
      >
        <DialogHeader className="pr-0">
          <DialogTitle>{t(title)}</DialogTitle>
          {team && saveConflict?.current && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {[
                t("Version {version}").replace(
                  "{version}",
                  String(saveConflict.current.saved.version),
                ),
                props.formatDate(saveConflict.current.saved.updated),
                latestHistory &&
                  historySummary(
                    latestHistory,
                    t,
                    saveConflict.current.history?.[1],
                  ),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          <DialogDescription>{t(description)}</DialogDescription>
        </DialogHeader>

        {!team && props.changedFields.length > 0 && (
          <DialogBody className="gap-1 text-xs wrap-anywhere">
            <h3 className="font-medium">{t("Changed fields")}</h3>
            <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
              {props.changedFields.map(({ label, value }) => (
                <li key={label}>
                  {t(label)}
                  {value && (
                    <span className="ml-2 text-foreground">{value}</span>
                  )}
                </li>
              ))}
            </ul>
          </DialogBody>
        )}

        {conflictError && (
          <p role="alert" className="text-xs text-status-failed-text">
            {t(
              team
                ? "Could not save the team. Try again."
                : "Could not save the automation. Check its fields and retry.",
            )}
          </p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            data-iori-action={team ? "team-conflict-cancel" : undefined}
            disabled={working}
            className="max-md:w-full"
            onClick={onCancel}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant="outline"
            data-iori-action={
              team
                ? changed
                  ? "team-conflict-reload"
                  : "team-conflict-discard"
                : undefined
            }
            disabled={working}
            className="max-md:w-full"
            onClick={changed ? onReload : onDiscardDeleted}
          >
            {t(changed ? "Reload" : "Discard Changes")}
          </Button>
          <Button
            type="button"
            variant={changed ? "outline" : "default"}
            data-iori-action={
              team
                ? changed
                  ? "team-conflict-overwrite"
                  : "team-conflict-create"
                : undefined
            }
            disabled={working}
            pending={working}
            className="max-md:w-full"
            onClick={changed ? onOverwrite : onSaveAsNew}
          >
            {t(
              changed
                ? "Overwrite"
                : team
                  ? "Save as New Team"
                  : "Save as New Automation",
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LeaveConfirmDialog({
  open,
  dirty,
  saving,
  onCancel,
  onDiscard,
  onSave,
}: {
  open: boolean;
  dirty: boolean;
  saving: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  return (
    <UnsavedChangesDialog
      open={open}
      t={t}
      saving={saving}
      description={t(
        dirty
          ? "Changes to this team have not been saved."
          : "Changes to these settings have not been saved.",
      )}
      onCancel={onCancel}
      onDiscard={onDiscard}
      onSave={onSave}
    />
  );
}

export function ChangeConfirmDialog({
  confirmation,
  error,
  working,
  onClose,
  onConfirm,
}: {
  confirmation: Pick<ConfirmationState, "title" | "text"> | null;
  error: string;
  working: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useI18n();
  const discard = confirmation?.title === "Discard changes?";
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
          <DialogDescription className="wrap-anywhere">
            {confirmation?.text}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p className="text-xs text-status-failed-text" role="alert">
            {t(error)}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="max-md:w-full"
            disabled={working}
            onClick={onClose}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-iori-action={
              discard
                ? "discard-changes-confirm"
                : confirmation?.title === "Delete team?"
                  ? "team-delete-confirm"
                  : "role-delete-confirm"
            }
            pending={working}
            className="max-md:w-full"
            onClick={() => void onConfirm()}
          >
            {t(discard ? "Discard changes" : "Delete")}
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

  const [search, setSearch] = useState("");
  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);
  const isExisting = teamSource.startsWith("existing:");
  const id = teamSource.slice(teamSource.indexOf(":") + 1);
  const selectedLabel = isExisting
    ? teams.find((team) => team.saved.id === id)?.saved.name
    : Object.hasOwn(templates, id)
      ? t(TEMPLATE_LABELS[id] ?? id)
      : undefined;
  const selectedVisible =
    selectedLabel !== undefined &&
    (!search || defaultFilter(teamSource, search, [selectedLabel]) > 0);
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
        frame="work"
        className="w-full sm:max-w-170"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("New team")}</DialogTitle>
        </DialogHeader>

        <DialogBody inert={creating} className="flex flex-col">
          <Command className="flex min-h-44 flex-1 flex-col rounded-md border border-border bg-background p-0">
            <CommandInput
              value={search}
              onValueChange={setSearch}
              placeholder={t("Search")}
            />
            <div className="relative flex min-h-0 flex-1 flex-col">
              <CommandList
                ref={mountSourceList}
                onScroll={updateSourceShadow}
                showScrollbar
                className="max-h-none min-h-0 flex-1"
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
                        <span className="min-w-0 wrap-anywhere">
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
            disabled={working || !selectedVisible}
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
      <DialogContent
        frame="work-compact"
        className="sm:max-w-md"
        closeDisabled={copying}
      >
        <DialogHeader>
          <DialogTitle>{t("Copy to another Host")}</DialogTitle>
        </DialogHeader>
        <DialogBody className="grid-cols-1 wrap-anywhere">
          <DialogDescription className="wrap-anywhere">
            {copyTeam?.name}
          </DialogDescription>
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
        </DialogBody>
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

function useTeamHistory(host: string, record?: EditableTeamRecord) {
  const teamId = record?.saved.id;
  const savedVersion = record?.saved.version;
  const connectionId = useSyncExternalStore(connection.subscribe, () =>
    teamId && connection.getSnapshot().connectedHosts.includes(host)
      ? connection.connectionIdOf(host)
      : undefined,
  );
  const generation = useRef(0);
  const [entries, setEntries] = useState<TeamHistorySummary[]>([]);
  const [next, setNext] = useState<number>();
  const [mode, setMode] = useState<"loading" | "error" | "ready">("loading");
  const [selected, setSelected] = useState<number>();
  const more = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (beforeVersion?: number) => {
      if (!teamId) return;
      const request = generation.current;
      setMode("loading");
      const response = await connection
        .requestHost(host, "teams.versions.list", {
          teamId,
          limit: 50,
          ...(beforeVersion === undefined ? {} : { beforeVersion }),
        })
        .catch(() => undefined);
      if (generation.current !== request) return;
      if (!response?.ok) {
        setMode("error");
        return;
      }
      const page = response.result;
      setEntries((current) => [...current, ...page.entries]);
      setNext(page.nextBeforeVersion);
      setMode("ready");
    },
    [host, teamId],
  );

  // A memo can change without a new version. Start a fresh list on every open.
  useLayoutEffect(() => {
    setEntries([]);
    setNext(undefined);
    setSelected(undefined);
    if (teamId && connectionId) void load();
    else if (teamId) setMode("error");
    return () => {
      generation.current++;
    };
  }, [teamId, savedVersion, connectionId, load]);

  useEffect(() => {
    const target = more.current;
    if (!target || next === undefined || mode !== "ready") return;
    const request = generation.current;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || generation.current !== request) return;
      observer.disconnect();
      void load(next);
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [next, mode, load]);

  const updateMemo = async (
    version: number,
    saving: Promise<{ memo?: string } | undefined>,
  ) => {
    const request = generation.current;
    const saved = await saving;
    if (saved && request === generation.current) {
      setEntries((current) =>
        current.map((entry) =>
          entry.version === version ? { ...entry, memo: saved.memo } : entry,
        ),
      );
    }
    return !!saved;
  };
  return {
    entries,
    selected,
    setSelected,
    mode,
    more,
    next,
    retry: () => void load(next),
    updateMemo,
  };
}

function useVersionPreview(host: string, teamId?: string, version?: number) {
  const [preview, setPreview] = useState<TeamVersionReadResult>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => {
    setPreview(undefined);
    setFailed(false);
    if (!teamId || version === undefined) return;
    let active = true;
    void connection
      .requestHost(host, "teams.version.read", { teamId, version })
      .then((response) => {
        if (!active) return;
        if (response?.ok) setPreview(response.result);
        else setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [host, teamId, version, attempt]);
  return { preview, failed, retry: () => setAttempt((value) => value + 1) };
}

function formatUsageWindow(selection: UsageWindowSelection) {
  return `${selection.name ? `${selection.name} ` : ""}${formatUsageLength(selection.minutes)}`;
}

export function TeamHistorySheet({
  host,
  teams,
  open,
  error,
  onClose,
  record,
  onSelectVersion,
  formatDate,
  working,
  restoring,
  onSaveMemo,
  onRestore,
}: {
  host: string;
  teams: EditableTeamRecord[];
  open: boolean;
  error: string;
  onClose: () => void;
  record?: EditableTeamRecord;
  onSelectVersion: () => void;
  formatDate: (value: string) => string;
  working: boolean;
  restoring: boolean;
  onSaveMemo: (
    version: number,
    memo: string,
  ) => Promise<{ memo?: string } | undefined>;
  onRestore: (version: number) => void;
}) {
  const { t, catalogs } = useI18n();
  const mobile = useIsMobile();
  const history = useTeamHistory(host, open ? record : undefined);
  const [showList, setShowList] = useState(false);
  const selected =
    history.entries.find((entry) => entry.version === history.selected) ??
    (mobile ? undefined : history.entries[0]);
  const detailOnly = mobile && !!selected && !showList;
  const version = selected?.version;
  // A role can also be named Parent. The Host records the orchestrator first.
  const parentInstructions = selected?.parentInstructionChanged
    ? selected.changes?.findIndex(
        (item) => item.name === "Parent" && item.item === "Instructions",
      )
    : undefined;
  const { preview, failed, retry } = useVersionPreview(
    host,
    open ? record?.saved.id : undefined,
    !mobile || detailOnly ? version : undefined,
  );
  const currentHistory = preview?.entry;
  const cliName = useCliName();
  const modelLabel = useModelLabel();
  const interval = (minutes?: number) =>
    minutes
      ? t(minutes === 1 ? "1 minute" : "{count} minutes").replace(
          "{count}",
          String(minutes),
        )
      : t("Disabled");
  const executionSummary = (item: Candidate) => {
    const permissions = [item.permission, item.sandbox, ...item.tools]
      .filter(Boolean)
      .join(", ");
    return [
      `${cliName(item.cli) || preview?.cliNames?.[item.cli] || item.cliName || item.cli} › ${item.model ? modelLabel(item.cli, item.model) : t("Default")}`,
      `Effort: ${item.effort ?? t("Not specified")}`,
      `${t("Speed")}: ${serviceTierLabel(item, catalogs) ?? t("Not specified")}`,
      `${t("Permissions")}: ${permissions || t("Not specified")}`,
      ...optionEntriesSummary(item, catalogs, t).map(
        ({ label, valueLabel }) => `${label}: ${valueLabel}`,
      ),
    ].join(t(" · "));
  };
  const candidateSummary = (item: Candidate) => {
    let minimum = item.minimum ? `${item.minimum}%` : t("None");
    if (item.minimum && item.minimumWindow)
      minimum += ` (${formatUsageWindow(item.minimumWindow)})`;
    let pace = item.paceMargin ? `+${item.paceMargin}%` : t("None");
    if (item.paceMargin && item.paceWindows?.length)
      pace += ` (${item.paceWindows.map(formatUsageWindow).join(t(" · "))})`;
    return [
      executionSummary(item),
      `${t("Minimum remaining")}: ${minimum}`,
      `${t("Consumption pace")}: ${pace}`,
    ].join(t(" · "));
  };
  const [memoDrafts, setMemoDrafts] = useState<
    Map<string, Record<number, TeamMemoDraft>>
  >(() => new Map());
  useEffect(() => {
    setMemoDrafts((current) => {
      if (!current.size) return current;
      const ids = new Set(
        teams.filter((team) => !team.deleted).map((team) => team.saved.id),
      );
      const next = new Map([...current].filter(([id]) => ids.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [teams]);
  const changeMemo = (draft?: TeamMemoDraft, pending?: TeamMemoDraft) => {
    if (!currentHistory) return;
    const { id, version } = currentHistory.team;
    setMemoDrafts((current) => {
      if (pending && current.get(id)?.[version] !== pending) return current;
      const versions = { ...current.get(id) };
      if (draft) versions[version] = draft;
      else delete versions[version];
      const next = new Map(current);
      if (Object.keys(versions).length) next.set(id, versions);
      else next.delete(id);
      return next;
    });
  };
  const saveMemo = async (version: number, text: string) => {
    const pending = { text, saving: true };
    changeMemo(pending);
    const saved = await history.updateMemo(version, onSaveMemo(version, text));
    changeMemo(saved ? undefined : { text, error: true }, pending);
  };
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useWebBackDepth(Number(open && detailOnly));
  useLayoutEffect(() => {
    if (!open || !mobile || history.selected === undefined) return;
    if (detailOnly) back.current?.focus({ preventScroll: true });
    else
      list.current
        ?.querySelector<HTMLButtonElement>('[aria-current="true"]')
        ?.focus();
  }, [open, mobile, history.selected, detailOnly]);

  const versionTitle = selected && (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 tabular-nums">
      <span>
        {t("Version {version}").replace("{version}", String(version))}
      </span>
      <time className="text-xs font-normal text-muted-foreground">
        ({formatDate(selected.updated)})
      </time>
    </span>
  );

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!restoring && !next) onClose();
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
              size="icon"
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
              size="icon"
              disabled={restoring}
              aria-label={t("Close")}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </SheetClose>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 wrap-anywhere">
          <div
            ref={list}
            className={cn(
              "min-w-0 flex-1 divide-y divide-border-subtle desktop:w-1/3 desktop:flex-none desktop:border-r desktop:border-border",
              dialogScrollClass,
              detailOnly && "hidden",
            )}
            inert={restoring}
          >
            {history.entries.map((entry) => (
              <TeamHistoryEntry
                key={entry.version}
                entry={entry}
                selected={version === entry.version}
                date={formatDate(entry.updated)}
                onSelect={() => {
                  setShowList(false);
                  history.setSelected(entry.version);
                  onSelectVersion();
                }}
              />
            ))}
            {history.next !== undefined && history.mode === "ready" && (
              <div ref={history.more} className="h-px" aria-hidden="true" />
            )}
            <AsyncState
              mode={history.mode}
              t={t}
              compact
              emptyTitle=""
              errorTitle={t("Could not load history")}
              onRetry={history.retry}
            >
              {null}
            </AsyncState>
          </div>

          {(!mobile || detailOnly) && selected && !currentHistory && (
            <div className={cn("min-w-0 flex-2", dialogScrollClass)}>
              <AsyncState
                mode={failed ? "error" : "loading"}
                t={t}
                compact
                emptyTitle=""
                errorTitle={t("Could not load history")}
                onRetry={retry}
              >
                {null}
              </AsyncState>
            </div>
          )}
          {(!mobile || detailOnly) &&
            currentHistory &&
            selected &&
            version !== undefined && (
              <div className="flex min-h-0 min-w-0 flex-2 flex-col">
                {!mobile && (
                  <h2 className="shrink-0 border-b border-border px-5 py-3 font-heading text-sm font-semibold text-foreground">
                    {versionTitle}
                  </h2>
                )}
                <div
                  key={version}
                  className={cn(
                    "flex min-h-0 flex-1 flex-col gap-3 px-5 py-4 text-xs leading-relaxed mobile:px-4 mobile:py-3",
                    dialogScrollClass,
                  )}
                  inert={restoring}
                >
                  {selected.changes?.length &&
                  !selected.replacedModel &&
                  selected.restoredFrom === undefined ? (
                    <ul className="space-y-1 border-l-2 border-primary bg-accent/40 px-3 py-2 text-foreground">
                      {selected.changes.map((change, index) => (
                        <li key={index}>
                          {historySummary(
                            {
                              ...selected,
                              overwrote:
                                index === 0 ? selected.overwrote : undefined,
                              parentInstructionChanged:
                                index === parentInstructions,
                              changes: [change],
                            },
                            t,
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="font-medium text-foreground">
                      {historySummary(selected, t)}
                    </p>
                  )}
                  <TeamHistoryMemo
                    entry={selected}
                    draft={memoDrafts.get(currentHistory.team.id)?.[version]}
                    onChange={(text) =>
                      changeMemo(text === undefined ? undefined : { text })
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
                        ? executionSummary(currentHistory.team.parent)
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
                    className="h-auto min-h-7 self-end py-1 whitespace-normal mobile:w-full short-landscape:self-center mobile:short-landscape:w-auto"
                    disabled={
                      version === history.entries[0]?.version || working
                    }
                    pending={restoring}
                    data-iori-action="team-restore"
                    onClick={() => onRestore(version)}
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
