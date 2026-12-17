import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronsUpDown, X } from "lucide-react";
import {
  applyModelReplacementToTeam,
  buildModelReplacementPlan,
  buildReplaceModelRequest,
  evaluateTeamSelection,
  extractUsedModels,
  type Automation,
  type CandidateReplacementNote,
  type ModelRef,
  type ModelReplacementPlan,
  type PermissionValue,
  type Team,
  type TeamModelReplaceResult,
  type TeamReplacementGroup,
  type TeamReplacementItem,
  type UsedModelEntry,
} from "@iori/protocol";
import { connection } from "../../connection.ts";
import { FlatSection } from "../../components/SectionLayout.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.tsx";
import { Spinner } from "../../components/ui/spinner.tsx";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "../../components/ui/toggle-group.tsx";
import { useCliName, useI18n, useModelLabel } from "../context.tsx";
import { ModelPicker } from "../ModelPicker.tsx";
import { PermissionsPopover } from "./CandidateControls.tsx";
import { Field, InlineAlertBanner } from "./EditorPrimitives.tsx";
import {
  DIFFICULTY_LABELS,
  isTeamDirty,
  permissionStatus,
  serviceTierLabel,
  type EditableHostTeams,
} from "./types.ts";

type Translate = (key: string) => string;
type PermissionMap = Record<string, PermissionValue>;
type ChangeSelection = (ids: string[], checked: boolean) => void;

function places(count: number, t: Translate) {
  return count === 1
    ? t("1 place")
    : t("{count} places").replace("{count}", String(count));
}

function usageCounts(entry: UsedModelEntry, all: boolean, t: Translate) {
  if (!all) return places(entry.teamMatchCount, t);
  const teamCounts = (teams: number, matches: number) => {
    if (teams === 1 && matches === 1) return t("1 team · 1 place");
    return t(
      teams === 1
        ? "1 team · {matches} places"
        : "{teams} teams · {matches} places",
    )
      .replace("{teams}", String(teams))
      .replace("{matches}", String(matches));
  };
  const visible = entry.teamCount - entry.hiddenTeamCount;
  return [
    visible > 0 &&
      teamCounts(visible, entry.teamMatchCount - entry.hiddenTeamMatchCount),
    entry.hiddenTeamCount > 0 &&
      `${t("Hidden teams")} ${teamCounts(entry.hiddenTeamCount, entry.hiddenTeamMatchCount)}`,
    entry.automationCount > 0 &&
      t(
        entry.automationCount === 1 ? "1 automation" : "{count} automations",
      ).replace("{count}", String(entry.automationCount)),
    entry.limitValue && t("Limit {limit}").replace("{limit}", entry.limitValue),
  ]
    .filter(Boolean)
    .join(t(" · "));
}

function modelKey({ cli, model }: ModelRef) {
  return JSON.stringify([cli, model]);
}

function replacementTrigger(contextTeamId?: string) {
  const active = document.activeElement;
  const menu = active?.closest('[role="menu"]');
  if (!menu) return active instanceof HTMLElement ? active : null;
  const trigger = menu.getAttribute("aria-labelledby");
  return trigger
    ? document.getElementById(trigger)
    : contextTeamId &&
        document.querySelector<HTMLElement>(
          `.team-surface:not([hidden]) .team-tree-team[data-iori-team-id="${CSS.escape(contextTeamId)}"]`,
        );
}

