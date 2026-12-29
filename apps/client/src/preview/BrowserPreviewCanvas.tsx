import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  previewLayout,
  stepPreviewZoom,
  previewPoint,
  previewTextInput,
  sharedTouch,
  type PreviewGesture,
  type CompositionState,
  type Point,
  type Size,
} from "./browser-preview-helpers.ts";
import type { SendPreview } from "./types.ts";

const modifierKeys = new Set([
  "Alt",
  "AltGraph",
  "CapsLock",
  "Control",
  "Fn",
  "FnLock",
  "Meta",
  "NumLock",
  "ScrollLock",
  "Shift",
  "Symbol",
  "SymbolLock",
  "Hyper",
  "Super",
]);

function modifiers(event: {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}) {
  return (
    Number(event.altKey) +
    Number(event.ctrlKey) * 2 +
    Number(event.metaKey) * 4 +
    Number(event.shiftKey) * 8
  );
}

function gesture(points: Map<number, Point>) {
  const [a, b] = points.values();
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

export function BrowserPreviewCanvas({
  canvas,
  area,
  frame,
  zoom,
  onZoom,
  mobile,
  focusPoint,
  touch,
  sharing,
  disabled,
  send,
  label,
  onCopy,
  onPaste,
}: {
  canvas: RefObject<HTMLCanvasElement | null>;
  area: Size;
  frame?: Size;
  zoom: number;
  onZoom: (value: number) => void;
  mobile: boolean;
  focusPoint?: Point;
  touch: boolean;
  sharing: boolean;
  disabled: boolean;
  send: SendPreview;
  label: string;
  onCopy: () => void;
  onPaste: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const composition = useRef<CompositionState>({ composing: false });
  const pressed = useRef(new Set<string>());
  const touchGesture = useRef<PreviewGesture>(undefined);
  const consumedMouse = useRef(false);
  const points = useRef(new Map<number, Point>());
  const pinch = useRef<
    | { initial: ReturnType<typeof gesture>; anchor: Point; zoom: number }
    | undefined
  >(undefined);
  const pan = useRef<Point | undefined>(undefined);
  const layout = frame && previewLayout(area, frame, zoom);
  function relative(event: Point) {
    const box = scroller.current!.getBoundingClientRect();
    return { x: event.x - box.left, y: event.y - box.top };
  }
  function page(point: Point) {
    const container = scroller.current!;
    return previewPoint(point, layout!, frame!, {
      x: container.scrollLeft,
      y: container.scrollTop,
    });
  }
  useLayoutEffect(() => {
    if (pan.current && scroller.current) {
      scroller.current.scrollLeft = pan.current.x;
      scroller.current.scrollTop = pan.current.y;
      pan.current = undefined;
    }
  }, [zoom]);
  function positionInput(x: number, y: number) {
    const field = input.current;
    const box = scroller.current;
    if (!field || !box) return;
    const clamp = (value: number, start: number, size: number) =>
      Math.max(start, Math.min(value, start + size - 1)) + "px";
    field.style.left = clamp(x, box.scrollLeft, box.clientWidth);
    field.style.top = clamp(y, box.scrollTop, box.clientHeight);
  }
  const { left, top, scale } = layout ?? {};
  useLayoutEffect(() => {
    // Host から届いた入力欄の位置に変換候補を合わせる。フォーカスは移さない。
    if (focusPoint && scale && left !== undefined && top !== undefined)
      positionInput(left + focusPoint.x * scale, top + focusPoint.y * scale);
  }, [focusPoint, left, top, scale]);
  useEffect(() => {
    if (disabled) {
      points.current.clear();
      touchGesture.current = undefined;
      consumedMouse.current = false;
      pinch.current = undefined;
    }
  }, [disabled]);
  useEffect(() => {
    const target = canvas.current;
    if (!target || !frame || disabled) return;
    function wheel(e: WheelEvent) {
      if (sharing) {
        e.preventDefault();
        // トラックパッドのピンチは Ctrl + wheel として届く。
        if (e.ctrlKey) onZoom(stepPreviewZoom(zoom, e.deltaY < 0));
        else send({ type: "takeover" });
        return;
      }
      // 拡大した画像の端までは手元でスクロールし、端から先はページへ送る。
      const box = scroller.current!;
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey ? 0 : e.deltaY;
      if (
        zoom > 1 &&
        ((dx < 0 && box.scrollLeft > 0) ||
          (dx > 0 && box.scrollLeft + box.clientWidth < box.scrollWidth) ||
          (dy < 0 && box.scrollTop > 0) ||
          (dy > 0 && box.scrollTop + box.clientHeight < box.scrollHeight))
      )
        return;
      e.preventDefault();
      const unit =
        e.deltaMode === 1
          ? parseFloat(getComputedStyle(target!).fontSize)
          : e.deltaMode === 2
            ? frame!.height
            : 1;
      send({
        type: "wheel",
        ...page(relative(e)),
        deltaX: e.deltaX * unit,
        deltaY: e.deltaY * unit,
        modifiers: modifiers(e),
      });
    }
    target.addEventListener("wheel", wheel, { passive: false });
    return () => target.removeEventListener("wheel", wheel);
  });
  function mouse(
    e: MouseEvent<HTMLCanvasElement>,
    action: "down" | "move" | "up",
    position = relative({ x: e.clientX, y: e.clientY }),
  ) {
    if (disabled || !layout || !frame) return;
    if (action === "down") consumedMouse.current = sharing;
    if (action === "move" && !e.buttons) consumedMouse.current = false;
    if (sharing || consumedMouse.current) {
      e.preventDefault();
      if (action === "down") send({ type: "takeover" });
      if (action === "up") consumedMouse.current = false;
      return;
    }
    if (touch) return;
    e.preventDefault();
    send({
      type: "mouse",
      action,
      ...page(position),
      button:
        action === "move"
          ? "none"
          : ((["left", "middle", "right"] as const)[e.button] ?? "none"),
      buttons: e.buttons,
      clickCount:
        action === "move" ? 0 : Math.max(1, Math.min(3, e.detail || 1)),
      modifiers: modifiers(e),
    });
  }
  function pointer(
    e: PointerEvent<HTMLCanvasElement>,
    action: "down" | "move" | "up" | "cancel",
  ) {
    if (disabled || !layout || !frame) return;
    const target = e.currentTarget;
    const position = relative({ x: e.clientX, y: e.clientY });
    if (action === "down") {
      const box = scroller.current!;
      positionInput(position.x + box.scrollLeft, position.y + box.scrollTop);
      (input.current ?? target).focus({ preventScroll: true });
      target.setPointerCapture(e.pointerId);
      if (sharing && e.pointerType !== "touch") {
        e.preventDefault();
        consumedMouse.current = true;
        send({ type: "takeover" });
        return;
      }
      if (e.pointerType !== "touch") consumedMouse.current = false;
    }
    // pointerdown の detail は 0。キャンセルせず、クリック数を持つ mousedown / mouseup を使う。
    if (e.pointerType !== "touch" && !touch) {
      if (action === "move") mouse(e, "move", position);
      if (action === "cancel") mouse(e, "up", position);
      return;
    }
    e.preventDefault();
    const active = points.current;
    const previous = active.get(e.pointerId);
    if (action !== "down" && !previous) return;
    active.set(e.pointerId, position);
    const local = sharing || !!touchGesture.current;
    if (local) {
      const next = sharedTouch(touchGesture.current, action, active.size, zoom);
      touchGesture.current = next.gesture;
      if (next.gesture === "pan" && previous) {
        const box = scroller.current!;
        box.scrollLeft += previous.x - position.x;
        box.scrollTop += previous.y - position.y;
      }
      if (sharing && next.takeover) send({ type: "takeover" });
    }
    if (active.size === 2) {
      const current = gesture(active);
      if (!pinch.current) {
        if (!local) send({ type: "touch", action: "cancel", points: [] });
        pinch.current = { initial: current, anchor: page(current), zoom };
      } else if (action === "move") {
        const { initial, anchor, zoom: start } = pinch.current;
        const next =
          initial.distance && current.distance
            ? (start * current.distance) / initial.distance
            : zoom;
        const nextLayout = previewLayout(area, frame, next);
        const scroll = {
          x: anchor.x * nextLayout.scale - current.x,
          y: anchor.y * nextLayout.scale - current.y,
        };
        if (next === zoom) {
          scroller.current!.scrollLeft = scroll.x;
          scroller.current!.scrollTop = scroll.y;
        } else {
          pan.current = scroll;
          onZoom(next);
        }
      }
    }
    if (action === "up" || action === "cancel") active.delete(e.pointerId);
    if (pinch.current) {
      if (!active.size) pinch.current = undefined;
      return;
    }
    if (local) return;
    send({
      type: "touch",
      action: action === "down" ? "start" : action === "up" ? "end" : action,
      points:
        action === "cancel"
          ? []
          : Array.from(active, ([id, point]) => ({ id, ...page(point) })),
      modifiers: modifiers(e),
    });
  }
  function commit(
    type: "compositionstart" | "compositionend" | "input",
    text: string,
  ) {
    const result = previewTextInput(composition.current, type, text);
    composition.current = result.state;
    if (!disabled && result.insert)
      send({ type: "insertText", text: result.insert });
    if (!result.state.composing && input.current) input.current.value = "";
  }
  function key(e: KeyboardEvent, action: "down" | "up") {
    e.stopPropagation();
    if (
      disabled ||
      e.nativeEvent.isComposing ||
      composition.current.composing ||
      e.keyCode === 229
    )
      return;
    // 変換確定の keyup は compositionend の後にも届く。
    if (action === "up" && !pressed.current.delete(e.code)) return;
    if (sharing) {
      if (
        action === "up" ||
        modifierKeys.has(e.key) ||
        (e.key === "Tab" && (e.altKey || e.metaKey))
      )
        return;
      e.preventDefault();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        if (!e.repeat) onCopy();
      } else send({ type: "takeover" });
      return;
    }
    e.preventDefault();
    if (action === "down") {
      if (e.repeat && !pressed.current.has(e.code)) return;
      pressed.current.add(e.code);
      composition.current = { composing: false };
    }
    const shortcut = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (shortcut && (e.code === "KeyC" || e.code === "KeyV")) {
      if (action === "down" && !e.repeat) {
        if (e.code === "KeyC") onCopy();
        else onPaste();
      }
      return;
    }
    const text =
      e.key === "Enter"
        ? "\r"
        : Array.from(e.key).length === 1
          ? e.key
          : undefined;
    send({
      type: "key",
      action,
      key: e.key,
      code: e.code,
      keyCode: e.keyCode,
      repeat: e.repeat,
      modifiers: modifiers(e),
      text: !shortcut && action === "down" ? text : undefined,
    });
  }
  return (
    <div
      ref={scroller}
      inert={disabled}
      className="absolute inset-0 overflow-auto overscroll-contain"
      onKeyDown={(e) => key(e, "down")}
      onKeyUp={(e) => key(e, "up")}
      onBlur={() => {
        pressed.current.clear();
        composition.current = { composing: false };
      }}
      onPaste={(e) => {
        e.preventDefault();
        send({
          type: "pasteText",
          text: e.clipboardData.getData("text/plain"),
        });
      }}
      onCopy={(e) => {
        e.preventDefault();
        onCopy();
      }}
    >
      <canvas
        ref={canvas}
        tabIndex={disabled ? -1 : 0}
        onFocus={() => input.current?.focus({ preventScroll: true })}
        aria-label={label}
        className="block max-w-none touch-none select-none"
        style={{
          width: layout?.width ?? 0,
          height: layout?.height ?? 0,
          marginLeft: layout?.left,
          marginTop: layout?.top,
        }}
        onPointerDown={(e) => pointer(e, "down")}
        onPointerMove={(e) => pointer(e, "move")}
        onPointerUp={(e) => pointer(e, "up")}
        onPointerCancel={(e) => pointer(e, "cancel")}
        onMouseDown={(e) => mouse(e, "down")}
        onMouseUp={(e) => mouse(e, "up")}
        onContextMenu={(e) => e.preventDefault()}
      />
      {!mobile && (
        <textarea
          ref={input}
          tabIndex={-1}
          aria-label={label}
          className="pointer-events-none absolute top-0 left-0 size-px resize-none overflow-hidden border-0 p-0 opacity-0"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onCompositionStart={() => commit("compositionstart", "")}
          onCompositionEnd={(e) => commit("compositionend", e.data)}
          onInput={(e) => {
            if (!(e.nativeEvent as InputEvent).isComposing)
              commit("input", e.currentTarget.value);
          }}
        />
      )}
    </div>
  );
}
