import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { ChevronDown, Pin, RefreshCw } from "lucide-react";
import { cn } from "cn";
import {
  selectUsageWindow,
  statusBarUsageWindows,
  type CliListResult,
  type CliSummary,
  type CliUsage,
  type UsageWindowSelection,
} from "@iori/protocol";
import { CliIcon } from "../CliIcon.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { Button } from "../components/ui/button.tsx";
import { Progress } from "../components/ui/progress.tsx";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "../components/ui/popover.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "../components/ui/dropdown-menu.tsx";
import { useCliList } from "../cli-list.ts";
import { translator } from "../i18n.ts";
import {
  formatUsageBankedResetsCount,
  formatUsageBankedResetsExpiry,
  formatUsageCreditsRange,
  formatUsageCreditsText,
  formatUsageLength,
  formatUsageDuration,
  formatUpdatedAt,
  formatUsageIdeal,
  formatUsageOverPace,
  usageCreditsRemainingPercent,
  usagePaceInfo,
} from "../usage-format.ts";
import { useMobileUsageCli, useUsagePreferences } from "./preferences.tsx";
import { refreshUsage, useUsageRefresh } from "./refresh.ts";

type Display = "remaining" | "used";
type Language = string;
type UsageWindow = CliUsage["windows"][number];
type Cli = CliSummary & { windows: UsageWindow[]; hostKey: string };
const headerMenu = Symbol("header");
type UsageMenu = string | typeof headerMenu;

const hoverDelay = /Mac/.test(navigator.platform) ? 1500 : 500;

const allUsage = (language: string) =>
  language.toLowerCase().startsWith("ja") ? "利用枠" : "Usage";

const percentage = (window: { remaining: number }, display: Display) =>
  Math.round(
    display === "remaining" ? window.remaining : 100 - window.remaining,
  );

function windowKey(window: UsageWindowSelection) {
  return JSON.stringify([window.minutes, window.name ?? ""]);
}

function windowLabel(window: UsageWindow) {
  return (
    (window.name ? window.name + " " : "") + formatUsageLength(window.minutes)
  );
}

function findSelectedWindow(
  windows: readonly UsageWindow[],
  selected?: UsageWindowSelection,
) {
  if (!selected) return undefined;
  return windows.find(
    (window) =>
      window.minutes === selected.minutes &&
      (window.name ?? "") === (selected.name ?? ""),
  );
}

function resetLabel(at: number, language: string, now = Date.now()) {
  const minutes = Math.max(0, Math.ceil((at - now) / 60000));
  const date = new Intl.DateTimeFormat(
    language.toLowerCase().startsWith("ja") ? "ja-JP" : "en-US",
    {
      ...(minutes >= 1440
        ? ({
            month: language.toLowerCase().startsWith("ja")
              ? "numeric"
              : "short",
            day: "numeric",
          } as const)
        : {}),
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    },
  ).format(at);
  return `resets ${formatUsageDuration(minutes)} · ${date}`;
}

function usageLabel(
  cli: Cli,
  language: Language,
  display: Display,
  selected?: UsageWindowSelection,
) {
  const ja = language.toLowerCase().startsWith("ja");
  const prefix = ja ? `${cli.name}の利用枠` : `${cli.name} usage`;
  const window = selectUsageWindow(cli.windows, selected);
  if (window) {
    const label =
      windowLabel(window) +
      " " +
      percentage(window, display) +
      "% " +
      (display === "remaining" ? "left" : "used");
    return `${prefix} ${label}`;
  }
  const credits = cli.usage?.credits;
  if (credits) {
    const remaining = usageCreditsRemainingPercent(credits);
    if (remaining !== undefined) {
      const creditsHeading = ja ? "クレジット" : "Credits";
      return `${prefix} ${creditsHeading} ${percentage({ remaining }, display)}% ${display === "remaining" ? "left" : "used"}`;
    }
    const text = formatUsageCreditsText(credits, language);
    if (text) return `${prefix} ${text}`;
  }
  const banked = cli.usage?.bankedResets;
  if (banked && banked.availableCount >= 1) {
    return `${prefix} ${formatUsageBankedResetsCount(banked.availableCount, language)}`;
  }
  return prefix;
}

function tone(window: { remaining: number }) {
  return window.remaining === 0
    ? "var(--status-failed)"
    : window.remaining <= 20
      ? "var(--status-waiting)"
      : "var(--muted-foreground)";
}

