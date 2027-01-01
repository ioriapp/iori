import { modelProvider } from "./teams.ts";

export interface CliExternalSession {
  cliId: string;
  cliName: string;
  sessionId: string;
  cwd: string;
  title?: string;
  branch?: string;
  updatedAt: number;
  openTerminalId?: string;
  resumePending?: boolean;
}

export interface CliSessionsListResult {
  sessions: CliExternalSession[];
  supported: boolean;
  failed?: boolean;
}

export interface CliProjectCandidate {
  path: string;
  name: string;
  updatedAt: number;
  cliIds: string[];
  inSidebar?: boolean;
}

export interface FoldersSuggestionsResult {
  folders: CliProjectCandidate[];
}

export function isExternalSessionId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 256 &&
    value.trim().length > 0 &&
    !value.startsWith("-") &&
    !/\p{Cc}/u.test(value)
  );
}

export type CliUsageCredits = {
  /** Unit kind: ISO 4217 currency code or generic credit count. */
  unit: "currency" | "credits";
  /** Required when unit === "currency" (3-letter uppercase ISO 4217 code, e.g. "USD"). */
  currency?: string;
  /** Unlimited credits / spend cap. */
  unlimited?: boolean;
  /** Remaining credit balance (non-negative finite number; no fixed cap). */
  remaining?: number;
  /** Amount spent in the current period (non-negative finite number). */
  used?: number;
  /** Maximum spend / credit limit for the period (positive finite number). */
  limit?: number;
  /** Credits are available, even when no numeric balance is reported. */
  available?: boolean;
  /** Optional reset timestamp in epoch ms. */
  resetsAt?: number;
};

export type CliUsageBankedResets = {
  /** Number of available rate limit resets (positive safe integer). */
  availableCount: number;
  /** Earliest known expiration timestamp in epoch ms, if available. */
  nextExpiresAt?: number;
};

export type CliUsage = {
  observedAt?: number;
  windows: {
    remaining: number;
    minutes: number;
    resetsAt?: number;
    name?: string;
    /** Adapter-owned model ID patterns. Only * is a wildcard. Named windows
     * without a matching pattern are display-only. */
    modelPatterns?: string[];
    /** Human-readable model names belonging to this window's named group. */
    modelLabels?: string[];
  }[];
  credits?: CliUsageCredits;
  bankedResets?: CliUsageBankedResets;
};
export interface CliUsagePool {
  /** Empty string for the CLI's unnamed (shared) quota pool; otherwise the named group name. */
  name: string;
  /** Model ID wildcard patterns belonging to this named pool (omitted for unnamed pool). */
  modelPatterns?: string[];
  /** Human-readable model names belonging to this named pool, when provided by the CLI. */
  modelLabels?: string[];
}
export type UsageSourceTarget = { cli: string; windowName?: string } | null;
export type UsageMappingRule = {
  kind: "all" | "provider" | "model";
  name: string;
  target: UsageSourceTarget;
};
export type CliUsageSourceInfo = {
  cli: string;
  name: string;
  missing?: boolean;
  hidden?: boolean;
  pending?: boolean;
  namedGroups?: string[];
  namedGroupsOnly?: boolean;
  /** Usage pools that models of this CLI can belong to. */
  usagePools?: CliUsagePool[];
};
export type ResolvedUsageTarget = {
  target: UsageSourceTarget;
  ruleSource: "user" | "default" | "own" | "none";
  matchedKind: "model" | "provider" | "all";
  matchedName: string;
  defaultTarget: UsageSourceTarget;
};
export type ResolvedModelUsage = ResolvedUsageTarget & {
  source?: CliUsageSourceInfo;
  status: "available" | "pending" | "missing" | "unavailable" | "none";
  windows: CliUsage["windows"];
};
/**
 * Orders usage windows: unnamed windows first, then named groups in first-seen
 * order, and shortest duration first within each group (stable on ties).
 */
export function orderUsageWindows<T extends CliUsage["windows"][number]>(
  windows: readonly T[],
): T[] {
  const groupOrder = new Map<string, number>();
  for (const window of windows) {
    if (window.name && !groupOrder.has(window.name))
      groupOrder.set(window.name, groupOrder.size + 1);
  }
  const groupOf = (window: T) =>
    window.name ? groupOrder.get(window.name)! : 0;
  return [...windows].sort(
    (a, b) => groupOf(a) - groupOf(b) || a.minutes - b.minutes,
  );
}
export type UsageWindowSelection = {
  minutes: number;
  name?: string;
};
/**
 * Picks the user-selected window when present in `windows`, otherwise the
 * window with the lowest remaining percentage (first on ties).
 */
