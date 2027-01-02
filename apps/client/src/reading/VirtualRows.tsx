import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type UIEvent,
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
  /**
   * The document the rows belong to. Another document starts at its own
   * `initialIndex`; within one, changing `wrap` keeps the first visible row.
   */
  documentKey?: string;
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
  /** Rows can be taller than `rowHeight` without wrapping, so they are measured too. */
  measured?: boolean;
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

/** The row at the top of the viewport, and how far it is scrolled past. */
type Place = { index: number; offsetInRow: number };

/** What the rows shown now leave for the ones that replace them. */
type Shown = {
  documentKey: string | undefined;
  place: () => Place | undefined;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
  /** The last scroll request applied; it is not applied again when wrapping changes. */
  request: number | undefined;
};

type RowsProps = Props & {
  scroller: RefObject<HTMLDivElement | null>;
  shown: RefObject<Shown | undefined>;
};

/**
 * Only the rows in view (and a few around them) are in the DOM. The scroll
 * element stays for the life of the list; only its rows are replaced when
 * they are laid out in another way or belong to another document.
 */
export function VirtualRows(props: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef<Shown>(undefined);
  const Rows =
    props.wrap || props.measured || props.scrollElement
      ? MeasuredRows
      : FixedRows;
  return (
    <div
      ref={scroller}
      className={cn(
        "reading-virtual group/virtual min-h-0 min-w-0 flex-1 overflow-auto [overflow-anchor:none] outline-none",
        props.scrollElement && "overflow-x-auto overflow-y-hidden",
        props.className,
      )}
      aria-label={props.label}
      role={props.role}
      data-iori-scroll={props.dataId}
      data-iori-row-count={props.count}
      tabIndex={0}
      onKeyDown={props.onKeyDown}
      onScroll={(event) => shown.current?.onScroll(event)}
    >
      <Rows
        key={JSON.stringify([Boolean(props.wrap), props.documentKey])}
        {...props}
        scroller={scroller}
        shown={shown}
      />
    </div>
  );
}

/**
 * Takes over from the rows shown before: where they were when they belong to
 * the same document, or nothing for a new one.
 */
function useTakeover({
  shown,
  scroller,
  documentKey,
  scrollElement,
}: RowsProps) {
  const [from] = useState(() => {
    const before = shown.current;
    if (!before) return {};
    if (before.documentKey !== documentKey) return { replaced: true };
    return {
      request: before.request,
      // An outer document keeps its own place.
      place: scrollElement ? undefined : before.place(),
    };
  });
  const request = useRef(from.request);
  // Applied by the rows before these. One applied by these rows may run again:
  // StrictMode repeats the first effects after stopping the scroll they began.
  const inherited = useRef(from.request);
  useLayoutEffect(() => {
    if (from.replaced && scroller.current) scroller.current.scrollLeft = 0;
  }, []);
  return {
    place: from.place,
    /** Whether `next` is for these rows to apply, not one the rows before did. */
    take(next: ScrollRequest | undefined): next is ScrollRequest {
      if (next && next.key === inherited.current) return false;
      inherited.current = undefined;
      request.current = next?.key;
      if (shown.current) shown.current.request = next?.key;
      return next !== undefined;
    },
    show(value: Pick<Shown, "place" | "onScroll">) {
      shown.current = { ...value, documentKey, request: request.current };
    },
  };
}

