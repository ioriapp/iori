import {
  type BrowserPreviewOpenResponse,
  type BrowserPreviewOpenStream,
  decodeBrowserPreviewJpegFrame,
  parseBrowserPreviewServerMessage,
} from "@iori/protocol";
import type {
  ExternalEditor,
  ExternalEditorOpenRequest,
  BrowserPreviewOpenResult,
  BrowserPreviewStreamHandlers,
} from "./native.ts";
import release from "../../../release-version.json" with { type: "json" };
import { translator } from "./i18n.ts";
import { readWebClipboard } from "./terminal/terminal-clipboard.ts";
import {
  blockWebSession,
  currentWebBrowserId,
  getWebSession,
  onWebSessionProblem,
  webSessionProblem,
} from "./web-session.ts";
import { randomUuid } from "./random-uuid.ts";
import { timeStartupRequest } from "./startup-timing.ts";
import {
  readWebNotification,
  registerWebWorker,
  webNotifications,
  webPush,
} from "./web-push.ts";

declare const __IORI_WEB_BUILD__: boolean;
declare const __IORI_WEB_BRIDGE_URL__: string;

export const isWebRuntime: boolean = true;
export const isProductWeb = __IORI_WEB_BUILD__;
export const hasWindowChrome = false;

type Receiver = (event: { payload: unknown }) => void;
const listeners = new Map<string, Set<Receiver>>();
let nextId = 0;
const fileSaves = new Map<string, FileSystemWritableFileStream>();
declare global {
  interface Window {
    __ioriExternalEditorsTest?: {
      list?: () => ExternalEditor[] | Promise<ExternalEditor[]>;
      open?: (request: ExternalEditorOpenRequest) => void | Promise<void>;
    };
    showSaveFilePicker: (options: {
      suggestedName: string;
    }) => Promise<FileSystemFileHandle>;
  }
}
let bridge: ReturnType<typeof openBridge> | undefined;
let checkingSession: Promise<boolean> | undefined;
let receivedHello = false;

if (isProductWeb) {
  onWebSessionProblem(() => {
    webNotifications.cancel();
    bridge?.disconnect();
  });
  // Run before App's focus/visibility listeners can start a Host connection.
  // Either event can arrive first, and each return needs only one check.
  const resume = () => {
    if (document.visibilityState === "visible") bridge?.resume();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") bridge?.suspend();
    else resume();
  });
  window.addEventListener("focus", resume);
}

function deliverNotification() {
  if (document.visibilityState !== "hidden" && webNotifications.pending())
    deliver("native://notification-pending", undefined);
}
function queueNotification(target: unknown, id?: unknown) {
  webNotifications.queue(target, id);
  deliverNotification();
}
document.addEventListener("visibilitychange", deliverNotification);
if (window.isSecureContext && navigator.serviceWorker)
  navigator.serviceWorker.addEventListener("message", ({ data }) => {
    if (isProductWeb && webSessionProblem()) return;
    if (data?.type === "iori:notification-prepare")
      webNotifications.prepare(data.target, data.id);
    if (
      data?.type === "iori:notification-cancel" &&
      typeof data.id === "string"
    )
      webNotifications.cancel(data.id);
    if (data?.type === "iori:notification-click")
      queueNotification(data.target, data.id);
    if (
      isProductWeb &&
      data?.type === "iori:push-subscription-change" &&
      currentWebBrowserId()
    )
      void webPush.run({ kind: "check" });
  });
if (isProductWeb) {
  const target = readWebNotification();
  if (target) queueNotification(target);
  if (window.isSecureContext && navigator.serviceWorker)
    void registerWebWorker().catch(() => undefined);
} else {
  window.addEventListener("iori:notification-click", (event) => {
    queueNotification((event as CustomEvent<unknown>).detail);
  });
}

function deliver(event: string, payload: unknown) {
  for (const fn of [...(listeners.get(event) ?? [])]) fn({ payload });
}

// A restart can make the first session check fail too. Share the check while
// it is running, but verify the current registration when reconnecting later.
function checkSession() {
  return (checkingSession ??= getWebSession()
    .then(
      (session) =>
        session.authenticated && !!session.browserId && !webSessionProblem(),
    )
    .catch(() => false)
    .finally(() => {
      checkingSession = undefined;
    }));
}