export function selectUsageWindow<T extends CliUsage["windows"][number]>(
  windows: readonly T[],
  selected?: UsageWindowSelection,
): T | undefined {
  if (windows.length === 0) return undefined;
  if (selected) {
    const matched = windows.find(
      (window) =>
        window.minutes === selected.minutes &&
        (window.name ?? "") === (selected.name ?? ""),
    );
    if (matched) return matched;
  }
  return windows.reduce((worst, window) =>
    window.remaining < worst.remaining ? window : worst,
  );
}
/**
 * Picks up to 3 used windows (remaining < 100) with lowest remaining, or the
 * single lowest-remaining window when all are unused, preserving the received
 * order. When `pinned` is present in `windows`, it is always included (even at
 * 0% used) alongside up to 2 other used windows with lowest remaining.
 */
export function statusBarUsageWindows<T extends CliUsage["windows"][number]>(
  windows: readonly T[],
  pinned?: T,
): T[] {
  if (pinned && windows.includes(pinned)) {
    const others = windows
      .filter((window) => window !== pinned && window.remaining < 100)
      .sort((a, b) => a.remaining - b.remaining)
      .slice(0, 2);
    const selected = new Set<T>([pinned, ...others]);
    return windows.filter((window) => selected.has(window));
  }
  const used = windows.filter((window) => window.remaining < 100);
  if (used.length === 0) {
    return windows.length === 0
      ? []
      : [
          windows.reduce((worst, window) =>
            window.remaining < worst.remaining ? window : worst,
          ),
        ];
  }
  const selected = new Set(
    [...used].sort((a, b) => a.remaining - b.remaining).slice(0, 3),
  );
  return windows.filter((window) => selected.has(window));
}
function parseCliUsageCredits(value: unknown): CliUsageCredits | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (input.unit !== "currency" && input.unit !== "credits") return undefined;
  const credits: CliUsageCredits = { unit: input.unit };
  if (input.unit === "currency") {
    if (
      typeof input.currency !== "string" ||
      !/^[A-Z]{3}$/u.test(input.currency)
    )
      return undefined;
    credits.currency = input.currency;
  }
  if (input.unlimited === true) credits.unlimited = true;
  if (input.available === true) credits.available = true;
  if (
    typeof input.remaining === "number" &&
    Number.isFinite(input.remaining) &&
    input.remaining >= 0
  )
    credits.remaining = input.remaining;
  if (
    typeof input.used === "number" &&
    Number.isFinite(input.used) &&
    input.used >= 0
  ) {
    if (
      typeof input.limit === "number" &&
      Number.isFinite(input.limit) &&
      input.limit > 0
    ) {
      credits.used = input.used;
      credits.limit = input.limit;
    } else if (credits.unlimited) credits.used = input.used;
  }
  if (typeof input.resetsAt === "number" && Number.isFinite(input.resetsAt))
    credits.resetsAt = input.resetsAt;
  return credits.unlimited ||
    credits.available ||
    credits.remaining !== undefined ||
    (credits.used !== undefined && credits.limit !== undefined)
    ? credits
    : undefined;
}
function parseCliUsageBankedResets(
  value: unknown,
): CliUsageBankedResets | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (
    typeof input.availableCount !== "number" ||
    !Number.isSafeInteger(input.availableCount) ||
    input.availableCount <= 0
  )
    return undefined;
  return {
    availableCount: input.availableCount,
    ...(typeof input.nextExpiresAt === "number" &&
    Number.isFinite(input.nextExpiresAt)
      ? { nextExpiresAt: input.nextExpiresAt }
      : {}),
  };
}
/** Keep usable usage data even when other fields received from a Host/CLI are malformed. */
export function parseCliUsage(value: unknown): CliUsage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (input.windows !== undefined && !Array.isArray(input.windows))
    return undefined;
  const windows: CliUsage["windows"] = [];
  for (const value of input.windows ?? []) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const window = value as Record<string, unknown>;
    if (
      typeof window.remaining !== "number" ||
      !Number.isFinite(window.remaining) ||
      window.remaining < 0 ||
      window.remaining > 100 ||
      typeof window.minutes !== "number" ||
      !Number.isFinite(window.minutes) ||
      window.minutes <= 0 ||
      (window.resetsAt !== undefined &&
        (typeof window.resetsAt !== "number" ||
          !Number.isFinite(window.resetsAt)))
    )
      continue;
    if (
      (window.name !== undefined && typeof window.name !== "string") ||
      (window.modelPatterns !== undefined &&
        (!Array.isArray(window.modelPatterns) ||
          !window.modelPatterns.every(
            (pattern) => typeof pattern === "string",
          ))) ||
      (window.modelLabels !== undefined &&
        (!Array.isArray(window.modelLabels) ||
          !window.modelLabels.every((label) => typeof label === "string")))
    )
      continue;
    const modelLabels = Array.isArray(window.modelLabels)
      ? (window.modelLabels as string[]).filter((label) => label.length > 0)
      : [];
    windows.push({
      ...(typeof window.name === "string" ? { name: window.name } : {}),
      ...(Array.isArray(window.modelPatterns)
        ? { modelPatterns: window.modelPatterns as string[] }
        : {}),
      ...(modelLabels.length ? { modelLabels } : {}),
      remaining: window.remaining,
      minutes: window.minutes,
      ...(typeof window.resetsAt === "number"
        ? { resetsAt: window.resetsAt }
        : {}),
    });
  }
  const credits = parseCliUsageCredits(input.credits);
  const bankedResets = parseCliUsageBankedResets(input.bankedResets);
  return windows.length > 0 ||
    credits !== undefined ||
    bankedResets !== undefined
    ? {
        windows,
        ...(typeof input.observedAt === "number" &&
        Number.isFinite(input.observedAt)
          ? { observedAt: input.observedAt }
          : {}),
        ...(credits ? { credits } : {}),
        ...(bankedResets ? { bankedResets } : {}),
      }
    : undefined;
}
export function parseUsageSourceTarget(
  value: unknown,
): UsageSourceTarget | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (typeof input.cli !== "string" || input.cli.length === 0) return undefined;
  if (
    input.windowName !== undefined &&
    (typeof input.windowName !== "string" || input.windowName.length === 0)
  )
    return undefined;
  return {
    cli: input.cli,
    ...(typeof input.windowName === "string"
      ? { windowName: input.windowName }
      : {}),
  };
}
export function parseUsageMappingRule(
  value: unknown,
): UsageMappingRule | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (
    input.kind !== "all" &&
    input.kind !== "provider" &&
    input.kind !== "model"
  )
    return undefined;
  if (typeof input.name !== "string") return undefined;
  if (input.kind === "all" ? input.name !== "" : input.name.length === 0)
    return undefined;
  const target = parseUsageSourceTarget(input.target);
  if (target === undefined) return undefined;
  return { kind: input.kind, name: input.name, target };
}
export function parseUsageMappingRules(value: unknown): UsageMappingRule[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const rule = parseUsageMappingRule(item);
    return rule ? [rule] : [];
  });
}
export function parseCliUsagePools(value: unknown): CliUsagePool[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const pools: CliUsagePool[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const input = item as Record<string, unknown>;
    if (typeof input.name !== "string") continue;
    if (
      input.modelPatterns !== undefined &&
      (!Array.isArray(input.modelPatterns) ||
        !input.modelPatterns.every((pattern) => typeof pattern === "string"))
    )
      continue;
    if (
      input.modelLabels !== undefined &&
      (!Array.isArray(input.modelLabels) ||
        !input.modelLabels.every((label) => typeof label === "string"))
    )
      continue;
    const modelPatterns = Array.isArray(input.modelPatterns)
      ? (input.modelPatterns as string[]).filter(
          (pattern) => pattern.length > 0,
        )
      : [];
    const modelLabels = Array.isArray(input.modelLabels)
      ? (input.modelLabels as string[]).filter((label) => label.length > 0)
      : [];
    pools.push({
      name: input.name,
      ...(modelPatterns.length ? { modelPatterns } : {}),
      ...(modelLabels.length ? { modelLabels } : {}),
    });
  }
  return pools;
}
export function parseCliUsageSourceInfo(
  value: unknown,
): CliUsageSourceInfo | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const input = value as Record<string, unknown>;
  if (
    typeof input.cli !== "string" ||
    input.cli.length === 0 ||
    typeof input.name !== "string" ||
    input.name.length === 0
  )
    return undefined;
  const namedGroups = Array.isArray(input.namedGroups)
    ? input.namedGroups.filter(
        (group): group is string => typeof group === "string",
      )
    : undefined;
  const usagePools = parseCliUsagePools(input.usagePools);
  return {
    cli: input.cli,
    name: input.name,
    ...(typeof input.missing === "boolean" ? { missing: input.missing } : {}),
    ...(typeof input.hidden === "boolean" ? { hidden: input.hidden } : {}),
    ...(typeof input.pending === "boolean" ? { pending: input.pending } : {}),
    ...(namedGroups ? { namedGroups } : {}),
    ...(typeof input.namedGroupsOnly === "boolean"
      ? { namedGroupsOnly: input.namedGroupsOnly }
      : {}),
    ...(usagePools ? { usagePools } : {}),
  };
}
export function usageAppliesToModel(
  window: Pick<CliUsage["windows"][number], "name" | "modelPatterns">,
  model: string,
): boolean {
  if (!window.name) return true;
  return !!window.modelPatterns?.some((pattern) => {
    const parts = pattern.split("*");
    let rest = model.toLowerCase();
    if (!rest.startsWith(parts[0]!)) return false;
    rest = rest.slice(parts[0]!.length);
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i]!;
      if (i === parts.length - 1) return rest.endsWith(part);
      const position = rest.indexOf(part);
      if (position < 0) return false;
      rest = rest.slice(position + part.length);
    }
    return rest === "";
  });
}
export function belowUsageMinimum(
  minimum: string,
  usage?: CliUsage,
  model = "",
  selected?: UsageWindowSelection,
): boolean {
  if (minimum === "" || !usage?.windows.length) return false;
  const applicable = usage.windows.filter((window) =>
    usageAppliesToModel(window, model),
  );
  if (applicable.length === 0) return false;
  const threshold = Number(minimum);
  if (selected) {
    const matched = applicable.find(
      (window) =>
        window.minutes === selected.minutes &&
        (window.name ?? "") === (selected.name ?? ""),
    );
    if (matched) return matched.remaining < threshold;
  }
  return applicable.some((window) => window.remaining < threshold);
}
/**
 * Whether current usage runs ahead of the ideal pace by more than the margin.
 * Missing reset times and missing usage never count as over pace.
 */
