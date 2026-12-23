// Derived from Orca terminal helpers. Copyright (c) 2026 Lovecast Inc.; see ../ORCA-LICENSE.txt for the MIT license.

import { createRequire } from "node:module";
import type { TerminalWindowsPty } from "@iori/protocol";
import type { Terminal } from "@xterm/headless";
import { SerializeAddon } from "@xterm/addon-serialize";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { activateOrcaTerminalUnicodeProvider } from "../shared/terminal-unicode-provider.ts";
import {
  readSavedCursorRegister,
  serializeWithAbsoluteCursor,
} from "../shared/terminal-serialize-absolute-cursor.ts";
import { advancePartialEscapeTail } from "../shared/terminal-partial-escape-tail.ts";
import type { TerminalViewAttributes } from "../shared/terminal-view-attributes.ts";
import { collectHeadlessOscLinkRanges } from "./headless-osc-link-ranges.ts";
import { writeSynchronously } from "./xterm-adapter.ts";
import { readTerminalModes } from "./headless-emulator-modes.ts";
import { buildRehydrateSequences } from "./terminal-mode-rehydrate-sequences.ts";
import { ParserEvents } from "./parser-events.ts";
import { buildFrameRestoreSnapshotFields } from "./terminal-frame-restore-sequences.ts";
import { splitTerminalSnapshotAnsi } from "./terminal-snapshot-ansi-buffers.ts";
import {
  installTerminalViewAttributeResponder,
  type TerminalViewAttributeResponder,
} from "./terminal-view-attribute-responder.ts";
import { installDeviceAttributesResponder } from "./startup-device-attributes-responder.ts";
import type { DaemonScreenState } from "./protocol.ts";
import type { TerminalSnapshot, TerminalModes } from "./types.ts";
import type { TerminalOscLinkRange } from "../shared/terminal-osc-link-ranges.ts";

const { Terminal: HeadlessTerminal } = createRequire(import.meta.url)(
  "@xterm/headless",
) as typeof import("@xterm/headless");

export type HeadlessEmulatorOptions = {
  cols: number;
  rows: number;
  scrollback?: number;
  /** Query reply sink (terminal-query-authority.md); only `forwardQueryReplies` writes emit here. The daemon writes replies directly to its PTY. */
  onQueryReply?: (reply: string) => void;
  windowsPty?: TerminalWindowsPty;
  reflowCursorLine?: boolean;
};

export type HeadlessEmulatorWriteOptions = {
  /** Reply ownership for this exact chunk; default false so seed/hydration/snapshot writes never forward (daemon replay guard). */
  forwardQueryReplies?: boolean;
};

const DEFAULT_SCROLLBACK = 5000;
// Keep in sync with the renderer twin terminal-capability-replies.ts (main must not import renderer modules).
const CONPTY_DA1_RESPONSE = "\x1b[?61;4c";

export class HeadlessEmulator {
  protected terminal: Terminal;
  protected serializer: SerializeAddon;
  readonly parserEvents: ParserEvents;
  private restoredOscLinks: TerminalOscLinkRange[] = [];
  private disposed = false;
  private cachedSnapshot?: { rows?: number; value: TerminalSnapshot };
  private onQueryReply: ((reply: string) => void) | null;
  private conptyDa1OverrideInstalled = false;
  private viewAttributeResponder: TerminalViewAttributeResponder | null = null;
  // Why: replies must be scoped to the exact write that carried the query, so seeds/snapshots and unsolicited emissions never leak to the PTY.
  private queryReplyForwardingDepth = 0;
  // Why: a mid-escape chunk tail lives in xterm's parser, not the buffer, so serialize() drops it and it renders literal after restore (Bug E).
  private partialEscapeTail = "";

