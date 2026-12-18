import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  GripVertical,
  MoreHorizontal,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useSortable } from "@dnd-kit/sortable";
import { cn } from "cn";
import {
  belowUsageMinimum,
  limitKey,
  orderUsageWindows,
  overUsagePace,
  usageAppliesToModel,
  type CliUsage,
  type UsageWindowSelection,
} from "@iori/protocol";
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
import { formatUsageLength } from "../../usage-format.ts";
import { CliIcon, useCliName, useI18n, useModelLabel } from "../context.tsx";
import { ModelPicker } from "../ModelPicker.tsx";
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
  hasEffortOption,
  permissionStatus,
  serviceTierOptions,
} from "./types.ts";

export function CliModelSearch({
  item,
  availableModels,
  recent,
  onChange,
}: {
  item: Candidate;
  availableModels: Record<string, string[]>;
  recent: { cli: string; model: string }[];
  onChange: (changes: Partial<Candidate>) => void;
}) {
  const { t, catalogs, clis } = useI18n();
  const [open, setOpen] = useState(false);
  const cliName = useCliName();
  const modelLabel = useModelLabel();
  const selectedLabel = item.cli
    ? `${cliName(item.cli)} › ${item.model ? modelLabel(item.cli, item.model) : t("Default")}`
    : t("Not set");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 w-full min-w-0 justify-between gap-1.5 border-input bg-card px-2 text-left text-xs font-normal text-foreground hover:bg-accent/60 mobile:h-10 dark:bg-input/25"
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
            <span className="truncate">{selectedLabel}</span>
          </span>
          <ChevronsUpDown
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
            if (cli === item.cli) {
              const selectedModel = catalogs[cli]?.models.find(
                (entry) => entry.name === model,
              );
              const usage = clis.find((entry) => entry.id === cli)?.usage;
              const keepMinimumWindow =
                item.minimumWindow !== undefined &&
                (!usage?.windows.length ||
                  usage.windows.some(
                    (window) =>
                      usageAppliesToModel(window, model) &&
                      window.minutes === item.minimumWindow!.minutes &&
                      (window.name ?? "") === (item.minimumWindow!.name ?? ""),
                  ));
              const paceWindows = item.paceWindows?.filter(
                (window) =>
                  !usage?.windows.length ||
                  usage.windows.some(
                    (entry) =>
                      usageAppliesToModel(entry, model) &&
                      entry.minutes === window.minutes &&
                      (entry.name ?? "") === (window.name ?? ""),
                  ),
              );
              onChange({
                model,
                effort: selectedModel?.efforts.includes(item.effort ?? "")
                  ? item.effort
                  : undefined,
                serviceTier:
                  model === item.model ||
                  selectedModel?.serviceTiers?.some(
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
              onChange({
                cli,
                cliName: cliName(cli),
                model,
                effort: undefined,
                serviceTier: undefined,
                permission: undefined,
                sandbox: undefined,
                minimum: "",
                minimumWindow: undefined,
                paceMargin: undefined,
                paceWindows: undefined,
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

export function PermissionsPopover({
  item,
  onChange,
}: {
  item: Candidate;
  onChange: (changes: Partial<Candidate>) => void;
}) {
  const {
    t,
    catalogs,
    loadingModels,
    retryModels,
    clis,
    loadingClis,
    cliListError,
  } = useI18n();
  const cliName = useCliName();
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
  const summary = values.length
    ? values.join(" · ")
    : t(status ?? "Not specified");

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!item.cli}
          aria-label={`${t("Permissions")}: ${summary}`}
          title={summary}
          className="h-7 w-full min-w-0 justify-between gap-1.5 border-input bg-card px-2 text-left text-2xs font-normal text-foreground hover:bg-accent/60 mobile:h-10 mobile:w-auto mobile:max-w-full dark:bg-input/25"
        >
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <span className={compactLabelClass}>{t("Permissions")}:</span>
            <span className="truncate font-mono">{summary}</span>
          </span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[min(300px,calc(100vw-2rem))] gap-3 p-3.5"
        align="start"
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
            size="sm"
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

function UsagePopover({
  item,
  position,
  lowUsage,
  overPace,
  minimumOptions,
  paceOptions,
  showMinimumWindows,
  showPaceWindows,
  onChange,
}: {
  item: Candidate;
  position: number;
  lowUsage: boolean;
  overPace: boolean;
  minimumOptions: UsageWindowOption[];
  paceOptions: UsageWindowOption[];
  showMinimumWindows: boolean;
  showPaceWindows: boolean;
  onChange: (changes: Partial<Candidate>) => void;
}) {
  const { t } = useI18n();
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
    : `${t("Consumption pace")} +${item.paceMargin}%${
        item.paceWindows?.length
          ? ` (${item.paceWindows
              .map((window) => optionLabel(paceOptions, window))
              .join(t(" · "))})`
          : ""
      }`;
  const summary =
    [minimumText, paceText].filter(Boolean).join(t(" · ")) || t("None");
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

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`${t("Usage")}: ${summary}`}
          title={summary}
          data-iori-action="candidate-usage"
          className={cn(
            "h-7 w-full min-w-0 justify-between gap-1.5 border-input bg-card px-2 text-left text-2xs font-normal text-foreground hover:bg-accent/60 mobile:h-10 mobile:w-auto mobile:max-w-full dark:bg-input/25",
            lowUsage && "border-status-waiting-border text-status-waiting-text",
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <span className={compactLabelClass}>{t("Usage")}:</span>
            <span className="truncate tabular-nums">{summary}</span>
          </span>
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-80 max-w-[calc(100vw-2rem)] gap-3 p-3.5"
        align="start"
      >
        <PopoverHeader>
          <PopoverTitle className="text-xs font-semibold">
            {t("Usage")}
          </PopoverTitle>
        </PopoverHeader>

        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-foreground">
              {t("Minimum remaining")}
            </span>
            <p className="m-0 text-2xs leading-relaxed text-muted-foreground [word-break:auto-phrase]">
              {t("Below this, the candidate is not assigned.")}
            </p>
          </div>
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
              <div className="flex flex-col gap-1.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                  <input
                    type="radio"
                    name={`candidate-minimum-window-${item.id}`}
                    checked={item.minimumWindow === undefined}
                    onChange={() => onChange({ minimumWindow: undefined })}
                    className="size-3.5 shrink-0 accent-primary scheme-light dark:scheme-dark"
                  />
                  <span>{t("Auto (lowest remaining)")}</span>
                </label>
                {minimumOptions.map((option) => (
                  <label
                    key={option.key}
                    className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                  >
                    <input
                      type="radio"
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
                      className="size-3.5 shrink-0 accent-primary scheme-light dark:scheme-dark"
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>

        <Separator />

        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs font-semibold text-foreground">
              {t("Consumption pace")}
            </span>
            <p className="m-0 text-2xs leading-relaxed text-muted-foreground [word-break:auto-phrase]">
              {t(
                "When usage is above the ideal amount by more than this margin, other candidates are preferred.",
              )}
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
                  onChange({ paceMargin: value === "" ? undefined : value });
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
              <div className="flex flex-col gap-1.5">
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
          {overPace && (
            <p className="m-0 text-2xs leading-relaxed text-muted-foreground [word-break:auto-phrase]">
              {t(
                "Currently over pace. It is used after other available candidates.",
              )}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const compactLabelClass =
  "shrink-0 text-muted-foreground desktop:pointer-fine:@2xl/candidates:hidden desktop:pointer-fine:@md/orchestrator:hidden";

function candidateGridClass(showServiceTier: boolean) {
  return showServiceTier
    ? "desktop:pointer-fine:@2xl/candidates:grid-cols-[88px_minmax(0,2fr)_84px_104px_minmax(0,1fr)_140px_32px]"
    : "desktop:pointer-fine:@2xl/candidates:grid-cols-[88px_minmax(0,2.2fr)_84px_minmax(0,1fr)_140px_32px]";
}

function parentGridClass(
  showEffort: boolean,
  showServiceTier: boolean,
  showActions: boolean,
) {
  if (showActions) {
    if (showEffort && showServiceTier)
      return "desktop:pointer-fine:@md/orchestrator:grid-cols-[minmax(0,1.5fr)_104px_104px_minmax(0,1.25fr)_32px]";
    return showEffort || showServiceTier
      ? "desktop:pointer-fine:@md/orchestrator:grid-cols-[minmax(0,1.5fr)_104px_minmax(0,1.25fr)_32px]"
      : "desktop:pointer-fine:@md/orchestrator:grid-cols-[minmax(0,1.5fr)_minmax(0,1.25fr)_32px]";
  }
  if (showEffort && showServiceTier)
    return "desktop:pointer-fine:@md/orchestrator:grid-cols-[minmax(0,1.5fr)_104px_104px_minmax(0,1.25fr)]";
  return showEffort || showServiceTier
    ? "desktop:pointer-fine:@md/orchestrator:grid-cols-[minmax(0,1.5fr)_104px_minmax(0,1.25fr)]"
    : "desktop:pointer-fine:@md/orchestrator:grid-cols-[minmax(0,1.5fr)_minmax(0,1.25fr)]";
}

export function ExecutionHeading({
  parent = false,
  showEffort = true,
  showServiceTier = false,
  showPermissions = true,
  showActions = false,
}: {
  parent?: boolean;
  showEffort?: boolean;
  showServiceTier?: boolean;
  showPermissions?: boolean;
  showActions?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "hidden items-center gap-2 border-b border-border py-1.5 text-2xs font-medium text-muted-foreground desktop:pointer-fine:@2xl/candidates:grid desktop:pointer-fine:@md/orchestrator:grid",
        !parent && "px-2",
        parent
          ? parentGridClass(showEffort, showServiceTier, showActions)
          : candidateGridClass(showServiceTier),
      )}
    >
      {!parent && <span>#</span>}
      <span>{t("CLI and model")}</span>
      {(!parent || showEffort) && <span>Effort</span>}
      {showServiceTier && <span>{t("Speed")}</span>}
      {showPermissions && <span>{t("Permissions")}</span>}
      {!parent && <span>{t("Usage")}</span>}
      {(!parent || showActions) && <span aria-hidden="true" />}
    </div>
  );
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
      <>
        <DropdownMenuItem
          disabled={disabled}
          aria-expanded={expanded}
          onSelect={(event) => {
            event.preventDefault();
            setExpanded(!expanded);
          }}
        >
          {title}
          <ChevronDown
            className={cn("ml-auto", expanded && "rotate-180")}
            aria-hidden="true"
          />
        </DropdownMenuItem>
        {expanded && (
          <DropdownMenuGroup
            aria-label={label}
            className="pl-4 [overflow-wrap:anywhere]"
          >
            {children}
          </DropdownMenuGroup>
        )}
      </>
    );

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled}>
        {title}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="max-h-(--radix-dropdown-menu-content-available-height) max-w-(--radix-dropdown-menu-content-available-width) overflow-y-auto [overflow-wrap:anywhere]">
          {children}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

export function ExecutionRow({
  item,
  index,
  total,
  parent = false,
  showServiceTier = false,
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
  showServiceTier?: boolean;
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
    usageClis: supportedUsageClis,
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
  const usageCli = usageClis.find((cli) => cli.id === item.cli);
  const supportsUsage =
    usageCli?.supportsUsage ?? supportedUsageClis?.includes(item.cli);
  const lowUsage = !!(
    !parent &&
    usageCli?.supportsUsage &&
    belowUsageMinimum(
      item.minimum,
      usageCli?.usage,
      item.model,
      item.minimumWindow,
    )
  );
  const overPace = !!(
    !parent &&
    supportsUsage &&
    overUsagePace(
      item.paceMargin,
      usageCli?.usage,
      item.model,
      item.paceWindows,
    )
  );
  const applicableWindows = orderUsageWindows(
    (usageCli?.usage?.windows ?? []).filter((window) =>
      usageAppliesToModel(window, item.model),
    ),
  );
  const showWindowSelector = !!(
    !parent &&
    supportsUsage &&
    (applicableWindows.length >= 2 || item.minimumWindow !== undefined)
  );
  const showPaceWindowSelector = !!(
    !parent &&
    supportsUsage &&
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

  const relevantLimits = [
    { key: limitKey(item.cli, "cli"), label: cliName(item.cli) },
    ...(item.model.includes("/")
      ? [
          {
            key: limitKey(item.cli, "provider", item.model.split("/")[0]),
            label: item.model.split("/")[0],
          },
        ]
      : []),
    {
      key: limitKey(item.cli, "model", item.model),
      label: modelLabel(item.cli, item.model),
    },
  ].filter((target) => limits[target.key]);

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
  const hasHelper =
    (!parent &&
      (usageCli?.usage || lowUsage || overPace || relevantLimits.length > 0)) ||
    missing ||
    missingModel;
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
        "relative flex min-w-0 flex-col transition-colors",
        !parent && "px-2 py-2 hover:bg-accent/25 mobile:px-1 mobile:py-2.5",
        parent && "py-2",
        lowUsage && "bg-status-waiting-bg/35",
        isDragging && "z-(--z-popover) bg-background shadow-md",
      )}
      style={{
        transform: transform
          ? `translate3d(${transform.x}px,${transform.y}px,0) scaleX(${transform.scaleX}) scaleY(${transform.scaleY})`
          : undefined,
        transition,
      }}
    >
      <div
        className={cn(
          "grid min-w-0 items-center gap-x-1.5 gap-y-2 desktop:gap-2",
          parent
            ? cn(
                replaceModel ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-1",
                parentGridClass(
                  showEffort,
                  showServiceTier,
                  Boolean(replaceModel),
                ),
              )
            : cn(
                "grid-cols-[auto_minmax(0,1fr)_auto]",
                candidateGridClass(showServiceTier),
              ),
          missing && "opacity-55",
        )}
      >
        {/* 1. Grip + Priority + Up/Down */}
        {!parent && (
          <div className="col-start-1 row-start-1 flex items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              ref={setActivatorNodeRef}
              className="size-6 cursor-grab touch-none text-muted-foreground hover:text-foreground mobile:size-10 pointer-coarse:size-[44px]"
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
            </Button>
            <span className="w-4 shrink-0 text-center font-mono text-2xs tabular-nums text-muted-foreground">
              {index! + 1}
            </span>
            {onStep && (
              <div className="hidden items-center desktop:pointer-fine:inline-flex">
                <button
                  type="button"
                  disabled={isFirst}
                  onClick={() => onStep(-1)}
                  aria-label={`${t("Move up")} ${index! + 1}`}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                >
                  <ArrowUp className="size-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={isLast}
                  onClick={() => onStep(1)}
                  aria-label={`${t("Move down")} ${index! + 1}`}
                  className="inline-flex size-5 cursor-pointer items-center justify-center rounded-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                >
                  <ArrowDown className="size-3" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* 2. CLI › Model Picker */}
        <div
          className={cn(
            "min-w-0",
            !parent && "col-start-2 row-start-1",
            parent && "col-start-1 row-start-1",
          )}
        >
          <CliModelSearch
            item={item}
            availableModels={availableModels}
            recent={recent}
            onChange={onChange}
          />
        </div>

        {/* Tier 2 on Mobile / Inline Grid Cells on Desktop */}
        <div
          className={cn(
            "col-span-full row-start-2 flex flex-wrap items-center gap-1.5 desktop:pointer-fine:@2xl/candidates:contents desktop:pointer-fine:@md/orchestrator:contents",
            !parent && "pl-7",
          )}
        >
          {/* 3. Effort */}
          {showEffort ? (
            <div className="min-w-0 max-w-full">
              <ShortSelect
                label="Effort"
                labelClassName={compactLabelClass}
                disabled={!item.cli}
                value={item.effort}
                options={effortOptions}
                onChange={(effort) => onChange({ effort })}
                className="gap-1 px-1.5 text-2xs mobile:h-10"
              />
            </div>
          ) : (
            !parent && (
              <span
                className="hidden desktop:pointer-fine:@2xl/candidates:block"
                aria-hidden="true"
              />
            )
          )}

          {showServiceTier &&
            (tierOptions.length > 0 ? (
              <div className="min-w-0 max-w-full">
                <ShortSelect
                  label="Speed"
                  labelClassName={compactLabelClass}
                  data-iori-field="candidate-service-tier"
                  value={item.serviceTier}
                  disabled={!item.cli}
                  options={tierOptions}
                  onChange={(serviceTier) => onChange({ serviceTier })}
                  className="gap-1 px-1.5 text-2xs mobile:h-10"
                />
              </div>
            ) : (
              <span
                className="hidden desktop:pointer-fine:@2xl/candidates:block"
                aria-hidden="true"
              />
            ))}

          {/* 4. Permissions Popover */}
          {showPermissions && (
            <div className="min-w-0 max-w-full">
              <PermissionsPopover item={item} onChange={onChange} />
            </div>
          )}

          {/* 5. Usage Popover */}
          {!parent &&
            (supportsUsage ? (
              <div className="min-w-0 max-w-full">
                <UsagePopover
                  item={item}
                  position={index! + 1}
                  lowUsage={lowUsage}
                  overPace={overPace}
                  minimumOptions={windowOptions}
                  paceOptions={paceWindowOptions}
                  showMinimumWindows={showWindowSelector}
                  showPaceWindows={showPaceWindowSelector}
                  onChange={onChange}
                />
              </div>
            ) : (
              <span
                className="hidden desktop:pointer-fine:@2xl/candidates:block"
                aria-hidden="true"
              />
            ))}
        </div>

        {/* 6. Row … Menu (single 44px touch target on Mobile) */}
        {parent && replaceModel && (
          <ActionsMenu
            label="Orchestrator action"
            triggerClassName="col-start-[-2] row-start-1 justify-self-end mobile:size-11"
          >
            {replaceModel}
          </ActionsMenu>
        )}
        {!parent && (
          <div className="col-start-3 row-start-1 flex items-center justify-end desktop:pointer-fine:@2xl/candidates:col-start-[-2]">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("Candidate actions")}
                  className="shrink-0 text-muted-foreground mobile:size-11"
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
                      className="desktop:pointer-fine:hidden"
                    >
                      <ArrowUp className="size-3.5" aria-hidden="true" />
                      {t("Move up")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={isLast}
                      onSelect={() => onStep(1)}
                      className="desktop:pointer-fine:hidden"
                    >
                      <ArrowDown className="size-3.5" aria-hidden="true" />
                      {t("Move down")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator className="desktop:pointer-fine:hidden" />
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
      </div>

      {/* Helper line: Usage, Low quota warning, Pace, Host limit link, Missing CLI */}
      {hasHelper && (
        <div
          className={cn(
            "mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs",
            !parent && "pl-7 desktop:pointer-fine:@2xl/candidates:pl-[100px]",
          )}
        >
          {!parent && (
            <Usage
              cliId={item.cli}
              usage={usageCli?.usage}
              model={item.model}
              name={t("Usage")}
              compact
            />
          )}
          {lowUsage && (
            <p className="m-0 inline-flex items-center gap-1 font-medium text-status-waiting-text">
              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
              {t(
                "This candidate is currently below the minimum remaining usage and will not be assigned.",
              )}
            </p>
          )}
          {overPace && !lowUsage && (
            <p className="m-0 text-2xs text-muted-foreground">
              {t(
                "This candidate is currently over the usage pace and will be used after other candidates.",
              )}
            </p>
          )}
          {!parent && relevantLimits.length > 0 && (
            <button
              type="button"
              onClick={() => onLimits(item.cli)}
              aria-label={t("View Host limits")}
              className="inline-flex cursor-pointer items-center gap-0.5 text-left text-2xs text-muted-foreground underline decoration-border underline-offset-2 transition-colors hover:text-link hover:decoration-link"
            >
              <span>
                {t("Host limits")}:{" "}
                {relevantLimits
                  .map((target) => `${target.label} ${limits[target.key]}`)
                  .join(" · ")}
              </span>
              <ChevronRight className="size-3 shrink-0" aria-hidden="true" />
            </button>
          )}
          {missing && (
            <p className="m-0 text-2xs text-muted-foreground">
              {t("Not found on this Host")}
            </p>
          )}
          {missingModel && (
            <p className="m-0 text-2xs text-muted-foreground">
              {t("Not found in this CLI's model list")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
