import type { Automation } from "./automations.ts";
import {
  sameUsageTarget,
  usageAppliesToModel,
  type CliUsage,
  type UsageSourceTarget,
  type UsageWindowSelection,
} from "./cli.ts";
import type { TeamParamsByMethod } from "./team-methods.ts";
import {
  candidateServiceTiers,
  limitKey,
  limitTarget,
  normalizeCandidateOptions,
  sameCandidateOptions,
  type Candidate,
  type CliModels,
  type Difficulty,
  type ReplacedModelRef,
  type Role,
  type Team,
  type TeamDefinition,
} from "./teams.ts";

export type ModelRef = ReplacedModelRef;
export type PermissionValue = Pick<
  Candidate,
  "permission" | "sandbox" | "tools"
>;
export type DistinctPermissionGroup = {
  key: string;
  value: PermissionValue;
  count: number;
};

export type UsedModelEntry = ModelRef & {
  /** Both totals include hidden teams. */
  teamCount: number;
  teamMatchCount: number;
  /** Subsets of teamCount and teamMatchCount respectively. */
  hiddenTeamCount: number;
  hiddenTeamMatchCount: number;
  automationCount: number;
  limitValue?: string;
};

const difficulties: Difficulty[] = ["high", "medium", "low"];

function* teamCandidates(definition: TeamDefinition) {
  if (definition.parent.cli) yield { candidate: definition.parent };
  for (const role of definition.roles)
    for (const difficulty of difficulties)
      for (const [index, candidate] of role.candidates[difficulty].entries())
        yield { candidate, role, difficulty, index };
}

export function extractUsedModels({
  teams,
  automations = [],
  limits = {},
  cliOrder = [],
}: {
  teams: { saved: Team; hidden?: boolean }[];
  automations?: Automation[];
  limits?: Record<string, string>;
  cliOrder?: string[];
}): UsedModelEntry[] {
  const entries = new Map<string, UsedModelEntry>();
  function entry({ cli, cliName, model }: ModelRef) {
    const key = limitKey(cli, "model", model);
    let value = entries.get(key);
    if (!value) {
      value = {
        cli,
        model,
        teamCount: 0,
        teamMatchCount: 0,
        hiddenTeamCount: 0,
        hiddenTeamMatchCount: 0,
        automationCount: 0,
      };
      entries.set(key, value);
    }
    if (cliName && !value.cliName) value.cliName = cliName;
    return value;
  }
  for (const { saved, hidden } of teams) {
    const seen = new Set<UsedModelEntry>();
    for (const { candidate } of teamCandidates(saved)) {
      const value = entry(candidate);
      value.teamMatchCount++;
      if (hidden) value.hiddenTeamMatchCount++;
      if (seen.has(value)) continue;
      seen.add(value);
      value.teamCount++;
      if (hidden) value.hiddenTeamCount++;
    }
  }
  for (const { target } of automations)
    if (target.kind === "cli") entry(target.candidate).automationCount++;
  for (const [key, limit] of Object.entries(limits)) {
    const { cli, kind, name } = limitTarget(key);
    if (kind === "model") entry({ cli, model: name }).limitValue = limit;
  }
  const order = new Map(cliOrder.map((cli, index) => [cli, index]));
  return [...entries.values()].sort((a, b) => {
    if (a.cli === b.cli) return Number(b.model === "") - Number(a.model === "");
    return (
      (order.get(a.cli) ?? cliOrder.length) -
        (order.get(b.cli) ?? cliOrder.length) || (a.cli < b.cli ? -1 : 1)
    );
  });
}

export type CandidateReplacementNote =
  | { kind: "effort-cleared"; from: string }
  | { kind: "speed-cleared"; from: string }
  | { kind: "option-cleared"; key: string; from: string }
  | { kind: "usage-windows-reset" }
  | { kind: "usage-cleared" }
  | {
      kind: "usage-source-changed";
      from: string;
      to: string;
      windowsReset?: boolean;
    }
  | { kind: "permission-changed"; from: PermissionValue; to: PermissionValue }
  | { kind: "duplicate-removed" };

export type CandidateReplacementOptions = {
  target: ModelRef;
  targetCatalog?: CliModels;
  targetUsage?: CliUsage;
  targetSupportsUsage: boolean;
  permissionMap?: Record<string, PermissionValue>;
  sourceUsageTarget?: UsageSourceTarget;
  sourceUsageLabel?: string;
  targetUsageTarget?: UsageSourceTarget;
  targetUsageLabel?: string;
  targetUsageWindows?: CliUsage["windows"];
};

