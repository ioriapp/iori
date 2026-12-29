import { NativeSelect } from "../components/ui/native-fields.tsx";
import { useEffect, useId, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { limitKey, limitTarget, type UsageMappingRule } from "@iori/protocol";
import { cn } from "cn";
import {
  useSettingsEditor,
  type RegisterSettingsEditor,
} from "../settings-save.ts";
import { saveOnEnter } from "../components/page-layout.tsx";
import { FlatSettingRow } from "../components/SectionLayout.tsx";
import { connection } from "../connection.ts";
import { Input } from "../components/ui/input.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { modelProvider } from "./model-catalog.ts";
import { useCliName, useI18n, useModelLabel } from "./context.tsx";
import { LimitInput } from "./SettingsRow.tsx";
import { Usage } from "./Usage.tsx";
import {
  visibleUsageLimitPools,
  type UsageLimitPoolRow,
} from "./usage-limits.ts";
import {
  buildUsageSourceOptions,
  cliSupportsOwnUsage,
  decodeUsageSourceValue,
  defaultUsageTargetForScope,
  encodeUsageSourceValue,
  findUsageMappingRule,
  resolveModelUsage,
  resolveUsageTarget,
  upsertUsageMapping,
  usageSourceMaps,
  usageUnavailableMessage,
} from "./usage-source-options.ts";

function serializeUsageMappings(rules: readonly UsageMappingRule[]): string {
  return JSON.stringify(
    [...rules]
      .map((rule) => ({
        kind: rule.kind,
        name: rule.kind === "all" ? "" : rule.name.toLowerCase(),
        rawName: rule.name,
        target: rule.target,
      }))
      .sort(
        (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
      ),
  );
}

const EMPTY_USAGE_MAPPINGS: UsageMappingRule[] = [];

export function AgentSettings({
  host,
  initialArguments,
  onSaved,
  cli,
  models,
  defaultUsageMappings,
  usageMappings: storedUsageMappings,
  supportsOwnUsage: supportsOwnUsageProp,
  limits: stored,
  getLimits = () => stored,
  onChange: persist,
  onSaveFailed,
  registerEditor,
}: {
  host: string;
  initialArguments?: string;
  onSaved: () => void;
  cli: string;
  models: string[];
  defaultUsageMappings?: UsageMappingRule[];
  usageMappings?: UsageMappingRule[];
  supportsOwnUsage?: boolean;
  limits: Record<string, string>;
  getLimits?: () => Record<string, string>;
  onChange: (next: Record<string, string>) => Promise<boolean>;
  onSaveFailed?: () => void;
  registerEditor?: RegisterSettingsEditor;
}) {
  const {
    t,
    language,
    clis,
    usageClis,
    usageSources,
    saveUsageMappings,
    cliNames,
  } = useI18n();
  const [argumentsValue, setArguments] = useState(initialArguments ?? "");
  const argumentsBaseline = useRef(initialArguments ?? "");
  const argumentsDraft = useRef(argumentsValue);
  argumentsDraft.current = argumentsValue;
  useEffect(() => {
    if (argumentsDraft.current === argumentsBaseline.current)
      setArguments(initialArguments ?? "");
    argumentsBaseline.current = initialArguments ?? "";
  }, [initialArguments]);
  const incomingUsageMappings = storedUsageMappings ?? EMPTY_USAGE_MAPPINGS;
  const [usageMappings, setUsageMappings] = useState<UsageMappingRule[]>(
    incomingUsageMappings,
  );
  const usageBaseline = useRef<UsageMappingRule[]>(incomingUsageMappings);
  const usageDraft = useRef<UsageMappingRule[]>(usageMappings);
  usageDraft.current = usageMappings;
  const [limits, onChange] = useState(stored);
  const baseline = useRef(stored);
  const draft = useRef(limits);
  draft.current = limits;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>();
  const saveRowRef = useRef<HTMLDivElement>(null);

  const cliLimits = (values: Record<string, string>) =>
    JSON.stringify(
      Object.entries(values)
        .filter(([key]) => limitTarget(key).cli === cli)
        .sort(([a], [b]) => a.localeCompare(b)),
    );

  const isDirty = () =>
    argumentsDraft.current !== argumentsBaseline.current ||
    serializeUsageMappings(usageDraft.current) !==
      serializeUsageMappings(usageBaseline.current) ||
    cliLimits(draft.current) !== cliLimits(baseline.current);
  const dirty = isDirty();
  const [invalidArguments, setInvalidArguments] = useState<string>();
  const quoteError =
    invalidArguments === argumentsValue &&
    argumentsValue !== argumentsBaseline.current;
  const argumentInput = useRef<HTMLInputElement>(null);
  useSettingsEditor(
    isDirty,
    registerEditor,
    () => {
      setArguments(argumentsBaseline.current);
      setUsageMappings(usageBaseline.current);
      onChange(baseline.current);
      setStatus(undefined);
    },
    async () => {
      const saved = await save();
      if (!saved) onSaveFailed?.();
      return saved;
    },
  );

  useEffect(() => {
    // Saving may publish optimistic limits and then roll them back. Neither
    // update is a new baseline for the user's draft until saving settles.
    if (busy) return;
    if (cliLimits(draft.current) === cliLimits(baseline.current))
      onChange(stored);
    baseline.current = stored;
  }, [stored, busy]);

  useEffect(() => {
    if (busy) return;
    if (
      serializeUsageMappings(usageDraft.current) ===
      serializeUsageMappings(usageBaseline.current)
    )
      setUsageMappings(incomingUsageMappings);
    usageBaseline.current = incomingUsageMappings;
  }, [incomingUsageMappings, busy]);

  useEffect(() => {
    if (status) saveRowRef.current?.scrollIntoView({ block: "nearest" });
  }, [status]);

  const save = async () => {
    if (busy) return false;
    if (!isDirty()) return true;
    if (quoteError) {
      argumentInput.current?.focus();
      return false;
    }
    const submitted = limits;
    const submittedUsage = usageMappings;
    const usageDirty =
      serializeUsageMappings(submittedUsage) !==
      serializeUsageMappings(usageBaseline.current);
    setBusy(true);
    setStatus(undefined);
    let argumentsSaved = true;
    if (
      initialArguments !== undefined &&
      argumentsValue !== argumentsBaseline.current
    ) {
      try {
        const response = await connection.requestHost(
          host,
          "cli.arguments.set",
          { cliId: cli, arguments: argumentsValue },
        );
        if (
          response?.ok === false &&
          response.error.code === "unclosed_quote"
        ) {
          setInvalidArguments(argumentsValue);
          setBusy(false);
          argumentInput.current?.focus();
          return false;
        }
        argumentsSaved = !!response?.ok;
        if (response?.ok) {
          argumentsBaseline.current = response.result.arguments;
          onSaved();
        }
      } catch {
        argumentsSaved = false;
      }
    }
    let usageSaved = true;
    if (usageDirty && saveUsageMappings) {
      usageSaved = await saveUsageMappings(cli, submittedUsage).catch(
        () => false,
      );
      if (usageSaved) usageBaseline.current = submittedUsage;
    }
    // Another CLI may already have saved its limits before this row re-renders.
    const next = Object.fromEntries(
      Object.entries(getLimits()).filter(
        ([key]) => limitTarget(key).cli !== cli,
      ),
    );
    for (const [key, value] of Object.entries(submitted))
      if (limitTarget(key).cli === cli) next[key] = value;
    const saved = await persist(next).catch(() => false);
    const complete =
      saved &&
      argumentsSaved &&
      usageSaved &&
      argumentsDraft.current === argumentsBaseline.current &&
      serializeUsageMappings(usageDraft.current) ===
        serializeUsageMappings(submittedUsage) &&
      cliLimits(draft.current) === cliLimits(submitted);
    if (saved) {
      baseline.current = submitted;
      if (complete) setStatus("saved");
      else if (!usageSaved && argumentsSaved)
        setStatus("Could not save usage limits source. Try again.");
      else if (!argumentsSaved && usageSaved)
        setStatus(
          "Concurrency limits were saved, but the startup arguments could not be saved. Try again.",
        );
      else if (!argumentsSaved || !usageSaved)
        setStatus("Could not save CLI settings. Retry.");
    } else
      setStatus(
        !argumentsSaved || !usageSaved
          ? "Could not save CLI settings. Retry."
          : initialArguments === undefined
            ? "Could not save the concurrency limits. Try again."
            : "Startup arguments were saved, but the concurrency limits could not be saved. Try again.",
      );
    setBusy(false);
    return complete;
  };

  const cliName = useCliName();
  const modelLabel = useModelLabel();
  const [open, setOpen] = useState(false);
  const [usagePickerOpen, setUsagePickerOpen] = useState(false);
  const [editingEmpty, setEditingEmpty] = useState<string | null>(null);
  const focusAfterClose = useRef<string | null>(null);
  const baseId = useId();
  const inputId = (key: string) => `${baseId}-${encodeURIComponent(key)}`;
  const usageSelectId = (kind: UsageMappingRule["kind"], name: string) =>
    `${baseId}-usage-${kind}-${encodeURIComponent(name)}`;
  const supportsOwnUsage =
    supportsOwnUsageProp ?? cliSupportsOwnUsage(cli, clis, usageClis);
  const { usages, sources } = usageSourceMaps(clis, usageSources);
  const modelProviders = new Set(
    models.map((model) => modelProvider(model).toLowerCase()).filter(Boolean),
  );
  const defaultProviderMap = new Map<string, UsageMappingRule>();
  for (const rule of defaultUsageMappings ?? []) {
    if (rule.kind !== "provider") continue;
    const key = rule.name.toLowerCase();
    const overridden = Boolean(
      findUsageMappingRule(usageMappings, "provider", rule.name),
    );
    if (overridden || models.length === 0 || modelProviders.has(key)) {
      defaultProviderMap.set(key, rule);
    }
  }
  const usageRows: {
    kind: "provider" | "model";
    name: string;
    label: string;
    isDefaultProvider: boolean;
  }[] = [];
  const addedProviderKeys = new Set<string>();
  for (const [key, rule] of defaultProviderMap.entries()) {
    addedProviderKeys.add(key);
    usageRows.push({
      kind: "provider",
      name: rule.name,
      label: rule.name,
      isDefaultProvider: true,
    });
  }
  for (const rule of usageMappings) {
    if (rule.kind === "provider") {
      const key = rule.name.toLowerCase();
      if (addedProviderKeys.has(key)) continue;
      addedProviderKeys.add(key);
      usageRows.push({
        kind: "provider",
        name: rule.name,
        label: rule.name,
        isDefaultProvider: false,
      });
    }
  }
  const usageModelRows = usageMappings
    .filter((rule) => rule.kind === "model")
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((rule) => ({
      kind: "model" as const,
      name: rule.name,
      label: modelLabel(cli, rule.name),
      isDefaultProvider: false,
    }));
  const individualUsageRows = [
    ...usageRows.sort((a, b) => a.name.localeCompare(b.name)),
    ...usageModelRows,
  ];
  const allUsageRow = {
    kind: "all" as const,
    name: "",
    label: t(individualUsageRows.length > 0 ? "Other models" : "All models"),
    isDefaultProvider: false,
  };
  const displayUsageRows: {
    kind: UsageMappingRule["kind"];
    name: string;
    label: string;
    isDefaultProvider: boolean;
  }[] = [...individualUsageRows, allUsageRow];
  const existingUsageKeys = Object.fromEntries(
    individualUsageRows.map((entry) => [
      limitKey(cli, entry.kind, entry.name),
      "1",
    ]),
  );
  const showUsageSection =
    usageSources.length > 0 ||
    (defaultUsageMappings?.length ?? 0) > 0 ||
    usageMappings.length > 0;
  const focusUsageAfterClose = useRef<string | null>(null);
  const usagePoolRows = visibleUsageLimitPools({
    cli,
    clis,
    source: sources.get(cli),
    limits,
    editingEmpty,
  });
  const isJapanese = language.toLowerCase().startsWith("ja");
  const configured = Object.keys(limits)
    .filter((key) => {
      const target = limitTarget(key);
      return (
        target.cli === cli &&
        target.kind !== "cli" &&
        target.kind !== "usage" &&
        (limits[key] !== "" || editingEmpty === key)
      );
    })
    .map((key) => ({ key, ...limitTarget(key) }));
  const providerNames = new Set(
    configured
      .filter((target) => target.kind === "provider")
      .map((target) => target.name),
  );
  const modelNames = configured
    .filter((target) => target.kind === "model")
    .map((target) => target.name)
    .sort((a, b) => a.localeCompare(b));
  modelNames.forEach((model) => {
    const provider = modelProvider(model);
    if (provider) providerNames.add(provider);
  });
  const remove = (key: string) => {
    setStatus(undefined);
    const next = { ...limits };
    delete next[key];
    onChange(next);
    if (editingEmpty === key) setEditingEmpty(null);
  };
  const update = (key: string, value: string) => {
    setStatus(undefined);
    setEditingEmpty(value === "" ? key : null);
    onChange({ ...limits, [key]: value });
  };

  const row = (
    name: string,
    key: string,
    indent: "none" | "provider" | "model" | "nested-model" = "none",
  ) => {
    const displayLabel =
      limitTarget(key).kind === "model" ? modelLabel(cli, name) : name;
    return (
      <div
        key={key}
        className={cn(
          "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2",
          indent === "provider" && "pl-2",
          indent === "model" && "pl-2",
          indent === "nested-model" && "pl-5",
        )}
      >
        <span
          className={cn(
            "min-w-0 flex-1 text-xs wrap-anywhere pointer-coarse:basis-32",
            indent === "provider"
              ? "font-medium text-foreground"
              : "text-foreground",
          )}
        >
          {displayLabel}
        </span>
        <div className="ml-auto flex max-w-full shrink-0 items-center gap-1.5">
          <LimitInput
            id={inputId(key)}
            value={limits[key] ?? ""}
            label={`${cliName(cli)} ${displayLabel}`}
            onChange={(value) => update(key, value)}
            onBlur={() => {
              if (limits[key] === "") remove(key);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            tabIndex={-1}
            className="text-muted-foreground hover:text-foreground"
            aria-label={`${t("Remove limit")} ${cliName(cli)} › ${displayLabel}`}
            disabled={!Object.hasOwn(limits, key)}
            onClick={() => remove(key)}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    );
  };

  const usagePoolRow = (pool: UsageLimitPoolRow) => {
    const displayLabel =
      pool.name === ""
        ? t("Usage for {name}").replace("{name}", () => cliName(cli))
        : pool.missing
          ? t("{cli} (not found on this Host)").replace(
              "{cli}",
              () => pool.name,
            )
          : pool.name;
    const modelLabelText =
      !pool.missing && pool.modelLabels?.length
        ? pool.modelLabels.join(isJapanese ? "・" : ", ")
        : undefined;
    return (
      <div
        key={pool.key}
        data-iori-usage-limit-pool={pool.name}
        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 pl-2"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 pointer-coarse:basis-32">
          <span className="min-w-0 text-xs text-foreground wrap-anywhere">
            {displayLabel}
          </span>
          {modelLabelText && (
            <span className="min-w-0 text-2xs text-muted-foreground wrap-anywhere">
              {modelLabelText}
            </span>
          )}
        </div>
        <div className="ml-auto flex max-w-full shrink-0 items-center gap-1.5">
          <LimitInput
            id={inputId(pool.key)}
            value={limits[pool.key] ?? ""}
            label={`${cliName(cli)} ${displayLabel}`}
            onChange={(value) => update(pool.key, value)}
            onBlur={() => {
              if (limits[pool.key] === "") remove(pool.key);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            tabIndex={-1}
            className="text-muted-foreground hover:text-foreground"
            aria-label={`${t("Remove limit")} ${cliName(cli)} › ${displayLabel}`}
            disabled={!Object.hasOwn(limits, pool.key)}
            onClick={() => remove(pool.key)}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    );
  };

  const providerAndModelRows = (
    <>
      {Array.from(providerNames)
        .sort((a, b) => a.localeCompare(b))
        .map((provider) => (
          <div key={provider} className="divide-y divide-border-subtle">
            {configured.some(
              (target) =>
                target.kind === "provider" && target.name === provider,
            ) ? (
              row(provider, limitKey(cli, "provider", provider), "provider")
            ) : (
              <div className="py-1.5 pl-2 text-2xs font-medium text-muted-foreground">
                {provider}
              </div>
            )}
            {modelNames
              .filter((model) => modelProvider(model) === provider)
              .map((model) =>
                row(model, limitKey(cli, "model", model), "nested-model"),
              )}
          </div>
        ))}
      {modelNames
        .filter((model) => !modelProvider(model))
        .map((model) => row(model, limitKey(cli, "model", model), "model"))}
    </>
  );
  const hasProviderOrModelRows =
    providerNames.size > 0 || modelNames.length > 0;
  const addLimitButton = (
    <div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className="max-w-full whitespace-normal pointer-coarse:h-auto pointer-coarse:py-1"
            aria-label={`${cliName(cli)} ${t("Add provider or model limit")}`}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t("Add provider or model limit")}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[min(22rem,calc(100vw-2rem))] p-0"
          align="start"
          collisionPadding={16}
          onEscapeKeyDown={(event) => {
            if (event.isComposing) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            if (!focusAfterClose.current) return;
            event.preventDefault();
            const key = focusAfterClose.current;
            focusAfterClose.current = null;
            requestAnimationFrame(() =>
              document.getElementById(inputId(key))?.focus(),
            );
          }}
        >
          <ModelPicker
            availableModels={{ [cli]: models }}
            limits={limits}
            onSelect={(target) => {
              setStatus(undefined);
              const key = limitKey(cli, target.kind, target.name);
              setEditingEmpty(key);
              onChange({ ...limits, [key]: "" });
              focusAfterClose.current = key;
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );

  const failed = status && status !== "saved";

  return (
    <div
      className="divide-y divide-border-subtle border-t border-border-subtle"
      onChange={() => setStatus(undefined)}
      onKeyDown={(event) => saveOnEnter(event, () => void save())}
    >
      {initialArguments !== undefined && (
        <FlatSettingRow
          stacked
          className="px-4 py-3 md:pl-11"
          label={t("Startup arguments")}
          description={t(
            "In a team, role settings override matching arguments.",
          )}
        >
          <Input
            ref={argumentInput}
            aria-invalid={quoteError}
            aria-label={t("Startup arguments")}
            data-iori-field="cli-arguments"
            className="font-mono text-xs"
            value={argumentsValue}
            onChange={(event) => {
              setInvalidArguments(undefined);
              setArguments(event.target.value);
              setStatus(undefined);
            }}
          />
          {quoteError && (
            <p role="alert" className="mt-1 text-xs text-status-failed-text">
              {t("Close the quotation marks.")}
            </p>
          )}
        </FlatSettingRow>
      )}
      {showUsageSection && (
        <div className="flex flex-col gap-2 px-4 py-3 md:pl-11">
          <div className="text-sm font-medium text-foreground">
            {t("Usage limits used by models")}
          </div>
          <div className="divide-y divide-border-subtle border-y border-border-subtle">
            {displayUsageRows.map((entry) => {
              const userRule = findUsageMappingRule(
                usageMappings,
                entry.kind,
                entry.name,
              );
              const defaultTarget = defaultUsageTargetForScope({
                cli,
                kind: entry.kind,
                name: entry.name,
                supportsOwnUsage,
                defaultMappings: defaultUsageMappings,
              });
              const currentTarget = userRule ? userRule.target : defaultTarget;
              const selectValue =
                !userRule && defaultTarget !== null
                  ? "auto"
                  : encodeUsageSourceValue(currentTarget);
              const options = buildUsageSourceOptions({
                defaultTarget,
                currentTarget,
                usageSources,
                t,
                clis,
                cliNames,
              });
              const probeModel =
                entry.kind === "model"
                  ? entry.name
                  : entry.kind === "provider"
                    ? `${entry.name}/`
                    : "";
              const resolved = resolveModelUsage({
                cli,
                model: probeModel,
                supportsOwnUsage,
                defaultMappings: defaultUsageMappings,
                userMappings:
                  entry.kind === "all"
                    ? userRule
                      ? [userRule]
                      : []
                    : usageMappings,
                usages,
                usageSources: sources,
              });
              const externalTarget =
                currentTarget && currentTarget.cli !== cli
                  ? currentTarget
                  : null;
              const unavailableText = externalTarget
                ? usageUnavailableMessage({
                    status: resolved.status,
                    target: externalTarget,
                    usageSources,
                    clis,
                    cliNames,
                    t,
                    variant: "plain",
                  })
                : undefined;
              const removable =
                !entry.isDefaultProvider && entry.kind !== "all";
              const selectId = usageSelectId(entry.kind, entry.name);
              return (
                <div
                  key={`${entry.kind}:${entry.name}`}
                  className="flex min-w-0 flex-col gap-1.5 py-2"
                >
                  <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                    <label
                      htmlFor={selectId}
                      className="min-w-0 text-xs text-foreground wrap-anywhere sm:min-w-28 sm:flex-1"
                    >
                      {entry.label}
                    </label>
                    <div className="flex w-full min-w-0 items-center gap-1.5 sm:max-w-md sm:flex-[0_1_68%]">
                      <NativeSelect
                        id={selectId}
                        aria-label={`${cliName(cli)} ${entry.label}`}
                        data-iori-field="cli-usage-mapping"
                        data-iori-scope-kind={entry.kind}
                        data-iori-scope-name={entry.name}
                        className="flex-1"
                        value={selectValue}
                        onChange={(event) => {
                          setStatus(undefined);
                          const target = decodeUsageSourceValue(
                            event.target.value,
                          );
                          setUsageMappings((current) =>
                            upsertUsageMapping(
                              current,
                              entry.kind,
                              entry.name,
                              target,
                            ),
                          );
                        }}
                      >
                        {options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </NativeSelect>
                      {removable && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="shrink-0 text-muted-foreground hover:text-foreground"
                          aria-label={t("Remove")}
                          onClick={() => {
                            setStatus(undefined);
                            setUsageMappings((current) =>
                              upsertUsageMapping(
                                current,
                                entry.kind,
                                entry.name,
                                "auto",
                              ),
                            );
                          }}
                        >
                          <X className="size-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>
                  {externalTarget &&
                    (resolved.status === "available" ? (
                      <div className="min-w-0">
                        <Usage
                          cliId={externalTarget.cli}
                          usage={{ windows: resolved.windows }}
                          compact
                        />
                      </div>
                    ) : (
                      unavailableText && (
                        <p className="m-0 min-w-0 text-2xs text-muted-foreground wrap-anywhere">
                          {unavailableText}
                        </p>
                      )
                    ))}
                </div>
              );
            })}
          </div>
          <div>
            <Popover open={usagePickerOpen} onOpenChange={setUsagePickerOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  className="max-w-full whitespace-normal pointer-coarse:h-auto pointer-coarse:py-1"
                  aria-label={`${cliName(cli)} ${t("Add provider or model")}`}
                  data-iori-action="add-usage-mapping"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  {t("Add provider or model")}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                className="w-[min(22rem,calc(100vw-2rem))] p-0"
                align="start"
                collisionPadding={16}
                onEscapeKeyDown={(event) => {
                  if (event.isComposing) event.preventDefault();
                }}
                onCloseAutoFocus={(event) => {
                  if (!focusUsageAfterClose.current) return;
                  event.preventDefault();
                  const id = focusUsageAfterClose.current;
                  focusUsageAfterClose.current = null;
                  requestAnimationFrame(() =>
                    document.getElementById(id)?.focus(),
                  );
                }}
              >
                <ModelPicker
                  availableModels={{ [cli]: models }}
                  limits={existingUsageKeys}
                  onSelect={(target) => {
                    setStatus(undefined);
                    const probeModel =
                      target.kind === "model" ? target.name : `${target.name}/`;
                    const current = resolveUsageTarget({
                      cli,
                      model: probeModel,
                      supportsOwnUsage,
                      defaultMappings: defaultUsageMappings,
                      userMappings: usageMappings,
                    });
                    setUsageMappings((rules) =>
                      upsertUsageMapping(
                        rules,
                        target.kind,
                        target.name,
                        current.target,
                      ),
                    );
                    focusUsageAfterClose.current = usageSelectId(
                      target.kind,
                      target.name,
                    );
                    setUsagePickerOpen(false);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2 px-4 py-3 md:pl-11">
        <div className="text-sm font-medium text-foreground">
          {t("Concurrency limit")}
        </div>
        <div className="divide-y divide-border-subtle border-y border-border-subtle">
          {row(t("All models"), limitKey(cli, "cli"))}
          {usagePoolRows.length === 0 && providerAndModelRows}
        </div>
        {usagePoolRows.length > 0 ? (
          <>
            <div className="flex flex-col gap-1">
              <div className="pt-1 text-2xs font-medium text-muted-foreground">
                {t("Usage")}
              </div>
              <div className="divide-y divide-border-subtle border-y border-border-subtle">
                {usagePoolRows.map(usagePoolRow)}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <div className="pt-1 text-2xs font-medium text-muted-foreground">
                {t("Providers and models")}
              </div>
              {hasProviderOrModelRows && (
                <div className="divide-y divide-border-subtle border-y border-border-subtle">
                  {providerAndModelRows}
                </div>
              )}
              {addLimitButton}
            </div>
          </>
        ) : (
          addLimitButton
        )}
      </div>
      <div
        ref={saveRowRef}
        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 md:pl-11"
      >
        <div
          role={failed ? "alert" : "status"}
          data-iori-state={status === "saved" ? "saved" : undefined}
          className={cn(
            "min-w-0 text-xs wrap-anywhere",
            failed
              ? "text-status-failed-text"
              : dirty
                ? "text-status-waiting-text"
                : "text-status-running-text",
          )}
        >
          {failed
            ? t(status)
            : dirty
              ? t("Unsaved changes")
              : status === "saved" && t("Settings saved")}
        </div>
        <Button
          type="button"
          pending={busy}
          disabled={!dirty || quoteError}
          data-iori-action="save-cli-settings"
          onClick={() => void save()}
        >
          {t("Save CLI settings")}
        </Button>
      </div>
    </div>
  );
}