export function overUsagePace(
  paceMargin: string | undefined,
  usage?: CliUsage,
  model = "",
  selected?: readonly UsageWindowSelection[],
  now = Date.now(),
): boolean {
  if (!paceMargin || !usage?.windows.length) return false;
  const applicable = usage.windows.filter((window) =>
    usageAppliesToModel(window, model),
  );
  if (applicable.length === 0) return false;
  const matchesSelection = (
    window: CliUsage["windows"][number],
    selection: UsageWindowSelection,
  ) =>
    window.minutes === selection.minutes &&
    (window.name ?? "") === (selection.name ?? "");
  const matched = selected?.length
    ? applicable.filter((window) =>
        selected.some((selection) => matchesSelection(window, selection)),
      )
    : [];
  let targets = matched;
  if (targets.length === 0) {
    const long = applicable.filter((window) => window.minutes >= 1440);
    targets = long.length > 0 ? long : applicable;
  }
  const margin = Number(paceMargin);
  if (!Number.isFinite(margin)) return false;
  return targets.some((window) => {
    if (
      window.resetsAt === undefined ||
      !Number.isFinite(window.resetsAt) ||
      !Number.isFinite(window.minutes) ||
      window.minutes <= 0 ||
      !Number.isFinite(now)
    )
      return false;
    const remainingMinutes = (window.resetsAt - now) / 60000;
    if (!(remainingMinutes > 0)) return false;
    const elapsedMinutes = window.minutes - remainingMinutes;
    if (!(elapsedMinutes >= 0)) return false;
    const expectedUsed = Math.min(
      100,
      Math.max(0, (elapsedMinutes / window.minutes) * 100),
    );
    const used = 100 - window.remaining;
    return window.remaining < 100 && used > expectedUsed + margin;
  });
}
export function sameUsageTarget(
  a: UsageSourceTarget | undefined,
  b: UsageSourceTarget | undefined,
): boolean {
  if (!a || !b) return !a && !b;
  return a.cli === b.cli && (a.windowName ?? "") === (b.windowName ?? "");
}
export function stripModelForCrossCliMatch(model: string): string {
  const slash = model.indexOf("/");
  const withoutProvider = slash >= 0 ? model.slice(slash + 1) : model;
  const hash = withoutProvider.indexOf("#");
  return hash >= 0 ? withoutProvider.slice(0, hash) : withoutProvider;
}
function findUsageRule(
  mappings: readonly UsageMappingRule[] | undefined,
  kind: UsageMappingRule["kind"],
  name: string,
): UsageMappingRule | undefined {
  const normalized = name.toLowerCase();
  return mappings?.find(
    (rule) =>
      rule.kind === kind &&
      (kind === "all" || rule.name.toLowerCase() === normalized),
  );
}
export function defaultUsageTargetForScope({
  cli,
  kind,
  name,
  supportsOwnUsage,
  defaultMappings,
}: {
  cli: string;
  kind: "all" | "provider" | "model";
  name: string;
  supportsOwnUsage: boolean;
  defaultMappings?: readonly UsageMappingRule[];
}): UsageSourceTarget {
  if (kind === "model") {
    const modelRule = findUsageRule(defaultMappings, "model", name);
    if (modelRule) return modelRule.target;
    const provider = modelProvider(name);
    if (provider !== "") {
      const providerRule = findUsageRule(defaultMappings, "provider", provider);
      if (providerRule) return providerRule.target;
    }
  } else if (kind === "provider") {
    const providerRule = findUsageRule(defaultMappings, "provider", name);
    if (providerRule) return providerRule.target;
  }
  const allRule = findUsageRule(defaultMappings, "all", "");
  if (allRule) return allRule.target;
  return supportsOwnUsage ? { cli } : null;
}
export function resolveUsageTarget({
  cli,
  model,
  supportsOwnUsage,
  defaultMappings,
  userMappings,
}: {
  cli: string;
  model: string;
  supportsOwnUsage: boolean;
  defaultMappings?: readonly UsageMappingRule[];
  userMappings?: readonly UsageMappingRule[];
}): ResolvedUsageTarget {
  const resolveDefault = (kind: UsageMappingRule["kind"], name: string) =>
    defaultUsageTargetForScope({
      cli,
      kind,
      name,
      supportsOwnUsage,
      defaultMappings,
    });
  const matched = (
    rule: UsageMappingRule,
    ruleSource: "user" | "default",
  ): ResolvedUsageTarget => ({
    target: rule.target,
    ruleSource,
    matchedKind: rule.kind,
    matchedName: rule.name,
    defaultTarget: resolveDefault(rule.kind, rule.name),
  });
  if (model !== "") {
    const userModel = findUsageRule(userMappings, "model", model);
    if (userModel) return matched(userModel, "user");
    const defaultModel = findUsageRule(defaultMappings, "model", model);
    if (defaultModel) return matched(defaultModel, "default");
    const provider = modelProvider(model);
    if (provider !== "") {
      const userProvider = findUsageRule(userMappings, "provider", provider);
      if (userProvider) return matched(userProvider, "user");
      const defaultProvider = findUsageRule(
        defaultMappings,
        "provider",
        provider,
      );
      if (defaultProvider) return matched(defaultProvider, "default");
    }
  }
  const userAll = findUsageRule(userMappings, "all", "");
  if (userAll) return matched(userAll, "user");
  const defaultAll = findUsageRule(defaultMappings, "all", "");
  if (defaultAll) return matched(defaultAll, "default");
  if (supportsOwnUsage) {
    return {
      target: { cli },
      ruleSource: "own",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: resolveDefault("all", ""),
    };
  }
  return {
    target: null,
    ruleSource: "none",
    matchedKind: "all",
    matchedName: "",
    defaultTarget: resolveDefault("all", ""),
  };
}
function withoutUsageModelPatterns(
  window: CliUsage["windows"][number],
): CliUsage["windows"][number] {
  const { modelPatterns: _modelPatterns, ...rest } = window;
  return rest;
}
export function resolveUsageWindows({
  cli,
  model,
  target,
  usages,
}: {
  cli: string;
  model: string;
  target: UsageSourceTarget | undefined;
  usages: ReadonlyMap<string, CliUsage>;
}): CliUsage["windows"] {
  if (!target) return [];
  const usage = usages.get(target.cli);
  if (!usage) return [];
  if (target.windowName !== undefined) {
    return orderUsageWindows(
      usage.windows
        .filter((window) => window.name === target.windowName)
        .map(withoutUsageModelPatterns),
    );
  }
  if (target.cli === cli) {
    return orderUsageWindows(
      usage.windows.filter((window) => usageAppliesToModel(window, model)),
    );
  }
  const stripped = stripModelForCrossCliMatch(model);
  return orderUsageWindows(
    usage.windows
      .filter(
        (window) =>
          usageAppliesToModel(window, model) ||
          usageAppliesToModel(window, stripped),
      )
      .map(withoutUsageModelPatterns),
  );
}
export function extractUsagePoolsFromWindows(
  windows: readonly CliUsage["windows"][number][],
  namedGroupsOnly = false,
): CliUsagePool[] {
  const pools: CliUsagePool[] = namedGroupsOnly ? [] : [{ name: "" }];
  const named = new Map<
    string,
    {
      pool: CliUsagePool;
      patterns: Set<string>;
      labels: Set<string>;
    }
  >();
  for (const window of windows) {
    if (!window.name || !window.modelPatterns?.length) continue;
    let entry = named.get(window.name);
    if (!entry) {
      entry = {
        pool: { name: window.name, modelPatterns: [] },
        patterns: new Set(),
        labels: new Set(),
      };
      named.set(window.name, entry);
      pools.push(entry.pool);
    }
    for (const pattern of window.modelPatterns) {
      if (entry.patterns.has(pattern)) continue;
      entry.patterns.add(pattern);
      entry.pool.modelPatterns!.push(pattern);
    }
    for (const label of window.modelLabels ?? []) {
      if (!label || entry.labels.has(label)) continue;
      entry.labels.add(label);
      (entry.pool.modelLabels ??= []).push(label);
    }
  }
  return pools;
}
export function resolveModelUsagePools(input: {
  cli: string;
  model: string;
  supportsOwnUsage: boolean;
  defaultMappings?: readonly UsageMappingRule[];
  userMappings?: readonly UsageMappingRule[];
  poolsByCli: ReadonlyMap<string, readonly CliUsagePool[]>;
}): { cli: string; name: string }[] {
  const resolved = resolveUsageTarget({
    cli: input.cli,
    model: input.model,
    supportsOwnUsage: input.supportsOwnUsage,
    ...(input.defaultMappings
      ? { defaultMappings: input.defaultMappings }
      : {}),
    ...(input.userMappings ? { userMappings: input.userMappings } : {}),
  });
  const target = resolved.target;
  if (!target) return [];
  if (target.windowName !== undefined)
    return [{ cli: target.cli, name: target.windowName }];
  const stripped =
    target.cli !== input.cli
      ? stripModelForCrossCliMatch(input.model)
      : undefined;
  const result: { cli: string; name: string }[] = [];
  const seen = new Set<string>();
  const add = (cli: string, name: string) => {
    const key = JSON.stringify([cli, name]);
    if (seen.has(key)) return;
    seen.add(key);
    result.push({ cli, name });
  };
  for (const pool of input.poolsByCli.get(target.cli) ?? []) {
    if (pool.name === "") {
      add(target.cli, "");
      continue;
    }
    if (!pool.modelPatterns?.length) continue;
    if (
      usageAppliesToModel(pool, input.model) ||
      (stripped !== undefined && usageAppliesToModel(pool, stripped))
    )
      add(target.cli, pool.name);
  }
  return result;
}
export function resolveModelUsage({
  cli,
  model,
  supportsOwnUsage,
  defaultMappings,
  userMappings,
  usages,
  usageSources,
}: {
  cli: string;
  model: string;
  supportsOwnUsage: boolean;
  defaultMappings?: readonly UsageMappingRule[];
  userMappings?: readonly UsageMappingRule[];
  usages: ReadonlyMap<string, CliUsage>;
  usageSources?: ReadonlyMap<string, CliUsageSourceInfo>;
}): ResolvedModelUsage {
  const resolved = resolveUsageTarget({
    cli,
    model,
    supportsOwnUsage,
    defaultMappings,
    userMappings,
  });
  const windows = resolveUsageWindows({
    cli,
    model,
    target: resolved.target,
    usages,
  });
  const source = resolved.target
    ? usageSources?.get(resolved.target.cli)
    : undefined;
  const status: ResolvedModelUsage["status"] = !resolved.target
    ? "none"
    : windows.length > 0
      ? "available"
      : source?.missing
        ? "missing"
        : source?.pending
          ? "pending"
          : "unavailable";
  return {
    ...resolved,
    ...(source ? { source } : {}),
    status,
    windows,
  };
}
function usageWindowSelection(
  window: CliUsage["windows"][number],
): UsageWindowSelection {
  return {
    minutes: window.minutes,
    ...(window.name !== undefined ? { name: window.name } : {}),
  };
}
export function belowResolvedUsageMinimum(
  minimum: string,
  windows: readonly CliUsage["windows"][number][],
  selected?: UsageWindowSelection,
): { below: boolean; window?: UsageWindowSelection } {
  if (minimum === "" || windows.length === 0) return { below: false };
  const threshold = Number(minimum);
  if (selected) {
    const matched = windows.find(
      (window) =>
        window.minutes === selected.minutes &&
        (window.name ?? "") === (selected.name ?? ""),
    );
    if (matched) {
      return matched.remaining < threshold
        ? { below: true, window: selected }
        : { below: false };
    }
  }
  let lowest: CliUsage["windows"][number] | undefined;
  for (const window of windows) {
    if (!(window.remaining < threshold)) continue;
    if (!lowest || window.remaining < lowest.remaining) lowest = window;
  }
  return lowest
    ? { below: true, window: usageWindowSelection(lowest) }
    : { below: false };
}
export function overResolvedUsagePace(
  paceMargin: string | undefined,
  windows: readonly CliUsage["windows"][number][],
  selected?: readonly UsageWindowSelection[],
  now = Date.now(),
): { over: boolean; windows: UsageWindowSelection[] } {
  if (!paceMargin || windows.length === 0) return { over: false, windows: [] };
  const matchesSelection = (
    window: CliUsage["windows"][number],
    selection: UsageWindowSelection,
  ) =>
    window.minutes === selection.minutes &&
    (window.name ?? "") === (selection.name ?? "");
  const matched = selected?.length
    ? windows.filter((window) =>
        selected.some((selection) => matchesSelection(window, selection)),
      )
    : [];
  let targets: readonly CliUsage["windows"][number][] = matched;
  if (targets.length === 0) {
    const long = windows.filter((window) => window.minutes >= 1440);
    targets = long.length > 0 ? long : windows;
  }
  const margin = Number(paceMargin);
  if (!Number.isFinite(margin)) return { over: false, windows: [] };
  const over = targets.filter((window) => {
    if (
      window.resetsAt === undefined ||
      !Number.isFinite(window.resetsAt) ||
      !Number.isFinite(window.minutes) ||
      window.minutes <= 0 ||
      !Number.isFinite(now)
    )
      return false;
    const remainingMinutes = (window.resetsAt - now) / 60000;
    if (!(remainingMinutes > 0)) return false;
    const elapsedMinutes = window.minutes - remainingMinutes;
    if (!(elapsedMinutes >= 0)) return false;
    const expectedUsed = Math.min(
      100,
      Math.max(0, (elapsedMinutes / window.minutes) * 100),
    );
    const used = 100 - window.remaining;
    return window.remaining < 100 && used > expectedUsed + margin;
  });
  return {
    over: over.length > 0,
    windows: over.map(usageWindowSelection),
  };
}
export type CliDefinitionFileKind = "usage" | "tokens" | "plugin";
export interface CliDefinitionFile {
  name: string;
  kind: CliDefinitionFileKind;
}

