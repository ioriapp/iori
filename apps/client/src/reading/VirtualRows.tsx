import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "cn";

// Taller content is mapped onto this many pixels so every WebView can scroll it.
const MAX_SCROLL_PX = 8_000_000;
const OVERSCAN = 8;

type ReadRange = (
  first: number,
  last: number,
  visibleFirst: number,
  visibleLast: number,
) => void;

/** Read farther ahead than the DOM, biased towards recent movement. */
export function useReadRange(
  first: number,
  last: number,
  count: number,
  onRange?: ReadRange,
) {
  const previous = useRef({ first, time: 0, lead: 0 });
  useEffect(() => {
    if (!onRange || first > last || !count) return;
    const now = performance.now();
    const before = previous.current;
    const view = last - first + 1;
    const distance = first - before.first;
    // Project movement over several frames. Limit jumps to a few viewports.
    const lead = distance
      ? Math.sign(distance) *
        Math.min(
          view * 4,
          Math.ceil(
            (Math.abs(distance) * 100) / Math.max(1, now - before.time),
          ),
        )
      : before.lead;
    if (distance || !before.time) previous.current = { first, time: now, lead };
    onRange(
      Math.max(0, first - view + Math.min(0, lead)),
      Math.min(count - 1, last + view + Math.max(0, lead)),
      first,
      last,
    );
  }, [first, last, count, onRange]);
}

export type ScrollRequest = {
  index: number;
  align?: "start" | "center" | "nearest";
  /** Changes for every request so the same index can be requested again. */
  key: number;
  offsetInRow?: number;
};

export type ScrollAnchor = {
  index: number;
  offsetInRow: number;
  logicalTop: number;
};

export type SharedRows = Pick<
  ReturnType<typeof useVirtualizer>,
  "measurementsCache" | "getVirtualItemForOffset"
>;
type Props = {
  onRowsLayout?: (rows: SharedRows) => void;
  /** An outer document can own vertical scrolling while the rows scroll horizontally. */
  scrollElement?: HTMLElement;
  scrollMargin?: number;
  count: number;
  /** Keep native selection endpoints mounted outside the visible window. */
  retained?: number[];
  rowHeight: number;
  estimateRowBefore?: (index: number) => number;
  rowKey?: (index: number) => string | number;
  renderRow: (index: number) => ReactNode;
  onRange?: (
    first: number,
    last: number,
    visibleFirst?: number,
    visibleLast?: number,
  ) => void;
  onPosition?: (index: number) => void;
  scrollRequest?: ScrollRequest;
  scrollAnchorRef?: React.RefObject<(() => ScrollAnchor) | undefined>;
  onUserScroll?: () => void;
  initialIndex?: number;
  className?: string;
  label?: string;
  dataId?: string;
  role?: string;
  /** Rows wrap and are measured; otherwise every row has `rowHeight`. */
  wrap?: boolean;
  /** Extra scrollable space reserved above the first row (e.g. for an overlay find bar). */
  topPadding?: number;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
};

function adjustOffsetForTopPadding(
  offset: number,
  prevPadding: number,
  nextPadding: number,
): number {
  const prev = Math.max(0, prevPadding);
  const next = Math.max(0, nextPadding);
  if (offset <= 0 || prev === next) return Math.max(0, offset);
  return Math.max(0, offset + (next - prev));
}

const RowContent = memo(function RowContent({
  index,
  renderRow,
}: {
  index: number;
  renderRow: Props["renderRow"];
}) {
  return renderRow(index);
});

/** Only the rows in view (and a few around them) are in the DOM. */
export function VirtualRows(props: Props) {
  return props.wrap || props.scrollElement ? (
    <MeasuredRows {...props} />
  ) : (
    <FixedRows {...props} />
  );
}

function useViewportHeight(ref: React.RefObject<HTMLDivElement | null>) {
  const [height, setHeight] = useReducer(
    (_: number, value: number) => value,
    0,
  );
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setHeight(element.clientHeight);
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return height;
}

