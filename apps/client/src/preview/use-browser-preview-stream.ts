import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from "react";
import type {
  BrowserPreviewColorScheme,
  BrowserPreviewServerMessage,
  BrowserPreviewViewport,
} from "@iori/protocol";
import {
  native,
  type BrowserPreviewFrameData,
  type BrowserPreviewStreamHandle,
} from "../native.ts";
import type { PreviewFailure } from "./BrowserPreviewOverlays.tsx";
import type { Size } from "./browser-preview-helpers.ts";
import type { SendPreview } from "./types.ts";

export function useBrowserPreviewStream({
  hostKey,
  connected,
  visible,
  worktreePath,
  initialUrl,
  initialSessionId,
  viewport,
  colorScheme,
  canvas,
  onMessage,
  onSessionChange,
  onAttach,
}: {
  hostKey: string;
  connected: boolean;
  visible: boolean;
  worktreePath: string;
  initialUrl?: string;
  initialSessionId?: string;
  viewport?: BrowserPreviewViewport;
  colorScheme: BrowserPreviewColorScheme;
  canvas: RefObject<HTMLCanvasElement | null>;
  onMessage: (message: BrowserPreviewServerMessage) => void;
  onSessionChange?: (sessionId: string | undefined) => void;
  onAttach: (handle: BrowserPreviewStreamHandle) => void;
}) {
  const session = useRef(initialSessionId);
  const address = useRef(initialUrl);
  const handle = useRef<BrowserPreviewStreamHandle>(undefined);
  const closing = useRef(false);
  const takingOver = useRef(false);
  const [attached, setAttached] = useState(false);
  const [failure, setFailure] = useState<PreviewFailure>();
  const [attempt, retry] = useState(0);
  const [frame, setFrame] = useState<Size>();
  const fail = useCallback(() => setFailure({ kind: "failed" }), []);
  const send = useCallback<SendPreview>(
    (command) => {
      const stream = handle.current;
      if (!stream || closing.current) return;
      if (command.type === "takeover") {
        if (takingOver.current) return;
        takingOver.current = true;
      }
      void stream.send({ ...command, pageId: stream.pageId }).catch(() => {
        if (stream === handle.current) fail();
      });
    },
    [fail],
  );
  const opened = useEffectEvent((stream: BrowserPreviewStreamHandle) => {
    onSessionChange?.(stream.sessionId);
    onAttach(stream);
  });
  const receive = useEffectEvent(onMessage);
  const options = useEffectEvent(() => ({ viewport: viewport!, colorScheme }));
  const ready = !!viewport && failure?.kind !== "expired";
  const sentViewport = useRef<BrowserPreviewViewport>(undefined);
  useEffect(() => {
    if (!connected || !ready || closing.current) return;
    let disposed = false;
    let stream: BrowserPreviewStreamHandle | undefined;
    // Web/Tauri では open の応答より先に最初のイベントが届くことがある。
    const pending: Array<() => void> = [];
    const deliver = (action: () => void) => {
      if (disposed) return;
      if (stream) action();
      else pending.push(action);
    };
    const current = () =>
      !disposed && stream === handle.current && !closing.current;
    async function paint(data: BrowserPreviewFrameData) {
      const blob = new Blob([new Uint8Array(data.jpegBytes)], {
        type: "image/jpeg",
      });
      const bitmap = await createImageBitmap(blob);
      try {
        const target = canvas.current;
        if (!target || !current()) return;
        const context = target.getContext("2d");
        if (!context) {
          fail();
          return;
        }
        if (target.width !== bitmap.width) target.width = bitmap.width;
        if (target.height !== bitmap.height) target.height = bitmap.height;
        context.drawImage(bitmap, 0, 0);
        setFrame((previous) =>
          previous?.width === data.width && previous.height === data.height
            ? previous
            : { width: data.width, height: data.height },
        );
        send({ type: "frameAck", frameId: data.frameId });
      } finally {
        bitmap.close();
      }
    }
    async function open() {
      if (disposed || closing.current) return;
      setFailure(undefined);
      const initial = options();
      const response = await native.openBrowserPreviewStream(
        hostKey,
        {
          kind: "browser-preview",
          sessionId: session.current,
          worktreePath,
          url: address.current,
          ...initial,
        },
        {
          onMessage: (message) =>
            deliver(() => {
              if (!current()) return;
              if (message.type === "expired") {
                setFailure({
                  kind: "expired",
                  idle: message.reason === "idle",
                });
                receive(message);
                handle.current = undefined;
                setAttached(false);
                void stream?.close().catch(() => undefined);
                return;
              }
              if (message.pageId !== stream?.pageId) return;
              if (message.type === "state") address.current = message.url;
              if (message.type === "share" && !message.share)
                takingOver.current = false;
              receive(message);
            }),
          onFrame: (data) =>
            deliver(() => {
              if (current())
                void paint(data).catch(() => {
                  if (current()) fail();
                });
            }),
          onClosed: () =>
            deliver(() => {
              if (!current()) return;
              handle.current = undefined;
              setAttached(false);
              retry((n) => n + 1);
            }),
        },
      );
      if (!response.ok) {
        if (!disposed)
          setFailure(
            response.code === "session_expired"
              ? { kind: "expired" }
              : { kind: "failed", code: response.code },
          );
        return;
      }
      if (disposed || closing.current) {
        if (closing.current)
          await response.send({ type: "closeSession" }).catch(() => undefined);
        await response.close().catch(() => undefined);
        return;
      }
      takingOver.current = false;
      sentViewport.current = initial.viewport;
      handle.current = stream = response;
      session.current = stream.sessionId;
      address.current = stream.url;
      setAttached(true);
      opened(stream);
      for (const action of pending) action();
      pending.length = 0;
    }
    void Promise.resolve()
      .then(open)
      .catch(() => {
        if (!disposed) fail();
      });
    return () => {
      disposed = true;
      if (handle.current === stream && stream) {
        handle.current = undefined;
        void stream.close().catch(() => undefined);
      }
      setAttached(false);
    };
  }, [hostKey, worktreePath, ready, connected, attempt, canvas, send, fail]);

  useEffect(() => {
    if (attached) send({ type: "setActive", active: visible });
  }, [visible, attached, send]);
  useEffect(() => {
    if (attached) send({ type: "setColorScheme", colorScheme });
  }, [colorScheme, attached, send]);
  useEffect(() => {
    if (!attached || !viewport || viewport === sentViewport.current) return;
    const timer = window.setTimeout(() => {
      sentViewport.current = viewport;
      send({ type: "resize", ...viewport });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [viewport, attached, send]);
  const closeSession = useCallback(async () => {
    closing.current = true;
    const stream = handle.current;
    handle.current = undefined;
    if (!stream) return;
    try {
      await stream.send({ type: "closeSession" });
    } finally {
      await stream.close();
    }
  }, []);
  function reopen() {
    if (failure?.kind === "expired") {
      session.current = undefined;
      onSessionChange?.(undefined);
    }
    setFailure(undefined);
    retry((n) => n + 1);
  }
  return { attached, send, closeSession, frame, failure, reopen };
}
