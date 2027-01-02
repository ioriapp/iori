// Derived from Orca terminal helpers.
// Copyright (c) 2026 Lovecast Inc.; see ../../third-party/ORCA-MIT-LICENSE.txt for the MIT license.
import type { Terminal } from "@xterm/xterm";

type ImeAnchorCellMetrics = {
  cellWidth: number;
  cellHeight: number;
  cols: number;
  rows: number;
};

type ImeAnchorStyleProperty = "top" | "left";

/**
 * Keep the OS IME candidate window anchored to the cell the user is typing in.
 *
 * Why: the OS reads the focused textarea's screen rect at compositionstart to
 * decide where to display the candidate window. xterm positions that textarea
 * from its own cursor, which can be stale or intentionally hidden by TUIs. We
 * force-sync after xterm's own composition handlers so the OS sees the corrected
 * location before it opens the candidate window.
 *
 * xterm rewrites the textarea's position from its own `compositionupdate`
 * handler, so the update listener has to stay — CJK IMEs compose long sequences
 * (romaji→kana→kanji, pinyin phrases) during which xterm's uncorrected position
 * would otherwise win. Instead the update path is made free of forced layout:
 * cell metrics are measured once per composition and reused, and a style write is
 * skipped when the inline value already matches (a CSSOM read, not a layout one).
 *
 * Cell dimensions are derived from the public .xterm-screen element's bounds
 * (xterm sizes that element to cols*cellWidth × rows*cellHeight) rather than
 * poking `_core._renderService.dimensions` — keeps us on the public API surface
 * so upgrades don't silently regress the fix.
 *
 * Returns the installed handler so the caller can remove it on dispose, or null
 * when the terminal has not opened its DOM yet.
 */
export function installTerminalImeCandidateAnchor(
  terminal: Terminal,
): (() => void) | null {
  if (!terminal.element || !terminal.textarea) {
    return null;
  }
  const screenElement =
    terminal.element.querySelector<HTMLElement>(".xterm-screen");
  const textarea = terminal.textarea;
  let metrics: ImeAnchorCellMetrics | null = null;

  const measureCells = (): ImeAnchorCellMetrics | null => {
    if (!screenElement) {
      return null;
    }
    const rect = screenElement.getBoundingClientRect();
    const cellWidth = rect.width / terminal.cols;
    const cellHeight = rect.height / terminal.rows;
    if (!(cellWidth > 0) || !(cellHeight > 0)) {
      return null;
    }
    return { cellWidth, cellHeight, cols: terminal.cols, rows: terminal.rows };
  };

  // Why: xterm rewrites these between our events, so compare against the live
  // inline value — a CSSOM read, unlike getBoundingClientRect — and skip the
  // write when it already matches instead of re-invalidating layout.
  const writeStyle = (
    element: HTMLElement,
    property: ImeAnchorStyleProperty,
    value: string,
  ): void => {
    if (element.style[property] !== value) {
      element.style[property] = value;
    }
  };

  // Why: xterm's patched CompositionHelper already pulls this box back inside the screen when an
  // over-wide preedit would push it past the right edge, and it is the only one of the two that
  // can, because CoreBrowserTerminal drives it from `onRender` as well as from composition
  // events. This listener runs after xterm's on every compositionupdate, so writing a bare
  // `cursorLeft` here would revert that correction for as long as no render followed. Applying
  // the same clamp keeps the two writers in agreement instead of racing. The width is the inline
  // value xterm wrote moments ago — a CSSOM read, so the update path still forces no layout.
  const anchorLeft = (column: number, cells: ImeAnchorCellMetrics): number => {
    const cursorLeft = column * cells.cellWidth;
    const width = Number.parseFloat(textarea.style.width);
    if (!Number.isFinite(width)) {
      return cursorLeft;
    }
    return Math.max(
      0,
      Math.min(cursorLeft, cells.cols * cells.cellWidth - width),
    );
  };

  const handler = (event?: Event): void => {
    if (!screenElement) {
      return;
    }
    // Re-measure per composition (font size or zoom may have changed since the
    // last one); every compositionupdate then reuses it and forces no layout.
    const staleMetrics =
      !metrics ||
      metrics.cols !== terminal.cols ||
      metrics.rows !== terminal.rows;
    if (event?.type !== "compositionupdate" || staleMetrics) {
      metrics = measureCells();
    }
    const cells = metrics;
    if (!cells) {
      return;
    }
    const buf = terminal.buffer.active;
    const column = Math.min(buf.cursorX, terminal.cols - 1);
    writeStyle(textarea, "top", `${buf.cursorY * cells.cellHeight}px`);
    writeStyle(textarea, "left", `${anchorLeft(column, cells)}px`);
  };

  terminal.element.addEventListener("compositionstart", handler);
  terminal.element.addEventListener("compositionupdate", handler);
  return handler;
}
