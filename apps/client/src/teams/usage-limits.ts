import {
  limitKey,
  limitTarget,
  type CapacityWaitingReason,
  type CliSummary,
  type CliUsageSourceInfo,
  type UsageMappingRule,
} from "@iori/protocol";

export type UsageLimitPoolRow = {
  key: string;
  name: string;
  missing: boolean;
  modelLabels?: string[];
};

function usageMappingKey(rule: UsageMappingRule): string {
  return `${rule.kind}:${rule.kind === "all" ? "" : rule.name.toLowerCase()}`;
}

function externalUnnamedUsageReferrers(
  cli: string,
  clis: readonly CliSummary[],
): CliSummary[] {
  const referrers: CliSummary[] = [];
  for (const other of clis) {
    if (other.id === cli || other.missing || other.hidden) continue;
    const effective = new Map<string, UsageMappingRule>();
    for (const rule of other.defaultUsageMappings ?? []) {
      effective.set(usageMappingKey(rule), rule);
    }
    for (const rule of other.usageMappings ?? []) {
      effective.set(usageMappingKey(rule), rule);
    }
    for (const rule of effective.values()) {
      if (
        rule.target !== null &&
        rule.target.cli === cli &&
        !rule.target.windowName
      ) {
        referrers.push(other);
        break;
      }
    }
  }
  return referrers;
}

export function visibleUsageLimitPools({
  cli,
  clis,
  source,
  limits,
  editingEmpty,
}: {
  cli: string;
  clis: readonly CliSummary[];
  source?: CliUsageSourceInfo;
  limits: Readonly<Record<string, string>>;
  editingEmpty?: string | null;
}): UsageLimitPoolRow[] {
  if (source?.usagePools === undefined) return [];
  const hasValue = (key: string) =>
    Boolean(limits[key]) || editingEmpty === key;
  const rows: UsageLimitPoolRow[] = [];

  const unnamedKey = limitKey(cli, "usage", "");
  const referrers = externalUnnamedUsageReferrers(cli, clis);
  if (
    source.usagePools.some((pool) => pool.name === "") &&
    (referrers.length > 0 || hasValue(unnamedKey))
  ) {
    const selfName = clis.find((entry) => entry.id === cli)?.name ?? cli;
    rows.push({
      key: unnamedKey,
      name: "",
      missing: false,
      ...(referrers.length > 0
        ? { modelLabels: [selfName, ...referrers.map((entry) => entry.name)] }
        : {}),
    });
  }

  const activeNames = new Set<string>();
  for (const pool of source.usagePools) {
    if (pool.name === "" || activeNames.has(pool.name)) continue;
    activeNames.add(pool.name);
    rows.push({
      key: limitKey(cli, "usage", pool.name),
      name: pool.name,
      missing: false,
      ...(pool.modelLabels !== undefined
        ? { modelLabels: pool.modelLabels }
        : {}),
    });
  }

  const missingRows: UsageLimitPoolRow[] = [];
  for (const key of Object.keys(limits)) {
    const target = limitTarget(key);
    if (
      target.cli !== cli ||
      target.kind !== "usage" ||
      target.name === "" ||
      activeNames.has(target.name) ||
      !hasValue(key)
    ) {
      continue;
    }
    missingRows.push({ key, name: target.name, missing: true });
  }
  missingRows.sort((a, b) => a.name.localeCompare(b.name));
  rows.push(...missingRows);

  return rows;
}

export function formatCapacityReasons(
  reasons: readonly CapacityWaitingReason[],
  t: (key: string) => string,
  cliName: (cli: string) => string,
): string {
  const formatted = reasons.map((reason) => {
    const resolvedCli =
      reason.cliName ?? (reason.cli ? cliName(reason.cli) : "");
    const name =
      reason.scope === "usage"
        ? reason.name
          ? reason.name
          : t("Usage for {name}").replace("{name}", () => resolvedCli)
        : reason.scope === "cli"
          ? resolvedCli
          : (reason.name ?? "");
    return t("Concurrency limit: {name} {used}/{limit}").replace(
      /\{name\}|\{used\}|\{limit\}/gu,
      (token) =>
        token === "{name}"
          ? name
          : token === "{used}"
            ? String(reason.used)
            : reason.limit,
    );
  });
  return [...new Set(formatted)].join(" · ");
}