export type ModelReplacementPlanInput = CandidateReplacementOptions & {
  teams: {
    id: string;
    definition: TeamDefinition;
    /** Supply the saved definition when previewing an unsaved draft. */
    savedDefinition?: TeamDefinition;
    version: number;
    hidden?: boolean;
  }[];
  automations?: Automation[];
  limits?: Record<string, string>;
  source: ModelRef;
  /** @deprecated Drafts are selectable. Pass savedDefinition on each edited team. */
  dirtyTeamIds?: ReadonlySet<string>;
  includeAutomations?: boolean;
  includeLimitCopy?: boolean;
};

type ReplacementItem = {
  id: string;
  before: Candidate;
  after: Candidate;
  notes: CandidateReplacementNote[];
};

export type TeamReplacementItem = ReplacementItem & {
  teamId: string;
  kind: "parent" | "candidate";
  roleId?: string;
  roleName?: string;
  difficulty?: Difficulty;
  splitOff?: boolean;
  position?: number;
  candidateId: string;
  /** Item ID of the higher-priority candidate that stays. */
  duplicateOf?: string;
};

export type TeamReplacementGroup = {
  teamId: string;
  teamName: string;
  baseVersion: number;
  definition: TeamDefinition;
  saved?: { definition: TeamDefinition; items: TeamReplacementItem[] };
  hidden: boolean;
  /** @deprecated Unsaved changes no longer disable selection. */
  dirty?: boolean;
  items: TeamReplacementItem[];
};

export type AutomationReplacementItem = ReplacementItem & {
  automationId: string;
  automationName: string;
  baseVersion?: number;
};

export type ModelReplacementPlan = {
  source: ModelRef;
  target: ModelRef;
  sameCli: boolean;
  distinctPermissions: DistinctPermissionGroup[];
  teams: TeamReplacementGroup[];
  automations: AutomationReplacementItem[];
  limitCopy?: { id: "limit-copy"; cli: string; model: string; limit: string };
  defaultSelectedIds: string[];
};

export function permissionValueKey({
  permission,
  sandbox,
  tools,
}: PermissionValue): string {
  return JSON.stringify([permission ?? "", sandbox ?? "", [...tools].sort()]);
}

function permissionValue({
  permission,
  sandbox,
  tools,
}: PermissionValue): PermissionValue {
  return {
    ...(permission !== undefined ? { permission } : {}),
    ...(sandbox !== undefined ? { sandbox } : {}),
    tools,
  };
}

function sameWindow(a?: UsageWindowSelection, b?: UsageWindowSelection) {
  return a?.minutes === b?.minutes && a?.name === b?.name;
}

function selectionInWindows(
  selection: UsageWindowSelection,
  windows: readonly CliUsage["windows"][number][],
): boolean {
  return windows.some((window) => sameWindow(window, selection));
}

function sameUsageSource(
  source: UsageSourceTarget | undefined,
  target: UsageSourceTarget,
  targetWindows: CliUsage["windows"] | undefined,
  before: Candidate,
): boolean {
  if (!source || !target || source.cli !== target.cli) return false;
  if (sameUsageTarget(source, target)) return true;
  const sourceWindow = source.windowName || undefined;
  const targetWindow = target.windowName || undefined;
  if ((sourceWindow === undefined) === (targetWindow === undefined))
    return false;
  if (!targetWindows?.length) return true;
  const selected: UsageWindowSelection[] = [
    ...(before.minimumWindow ? [before.minimumWindow] : []),
    ...(before.paceWindows ?? []),
  ];
  return selected.every((selection) =>
    selectionInWindows(selection, targetWindows),
  );
}

function fallbackUsageLabel(target: UsageSourceTarget | undefined): string {
  return target ? (target.windowName ?? target.cli) : "";
}

