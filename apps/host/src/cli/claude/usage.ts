import type { CliUsage, CliUsageCredits } from "@iori/protocol";
import { object } from "../hooks.ts";
import { runInShell } from "../shell-command.ts";
import { monitorUsageCommand } from "../usage.ts";

function datePartsAsUtc(parts: Intl.DateTimeFormatPart[]) {
  const field = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(
    field("year"),
    field("month") - 1,
    field("day"),
    field("hour"),
    field("minute"),
    field("second"),
  );
}

function timeInUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number | undefined {
  const localTime = new Date(Date.UTC(year, month, day, hour, minute));
  if (localTime.getUTCMonth() !== month) return undefined;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US-u-nu-latn", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      hourCycle: "h23",
    });
  } catch {
    return undefined;
  }
  let utcTime = localTime.getTime();
  const candidates = new Set<number>();
  while (!candidates.has(utcTime)) {
    candidates.add(utcTime);
    const formattedTime = datePartsAsUtc(
      formatter.formatToParts(new Date(utcTime)),
    );
    const nextUtcTime = utcTime + localTime.getTime() - formattedTime;
    if (nextUtcTime === utcTime) break;
    utcTime = nextUtcTime;
  }
  return datePartsAsUtc(formatter.formatToParts(new Date(utcTime))) ===
    localTime.getTime()
    ? utcTime
    : undefined;
}

function namedWindow(name: string | undefined) {
  return name
    ? {
        name,
        ...(name.toLowerCase() === "fable"
          ? {
              modelPatterns: [
                "fable",
                "fable-*",
                "claude-fable-*",
                "claude-fable",
              ],
            }
          : {}),
      }
    : {};
}

function readCredits(value: unknown): CliUsageCredits | undefined {
  const extra = object(value);
  const currency =
    typeof extra.currency === "string" ? extra.currency.toUpperCase() : "";
  if (!/^[A-Z]{3}$/u.test(currency)) return undefined;
  const digits =
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2;
  const divisor = 10 ** digits;
  const used =
    typeof extra.used_credits === "number" &&
    Number.isFinite(extra.used_credits) &&
    extra.used_credits >= 0
      ? extra.used_credits / divisor
      : undefined;
  if (
    typeof extra.monthly_limit === "number" &&
    Number.isFinite(extra.monthly_limit) &&
    extra.monthly_limit > 0 &&
    used !== undefined
  )
    return {
      unit: "currency",
      currency,
      used,
      limit: extra.monthly_limit / divisor,
    };
  if (extra.monthly_limit == null && extra.is_enabled === true)
    return {
      unit: "currency",
      currency,
      unlimited: true,
      ...(used !== undefined ? { used } : {}),
    };
  return undefined;
}

function rateLimits(value: unknown): Record<string, unknown> | undefined {
  const limits = object(object(value).usage_report).rate_limits;
  return limits && typeof limits === "object" && !Array.isArray(limits)
    ? object(limits)
    : undefined;
}

function readStructuredUsage(
  limits: Record<string, unknown>,
): CliUsage | undefined {
  const windows: CliUsage["windows"] = [];
  if (Array.isArray(limits.limits)) {
    for (const value of limits.limits) {
      const limit = object(value);
      const used = limit.percent;
      if (
        typeof used !== "number" ||
        !Number.isFinite(used) ||
        used < 0 ||
        used > 100
      )
        continue;
      const kind = limit.kind;
      if (
        kind !== "session" &&
        kind !== "weekly_all" &&
        kind !== "weekly_scoped"
      )
        continue;
      const displayName = object(object(limit.scope).model).display_name;
      const name =
        kind === "weekly_scoped" &&
        typeof displayName === "string" &&
        displayName.trim()
          ? displayName
          : undefined;
      // An unnamed window would apply to every model.
      if (kind === "weekly_scoped" && !name) continue;
      const resetsAt =
        typeof limit.resets_at === "string" ? Date.parse(limit.resets_at) : NaN;
      windows.push({
        minutes: kind === "session" ? 300 : 10080,
        remaining: 100 - used,
        ...(Number.isFinite(resetsAt) ? { resetsAt } : {}),
        ...namedWindow(name),
      });
    }
  }
  const credits = readCredits(limits.extra_usage);
  return windows.length || credits
    ? { windows, ...(credits ? { credits } : {}) }
    : undefined;
}