/**
 * Fixed-height rows. Positions are computed directly; content taller than the
 * browser can scroll is mapped proportionally so the scrollbar spans the whole list.
 */
function FixedRows({
  count,
  retained = [],
  rowHeight,
  rowKey,
  renderRow,
  onRange,
  onPosition,
  scrollRequest,
  scrollAnchorRef,
  onUserScroll,
  initialIndex = 0,
  className = "",
  label,
  dataId,
  role,
  topPadding = 0,
  onKeyDown,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const height = useViewportHeight(ref);
  const [, render] = useReducer((value: number) => value + 1, 0);
  const safeTopPadding = Math.max(0, topPadding);
  const total = safeTopPadding + count * rowHeight;
  const spacer = Math.min(total, MAX_SCROLL_PX);
  const scale =
    total > spacer && spacer > height
      ? (total - height) / (spacer - height)
      : 1;
  const logicalTop = useRef(initialIndex * rowHeight);
  const ownScroll = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!scrollAnchorRef) return;
    scrollAnchorRef.current = () => {
      const top = Math.max(0, logicalTop.current - safeTopPadding);
      const index = Math.max(
        0,
        Math.min(count - 1, Math.floor(top / rowHeight)),
      );
      // Offset relative to the start-aligned row (including reserved top padding).
      return {
        index,
        offsetInRow: Math.max(0, top - index * rowHeight),
        logicalTop: logicalTop.current,
      };
    };
    return () => {
      scrollAnchorRef.current = undefined;
    };
  }, [scrollAnchorRef, count, rowHeight, safeTopPadding]);

  const place = useCallback(
    (top: number) => {
      const element = ref.current;
      const maximum = Math.max(0, total - (element?.clientHeight ?? 0));
      logicalTop.current = Math.max(0, Math.min(maximum, top));
      if (element) {
        const scrollTop = Math.round(logicalTop.current / scale);
        if (element.scrollTop !== scrollTop) {
          ownScroll.current = scrollTop;
          element.scrollTop = scrollTop;
        }
      }
      render();
    },
    [scale, total],
  );

  useLayoutEffect(() => {
    const element = ref.current;
    if (
      !scrollAnchorRef ||
      height <= 0 ||
      !element ||
      element.clientHeight <= 0
    )
      return;
    const maximum = Math.max(0, total - element.clientHeight);
    if (
      logicalTop.current > maximum ||
      element.scrollTop !== Math.round(logicalTop.current / scale)
    )
      place(logicalTop.current);
  }, [scale, total, height]);

  // A hidden list cannot scroll; its place is applied again when it is shown.
  useLayoutEffect(() => {
    if (height > 0) place(logicalTop.current);
  }, [height > 0]);

  // The saved position is applied once the list is long enough to contain it.
  const initial = useRef<number | undefined>(initialIndex);
  useLayoutEffect(() => {
    if (initial.current === undefined || count <= initial.current) return;
    place(initial.current * rowHeight);
    initial.current = undefined;
  }, [count]);

  const prevTopPadding = useRef(safeTopPadding);
  useLayoutEffect(() => {
    const prev = prevTopPadding.current;
    if (prev === safeTopPadding) return;
    prevTopPadding.current = safeTopPadding;
    initial.current = undefined;
    if (logicalTop.current > 0) {
      place(
        adjustOffsetForTopPadding(logicalTop.current, prev, safeTopPadding),
      );
    }
  }, [safeTopPadding, place]);

  const wheel = useRef<(event: WheelEvent) => void>(undefined);
  wheel.current = (event) => {
    // In mapped mode a wheel step moves the content by its own distance, not the scaled one.
    if (event.ctrlKey || event.deltaY === 0) return;
    onUserScroll?.();
    if (scale === 1) return;
    event.preventDefault();
    const step =
      event.deltaMode === 1
        ? event.deltaY * rowHeight
        : event.deltaMode === 2
          ? event.deltaY * height
          : event.deltaY;
    initial.current = undefined;
    place(logicalTop.current + step);
  };
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const listener = (event: WheelEvent) => wheel.current?.(event);
    element.addEventListener("wheel", listener, { passive: scale === 1 });
    return () => element.removeEventListener("wheel", listener);
  }, [scale === 1]);

  useLayoutEffect(() => {
    if (!scrollRequest) return;
    initial.current = undefined;
    const element = ref.current;
    const view = element?.clientHeight ?? 0;
    const rowTop = safeTopPadding + scrollRequest.index * rowHeight;
    const align = scrollRequest.align ?? "nearest";
    if (align === "start")
      place(rowTop - safeTopPadding + (scrollRequest.offsetInRow ?? 0));
    else if (align === "center")
      place(
        rowTop -
          safeTopPadding -
          (Math.max(rowHeight, view - safeTopPadding) - rowHeight) / 2,
      );
    else if (rowTop < logicalTop.current + safeTopPadding)
      place(rowTop - safeTopPadding);
    else if (rowTop + rowHeight > logicalTop.current + view) {
      const minVisibleTop = rowTop - safeTopPadding;
      const bottomAlignedTop = rowTop + rowHeight - view;
      place(
        view < safeTopPadding + rowHeight ? minVisibleTop : bottomAlignedTop,
      );
    }
  }, [scrollRequest?.key]);

  const first = Math.max(
    0,
    Math.floor((logicalTop.current - safeTopPadding) / rowHeight) - OVERSCAN,
  );
  const last = Math.min(
    count - 1,
    Math.ceil((logicalTop.current + height - safeTopPadding) / rowHeight) +
      OVERSCAN,
  );
  const visible = Math.max(
    0,
    Math.min(
      count - 1,
      Math.floor((logicalTop.current - safeTopPadding) / rowHeight),
    ),
  );
  useReadRange(first, last, count, onRange);
  const reportTop = useEffectEvent((index: number) => onPosition?.(index));
  useEffect(() => {
    if (count > 0) reportTop(visible);
  }, [visible, count]);

  const scrollTop = ref.current?.scrollTop ?? 0;
  const rows: ReactNode[] = [];
  const indices = new Set(retained);
  for (let index = first; index <= last; index += 1) indices.add(index);
  for (const index of [...indices].sort((a, b) => a - b))
    rows.push(
      <div
        key={rowKey?.(index) ?? index}
        className="reading-virtual-row absolute left-0 w-max min-w-full"
        data-index={index}
        style={{
          top:
            scrollTop + safeTopPadding + index * rowHeight - logicalTop.current,
          height: rowHeight,
        }}
      >
        <RowContent index={index} renderRow={renderRow} />
      </div>,
    );
  return (
    <div
      ref={ref}
      className={cn(
        "reading-virtual group/virtual min-h-0 min-w-0 flex-1 overflow-auto [overflow-anchor:none] outline-none",
        className,
      )}
      aria-label={label}
      role={role}
      data-iori-scroll={dataId}
      data-iori-row-count={count}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(event) => {
        const element = event.currentTarget;
        // Hiding the list and showing it again reset scrollTop; that is not the user scrolling.
        if (height === 0 || element.clientHeight === 0) return;
        if (ownScroll.current === element.scrollTop) {
          ownScroll.current = undefined;
          return;
        }
        ownScroll.current = undefined;
        initial.current = undefined;
        const next = element.scrollTop * scale;
        if (next !== logicalTop.current) onUserScroll?.();
        logicalTop.current = next;
        render();
      }}
    >
      <div className="relative min-w-full" style={{ height: spacer }}>
        {rows}
      </div>
    </div>
  );
}

