import { onBackButtonPress } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";

export { invoke };
export { listen } from "@tauri-apps/api/event";

export const isWebRuntime: boolean = false;
export const isProductWeb: boolean = false;

export async function onBack(handler: () => boolean): Promise<() => void> {
  let disposed = false;
  let listener: Awaited<ReturnType<typeof onBackButtonPress>> | undefined;
  const register = async () => {
    listener = await onBackButtonPress(() => {
      if (handler()) return;
      // Remove our listener before forwarding to Android's normal back handling.
      void (async () => {
        try {
          await listener?.unregister();
          listener = undefined;
          await invoke<void>("native_back_default");
        } finally {
          // The next back press is handled here again, also after a failure.
          if (!disposed && !listener) await register();
        }
      })();
    });
    if (disposed) await listener.unregister();
  };
  await register();
  return () => {
    disposed = true;
    void listener?.unregister();
  };
}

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
