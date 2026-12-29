import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import {
  selectUsageWindow,
  usageAppliesToModel,
  type CliUsage,
  type UsageWindowSelection,
} from "@iori/protocol";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../components/ui/tooltip.tsx";
import { formatUsage } from "../usage-format.ts";
import { useUsagePreferences } from "../usage/preferences.tsx";

export function Usage({
  cliId,
  usage,
  name,
  model,
  compact = false,
  expanded = false,
  highlight,
}: {
  cliId: string;
  usage?: CliUsage;
  name?: string;
  model?: string;
  compact?: boolean;
  expanded?: boolean;
  highlight?: {
    windows: readonly (CliUsage["windows"][number] | UsageWindowSelection)[];
    warning: boolean;
  };
}) {
  const { display } = useUsagePreferences();
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!usage) return;
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, [usage]);

  const applicable =
    usage?.windows.filter(
      (window) => model === undefined || usageAppliesToModel(window, model),
    ) ?? [];
  const lowest = selectUsageWindow(applicable);
  const keep = lowest ? applicable.indexOf(lowest) : -1;
  const line = useRef<HTMLDivElement>(null);
  // Keep the most constrained window in AI Agents without moving it ahead of others.
  useLayoutEffect(() => {
    const element = line.current;
    if (!element || !usage?.windows.length) return;
    const fit = () => {
      const items = [
        ...element.querySelectorAll<HTMLElement>("[data-iori-usage-window]"),
      ];
      const more = element.querySelector<HTMLElement>(
        "[data-iori-usage-more]",
      )!;
      element.removeAttribute("data-short");
      element.toggleAttribute("data-wrap", expanded);
      items.forEach((item) => (item.hidden = false));
      more.hidden = true;
      if (expanded || element.scrollWidth <= element.clientWidth) return;
      element.setAttribute("data-short", "");
      if (element.scrollWidth <= element.clientWidth) return;
      let hidden = 0;
      for (let index = items.length - 1; index >= 0; index--) {
        if (index === keep || items[index]!.hasAttribute("data-highlight"))
          continue;
        items[index]!.hidden = true;
        more.hidden = false;
        more.textContent = `+${++hidden}`;
        if (element.scrollWidth <= element.clientWidth) return;
      }
      if (keep !== -1 || highlight?.windows.length)
        element.setAttribute("data-wrap", "");
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    void document.fonts.ready.then(fit);
    return () => observer.disconnect();
  }, [expanded, keep, compact, usage, now, model, name, display, highlight]);

  if (!applicable.length) return null;
  const windows = applicable.map((window) => {
    const minutes =
      window.resetsAt === undefined
        ? undefined
        : Math.max(0, Math.ceil((window.resetsAt - now) / 60000));
    const prefix = `${window.name ? `${window.name} ` : ""}`;
    return {
      highlighted: highlight?.windows.some(
        (target) =>
          target.minutes === window.minutes &&
          (target.name ?? "") === (window.name ?? ""),
      ),
      full:
        prefix +
        formatUsage(window.minutes, window.remaining, minutes, display),
      short:
        prefix +
        formatUsage(window.minutes, window.remaining, undefined, display),
    };
  });

  const fullText =
    (name ? `${name} ` : "") + windows.map((window) => window.full).join("　");
  const content = windows.map((window, index) => (
    <span
      key={index}
      data-iori-usage-window
      data-highlight={window.highlighted || undefined}
      className={cn(
        "ms-0 [&[hidden]]:hidden",
        window.highlighted &&
          (highlight?.warning
            ? "font-semibold text-status-waiting-text"
            : "font-semibold text-foreground"),
      )}
    >
      <span className="group-data-[short]/usage-line:hidden">
        {window.full}
      </span>
      <span className="hidden group-data-[short]/usage-line:inline">
        {window.short}
      </span>
    </span>
  ));

  if (!compact)
    return (
      <div
        className="group/usage-line team-usage flex min-w-0 gap-x-2 overflow-hidden text-2xs leading-4.5 whitespace-nowrap tabular-nums text-muted-foreground data-[wrap]:flex-wrap data-[wrap]:whitespace-normal wrap-anywhere"
        data-iori-usage={cliId}
        ref={line}
        title={fullText}
      >
        {name && <span className="[word-break:auto-phrase]">{name} </span>}
        {content}
        <span
          data-iori-usage-more
          hidden
          className="shrink-0 [&[hidden]]:hidden"
        />
      </div>
    );

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <div
          className="group/usage-line team-usage flex min-w-0 cursor-pointer content-center items-baseline gap-x-2 overflow-hidden whitespace-nowrap text-2xs leading-4.5 tabular-nums text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[wrap]:flex-wrap data-[wrap]:whitespace-normal wrap-anywhere"
          ref={line}
          data-iori-usage={cliId}
          role="button"
          tabIndex={0}
          aria-label={fullText}
          onClick={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          {name && <span className="[word-break:auto-phrase]">{name} </span>}
          {content}
          <span
            data-iori-usage-more
            hidden
            className="shrink-0 [&[hidden]]:hidden"
          />
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-h-(--radix-tooltip-content-available-height) max-w-(--radix-tooltip-content-available-width) overflow-auto wrap-anywhere">
        <span>{fullText}</span>
      </TooltipContent>
    </Tooltip>
  );
}
