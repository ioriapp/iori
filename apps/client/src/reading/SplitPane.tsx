import { translator } from "../i18n.ts";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import "./reading.css";

export type Worktree = { path: string; label: string };

const MIN_LIST_WIDTH = 288;
const MIN_DETAIL_WIDTH = 480;
const DIVIDER_WIDTH = 1;
// All four views switch together, including landscape phones.
export const NARROW_WIDTH = MIN_LIST_WIDTH + DIVIDER_WIDTH + MIN_DETAIL_WIDTH;
const MIN_RATIO = 15;
const MAX_RATIO = 65;
export const DEFAULT_RATIO = 30;

/**
 * A list beside its detail. The divider moves with the pointer or the arrow
 * keys and its place is kept with the View; narrow screens show one side at a time.
 */
export function SplitPane({
  list,
  children,
  detailOpen,
  listOpen,
  onNarrow,
  locale = "en",
  ratio: savedRatio = DEFAULT_RATIO,
  minListWidth = MIN_LIST_WIDTH,
  onRatio,
}: {
  list: ReactNode;
  children: ReactNode;
  /** On a narrow screen, whether the detail replaces the list. */
  detailOpen: boolean;
  /** On a wide screen, whether the list is shown. */
  listOpen: boolean;
  onNarrow?: (narrow: boolean) => void;
  locale?: string;
  /** The list's share of the width, in percent, as saved with the View. */
  ratio?: number;
  /** The narrowest the list gets beside the detail, in pixels. */
  minListWidth?: number;
  /** Each new width while the divider moves; the View saves it once it settles. */
  onRatio?: (ratio: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const narrow = width < NARROW_WIDTH;
  const [preferredRatio, setPreferredRatio] = useState(() =>
    Number.isFinite(savedRatio) ? savedRatio : DEFAULT_RATIO,
  );

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = (value: number) => {
      // A retained view can be hidden while another tab is open.
      if (!value) return;
      setWidth(value);
      onNarrow?.(value < NARROW_WIDTH);
    };
    measure(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) =>
      measure(entry.contentRect.width),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onNarrow]);

  // Constrain only the displayed width. At the breakpoint the wider minimum
  // requested by CI and Issues takes precedence over the detail minimum.
  const min = narrow
    ? MIN_RATIO
    : Math.max(MIN_RATIO, (minListWidth / width) * 100);
  const max = narrow
    ? MAX_RATIO
    : Math.max(
        min,
        Math.min(
          MAX_RATIO,
          ((width - MIN_DETAIL_WIDTH - DIVIDER_WIDTH) / width) * 100,
        ),
      );
  const clamp = (value: number) => Math.min(max, Math.max(min, value));
  const ratio = clamp(preferredRatio);
  const change = (value: number) => {
    const next = clamp(value);
    if (next === ratio) return;
    setPreferredRatio(next);
    onRatio?.(next);
  };

  const showList = narrow ? !detailOpen : listOpen;
  const showDetail = narrow ? detailOpen : true;
  return (
    <div
      ref={root}
      className="reading-split group/split relative flex min-h-0 flex-1 overflow-hidden"
      data-narrow={narrow}
    >
      <aside
        className="reading-list relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background data-[wide=true]:flex-none [&[hidden]]:hidden"
        style={narrow ? undefined : { width: `${ratio}%` }}
        hidden={!showList}
        data-wide={!narrow}
      >
        {list}
      </aside>
      {showList && showDetail && (
        <div
          role="separator"
          aria-orientation="vertical"
          tabIndex={0}
          aria-valuemin={Math.round(min)}
          aria-valuemax={Math.round(max)}
          aria-valuenow={Math.round(ratio)}
          aria-label={translator(locale)("List width")}
          className="reading-divider relative w-px flex-none cursor-col-resize touch-none bg-border transition-colors before:absolute before:inset-y-0 before:-inset-x-[3px] before:z-[2] before:content-[''] hover:bg-primary/50 focus-visible:outline-2 focus-visible:outline-ring"
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const element = root.current;
            if (
              !element ||
              !event.currentTarget.hasPointerCapture(event.pointerId)
            )
              return;
            const bounds = element.getBoundingClientRect();
            change(((event.clientX - bounds.left) / bounds.width) * 100);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              change(ratio + (event.key === "ArrowLeft" ? -2 : 2));
            }
          }}
        />
      )}
      <section
        className="reading-detail relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden [&[hidden]]:hidden"
        hidden={!showDetail}
      >
        {children}
      </section>
    </div>
  );
}
