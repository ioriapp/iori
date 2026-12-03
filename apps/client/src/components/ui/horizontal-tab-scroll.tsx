import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { cn } from "cn";
import {
  overlayThumbMetrics,
  verticalWheelToHorizontalDelta,
  type OverlayThumbMetrics,
} from "../../lib/horizontal-wheel.ts";

const SCROLL_ACTIVE_MS = 600;

/** Scrolls a horizontal tab strip on vertical mouse-wheel input without consuming edge events. */
export function useHorizontalWheelScroll(ref: RefObject<HTMLElement | null>) {
  const attachedRef = useRef<HTMLElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (el === attachedRef.current) return;
    cleanupRef.current?.();
    cleanupRef.current = null;
    attachedRef.current = el;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      const delta = verticalWheelToHorizontalDelta(event, el.clientWidth);
      if (delta === 0 || el.scrollWidth <= el.clientWidth + 1) return;
      const next = Math.min(
        el.scrollWidth - el.clientWidth,
        Math.max(0, el.scrollLeft + delta),
      );
      if (Math.abs(next - el.scrollLeft) <= 0.5) return;
      el.scrollLeft = next;
      event.preventDefault();
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    cleanupRef.current = () => el.removeEventListener("wheel", onWheel);
  });

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      attachedRef.current = null;
    };
  }, []);
}

/** Zero-layout-height 3px overlay scrollbar for overflowing horizontal tab strips. */
export function HorizontalTabScrollbar({
  scrollRef,
}: {
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const [metrics, setMetrics] = useState<OverlayThumbMetrics | null>(null);
  const [scrolling, setScrolling] = useState(false);
  const [dragging, setDragging] = useState(false);

  const attachedRef = useRef<HTMLElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const hideTimerRef = useRef<number | undefined>(undefined);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startScrollLeft: number;
  } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el === attachedRef.current) return;
    cleanupRef.current?.();
    cleanupRef.current = null;
    attachedRef.current = el;
    if (!el) {
      setMetrics(null);
      return;
    }

    const update = () => {
      const next = overlayThumbMetrics(
        el.scrollLeft,
        el.clientWidth,
        el.scrollWidth,
      );
      setMetrics((prev) => {
        if (prev === next) return prev;
        if (
          prev &&
          next &&
          prev.left === next.left &&
          prev.width === next.width
        ) {
          return prev;
        }
        return next;
      });
    };

    const onScroll = () => {
      update();
      setScrolling(true);
      if (hideTimerRef.current !== undefined) {
        window.clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = undefined;
        setScrolling(false);
      }, SCROLL_ACTIVE_MS);
    };

    let resizeObserver: ResizeObserver | undefined;
    const syncResizeObserved = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      resizeObserver.observe(el);
      for (const child of el.children) {
        resizeObserver.observe(child);
      }
    };

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(update);
      syncResizeObserved();
    }

    const mutationObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(() => {
            syncResizeObserved();
            update();
          })
        : undefined;
    mutationObserver?.observe(el, { childList: true, subtree: true });

    el.addEventListener("scroll", onScroll, { passive: true });
    update();

    cleanupRef.current = () => {
      el.removeEventListener("scroll", onScroll);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
      if (hideTimerRef.current !== undefined) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = undefined;
      }
    };
  });

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      attachedRef.current = null;
    };
  }, []);

  if (!metrics) return null;

  const onThumbPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: el.scrollLeft,
    };
    setDragging(true);
  };

  const onThumbPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = scrollRef.current;
    if (!drag || !el || event.pointerId !== drag.pointerId) return;
    const currentMetrics = overlayThumbMetrics(
      0,
      el.clientWidth,
      el.scrollWidth,
    );
    if (!currentMetrics) return;
    const trackRange = el.clientWidth - currentMetrics.width;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (trackRange <= 0 || maxScroll <= 0) return;
    const deltaX = event.clientX - drag.startX;
    el.scrollLeft = Math.min(
      maxScroll,
      Math.max(0, drag.startScrollLeft + (deltaX * maxScroll) / trackRange),
    );
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  };

  return (
    <div
      aria-hidden="true"
      data-iori-part="tab-scrollbar"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-10 h-[3px] touch-none transition-opacity duration-150 select-none [@media(pointer:coarse)]:hidden",
        scrolling || dragging
          ? "opacity-100"
          : "opacity-0 group-hover/tab-strip:opacity-100",
      )}
    >
      <div
        className="pointer-events-auto absolute top-0 bottom-0 cursor-pointer rounded-full bg-(--scrollbar-thumb)"
        style={{
          left: `${metrics.left}px`,
          width: `${metrics.width}px`,
        }}
        onPointerDown={onThumbPointerDown}
        onPointerMove={onThumbPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      />
    </div>
  );
}