/** CLI identity and its icon are supplied by the Host's CLI definition. */
export interface CliSummary {
  /** Only the CLI list carries picker visibility. */
  hidden?: boolean;
  id: string;
  name: string;
  /** Bundled asset names, or content hashes read from the authenticated Host. */
  icon?: { light: string; dark?: string; source?: "host" };
  /** The definition has an icon that the user can reset. */
  customIcon?: boolean;
  version?: string;
  supportsUsage?: boolean;
  /** Whether this CLI accepts an effort setting at launch. */
  launchEffort?: boolean;
  usage?: CliUsage;
  defaultUsageMappings?: UsageMappingRule[];
  usageMappings?: UsageMappingRule[];
  usageGroups?: string[];
  usageNamedGroupsOnly?: boolean;
  startupArguments?: string;
  /** Only the CLI list carries where the definition comes from. */
  source?: import("./cli-definitions.ts").CliDefinitionSource;
  /** A user's definition whose command this Host does not find. It is only
   * listed for the AI agents screen and cannot be launched. */
  missing?: boolean;
  support?: Record<
    import("./cli-definitions.ts").CliFeature,
    import("./cli-definitions.ts").CliSupport
  >;
  /** The JSON of the definition in use, for editing it. */
  definition?: string;
  files?: CliDefinitionFile[];
  /** Present when the definition was made from the name and command. */
  simple?: import("./cli-definitions.ts").CliSimpleDefinition;
}
export interface CliListResult {
  orderable?: true;
  clis: (CliSummary & { hidden: boolean })[];
  shell?: string;
  lastUsedId?: string;
  /** Definitions in `cli-definitions/` that are not read, and why. */
  failed?: import("./cli-definitions.ts").CliDefinitionFailure[];
  usageSources?: CliUsageSourceInfo[];
}

