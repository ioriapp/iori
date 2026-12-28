import {
  BROWSER_PREVIEW_FRAME_JPEG,
  BROWSER_PREVIEW_FRAME_JSON,
  type BrowserPreviewOpenResponse,
  type BrowserPreviewOpenStream,
  decodeBrowserPreviewJpegFrame,
  parseBrowserPreviewServerMessage,
} from "@iori/protocol";
import type {
  BrowserPreviewOpenResult,
  BrowserPreviewStreamHandlers,
} from "./native.ts";
import { onBackButtonPress } from "@tauri-apps/api/app";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";

export { invoke, invoke as invokeWebSetup };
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

export async function openBrowserPreviewStream(
  hostKey: string,
  request: BrowserPreviewOpenStream,
  handlers: BrowserPreviewStreamHandlers,
): Promise<BrowserPreviewOpenResult> {
  const decoder = new TextDecoder();
  const channel = new Channel<ArrayBuffer | Uint8Array>((data) => {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const payload = bytes.subarray(1);
    switch (bytes[0]) {
      case BROWSER_PREVIEW_FRAME_JSON: {
        const message = parseBrowserPreviewServerMessage(
          JSON.parse(decoder.decode(payload)),
        );
        if (message) handlers.onMessage(message);
        break;
      }
      case BROWSER_PREVIEW_FRAME_JPEG:
        handlers.onFrame(decodeBrowserPreviewJpegFrame(payload));
        break;
      case 3:
        handlers.onClosed(decoder.decode(payload) || undefined);
        break;
    }
  });
  const { response, streamId } = await invoke<{
    response: BrowserPreviewOpenResponse;
    streamId: string;
  }>("browser_preview_open", { hostKey, request, channel });
  if (!response.ok) return response;
  return {
    ...response,
    send: (message) =>
      invoke<void>("browser_preview_send", { streamId, message }),
    close: () => invoke<void>("browser_preview_close", { streamId }),
  };
}