export function replaceCandidateModel(
  before: Candidate,
  {
    target,
    targetCatalog,
    targetUsage,
    targetSupportsUsage,
    permissionMap,
    sourceUsageTarget,
    sourceUsageLabel,
    targetUsageTarget,
    targetUsageLabel,
    targetUsageWindows,
  }: CandidateReplacementOptions,
): { next: Candidate; notes: CandidateReplacementNote[] } {
  const sameCli = before.cli === target.cli;
  const notes: CandidateReplacementNote[] = [];
  const next = { ...before, cli: target.cli, model: target.model };
  if (target.cliName !== undefined) next.cliName = target.cliName;
  else if (!sameCli) delete next.cliName;

  if (!sameCli || !target.model || targetCatalog?.models.length) {
    const model =
      target.model === ""
        ? undefined
        : targetCatalog?.models.find((item) => item.name === target.model);
    if (
      before.effort !== undefined &&
      !model?.efforts.includes(before.effort)
    ) {
      notes.push({ kind: "effort-cleared", from: before.effort });
      delete next.effort;
    }
  }
  if (
    !sameCli ||
    !target.model ||
    targetCatalog?.models.length ||
    targetCatalog?.serviceTiers?.length
  ) {
    if (
      before.serviceTier !== undefined &&
      !candidateServiceTiers(target.model, targetCatalog).some(
        (tier) => tier.id === before.serviceTier,
      )
    ) {
      notes.push({ kind: "speed-cleared", from: before.serviceTier });
      delete next.serviceTier;
    }
  }

  if (!sameCli) {
    for (const [key, from] of Object.entries(
      normalizeCandidateOptions(before.options) ?? {},
    ))
      notes.push({ kind: "option-cleared", key, from });
    delete next.options;
    const key = permissionValueKey(before);
    const to = permissionValue(permissionMap?.[key] ?? { tools: [] });
    delete next.permission;
    delete next.sandbox;
    Object.assign(next, to);
    if (key !== permissionValueKey(to))
      notes.push({
        kind: "permission-changed",
        from: permissionValue(before),
        to,
      });
  }

  if (targetUsageTarget !== undefined) {
    if (targetUsageTarget === null) {
      if (
        next.minimum ||
        next.paceMargin ||
        next.minimumWindow ||
        next.paceWindows?.length
      )
        notes.push({ kind: "usage-cleared" });
      next.minimum = "";
      delete next.minimumWindow;
      delete next.paceMargin;
      delete next.paceWindows;
    } else if (
      sameUsageSource(
        sourceUsageTarget,
        targetUsageTarget,
        targetUsageWindows,
        before,
      )
    ) {
      if (targetUsageWindows?.length) {
        if (
          next.minimumWindow &&
          !selectionInWindows(next.minimumWindow, targetUsageWindows)
        )
          delete next.minimumWindow;
        const windows = next.paceWindows?.filter((selection) =>
          selectionInWindows(selection, targetUsageWindows),
        );
        if (windows?.length) next.paceWindows = windows;
        else delete next.paceWindows;
        if (
          before.minimumWindow !== next.minimumWindow ||
          before.paceWindows?.length !== windows?.length
        )
          notes.push({ kind: "usage-windows-reset" });
      }
    } else {
      const windowsReset = Boolean(
        before.minimumWindow || before.paceWindows?.length,
      );
      const hasSettings = Boolean(
        next.minimum || next.paceMargin || windowsReset,
      );
      delete next.minimumWindow;
      delete next.paceWindows;
      if (hasSettings)
        notes.push({
          kind: "usage-source-changed",
          from: sourceUsageLabel ?? fallbackUsageLabel(sourceUsageTarget),
          to: targetUsageLabel ?? fallbackUsageLabel(targetUsageTarget),
          windowsReset,
        });
    }
  } else if (!sameCli && !targetSupportsUsage) {
    if (
      next.minimum ||
      next.paceMargin ||
      next.minimumWindow ||
      next.paceWindows?.length
    )
      notes.push({ kind: "usage-cleared" });
    next.minimum = "";
    delete next.minimumWindow;
    delete next.paceMargin;
    delete next.paceWindows;
  } else if (!sameCli || targetUsage?.windows.length) {
    const applies = (selection: UsageWindowSelection) =>
      sameCli &&
      targetUsage?.windows.some(
        (window) =>
          sameWindow(window, selection) &&
          usageAppliesToModel(window, target.model),
      );
    if (next.minimumWindow && !applies(next.minimumWindow))
      delete next.minimumWindow;
    const windows = next.paceWindows?.filter(applies);
    if (windows?.length) next.paceWindows = windows;
    else delete next.paceWindows;
    if (
      before.minimumWindow !== next.minimumWindow ||
      before.paceWindows?.length !== windows?.length
    )
      notes.push({ kind: "usage-windows-reset" });
  }
  return { next, notes };
}

export function isCandidateDuplicate(a: Candidate, b: Candidate): boolean {
  return (
    a.cli === b.cli &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.serviceTier === b.serviceTier &&
    sameCandidateOptions(a.options, b.options) &&
    a.permission === b.permission &&
    a.sandbox === b.sandbox &&
    JSON.stringify([...a.tools].sort()) ===
      JSON.stringify([...b.tools].sort()) &&
    a.minimum === b.minimum &&
    sameWindow(a.minimumWindow, b.minimumWindow) &&
    a.paceMargin === b.paceMargin &&
    a.paceWindows?.length === b.paceWindows?.length &&
    (a.paceWindows ?? []).every((window, index) =>
      sameWindow(window, b.paceWindows?.[index]),
    )
  );
}