// The product build supplies a fixed path. Only development can inject a
// separate WebSocket URL, including the per-test URL from the E2E server.
function bridgeUrl() {
  const url = __IORI_WEB_BRIDGE_URL__;
  if (!isProductWeb && !url.startsWith("/")) return url;
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}${url}`;
}

function bridgeError(opened: boolean) {
  if (!isProductWeb)
    return new Error(
      opened
        ? "開発用bridgeから切断されました。ページを再読み込みしてください。"
        : "開発用bridgeに接続できませんでした。bridgeを再起動してください。",
    );
  const t = translator(document.documentElement.lang || navigator.language);
  return new Error(
    t(
      opened
        ? "Disconnected from iori-web."
        : "Could not connect to iori-web. Check your connection and try again.",
    ),
  );
}

function openBridge() {
  const ws = new WebSocket(bridgeUrl());
  ws.binaryType = "arraybuffer";
  const connections = new Map<string, string>();
  const previews = new Map<number, BrowserPreviewStreamHandlers>();
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  let opened = false;
  let suspended = document.visibilityState === "hidden";
  let released = false;
  let probe:
    | {
        id: number;
        timer: number;
        response: Promise<void>;
        resolve: () => void;
      }
    | undefined;
  let rejectOpening: (error: Error) => void;

  function clearProbe() {
    if (probe) {
      clearTimeout(probe.timer);
      probe.resolve();
    }
    probe = undefined;
  }

  function resume() {
    if (!suspended) return;
    suspended = false;
    if ((released && !connections.size) || ws.readyState >= WebSocket.CLOSING)
      return disconnect();
    released = false;
    clearProbe();
    if (!opened || ws.readyState !== WebSocket.OPEN) return;
    const id = ++nextId;
    let resolve!: () => void;
    const response = new Promise<void>((done) => {
      resolve = done;
    });
    probe = {
      id,
      response,
      resolve,
      timer: window.setTimeout(disconnect, 5000),
    };
    ws.send(JSON.stringify({ type: "ping", id }));
  }

  function disconnect() {
    if (bridge?.ws !== ws) return;
    bridge = undefined;
    clearProbe();
    ws.close();
    const error = bridgeError(opened);
    rejectOpening(error);
    for (const call of pending.values()) call.reject(error);
    pending.clear();
    // A WebSocket close carries no HTTP status. Check the cookie even when
    // there are no Hosts to reconnect, and before opening another socket.
    if (isProductWeb && !webSessionProblem()) {
      if (opened) webNotifications.deferLookup();
      void checkSession();
    }
    for (const handlers of previews.values())
      handlers.onClosed("bridge_disconnected");
    previews.clear();
    for (const connectionId of connections.keys())
      deliver("native://disconnected", {
        connectionId,
        reason: "bridge_disconnected",
      });
    connections.clear();
  }

  const ready = new Promise<void>((resolve, reject) => {
    rejectOpening = reject;
    if (!isProductWeb)
      ws.addEventListener("open", () => {
        opened = true;
        resolve();
      });
    ws.addEventListener("error", disconnect);
    ws.addEventListener("close", disconnect);
    ws.addEventListener("message", ({ data }) => {
      if (bridge?.ws !== ws) return;
      if (data instanceof ArrayBuffer) {
        if (!opened || data.byteLength < 4) return;
        const streamId = new DataView(data).getUint32(0);
        previews
          .get(streamId)
          ?.onFrame(decodeBrowserPreviewJpegFrame(new Uint8Array(data, 4)));
        return;
      }
      const message = JSON.parse(String(data)) as {
        type?: string;
        version?: string;
        protocolVersion?: number;
        id?: number;
        event?: string;
        payload?: {
          connectionId?: string;
          streamId?: number;
          json?: string;
          reason?: string | null;
        };
        result?: unknown;
        error?: string;
      };
      if (isProductWeb && message.type === "hello") {
        if (opened) return;
        if (
          message.version !== release.version ||
          message.protocolVersion !== 1
        ) {
          blockWebSession("outdated");
          return;
        }
        opened = true;
        resolve();
        if (receivedHello) deliver("native://web-reconnected", undefined);
        receivedHello = true;
        deliverNotification();
        return;
      }
      if (isProductWeb && message.type === "pong") {
        if (probe && message.id === probe.id) {
          clearProbe();
          deliverNotification();
        }
        return;
      }
      if (!opened) return;
      if (message.event) {
        const streamId = message.payload?.streamId;
        if (typeof streamId === "number") {
          const handlers = previews.get(streamId);
          if (message.event === "browserPreviewClosed") {
            previews.delete(streamId);
            handlers?.onClosed(message.payload?.reason ?? undefined);
            return;
          }
          if (
            message.event === "browserPreviewMessage" &&
            message.payload?.json
          ) {
            const control = parseBrowserPreviewServerMessage(
              JSON.parse(message.payload.json),
            );
            if (control) handlers?.onMessage(control);
            return;
          }
        }
        if (
          message.event === "native://disconnected" &&
          message.payload?.connectionId
        )
          connections.delete(message.payload.connectionId);
        deliver(message.event, message.payload);
      } else if (message.id !== undefined) {
        const call = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) call?.reject(new Error(message.error));
        else call?.resolve(message.result);
      }
    });
  });
  return {
    ws,
    resume,
    release(connectionId: string) {
      connections.delete(connectionId);
      if (suspended && document.documentElement.dataset.ioriMobile === "true")
        released = true;
    },
    suspend() {
      suspended = true;
      clearProbe();
    },
    get probing() {
      return probe?.response;
    },
    get available() {
      return opened && !probe && !suspended;
    },
    ready: timeStartupRequest("web.hello", ready),
    disconnect,
    pending,
    connections,
    previews,
  };
}

// The development bridge may provide setup fixtures. Never send setup requests to iori-web.
export async function invokeWebSetup<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  if (isProductWeb) throw new Error("unsupported");
  return invoke<T>(command, args);
}

export async function invoke<T>(
  command: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  if (
    command === "native_external_editors_list" ||
    command === "native_external_editor_open"
  ) {
    if (isProductWeb)
      throw new Error(
        JSON.stringify({ code: "unsupported", message: "unsupported" }),
      );
    const hook = window.__ioriExternalEditorsTest;
    if (command === "native_external_editors_list")
      return ((await hook?.list?.()) ?? []) as T;
    await hook?.open?.(args.request as ExternalEditorOpenRequest);
    return undefined as T;
  }
  if (command === "native_file_save_begin") {
    try {
      const target = await window.showSaveFilePicker({
        suggestedName: String(args.name),
      });
      const stream = await target.createWritable();
      const id = randomUuid();
      fileSaves.set(id, stream);
      return id as T;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        return null as T;
      throw error;
    }
  }
  if (command === "native_file_save_write") {
    const stream = fileSaves.get(String(args.id));
    if (!stream) throw new Error("Save closed");
    await stream.write(
      Uint8Array.from(atob(String(args.data)), (value) => value.charCodeAt(0)),
    );
    return undefined as T;
  }
  if (
    command === "native_file_save_finish" ||
    command === "native_file_save_cancel"
  ) {
    const id = String(args.id),
      stream = fileSaves.get(id);
    fileSaves.delete(id);
    if (stream) {
      if (command === "native_file_save_finish") await stream.close();
      else await stream.abort();
    }
    return undefined as T;
  }
  // Clipboard access belongs to the browser device.
  if (command === "native_clipboard_content")
    return (await readWebClipboard(window.isSecureContext, navigator)) as T;
  if (command === "native_clipboard_read")
    return (await navigator.clipboard.readText()) as T;
  if (command === "native_clipboard_write") {
    await navigator.clipboard.writeText(String(args.text));
    return undefined as T;
  }
  if (command === "native_open_url") {
    const url = new URL(String(args.url));
    if (!["https:", "http:", "mailto:"].includes(url.protocol))
      throw new Error("unsupported link");
    window.open(url.href, "_blank", "noopener,noreferrer");
    return undefined as T;
  }
  if (!isProductWeb && command === "native_reveal_in_file_manager") {
    const { path } = args;
    if (
      typeof path !== "string" ||
      path.includes("\0") ||
      path.startsWith("//") ||
      path.startsWith("\\\\") ||
      !(path.startsWith("/") || /^[a-z]:[/\\]/i.test(path))
    )
      throw new Error("Expected an absolute local path");
    window.dispatchEvent(
      new CustomEvent("iori:reveal-in-file-manager", {
        detail: { path, openDirectory: Boolean(args.openDirectory) },
      }),
    );
    return undefined as T;
  }
  // The browser has no second window. It never offers a pop-out,
  // and refuses one rather than hiding a View in a window that cannot open.
  if (command === "native_popout_open")
    throw new Error("Pop-out windows are not available in the browser");
  if (command === "native_popout_focus") return false as T;
  if (command === "native_popout_get_payload") return null as T;
  if (command === "native_popout_close" || command === "native_popout_emit")
    return undefined as T;
  if (!isProductWeb && command === "native_notification_request_permission")
    return "granted" as T;
  if (!isProductWeb && command === "native_notify") {
    // E2E observes the request at the same boundary as OS delivery. No browser
    // notification is presented or claimed as native acceptance.
    window.dispatchEvent(
      new CustomEvent("iori:notification-request", {
        detail: args.notification,
      }),
    );
    return undefined as T;
  }
  if (
    command === "native_background_connection" ||
    command === "native_clear_repeated_output" ||
    command === "native_client_options"
  )
    return undefined as T;
  if (command === "native_take_notifications")
    return (
      document.visibilityState === "hidden" ||
      (isProductWeb && bridge && !bridge.available)
        ? []
        : webNotifications.take()
    ) as T;
  // Presence is refreshed on reconnect. Hiding a tab must not open a socket.
  if (
    command === "native_web_presence" &&
    bridge?.ws.readyState !== WebSocket.OPEN
  )
    return undefined as T;
  if (command === "native_initial_state")
    args = {
      language: navigator.language,
      mobile: window.innerWidth < 768 || window.innerHeight < 500,
    };
  if (
    isProductWeb &&
    (command === "native_disconnect" || command === "native_cancel_stream")
  ) {
    // Cleanup only applies to the old socket and must not reopen it.
    if (bridge?.ws.readyState !== WebSocket.OPEN) return undefined as T;
    // A reply may never arrive even if the socket still appears open.
    if (command === "native_disconnect")
      bridge.release(String(args.connectionId));
  }
  if (command === "native_connect")
    while (bridge?.probing) await bridge.probing;
  if (bridge && bridge.ws.readyState >= WebSocket.CLOSING) bridge.disconnect();
  if (isProductWeb) {
    if (webSessionProblem()) throw bridgeError(true);
    if (
      !bridge &&
      (receivedHello || checkingSession) &&
      !(await checkSession())
    )
      throw bridgeError(true);
  }
  const current = (bridge ??= openBridge());
  await current.ready;
  if (current !== bridge) throw bridgeError(true);
  const id = ++nextId;
  return new Promise<T>((resolve, reject) => {
    current.pending.set(id, {
      resolve(value) {
        if (isProductWeb && command === "native_connect")
          current.connections.set(
            (value as { connectionId: string }).connectionId,
            String(args.publicKey),
          );
        resolve(value as T);
      },
      reject,
    });
    try {
      current.ws.send(JSON.stringify({ id, command, args }));
    } catch (error) {
      current.pending.delete(id);
      reject(error);
    }
  });
}

export async function openBrowserPreviewStream(
  hostKey: string,
  request: BrowserPreviewOpenStream,
  handlers: BrowserPreviewStreamHandlers,
): Promise<BrowserPreviewOpenResult> {
  const current = bridge;
  const connectionId =
    current && [...current.connections].find(([, key]) => key === hostKey)?.[0];
  if (!current || !connectionId) throw bridgeError(true);
  let streamId = ++nextId >>> 0;
  while (current.previews.has(streamId)) streamId = ++nextId >>> 0;
  current.previews.set(streamId, handlers);
  try {
    const response = await invoke<BrowserPreviewOpenResponse>(
      "browserPreviewOpen",
      { connectionId, streamId, request },
    );
    if (!response.ok) {
      current.previews.delete(streamId);
      return response;
    }
    return {
      ...response,
      async send(message) {
        if (current !== bridge || !current.previews.has(streamId))
          throw bridgeError(true);
        await invoke<void>("browserPreviewSend", { streamId, message });
      },
      async close() {
        if (current === bridge && current.previews.has(streamId))
          await invoke<void>("browserPreviewClose", { streamId });
      },
    };
  } catch (error) {
    current.previews.delete(streamId);
    throw error;
  }
}

export async function listen<T>(
  event: string,
  fn: (event: { payload: T }) => void,
): Promise<() => void> {
  const receiver: Receiver = ({ payload }) => fn({ payload: payload as T });
  const receivers = listeners.get(event) ?? new Set<Receiver>();
  receivers.add(receiver);
  listeners.set(event, receivers);
  const foreground = () =>
    receiver({
      payload: { foreground: document.visibilityState === "visible" },
    });
  if (event === "native://foreground")
    document.addEventListener("visibilitychange", foreground);
  return () => {
    receivers.delete(receiver);
    document.removeEventListener("visibilitychange", foreground);
  };
}

export const listenCurrentWindow = listen;

export async function onBack(handler: () => boolean): Promise<() => void> {
  const back = (event: KeyboardEvent) => {
    if (event.altKey && event.key === "ArrowLeft") {
      event.preventDefault();
      handler();
    }
  };
  window.addEventListener("keydown", back);
  return () => window.removeEventListener("keydown", back);
}

export async function destroyCurrentWindow() {}

export async function onCurrentWindowCloseRequested(
  _handler: () => Promise<boolean> | boolean,
): Promise<() => void> {
  // A browser tab closes by itself; there is nothing to hold back.
  return () => {};
}