function ModelChoices({
  all,
  models,
  source,
  target,
  availableModels,
  onSource,
  onTarget,
}: {
  all: boolean;
  models: UsedModelEntry[];
  source?: ModelRef;
  target?: ModelRef;
  availableModels: Record<string, string[]>;
  onSource: (model: ModelRef) => void;
  onTarget: (model: ModelRef) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const cliName = useCliName();
  const modelLabel = useModelLabel();
  const label = (ref: ModelRef) =>
    `${cliName(ref.cli) || ref.cliName || ref.cli} › ${ref.model ? modelLabel(ref.cli, ref.model) : t("Default")}`;
  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      <Field label="replaceModel.From">
        <Select
          value={source ? modelKey(source) : ""}
          disabled={!models.length}
          onValueChange={(key) => {
            const entry = models.find((m) => modelKey(m) === key);
            if (entry)
              onSource({
                cli: entry.cli,
                cliName: cliName(entry.cli) || entry.cliName,
                model: entry.model,
              });
          }}
        >
          <SelectTrigger
            aria-label={t("replaceModel.From")}
            data-iori-action="replace-model-source"
            className="w-full min-w-0 *:data-[slot=select-value]:min-w-0 max-md:min-h-11"
          >
            <SelectValue placeholder={t("Select a model in use")}>
              {source && <span className="truncate">{label(source)}</span>}
            </SelectValue>
          </SelectTrigger>
          <SelectContent className="w-(--radix-select-trigger-width)">
            {models.map((entry) => (
              <SelectItem
                key={modelKey(entry)}
                value={modelKey(entry)}
                textValue={label(entry)}
                className="py-1.5 [overflow-wrap:anywhere] max-md:min-h-11"
              >
                <span className="flex min-w-0 flex-col gap-0.5 whitespace-normal">
                  <span>{label(entry)}</span>
                  <span className="text-2xs text-muted-foreground tabular-nums">
                    {usageCounts(entry, all, t)}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field label="To">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="w-full min-w-0 justify-between border-input px-2.5 font-normal max-md:min-h-11"
              role="combobox"
              aria-expanded={open}
              aria-label={t("To")}
              title={target && label(target)}
              data-iori-action="replace-model-target"
            >
              <span className="truncate">
                {target ? label(target) : t("Select replacement model")}
              </span>
              <ChevronsUpDown
                className="size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className="team-search-popover max-h-(--radix-popover-content-available-height) w-[min(500px,calc(100vw-2rem))] gap-0 overflow-hidden p-0"
            align="end"
            collisionPadding={16}
            onEscapeKeyDown={(event) => {
              if (event.isComposing) event.preventDefault();
            }}
          >
            <ModelPicker
              availableModels={availableModels}
              recent={all ? [] : models}
              selected={
                target && { ...target, id: "target", tools: [], minimum: "" }
              }
              onSelect={({ cli, name: model }) => {
                onTarget({ cli, cliName: cliName(cli), model });
                setOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      </Field>
    </div>
  );
}

function formatPermissionSummary(
  { permission, sandbox, tools }: PermissionValue,
  t: Translate,
) {
  return (
    [permission, sandbox, ...tools].filter(Boolean).join(" · ") ||
    t("Not specified")
  );
}

function PermissionMapping({
  plan,
  values,
  onChange,
}: {
  plan: ModelReplacementPlan;
  values: PermissionMap;
  onChange: (values: PermissionMap) => void;
}) {
  const { t, catalogs, loadingModels, retryModels } = useI18n();
  if (plan.sameCli || !plan.distinctPermissions.length) return null;
  const cli = plan.target.cli;
  const status = permissionStatus(catalogs[cli], loadingModels[cli]);
  if (status === "Could not load permission options." && retryModels)
    return (
      <InlineAlertBanner
        message={t(status)}
        actionLabel={t("Retry")}
        onAction={() => retryModels(cli)}
      />
    );
  if (!catalogs[cli]?.permissions.length)
    return (
      <p className="text-xs text-muted-foreground" role="status">
        {t(
          status ??
            "The target CLI has no permission options. Permissions will be cleared.",
        )}
      </p>
    );
  return (
    <FlatSection
      title={t("Permission mapping")}
      description={t(
        "Permissions differ by CLI and are not carried over automatically. Choose target permissions for each source permission as needed.",
      )}
    >
      {plan.distinctPermissions.map(({ key, value, count }) => {
        const mapped = values[key] ?? { tools: [] };
        return (
          <div
            key={key}
            className="grid min-w-0 items-center gap-2 py-2 text-xs md:grid-cols-2"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-2">
              <span className="font-mono">
                {formatPermissionSummary(value, t)}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {places(count, t)}
              </span>
            </div>
            <PermissionsPopover
              item={{ ...plan.target, id: key, minimum: "", ...mapped }}
              onChange={(changes) =>
                onChange({ ...values, [key]: { ...mapped, ...changes } })
              }
            />
          </div>
        );
      })}
    </FlatSection>
  );
}

function ChangeNotes({
  item,
}: {
  item: Pick<TeamReplacementItem, "notes" | "before">;
}) {
  const { t, catalogs } = useI18n();
  function noteText(note: CandidateReplacementNote) {
    switch (note.kind) {
      case "effort-cleared":
        return t("Effort: {from} → Not specified").replace(
          "{from}",
          () => note.from,
        );
      case "speed-cleared":
        return t("Speed: {from} → Not specified").replace(
          "{from}",
          () => serviceTierLabel(item.before, catalogs) ?? note.from,
        );
      case "usage-windows-reset":
        return t("Usage window → Auto");
      case "usage-cleared":
        return t("Usage settings → None");
      case "permission-changed":
        return t("Permissions: {from} → {to}").replace(
          /\{from\}|\{to\}/gu,
          (key) =>
            formatPermissionSummary(key === "{from}" ? note.from : note.to, t),
        );
      case "duplicate-removed":
        return <Badge variant="waiting">{t("Removed as duplicate")}</Badge>;
    }
  }
  return item.notes.map((note) => (
    <span key={note.kind} className="text-2xs text-muted-foreground">
      {noteText(note)}
    </span>
  ));
}

function SelectionRow({
  checked,
  disabled,
  onChange,
  children,
}: {
  checked: boolean | "indeterminate";
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-8 min-w-0 cursor-pointer items-center gap-2 py-1 text-xs has-disabled:cursor-default max-md:min-h-10">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onChange(value === true)}
        className="data-[state=indeterminate]:border-primary data-[state=indeterminate]:text-primary data-[state=indeterminate]:[&_svg]:hidden data-[state=indeterminate]:before:h-0.5 data-[state=indeterminate]:before:w-2 data-[state=indeterminate]:before:bg-current"
      />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        {children}
      </span>
    </label>
  );
}

function TeamPreview({
  group,
  selectedIds,
  onChange,
}: {
  group: TeamReplacementGroup;
  selectedIds: Set<string>;
  onChange: ChangeSelection;
}) {
  const { t } = useI18n();
  const { items, removedDuplicates, replacedCount } = evaluateTeamSelection(
    group,
    selectedIds,
  );
  const location = (item: TeamReplacementItem) =>
    item.kind === "parent"
      ? t("Orchestrator")
      : [
          item.roleName,
          t(DIFFICULTY_LABELS[item.difficulty!]),
          t("#{position}").replace("{position}", String(item.position)),
        ].join(" › ");
  const row = (item: TeamReplacementItem) => (
    <>
      <span>
        {location(item)}
        {item.splitOff && ` ${t("(Separate by difficulty is off)")}`}
      </span>
      <ChangeNotes item={item} />
    </>
  );
  return (
    <div className="py-1">
      <SelectionRow
        checked={
          replacedCount === 0
            ? false
            : replacedCount === items.length
              ? true
              : "indeterminate"
        }
        disabled={group.dirty}
        onChange={(checked) =>
          onChange(
            items.map((item) => item.id),
            checked,
          )
        }
      >
        <strong className="font-semibold">{group.teamName}</strong>
        {group.dirty && (
          <span className="text-muted-foreground">
            {t("Has unsaved changes. Save or undo first to include it.")}
          </span>
        )}
      </SelectionRow>
      <div className="pl-6">
        {items.map((item) => (
          <SelectionRow
            key={item.id}
            checked={selectedIds.has(item.id)}
            disabled={group.dirty}
            onChange={(checked) => onChange([item.id], checked)}
          >
            {row(item)}
          </SelectionRow>
        ))}
        {removedDuplicates
          .filter((removed) => !items.some((item) => item.id === removed.id))
          .map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center gap-2 py-1 pl-6 text-xs"
            >
              {row(item)}
            </div>
          ))}
      </div>
    </div>
  );
}

export function ModelReplaceDialog({
  host,
  data,
  contextTeamId,
  initialSource,
  availableModels,
  onReloadTeams,
  onApplyDraft,
  onSaved,
  onClose,
}: {
  host: string;
  data: EditableHostTeams;
  contextTeamId?: string;
  initialSource?: ModelRef;
  availableModels: Record<string, string[]>;
  onReloadTeams: () => Promise<boolean>;
  onApplyDraft: (draft: Team, count: number) => void;
  onSaved: (
    result: Extract<TeamModelReplaceResult, { teams: unknown }>,
    count: number,
    copyRequested: boolean,
  ) => void;
  onClose: () => void;
}) {
  const { t, clis, catalogs, usageClis } = useI18n();
  const [returnFocus] = useState(() => replacementTrigger(contextTeamId));
  const [scope, setScope] = useState(contextTeamId ? "team" : "all");
  const [source, setSource] = useState(initialSource);
  const [target, setTarget] = useState<ModelRef>();
  const [permissionMap, setPermissionMap] = useState<PermissionMap>({});
  const [selection, setSelection] = useState(new Map<string, boolean>());
  const [automations, setAutomations] = useState<Automation[] | "error">();
  const [refresh, setRefresh] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [conflicts, setConflicts] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const all = scope === "all";

  useEffect(() => {
    if (!all) return;
    let active = true;
    void connection.requestHost(host, "automation.list", {}).then(
      (response) => {
        if (active)
          setAutomations(response?.ok ? response.result.automations : "error");
      },
      () => {
        if (active) setAutomations("error");
      },
    );
    return () => {
      active = false;
    };
  }, [host, all, refresh]);

  const record = data.teams.find((r) => r.saved.id === contextTeamId);
  const { models, same, used, plan } = useMemo(() => {
    const teams = all
      ? data.teams
      : record
        ? [{ saved: record.draft, hidden: false }]
        : [];
    const extras = all
      ? {
          automations: Array.isArray(automations) ? automations : [],
          limits: data.limits,
        }
      : {};
    const models = extractUsedModels({
      teams,
      ...extras,
      cliOrder: clis.map((cli) => cli.id),
    });
    const used = source && models.some((m) => modelKey(m) === modelKey(source));
    const same = source && target && modelKey(source) === modelKey(target);
    const cli = clis.find((c) => c.id === target?.cli);
    const plan =
      source && used && target && !same
        ? buildModelReplacementPlan({
            teams: teams.map(({ saved, hidden }) => ({
              id: saved.id,
              definition: saved,
              version: saved.version,
              hidden,
            })),
            ...(all
              ? {
                  dirtyTeamIds: new Set(
                    data.teams.filter(isTeamDirty).map((r) => r.saved.id),
                  ),
                }
              : {}),
            ...extras,
            includeAutomations: all,
            includeLimitCopy: all,
            source,
            target,
            targetCatalog: catalogs[target.cli],
            targetUsage: cli?.usage,
            targetSupportsUsage:
              cli?.supportsUsage ?? usageClis?.includes(target.cli) ?? false,
            permissionMap,
          })
        : undefined;

    return { models, same, used, plan };
  }, [
    all,
    data,
    record,
    automations,
    source,
    target,
    clis,
    catalogs,
    usageClis,
    permissionMap,
  ]);

  // Apply explicit choices over the defaults so late Automations can join the preview.
  const selectedIds = new Set(plan?.defaultSelectedIds);
  for (const [id, checked] of selection) if (!checked) selectedIds.delete(id);
  for (const group of plan?.teams ?? []) {
    if (group.hidden && !group.dirty)
      for (const item of group.items)
        if (selection.get(item.id)) selectedIds.add(item.id);
  }
  const changeSelection: ChangeSelection = (ids, checked) => {
    const next = new Map(selection);
    for (const id of ids) next.set(id, checked);
    setSelection(next);
  };
  const resetChoices = () => {
    setSelection(new Map());
    setPermissionMap({});
    setFailed(false);
    setConflicts(undefined);
  };
  const retryAutomations = () => {
    setAutomations(undefined);
    setRefresh((n) => n + 1);
  };
  const reload = async () => {
    setReloading(true);
    setFailed(false);
    retryAutomations();
    if (await onReloadTeams()) setConflicts(undefined);
    else setFailed(true);
    setReloading(false);
  };

  const submit = async () => {
    if (!plan || !selectedIds.size || submitting || reloading) return;
    if (!all) {
      if (!record || !plan.teams.length) return;
      const { definition, replacedCount } = applyModelReplacementToTeam(
        record.draft,
        plan.teams[0],
        selectedIds,
      );
      onApplyDraft({ ...record.draft, ...definition }, replacedCount);
      return;
    }
    const request = buildReplaceModelRequest(plan, selectedIds);
    if (!request) return;
    setSubmitting(true);
    setFailed(false);
    setConflicts(undefined);
    try {
      const response = await connection.requestHost(
        host,
        "teams.model.replace",
        request,
      );
      if (!response?.ok) throw new Error();
      const result = response.result;
      if ("conflicts" in result) {
        setConflicts(
          result.conflicts.map((conflict) =>
            conflict.kind === "team"
              ? plan.teams.find((group) => group.teamId === conflict.teamId)!
                  .teamName
              : plan.automations.find(
                  (item) => item.automationId === conflict.automationId,
                )!.automationName,
          ),
        );
      } else {
        const count =
          request.teams.reduce((sum, team) => sum + team.replacedCount, 0) +
          result.automations.length;
        onSaved(result, count, !!request.limitCopy);
      }
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };

  const loading = all && automations === undefined;
  const showAutomations =
    all && (loading || automations === "error" || !!plan?.automations.length);
  const teamPreview = (hidden: boolean) =>
    plan?.teams
      .filter((group) => group.hidden === hidden)
      .map((group) => (
        <TeamPreview
          key={group.teamId}
          group={group}
          selectedIds={selectedIds}
          onChange={changeSelection}
        />
      ));
  const copy = plan?.limitCopy;
  const copySelected = !!copy && selectedIds.has(copy.id);
  const replaceCount = selectedIds.size - Number(copySelected);
  const copyOnly = copySelected && !replaceCount;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogContent
        className="dialog-full-screen flex max-h-[min(85dvh,720px)] flex-col overflow-hidden sm:max-w-2xl"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          if (returnFocus && returnFocus.isConnected) {
            event.preventDefault();
            returnFocus.focus({ preventScroll: true });
          }
        }}
        onEscapeKeyDown={(event) => {
          if (event.isComposing || submitting) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (submitting) event.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{t("Replace model")}</DialogTitle>
        </DialogHeader>
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute top-3 right-3"
            aria-label={t("Close")}
            disabled={submitting}
          >
            <X aria-hidden="true" />
          </Button>
        </DialogClose>
        <DialogBody className="min-h-0 flex-1 grid-cols-1 content-start overflow-y-auto [overflow-wrap:anywhere]">
          <DialogDescription>
            {t(
              all
                ? "Save replacements in the selected teams and automations, and copy the concurrency limit if selected."
                : "Apply replacements to this team’s draft. Save the team to keep the changes.",
            )}
          </DialogDescription>
          <fieldset
            disabled={submitting || reloading}
            className="flex min-w-0 flex-col gap-4"
          >
            {contextTeamId && (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="text-xs font-medium">{t("Scope")}</span>
                <ToggleGroup
                  type="single"
                  aria-label={t("Scope")}
                  variant="outline"
                  spacing={0}
                  className="max-w-full"
                  value={scope}
                  onValueChange={(value) => {
                    if (!value || value === scope) return;
                    setScope(value);
                    setAutomations(undefined);
                    resetChoices();
                  }}
                >
                  <ToggleGroupItem
                    value="team"
                    className="shrink whitespace-normal max-md:min-h-11"
                  >
                    {t("This team only")}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="all"
                    className="shrink whitespace-normal max-md:min-h-11"
                  >
                    {t("All teams")}
                  </ToggleGroupItem>
                </ToggleGroup>
                {!all && (
                  <span className="min-w-0 text-xs text-muted-foreground">
                    {record?.draft.name}
                  </span>
                )}
              </div>
            )}
            <ModelChoices
              all={all}
              models={models}
              source={source}
              target={target}
              availableModels={availableModels}
              onSource={(value) => {
                setSource(value);
                resetChoices();
              }}
              onTarget={(value) => {
                if (!target || modelKey(value) !== modelKey(target))
                  resetChoices();
                setTarget(value);
              }}
            />
            {!loading && !models.length && (
              <p role="status" className="text-xs text-muted-foreground">
                {t("No models are configured to replace.")}
              </p>
            )}
            {!loading && source && !used && (
              <p role="status" className="text-xs text-muted-foreground">
                {t("Not used in this scope.")}
              </p>
            )}
            {same && (
              <p role="alert" className="text-xs text-status-waiting-text">
                {t("Choose a different model from the source.")}
              </p>
            )}
            {plan && (
              <>
                <PermissionMapping
                  plan={plan}
                  values={permissionMap}
                  onChange={setPermissionMap}
                />
                <FlatSection title={t("Preview")}>
                  {teamPreview(false)}
                  {plan.teams.some((group) => group.hidden) && (
                    <div className="divide-y divide-border-subtle">
                      <h3 className="py-2 text-xs font-semibold">
                        {t("Hidden teams")}
                      </h3>
                      {teamPreview(true)}
                    </div>
                  )}
                </FlatSection>
              </>
            )}
            {showAutomations && (
              <FlatSection
                title={t("Automations")}
                description={
                  !!plan?.automations.length &&
                  t("No version history. To undo, change these manually.")
                }
              >
                {loading && (
                  <span
                    className="flex items-center gap-2 py-2 text-xs text-muted-foreground"
                    role="status"
                  >
                    <Spinner aria-hidden="true" />
                    {t("Loading Automations")}
                  </span>
                )}
                {automations === "error" && (
                  <InlineAlertBanner
                    message={t(
                      "Could not load Automations. Retry or continue without Automations.",
                    )}
                    actionLabel={t("Retry")}
                    onAction={retryAutomations}
                  />
                )}
                {plan?.automations.map((item) => (
                  <SelectionRow
                    key={item.id}
                    checked={selectedIds.has(item.id)}
                    onChange={(checked) => changeSelection([item.id], checked)}
                  >
                    <span>{item.automationName}</span>
                    <ChangeNotes item={item} />
                  </SelectionRow>
                ))}
              </FlatSection>
            )}
            {copy && (
              <FlatSection
                title={t("Concurrency limit")}
                description={t(
                  "The source model limit stays unchanged. There is no version history. To undo the copy, change the limit in AI Agents.",
                )}
              >
                <SelectionRow
                  checked={selectedIds.has(copy.id)}
                  onChange={(checked) => changeSelection([copy.id], checked)}
                >
                  {t("Set {model} limit to {limit}")
                    .replace("{limit}", copy.limit)
                    .replace("{model}", () => copy.model)}
                </SelectionRow>
              </FlatSection>
            )}
          </fieldset>
        </DialogBody>
        {(conflicts || failed) && (
          <div className="max-h-[25dvh] overflow-y-auto max-md:[&_button]:min-h-11">
            <InlineAlertBanner
              message={
                conflicts && !failed
                  ? [
                      t(
                        "Could not replace models because some items changed or were deleted. Reload and try again.",
                      ),
                      conflicts.join(t(" · ")),
                    ].join(" ")
                  : t(
                      copyOnly
                        ? "Could not copy the limit. Try again."
                        : "Could not replace models. Try again.",
                    )
              }
              actionLabel={conflicts && t("Reload")}
              actionPending={reloading}
              onAction={() => void reload()}
            />
          </div>
        )}
        <DialogFooter className="shrink-0 sm:flex-col-reverse md:flex-row md:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={submitting}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            className="h-auto min-h-8 whitespace-normal max-md:min-h-11"
            disabled={
              !selectedIds.size ||
              submitting ||
              reloading ||
              (all && automations === undefined)
            }
            aria-busy={submitting}
            onClick={() => void submit()}
          >
            {submitting ? (
              <>
                <Spinner aria-hidden="true" />
                {t(copyOnly ? "Saving" : "Replacing")}
              </>
            ) : (
              t(
                copyOnly
                  ? "Copy limit and save"
                  : copySelected
                    ? "Replace {count}, copy limit and save"
                    : all
                      ? "Replace {count} and save"
                      : "Replace {count} (apply to draft)",
              ).replace("{count}", String(replaceCount))
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