function candidateId(
  teamId: string,
  role: Role,
  difficulty: Difficulty,
  candidate: Candidate,
) {
  return `${teamId}:${role.id}:${difficulty}:${candidate.id}`;
}

function candidateLocation(
  teamId: string,
  role: Role,
  difficulty: Difficulty,
  index: number,
) {
  return {
    kind: "candidate" as const,
    id: candidateId(
      teamId,
      role,
      difficulty,
      role.candidates[difficulty][index],
    ),
    roleId: role.id,
    roleName: role.name,
    difficulty,
    splitOff: !role.split && difficulty !== "medium",
    position: index + 1,
  };
}

/** Recompute removals for this selection, including lower rows already using the target. */
export function evaluateTeamSelection(
  group: TeamReplacementGroup,
  selectedIds: ReadonlySet<string>,
  definition = group.definition,
) {
  const items = group.items.map<TeamReplacementItem>((item) => {
    if (!item.duplicateOf) return item;
    const { duplicateOf: _duplicate, ...base } = item;
    return {
      ...base,
      notes: item.notes.filter((note) => note.kind !== "duplicate-removed"),
    };
  });
  const selected = new Map(
    items
      .filter((item) => selectedIds.has(item.id))
      .map((item) => [item.candidateId, item]),
  );
  const removed = new Map<string, TeamReplacementItem>();
  const roles = definition.roles.map((role) => {
    const candidates = { ...role.candidates };
    for (const difficulty of difficulties) {
      const kept: Candidate[] = [];
      for (const [index, before] of role.candidates[difficulty].entries()) {
        const item = selected.get(before.id);
        const after = item?.after ?? before;
        // A pair that was left untouched must survive even if it already matched.
        const prior = kept.find(
          (row) =>
            (item || selected.has(row.id)) && isCandidateDuplicate(row, after),
        );
        if (!prior) {
          kept.push(after);
          continue;
        }
        const location = candidateLocation(
          group.teamId,
          role,
          difficulty,
          index,
        );
        removed.set(location.id, {
          ...location,
          teamId: group.teamId,
          candidateId: before.id,
          before,
          after,
          duplicateOf: candidateId(group.teamId, role, difficulty, prior),
          notes: [...(item?.notes ?? []), { kind: "duplicate-removed" }],
        });
      }
      candidates[difficulty] = kept;
    }
    return { ...role, candidates };
  });
  const parent = selected.get(definition.parent.id)?.after ?? definition.parent;
  return {
    definition: { ...definition, parent, roles },
    replacedCount: selected.size,
    removedDuplicateCount: removed.size,
    removedDuplicates: [...removed.values()],
    items: items.map((item) => removed.get(item.id) ?? item),
  };
}

export function applyModelReplacementToTeam(
  definition: TeamDefinition,
  planTeam: TeamReplacementGroup,
  selectedIds: ReadonlySet<string>,
) {
  const result = evaluateTeamSelection(planTeam, selectedIds, definition);
  return {
    definition: result.definition,
    replacedCount: result.replacedCount,
    removedDuplicateCount: result.removedDuplicateCount,
  };
}

function sameModel(a: ModelRef, b: ModelRef) {
  return a.cli === b.cli && a.model === b.model;
}

export function modelReplacementPermissions(
  plan: ModelReplacementPlan,
  selectedIds?: ReadonlySet<string>,
): DistinctPermissionGroup[] {
  const permissions = new Map<
    string,
    { value: PermissionValue; ids: Set<string> }
  >();
  function countPermission({ id, before }: ReplacementItem) {
    if (selectedIds && !selectedIds.has(id)) return;
    const key = permissionValueKey(before);
    const group = permissions.get(key);
    if (group) group.ids.add(id);
    else
      permissions.set(key, {
        value: permissionValue(before),
        ids: new Set([id]),
      });
  }
  for (const group of plan.teams) {
    // A shared row counts once for each distinct permission it uses.
    group.items.forEach(countPermission);
    group.saved?.items.forEach(countPermission);
  }
  plan.automations.forEach(countPermission);
  return Array.from(permissions, ([key, { value, ids }]) => ({
    key,
    value,
    count: ids.size,
  }));
}

