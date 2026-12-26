import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronsUpDown, SquareCheck, X } from "lucide-react";
import {
  applyModelReplacementToTeam,
  buildModelReplacementPlan,
  buildReplaceModelRequest,
  evaluateTeamSelection,
  extractUsedModels,
  modelReplacementPermissions,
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
import { MiddleEllipsis } from "../../MiddleEllipsis.tsx";
import { FlatSection } from "../../components/SectionLayout.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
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
import {
  resolveCandidateUsage,
  usageTargetLabel,
  usageUnavailableMessage,
} from "../usage-source-options.ts";
import { PermissionsPopover } from "./CandidateControls.tsx";
import {
  Field,
  InlineAlertBanner,
  wrappingSelectClass,
} from "./EditorPrimitives.tsx";
import {
  DIFFICULTY_LABELS,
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

function useModelRefLabel() {
  const { t } = useI18n();
  const cliName = useCliName();
  const modelLabel = useModelLabel();
  return (ref: ModelRef) =>
    `${cliName(ref.cli) || ref.cliName || ref.cli} › ${ref.model ? modelLabel(ref.cli, ref.model) : t("Default")}`;
}

function selectedReplacements(
  plan: ModelReplacementPlan,
  selectedIds: ReadonlySet<string>,
) {
  const entry: UsedModelEntry = {
    ...plan.source,
    teamCount: 0,
    teamMatchCount: 0,
    hiddenTeamCount: 0,
    hiddenTeamMatchCount: 0,
    automationCount: 0,
  };
  const countSelected = (items: { id: string }[]) =>
    items.filter(({ id }) => selectedIds.has(id)).length;
  let total = plan.automations.length;
  for (const group of plan.teams) {
    total += group.items.length;
    const matches = countSelected(group.items);
    if (!matches) continue;
    entry.teamCount++;
    entry.teamMatchCount += matches;
    if (group.hidden) {
      entry.hiddenTeamCount++;
      entry.hiddenTeamMatchCount += matches;
    }
  }
  entry.automationCount = countSelected(plan.automations);
  if (plan.limitCopy && selectedIds.has(plan.limitCopy.id))
    entry.limitValue = plan.limitCopy.limit;
  return {
    entry,
    permissions: new Map(
      modelReplacementPermissions(plan, selectedIds).map(({ key, count }) => [
        key,
        count,
      ]),
    ),
    total,
  };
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
  const label = useModelRefLabel();
  const fieldClass =
    "short-landscape:grid short-landscape:grid-cols-[auto_minmax(0,1fr)] short-landscape:items-center";
  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-2 short-landscape:grid-cols-2">
      <Field label="replaceModel.From" className={fieldClass}>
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
            className={wrappingSelectClass}
          >
            <SelectValue placeholder={t("Select a model in use")}>
              {source && <span className="min-w-0">{label(source)}</span>}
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
      <Field label="To" className={fieldClass}>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-8 w-full min-w-0 justify-between border-input px-2.5 py-1 text-left font-normal whitespace-normal [overflow-wrap:anywhere] mobile:min-h-10"
              role="combobox"
              aria-expanded={open}
              aria-label={t("To")}
              title={target && label(target)}
              data-iori-action="replace-model-target"
            >
              <span className="min-w-0">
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
  selected,
  values,
  onChange,
}: {
  plan: ModelReplacementPlan;
  selected: ReadonlyMap<string, number>;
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
        "Permissions differ by CLI and are not carried over automatically.",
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
              <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums">
                <SquareCheck className="size-3.5" aria-label={t("Select")} />
                {selected.get(key) ?? 0} / {places(count, t)}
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
      case "option-cleared": {
        const field = catalogs[item.before.cli]?.options?.find(
          ({ key }) => key === note.key,
        );
        const choice = field?.values.find(({ id }) => id === note.from);
        const label = field ? t(field.label) : note.key;
        const from = choice ? t(choice.label) : note.from;
        return t("{label}: {from} → Not specified").replace(
          /\{label\}|\{from\}/gu,
          (key) => (key === "{label}" ? label : from),
        );
      }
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
  return item.notes.flatMap((note) => {
    if (note.kind === "usage-source-changed") {
      return [
        <span key={note.kind} className="text-2xs text-muted-foreground">
          {t("Usage: {from} → {to}").replace(/\{from\}|\{to\}/gu, (key) =>
            key === "{from}" ? note.from : note.to,
          )}
        </span>,
        ...(note.windowsReset
          ? [
              <span
                key={`${note.kind}-windows`}
                className="text-2xs text-muted-foreground"
              >
                {t("Usage windows → Auto")}
              </span>,
            ]
          : []),
      ];
    }
    return [
      <span
        key={
          note.kind === "option-cleared"
            ? JSON.stringify([note.key, note.from])
            : note.kind
        }
        className="text-2xs text-muted-foreground"
      >
        {noteText(note)}
      </span>,
    ];
  });
}

function SelectionRow({
  checked,
  onChange,
  children,
}: {
  checked: boolean | "indeterminate";
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-8 min-w-0 cursor-pointer items-center gap-2 py-1 text-xs has-disabled:cursor-default max-md:min-h-10">
      <Checkbox
        checked={checked}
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
  const savedItems = new Map(group.saved?.items.map((item) => [item.id, item]));
  const row = (item: TeamReplacementItem) => {
    // Replacing across teams also changes saved options already edited in the draft.
    const savedNotes = savedItems
      .get(item.id)
      ?.notes.filter(
        (note) =>
          note.kind === "option-cleared" &&
          !item.notes.some(
            (draft) =>
              draft.kind === "option-cleared" &&
              draft.key === note.key &&
              draft.from === note.from,
          ),
      );
    return (
      <>
        <span>
          {location(item)}
          {item.splitOff && ` ${t("(Separate by difficulty is off)")}`}
        </span>
        <ChangeNotes
          item={
            savedNotes?.length
              ? { before: item.before, notes: [...item.notes, ...savedNotes] }
              : item
          }
        />
      </>
    );
  };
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
        onChange={(checked) =>
          onChange(
            items.map((item) => item.id),
            checked,
          )
        }
      >
        <strong className="font-semibold">{group.teamName}</strong>
      </SelectionRow>
      <div className="pl-6">
        {items.map((item) => (
          <SelectionRow
            key={item.id}
            checked={selectedIds.has(item.id)}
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
    result: Extract<TeamModelReplaceResult, { teams: unknown }> | undefined,
    plan: ModelReplacementPlan,
    selectedIds: ReadonlySet<string>,
    savedCount: number,
  ) => void;
  onClose: () => void;
}) {
  const { t, clis, cliNames, catalogs, usageClis, usageSources } = useI18n();
  const label = useModelRefLabel();
  const [returnFocus] = useState(() => replacementTrigger(contextTeamId));
  const [scope, setScope] = useState(contextTeamId ? "team" : "all");
  const [source, setSource] = useState(initialSource);
  const [target, setTarget] = useState<ModelRef>();
  const [permissionMap, setPermissionMap] = useState<PermissionMap>({});
  const [selection, setSelection] = useState(new Map<string, boolean>());
  const [automations, setAutomations] = useState<Automation[] | "error">();
  const [refresh, setRefresh] = useState(0);
  const [submitted, setSubmitted] = useState<ModelReplacementPlan>();
  const submitting = !!submitted;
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
  const {
    models,
    same,
    used,
    plan: preview,
    targetUsage,
  } = useMemo(() => {
    const teams = all ? data.teams : record ? [record] : [];
    const extras = all
      ? {
          automations: Array.isArray(automations) ? automations : [],
          limits: data.limits,
        }
      : {};
    const models = extractUsedModels({
      teams: teams.map(({ draft, hidden }) => ({
        saved: draft,
        hidden: all && hidden,
      })),
      ...extras,
      cliOrder: clis.map((cli) => cli.id),
    });
    const used = source && models.some((m) => modelKey(m) === modelKey(source));
    const same = source && target && modelKey(source) === modelKey(target);
    const cli = clis.find((c) => c.id === target?.cli);
    const sourceUsage =
      source && used
        ? resolveCandidateUsage({
            cli: source.cli,
            model: source.model,
            clis,
            usageClis,
            usageSources,
          })
        : undefined;
    const targetUsage = target
      ? resolveCandidateUsage({
          cli: target.cli,
          model: target.model,
          clis,
          usageClis,
          usageSources,
        })
      : undefined;
    const plan =
      source && used && target && !same
        ? buildModelReplacementPlan({
            teams: teams.map(({ saved, draft, hidden, deleted }) => ({
              id: saved.id,
              definition: draft,
              savedDefinition: all && !deleted ? saved : undefined,
              version: saved.version,
              hidden: all && hidden,
            })),
            ...extras,
            includeAutomations: all,
            includeLimitCopy: all,
            source,
            target,
            targetCatalog: catalogs[target.cli],
            targetUsage: cli?.usage,
            targetSupportsUsage:
              cli?.supportsUsage ?? usageClis?.includes(target.cli) ?? false,
            ...(usageSources.length > 0 && sourceUsage && targetUsage
              ? {
                  sourceUsageTarget: sourceUsage.target,
                  sourceUsageLabel: usageTargetLabel(
                    sourceUsage.target,
                    usageSources,
                    t,
                    clis,
                    cliNames,
                  ),
                  targetUsageTarget: targetUsage.target,
                  targetUsageLabel: usageTargetLabel(
                    targetUsage.target,
                    usageSources,
                    t,
                    clis,
                    cliNames,
                  ),
                  targetUsageWindows: targetUsage.windows,
                }
              : {}),
            permissionMap,
          })
        : undefined;

    return { models, same, used, plan, targetUsage };
  }, [
    all,
    data,
    record,
    automations,
    source,
    target,
    clis,
    cliNames,
    catalogs,
    usageClis,
    usageSources,
    permissionMap,
    t,
  ]);

  // Apply explicit choices over the defaults so late Automations can join the preview.
  const plan = submitted ?? preview;
  const selectedIds = new Set(plan?.defaultSelectedIds);
  for (const [id, checked] of selection) if (!checked) selectedIds.delete(id);
  for (const group of plan?.teams ?? []) {
    for (const item of group.items)
      if (selection.get(item.id)) selectedIds.add(item.id);
  }
  for (const item of plan?.automations ?? [])
    if (selection.get(item.id)) selectedIds.add(item.id);
  const deleted = new Set(
    data.teams.filter((team) => team.deleted).map((team) => team.saved.id),
  );
  const request =
    all && plan
      ? buildReplaceModelRequest(
          {
            ...plan,
            teams: plan.teams.filter((group) => !deleted.has(group.teamId)),
          },
          selectedIds,
        )
      : undefined;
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
    if (!request) {
      onSaved(undefined, plan, selectedIds, 0);
      return;
    }
    setSubmitted(plan);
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
        onSaved(result, plan, selectedIds, count);
      }
    } catch {
      setFailed(true);
    } finally {
      setSubmitted(undefined);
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
  const selected = plan && selectedReplacements(plan, selectedIds);
  const hasUsageSettingInPlan = Boolean(
    plan &&
    (plan.teams.some((group) =>
      group.items.some(
        (item) => item.before.minimum !== "" || Boolean(item.before.paceMargin),
      ),
    ) ||
      plan.automations.some(
        (item) => item.before.minimum !== "" || Boolean(item.before.paceMargin),
      )),
  );
  const targetUsageNotice =
    targetUsage &&
    hasUsageSettingInPlan &&
    (targetUsage.status === "missing" || targetUsage.status === "unavailable")
      ? usageUnavailableMessage({
          status: targetUsage.status,
          target: targetUsage.target,
          usageSources,
          clis,
          cliNames,
          t,
          variant: "replace",
        })
      : undefined;
  const replaceCount = selected
    ? selected.entry.teamMatchCount + selected.entry.automationCount
    : 0;
  const copyOnly = copySelected && !replaceCount;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose();
      }}
    >
      <DialogContent
        className="dialog-top [--dialog-min-height:22rem] dialog-full-screen flex max-h-[min(85dvh,720px)] flex-col overflow-hidden sm:max-w-2xl short-landscape:gap-2 short-landscape:py-3"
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
        <DialogBody className="min-h-0 flex-1 grid-cols-1 content-start overflow-y-auto [overflow-wrap:anywhere] short-landscape:gap-2">
          <fieldset
            disabled={submitting || reloading}
            className="flex min-w-0 flex-col gap-4 short-landscape:gap-2"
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
            {targetUsageNotice && (
              <p role="status" className="text-xs text-status-waiting-text">
                {targetUsageNotice}
              </p>
            )}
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
            {plan && selected && (
              <>
                <PermissionMapping
                  plan={plan}
                  selected={selected.permissions}
                  values={permissionMap}
                  onChange={setPermissionMap}
                />
                <FlatSection
                  title={t("Preview")}
                  className="short-landscape:[&>div:first-child]:pb-1"
                >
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
          <div className="max-h-[25dvh] shrink-0 overflow-y-auto max-md:[&_button]:min-h-11">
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
        <div className="flex min-w-0 shrink-0 flex-col gap-2 short-landscape:flex-row short-landscape:items-center short-landscape:justify-end short-landscape:border-t short-landscape:border-border short-landscape:pt-2">
          {plan && selected && (
            <div
              role="status"
              className="flex min-w-0 flex-col gap-1 border-t border-border pt-2 text-xs short-landscape:flex-1 short-landscape:border-t-0 short-landscape:pt-0 short-landscape:[overflow-wrap:anywhere]"
            >
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 font-medium">
                <MiddleEllipsis
                  text={label(plan.source)}
                  className="overflow-hidden text-right whitespace-nowrap"
                />
                <span>→</span>
                <MiddleEllipsis
                  text={label(plan.target)}
                  className="overflow-hidden whitespace-nowrap"
                />
              </div>
              <div className="flex flex-wrap items-center justify-center gap-x-1.5 text-center tabular-nums text-muted-foreground">
                <SquareCheck
                  className="size-3.5 shrink-0"
                  aria-label={t("Select")}
                />
                {selected.total > 0 && (
                  <span className="font-medium text-foreground">
                    {replaceCount} / {places(selected.total, t)}
                  </span>
                )}
                <span>
                  {all
                    ? usageCounts(selected.entry, true, t)
                    : t("This team only")}
                </span>
              </div>
            </div>
          )}
          <DialogFooter className="shrink-0 short-landscape:max-w-[55%] short-landscape:flex-row">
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
              className="h-auto min-h-8 whitespace-normal max-md:min-h-11 short-landscape:min-w-0 short-landscape:shrink short-landscape:[overflow-wrap:anywhere]"
              disabled={!selectedIds.size || submitting || reloading}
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
                      : all && (!replaceCount || request)
                        ? "Replace {count} and save"
                        : "Replace {count} (apply to draft)",
                ).replace("{count}", String(replaceCount))
              )}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
