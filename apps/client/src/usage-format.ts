import type { CliUsageCredits } from "@iori/protocol";
import type { UsageDisplay } from "./usage/preferences.tsx";
/** Shared notation for provider windows and time until reset (minutes). */
export function formatUsage(
  windowMinutes: number,
  percentage: number,
  remainingMinutes?: number,
  display: UsageDisplay = "used",
) {
  const window = formatUsageLength(windowMinutes);
  const value = Math.round(
    display === "remaining" ? percentage : 100 - percentage,
  );
  const text = `${window} ${value}% ${display === "remaining" ? "left" : "used"}`;
  if (remainingMinutes === undefined) return text;
  return `${text} · resets ${formatUsageDuration(remainingMinutes)}`;
}

export function formatUsageLength(windowMinutes: number) {
  return windowMinutes >= 1440
    ? `${windowMinutes / 1440}d`
    : windowMinutes >= 60
      ? `${windowMinutes / 60}h`
      : `${windowMinutes}m`;
}

export function formatUsageDuration(remainingMinutes: number) {
  return remainingMinutes >= 1440
    ? `${Math.floor(remainingMinutes / 1440)}d ${Math.floor((remainingMinutes % 1440) / 60)}h`
    : remainingMinutes >= 60
      ? `${Math.floor(remainingMinutes / 60)}h ${Math.floor(remainingMinutes % 60)}m`
      : `${Math.floor(remainingMinutes)}m`;
}

export type UsagePaceInfo = {
  /** Marker position on the bar (0..100), aligned with `display`. */
  markerPercent: number;
  /** Rounded ideal percentage (0..100), aligned with `display`. */
  idealPercent: number;
  /** Whether actual usage strictly exceeds elapsed fraction (with 0 < remaining < 100). */
  overPace: boolean;
  /** Signed rounded difference `actualRounded - idealPercent` when overPace, else 0. */
  diffPercent: number;
  /** Estimated minutes until exhaustion (>= 1) when overPace and elapsed >= 15m. */
  depletionMinutes?: number;
};

export function usagePaceInfo(
  window: { minutes: number; remaining: number; resetsAt?: number },
  display: UsageDisplay,
  now = Date.now(),
): UsagePaceInfo | undefined {
  if (
    window.resetsAt === undefined ||
    !Number.isFinite(window.resetsAt) ||
    !Number.isFinite(window.minutes) ||
    window.minutes <= 0 ||
    !Number.isFinite(now)
  ) {
    return undefined;
  }
  const remainingMinutes = (window.resetsAt - now) / 60000;
  if (!(remainingMinutes > 0)) {
    return undefined;
  }
  const elapsedMinutes = window.minutes - remainingMinutes;
  if (!(elapsedMinutes >= 0)) {
    return undefined;
  }
  const expectedUsed = Math.min(
    100,
    Math.max(0, (elapsedMinutes / window.minutes) * 100),
  );
  const markerPercent =
    display === "remaining" ? 100 - expectedUsed : expectedUsed;
  const idealPercent = Math.round(markerPercent);
  const used = 100 - window.remaining;
  const overPace =
    window.remaining > 0 &&
    window.remaining < 100 &&
    elapsedMinutes > 0 &&
    used > expectedUsed;
  const actualRounded = Math.round(
    display === "remaining" ? window.remaining : used,
  );
  const diffPercent = overPace ? actualRounded - idealPercent : 0;
  let depletionMinutes: number | undefined;
  if (overPace && elapsedMinutes >= 15) {
    const depletion = elapsedMinutes * (window.remaining / used);
    if (depletion < remainingMinutes) {
      depletionMinutes = Math.max(1, Math.floor(depletion));
    }
  }
  return {
    markerPercent,
    idealPercent,
    overPace,
    diffPercent,
    ...(depletionMinutes !== undefined ? { depletionMinutes } : {}),
  };
}

export function formatUsageIdeal(
  idealPercent: number,
  language: string,
): string {
  return language.toLowerCase().startsWith("ja")
    ? `理想 ${idealPercent}%`
    : `Ideal ${idealPercent}%`;
}

export function formatUsageOverPace(
  info: UsagePaceInfo,
  language: string,
): string | undefined {
  if (!info.overPace) return undefined;
  const parts: string[] = [];
  if (info.diffPercent !== 0) {
    parts.push(`${info.diffPercent > 0 ? "+" : ""}${info.diffPercent}%`);
  }
  if (info.depletionMinutes !== undefined) {
    const duration = formatUsageDuration(info.depletionMinutes);
    parts.push(
      language.toLowerCase().startsWith("ja")
        ? `あと約 ${duration} で上限`
        : `Runs out in ~${duration}`,
    );
  }
  return parts.length === 0 ? undefined : parts.join(" · ");
}

