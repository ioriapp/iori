import { launchCandidate, type TeamChild } from "./records.ts";
import {
  belowResolvedUsageMinimum,
  limitKey,
  limitTarget,
  modelProvider,
  overResolvedUsagePace,
  resolveModelUsagePools,
  resolveUsageTarget,
  resolveUsageWindows,
  type Candidate,
  type CandidateWaitingReason,
  type CapacityWaitingReason,
  type CliUsage,
  type Difficulty,
  type Role,
  type TeamSettings,
} from "@iori/protocol";
import type { UsageResolutionContext } from "../cli/usage-context.ts";

export interface RunningCli {
  cli: string;
  model?: string;
  conversation?: string;
  role?: string;
  isChild?: boolean;
}
/** A resumed session retains the candidate and usage minimum of its original role. */
export function assignmentRole(
  child: TeamChild,
  current?: Role,
): Role | undefined {
  if (child.resumeFile && child.role && child.candidate) {
    const assigned = child.candidate;
    const original = Object.values(child.role.candidates)
      .flat()
      .find((candidate) => candidate.id === assigned.id);
    return {
      ...child.role,
      limit: current?.limit ?? child.role.limit,
      split: false,
      candidates: {
        high: [],
        medium: [
          {
            ...launchCandidate(assigned),
            minimum: original?.minimum ?? "",
            minimumWindow: original?.minimumWindow,
            paceMargin: original?.paceMargin,
            paceWindows: original?.paceWindows,
          },
        ],
        low: [],
      },
    };
  }
  return current;
}
export function roleCandidates(
  role: Role,
  difficulty: Difficulty,
  parent?: Candidate,
): Candidate[] {
  const candidates = role.candidates[role.split ? difficulty : "medium"];
  return candidates.length || !parent?.cli
    ? candidates
    : [
        {
          ...parent,
          minimum: "",
          minimumWindow: undefined,
          paceMargin: "",
          paceWindows: undefined,
        },
      ];
}
export function chooseCandidate(
  role: Role,
  difficulty: Difficulty,
  available: ReadonlySet<string>,
  running: readonly RunningCli[],
  settings: TeamSettings,
  conversation: string,
  usage: ReadonlyMap<string, CliUsage> = new Map(),
  // Candidate IDs that failed with a CLI error earlier in this task.
  failed: ReadonlySet<string> = new Set(),
  initialUsagePending: ReadonlySet<string> = new Set(),
  parent?: Candidate,
  now = Date.now(),
  usageContext?: UsageResolutionContext,
): {
  candidate?: Candidate;
  waiting?: "capacity" | "candidates";
  waitingReasons?: CandidateWaitingReason[];
  capacityReasons?: CapacityWaitingReason[];
} {
  const under = (count: number, limit: string | undefined) =>
    !limit || BigInt(count) < BigInt(limit);
  const context: UsageResolutionContext = usageContext ?? {
    cli: () => ({ supportsOwnUsage: true }),
  };
  const candidates: Candidate[] = [];
  const waitingReasons: CandidateWaitingReason[] = [];
  const resolvedUsages = new Map<
    Candidate,
    {
      target: ReturnType<typeof resolveUsageTarget>["target"];
      windows: ReturnType<typeof resolveUsageWindows>;
    }
  >();
  const resolveCandidate = (
    candidate: Candidate,
  ): {
    target: ReturnType<typeof resolveUsageTarget>["target"];
    windows: ReturnType<typeof resolveUsageWindows>;
  } => {
    const policy = context.cli(candidate.cli);
    const resolved = resolveUsageTarget({
      cli: candidate.cli,
      model: candidate.model,
      supportsOwnUsage: !!policy?.supportsOwnUsage,
      ...(policy?.defaultMappings
        ? { defaultMappings: policy.defaultMappings }
        : {}),
      ...(policy?.userMappings ? { userMappings: policy.userMappings } : {}),
    });
    return {
      target: resolved.target,
      windows: resolveUsageWindows({
        cli: candidate.cli,
        model: candidate.model,
        target: resolved.target,
        usages: usage,
      }),
    };
  };
  const poolsFor = (
    cli: string,
    model: string,
    target: ReturnType<typeof resolveUsageTarget>["target"],
  ): { cli: string; name: string }[] => {
    if (!target) return [];
    const policy = context.cli(cli);
    return resolveModelUsagePools({
      cli,
      model,
      supportsOwnUsage: !!policy?.supportsOwnUsage,
      ...(policy?.defaultMappings
        ? { defaultMappings: policy.defaultMappings }
        : {}),
      ...(policy?.userMappings ? { userMappings: policy.userMappings } : {}),
      poolsByCli: new Map([[target.cli, context.pools?.(target.cli) ?? []]]),
    });
  };
  const usageCliName = (target: { cli: string } | null): string =>
    target ? (context.cli(target.cli)?.name ?? target.cli) : "";
  for (const candidate of roleCandidates(role, difficulty, parent)) {
    const { cli, minimum, minimumWindow } = candidate;
    const cliName = context.cli(cli)?.name ?? cli;
    if (!available.has(cli))
      waitingReasons.push({ cli, cliName, reason: "not_installed" });
    else {
      const resolved = resolveCandidate(candidate);
      const { target, windows } = resolved;
      if (
        minimum !== "" &&
        target !== null &&
        initialUsagePending.has(target.cli)
      ) {
        waitingReasons.push({
          cli,
          cliName,
          reason: "usage",
          minimum,
          usageCli: target.cli,
          usageCliName: usageCliName(target),
        });
      } else {
        const below = target
          ? belowResolvedUsageMinimum(minimum, windows, minimumWindow)
          : { below: false };
        if (below.below && target)
          waitingReasons.push({
            cli,
            cliName,
            reason: "usage",
            minimum,
            usageCli: target.cli,
            usageCliName: usageCliName(target),
            ...(below.window ? { usageWindow: below.window } : {}),
          });
        else if (failed.has(candidate.id))
          waitingReasons.push({
            cli,
            cliName,
            reason: "failed",
          });
        else {
          candidates.push(candidate);
          resolvedUsages.set(candidate, resolved);
        }
      }
    }
  }
  if (!candidates.length) {
    if (!waitingReasons.length)
      waitingReasons.push({ reason: "no_candidates" });
    return { waiting: "candidates", waitingReasons };
  }
  const roleUsed = running.filter(
    (c) => c.conversation === conversation && c.role === role.id,
  ).length;
  if (!under(roleUsed, role.limit))
    return {
      waiting: "capacity",
      capacityReasons: [
        {
          scope: "role",
          name: role.name,
          used: roleUsed,
          limit: role.limit,
        },
      ],
      waitingReasons,
    };
  const paced = candidates.map((candidate) => ({
    candidate,
    over: overResolvedUsagePace(
      candidate.paceMargin,
      resolvedUsages.get(candidate)?.windows ?? [],
      candidate.paceWindows,
      now,
    ).over,
  }));
  const childPools = running
    .filter((entry) => entry.isChild === true)
    .map((entry) => {
      const policy = context.cli(entry.cli);
      const model = entry.model ?? "";
      const resolved = resolveUsageTarget({
        cli: entry.cli,
        model,
        supportsOwnUsage: !!policy?.supportsOwnUsage,
        ...(policy?.defaultMappings
          ? { defaultMappings: policy.defaultMappings }
          : {}),
        ...(policy?.userMappings ? { userMappings: policy.userMappings } : {}),
      });
      return {
        pools: poolsFor(entry.cli, model, resolved.target),
      };
    });
  const namedUsageLimitClis = new Set(
    Object.entries(settings.limits).flatMap(([key, value]) => {
      if (!value) return [];
      const scope = limitTarget(key);
      return scope.kind === "usage" && scope.name !== "" ? [scope.cli] : [];
    }),
  );
  const capacityReasons: CapacityWaitingReason[] = [];
  let candidate: Candidate | undefined;
  for (const { candidate: c } of [
    ...paced.filter(({ over }) => !over),
    ...paced.filter(({ over }) => over),
  ]) {
    const { target } = resolvedUsages.get(c)!;
    if (
      target !== null &&
      target.windowName === undefined &&
      initialUsagePending.has(target.cli) &&
      namedUsageLimitClis.has(target.cli) &&
      !(context.pools?.(target.cli) ?? []).some((pool) => pool.name !== "")
    )
      continue;
    const sameCli = running.filter((p) => p.cli === c.cli);
    const provider = modelProvider(c.model);
    const candidateCliName = context.cli(c.cli)?.name;
    let fits = true;
    const cliLimit = settings.limits[limitKey(c.cli, "cli")];
    if (!under(sameCli.length, cliLimit)) {
      fits = false;
      capacityReasons.push({
        scope: "cli",
        cli: c.cli,
        ...(candidateCliName ? { cliName: candidateCliName } : {}),
        used: sameCli.length,
        limit: cliLimit!,
      });
    }
    if (provider) {
      const used = sameCli.filter(
        (p) => p.model && modelProvider(p.model) === provider,
      ).length;
      const limit = settings.limits[limitKey(c.cli, "provider", provider)];
      if (!under(used, limit)) {
        fits = false;
        capacityReasons.push({
          scope: "provider",
          cli: c.cli,
          ...(candidateCliName ? { cliName: candidateCliName } : {}),
          name: provider,
          used,
          limit: limit!,
        });
      }
    }
    const modelUsed = sameCli.filter((p) => p.model === c.model).length;
    const modelLimit = settings.limits[limitKey(c.cli, "model", c.model)];
    if (!under(modelUsed, modelLimit)) {
      fits = false;
      capacityReasons.push({
        scope: "model",
        cli: c.cli,
        ...(candidateCliName ? { cliName: candidateCliName } : {}),
        name: c.model,
        used: modelUsed,
        limit: modelLimit!,
      });
    }
    for (const pool of poolsFor(c.cli, c.model, target)) {
      const limit = settings.limits[limitKey(pool.cli, "usage", pool.name)];
      if (!limit) continue;
      const used = childPools.filter(({ pools }) =>
        pools.some(
          (entry) => entry.cli === pool.cli && entry.name === pool.name,
        ),
      ).length;
      if (!under(used, limit)) {
        fits = false;
        const poolCliName = context.cli(pool.cli)?.name;
        capacityReasons.push({
          scope: "usage",
          cli: pool.cli,
          ...(poolCliName ? { cliName: poolCliName } : {}),
          name: pool.name,
          used,
          limit,
        });
      }
    }
    if (fits) {
      candidate = c;
      break;
    }
  }
  if (candidate) return { candidate };
  const uniqueReasons = capacityReasons.filter(
    (reason, index) =>
      capacityReasons.findIndex(
        (other) =>
          other.scope === reason.scope &&
          other.cli === reason.cli &&
          other.name === reason.name &&
          other.limit === reason.limit,
      ) === index,
  );
  return {
    waiting: "capacity",
    capacityReasons: uniqueReasons,
    waitingReasons,
  };
}
