import type { PendingFocusRequest } from "./types.ts";

/** Arrow navigation uses a synthetic click; keyboard activation is trusted. */
export function tabActivationTakesFocus(
  trusted: boolean,
  pointerType: string,
): boolean {
  return trusted && pointerType !== "touch";
}

export function selectedTabFocus(
  tabId: string,
  terminal: boolean,
  allowFocus: boolean,
  mobile: boolean,
): string | undefined {
  return terminal && allowFocus && !mobile ? tabId : undefined;
}

export function isCurrentFocusRequest(
  request: PendingFocusRequest | undefined,
  scope: string,
  activeTabId: string,
): boolean {
  return request?.scope === scope && request.tabId === activeTabId;
}

export function canTakeDockFocus({
  protectedInput,
  unchanged,
  insideTarget,
  previousHidden,
  bodyFocused,
}: {
  protectedInput: boolean;
  unchanged: boolean;
  insideTarget: boolean;
  previousHidden: boolean;
  bodyFocused: boolean;
}): boolean {
  return (
    !protectedInput &&
    (unchanged || insideTarget || (bodyFocused && previousHidden))
  );
}
