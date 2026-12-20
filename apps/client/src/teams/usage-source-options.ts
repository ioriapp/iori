import {
  defaultUsageTargetForScope,
  resolveModelUsage,
  resolveUsageTarget,
  sameUsageTarget,
  type CliSummary,
  type CliUsage,
  type CliUsageSourceInfo,
  type ResolvedModelUsage,
  type ResolvedUsageTarget,
  type UsageMappingRule,
  type UsageSourceTarget,
} from "@iori/protocol";
import { modelProvider } from "./model-catalog.ts";

export {
  defaultUsageTargetForScope,
  resolveModelUsage,
  resolveUsageTarget,
  sameUsageTarget,
};

export type UsageSourceOption = {
  value: string;
  label: string;
  target: UsageSourceTarget | "auto";
};

export type UsageMappingScope = {
  kind: UsageMappingRule["kind"];
  name: string;
};

export function encodeUsageSourceValue(
  target: UsageSourceTarget | "auto",
): string {
  if (target === "auto") return "auto";
  if (target === null) return "none";
  return `target:${JSON.stringify(
    target.windowName !== undefined
      ? [target.cli, target.windowName]
      : [target.cli],
  )}`;
}

export function decodeUsageSourceValue(
  value: string,
): UsageSourceTarget | "auto" {
  if (value === "auto") return "auto";
  if (value === "none") return null;
  if (value.startsWith("target:")) {
    const parsed = JSON.parse(value.slice("target:".length)) as
      [string] | [string, string];
    return parsed.length === 2
      ? { cli: parsed[0], windowName: parsed[1] }
      : { cli: parsed[0] };
  }
  return "auto";
}

export function cliSupportsOwnUsage(
  cliId: string,
  clis: readonly CliSummary[],
  usageClis?: readonly string[],
): boolean {
  const cli = clis.find((entry) => entry.id === cliId);
  return cli?.supportsUsage ?? usageClis?.includes(cliId) ?? false;
}

export function usageSourceMaps(
  clis: readonly CliSummary[],
  usageSources: readonly CliUsageSourceInfo[],
): {
  usages: Map<string, CliUsage>;
  sources: Map<string, CliUsageSourceInfo>;
} {
  const usages = new Map<string, CliUsage>();
  const sources = new Map<string, CliUsageSourceInfo>();
  for (const cli of clis) {
    if (cli.usage) usages.set(cli.id, cli.usage);
  }
  for (const source of usageSources) {
    sources.set(source.cli, source);
  }
  return { usages, sources };
}

export function usageSourceCliName(
  cliId: string,
  sources: readonly CliUsageSourceInfo[],
  clis?: readonly CliSummary[],
  cliNames?: Readonly<Record<string, string>>,
): string {
  return (
    sources.find((source) => source.cli === cliId)?.name ??
    clis?.find((cli) => cli.id === cliId)?.name ??
    cliNames?.[cliId] ??
    cliId
  );
}

export function usageTargetLabel(
  target: UsageSourceTarget | undefined,
  sources: readonly CliUsageSourceInfo[],
  t: (key: string) => string,
  clis?: readonly CliSummary[],
  cliNames?: Readonly<Record<string, string>>,
): string {
  if (!target) return t("None");
  const sourceName = usageSourceCliName(target.cli, sources, clis, cliNames);
  if (target.windowName) {
    return target.windowName.toLowerCase().startsWith(sourceName.toLowerCase())
      ? target.windowName
      : `${sourceName} · ${target.windowName}`;
  }
  return sourceName;
}

export function buildUsageSourceOptions({
  defaultTarget,
  currentTarget,
  usageSources,
  t,
  clis,
  cliNames,
}: {
  defaultTarget: UsageSourceTarget;
  currentTarget: UsageSourceTarget;
  usageSources: readonly CliUsageSourceInfo[];
  t: (key: string) => string;
  clis?: readonly CliSummary[];
  cliNames?: Readonly<Record<string, string>>;
}): UsageSourceOption[] {
  const options: UsageSourceOption[] = [];
  const seenTargets: UsageSourceTarget[] = [];
  const pushTarget = (target: UsageSourceTarget, label: string) => {
    if (
      target !== null &&
      seenTargets.some((existing) => sameUsageTarget(existing, target))
    )
      return;
    seenTargets.push(target);
    options.push({
      value: encodeUsageSourceValue(target),
      label,
      target,
    });
  };

  if (defaultTarget !== null) {
    options.push({
      value: "auto",
      label: t("Auto ({name})").replace("{name}", () =>
        usageTargetLabel(defaultTarget, usageSources, t, clis, cliNames),
      ),
      target: "auto",
    });
  }

  for (const source of usageSources) {
    if (source.missing) {
      if (currentTarget && currentTarget.cli === source.cli) {
        const displayName = usageTargetLabel(
          currentTarget,
          usageSources,
          t,
          clis,
          cliNames,
        );
        pushTarget(
          currentTarget,
          t("{cli} (not found on this Host)").replace(
            "{cli}",
            () => displayName,
          ),
        );
      }
      continue;
    }
    if (source.namedGroupsOnly) {
      if (source.namedGroups?.length) {
        for (const group of source.namedGroups) {
          const target: UsageSourceTarget = {
            cli: source.cli,
            windowName: group,
          };
          pushTarget(
            target,
            usageTargetLabel(target, usageSources, t, clis, cliNames),
          );
        }
      } else {
        pushTarget({ cli: source.cli }, source.name);
      }
      continue;
    }
    pushTarget({ cli: source.cli }, source.name);
  }

  if (
    currentTarget !== null &&
    !seenTargets.some((existing) => sameUsageTarget(existing, currentTarget))
  ) {
    pushTarget(
      currentTarget,
      usageTargetLabel(currentTarget, usageSources, t, clis, cliNames),
    );
  }

  options.push({
    value: "none",
    label: t("None"),
    target: null,
  });

  return options;
}