/** CLI-owned identity used to resume; conversation content remains in the CLI. */
export interface CliSession {
  id: string;
  file?: string;
}

export interface CliApproval {
  id: string;
  canRespond: true;
  tool?: string;
  command?: string;
  paths?: string[];
  resources?: string[];
}

export interface TerminalApprovalResponse {
  status: "sent" | "stale" | "unavailable";
}

function parseCliApproval(value: unknown): CliApproval | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || !item.id || item.canRespond !== true)
    return undefined;
  return {
    id: item.id,
    canRespond: true,
    ...(typeof item.tool === "string" ? { tool: approvalText(item.tool) } : {}),
    ...(typeof item.command === "string"
      ? { command: approvalText(item.command) }
      : {}),
    ...Object.fromEntries(
      ["paths", "resources"].flatMap((key) =>
        Array.isArray(item[key])
          ? [
              [
                key,
                item[key]
                  .filter((v): v is string => typeof v === "string")
                  .map(approvalText),
              ],
            ]
          : [],
      ),
    ),
  };
}

/** Live hook state. It belongs to this Host process, never to saved sessions. */
export interface CliStatus {
  state: "active" | "waiting" | "done" | "stopped" | "idle";
  since: number;
  /** Beginning of the current continuous wait, independent of its contents. */
  waitingSince?: number;
  /** Latest assistant text from a CLI hook, kept only in this live state. */
  response?: string;
  outcome?: "failure";
  failure?: string;
  /** False while the user has not yet seen this failure. */
  seen?: boolean;
  /** Work still running after a CLI response, as reported by its hooks. */
  backgroundTasks?: { command?: string; description?: string }[];
  activity?:
    { kind: "thinking" } | { kind: "tool"; tool: string; summary?: string };
  attention?: {
    kind: "approval" | "question";
    tool?: string;
    summary?: string;
    approval?: CliApproval;
  };
  /** While active: when the Host saw the CLI stop making progress (no
   * terminal output for 2 minutes, or a stopped descendant process). */
  stalledSince?: number;
  /** While active: first confirmation of the current repeated output. */
  repeatingSince?: number;
}

