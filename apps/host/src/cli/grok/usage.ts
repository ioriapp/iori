import type { CliUsage } from "@iori/protocol";
import { object } from "../hooks.ts";
import { modelCommand } from "../models.ts";
import { shellCommand } from "../shell-command.ts";
import { monitorUsageCommand } from "../usage.ts";

function monthlyMinutes(resetsAt: number | undefined): number {
  if (resetsAt === undefined) return 30 * 1440;
  const reset = new Date(resetsAt);
  const year = reset.getUTCFullYear();
  const month = reset.getUTCMonth();
  const day = reset.getUTCDate();
  // One calendar month, clamped to the previous month's last day.
  const previous = Date.UTC(
    year,
    month - 1,
    Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate()),
  );
  return (
    Math.round((Date.UTC(year, month, day) - previous) / 86_400_000) * 1440
  );
}

function windowMinutes(
  period: unknown,
  resetsAt: number | undefined,
  now: number,
): number | undefined {
  if (period === undefined || period === null)
    return resetsAt !== undefined && resetsAt - now > 7 * 86_400_000
      ? monthlyMinutes(resetsAt)
      : 10080;
  if (period === "weekly") return 10080;
  if (period === "monthly") return monthlyMinutes(resetsAt);
  if (period === "daily") return 1440;
  if (period === "hourly") return 60;
  if (typeof period === "string") {
    const match = /^(\d+)([hd])$/iu.exec(period);
    if (!match) return undefined;
    const minutes =
      Number(match[1]) * (match[2]!.toLowerCase() === "h" ? 60 : 1440);
    return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : undefined;
  }
  const { start, end } = object(period);
  if (
    typeof start !== "string" ||
    typeof end !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T/u.test(start) ||
    !/^\d{4}-\d{2}-\d{2}T/u.test(end)
  )
    return undefined;
  const minutes = Math.round((Date.parse(end) - Date.parse(start)) / 60_000);
  return Number.isFinite(minutes) && minutes > 0 ? minutes : undefined;
}

export function readUsage(
  value: unknown,
  now = Date.now(),
): CliUsage | undefined {
  const data = object(value);
  const usedPercent = data.usedPercent;
  if (
    data.status !== "ok" ||
    typeof usedPercent !== "number" ||
    !Number.isFinite(usedPercent) ||
    usedPercent < 0 ||
    usedPercent > 100
  )
    return undefined;
  const reset =
    typeof data.resetsAt === "string" ? Date.parse(data.resetsAt) : NaN;
  const resetsAt = Number.isFinite(reset) && reset > 0 ? reset : undefined;
  const minutes = windowMinutes(data.period, resetsAt, now);
  if (minutes === undefined) return undefined;
  return {
    windows: [
      {
        remaining: Math.max(0, Math.min(100, 100 - usedPercent)),
        minutes,
        ...(resetsAt !== undefined ? { resetsAt } : {}),
      },
    ],
  };
}

export const monitorUsage = (commandLine?: true) =>
  monitorUsageCommand(async (shell, command, signal) =>
    readUsage(
      JSON.parse(
        await modelCommand(
          shell,
          await shellCommand(command, ["usage", "--json"], shell, {
            commandLine,
          }),
          signal,
        ),
      ),
    ),
  );
