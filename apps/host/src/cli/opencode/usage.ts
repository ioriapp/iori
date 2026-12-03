import type { CliUsage } from "@iori/protocol";
import { modelCommand } from "../models.ts";
import { monitorUsageCommand } from "../usage.ts";

const NAME = "OpenCode Go";
// Personal / OpenCode (opencode/*) bills through OpenCode Console, not Go.
const MODEL_PATTERNS = ["opencode-go/*"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function resetTime(value: unknown): number | undefined {
  const time = typeof value === "string" ? Date.parse(value) : value;
  return typeof time === "number" && Number.isFinite(time) && time > 0
    ? time
    : undefined;
}

function readWindow(
  value: unknown,
): { remaining: number; resetsAt?: number } | undefined {
  const window = isRecord(value) ? value : {};
  const percent = window.percent;
  if (
    typeof percent !== "number" ||
    !Number.isFinite(percent) ||
    percent < 0 ||
    percent > 100
  )
    return undefined;
  const resetsAt = resetTime(window.resetsAt);
  return {
    remaining: 100 - percent,
    ...(resetsAt !== undefined ? { resetsAt } : {}),
  };
}

/** The monthly allowance covers one calendar month before the reset. */
function monthlyMinutes(resetsAt: number): number {
  const reset = new Date(resetsAt);
  if (!Number.isFinite(reset.getTime())) return 30 * 1440;
  const year = reset.getUTCFullYear();
  const month = reset.getUTCMonth();
  const day = reset.getUTCDate();
  // One calendar month before, clamped to the previous month's last day.
  const previous = Date.UTC(
    year,
    month - 1,
    Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate()),
  );
  return (
    Math.round((Date.UTC(year, month, day) - previous) / 86_400_000) * 1440
  );
}

export function readUsage(value: unknown): CliUsage | undefined {
  const data = isRecord(value) ? value.data : undefined;
  if (!isRecord(data) || !isRecord(data.go)) return undefined;
  const go = data.go;
  const windows: CliUsage["windows"] = [];
  const rolling = readWindow(go.rolling);
  if (rolling)
    windows.push({
      name: NAME,
      modelPatterns: MODEL_PATTERNS,
      minutes: 300,
      ...rolling,
    });
  const weekly = readWindow(go.weekly);
  if (weekly)
    windows.push({
      name: NAME,
      modelPatterns: MODEL_PATTERNS,
      minutes: 10080,
      ...weekly,
    });
  const monthly = readWindow(go.monthly);
  if (monthly)
    windows.push({
      name: NAME,
      modelPatterns: MODEL_PATTERNS,
      minutes:
        monthly.resetsAt !== undefined
          ? monthlyMinutes(monthly.resetsAt)
          : 30 * 1440,
      ...monthly,
    });
  return windows.length ? { windows } : undefined;
}

export const monitorUsage = monitorUsageCommand(
  async (shell, command, signal) =>
    readUsage(
      JSON.parse(
        await modelCommand(
          shell,
          command + " api experimental.usage.limits --standalone",
          signal,
        ),
      ),
    ),
);