export function formatUpdatedAt(
  at: number,
  language: string,
  now = Date.now(),
) {
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  if (minutes < 1)
    return language.toLowerCase().startsWith("ja")
      ? "最終更新: たった今"
      : "Updated just now";
  if (minutes < 60)
    return language.toLowerCase().startsWith("ja")
      ? `最終更新: ${minutes}分前`
      : `Updated ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return language.toLowerCase().startsWith("ja")
    ? `最終更新: ${hours}時間前`
    : `Updated ${hours}h ago`;
}

export function formatUsageCurrency(amount: number, currency: string): string {
  const value = Object.is(amount, -0) ? 0 : amount;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
    }).format(value);
  } catch {
    const formatted = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
    return currency ? `${formatted} ${currency}` : formatted;
  }
}

export function formatUsageCreditsCount(amount: number): string {
  const rounded = Math.round(amount) || 0;
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(rounded);
}

function creditsWithUnit(amount: number, ja: boolean) {
  const count = formatUsageCreditsCount(amount);
  if (ja) return `${count} クレジット`;
  return count === "1" ? "1 credit" : `${count} credits`;
}

export function usageCreditsRemainingPercent(
  credits: Pick<CliUsageCredits, "used" | "limit" | "unlimited">,
): number | undefined {
  if (
    credits.unlimited ||
    credits.used === undefined ||
    credits.limit === undefined ||
    !Number.isFinite(credits.used) ||
    !Number.isFinite(credits.limit) ||
    credits.limit <= 0
  ) {
    return undefined;
  }
  return Math.max(
    0,
    Math.min(100, ((credits.limit - credits.used) / credits.limit) * 100),
  );
}

export function formatUsageCreditsRange(
  credits: Pick<CliUsageCredits, "unit" | "currency" | "used" | "limit">,
  language: string,
): string | undefined {
  if (credits.used === undefined || credits.limit === undefined) {
    return undefined;
  }
  if (credits.unit === "currency") {
    const currency = credits.currency ?? "USD";
    return `${formatUsageCurrency(credits.used, currency)} / ${formatUsageCurrency(credits.limit, currency)}`;
  }
  const ja = language.toLowerCase().startsWith("ja");
  return `${formatUsageCreditsCount(credits.used)} / ${creditsWithUnit(credits.limit, ja)}`;
}

export function formatUsageCreditsText(
  credits: CliUsageCredits,
  language: string,
): string | undefined {
  const ja = language.toLowerCase().startsWith("ja");
  if (credits.unlimited) {
    if (credits.used !== undefined) {
      if (credits.unit === "currency") {
        return `${formatUsageCurrency(credits.used, credits.currency ?? "USD")} · ${ja ? "無制限" : "Unlimited"}`;
      }
      return `${creditsWithUnit(credits.used, ja)} · ${ja ? "無制限" : "Unlimited"}`;
    }
    return ja ? "無制限" : "Unlimited";
  }
  if (credits.remaining !== undefined) {
    if (credits.unit === "currency") {
      const formatted = formatUsageCurrency(
        credits.remaining,
        credits.currency ?? "USD",
      );
      return ja ? `残り ${formatted}` : `${formatted} available`;
    }
    const formatted = creditsWithUnit(credits.remaining, ja);
    return ja ? `残り ${formatted}` : `${formatted} available`;
  }
  if (credits.available) {
    return ja ? "利用可能" : "Available";
  }
  return undefined;
}

export function formatUsageBankedResetsCount(
  count: number,
  language: string,
): string {
  const ja = language.toLowerCase().startsWith("ja");
  if (ja) return `レート制限リセットが ${count} 回利用可能`;
  return count === 1
    ? "1 rate limit reset available"
    : `${count} rate limit resets available`;
}

export function formatUsageBankedResetsExpiry(
  nextExpiresAt: number,
  language: string,
  now = Date.now(),
): string | undefined {
  if (
    !Number.isFinite(nextExpiresAt) ||
    !Number.isFinite(now) ||
    nextExpiresAt <= now
  ) {
    return undefined;
  }
  const minutes = Math.max(1, Math.ceil((nextExpiresAt - now) / 60000));
  const duration = formatUsageDuration(minutes);
  return language.toLowerCase().startsWith("ja")
    ? `次は ${duration} 後に期限切れ`
    : `Next expires in ${duration}`;
}
