export function usesShortScreen(isWebRuntime: boolean, userAgent: string) {
  return isWebRuntime || userAgent.includes("Android");
}

export function isMobileViewport({
  width,
  height,
  allowShortScreen,
  previousWidth,
  wasMobile,
  editing,
}: {
  width: number;
  height: number;
  allowShortScreen: boolean;
  previousWidth?: number;
  wasMobile?: boolean;
  editing?: boolean;
}) {
  if (width < 768) return true;
  if (!allowShortScreen || height >= 500) return false;
  // Opening the keyboard can shorten a tablet without changing its width.
  return !(editing && width === previousWidth && wasMobile === false);
}