  constructor(opts: HeadlessEmulatorOptions) {
    this.terminal = new HeadlessTerminal({
      cols: opts.cols,
      rows: opts.rows,
      scrollback: opts.scrollback ?? DEFAULT_SCROLLBACK,
      ...(opts.windowsPty === undefined ? {} : { windowsPty: opts.windowsPty }),
      ...(opts.reflowCursorLine === undefined
        ? {}
        : { reflowCursorLine: opts.reflowCursorLine }),
      allowProposedApi: true,
      logLevel: "off",
      // Why: parse CSI =/>/< u pushes so CSI ? u answers with the flags the hidden app pushed (renderer parity).
      vtExtensions: { kittyKeyboard: true },
    });

    this.parserEvents = new ParserEvents(this.terminal);
    this.serializer = new SerializeAddon();
    this.terminal.loadAddon(this.serializer);

    // Why Unicode 11: must match the renderer's char-width measurement, else emoji rows mismeasure and the mirror accumulates cell-shifted tears.
    this.terminal.loadAddon(new Unicode11Addon());
    activateOrcaTerminalUnicodeProvider(this.terminal);

    // Why gated: an emulator query reply would beat the renderer's to the shell's stdin (OSC 11 default-black was the casualty).
    this.onQueryReply = opts.onQueryReply ?? null;
    if (this.onQueryReply) {
      this.terminal.onData((reply) => this.emitQueryReply(reply));
    }
  }

  /** ConPTY 1.22+ blocks at spawn awaiting a DA1 reply. See startup-device-attributes-responder. */
  installConptyPrimaryDeviceAttributesOverride(): void {
    // Why idempotent: installed at creation and again at spawn-mark time (which can land later), so it's never stacked.
    if (this.conptyDa1OverrideInstalled) {
      return;
    }
    this.conptyDa1OverrideInstalled = true;
    installDeviceAttributesResponder({
      parser: this.terminal.parser,
      response: CONPTY_DA1_RESPONSE,
      reply: (data) => this.emitQueryReply(data),
    });
  }

  /** Headless core has no theme service, so OSC 4/10/11/12 and DSR ?996n answer from the renderer's pushed attributes; the daemon uses the attributes selected by the Host. */
  installViewAttributeResponder(
    getBaseAttributes: () => TerminalViewAttributes | null,
  ): void {
    if (this.viewAttributeResponder) {
      return;
    }
    this.viewAttributeResponder = installTerminalViewAttributeResponder({
      parser: this.terminal.parser,
      getBaseAttributes,
      // emitQueryReply keeps replies in the per-chunk forwarding window, so seeded/replayed queries answer no one.
      emitReply: (reply) => this.emitQueryReply(reply),
    });
  }

  /** Sets cursor options so xterm answers DECSCUSR / DECRQM 12 renderer-true; per-PTY color overrides are dropped (a theme apply overwrites them anyway). */
  applyPushedViewAttributes(attributes: TerminalViewAttributes): void {
    if (this.disposed) {
      return;
    }
    this.cachedSnapshot = undefined;
    this.terminal.options.cursorStyle = attributes.cursorStyle;
    this.terminal.options.cursorBlink = attributes.cursorBlink;
    this.viewAttributeResponder?.clearColorOverrides();
  }

  private emitQueryReply(reply: string): void {
    if (this.queryReplyForwardingDepth > 0 && this.onQueryReply) {
      this.onQueryReply(reply);
    }
  }