export function parseCliStatus(value: unknown): CliStatus | undefined {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>;
  const state = input.state;
  if (
    state !== "active" &&
    state !== "waiting" &&
    state !== "done" &&
    state !== "stopped" &&
    state !== "idle"
  )
    return undefined;
  if (typeof input.since !== "number") return undefined;
  let attention: CliStatus["attention"];
  if (
    state === "waiting" &&
    input.attention &&
    typeof input.attention === "object"
  ) {
    const item = input.attention as Record<string, unknown>;
    if (item.kind === "approval" || item.kind === "question") {
      attention = {
        kind: item.kind,
        ...(item.kind === "approval" && parseCliApproval(item.approval)
          ? { approval: parseCliApproval(item.approval) }
          : {}),
        ...(typeof item.tool === "string"
          ? { tool: item.tool.slice(0, 4096) }
          : {}),
        ...(typeof item.summary === "string"
          ? { summary: item.summary.slice(0, 4096) }
          : {}),
      };
    }
  }
  const item =
    input.activity && typeof input.activity === "object"
      ? (input.activity as Record<string, unknown>)
      : undefined;
  const activity: CliStatus["activity"] =
    state !== "active"
      ? undefined
      : item?.kind === "thinking"
        ? { kind: "thinking" }
        : item?.kind === "tool" && typeof item.tool === "string"
          ? {
              kind: "tool",
              tool: item.tool.slice(0, 4096),
              ...(typeof item.summary === "string"
                ? { summary: item.summary.slice(0, 4096) }
                : {}),
            }
          : undefined;
  return {
    state,
    since: input.since,
    ...(state === "waiting" &&
    typeof input.waitingSince === "number" &&
    Number.isFinite(input.waitingSince)
      ? { waitingSince: input.waitingSince }
      : {}),
    ...(Array.isArray(input.backgroundTasks)
      ? {
          backgroundTasks: input.backgroundTasks.flatMap((task: unknown) => {
            if (!task || typeof task !== "object") return [];
            const item = task as Record<string, unknown>;
            return [
              {
                ...(typeof item.command === "string"
                  ? { command: item.command }
                  : {}),
                ...(typeof item.description === "string"
                  ? { description: item.description }
                  : {}),
              },
            ];
          }),
        }
      : {}),
    ...(activity ? { activity } : {}),
    ...(attention ? { attention } : {}),
    ...(state === "active" &&
    typeof input.stalledSince === "number" &&
    Number.isFinite(input.stalledSince)
      ? { stalledSince: input.stalledSince }
      : {}),
    ...(state === "active" &&
    typeof input.repeatingSince === "number" &&
    Number.isFinite(input.repeatingSince)
      ? { repeatingSince: input.repeatingSince }
      : {}),
    ...(typeof input.response === "string"
      ? { response: input.response.slice(0, 4096) }
      : {}),
    ...(input.outcome === "failure" ? { outcome: "failure" as const } : {}),
    ...(typeof input.failure === "string"
      ? { failure: notificationText(input.failure) }
      : {}),
    ...(typeof input.seen === "boolean" ? { seen: input.seen } : {}),
  };
}

