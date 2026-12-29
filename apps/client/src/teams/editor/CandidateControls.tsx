import { dialogScrollClass } from "../../components/ui/dialog.tsx";
import { ItemButton } from "../../components/ui/item-button.tsx";
import { NativeSelect, Radio } from "../../components/ui/native-fields.tsx";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  GripVertical,
  MoreHorizontal,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import { cn } from "cn";
import {
  belowResolvedUsageMinimum,
  candidateServiceTiers,
  limitKey,
  overResolvedUsagePace,
  resolveModelUsagePools,
  type CliUsage,
  type UsageMappingRule,
  type UsageWindowSelection,
} from "@iori/protocol";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
  PersistentCollapsibleContent,
} from "../../components/ui/collapsible.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Label } from "../../components/ui/label.tsx";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "../../components/ui/popover.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { Separator } from "../../components/ui/separator.tsx";
import { useIsMobile } from "../../hooks/use-mobile.ts";
import { formatUsage, formatUsageLength } from "../../usage-format.ts";
import { useUsagePreferences } from "../../usage/preferences.tsx";
import { CliIcon, useCliName, useI18n, useModelLabel } from "../context.tsx";
import { ModelPicker } from "../ModelPicker.tsx";
import {
  buildUsageSourceOptions,
  cliSupportsOwnUsage,
  decodeUsageSourceValue,
  encodeUsageSourceValue,
  findUsageMappingRule,
  popoverDefaultUsageTarget,
  popoverUsageScope,
  resolveCandidateUsage,
  upsertUsageMapping,
  usageSourceCliName,
  usageTargetLabel,
  usageUnavailableMessage,
} from "../usage-source-options.ts";
import { Usage } from "../Usage.tsx";
import type { Candidate, Difficulty, Role } from "../team-data.ts";
import {
  ActionsMenu,
  keepDialogFocus,
  ShortSelect,
} from "./EditorPrimitives.tsx";
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_LEVELS,
  candidateOptionFields,
  candidateOptionValue,
  formatOptionsButtonSummary,
  hasEffortOption,
  hasOptionControls,
  optionChoices,
  optionEntriesSummary,
  permissionStatus,
  serviceTierLabel,
  serviceTierOptions,
  updateCandidateOption,
} from "./types.ts";

const fieldButton =
  "h-auto min-h-7 w-full min-w-0 justify-between gap-1.5 border-input bg-card px-2 py-1 text-left text-xs font-normal whitespace-normal text-foreground wrap-anywhere hover:bg-accent/60 dark:bg-input/25";
const fieldLabel = "shrink-0 whitespace-nowrap text-muted-foreground";
const fieldValue = "min-w-0 flex-1 text-right @xl/execution:text-left";

function useCandidateLabel(item: Candidate) {
  const cliName = useCliName();
  const modelLabel = useModelLabel();
  const { t } = useI18n();
  return item.cli
    ? `${cliName(item.cli) || item.cliName || item.cli} › ${item.model ? modelLabel(item.cli, item.model) : t("Default")}`
    : t("Not set");
}