  write(data: string, opts: HeadlessEmulatorWriteOptions = {}): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }

    this.cachedSnapshot = undefined;
    const forwardQueryReplies = opts.forwardQueryReplies === true;
    if (this.tryWriteSync(data, { forwardQueryReplies })) {
      return Promise.resolve();
    }
    // Why the sentinel: xterm parses writes async, so its zero-byte callback fires in FIFO order to open the window at exactly this chunk.
    if (forwardQueryReplies) {
      this.terminal.write("", () => {
        this.queryReplyForwardingDepth += 1;
      });
    }
    return new Promise<void>((resolve) => {
      this.terminal.write(data, () => {
        this.cachedSnapshot = undefined;
        if (forwardQueryReplies) {
          this.queryReplyForwardingDepth -= 1;
        }
        this.partialEscapeTail = advancePartialEscapeTail(
          this.partialEscapeTail,
          data,
        );
        resolve();
      });
    });
  }

  private tryWriteSync(
    data: string,
    opts: HeadlessEmulatorWriteOptions = {},
  ): boolean {
    const forwardQueryReplies = opts.forwardQueryReplies === true;
    if (forwardQueryReplies) {
      this.queryReplyForwardingDepth += 1;
    }
    // Why: restore snapshots are requested right after PTY bursts; queued writes could snapshot half-cleared TUI rows.
    try {
      if (!writeSynchronously(this.terminal, data)) return false;
    } finally {
      if (forwardQueryReplies) {
        this.queryReplyForwardingDepth -= 1;
      }
    }
    this.partialEscapeTail = advancePartialEscapeTail(
      this.partialEscapeTail,
      data,
    );
    return true;
  }

  resize(cols: number, rows: number): void {
    if (this.disposed) {
      return;
    }
    // Why gated: restored OSC-8 ranges are row-indexed, so a reflow
    // invalidates them — but a resize to the size already applied is not a
    // reflow. Cold restore seeds the ranges and then replays records that
    // resize, and same-size records reach the durable log because every
    // attach re-asserts the pane's dimensions, so clearing unconditionally
    // dropped the links a restore had just recovered.
    if (this.terminal.cols === cols && this.terminal.rows === rows) {
      return;
    }
    this.cachedSnapshot = undefined;
    this.restoredOscLinks = [];
    this.terminal.resize(cols, rows);
  }

  getSnapshot(opts: { scrollbackRows?: number } = {}): TerminalSnapshot {
    if (this.cachedSnapshot && this.cachedSnapshot.rows === opts.scrollbackRows)
      return this.cachedSnapshot.value;
    const modes = this.getModes();
    // Why absolute: relative cursor restore is off by a column after a wrap-pending final row; saved-cursor rides along for DECRC.
    const serializedAnsi = serializeWithAbsoluteCursor(
      this.serializer,
      this.terminal,
      { scrollback: opts.scrollbackRows },
      readSavedCursorRegister(this.terminal),
    );
    const { snapshotAnsi, scrollbackAnsi } = splitTerminalSnapshotAnsi(
      serializedAnsi,
      modes,
    );
    const snapshot: TerminalSnapshot = {
      snapshotAnsi,
      scrollbackAnsi,
      oscLinks: collectHeadlessOscLinkRanges(
        this.terminal,
        opts.scrollbackRows,
        this.restoredOscLinks,
      ),
      rehydrateSequences: buildRehydrateSequences(modes),
      ...buildFrameRestoreSnapshotFields(this.serializer, this.terminal, modes),
      modes,
      cols: this.terminal.cols,
      rows: this.terminal.rows,
      scrollbackLines: this.terminal.buffer.normal.length - this.terminal.rows,
      // Why written LAST by the restorer: the next live chunk must complete this dangling sequence, not render it literally (Bug E / #7329).
      ...(this.partialEscapeTail.length > 0
        ? { pendingEscapeTailAnsi: this.partialEscapeTail }
        : {}),
    };
    this.cachedSnapshot = { rows: opts.scrollbackRows, value: snapshot };
    return snapshot;
  }

  getScreenState(): DaemonScreenState {
    const { cursorX, cursorY } = this.terminal.buffer.active;
    return {
      cursorX,
      cursorY,
      showCursor: this.showCursor,
      visibleLines: this.getVisibleLines(),
    };
  }

  getVisibleLines(): string[] {
    const buffer = this.terminal.buffer.active;
    const lines: string[] = [];
    for (
      let row = buffer.viewportY;
      row < buffer.viewportY + this.terminal.rows;
      row += 1
    ) {
      lines.push(
        (buffer.getLine(row)?.translateToString(true) ?? "").trimEnd(),
      );
    }
    while (lines.at(-1) === "") lines.pop();
    return lines;
  }

  /** Zero-based row of the active xterm buffer cursor. */
  getCursorRow(): number {
    return this.terminal.buffer.active.cursorY;
  }

  get showCursor(): boolean {
    return this.terminal.modes.showCursor;
  }

  setRestoredOscLinks(links: TerminalOscLinkRange[] | undefined): void {
    this.cachedSnapshot = undefined;
    this.restoredOscLinks = links?.slice() ?? [];
  }

  dispose(): void {
    this.disposed = true;
    this.terminal.dispose();
  }

  getModes(): TerminalModes {
    return readTerminalModes(this.terminal);
  }
}
