import { shortcutTitle } from "./format.ts";
import { translator } from "../i18n.ts";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

const OVERLAY_CLEARANCE_GAP_PX = 8;

/**
 * Measures the bottom edge of a top-mounted overlay panel (plus a small gap)
 * while it is mounted and reports `0` on unmount so scrollable content below
 * can reserve matching extra space at the top.
 */
export function useOverlayClearance(
  ref: RefObject<HTMLElement | null>,
  onClearanceChange?: (px: number) => void,
) {
  const onChangeRef = useRef(onClearanceChange);
  onChangeRef.current = onClearanceChange;
  const lastRef = useRef(-1);
  const enabled = Boolean(onClearanceChange);

  const report = () => {
    const el = ref.current;
    if (!el || !onChangeRef.current) return;
    const next =
      el.offsetHeight > 0
        ? Math.ceil(el.offsetTop + el.offsetHeight + OVERLAY_CLEARANCE_GAP_PX)
        : 0;
    if (next !== lastRef.current) {
      lastRef.current = next;
      onChangeRef.current(next);
    }
  };

  useLayoutEffect(() => {
    if (!enabled) return;
    report();
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (lastRef.current !== 0) {
        lastRef.current = 0;
        onChangeRef.current?.(0);
      }
    };
  }, [ref, enabled]);
}

/** The find box laid over the top right of a reading surface (Ctrl+F). */
export function FindBar({
  query,
  onQuery,
  onNext,
  onPrevious,
  onClose,
  status,
  locale,
  focusKey,
  onClearanceChange,
}: {
  query: string;
  onQuery: (value: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  /** Shown beside the box, e.g. "No matches". */
  status?: string;
  locale: string;
  /** Changes whenever the box is asked to take focus again. */
  focusKey: number;
  onClearanceChange?: (px: number) => void;
}) {
  const t = translator(locale);
  const panelRef = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useOverlayClearance(panelRef, onClearanceChange);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, [focusKey]);
  return (
    <div
      ref={panelRef}
      className="absolute top-2 right-2 left-2 z-(--z-popover) flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md sm:right-4 sm:left-auto"
      role="search"
      data-iori-part="find"
    >
      <Input
        ref={input}
        value={query}
        autoComplete="off"
        spellCheck={false}
        className="h-7 min-w-0 flex-1 text-xs text-popover-foreground sm:w-[min(16rem,50vw)] sm:flex-none [@media(pointer:coarse)]:h-10"
        data-iori-field="find-query"
        aria-label={t("Find")}
        placeholder={t("Find")}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (event.shiftKey) onPrevious();
            else onNext();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      {status && (
        <span className="px-1.5 text-xs whitespace-nowrap text-muted-foreground">
          {status}
        </span>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className="[@media(pointer:coarse)]:size-11"
        aria-label={t("Previous match")}
        title={shortcutTitle(t, t("Previous match"), "Shift+Enter")}
        data-iori-action="find-previous"
        onClick={onPrevious}
      >
        <ArrowUp />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="[@media(pointer:coarse)]:size-11"
        aria-label={t("Next match")}
        title={shortcutTitle(t, t("Next match"), "Enter")}
        data-iori-action="find-next"
        onClick={onNext}
      >
        <ArrowDown />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        className="[@media(pointer:coarse)]:size-11"
        aria-label={t("Close")}
        data-iori-action="find-close"
        onClick={onClose}
      >
        <X />
      </Button>
    </div>
  );
}

/** The go-to-line box (Ctrl+G). */
export function GoToLineBar({
  max,
  onGo,
  onClose,
  locale,
}: {
  max: number;
  onGo: (line: number) => void;
  onClose: () => void;
  locale: string;
}) {
  const t = translator(locale);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus({ preventScroll: true }), []);
  return (
    <form
      className="absolute top-2 right-2 left-2 z-(--z-popover) flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md sm:right-4 sm:left-auto"
      data-iori-part="go-to-line"
      onSubmit={(event) => {
        event.preventDefault();
        const line = Number(input.current?.value);
        if (Number.isSafeInteger(line) && line > 0) onGo(Math.min(line, max));
      }}
    >
      <Input
        ref={input}
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        className="h-7 min-w-0 flex-1 text-xs text-popover-foreground sm:w-[min(16rem,50vw)] sm:flex-none [@media(pointer:coarse)]:h-10"
        data-iori-field="go-to-line"
        aria-label={t("Go to line")}
        placeholder={t("Line (1–{value1})").replace("{value1}", () =>
          String(max),
        )}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
      />
      <Button
        variant="ghost"
        size="icon-sm"
        className="[@media(pointer:coarse)]:size-11"
        aria-label={t("Close")}
        onClick={onClose}
        type="button"
      >
        <X />
      </Button>
    </form>
  );
}