export function CliModelSearch({
  item,
  autoFocus,
  availableModels,
  recent,
  onChange,
}: {
  item: Candidate;
  autoFocus?: boolean;
  availableModels: Record<string, string[]>;
  recent: { cli: string; model: string }[];
  onChange: (changes: Partial<Candidate>) => void;
}) {
  const {
    t,
    catalogs,
    clis,
    usageClis: supportedUsageClis,
    usageSources,
  } = useI18n();
  const [open, setOpen] = useState(false);
  const cliName = useCliName();
  const selectedLabel = useCandidateLabel(item);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          autoFocus={autoFocus}
          variant="outline"
          className={cn(fieldButton, "flex-1 font-medium")}
          data-iori-action="candidate-model"
          data-iori-cli={item.cli}
          data-iori-model={item.model}
          role="combobox"
          aria-expanded={open}
          aria-label={`${t("CLI and model")}: ${selectedLabel}`}
          title={selectedLabel}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {item.cli && <CliIcon name={item.cli} size={14} />}
            <span className="min-w-0">{selectedLabel}</span>
          </span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="team-search-popover w-[min(500px,calc(100vw-2rem))] gap-0 overflow-hidden p-0"
        align="start"
        collisionPadding={16}
        onEscapeKeyDown={(event) => {
          if (event.isComposing) event.preventDefault();
        }}
      >
        <ModelPicker
          availableModels={availableModels}
          recent={recent}
          selected={item}
          onSelect={({ cli, name: model }) => {
            const beforeUsage = resolveCandidateUsage({
              cli: item.cli,
              model: item.model,
              clis,
              usageClis: supportedUsageClis,
              usageSources,
            });
            const afterUsage = resolveCandidateUsage({
              cli,
              model,
              clis,
              usageClis: supportedUsageClis,
              usageSources,
            });
            const matchesAfterWindow = (selection: UsageWindowSelection) =>
              !afterUsage.windows.length ||
              afterUsage.windows.some(
                (window) =>
                  window.minutes === selection.minutes &&
                  (window.name ?? "") === (selection.name ?? ""),
              );
            const keepMinimumWindow =
              item.minimumWindow !== undefined &&
              matchesAfterWindow(item.minimumWindow);
            const paceWindows = item.paceWindows?.filter(matchesAfterWindow);
            if (cli === item.cli) {
              const selectedModel = catalogs[cli]?.models.find(
                (entry) => entry.name === model,
              );
              onChange({
                model,
                effort: selectedModel?.efforts.includes(item.effort ?? "")
                  ? item.effort
                  : undefined,
                serviceTier:
                  model === item.model ||
                  candidateServiceTiers(model, catalogs[cli]).some(
                    (tier) => tier.id === item.serviceTier,
                  )
                    ? item.serviceTier
                    : undefined,
                minimumWindow: keepMinimumWindow
                  ? item.minimumWindow
                  : undefined,
                paceWindows: paceWindows?.length ? paceWindows : undefined,
              });
            } else {
              const sameUsagePool =
                beforeUsage.target !== null &&
                afterUsage.target !== null &&
                beforeUsage.target.cli === afterUsage.target.cli;
              onChange({
                cli,
                cliName: cliName(cli),
                model,
                effort: undefined,
                serviceTier: undefined,
                options: undefined,
                permission: undefined,
                sandbox: undefined,
                minimum: sameUsagePool ? item.minimum : "",
                minimumWindow:
                  sameUsagePool && keepMinimumWindow
                    ? item.minimumWindow
                    : undefined,
                paceMargin: sameUsagePool ? item.paceMargin : undefined,
                paceWindows:
                  sameUsagePool && paceWindows?.length
                    ? paceWindows
                    : undefined,
                tools: [],
              });
            }
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function usePermissionInfo(item: Candidate) {
  const { catalogs, loadingModels, clis, loadingClis, cliListError } =
    useI18n();
  const capability = catalogs[item.cli];
  const fields = capability?.permissions ?? [];
  const values = fields.flatMap((field) =>
    field.multiple
      ? item.tools
      : item[field.key] !== undefined
        ? [item[field.key]]
        : [],
  );
  const available = clis.some(({ id }) => id === item.cli);
  const status =
    item.cli && (available || loadingClis)
      ? permissionStatus(capability, loadingModels[item.cli] || loadingClis)
      : item.cli && cliListError
        ? "Could not load CLIs. Retry."
        : undefined;
  return { capability, fields, status, summary: values.join(" · ") };
}

export function PermissionsPopover({
  item,
  onChange,
}: {
  item: Candidate;
  onChange: (changes: Partial<Candidate>) => void;
}) {
  const { t, retryModels } = useI18n();
  const cliName = useCliName();
  const {
    capability,
    fields,
    status,
    summary: permissions,
  } = usePermissionInfo(item);
  const summary = permissions || t(status ?? "Not specified");

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={!item.cli}
          aria-label={`${t("Permissions")}: ${summary}`}
          title={summary}
          className={fieldButton}
        >
          <span className={fieldLabel}>
            {t("Permissions")}
            <span className="hidden desktop:@xl/execution:inline">:</span>
          </span>
          <span className={cn(fieldValue, "font-mono @xl/execution:text-2xs")}>
            {summary}
          </span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className={cn(
          "w-[min(300px,calc(100vw-2rem))] gap-3 p-3.5 wrap-anywhere *:shrink-0",
          dialogScrollClass,
        )}
        align="start"
        collisionPadding={12}
      >
        <PopoverHeader>
          <PopoverTitle className="flex items-center gap-1.5 text-xs font-semibold">
            <ShieldCheck
              className="size-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <span>
              {item.cli ? `${cliName(item.cli)} · ` : ""}
              {t("Permissions")}
            </span>
          </PopoverTitle>
        </PopoverHeader>
        {capability?.permissionNote && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(capability.permissionNote)}
          </p>
        )}
        {fields.map((field) => (
          <div key={field.key} className="flex flex-col gap-1.5">
            <Label className="font-mono text-2xs font-medium text-foreground">
              {t(field.label)}
            </Label>
            {field.multiple ? (
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                {field.options.map((tool) => (
                  <label
                    key={tool}
                    className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                  >
                    <Checkbox
                      checked={item.tools.includes(tool)}
                      onCheckedChange={(checked) =>
                        onChange({
                          tools:
                            checked === true
                              ? [...item.tools, tool]
                              : item.tools.filter((v) => v !== tool),
                        })
                      }
                    />
                    <span>{tool}</span>
                  </label>
                ))}
              </div>
            ) : (
              <ShortSelect
                label={field.label}
                value={item[field.key] as string | undefined}
                options={[
                  ...new Set([
                    ...field.options,
                    ...(item[field.key] === undefined
                      ? []
                      : [item[field.key] as string]),
                  ]),
                ]}
                onChange={(value) => onChange({ [field.key]: value })}
              />
            )}
          </div>
        ))}
        {!fields.length && (
          <p className="text-xs text-muted-foreground">
            {t(status ?? "Not specified")}
          </p>
        )}
        {status === "Could not load permission options." && retryModels && (
          <Button
            type="button"
            variant="outline"
            onClick={() => retryModels(item.cli)}
          >
            {t("Retry")}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

function CandidateOptions({
  item,
  entries,
  onChange,
}: {
  item: Candidate;
  entries: ReturnType<typeof optionEntriesSummary>;
  onChange: (changes: Partial<Candidate>) => void;
}) {
  const { t, catalogs } = useI18n();
  const cliName = useCliName();
  const fields = candidateOptionFields(item, catalogs);
  if (!fields.length) return null;
  const controls = fields.map((field) => {
    const value = candidateOptionValue(item, field.key);
    return (
      <ShortSelect
        key={field.key}
        label={field.label}
        labelClassName="min-w-0 text-muted-foreground"
        value={value}
        options={optionChoices(field, value, t)}
        onChange={(next) =>
          onChange({
            options: updateCandidateOption(item.options, field.key, next),
          })
        }
      />
    );
  });
  if (fields.length === 1) return controls[0];

  const summary = formatOptionsButtonSummary(entries, t);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={`${t("Options")}: ${summary}`}
          title={
            entries.length
              ? entries.map((e) => `${e.label}: ${e.valueLabel}`).join(" / ")
              : summary
          }
          className={fieldButton}
        >
          <span className={fieldLabel}>
            {t("Options")}
            <span className="hidden desktop:@xl/execution:inline">:</span>
          </span>
          <span className={cn(fieldValue, "@xl/execution:truncate")}>
            {summary}
          </span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(300px,calc(100vw-2rem))] gap-3 p-3.5 wrap-anywhere"
        align="end"
        collisionPadding={12}
      >
        <PopoverHeader>
          <PopoverTitle className="text-xs font-semibold">
            {cliName(item.cli) || item.cliName || item.cli} · {t("Options")}
          </PopoverTitle>
        </PopoverHeader>
        {controls}
      </PopoverContent>
    </Popover>
  );
}

const usageWindowKey = (window: UsageWindowSelection) =>
  `${window.minutes}:${window.name ?? ""}`;

const acceptPercentage = (value: string) =>
  value === "" || (/^\d+(?:\.\d+)?$/u.test(value) && Number(value) <= 100);

type UsageWindowOption = {
  key: string;
  label: string;
  selection: UsageWindowSelection;
};

function savedWindowOption(saved: UsageWindowSelection): UsageWindowOption {
  return {
    key: usageWindowKey(saved),
    label: `${saved.name ? `${saved.name} ` : ""}${formatUsageLength(saved.minutes)}`,
    selection: saved.name
      ? { minutes: saved.minutes, name: saved.name }
      : { minutes: saved.minutes },
  };
}

function usageSummary(
  item: Candidate,
  minimumOptions: UsageWindowOption[],
  paceOptions: UsageWindowOption[],
  t: (key: string) => string,
  compact = false,
) {
  const optionLabel = (
    options: UsageWindowOption[],
    selection: UsageWindowSelection,
  ) =>
    options.find((option) => option.key === usageWindowKey(selection))?.label ??
    `${selection.name ? `${selection.name} ` : ""}${formatUsageLength(selection.minutes)}`;
  const minimumText =
    item.minimum === ""
      ? undefined
      : `${t("Min")} ${item.minimum}%${
          item.minimumWindow
            ? ` (${optionLabel(minimumOptions, item.minimumWindow)})`
            : ""
        }`;
  const paceText = !item.paceMargin
    ? undefined
    : `${t(compact ? "Pace" : "Consumption pace")} +${item.paceMargin}%${
        item.paceWindows?.length
          ? ` (${item.paceWindows
              .map((window) => optionLabel(paceOptions, window))
              .join(t(" · "))})`
          : ""
      }`;
  return [minimumText, paceText].filter(Boolean).join(compact ? "/" : t(" · "));
}

function formatUsageHeading(template: string, name: string): ReactNode {
  const token = "{name}";
  const index = template.indexOf(token);
  if (index === -1) return template;
  const before = template.slice(0, index);
  const after = template.slice(index + token.length);
  return (
    <>
      {before && <span className="whitespace-nowrap">{before}</span>}
      <span>{name}</span>
      {after && (
        <>
          <wbr />
          <span className="whitespace-nowrap">{after}</span>
        </>
      )}
    </>
  );
}

function UsagePopover({
  item,
  position,
  lowUsage,
  hasRule,
  isExternalTarget,
  targetLabel,
  targetIsNull,
  selfDefaultMappings,
  selfUserMappings,
  selfSupportsOwnUsage,
  minimumOptions,
  paceOptions,
  showMinimumWindows,
  showPaceWindows,
  onChange,
}: {
  item: Candidate;
  position: number;
  lowUsage: boolean;
  hasRule: boolean;
  isExternalTarget: boolean;
  targetLabel: string;
  targetIsNull: boolean;
  selfDefaultMappings?: readonly UsageMappingRule[];
  selfUserMappings?: readonly UsageMappingRule[];
  selfSupportsOwnUsage: boolean;
  minimumOptions: UsageWindowOption[];
  paceOptions: UsageWindowOption[];
  showMinimumWindows: boolean;
  showPaceWindows: boolean;
  onChange: (changes: Partial<Candidate>) => void;
}) {
  const { t, clis, cliNames, usageSources, saveUsageMappings } = useI18n();
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);
  const [pendingSourceValue, setPendingSourceValue] = useState<string>();
  const [sourceSaveError, setSourceSaveError] = useState(false);
  const savingSource = pendingSourceValue !== undefined;
  useEffect(() => {
    if (!content) {
      setCanScrollDown(false);
      return;
    }
    const update = () => {
      setCanScrollDown(
        content.scrollTop + content.clientHeight < content.scrollHeight - 2,
      );
    };
    update();
    content.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(content);
    return () => {
      content.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [content, item.minimum, item.paceMargin, minimumOptions, paceOptions]);
  const summary =
    usageSummary(item, minimumOptions, paceOptions, t) || t("None");
  const paceWindowKeys = new Set(
    (item.paceWindows ?? []).map((window) => usageWindowKey(window)),
  );
  const togglePaceWindow = (option: UsageWindowOption, checked: boolean) => {
    const current = item.paceWindows ?? [];
    const next = checked
      ? [...current, option.selection]
      : current.filter((window) => usageWindowKey(window) !== option.key);
    onChange({ paceWindows: next.length ? next : undefined });
  };
  const showSourceSelect =
    usageSources.length > 0 && Boolean(item.cli) && item.model !== "";
  const editScope = popoverUsageScope(item.model, selfUserMappings);
  const userRule = findUsageMappingRule(
    selfUserMappings,
    editScope.kind,
    editScope.name,
  );
  const defaultTarget = popoverDefaultUsageTarget({
    cli: item.cli,
    kind: editScope.kind,
    name: editScope.name,
    supportsOwnUsage: selfSupportsOwnUsage,
    defaultMappings: selfDefaultMappings,
    userMappings: selfUserMappings,
  });
  const currentTarget = userRule ? userRule.target : defaultTarget;
  const selectValue =
    !userRule && defaultTarget !== null
      ? "auto"
      : encodeUsageSourceValue(currentTarget);
  const displaySelectValue = pendingSourceValue ?? selectValue;
  const sourceOptions = buildUsageSourceOptions({
    defaultTarget,
    currentTarget,
    usageSources,
    t,
    clis,
    cliNames,
  });
  const showRuleFields = !targetIsNull || hasRule;

  const handleSourceChange = async (value: string) => {
    if (!saveUsageMappings || savingSource) return;
    const target = decodeUsageSourceValue(value);
    const nextMappings = upsertUsageMapping(
      selfUserMappings,
      editScope.kind,
      editScope.name,
      target,
    );
    setPendingSourceValue(value);
    setSourceSaveError(false);
    const ok = await saveUsageMappings(item.cli, nextMappings).catch(
      () => false,
    );
    setPendingSourceValue(undefined);
    if (!ok) setSourceSaveError(true);
  };

  return (
    <Popover modal>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={`${t("Usage")}: ${summary}`}
          title={summary}
          data-iori-action="candidate-usage"
          className={fieldButton}
        >
          <span className={fieldLabel}>
            {t("Usage")}
            <span className="hidden desktop:@xl/execution:inline">:</span>
          </span>
          <span className={cn(fieldValue, "tabular-nums")}>{summary}</span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={setContent}
        aria-label={t("Usage")}
        className="max-h-[min(var(--radix-popover-content-available-height),calc(var(--iori-safe-height)-1.5rem))] w-80 max-w-[min(var(--radix-popover-content-available-width),calc(100vw-2rem))] gap-3 overflow-y-auto overscroll-contain p-3.5 wrap-anywhere *:shrink-0 mobile:gap-2 mobile:px-3 mobile:pt-3 mobile:pb-5 mobile:[scrollbar-gutter:stable] mobile:[&_label]:min-h-10"
        side="bottom"
        collisionPadding={12}
        align="start"
      >
        <PopoverHeader>
          <PopoverTitle className="text-xs leading-snug font-semibold [word-break:auto-phrase]">
            {isExternalTarget
              ? formatUsageHeading(t("Usage for {name}"), targetLabel)
              : t("Usage")}
          </PopoverTitle>
        </PopoverHeader>

        {showSourceSelect && (
          <div className="flex flex-col gap-1.5 mobile:gap-1">
            <Label
              htmlFor={`candidate-usage-source-${item.id}`}
              className="text-xs font-medium text-foreground"
            >
              {t("usageSource.label")}
            </Label>
            <NativeSelect
              id={`candidate-usage-source-${item.id}`}
              data-iori-field="candidate-usage-source"
              disabled={savingSource || !saveUsageMappings}
              value={displaySelectValue}
              onChange={(event) => void handleSourceChange(event.target.value)}
              className="w-full"
            >
              {sourceOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
            {sourceSaveError && (
              <p
                role="alert"
                className="m-0 text-2xs text-status-failed-text wrap-anywhere"
              >
                {t("Could not save usage limits source. Try again.")}
              </p>
            )}
          </div>
        )}

        {showSourceSelect && showRuleFields && <Separator />}

        {showRuleFields && (
          <>
            <div className="flex flex-col gap-2 mobile:gap-1.5">
              <span className="text-xs font-semibold text-foreground">
                {t("Minimum remaining")}
              </span>
              <div className="relative flex w-20 items-center">
                <Input
                  aria-label={`${t("Minimum remaining")} ${position}`}
                  data-iori-field="candidate-minimum"
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  placeholder={t("None")}
                  value={item.minimum}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (acceptPercentage(value)) onChange({ minimum: value });
                  }}
                  className={cn(
                    "h-8 pr-5 pl-2 text-xs tabular-nums",
                    lowUsage &&
                      "border-status-waiting-border text-status-waiting-text",
                  )}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2 text-2xs text-muted-foreground"
                >
                  %
                </span>
              </div>
              {showMinimumWindows && (
                <fieldset
                  data-iori-field="candidate-minimum-window"
                  className="m-0 min-w-0 border-0 p-0"
                >
                  <legend className="mb-1 p-0 text-2xs font-medium text-muted-foreground">
                    {t("Usage windows")}
                  </legend>
                  <div className="flex flex-col gap-1.5 mobile:gap-0.5">
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                      <Radio
                        name={`candidate-minimum-window-${item.id}`}
                        checked={item.minimumWindow === undefined}
                        onChange={() => onChange({ minimumWindow: undefined })}
                        className="size-3.5"
                      />
                      <span>{t("Auto (lowest remaining)")}</span>
                    </label>
                    {minimumOptions.map((option) => (
                      <label
                        key={option.key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                      >
                        <Radio
                          name={`candidate-minimum-window-${item.id}`}
                          value={option.key}
                          data-iori-window={option.key}
                          checked={
                            item.minimumWindow !== undefined &&
                            usageWindowKey(item.minimumWindow) === option.key
                          }
                          onChange={() =>
                            onChange({ minimumWindow: option.selection })
                          }
                          className="size-3.5"
                        />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>

            <Separator />

            <div className="flex flex-col gap-2 mobile:gap-1.5">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-semibold text-foreground">
                  {t("Consumption pace")}
                </span>
                <p className="m-0 text-2xs leading-relaxed text-muted-foreground [word-break:auto-phrase] mobile:leading-snug">
                  {t("Allowed margin above ideal usage.")}
                </p>
              </div>
              <div className="relative flex w-20 items-center">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2 text-xs text-muted-foreground"
                >
                  +
                </span>
                <Input
                  aria-label={`${t("Pace margin")} ${position}`}
                  data-iori-field="candidate-pace-margin"
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  placeholder={t("None")}
                  value={item.paceMargin ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (acceptPercentage(value))
                      onChange({
                        paceMargin: value === "" ? undefined : value,
                      });
                  }}
                  className="h-8 pr-5 pl-6 text-xs tabular-nums"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2 text-2xs text-muted-foreground"
                >
                  %
                </span>
              </div>
              {showPaceWindows && (
                <fieldset
                  data-iori-field="candidate-pace-windows"
                  className="m-0 min-w-0 border-0 p-0"
                >
                  <legend className="mb-1 p-0 text-2xs font-medium text-muted-foreground">
                    {t("Usage windows")}
                  </legend>
                  <div className="flex flex-col gap-1.5 mobile:gap-0.5">
                    {!(item.paceWindows?.length ?? 0) && (
                      <p className="m-0 text-2xs text-muted-foreground">
                        {t("Auto (1 day or longer, otherwise all)")}
                      </p>
                    )}
                    {paceOptions.map((option) => (
                      <label
                        key={option.key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                      >
                        <Checkbox
                          data-iori-field="candidate-pace-window"
                          data-iori-window={option.key}
                          checked={paceWindowKeys.has(option.key)}
                          onCheckedChange={(checked) =>
                            togglePaceWindow(option, checked === true)
                          }
                        />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          </>
        )}
        {canScrollDown && (
          <div
            aria-hidden="true"
            className="pointer-events-none sticky -bottom-3.5 -mx-3.5 -mt-6 h-6 bg-gradient-to-t from-popover via-popover/85 to-transparent mobile:-bottom-5 mobile:-mx-3"
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function usageWarnings(item: Candidate, windows: CliUsage["windows"]) {
  const minimumResult = belowResolvedUsageMinimum(
    item.minimum,
    windows,
    item.minimumWindow,
  );
  const below =
    minimumResult.below && minimumResult.window
      ? windows.filter(
          (window) =>
            usageWindowKey(window) === usageWindowKey(minimumResult.window!),
        )
      : [];
  const paceResult = overResolvedUsagePace(
    item.paceMargin,
    windows,
    item.paceWindows,
  );
  const over = paceResult.over
    ? windows.filter((window) =>
        paceResult.windows.some(
          (target) => usageWindowKey(window) === usageWindowKey(target),
        ),
      )
    : [];
  return { below, over };
}

function CandidateCopyMenu({
  label,
  children,
  disabled,
}: {
  label: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  const mobile = useIsMobile();
  const [expanded, setExpanded] = useState(false);
  const title = (
    <>
      <Copy className="size-3.5" aria-hidden="true" />
      {label}
    </>
  );

  // On touch screens the targets share the parent menu's scroll area.
  if (mobile || window.matchMedia("(pointer: coarse)").matches)
    return (
      <Collapsible open={expanded}>
        <DropdownMenuItem
          disabled={disabled}
          aria-expanded={expanded}
          onSelect={(event) => {
            event.preventDefault();
            setExpanded(!expanded);
          }}
        >
          {title}
          <CollapsibleChevron open={expanded} className="ml-auto" />
        </DropdownMenuItem>
        <CollapsibleContent inert={!expanded}>
          <DropdownMenuGroup aria-label={label} className="pl-4 wrap-anywhere">
            {children}
          </DropdownMenuGroup>
        </CollapsibleContent>
      </Collapsible>
    );

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled}>
        {title}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) max-w-(--radix-dropdown-menu-content-available-width) overflow-y-auto wrap-anywhere">
          {children}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function CandidateDetails({
  narrow,
  open,
  children,
}: {
  narrow: boolean;
  open: boolean;
  children: ReactNode;
}) {
  if (!narrow) return <>{children}</>;
  return (
    <div className="col-span-full min-w-0">
      <PersistentCollapsibleContent open={open}>
        <div className="grid min-w-0 grid-cols-1 gap-y-1.5 pt-1.5">
          {children}
        </div>
      </PersistentCollapsibleContent>
    </div>
  );
}

export function ExecutionRow({
  item,
  index,
  total,
  parent = false,
  initiallyExpanded = false,
  showServiceTier = false,
  showOptions: optionsVisible,
  showPermissions = true,
  showEffort: effortVisible,
  onChange,
  onReplaceModel,
  onRemove,
  onStep,
  onCopyLevel,
  onCopyRole,
  roles,
  availableModels,
  recent,
  limits,
  available,
  onLimits,
}: {
  item: Candidate;
  index?: number;
  total?: number;
  parent?: boolean;
  initiallyExpanded?: boolean;
  showServiceTier?: boolean;
  showOptions?: boolean;
  showPermissions?: boolean;
  showEffort?: boolean;
  onChange: (changes: Partial<Candidate>) => void;
  onReplaceModel?: () => void;
  onRemove?: () => void;
  onStep?: (direction: -1 | 1) => void;
  onCopyLevel?: (level: Difficulty) => void;
  onCopyRole?: (id: string) => void;
  roles?: Role[];
  availableModels: Record<string, string[]>;
  recent: { cli: string; model: string }[];
  limits: Record<string, string>;
  available: string[];
  onLimits: (cli: string) => void;
}) {
  const {
    t,
    catalogs,
    clis: usageClis,
    cliNames,
    usageClis: supportedUsageClis,
    usageSources,
    loadingClis,
    cliListError,
  } = useI18n();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, disabled: parent });
  const mobile = useIsMobile();
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const collapsible = mobile && !parent;
  // The container query hides the toggle in wide rows, even on mobile.
  const [wide, setWide] = useState(false);
  const observeToggle = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    const measure = () => setWide(button.offsetWidth === 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(button);
    return () => observer.disconnect();
  }, []);
  const narrow = collapsible && !wide;
  const collapsed = narrow && !expanded;
  const selectedLabel = useCandidateLabel(item);
  const { summary: permissions } = usePermissionInfo(item);
  const { display } = useUsagePreferences();
  const cliName = useCliName();
  const modelLabel = useModelLabel();
  const missing =
    !loadingClis &&
    !cliListError &&
    !!item.cli &&
    !available.includes(item.cli);
  const catalogModels = catalogs[item.cli]?.models ?? [];
  const missingModel =
    !missing &&
    !!item.cli &&
    item.model !== "" &&
    catalogModels.length > 0 &&
    !catalogModels.some((entry) => entry.name === item.model);
  const cliEntry = usageClis.find((cli) => cli.id === item.cli);
  const selfSupportsOwnUsage = cliSupportsOwnUsage(
    item.cli,
    usageClis,
    supportedUsageClis,
  );
  const hasUsageRule = Boolean(
    item.minimum !== "" ||
    item.paceMargin ||
    item.minimumWindow !== undefined ||
    item.paceWindows?.length,
  );
  const resolvedUsage = resolveCandidateUsage({
    cli: item.cli,
    model: item.model,
    clis: usageClis,
    usageClis: supportedUsageClis,
    usageSources,
  });
  const showUsageControl =
    !parent &&
    (hasUsageRule ||
      resolvedUsage.target !== null ||
      (usageSources.length > 0 && item.model !== ""));
  const applicableWindows = resolvedUsage.windows;
  const isExternalTarget = Boolean(
    resolvedUsage.target && resolvedUsage.target.cli !== item.cli,
  );
  const targetLabel = resolvedUsage.target
    ? usageTargetLabel(
        resolvedUsage.target,
        usageSources,
        t,
        usageClis,
        cliNames,
      )
    : "";
  const targetCliLabel = resolvedUsage.target
    ? usageSourceCliName(
        resolvedUsage.target.cli,
        usageSources,
        usageClis,
        cliNames,
      )
    : "";
  const usageWarningNotice =
    !parent && hasUsageRule
      ? usageUnavailableMessage({
          status: resolvedUsage.status,
          target: resolvedUsage.target,
          usageSources,
          clis: usageClis,
          cliNames,
          t,
          variant: "warning",
        })
      : undefined;
  const usagePlainNotice =
    !parent && !hasUsageRule && isExternalTarget
      ? usageUnavailableMessage({
          status: resolvedUsage.status,
          target: resolvedUsage.target,
          usageSources,
          clis: usageClis,
          cliNames,
          t,
          variant: "plain",
        })
      : undefined;
  const { below, over } = usageWarnings(
    item,
    !parent && resolvedUsage.status === "available" ? applicableWindows : [],
  );
  const lowUsage = below.length > 0;
  const overPace = over.length > 0;
  const warningWindows = lowUsage ? below : over;
  const showWindowSelector = !!(
    showUsageControl &&
    (applicableWindows.length >= 2 || item.minimumWindow !== undefined)
  );
  const showPaceWindowSelector = !!(
    showUsageControl &&
    (applicableWindows.length >= 2 || (item.paceWindows?.length ?? 0) > 0)
  );
  const distinctWindowNames = new Set(
    applicableWindows.map((window) => window.name ?? ""),
  );
  const showWindowName = distinctWindowNames.size > 1;
  const toWindowOption = (
    window: CliUsage["windows"][number],
  ): UsageWindowOption => {
    const selection: UsageWindowSelection = window.name
      ? { minutes: window.minutes, name: window.name }
      : { minutes: window.minutes };
    return {
      key: usageWindowKey(selection),
      label:
        showWindowName && window.name
          ? `${window.name} ${formatUsageLength(window.minutes)}`
          : formatUsageLength(window.minutes),
      selection,
    };
  };
  const windowOptions: UsageWindowOption[] =
    applicableWindows.map(toWindowOption);
  if (
    item.minimumWindow &&
    !windowOptions.some(
      (option) => option.key === usageWindowKey(item.minimumWindow!),
    )
  )
    windowOptions.push(savedWindowOption(item.minimumWindow));
  const paceWindowOptions: UsageWindowOption[] =
    applicableWindows.map(toWindowOption);
  for (const saved of item.paceWindows ?? []) {
    if (
      !paceWindowOptions.some((option) => option.key === usageWindowKey(saved))
    )
      paceWindowOptions.push(savedWindowOption(saved));
  }

  const poolsByCli = new Map(
    usageSources.flatMap((source) =>
      source.usagePools ? [[source.cli, source.usagePools] as const] : [],
    ),
  );
  type RelevantLimit = {
    key: string;
    label: string;
    ownerCli: string;
    isUsagePool: boolean;
  };
  const usagePoolLimits: RelevantLimit[] = item.cli
    ? resolveModelUsagePools({
        cli: item.cli,
        model: item.model,
        supportsOwnUsage: selfSupportsOwnUsage,
        defaultMappings: cliEntry?.defaultUsageMappings,
        userMappings: cliEntry?.usageMappings,
        poolsByCli,
      }).map((pool) => ({
        key: limitKey(pool.cli, "usage", pool.name),
        ownerCli: pool.cli,
        isUsagePool: true,
        label:
          pool.name !== ""
            ? pool.name
            : t("Usage for {name}").replace(
                "{name}",
                () =>
                  cliName(pool.cli) ||
                  usageSourceCliName(
                    pool.cli,
                    usageSources,
                    usageClis,
                    cliNames,
                  ),
              ),
      }))
    : [];
  const relevantLimits: RelevantLimit[] = [
    {
      key: limitKey(item.cli, "cli"),
      label: cliName(item.cli),
      ownerCli: item.cli,
      isUsagePool: false,
    },
    ...usagePoolLimits,
    ...(item.model.includes("/")
      ? [
          {
            key: limitKey(item.cli, "provider", item.model.split("/")[0]),
            label: item.model.split("/")[0],
            ownerCli: item.cli,
            isUsagePool: false,
          },
        ]
      : []),
    {
      key: limitKey(item.cli, "model", item.model),
      label: modelLabel(item.cli, item.model),
      ownerCli: item.cli,
      isUsagePool: false,
    },
  ].filter((target) => limits[target.key]);
  const limitGroups: { ownerCli: string; items: RelevantLimit[] }[] = [];
  for (const entry of relevantLimits) {
    let group = limitGroups.find((g) => g.ownerCli === entry.ownerCli);
    if (!group) {
      group = { ownerCli: entry.ownerCli, items: [] };
      limitGroups.push(group);
    }
    group.items.push(entry);
  }

  const model = catalogs[item.cli]?.models.find(
    (entry) => entry.name === item.model,
  );
  const effortOptions = [
    ...new Set(
      [
        ...(model?.efforts ?? []),
        ...(item.effort === undefined ? [] : [item.effort]),
      ].filter(Boolean),
    ),
  ];
  const showEffort =
    effortVisible ?? hasEffortOption(item, catalogs, usageClis);
  const tierOptions = serviceTierOptions(item, catalogs);
  const isFirst = index === 0;
  const isLast =
    index !== undefined && total !== undefined && index >= total - 1;
  const showSpeed = showServiceTier && tierOptions.length > 0;
  const showOptions = optionsVisible ?? hasOptionControls(item, catalogs);
  const reserveUsageColumn =
    showOptions && !parent && (showUsageControl || usageSources.length > 0);
  const entries = optionEntriesSummary(item, catalogs, t);
  const summary = [
    showEffort && item.effort && `Effort: ${item.effort}`,
    showSpeed && serviceTierLabel(item, catalogs),
    showPermissions && permissions,
    showUsageControl &&
      usageSummary(item, windowOptions, paceWindowOptions, t, true),
    ...entries.map(({ label, valueLabel }) => `${label} ${valueLabel}`),
  ]
    .filter(Boolean)
    .join(" · ");
  const status = (lowUsage ||
    overPace ||
    usageWarningNotice ||
    usagePlainNotice ||
    missing ||
    missingModel) && (
    <span className="flex min-w-0 flex-col gap-1 text-2xs text-muted-foreground wrap-anywhere">
      {usageWarningNotice && (
        <span className="flex items-start gap-1.5 font-medium text-status-waiting-text">
          <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
          {usageWarningNotice}
        </span>
      )}
      {lowUsage ? (
        <span className="flex items-start gap-1.5 font-medium text-status-waiting-text">
          <AlertTriangle className="mt-px size-3 shrink-0" aria-hidden="true" />
          {t(
            "This candidate is currently below the minimum remaining usage and will not be assigned.",
          )}
        </span>
      ) : (
        overPace && (
          <span>
            {t(
              "This candidate is currently over the usage pace and will be used after other candidates.",
            )}
          </span>
        )
      )}
      {usagePlainNotice && (
        <span className="text-muted-foreground/80">{usagePlainNotice}</span>
      )}
      {missing && <span>{t("Not found on this Host")}</span>}
      {missingModel && <span>{t("Not found in this CLI's model list")}</span>}
    </span>
  );
  const detailColumns =
    "col-span-full min-w-0 @xl/execution:col-start-2 @xl/execution:-col-end-2";
  const replaceModel = onReplaceModel && (
    <DropdownMenuItem disabled={!item.cli} onSelect={onReplaceModel}>
      <ArrowLeftRight className="size-3.5" aria-hidden="true" />
      {t("Replace model")}
    </DropdownMenuItem>
  );

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "@container/execution relative min-w-0",
        parent ? "py-2" : "py-3.5",
        isDragging && "z-(--z-popover) bg-background",
      )}
      style={{
        transform: transform
          ? `translate3d(${transform.x}px,${transform.y}px,0)`
          : undefined,
        transition,
      }}
    >
      <Collapsible
        open={!collapsed}
        onOpenChange={setExpanded}
        className={cn(
          "grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center",
          !narrow && "gap-y-1 mobile:gap-y-1.5",
          showServiceTier
            ? "@xl/execution:grid-cols-[auto_minmax(0,1fr)_10.5rem_10.5rem_auto]"
            : "@xl/execution:grid-cols-[auto_minmax(0,1fr)_10.5rem_0_auto]",
        )}
      >
        {!parent && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            ref={setActivatorNodeRef}
            className="col-start-1 row-start-1 mr-1 h-7 w-11 cursor-grab touch-none gap-0.5 text-muted-foreground hover:text-foreground mobile:size-touch-lg @xl/execution:mr-2 pointer-coarse:size-touch-lg"
            data-iori-action="candidate-reorder"
            data-iori-candidate-priority={index! + 1}
            {...attributes}
            {...listeners}
            aria-label={`${t("Drag to reorder")} ${index! + 1}`}
            onKeyDown={(event) => {
              if (
                !isDragging &&
                onStep &&
                (event.key === "ArrowUp" || event.key === "ArrowDown")
              ) {
                event.preventDefault();
                onStep(event.key === "ArrowUp" ? -1 : 1);
              } else {
                listeners?.onKeyDown?.(event);
              }
            }}
          >
            <GripVertical className="size-3.5" aria-hidden="true" />
            <span className="text-xs tabular-nums">{index! + 1}</span>
          </Button>
        )}

        {collapsible && (
          <CollapsibleTrigger asChild>
            <ItemButton
              ref={observeToggle}
              kind="row"
              aria-label={
                expanded
                  ? t("Collapse {name}").replace("{name}", () => selectedLabel)
                  : undefined
              }
              className={cn(
                "row-start-1 min-h-touch-lg rounded-sm text-xs wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring @xl/execution:hidden",
                expanded
                  ? "col-start-3 w-touch-lg items-center justify-center text-muted-foreground"
                  : "col-start-2 col-end-4 items-center gap-1.5",
              )}
            >
              {!expanded && (
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    {item.cli && <CliIcon name={item.cli} size={14} />}
                    <span className="min-w-0 flex-1">{selectedLabel}</span>
                  </span>
                  {status}
                  {warningWindows.length > 0 && (
                    <span
                      className={cn(
                        "text-2xs font-semibold tabular-nums",
                        lowUsage && "text-status-waiting-text",
                      )}
                    >
                      {warningWindows
                        .map(
                          (window) =>
                            `${window.name ? `${window.name} ` : ""}${formatUsage(window.minutes, window.remaining, undefined, display)}`,
                        )
                        .join("　")}
                    </span>
                  )}
                  {summary && (
                    <span className="text-2xs text-muted-foreground">
                      {summary}
                    </span>
                  )}
                </span>
              )}
              <CollapsibleChevron open={expanded} className="size-4" muted />
            </ItemButton>
          </CollapsibleTrigger>
        )}

        <div
          className={cn(
            "col-start-2 row-start-1 min-w-0",
            collapsed ? "hidden @xl/execution:flex" : "flex",
          )}
        >
          <CliModelSearch
            item={item}
            autoFocus={initiallyExpanded}
            availableModels={availableModels}
            recent={recent}
            onChange={onChange}
          />
        </div>
        <CandidateDetails narrow={narrow} open={expanded}>
          {status && <div className={detailColumns}>{status}</div>}
          {(showEffort || showSpeed) && (
            <div
              className={cn(
                "col-span-full grid min-w-0 gap-1.5 @xl/execution:contents",
                showEffort && showSpeed && "grid-cols-2",
              )}
            >
              {showEffort && (
                <div className="min-w-0 @xl/execution:col-start-3 @xl/execution:row-start-1 @xl/execution:ml-2">
                  <ShortSelect
                    label="Effort"
                    className="@xl/execution:[&>span]:flex-nowrap"
                    labelClassName={fieldLabel}
                    disabled={!item.cli}
                    value={item.effort}
                    options={effortOptions}
                    onChange={(effort) => onChange({ effort })}
                  />
                </div>
              )}
              {showSpeed && (
                <div className="min-w-0 @xl/execution:col-start-4 @xl/execution:row-start-1 @xl/execution:ml-2">
                  <ShortSelect
                    label="Speed"
                    className="@xl/execution:[&>span]:flex-nowrap"
                    labelClassName={fieldLabel}
                    data-iori-field="candidate-service-tier"
                    value={item.serviceTier}
                    disabled={!item.cli}
                    options={tierOptions}
                    onChange={(serviceTier) => onChange({ serviceTier })}
                  />
                </div>
              )}
            </div>
          )}
          {(showPermissions || showUsageControl || showOptions) && (
            <div
              className={cn(
                detailColumns,
                "grid grid-cols-1 items-start gap-1.5 @xl/execution:gap-2",
                reserveUsageColumn
                  ? "@xl/execution:grid-cols-3"
                  : "@xl/execution:grid-cols-2",
              )}
            >
              {showPermissions && (
                <PermissionsPopover item={item} onChange={onChange} />
              )}
              {showUsageControl && (
                <UsagePopover
                  item={item}
                  position={index! + 1}
                  lowUsage={lowUsage}
                  hasRule={hasUsageRule}
                  isExternalTarget={isExternalTarget}
                  targetLabel={targetLabel}
                  targetIsNull={resolvedUsage.target === null}
                  selfDefaultMappings={cliEntry?.defaultUsageMappings}
                  selfUserMappings={cliEntry?.usageMappings}
                  selfSupportsOwnUsage={selfSupportsOwnUsage}
                  minimumOptions={windowOptions}
                  paceOptions={paceWindowOptions}
                  showMinimumWindows={showWindowSelector}
                  showPaceWindows={showPaceWindowSelector}
                  onChange={onChange}
                />
              )}
              {reserveUsageColumn && !showUsageControl && (
                <div className="hidden @xl/execution:block" />
              )}
              {showOptions && (
                <CandidateOptions
                  item={item}
                  entries={entries}
                  onChange={onChange}
                />
              )}
            </div>
          )}
          {!parent &&
            (applicableWindows.length > 0 || relevantLimits.length > 0) && (
              <div
                className={cn(
                  detailColumns,
                  "flex items-center justify-between gap-x-3 text-2xs mobile:[&_.team-usage]:min-h-10 mobile:[&_.team-usage]:content-center",
                )}
              >
                <Usage
                  cliId={resolvedUsage.target?.cli ?? item.cli}
                  usage={{ windows: applicableWindows }}
                  name={
                    isExternalTarget
                      ? t("Usage for {name}").replace(
                          "{name}",
                          () => targetCliLabel,
                        )
                      : t("Usage")
                  }
                  compact
                  highlight={
                    lowUsage || overPace
                      ? { windows: warningWindows, warning: lowUsage }
                      : undefined
                  }
                />
                {limitGroups.length > 0 && (
                  <div
                    className={cn(
                      "ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-right",
                      applicableWindows.length > 0 ? "max-w-1/2" : "max-w-full",
                    )}
                  >
                    {limitGroups.map((group) => {
                      const summaryText = group.items
                        .map((target) =>
                          relevantLimits.length === 1 &&
                          !target.isUsagePool &&
                          target.ownerCli === item.cli
                            ? limits[target.key]
                            : `${target.label} ${limits[target.key]}`,
                        )
                        .join(" · ");
                      return (
                        <ItemButton
                          kind="inline"
                          key={group.ownerCli}
                          onClick={() => onLimits(group.ownerCli)}
                          aria-label={
                            limitGroups.length > 1
                              ? `${t("View Host limits")} ${summaryText}`
                              : t("View Host limits")
                          }
                          className="inline-flex max-w-full items-center gap-0.5 text-right text-muted-foreground underline decoration-border underline-offset-2 transition-colors hover:text-link hover:decoration-link wrap-anywhere mobile:min-h-10"
                        >
                          <span>
                            {t("Host limits")} {summaryText}
                          </span>
                          <ChevronRight
                            className="size-3 shrink-0"
                            aria-hidden="true"
                          />
                        </ItemButton>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
        </CandidateDetails>

        {parent && replaceModel && (
          <ActionsMenu
            label="Orchestrator action"
            triggerClassName="-col-start-2 row-start-1 ml-1 @xl/execution:ml-2 mobile:size-touch-lg pointer-coarse:size-touch-lg"
          >
            {replaceModel}
          </ActionsMenu>
        )}
        {!parent && (
          <div className="-col-start-2 row-start-1 ml-1 flex items-center justify-end @xl/execution:ml-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("Candidate actions")}
                  className="text-muted-foreground mobile:size-touch-lg pointer-coarse:size-touch-lg"
                >
                  <MoreHorizontal className="size-4 mobile:size-5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onCloseAutoFocus={keepDialogFocus}
              >
                {onStep && (
                  <>
                    <DropdownMenuItem
                      disabled={isFirst}
                      onSelect={() => onStep(-1)}
                    >
                      <ArrowUp className="size-3.5" aria-hidden="true" />
                      {t("Move up")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={isLast}
                      onSelect={() => onStep(1)}
                    >
                      <ArrowDown className="size-3.5" aria-hidden="true" />
                      {t("Move down")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                <CandidateCopyMenu label={t("Copy to difficulty")}>
                  {DIFFICULTY_LEVELS.map((level) => (
                    <DropdownMenuItem
                      key={level}
                      onSelect={() => onCopyLevel?.(level)}
                    >
                      {t(DIFFICULTY_LABELS[level])}
                    </DropdownMenuItem>
                  ))}
                </CandidateCopyMenu>
                <CandidateCopyMenu
                  label={t("Copy to role")}
                  disabled={!roles?.length}
                >
                  {roles?.map((targetRole) => (
                    <DropdownMenuItem
                      key={targetRole.id}
                      onSelect={() => onCopyRole?.(targetRole.id)}
                    >
                      {targetRole.name}
                    </DropdownMenuItem>
                  ))}
                </CandidateCopyMenu>
                {replaceModel}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  {t("Delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </Collapsible>
    </div>
  );
}