/** Wrapped rows of different heights, measured as they are shown. */
function MeasuredRows({
  onRowsLayout,
  scrollElement,
  scrollMargin = 0,
  count,
  retained = [],
  rowHeight,
  estimateRowBefore,
  rowKey,
  renderRow,
  onRange,
  onPosition,
  scrollRequest,
  initialIndex = 0,
  className = "",
  label,
  dataId,
  role,
  topPadding = 0,
  onKeyDown,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const safeTopPadding = Math.max(0, topPadding);
  const estimateHeight = (index: number) =>
    rowHeight + (estimateRowBefore?.(index) ?? 0);
  const virtual = useVirtualizer({
    count,
    getItemKey: rowKey,
    getScrollElement: () => scrollElement ?? ref.current,
    scrollMargin,
    estimateSize: estimateHeight,
    overscan: OVERSCAN,
    paddingStart: safeTopPadding,
    scrollPaddingStart: safeTopPadding,
    rangeExtractor: (range) =>
      [...new Set([...defaultRangeExtractor(range), ...retained])].sort(
        (a, b) => a - b,
      ),
    initialOffset: scrollElement
      ? () => scrollElement.scrollTop
      : initialIndex > 0
        ? safeTopPadding + initialIndex * rowHeight
        : 0,
  });
  const prevTopPadding = useRef(safeTopPadding);
  useLayoutEffect(() => {
    const prev = prevTopPadding.current;
    if (prev === safeTopPadding) return;
    prevTopPadding.current = safeTopPadding;
    const element = ref.current;
    if (!scrollElement && element && element.scrollTop > 0) {
      element.scrollTop = adjustOffsetForTopPadding(
        element.scrollTop,
        prev,
        safeTopPadding,
      );
    }
  }, [safeTopPadding]);
  // A neighbouring diff shares the scroll element, but the outer file
  // virtualizer already compensates for changes to that file's height.
  if (scrollElement)
    virtual.shouldAdjustScrollPositionOnItemSizeChange = (
      item,
      _,
      instance,
    ) => {
      const top = instance.scrollOffset ?? 0;
      return item.end <= top && top < scrollMargin + instance.getTotalSize();
    };
  const items = virtual.getVirtualItems();
  useLayoutEffect(() => {
    onRowsLayout?.(virtual);
  });
  const top = virtual.range?.startIndex;
  useEffect(() => {
    if (!scrollElement || top === undefined) return;
    const offset = virtual.scrollOffset ?? 0;
    if (
      offset >= scrollMargin &&
      offset < scrollMargin + virtual.getTotalSize()
    )
      onPosition?.(top);
  }, [top, scrollElement, scrollMargin, virtual, onPosition]);
  const first = Math.max(0, (virtual.range?.startIndex ?? 0) - OVERSCAN);
  const last = Math.min(count - 1, (virtual.range?.endIndex ?? 0) + OVERSCAN);
  useReadRange(first, last, count, onRange);
  useEffect(() => {
    if (scrollRequest)
      virtual.scrollToIndex(scrollRequest.index, {
        align:
          scrollRequest.align === "nearest"
            ? "auto"
            : (scrollRequest.align ?? "auto"),
      });
  }, [scrollRequest?.key]);
  return (
    <div
      ref={ref}
      className={cn(
        "reading-virtual group/virtual min-h-0 min-w-0 flex-1 overflow-auto [overflow-anchor:none] outline-none",
        scrollElement && "overflow-x-auto overflow-y-hidden",
        className,
      )}
      aria-label={label}
      role={role}
      data-iori-scroll={dataId}
      data-iori-row-count={count}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onScroll={(event) => {
        if (scrollElement || event.currentTarget.clientHeight === 0) return;
        const top = event.currentTarget.scrollTop;
        const item = items.find((value) => value.end > top);
        if (item) onPosition?.(item.index);
      }}
    >
      <div
        className="relative min-w-full"
        style={{ height: virtual.getTotalSize() }}
      >
        {items.map((item) => (
          <div
            key={item.key}
            data-index={item.index}
            ref={virtual.measureElement}
            className="reading-virtual-row absolute left-0 w-full min-w-full"
            style={{
              top: item.start - scrollMargin,
              minHeight: estimateHeight(item.index),
            }}
          >
            <RowContent index={item.index} renderRow={renderRow} />
          </div>
        ))}
      </div>
    </div>
  );
}
