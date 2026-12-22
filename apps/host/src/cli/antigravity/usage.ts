import type { CliUsage, CliUsageCredits } from "@iori/protocol";
import { object } from "../hooks.ts";
import { modelCommand } from "../models.ts";
import { monitorUsageCommand } from "../usage.ts";
import { antigravityProbeEnvironment } from "./models.ts";

function windowMinutes(value: unknown): number | undefined {
  if (value === "weekly") return 10080;
  if (value === "daily") return 1440;
  if (value === "hourly") return 60;
  if (typeof value !== "string") return undefined;
  const hours = /^(\d+)h$/u.exec(value);
  const count = hours ? Number(hours[1]) : NaN;
  return Number.isSafeInteger(count) && count > 0 ? count * 60 : undefined;
}

function groupModelLabels(description: unknown): string[] {
  if (typeof description !== "string") return [];
  return (
    /^Models within this group: (.+)$/u
      .exec(description)?.[1]
      ?.split(/,\s*/u)
      .map((name) => name.trim())
      .filter((name) => name.length > 0) ?? []
  );
}

function groupModelPatterns(labels: readonly string[]): string[] {
  // The CLI describes families (Gemini 4 Neon), while IDs include versions
  // and provider prefixes (gemini-4-neon-high, gemini-pro-orchestrator-neon).
  // Match the name's alphanumeric terms in their CLI order anywhere in the ID.
  return labels.flatMap((name) => {
    const terms = name.toLowerCase().match(/[a-z0-9]+/gu) ?? [];
    return terms.length ? [`*${terms.join("*")}*`] : [];
  });
}

export function readUsage(value: unknown): CliUsage | undefined {
  const groups = object(object(object(value).command).data).groups;
  if (!Array.isArray(groups)) return undefined;
  const windows: CliUsage["windows"] = [];
  for (const value of groups) {
    const group = object(value);
    if (
      typeof group.name !== "string" ||
      !group.name ||
      !Array.isArray(group.buckets)
    )
      continue;
    const labels = groupModelLabels(group.description);
    const modelPatterns = groupModelPatterns(labels);
    const modelLabels = modelPatterns.length ? labels : [];
    for (const value of group.buckets) {
      const bucket = object(value);
      const minutes = windowMinutes(bucket.window);
      const remaining = bucket.remaining_fraction;
      if (
        minutes === undefined ||
        typeof remaining !== "number" ||
        !Number.isFinite(remaining) ||
        remaining < 0 ||
        remaining > 1
      )
        continue;
      const resetsAt =
        typeof bucket.reset_time === "string"
          ? Date.parse(bucket.reset_time)
          : NaN;
      windows.push({
        name: group.name,
        modelPatterns,
        ...(modelLabels.length ? { modelLabels } : {}),
        minutes,
        remaining: remaining * 100,
        // An unused bucket's sentinel is the Unix epoch, not a reset time.
        ...(Number.isFinite(resetsAt) && resetsAt > 0 ? { resetsAt } : {}),
      });
    }
  }
  return windows.length ? { windows } : undefined;
}

export function readCredits(value: unknown): CliUsageCredits | undefined {
  const remaining = object(
    object(object(value).command).data,
  ).remaining_credits;
  return typeof remaining === "number" &&
    Number.isFinite(remaining) &&
    remaining > 0
    ? { unit: "credits", remaining }
    : undefined;
}

export const monitorUsage = monitorUsageCommand(
  async (shell, command, signal) => {
    const environment = antigravityProbeEnvironment();
    const usage = readUsage(
      JSON.parse(
        await modelCommand(
          shell,
          command + " usage --json",
          signal,
          environment,
        ),
      ),
    );
    if (usage) {
      try {
        const credits = readCredits(
          JSON.parse(
            await modelCommand(
              shell,
              command + ' -p "/credits" --output-format json',
              signal,
              environment,
            ),
          ),
        );
        if (credits) return { ...usage, credits };
      } catch {
        // Keep the periodic limits when the optional credit command fails.
      }
    }
    return usage;
  },
);
