import {
  evaluateRepeatedOutput,
  type RepeatedOutputTracker,
} from "@iori/protocol";
import type { TerminalSession } from "./terminal-session.ts";

function active(session: TerminalSession) {
  return (
    session.pty &&
    !session.ptyExited &&
    !session.stopped &&
    !session.setup &&
    session.cli &&
    session.cliStatus?.state === "active" &&
    session.cliStatus.stalledSince === undefined
  );
}

export class CliRepeatedOutputMonitor {
  readonly #sessions: ReadonlyMap<string, TerminalSession>;
  readonly #visibleLines: (id: string) => Promise<string[] | undefined>;
  readonly #changed: (session: TerminalSession) => void;
  readonly #trackers = new WeakMap<TerminalSession, RepeatedOutputTracker>();
  #timer?: NodeJS.Timeout;

  constructor(
    sessions: ReadonlyMap<string, TerminalSession>,
    visibleLines: (id: string) => Promise<string[] | undefined>,
    changed: (session: TerminalSession) => void,
  ) {
    this.#sessions = sessions;
    this.#visibleLines = visibleLines;
    this.#changed = changed;
  }

  setEnabled(enabled: boolean): void {
    if (enabled === Boolean(this.#timer)) return;
    if (enabled) {
      const pollMs = Number(process.env.IORI_TEST_REPEATED_OUTPUT_POLL_MS);
      this.#timer = setInterval(
        () => {
          for (const session of this.#sessions.values())
            if (active(session)) void this.#sample(session);
        },
        Number.isFinite(pollMs) && pollMs > 0 ? pollMs : 5_000,
      );
      this.#timer.unref();
    } else {
      clearInterval(this.#timer);
      this.#timer = undefined;
    }
    for (const session of this.#sessions.values()) this.reset(session);
  }

  repeatingSince(session: TerminalSession): number | undefined {
    return this.#trackers.get(session)?.repeatingSince;
  }

  reset(session: TerminalSession): void {
    const repeating = this.repeatingSince(session) !== undefined;
    // Ignore output that was already on screen when monitoring started or
    // the user intervened. Never retain its text across a reset.
    if (this.#timer && session.cli && session.lastOutputAt !== undefined)
      this.#trackers.set(session, { lastOutputAt: session.lastOutputAt });
    else this.#trackers.delete(session);
    if (repeating) this.#changed(session);
  }

  async #sample(session: TerminalSession): Promise<void> {
    const { lastOutputAt } = session;
    if (lastOutputAt === undefined) return;
    const previous = this.#trackers.get(session);
    if (previous && lastOutputAt <= previous.lastOutputAt) {
      if (previous.pendingSignature) this.reset(session);
      return;
    }
    // Replacing the tracker invalidates any read in flight, including one
    // started before input, a CLI state change or a disable/enable cycle.
    const reading = { ...previous, lastOutputAt };
    this.#trackers.set(session, reading);
    const lines = await this.#visibleLines(session.record.id).catch(
      () => undefined,
    );
    if (this.#trackers.get(session) !== reading || !active(session)) return;
    const result = evaluateRepeatedOutput(previous, {
      lines: lines ?? [],
      lastOutputAt,
      now: Date.now(),
    });
    this.#trackers.set(session, result.tracker);
    if (previous?.repeatingSince !== result.repeatingSince)
      this.#changed(session);
  }
}
