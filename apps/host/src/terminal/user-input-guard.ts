import { createHash } from "node:crypto";
import type { DaemonScreenState } from "./daemon/protocol.ts";
import { isNonKeyTerminalInput } from "./non-key-input.ts";

// Negotiated key releases still go to the PTY. They never represent a new
// editing action, even when sent together with a press or a focus report.
export function pressedKeys(data: string) {
  if (!data.includes(":3")) return data;
  return data.replace(/\u001b\[[\d:]+;\d+:3(?:;[\d:]*)?[u~ABCDEFHPQRS]/gu, "");
}

export function isUserKey(data: string, origin?: string) {
  const pressed = pressedKeys(data);
  return origin !== "scroll" && !!pressed && !isNonKeyTerminalInput(pressed);
}

function fingerprint(screen: DaemonScreenState) {
  const { cursorX, cursorY, showCursor, visibleLines } = screen;
  // The daemon omits trailing blank rows, including the cursor row.
  let end = visibleLines.length;
  while (end && !visibleLines[end - 1]) end--;
  // Retain no screen text, even if the CLI was already displaying a draft.
  return {
    cursorY,
    nearby: createHash("sha256")
      .update(
        JSON.stringify([
          cursorX,
          showCursor,
          visibleLines[cursorY - 1] ?? "",
          visibleLines[cursorY] ?? "",
          visibleLines[cursorY + 1] ?? "",
        ]),
      )
      .digest("base64"),
    prompt: createHash("sha256")
      .update(
        JSON.stringify([cursorX, showCursor, visibleLines.slice(cursorY, end)]),
      )
      .digest("base64"),
    above: visibleLines
      .slice(0, cursorY)
      .map((line) =>
        line ? createHash("sha256").update(line).digest("base64") : "",
      ),
    hasPrompt: !!visibleLines[cursorY],
  };
}

type Baseline = ReturnType<typeof fingerprint>;

function matches(current: Baseline, baseline?: Baseline) {
  if (!baseline || current.prompt !== baseline.prompt) return false;
  // Align the two viewports at the cursor. History can enter or leave at
  // the top, but a run of blank rows alone cannot establish that the prompt
  // moved: the draft may still be above them.
  const shift = current.cursorY - baseline.cursorY;
  let anchored = current.hasPrompt || shift === 0;
  for (let row = current.cursorY - 1; row >= 0; row--) {
    const before = row - shift;
    const line = current.above[row] ?? "";
    // Never skip a row in the original input area as newly visible history.
    if (before < 0 && row < baseline.cursorY) break;
    if (line !== (baseline.above[before] ?? "")) return false;
    // Text pasted into the original input area can repeat history.
    if (line && row < baseline.cursorY) anchored = true;
  }
  return anchored;
}

const startPaste = "\x1b[200~";
const endPaste = "\x1b[201~";
// Keep CSI, SS3 and legacy Alt+character together as one key.
const keys = /\u001b(?:\[[0-?]*[ -/]*[@-~]|O[A-Z]|\r|[^\p{Cc}])|./gsu;

function kittyKey(key: string) {
  const match =
    /^\u001b\[(\d+)(?::[\d:]*)?(?:;(\d*)(?::[12])?(?:;([\d:]+))?)?u$/u.exec(
      key,
    );
  if (!match) return;
  // The protocol encodes modifiers as 1 + a bit mask. Locks don't change
  // the shortcut, and are reported even on otherwise unmodified keys.
  const modifiers = (Number(match[2] || 1) - 1) & ~(64 | 128);
  return { code: Number(match[1]), modifiers, text: match[3] };
}

// Hooks also need the plain interrupt when kitty reports lock bits.
// Only the Host uses this representation. The CLI receives the original key.
export function plainKey(key: string) {
  if (!key.startsWith("\x1b[")) return key;
  const kitty = kittyKey(key);
  if (kitty?.code === 99 && kitty.modifiers === 4) return "\x03";
  if (kitty && kitty.modifiers === 0 && kitty.code <= 127)
    return String.fromCharCode(kitty.code);
  return key;
}

export function isInterruptKey(key: string) {
  const plain = plainKey(key);
  return plain === "\x1b" || plain === "\x03";
}

export function isApprovalAnswer(key: string) {
  if (isInterruptKey(key) || /^[0-9a-z \r]$/iu.test(plainKey(key))) return true;
  const kitty = kittyKey(key);
  return key === "\x1b[Z" || (kitty?.code === 9 && kitty.modifiers === 1);
}

// Zero denotes a non-text key, undefined a possible line break. Count
// non-ASCII characters as wide so a wrap is never missed for CJK text.
function insertedColumns(key: string): number | undefined {
  if (key === "\n" || key === "\x1b\r") return undefined;
  if (!key.startsWith("\x1b")) {
    if (/\p{Cc}/u.test(key)) return 0;
    return key.charCodeAt(0) < 128 ? 1 : 2;
  }
  const kitty = kittyKey(key);
  if (!kitty) return 0;
  const { code, modifiers, text } = kitty;
  // Modified Enter inserts a newline. The private-use area is reserved
  // for kitty function and modifier keys.
  if (code === 13) return undefined;
  if (text) {
    const character = Number(text);
    if (!Number.isFinite(character) || character < 32) return undefined;
    return character < 128 ? 1 : 2;
  }
  if (
    modifiers > 1 ||
    code < 32 ||
    code === 127 ||
    (code >= 0xe000 && code <= 0xf8ff)
  )
    return 0;
  return code < 128 ? 1 : 2;
}

export class UserInputGuard {
  #typing?: "draft" | "screen";
  // Keep an upper bound on occupied columns, never the input itself.
  // Once a draft could span rows, require the full comparison until clear.
  #typedColumns: number | undefined = 0;
  #room?: number;
  pasting = false;
  #prefix = 0;
  #baseline?: Baseline;
  // Enter can open a menu. Keep the empty prompt for Esc after submission.
  #emptyBaseline?: Baseline;
  generation = 0;
  #submission?: number;
  lastInputSubmitted = false;

  get userTyping() {
    return this.#typing !== undefined;
  }
  set userTyping(value: boolean) {
    // A restored session has no empty screen to compare against.
    this.#typing = value ? "draft" : undefined;
  }
  get needsRecheck() {
    return this.#typing === "screen" && this.#baseline !== undefined;
  }

  resized() {
    if (this.#baseline) this.#typing ??= "screen";
    this.#baseline = undefined;
    this.#emptyBaseline = undefined;
  }
  clear() {
    this.#typing = undefined;
    this.#typedColumns = 0;
    this.#room = undefined;
    this.pasting = false;
    this.#prefix = 0;
    this.#baseline = undefined;
  }
  // Associate hooks with a submit, never with a newer draft typed while the
  // CLI was still responding. Unknown or stale submissions fail closed.
  submitted() {
    this.#submission = this.generation;
  }
  confirmed() {
    if (this.#submission === this.generation) this.clear();
  }
  // Until the CLI redraws, a history/completion key might have inserted
  // text. Preserve the first empty screen across consecutive edits.
  get blocksDelivery() {
    return this.userTyping || this.#baseline !== undefined;
  }

  input(data: string, before?: DaemonScreenState, cols?: number): boolean {
    this.lastInputSubmitted = false;
    const pressed = pressedKeys(data);
    if (!pressed) return false;
    this.generation++;
    let submitted = false;
    let checkScreen = false;
    const initial =
      !this.blocksDelivery && !this.pasting && before
        ? fingerprint(before)
        : undefined;
    if (initial && before && cols) this.#room = cols - before.cursorX;
    // Only retain the length of a partial delimiter across frames.
    for (const match of pressed.matchAll(keys)) {
      const [key] = match;
      checkScreen = false;
      const marker = this.pasting ? endPaste : startPaste;
      this.#prefix = marker.startsWith(key, this.#prefix)
        ? this.#prefix + key.length
        : marker.startsWith(key)
          ? key.length
          : 0;
      if (this.#prefix === marker.length) {
        this.pasting = !this.pasting;
        this.#prefix = 0;
        this.#typedColumns = undefined;
        this.#typing = "draft";
        continue;
      }
      if (this.pasting) continue;
      const plain = plainKey(key);
      const width = insertedColumns(key);
      if (plain === "\r") {
        this.clear();
        submitted = true;
        this.lastInputSubmitted = true;
      } else if (width !== 0) {
        if (match.index === 0 && initial) this.#emptyBaseline = initial;
        if (width === undefined) this.#typedColumns = undefined;
        else if (this.#typedColumns !== undefined) {
          this.#typedColumns += width;
          if (this.#room !== undefined && this.#typedColumns >= this.#room)
            this.#typedColumns = undefined;
        }
        this.#typing = "draft";
      } else {
        if (this.#typedColumns && (plain === "\x7f" || plain === "\b"))
          this.#typedColumns--;
        checkScreen = true;
      }
    }
    if (submitted && !this.userTyping) this.submitted();
    if (!submitted && (this.userTyping || checkScreen)) {
      this.#baseline ??= initial;
      if (!this.#baseline) this.#typing ??= "screen";
    }
    return checkScreen;
  }

  screenSettled(screen?: DaemonScreenState, source: "key" | "redraw" = "key") {
    if (this.pasting || !this.#baseline) return;
    // Only a new editing key can establish that typed or pasted text was
    // deleted. Output alone can resolve a provisional screen difference.
    if (source === "redraw" && !this.needsRecheck) return;
    if (!screen) {
      // Silence cannot prove that an existing draft was deleted.
      if (!this.userTyping) this.#baseline = undefined;
      return;
    }
    const current = fingerprint(screen);
    // A prompt from a previous submission may resolve a menu, but cannot
    // establish that a newer draft (including a paste) has been deleted.
    // Completion menus can move the whole editor vertically without
    // wrapping the draft. Without the terminal width, only navigation or
    // balanced edits qualify for the single-line comparison.
    const singleLine =
      this.#typedColumns === 0 ||
      (this.#typedColumns !== undefined && this.#room !== undefined);
    const empty = (baseline?: Baseline) =>
      singleLine
        ? current.nearby === baseline?.nearby
        : matches(current, baseline);
    if (
      empty(this.#baseline) ||
      (this.#typing !== "draft" && empty(this.#emptyBaseline))
    )
      this.clear();
    else this.#typing ??= "screen";
  }
}