export function buildModelReplacementPlan(
  input: ModelReplacementPlanInput,
): ModelReplacementPlan {
  const { source, target, limits = {} } = input;
  const plan: ModelReplacementPlan = {
    source,
    target,
    sameCli: source.cli === target.cli,
    distinctPermissions: [],
    teams: [],
    automations: [],
    defaultSelectedIds: [],
  };
  if (sameModel(source, target)) return plan;
  function clearsOption(item: ReplacementItem) {
    return item.notes.some((note) => note.kind === "option-cleared");
  }
  function replacement(before: Candidate) {
    const { next, notes } = replaceCandidateModel(before, input);
    return { before, after: next, notes };
  }
  function teamItems(teamId: string, definition: TeamDefinition) {
    const items: TeamReplacementItem[] = [];
    for (const { candidate, role, difficulty, index } of teamCandidates(
      definition,
    )) {
      if (!sameModel(candidate, source)) continue;
      items.push({
        teamId,
        candidateId: candidate.id,
        ...(role
          ? candidateLocation(teamId, role, difficulty, index)
          : { kind: "parent" as const, id: `${teamId}:parent` }),
        ...replacement(candidate),
      });
    }
    return items;
  }
  for (const {
    id: teamId,
    definition,
    savedDefinition,
    version,
    hidden = false,
  } of input.teams) {
    const items = teamItems(teamId, definition);
    if (!items.length) continue;
    const ids = new Set(items.map((item) => item.id));
    const group: TeamReplacementGroup = {
      teamId,
      teamName: definition.name,
      baseVersion: version,
      definition,
      hidden,
      items,
    };
    if (savedDefinition && savedDefinition !== definition) {
      // Match only previewed rows, but derive their settings from the saved team.
      group.saved = {
        definition: savedDefinition,
        items: teamItems(teamId, savedDefinition).filter((item) =>
          ids.has(item.id),
        ),
      };
    }
    if (!hidden) {
      // One selection applies to both the draft and its saved counterpart.
      for (const item of [...items, ...(group.saved?.items ?? [])])
        if (clearsOption(item)) ids.delete(item.id);
      group.items = evaluateTeamSelection(group, ids).items;
      plan.defaultSelectedIds.push(...ids);
    }
    plan.teams.push(group);
  }
  plan.teams.sort((a, b) => Number(a.hidden) - Number(b.hidden));
  if (input.includeAutomations !== false) {
    for (const automation of input.automations ?? []) {
      if (
        automation.target.kind !== "cli" ||
        !sameModel(automation.target.candidate, source)
      )
        continue;
      const id = `automation:${automation.id}`;
      const item = {
        id,
        automationId: automation.id,
        automationName: automation.name,
        ...(automation.version !== undefined
          ? { baseVersion: automation.version }
          : {}),
        ...replacement(automation.target.candidate),
      };
      plan.automations.push(item);
      if (!clearsOption(item)) plan.defaultSelectedIds.push(id);
    }
  }
  plan.distinctPermissions = modelReplacementPermissions(plan);
  const limit = limits[limitKey(source.cli, "model", source.model)];
  if (
    input.includeLimitCopy !== false &&
    source.model &&
    target.model &&
    limit &&
    !limits[limitKey(target.cli, "model", target.model)]
  ) {
    plan.limitCopy = {
      id: "limit-copy",
      cli: target.cli,
      model: target.model,
      limit,
    };
    plan.defaultSelectedIds.push(plan.limitCopy.id);
  }
  return plan;
}

type ReplaceModelRequest = TeamParamsByMethod["teams.model.replace"];

export function buildReplaceModelRequest(
  plan: ModelReplacementPlan,
  selectedIds: ReadonlySet<string>,
): ReplaceModelRequest | undefined {
  const teams: ReplaceModelRequest["teams"] = [];
  for (const group of plan.teams) {
    const saved = group.saved ? { ...group, ...group.saved } : group;
    if (!saved.items.some((item) => selectedIds.has(item.id))) continue;
    const { definition, replacedCount } = applyModelReplacementToTeam(
      saved.definition,
      saved,
      selectedIds,
    );
    teams.push({
      teamId: group.teamId,
      definition,
      baseVersion: group.baseVersion,
      replacedCount,
    });
  }
  const automations = plan.automations
    .filter((item) => selectedIds.has(item.id))
    .map(({ automationId, baseVersion, before, after }) => ({
      id: automationId,
      expectedCli: before.cli,
      expectedModel: before.model,
      ...(baseVersion !== undefined ? { expectedVersion: baseVersion } : {}),
      candidate: after,
    }));
  const copy = plan.limitCopy;
  const limitCopy =
    copy && selectedIds.has(copy.id)
      ? { cli: copy.cli, model: copy.model, limit: copy.limit }
      : undefined;
  if (!teams.length && !automations.length && !limitCopy) return undefined;
  return {
    from: plan.source,
    to: plan.target,
    teams,
    ...(automations.length ? { automations } : {}),
    ...(limitCopy ? { limitCopy } : {}),
  };
}
