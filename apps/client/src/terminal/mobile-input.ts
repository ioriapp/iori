type KeyboardViewport = {
  width: number;
  height: number;
  orientation?: number;
  scale: number;
  focused: boolean;
  composing: boolean;
  web: boolean;
};

type KeyboardState = {
  width: number;
  height: number;
  orientation?: number;
  fullHeight: number;
  open: boolean;
  blur: boolean;
};

// Like Ionic's keyboard assist, distinguish the keyboard from browser chrome.
// https://github.com/ionic-team/ionic-framework/blob/main/core/src/utils/keyboard/keyboard.ts
const KEYBOARD_HEIGHT_CHANGE = 150;

export function resizeTerminalKeyboard(
  previous: KeyboardState | undefined,
  {
    width,
    height,
    orientation,
    scale,
    focused,
    composing,
    web,
  }: KeyboardViewport,
): KeyboardState | undefined {
  if (web && (height <= 0 || Math.abs(scale - 1) > 0.01)) return;
  if (
    !previous ||
    previous.width !== width ||
    previous.orientation !== orientation ||
    (web && !focused)
  ) {
    return {
      width,
      height,
      orientation,
      fullHeight: height,
      open: false,
      blur: false,
    };
  }

  // Both the layout and visual viewport can shrink in the browser. Compare
  // against the height before the animation, not the previous frame.
  const restored = height >= previous.fullHeight;
  return {
    width,
    height,
    orientation,
    fullHeight: Math.max(previous.fullHeight, height),
    open:
      !restored &&
      (previous.open || previous.fullHeight - height >= KEYBOARD_HEIGHT_CHANGE),
    blur:
      focused &&
      !composing &&
      restored &&
      (web ? previous.open : height > previous.height),
  };
}

type TerminalTouch = { x: number; y: number; swiped: boolean };

export function trackTerminalTouch(
  previous: TerminalTouch | undefined,
  { clientX, clientY }: Pick<Touch, "clientX" | "clientY">,
): TerminalTouch {
  const x = previous?.x ?? clientX;
  const y = previous?.y ?? clientY;
  // Keep the result once the maximum travel exceeds the same touch
  // tolerance as the sidebar, even if the finger returns to its start.
  return {
    x,
    y,
    swiped: previous?.swiped || Math.hypot(clientX - x, clientY - y) > 8,
  };
}

// Android with the keyboard open: 1 input line leaves 20 Terminal rows;
// 5 input lines leave 17, keeping output readable while writing.
const BATCH_INPUT_MAX_LINES = 5;

export function batchInputHeight(
  scrollHeight: number,
  lineHeight: number,
  padding: number,
  border: number,
) {
  return (
    Math.min(scrollHeight, lineHeight * BATCH_INPUT_MAX_LINES + padding) +
    border
  );
}
