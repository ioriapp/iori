import { launchCandidate, type TeamChild } from "./records.ts";
import {
  belowResolvedUsageMinimum,
  limitKey,
  modelProvider,
  overResolvedUsagePace,
  resolveUsageTarget,
  resolveUsageWindows,
  type Candidate,
  type CandidateWaitingReason,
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
  if (
    !under(
      running.filter(
        (c) => c.conversation === conversation && c.role === role.id,
      ).length,
      role.limit,
    )
  )
    return { waiting: "capacity", waitingReasons };
  const paced = candidates.map((candidate) => ({
    candidate,
    over: overResolvedUsagePace(
      candidate.paceMargin,
      resolvedUsages.get(candidate)?.windows ?? [],
      candidate.paceWindows,
      now,
    ).over,
  }));
  const candidate = [
    ...paced.filter(({ over }) => !over),
    ...paced.filter(({ over }) => over),
  ]
    .map(({ candidate }) => candidate)
    .find((c) => {
      const sameCli = running.filter((p) => p.cli === c.cli);
      const provider = modelProvider(c.model);
      return (
        under(sameCli.length, settings.limits[limitKey(c.cli, "cli")]) &&
        (!provider ||
          under(
            sameCli.filter(
              (p) => p.model && modelProvider(p.model) === provider,
            ).length,
            settings.limits[limitKey(c.cli, "provider", provider)],
          )) &&
        under(
          sameCli.filter((p) => p.model === c.model).length,
          settings.limits[limitKey(c.cli, "model", c.model)],
        )
      );
    });
  return candidate ? { candidate } : { waiting: "capacity", waitingReasons };
}
