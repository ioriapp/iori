import type { CliUsage } from "@iori/protocol";
import type { UsageMonitor } from "../usage.ts";
import { modelDialogue } from "../models.ts";
import { object } from "../hooks.ts";
import {
  acquireCodexAppServerLock,
  codexHomeDirectory,
} from "./app-server-lock.ts";

// https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt
export function readUsage(
  value: unknown,
  previous?: CliUsage,
  partial = false,
): CliUsage | undefined {
  const payload = object(value);
  const limits = object(
    object(payload.rateLimitsByLimitId).codex ?? payload.rateLimits,
  );
  const windows: CliUsage["windows"] = [];
  for (const value of [limits.primary, limits.secondary]) {
    const window = object(value);
    const used = window.usedPercent;
    const minutes = window.windowDurationMins;
    if (
      typeof used !== "number" ||
      !Number.isFinite(used) ||
      used < 0 ||
      used > 100 ||
      typeof minutes !== "number" ||
      !Number.isFinite(minutes) ||
      minutes <= 0
    )
      continue;
    windows.push({
      remaining: 100 - used,
      minutes,
      ...(typeof window.resetsAt === "number" &&
      Number.isFinite(window.resetsAt * 1000)
        ? { resetsAt: window.resetsAt * 1000 }
        : {}),
    });
  }
  const mergedWindows =
    partial &&
    windows.length === 0 &&
    limits.primary === undefined &&
    limits.secondary === undefined &&
    previous?.windows.length
      ? previous.windows
      : windows;
  const creditData = object(limits.credits);
  let credits: CliUsage["credits"];
  if (partial && limits.credits == null) credits = previous?.credits;
  else if (creditData.unlimited === true)
    credits = { unit: "credits", unlimited: true };
  else if (creditData.hasCredits === true) {
    const balance = creditData.balance;
    const remaining =
      typeof balance === "number" ||
      (typeof balance === "string" && balance.trim())
        ? Number(balance)
        : NaN;
    credits =
      Number.isFinite(remaining) && remaining >= 0
        ? { unit: "credits", remaining }
        : { unit: "credits", available: true };
  }

  const resetData = object(payload.rateLimitResetCredits);
  let bankedResets: CliUsage["bankedResets"];
  if (partial && payload.rateLimitResetCredits === undefined)
    bankedResets = previous?.bankedResets;
  else if (
    typeof resetData.availableCount === "number" &&
    Number.isSafeInteger(resetData.availableCount) &&
    resetData.availableCount > 0
  ) {
    bankedResets = { availableCount: resetData.availableCount };
    if (Array.isArray(resetData.credits)) {
      for (const value of resetData.credits) {
        const credit = object(value);
        if (
          credit.status === "available" &&
          typeof credit.expiresAt === "number" &&
          Number.isFinite(credit.expiresAt * 1000)
        ) {
          const expiresAt = credit.expiresAt * 1000;
          if (
            bankedResets.nextExpiresAt === undefined ||
            expiresAt < bankedResets.nextExpiresAt
          )
            bankedResets.nextExpiresAt = expiresAt;
        }
      }
    }
  }
  return mergedWindows.length || credits || bankedResets
    ? {
        windows: mergedWindows,
        ...(credits ? { credits } : {}),
        ...(bankedResets ? { bankedResets } : {}),
      }
    : undefined;
}
export const monitorUsage: UsageMonitor = async (
  shell,
  command,
  signal,
  changed,
  registerRefresh,
) => {
  let nextId = 2;
  let pending: Promise<void> | undefined;
  let resolvePending: (() => void) | undefined;
  let resetTimer: NodeJS.Timeout | undefined;
  let closed = false;
  let refresh: () => void | Promise<void> = () => {};
  let lastUsage: CliUsage | undefined;
  const update = (usage: CliUsage | undefined) => {
    if (closed || signal.aborted) return;
    lastUsage = usage;
    if (resetTimer) clearTimeout(resetTimer);
    changed(usage);
    const now = Date.now();
    const nextReset = [
      ...(usage?.windows.map((window) => window.resetsAt) ?? []),
      usage?.credits?.resetsAt,
      usage?.bankedResets?.nextExpiresAt,
    ]
      .filter((time): time is number => time !== undefined && time > now)
      .sort((a, b) => a - b)[0];
    if (nextReset)
      // Node delays above 2^31-1 overflow to 1ms. Wake and reread instead.
      // https://nodejs.org/api/timers.html#settimeoutcallback-delay-args
      resetTimer = setTimeout(
        () => refresh(),
        Math.min(2 ** 31 - 1, Math.max(1, nextReset - Date.now())),
      );
  };
  const releaseLock = await acquireCodexAppServerLock(
    codexHomeDirectory(),
    signal,
  );
  try {
    await modelDialogue(
      shell,
      command + " app-server",
      signal,
      {
        id: 1,
        method: "initialize",
        params: { clientInfo: { name: "iori", version: "1" } },
      },
      (value, send, end) => {
        if (value.id === 1) {
          if (value.error) {
            releaseLock();
            end();
            return;
          }
          send({ method: "initialized", params: {} });
          refresh = () => {
            if (pending) return pending;
            pending = new Promise<void>((resolve) => {
              resolvePending = resolve;
            });
            send({
              id: nextId++,
              method: "account/rateLimits/read",
              params: {},
            });
            return pending;
          };
          registerRefresh(refresh);
          refresh();
          releaseLock();
        } else if (typeof value.id === "number") {
          update(
            readUsage(value.error ? undefined : value.result, undefined, false),
          );
          resolvePending?.();
          resolvePending = undefined;
          pending = undefined;
        } else if (value.method === "account/rateLimits/updated")
          update(readUsage(value.params, lastUsage, true));
        else if (value.method === "account/updated") {
          lastUsage = undefined;
          refresh();
        }
      },
    );
  } finally {
    releaseLock();
    closed = true;
    resolvePending?.();
    if (resetTimer) clearTimeout(resetTimer);
    changed(undefined);
    registerRefresh(undefined);
  }
};
