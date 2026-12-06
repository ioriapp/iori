import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";

export { invoke } from "@tauri-apps/api/core";
export { listen } from "@tauri-apps/api/event";
export { onBackButtonPress } from "@tauri-apps/api/app";

// Only the Windows plugin injects this capability before application scripts.
export const hasWindowChrome = "__IORI_WINDOW_CHROME__" in window;

/**
 * The Client addresses window events with `EventTarget::webview_window`,
 * which only a webview window listener receives; a `Window` listener does not.
 */
export function listenCurrentWindow<T>(
  event: string,
  fn: (event: { payload: T }) => void,
): Promise<() => void> {
  return getCurrentWebviewWindow().listen<T>(event, fn);
}

export const destroyCurrentWindow = () => getCurrentWindow().destroy();

/**
 * The close request is always held back; the window is destroyed only when
 * the handler allows it, so an unsaved edit can keep the window open.
 */
export function onCurrentWindowCloseRequested(
  handler: () => Promise<boolean> | boolean,
) {
  const current = getCurrentWindow();
  return current.onCloseRequested(async (event) => {
    event.preventDefault();
    if (await handler()) await current.destroy();
  });
}