export function sameUsageMappingScope(
  rule: UsageMappingRule,
  kind: UsageMappingRule["kind"],
  name: string,
): boolean {
  return (
    rule.kind === kind &&
    (kind === "all" || rule.name.toLowerCase() === name.toLowerCase())
  );
}

export function findUsageMappingRule(
  rules: readonly UsageMappingRule[] | undefined,
  kind: UsageMappingRule["kind"],
  name: string,
): UsageMappingRule | undefined {
  return rules?.find((rule) => sameUsageMappingScope(rule, kind, name));
}

export function upsertUsageMapping(
  rules: readonly UsageMappingRule[] | undefined,
  kind: UsageMappingRule["kind"],
  name: string,
  target: UsageSourceTarget | "auto",
): UsageMappingRule[] {
  const next = (rules ?? []).filter(
    (rule) => !sameUsageMappingScope(rule, kind, name),
  );
  if (target !== "auto") {
    next.push({ kind, name: kind === "all" ? "" : name, target });
  }
  return next;
}

export function popoverUsageScope(
  model: string,
  userMappings?: readonly UsageMappingRule[],
): UsageMappingScope {
  if (model !== "" && findUsageMappingRule(userMappings, "model", model)) {
    return { kind: "model", name: model };
  }
  const provider = modelProvider(model);
  if (provider !== "") {
    return { kind: "provider", name: provider };
  }
  if (model !== "") {
    return { kind: "model", name: model };
  }
  return { kind: "all", name: "" };
}

export function popoverDefaultUsageTarget({
  cli,
  kind,
  name,
  supportsOwnUsage,
  defaultMappings,
  userMappings,
}: {
  cli: string;
  kind: UsageMappingRule["kind"];
  name: string;
  supportsOwnUsage: boolean;
  defaultMappings?: readonly UsageMappingRule[];
  userMappings?: readonly UsageMappingRule[];
}): UsageSourceTarget {
  const probeModel =
    kind === "model" ? name : kind === "provider" ? `${name}/` : "";
  const withoutScope = userMappings?.filter(
    (rule) => !sameUsageMappingScope(rule, kind, name),
  );
  return resolveUsageTarget({
    cli,
    model: probeModel,
    supportsOwnUsage,
    defaultMappings,
    userMappings: withoutScope,
  }).target;
}

export function resolveCandidateUsage({
  cli,
  model,
  clis,
  usageClis,
  usageSources,
}: {
  cli: string;
  model: string;
  clis: readonly CliSummary[];
  usageClis?: readonly string[];
  usageSources: readonly CliUsageSourceInfo[];
}): ResolvedModelUsage & {
  usages: Map<string, CliUsage>;
  sources: Map<string, CliUsageSourceInfo>;
  targetCli?: CliSummary;
  targetUsage?: CliUsage;
} {
  const entry = clis.find((item) => item.id === cli);
  const { usages, sources } = usageSourceMaps(clis, usageSources);
  const resolved = resolveModelUsage({
    cli,
    model,
    supportsOwnUsage: cliSupportsOwnUsage(cli, clis, usageClis),
    defaultMappings: entry?.defaultUsageMappings,
    userMappings: entry?.usageMappings,
    usages,
    usageSources: sources,
  });
  const targetUsage = resolved.target
    ? usages.get(resolved.target.cli)
    : undefined;
  return {
    ...resolved,
    usages,
    sources,
    targetCli: resolved.target
      ? clis.find((item) => item.id === resolved.target!.cli)
      : undefined,
    targetUsage,
  };
}

export function usageUnavailableMessage({
  status,
  target,
  usageSources,
  clis,
  cliNames,
  t,
  variant,
}: {
  status: ResolvedModelUsage["status"] | ResolvedUsageTarget["ruleSource"];
  target: UsageSourceTarget;
  usageSources: readonly CliUsageSourceInfo[];
  clis?: readonly CliSummary[];
  cliNames?: Readonly<Record<string, string>>;
  t: (key: string) => string;
  variant: "plain" | "warning" | "replace";
}): string | undefined {
  if (status === "pending" || status === "available") return undefined;
  if (status === "none") {
    return variant === "warning"
      ? t(
          "This model’s usage limits are set to None, so usage settings aren’t applied.",
        )
      : undefined;
  }
  const name = target
    ? usageSourceCliName(target.cli, usageSources, clis, cliNames)
    : "";
  if (status === "missing") {
    return t(
      variant === "warning"
        ? "{cli} was not found on this Host, so usage settings aren’t applied."
        : variant === "replace"
          ? "{cli} was not found on this Host, so usage settings won’t apply to the target."
          : "{cli} was not found on this Host, so its usage limits are unavailable",
    ).replace("{cli}", () => name);
  }
  if (status === "unavailable") {
    return t(
      variant === "warning"
        ? "{cli} usage limits are unavailable, so usage settings aren’t applied."
        : variant === "replace"
          ? "{cli} usage limits are unavailable, so usage settings won’t apply to the target."
          : "{cli} usage limits are unavailable",
    ).replace("{cli}", () => name);
  }
  return undefined;
}