/** Older CLIs return /usage as text in the JSON result, with TZ=UTC. */
function readLegacyUsage(text: unknown, now: number): CliUsage | undefined {
  if (typeof text !== "string") return undefined;
  const windows: CliUsage["windows"] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match =
      /^Current (session|week \(([^)]+)\)): (\d+(?:\.\d+)?)% used(?: · resets (?:([A-Z][a-z]{2}) (\d{1,2}), (?:(\d{4}), )?)?(\d{1,2})(?::(\d{2}))?(am|pm) \(([^()]+)\))?$/u.exec(
        line,
      );
    if (!match) continue;
    const used = Number(match[3]);
    if (used > 100) continue;
    let resetsAt: number | undefined;
    if (match[7]) {
      const hour = Number(match[7]),
        minute = Number(match[8] ?? 0);
      if (hour < 1 || hour > 12 || minute > 59) continue;
      const localHour = (hour % 12) + (match[9] === "pm" ? 12 : 0);
      const timeZone = match[10]!;
      if (match[4]) {
        const month = [
          "Jan",
          "Feb",
          "Mar",
          "Apr",
          "May",
          "Jun",
          "Jul",
          "Aug",
          "Sep",
          "Oct",
          "Nov",
          "Dec",
        ].indexOf(match[4]);
        const day = Number(match[5]);
        if (month < 0 || day < 1 || day > 31) continue;
        const year = match[6]
          ? Number(match[6])
          : new Date(now).getUTCFullYear();
        resetsAt = timeInUtc(year, month, day, localHour, minute, timeZone);
      } else {
        let parts: Intl.DateTimeFormatPart[];
        try {
          parts = new Intl.DateTimeFormat("en-US-u-nu-latn", {
            timeZone,
            year: "numeric",
            month: "numeric",
            day: "numeric",
          }).formatToParts(new Date(now));
        } catch {
          continue;
        }
        const field = (type: Intl.DateTimeFormatPartTypes) =>
          Number(parts.find((part) => part.type === type)?.value);
        for (const delta of [-1, 0, 1]) {
          const date = new Date(
            Date.UTC(field("year"), field("month") - 1, field("day") + delta),
          );
          const candidate = timeInUtc(
            date.getUTCFullYear(),
            date.getUTCMonth(),
            date.getUTCDate(),
            localHour,
            minute,
            timeZone,
          );
          if (
            candidate !== undefined &&
            (resetsAt === undefined ||
              Math.abs(candidate - now) < Math.abs(resetsAt - now))
          )
            resetsAt = candidate;
        }
      }
      if (resetsAt === undefined) continue;
    }
    const name = match[2] && match[2] !== "all models" ? match[2] : undefined;
    windows.push({
      remaining: 100 - used,
      minutes: match[1] === "session" ? 300 : 10080,
      ...(resetsAt !== undefined ? { resetsAt } : {}),
      ...namedWindow(name),
    });
  }
  return windows.length ? { windows } : undefined;
}
export function readUsage(
  value: unknown,
  now = Date.now(),
): CliUsage | undefined {
  const limits = rateLimits(value);
  return limits
    ? readStructuredUsage(limits)
    : readLegacyUsage(object(value).result, now);
}

export function readUsageOutput(
  output: string,
  now = Date.now(),
): CliUsage | undefined {
  // A single JSON object can also be formatted across multiple lines.
  try {
    return readUsage(JSON.parse(output), now);
  } catch {
    // Otherwise read each stream-json line independently.
  }
  let result: unknown;
  for (const line of output.split(/\r?\n/u)) {
    let value: Record<string, unknown>;
    try {
      value = object(JSON.parse(line));
    } catch {
      continue;
    }
    const limits = rateLimits(value);
    if (limits) return readStructuredUsage(limits);
    if (value.type === "result") result = value.result;
  }
  return readLegacyUsage(result, now);
}

export const monitorUsage = monitorUsageCommand(
  async (shell, command, signal) => {
    const result = await runInShell(
      shell,
      command +
        ' -p "/usage" --output-format stream-json --verbose --no-session-persistence --safe-mode --strict-mcp-config',
      signal,
      undefined,
      true,
      { TZ: "UTC" },
    );
    return result.code === 0 ? readUsageOutput(result.output) : undefined;
  },
  60000, // The CLI reports reset times with minute precision.
);
