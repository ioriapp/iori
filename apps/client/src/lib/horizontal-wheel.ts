export type WheelLike = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey?: boolean;
};

const LINE_DELTA_PX = 24;

/** Converts vertical mouse-wheel input into a horizontal pixel delta. */
export function verticalWheelToHorizontalDelta(
  event: WheelLike,
  viewportWidth: number,
): number {
  if (event.ctrlKey) return 0;
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return 0;
  const multiplier =
    event.deltaMode === 1
      ? LINE_DELTA_PX
      : event.deltaMode === 2
        ? Math.max(viewportWidth, 1)
        : 1;
  return event.deltaY * multiplier;
}

export type OverlayThumbMetrics = {
  left: number;
  width: number;
};

/** Computes position and width of the horizontal overlay scrollbar thumb. */
export function overlayThumbMetrics(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
  minThumbWidth = 24,
): OverlayThumbMetrics | null {
  if (clientWidth <= 0 || scrollWidth <= clientWidth + 1) return null;
  const width = Math.min(
    clientWidth,
    Math.max(
      minThumbWidth,
      Math.round(clientWidth * (clientWidth / scrollWidth)),
    ),
  );
  const maxScroll = scrollWidth - clientWidth;
  const progress = Math.min(1, Math.max(0, scrollLeft / maxScroll));
  const left = Math.round((clientWidth - width) * progress);
  return { left, width };
}
