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

function fingerprint(screen?: DaemonScreenState) {
  if (!screen) return;
  const { cursorX, cursorY, showCursor, visibleLines } = screen;
  // Retain no screen text, even if the CLI was already displaying a draft.
  return createHash("sha256")
    .update(
      JSON.stringify([
        cursorX,
        showCursor,
        visibleLines[cursorY - 1] ?? "",
        visibleLines[cursorY] ?? "",
        visibleLines[cursorY + 1] ?? "",
      ]),
    )
    .digest("base64");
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
  return { code: Number(match[1]), modifiers, text: !!match[3] };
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

function insertsText(key: string) {
  if (key === "\n" || key === "\x1b\r") return true;
  if (!key.startsWith("\x1b")) return !/\p{Cc}/u.test(key);
  const kitty = kittyKey(key);
  if (!kitty) return false;
  const { code, modifiers, text } = kitty;
  // Modified Enter inserts a newline. The private-use area is reserved
  // for kitty function and modifier keys.
  return (
    text ||
    code === 13 ||
    (modifiers <= 1 &&
      code >= 32 &&
      code !== 127 &&
      (code < 0xe000 || code > 0xf8ff))
  );
}

export class UserInputGuard {
  #typing?: "draft" | "screen";
  pasting = false;
  #prefix = 0;
  #baseline?: string;
  // Enter can open a menu. Keep the empty prompt for Esc after submission.
  #emptyBaseline?: string;
  generation = 0;
  #submission?: number;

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

  input(data: string, before?: DaemonScreenState): boolean {
    const pressed = pressedKeys(data);
    if (!pressed) return false;
    this.generation++;
    let submitted = false;
    let checkScreen = false;
    const initial =
      !this.blocksDelivery && !this.pasting ? fingerprint(before) : undefined;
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
        this.#typing = "draft";
        continue;
      }
      if (this.pasting) continue;
      if (plainKey(key) === "\r") {
        this.clear();
        submitted = true;
      } else if (insertsText(key)) {
        if (match.index === 0 && initial) this.#emptyBaseline = initial;
        this.#typing = "draft";
      } else {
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
    if (current === this.#baseline || current === this.#emptyBaseline)
      this.clear();
    else this.#typing ??= "screen";
  }
}