/** Local OS notification routing; IDs are never inferred from titles or paths. */
export interface CliNotificationTarget {
  hostKey: string;
  terminalId: string;
  teamId?: string;
}
export interface CliNotification {
  id: number;
  title: string;
  body: string;
  target: CliNotificationTarget;
}

/** Stable Android notification ID; 1 belongs to the connection service. */
export function cliNotificationId(target: CliNotificationTarget): number {
  let hash = 2166136261;
  for (const character of JSON.stringify([target.hostKey, target.terminalId]))
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return 2 + ((hash >>> 0) % 2147483646);
}

const bidiControls = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

function credentialPattern(space: string) {
  const key = "token|password|secret|api[_-]?key|authorization";
  const separator = `(?:${space}*[=:]${space}*|${space}+)`;
  const bearer = `Bearer${space}+`;
  return new RegExp(
    String.raw`((?:${key})${separator}(?:${bearer})?|${bearer})(?:"[^"\n]*"|'[^'\n]*'|\S+)`,
    "giu",
  );
}

const notificationCredentials = credentialPattern("\\s");
const approvalCredentials = credentialPattern("[^\\S\\n]");

/** Text exposed in OS notifications: strip controls and redact credentials. */
export function notificationText(value: string): string {
  return value
    .replace(/\p{Cc}/gu, " ")
    .replace(bidiControls, "")
    .replace(notificationCredentials, "$1[redacted]")
    .slice(0, 4096);
}

/** Keep command lines distinct so a comment cannot hide the next command. */
export function approvalText(value: string): string {
  return value
    .replace(/\r\n/gu, "\n")
    .replace(/(?![\n\t])\p{Cc}/gu, " ")
    .replace(bidiControls, "")
    .replace(approvalCredentials, "$1[redacted]");
}

/** Notification targets can arrive through an external OS protocol URL. */
export function parseCliNotificationTarget(
  value: unknown,
): CliNotificationTarget | undefined {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>;
  if (
    typeof input.hostKey !== "string" ||
    !/^[0-9a-fA-F]{64}$/u.test(input.hostKey) ||
    typeof input.terminalId !== "string" ||
    !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/u.test(
      input.terminalId,
    )
  )
    return undefined;
  if (
    input.teamId !== undefined &&
    (typeof input.teamId !== "string" ||
      !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/u.test(
        input.teamId,
      ))
  )
    return undefined;
  return {
    ...(typeof input.teamId === "string"
      ? { teamId: input.teamId.toLowerCase() }
      : {}),
    hostKey: input.hostKey.toLowerCase(),
    terminalId: input.terminalId.toLowerCase(),
  };
}