function numberTone(window: { remaining: number }) {
  return window.remaining === 0
    ? "var(--status-failed-text)"
    : window.remaining <= 20
      ? "var(--status-waiting-text)"
      : undefined;
}

function trackColor(window: { remaining: number }) {
  return window.remaining === 0
    ? "color-mix(in oklch, var(--status-failed) 35%, transparent)"
    : "color-mix(in oklch, var(--muted-foreground) 35%, transparent)";
}

function MiniBar({
  window,
  display,
}: {
  window: { remaining: number };
  display: Display;
}) {
  const value = percentage(window, display);
  const style = {
    "--usage-color": tone(window),
    "--usage-track": trackColor(window),
  } as CSSProperties;
  return (
    <span
      className="block w-6 flex-none [&_[data-slot=progress]]:h-1 [&_[data-slot=progress]]:bg-[var(--usage-track)] [&_[data-slot=progress-indicator]]:bg-[var(--usage-color)]"
      aria-hidden="true"
      style={style}
    >
      <Progress value={value} />
    </span>
  );
}

function FullWidthBar({
  window,
  display,
  markerPercent,
}: {
  window: { remaining: number };
  display: Display;
  markerPercent?: number;
}) {
  const value = percentage(window, display);
  const style = {
    "--usage-color": tone(window),
    "--usage-track": trackColor(window),
  } as CSSProperties;
  return (
    <div
      className="relative my-1.5 flex h-2.5 w-full items-center"
      style={style}
    >
      <span
        className="block w-full [&_[data-slot=progress]]:h-1.5 [&_[data-slot=progress]]:bg-[var(--usage-track)] [&_[data-slot=progress-indicator]]:bg-[var(--usage-color)]"
        aria-hidden="true"
      >
        <Progress value={value} />
      </span>
      {markerPercent !== undefined && (
        <span
          className="pointer-events-none absolute top-0 bottom-0 w-[2px] -translate-x-1/2 rounded-full bg-foreground ring-1 ring-popover"
          style={{
            left: `clamp(1px, ${markerPercent}%, calc(100% - 1px))`,
          }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}

function RefreshUsage({
  language,
  busy,
  onRefresh,
  className,
}: {
  language: Language;
  busy: boolean;
  onRefresh: () => void;
  className?: string;
}) {
  const label = language.toLowerCase().startsWith("ja")
    ? "利用枠を更新"
    : "Refresh usage";
  return (
    <Button
      className={cn(
        "text-muted-foreground hover:text-foreground max-sm:size-11 [@media(pointer:coarse)]:size-11",
        className,
      )}
      variant="ghost"
      size="icon"
      disabled={busy}
      aria-busy={busy || undefined}
      aria-label={label}
      title={label}
      onClick={onRefresh}
    >
      <RefreshCw
        size={14}
        className={busy ? "animate-spin motion-reduce:animate-none" : undefined}
      />
    </Button>
  );
}

function UsageMenuContent({
  language,
  heading,
  value,
  onValueChange,
  choices,
}: {
  language: Language;
  heading: string;
  value: string;
  onValueChange: (value: string) => void;
  choices: { value: string; label: string }[];
}) {
  const itemClass =
    "whitespace-normal leading-snug [overflow-wrap:anywhere] max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11 data-[highlighted]:bg-accent data-[state=checked]:bg-accent/80 data-[state=checked]:font-medium";
  return (
    <DropdownMenuContent
      className="max-w-[min(18.75rem,calc(100vw-1.5rem))] motion-reduce:animate-none"
      align="end"
      sideOffset={4}
    >
      <DropdownMenuLabel>{heading}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={onValueChange}>
        <DropdownMenuRadioItem className={itemClass} value="">
          {translator(language)("Auto (lowest remaining)")}
        </DropdownMenuRadioItem>
        <DropdownMenuSeparator />
        {choices.map((choice, index) => (
          <DropdownMenuRadioItem
            className={itemClass}
            key={`${choice.value}-${index}`}
            value={choice.value}
          >
            {choice.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  );
}

function WindowPicker({
  cli,
  mobile,
  language,
  selected,
  open,
  onOpenChange,
  onSelectWindow,
}: {
  cli: Cli;
  mobile: boolean;
  language: Language;
  selected?: UsageWindowSelection;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectWindow: (cliId: string, selected?: UsageWindowSelection) => void;
}) {
  const ja = language.toLowerCase().startsWith("ja");
  const t = translator(language);
  const triggerLabel = mobile ? t("Pin") : t("Usage limit in status bar");
  const menuHeading = mobile
    ? t("Usage windows")
    : ja
      ? "ステータスバーに表示"
      : "Show in status bar";
  const matched = findSelectedWindow(cli.windows, selected);
  const hasMatch = matched !== undefined;
  const value = matched ? windowKey(matched) : "";

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          className="text-muted-foreground hover:text-foreground data-[pinned]:text-primary data-[pinned]:hover:text-primary max-sm:-my-2 max-sm:size-11 [@media(pointer:coarse)]:-my-2 [@media(pointer:coarse)]:size-11"
          variant="ghost"
          size="icon"
          data-pinned={hasMatch || undefined}
          aria-label={triggerLabel}
          title={triggerLabel}
        >
          <Pin size={14} />
        </Button>
      </DropdownMenuTrigger>
      <UsageMenuContent
        language={language}
        heading={menuHeading}
        value={value}
        choices={cli.windows.map((window) => ({
          value: windowKey(window),
          label: windowLabel(window),
        }))}
        onValueChange={(next) => {
          if (next === "") {
            onSelectWindow(cli.id, undefined);
            return;
          }
          const picked = cli.windows.find(
            (window) => windowKey(window) === next,
          );
          if (!picked) return;
          onSelectWindow(cli.id, {
            minutes: picked.minutes,
            ...(picked.name ? { name: picked.name } : {}),
          });
        }}
      />
    </DropdownMenu>
  );
}

function UsageDetail({
  cli,
  mobile,
  display,
  language,
  updatedAt,
  selected,
  menuOpen,
  onMenuOpenChange,
  onSelectWindow,
  refresh,
}: {
  cli: Cli;
  mobile: boolean;
  display: Display;
  language: Language;
  updatedAt?: number;
  selected?: UsageWindowSelection;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onSelectWindow: (cliId: string, selected?: UsageWindowSelection) => void;
  refresh?: { busy: boolean; onRefresh: () => void };
}) {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const now = Date.now();
  const selectable = cli.windows.length >= 2;
  const pinnedWindow = selectable
    ? findSelectedWindow(cli.windows, selected)
    : undefined;
  const ja = language.toLowerCase().startsWith("ja");
  const credits = cli.usage?.credits;
  const creditsRemaining = credits
    ? usageCreditsRemainingPercent(credits)
    : undefined;
  const creditsRangeText =
    credits && creditsRemaining !== undefined
      ? formatUsageCreditsRange(credits, language)
      : undefined;
  const creditsText =
    credits && creditsRemaining === undefined
      ? formatUsageCreditsText(credits, language)
      : undefined;
  const hasCredits =
    credits !== undefined &&
    ((creditsRemaining !== undefined && creditsRangeText !== undefined) ||
      creditsText !== undefined);
  const bankedResets = cli.usage?.bankedResets;
  const hasBankedResets =
    bankedResets !== undefined && bankedResets.availableCount >= 1;
  const bankedExpiryText =
    hasBankedResets && bankedResets.nextExpiresAt !== undefined
      ? formatUsageBankedResetsExpiry(bankedResets.nextExpiresAt, language, now)
      : undefined;

  return (
    <section
      className="usage-detail min-w-0 flex-none [&+.usage-detail]:mt-3.5 [&+.usage-detail]:border-t [&+.usage-detail]:border-border [&+.usage-detail]:pt-3.5"
      aria-labelledby={headingId}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2
          id={headingId}
          className="m-0 flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground [overflow-wrap:anywhere]"
        >
          <CliIcon cli={cli} hostKey={cli.hostKey} size={16} />
          {cli.name}
        </h2>
        {(selectable || refresh) && (
          <div className="inline-flex flex-none items-center gap-0.5 max-sm:-me-2 max-sm:gap-0 [@media(pointer:coarse)]:-me-2 [@media(pointer:coarse)]:gap-0">
            {selectable && (
              <WindowPicker
                mobile={mobile}
                cli={cli}
                language={language}
                selected={selected}
                open={menuOpen}
                onOpenChange={onMenuOpenChange}
                onSelectWindow={onSelectWindow}
              />
            )}
            {refresh && (
              <RefreshUsage
                className="max-sm:-my-2 [@media(pointer:coarse)]:-my-2"
                language={language}
                busy={refresh.busy}
                onRefresh={refresh.onRefresh}
              />
            )}
          </div>
        )}
      </div>
      {updatedAt !== undefined && (
        <p className="mt-0 mb-3 text-xs text-muted-foreground">
          {formatUpdatedAt(updatedAt, language, now)}
        </p>
      )}
      {cli.windows.map((window, index) => {
        const isPinned = window === pinnedWindow;
        const label = windowLabel(window);
        const lastSpace = label.lastIndexOf(" ");
        const labelHead = lastSpace === -1 ? "" : label.slice(0, lastSpace + 1);
        const labelTail = lastSpace === -1 ? label : label.slice(lastSpace + 1);
        const paceInfo = usagePaceInfo(window, display, now);
        const overPaceText = paceInfo
          ? formatUsageOverPace(paceInfo, language)
          : undefined;
        return (
          <div className="mt-3.5 first:mt-0" key={index}>
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {isPinned ? (
                  <>
                    {labelHead}
                    <span className="whitespace-nowrap">
                      {labelTail}
                      <Pin
                        size={11}
                        className="ms-1 inline align-[-0.125rem] text-primary"
                        aria-hidden="true"
                      />
                    </span>
                  </>
                ) : (
                  label
                )}
              </span>
              <span
                className="flex-none whitespace-nowrap tabular-nums"
                style={{ color: numberTone(window) }}
              >
                {percentage(window, display)}%{" "}
                {display === "remaining" ? "left" : "used"}
              </span>
            </div>
            <FullWidthBar
              window={window}
              display={display}
              markerPercent={paceInfo?.markerPercent}
            />
            {window.resetsAt !== undefined && (
              <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                <span>{resetLabel(window.resetsAt, language, now)}</span>
                {paceInfo !== undefined && (
                  <span>
                    {formatUsageIdeal(paceInfo.idealPercent, language)}
                  </span>
                )}
              </div>
            )}
            {overPaceText !== undefined && (
              <p className="mt-0.5 mb-0 text-xs text-status-waiting-text tabular-nums">
                {overPaceText}
              </p>
            )}
          </div>
        );
      })}
      {hasCredits && credits && (
        <div
          className={
            cli.windows.length > 0 ? "mt-3.5 border-t border-border pt-3" : ""
          }
        >
          {creditsRemaining !== undefined && creditsRangeText !== undefined ? (
            <>
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {ja ? "クレジット" : "Credits"}
                </span>
                <span
                  className="flex-none whitespace-nowrap tabular-nums"
                  style={{ color: numberTone({ remaining: creditsRemaining }) }}
                >
                  {percentage({ remaining: creditsRemaining }, display)}%{" "}
                  {display === "remaining" ? "left" : "used"}
                </span>
              </div>
              <FullWidthBar
                window={{ remaining: creditsRemaining }}
                display={display}
              />
              <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                <span>{creditsRangeText}</span>
                {credits.resetsAt !== undefined && (
                  <span>{resetLabel(credits.resetsAt, language, now)}</span>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="font-medium text-foreground">
                {ja ? "クレジット" : "Credits"}
              </div>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                <span>{creditsText}</span>
                {credits.resetsAt !== undefined && (
                  <span>{resetLabel(credits.resetsAt, language, now)}</span>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {hasBankedResets && bankedResets && (
        <div
          className={
            cli.windows.length > 0 || hasCredits
              ? "mt-3.5 border-t border-border pt-3"
              : ""
          }
        >
          <div className="font-medium text-foreground">
            {formatUsageBankedResetsCount(
              bankedResets.availableCount,
              language,
            )}
          </div>
          {bankedExpiryText !== undefined && (
            <p className="mt-0.5 mb-0 text-xs text-muted-foreground tabular-nums">
              {bankedExpiryText}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function UsagePopup({
  clis,
  display,
  language,
  maxHeight,
  mobile,
  all = false,
  takeFocus = false,
  updatedAt,
  selectedWindows,
  selectedCli,
  onSelectCli,
  openMenu,
  onMenuOpenChange,
  onSelectWindow,
  refreshing,
  onRefresh,
  onEnter,
  onLeave,
}: {
  clis: Cli[];
  display: Display;
  language: Language;
  maxHeight: number;
  mobile: boolean;
  all?: boolean;
  takeFocus?: boolean;
  updatedAt: Record<string, number | undefined>;
  selectedWindows: Record<string, UsageWindowSelection>;
  selectedCli?: Cli;
  onSelectCli: (id: string) => void;
  openMenu: UsageMenu | null;
  onMenuOpenChange: (menu: UsageMenu, open: boolean) => void;
  onSelectWindow: (cliId: string, selected?: UsageWindowSelection) => void;
  refreshing: string[];
  onRefresh: (names: string[]) => Promise<void>;
  onEnter?: () => void;
  onLeave?: (related: EventTarget | null) => void;
}) {
  const isAll = all || mobile || clis.length > 1;
  const bodyLimit = maxHeight - (isAll ? 48 : 0);
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const t = translator(language);
  const restoreFocus = useRef(false);
  const [, redrawTime] = useState(0);

  useEffect(() => {
    if (!body) return;
    const timer = setInterval(() => redrawTime((value) => value + 1), 60000);
    return () => clearInterval(timer);
  }, [body]);

  useLayoutEffect(() => {
    if (!body || !takeFocus) return;
    restoreFocus.current = true;
    const root = body.closest<HTMLElement>(".usage-status-popover")!;
    (
      root.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? root
    ).focus();
  }, [body, takeFocus]);

  const [more, setMore] = useState(false);

  useLayoutEffect(() => {
    const element = body;
    if (!element) return;
    const updateMore = () =>
      setMore(
        element.scrollTop + element.clientHeight < element.scrollHeight - 1,
      );
    updateMore();
    const observer = new ResizeObserver(updateMore);
    observer.observe(element);
    for (const row of element.querySelectorAll<HTMLElement>(".usage-detail"))
      observer.observe(row);
    return () => observer.disconnect();
  }, [body, bodyLimit, clis, display, language]);

  const keepOpenForMenu = (event: {
    target: EventTarget | null;
    preventDefault: () => void;
  }) => {
    if (
      openMenu !== null ||
      (event.target instanceof Element &&
        event.target.closest('[data-slot="dropdown-menu-content"]'))
    ) {
      event.preventDefault();
    }
  };

  return (
    <PopoverContent
      className="usage-status-popover relative w-[22.75rem] max-w-[calc(100vw-1.25rem)] gap-0 overflow-visible rounded-lg border border-border bg-popover p-0 text-xs shadow-md motion-reduce:animate-none before:absolute before:inset-x-0 before:top-full before:h-2.5 before:content-[''] data-[mobile]:max-w-[calc(var(--iori-safe-width)-1.25rem)]"
      data-mobile={mobile || undefined}
      side={mobile ? "bottom" : "top"}
      align="end"
      collisionPadding={10}
      sideOffset={10}
      style={mobile ? undefined : { maxHeight }}
      onPointerEnter={onEnter}
      onPointerLeave={(event) => onLeave?.(event.relatedTarget)}
      onPointerDownOutside={keepOpenForMenu}
      onInteractOutside={keepOpenForMenu}
      onFocusOutside={keepOpenForMenu}
      onOpenAutoFocus={(event) => {
        restoreFocus.current = takeFocus;
        event.preventDefault();
      }}
      onCloseAutoFocus={(event) => {
        if (!restoreFocus.current) event.preventDefault();
      }}
      aria-label={
        isAll
          ? allUsage(language)
          : usageLabel(clis[0], language, display, selectedWindows[clis[0].id])
      }
    >
      {isAll && (
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4 pt-3 pb-2 max-sm:py-0.5 [@media(pointer:coarse)]:py-0.5">
          <h2 className="m-0 font-heading text-base font-semibold text-foreground">
            {allUsage(language)}
          </h2>
          <RefreshUsage
            className="max-sm:-me-2 [@media(pointer:coarse)]:-me-2"
            language={language}
            busy={clis.some((cli) => refreshing.includes(cli.id))}
            onRefresh={() => void onRefresh(clis.map((cli) => cli.id))}
          />
        </div>
      )}
      <div
        className="flex min-h-0 flex-col gap-0 overflow-y-auto rounded-[inherit] bg-popover px-4 pt-4 pb-7 [scrollbar-color:var(--border)_transparent]"
        ref={setBody}
        style={mobile ? undefined : { maxHeight: bodyLimit }}
        data-more={more || undefined}
        onScroll={(event) => {
          const element = event.currentTarget;
          setMore(
            element.scrollTop + element.clientHeight < element.scrollHeight - 1,
          );
        }}
      >
        {mobile && (
          <DropdownMenu
            modal={false}
            open={openMenu === headerMenu}
            onOpenChange={(open) => onMenuOpenChange(headerMenu, open)}
          >
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                className="mb-3.5 h-auto min-h-11 w-full justify-between py-2 text-left text-xs whitespace-normal"
              >
                <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
                  <span className="text-muted-foreground">
                    {t("Show in header")}
                  </span>
                  <span>
                    {selectedCli?.name ?? t("Auto (lowest remaining)")}
                  </span>
                </span>
                <ChevronDown aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <UsageMenuContent
              language={language}
              heading={t("Show in header")}
              value={selectedCli?.id ?? ""}
              onValueChange={onSelectCli}
              choices={clis.map((cli) => ({ value: cli.id, label: cli.name }))}
            />
          </DropdownMenu>
        )}
        {clis.map((cli) => (
          <UsageDetail
            mobile={mobile}
            key={cli.id}
            cli={cli}
            display={display}
            language={language}
            updatedAt={updatedAt[cli.id]}
            selected={selectedWindows[cli.id]}
            menuOpen={openMenu === cli.id}
            onMenuOpenChange={(next) => onMenuOpenChange(cli.id, next)}
            onSelectWindow={onSelectWindow}
            refresh={
              isAll
                ? undefined
                : {
                    busy: refreshing.includes(cli.id),
                    onRefresh: () => void onRefresh([cli.id]),
                  }
            }
          />
        ))}
      </div>
    </PopoverContent>
  );
}

type UsageStatusProps = {
  hostKey: string;
  connected: boolean;
  revision?: unknown;
  language: string;
  mobile?: boolean;
};

export function UsageStatus(props: UsageStatusProps) {
  return useUsageStatus(props);
}

// Keep the Host snapshot and refresh clock across Home and workspace changes.
export function useUsageStatus({
  hostKey,
  connected,
  revision,
  language,
  mobile = false,
}: UsageStatusProps) {
  const { all } = useCliList(hostKey, revision);
  useUsageRefresh(hostKey, connected);
  return (
    <UsageButtons
      key={hostKey}
      hostKey={hostKey}
      all={all}
      language={language}
      mobile={mobile}
    />
  );
}

function UsageButtons({
  hostKey,
  all,
  language,
  mobile,
}: {
  hostKey: string;
  all: CliListResult;
  language: string;
  mobile: boolean;
}) {
  const {
    display,
    windows: selectedWindows,
    setWindow,
  } = useUsagePreferences();
  const clis = all.clis
    .filter(
      (cli) =>
        !cli.hidden &&
        (cli.usage?.windows.length ||
          cli.usage?.credits ||
          (cli.usage?.bankedResets?.availableCount ?? 0) >= 1),
    )
    .map((cli) => ({ ...cli, hostKey, windows: cli.usage!.windows }));
  const { cliId, selectCli } = useMobileUsageCli(hostKey);
  const selectedCli = mobile ? clis.find((cli) => cli.id === cliId) : undefined;
  const [opened, setOpened] = useState<string | null>(null);
  const [pinned, setPinned] = useState(false);
  const [openMenu, setOpenMenu] = useState<UsageMenu | null>(null);
  const [takeFocus, setTakeFocus] = useState(false);
  const [refreshing, setRefreshing] = useState<string[]>([]);
  const refresh = async (ids: string[], all = false) => {
    setRefreshing((current) => [...new Set([...current, ...ids])]);
    await refreshUsage(hostKey, all ? undefined : ids[0]);
    setRefreshing((current) => current.filter((id) => !ids.includes(id)));
  };
  const updatedAt = Object.fromEntries(
    clis.map((cli) => [cli.id, cli.usage?.observedAt]),
  );
  const suppressedHover = useRef<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  const [popupHeight, setPopupHeight] = useState(innerHeight - 100);
  useLayoutEffect(() => {
    if (mobile) return;
    const update = () => {
      const header = document.querySelector(
        ".workspace .dv-tabs-and-actions-container",
      );
      setPopupHeight(
        innerHeight - (header?.getBoundingClientRect().bottom ?? 0) - 42,
      );
    };
    update();
    addEventListener("resize", update);
    return () => removeEventListener("resize", update);
  }, [mobile]);
  const line = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(clis.length);
  useLayoutEffect(() => {
    const element = line.current,
      measure = buttons.current;
    if (!element || !measure) return;
    const fit = () => {
      const items = [...measure.querySelectorAll<HTMLElement>(".usage-item")];
      const total =
        items.reduce(
          (sum, item) => sum + item.getBoundingClientRect().width,
          0,
        ) +
        Math.max(0, items.length - 1) * 6;
      if (total <= element.clientWidth) {
        setVisible(items.length);
        return;
      }
      const more = measure.querySelector<HTMLElement>(".usage-more")!;
      let width = more.getBoundingClientRect().width,
        count = 0;
      for (const item of items) {
        const next = width + 6 + item.getBoundingClientRect().width;
        if (next > element.clientWidth) break;
        width = next;
        count++;
      }
      setVisible(count);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    observer.observe(measure);
    void document.fonts.ready.then(fit);
    return () => observer.disconnect();
  }, [all, display, mobile, selectedWindows]);
  const cancelHover = () => clearTimeout(hoverTimer.current);
  const close = () => {
    cancelHover();
    if (pinned && opened) suppressedHover.current = opened;
    setOpenMenu(null);
    setOpened(null);
    setPinned(false);
    setTakeFocus(false);
  };
  const open = (key: string) => {
    cancelHover();
    setPinned(true);
    setTakeFocus(true);
    setOpened(key);
  };
  const activate = (key: string, isOpen: boolean) => {
    if (pinned && isOpen) close();
    else open(key);
  };
  const hover = (key: string) => {
    if (suppressedHover.current === key) return;
    if (!pinned) {
      cancelHover();
      hoverTimer.current = setTimeout(() => setOpened(key), hoverDelay);
    }
  };
  const leave = (related: EventTarget | null, key: string) => {
    if (suppressedHover.current === key) suppressedHover.current = null;
    cancelHover();
    if (
      !pinned &&
      openMenu === null &&
      !(
        related instanceof Element &&
        related.closest(
          '.usage-status-popover, [data-slot="dropdown-menu-content"]',
        )
      )
    )
      setOpened(null);
  };
  const handleMenuOpenChange = (menu: UsageMenu, nextOpen: boolean) => {
    if (nextOpen) {
      cancelHover();
      setPinned(true);
      setOpenMenu(menu);
    } else {
      setOpenMenu((current) => (current === menu ? null : current));
    }
  };
  const t = translator(language);
  const moreLabel = (count: number) =>
    count === 1
      ? t("1 more CLI")
      : t("{count} more CLIs").replace("{count}", String(count));
  const triggerBaseClass =
    "h-[1.125rem] gap-1.5 rounded-sm px-1.5 text-[length:inherit] font-normal text-muted-foreground aria-expanded:border-primary/55 aria-expanded:bg-primary/6";
  const usageItemClass = cn(
    "usage-item border border-transparent bg-transparent hover:bg-primary/6 focus-visible:bg-primary/6",
    triggerBaseClass,
  );
  const content = (cli: Cli) => {
    const saved = selectedWindows[cli.id];
    const pinnedMatch = findSelectedWindow(cli.windows, saved);
    const windows = statusBarUsageWindows(cli.windows, pinnedMatch);
    const active = selectUsageWindow(cli.windows, saved);
    return (
      <>
        <CliIcon cli={cli} hostKey={hostKey} size={14} />
        {active && (
          <>
            <span className="usage-mini-graphs flex flex-col items-center gap-0.5 max-sm:hidden">
              {windows.map((window, index) => (
                <MiniBar window={window} display={display} key={index} />
              ))}
            </span>
            <span
              className="tabular-nums"
              style={{ color: numberTone(active) }}
            >
              {percentage(active, display)}%
            </span>
          </>
        )}
      </>
    );
  };
  const popup = (values: Cli[], isAll = false) => (
    <UsagePopup
      clis={values}
      all={isAll}
      display={display}
      language={language}
      mobile={mobile}
      takeFocus={takeFocus}
      updatedAt={updatedAt}
      selectedWindows={selectedWindows}
      selectedCli={selectedCli}
      onSelectCli={selectCli}
      openMenu={openMenu}
      onMenuOpenChange={handleMenuOpenChange}
      onSelectWindow={setWindow}
      refreshing={refreshing}
      onRefresh={(ids) => refresh(ids, isAll || mobile)}
      maxHeight={popupHeight}
      onEnter={cancelHover}
      onLeave={(related) => {
        if (
          !pinned &&
          openMenu === null &&
          !(
            related instanceof Element &&
            related.closest(
              '.usage-item, .usage-more, [data-slot="dropdown-menu-content"]',
            )
          )
        )
          close();
      }}
    />
  );
  const item = (cli: Cli, measuring = false) => {
    if (measuring)
      return (
        <Button
          className={usageItemClass}
          variant="ghost"
          size="sm"
          tabIndex={-1}
          key={cli.id}
        >
          {content(cli)}
        </Button>
      );
    return (
      <Popover
        key={cli.id}
        open={opened === cli.id}
        onOpenChange={(value) => (value ? open(cli.id) : close())}
      >
        <PopoverTrigger asChild>
          <Button
            className={usageItemClass}
            variant="ghost"
            size="sm"
            aria-label={usageLabel(
              cli,
              language,
              display,
              selectedWindows[cli.id],
            )}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") hover(cli.id);
            }}
            onPointerLeave={(event) => leave(event.relatedTarget, cli.id)}
            onClick={(event) => {
              event.preventDefault();
              activate(cli.id, opened === cli.id);
            }}
          >
            {content(cli)}
          </Button>
        </PopoverTrigger>
        {popup([cli])}
      </Popover>
    );
  };
  if (!clis.length) return null;
  if (mobile) {
    let cli = selectedCli ?? clis[0];
    let active: UsageWindow | undefined;
    let warning: { cli: Cli; window: UsageWindow } | undefined;
    for (const candidate of clis) {
      const lowest = selectUsageWindow(candidate.windows);
      if (!lowest) continue;
      if (selectedCli && candidate !== selectedCli) {
        if (
          lowest.remaining <= 20 &&
          (!warning || lowest.remaining < warning.window.remaining)
        )
          warning = { cli: candidate, window: lowest };
        continue;
      }
      // A warning takes precedence over a period pin within the same CLI.
      const selected =
        lowest.remaining <= 20
          ? lowest
          : (findSelectedWindow(
              candidate.windows,
              selectedWindows[candidate.id],
            ) ?? lowest);
      if (!active || selected.remaining < active.remaining) {
        cli = candidate;
        active = selected;
      }
    }
    return (
      <Popover
        open={opened === "all"}
        onOpenChange={(value) => (value ? open("all") : close())}
      >
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-touch"
            className="relative min-h-[44px] min-w-[44px] flex-col gap-0.5 text-2xs leading-none text-muted-foreground tabular-nums hover:text-foreground"
            aria-label={usageLabel(cli, language, display, active)}
            aria-description={
              warning &&
              usageLabel(warning.cli, language, display, warning.window)
            }
          >
            {warning && (
              <StatusDot
                state={warning.window.remaining === 0 ? "failed" : "waiting"}
                aria-hidden="true"
                className="absolute top-1 right-1"
              />
            )}
            <CliIcon cli={cli} hostKey={hostKey} size={16} />
            {active && (
              <span style={{ color: numberTone(active) }}>
                {percentage(active, display)}%
              </span>
            )}
          </Button>
        </PopoverTrigger>
        {popup(clis, true)}
      </Popover>
    );
  }
  return (
    <>
      <div
        className="flex min-w-0 flex-1 items-center justify-end gap-1.5"
        ref={line}
      >
        {clis.slice(0, visible).map((cli) => item(cli))}
        {visible < clis.length && (
          <Popover
            open={opened === "all"}
            onOpenChange={(value) => (value ? open("all") : close())}
          >
            <PopoverTrigger asChild>
              <Button
                className={cn("usage-more", triggerBaseClass)}
                variant="outline"
                size="sm"
                aria-label={moreLabel(clis.length - visible)}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") hover("all");
                }}
                onPointerLeave={(event) => leave(event.relatedTarget, "all")}
                onClick={(event) => {
                  event.preventDefault();
                  activate("all", opened === "all");
                }}
              >
                +{clis.length - visible}
              </Button>
            </PopoverTrigger>
            {popup(clis, true)}
          </Popover>
        )}
      </div>
      <div
        className="pointer-events-none invisible absolute right-0 bottom-0 flex w-max gap-1.5"
        ref={buttons}
        aria-hidden="true"
        inert
      >
        {clis.map((cli) => item(cli, true))}
        <Button
          variant="outline"
          size="sm"
          className={cn("usage-more", triggerBaseClass)}
          tabIndex={-1}
        >
          +{clis.length}
        </Button>
      </div>
    </>
  );
}