function useViewportHeight(scroller: () => HTMLElement | null) {
  const [height, setHeight] = useReducer(
    (_: number, value: number) => value,
    0,
  );
  useLayoutEffect(() => {
    const element = scroller();
    if (!element) return;
    setHeight(element.clientHeight);
    const observer = new ResizeObserver(() => setHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return height;
}

/**
 * The scroll element from the rows inside it. When both mount together, React
 * runs the rows' layout effects before it sets the outer ref.
 */
function useScroller({ scroller }: RowsProps) {
  const content = useRef<HTMLDivElement>(null);
  return {
    content,
    scrollerOf: () =>
      scroller.current ??
      (content.current?.parentElement as HTMLDivElement | null | undefined) ??
      null,
  };
}

/**
 * Fixed-height rows. Positions are computed directly; content taller than the
 * browser can scroll is mapped proportionally so the scrollbar spans the whole list.
 */
function FixedRows(props: RowsProps) {
  const {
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
    topPadding = 0,
    scroller,
  } = props;
  const { content, scrollerOf } = useScroller(props);
  const takeover = useTakeover(props);
  const height = useViewportHeight(scrollerOf);
  const [, render] = useReducer((value: number) => value + 1, 0);
  const safeTopPadding = Math.max(0, topPadding);
  const total = safeTopPadding + count * rowHeight;
  const spacer = Math.min(total, MAX_SCROLL_PX);
  const scale =
    total > spacer && spacer > height
      ? (total - height) / (spacer - height)
      : 1;
  const [opening] = useState(() => {
    const { place } = takeover;
    return place
      ? {
          index: place.index,
          top:
            safeTopPadding +
            place.index * rowHeight +
            Math.min(place.offsetInRow, rowHeight - 1),
        }
      : { index: initialIndex, top: initialIndex * rowHeight };
  });
  const logicalTop = useRef(opening.top);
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
      const element = scrollerOf();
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
    const element = scrollerOf();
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
  const initial = useRef<typeof opening | undefined>(opening);
  useLayoutEffect(() => {
    if (initial.current === undefined || count <= initial.current.index) return;
    place(initial.current.top);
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
    const element = scrollerOf();
    if (!element) return;
    const listener = (event: WheelEvent) => wheel.current?.(event);
    element.addEventListener("wheel", listener, { passive: scale === 1 });
    return () => element.removeEventListener("wheel", listener);
  }, [scale === 1]);

  useLayoutEffect(() => {
    if (!takeover.take(scrollRequest)) return;
    initial.current = undefined;
    const element = scrollerOf();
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

  const scrollTop = scroller.current?.scrollTop ?? 0;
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
  useLayoutEffect(() => {
    takeover.show({
      place: () => {
        const top =
          (initial.current?.top ?? logicalTop.current) - safeTopPadding;
        const index = Math.max(0, Math.floor(top / rowHeight));
        return { index, offsetInRow: top - index * rowHeight };
      },
      onScroll: (event) => {
        const element = event.currentTarget;
        // Hiding the list and showing it again reset scrollTop; that is not the user scrolling.
        if (height === 0 || element.clientHeight === 0) return;
        // Neither is a late notice of a place that is already shown, such as
        // after the rows before these were replaced.
        if (
          ownScroll.current === element.scrollTop ||
          element.scrollTop === Math.round(logicalTop.current / scale)
        ) {
          ownScroll.current = undefined;
          return;
        }
        ownScroll.current = undefined;
        initial.current = undefined;
        const next = element.scrollTop * scale;
        if (next !== logicalTop.current) onUserScroll?.();
        logicalTop.current = next;
        render();
      },
    });
  });
  return (
    <div
      ref={content}
      className="relative min-w-full"
      style={{ height: spacer }}
    >
      {rows}
    </div>
  );
}

/** Wrapped rows of different heights, measured as they are shown. */
function MeasuredRows(props: RowsProps) {
  const {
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
    topPadding = 0,
  } = props;
  const { content, scrollerOf } = useScroller(props);
  const takeover = useTakeover(props);
  const { place } = takeover;
  const safeTopPadding = Math.max(0, topPadding);
  const estimateHeight = (index: number) =>
    rowHeight + (estimateRowBefore?.(index) ?? 0);
  const virtual = useVirtualizer({
    count,
    getItemKey: rowKey,
    getScrollElement: () => scrollElement ?? scrollerOf(),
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
      : place
        ? safeTopPadding +
          place.index * rowHeight +
          Math.min(0, place.offsetInRow)
        : initialIndex > 0
          ? safeTopPadding + initialIndex * rowHeight
          : 0,
  });
  const prevTopPadding = useRef(safeTopPadding);
  useLayoutEffect(() => {
    const prev = prevTopPadding.current;
    if (prev === safeTopPadding) return;
    prevTopPadding.current = safeTopPadding;
    const element = scrollerOf();
    if (!scrollElement && element && element.scrollTop > 0) {
      element.scrollTop = adjustOffsetForTopPadding(
        element.scrollTop,
        prev,
        safeTopPadding,
      );
    }
  }, [safeTopPadding]);
  // The row kept in view is placed by its top first. How far it is scrolled
  // past is added once it and the rows above it are laid out as measured.
  const unplaced = useRef(place && place.index < count ? place : undefined);
  // Until then only the rows above it move the view. By default every tall row
  // measured at once does, each moving the view past the next one.
  if (!scrollElement)
    virtual.shouldAdjustScrollPositionOnItemSizeChange =
      unplaced.current &&
      ((item) => item.index < (unplaced.current?.index ?? 0));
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
  useLayoutEffect(() => {
    const target = unplaced.current;
    const item = target && items.find(({ index }) => index === target.index);
    if (
      !item ||
      !virtual.elementsCache.has(item.key) ||
      items.some(
        ({ key, size }) => (virtual.itemSizeCache.get(key) ?? size) !== size,
      )
    )
      return;
    unplaced.current = undefined;
    virtual.shouldAdjustScrollPositionOnItemSizeChange = undefined;
    const offset = item.start + Math.min(target.offsetInRow, item.size - 1);
    virtual.scrollToOffset(offset);
    // Rows measured before the scroll event arrives move from the new place.
    virtual.scrollOffset = offset;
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
  // Until the viewport is known, rows are read around the one kept in view.
  const unknown = place?.index ?? 0;
  const first = Math.max(0, (virtual.range?.startIndex ?? unknown) - OVERSCAN);
  const last = Math.min(
    count - 1,
    (virtual.range?.endIndex ?? unknown) + OVERSCAN,
  );
  useReadRange(first, last, count, onRange);
  useLayoutEffect(() => {
    if (!takeover.take(scrollRequest)) return;
    unplaced.current = undefined;
    virtual.scrollToIndex(scrollRequest.index, {
      align:
        scrollRequest.align === "nearest"
          ? "auto"
          : (scrollRequest.align ?? "auto"),
    });
  }, [scrollRequest?.key]);
  useLayoutEffect(() => {
    takeover.show({
      place: () => {
        if (unplaced.current) return unplaced.current;
        const element = scrollerOf();
        const offset = element?.clientHeight
          ? element.scrollTop
          : (virtual.scrollOffset ?? 0);
        const item = virtual.getVirtualItemForOffset(offset);
        return item && { index: item.index, offsetInRow: offset - item.start };
      },
      onScroll: (event) => {
        if (scrollElement || event.currentTarget.clientHeight === 0) return;
        const top = event.currentTarget.scrollTop;
        const item = items.find((value) => value.end > top);
        if (item) onPosition?.(item.index);
      },
    });
  });
  return (
    <div
      ref={content}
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
  );
}
