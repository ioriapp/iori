import { randomUUID } from "node:crypto";
import type {
  TeamNotifyAck,
  TeamNotifyBatch,
} from "../cli/team-notify-broker.ts";
import {
  teamOfficialNotice,
  type CliSummary,
  type TerminalPendingNotification,
} from "@iori/protocol";
import type * as pty from "node-pty";
import { cliDefinitions, definitionInfo } from "../cli/definitions.ts";
import type { HookState } from "../cli/hooks.ts";
import type { TeamInputKey } from "../teams/commands.ts";
import type { TerminalSession } from "./terminal-session.ts";
import { terminalSubmitPaste } from "./terminal-submit.ts";
import {
  isApprovalAnswer,
  isInterruptKey,
  plainKey,
  pressedKeys,
} from "./user-input-guard.ts";
// Idle text-only Claude/Codex samples redraw in <=49ms; allow margin for output gaps.
const SUBMIT_QUIET_MS = 100;
const SUBMIT_NO_OUTPUT_MS = 300;
// Working Claude pauses <=442ms (p90 114ms); cap continuous redraw at 500ms.
const SUBMIT_MAX_WAIT_MS = 500;
function terminalInputKeySequence(
  key: TeamInputKey,
  applicationCursor: boolean,
): string {
  switch (key) {
    case "enter":
      return "\r";
    case "escape":
      return "\u001b";
    case "up":
      return applicationCursor ? "\u001bOA" : "\u001b[A";
    case "down":
      return applicationCursor ? "\u001bOB" : "\u001b[B";
    case "tab":
      return "\t";
    case "ctrl-c":
      return "\u0003";
  }
}
export function noteApprovalInput(runtime: TerminalSession, key: string) {
  if (!runtime.awaitingApprovalAnswer) return;
  // A single question hook can cover several answers. An approval, however,
  // can stay in "waiting" while the tool runs and the user writes a draft.
  const answered =
    runtime.cliStatus?.attention?.kind === "question"
      ? isInterruptKey(key)
      : isApprovalAnswer(key);
  if (answered) runtime.awaitingApprovalAnswer = false;
}
export function initialPromptReadyWhen(runtime: TerminalSession) {
  const definition = cliDefinitions.find((item) => item.id === runtime.cli?.id);
  const prompt =
    definition && definitionInfo(definition)?.file.launch.initialPrompt;
  return prompt?.mode === "paste" ? prompt.readyWhen : undefined;
}

type PendingLine = TerminalSession["pendingLines"][number];
export function isParentNotice(line?: PendingLine) {
  return (
    line?.deliveryId?.startsWith("parent-notice:") ||
    line?.deliveryId?.startsWith("parent-resume:")
  );
}

interface InputEvents {
  notifyAvailable(session: TerminalSession): void;
  stopping(): boolean;
  noteCliInput(
    session: TerminalSession,
    preserveBackgroundTasks?: boolean,
    userInput?: boolean,
  ): void;
  updateCliState(
    session: TerminalSession,
    state?: HookState,
    publishTerminalUpdate?: boolean,
  ): void;
  saveCli(session: TerminalSession): void;
  pendingChanged(session: TerminalSession): void;
  flushInput(session: TerminalSession): Promise<void>;
  reportRuntimeError(session: TerminalSession): void;
  delivered(id: string): void;
  rejected(id: string): void;
}
export class CliInput {
  readonly #events: InputEvents;
  constructor(events: InputEvents) {
    this.#events = events;
  }
  async sendCliInput(
    runtime: TerminalSession | undefined,
    input:
      | { text: string; enter?: boolean }
      | { key: TeamInputKey }
      | { sequence: string },
  ): Promise<boolean> {
    if (
      !runtime?.pty ||
      !runtime.cli ||
      runtime.stopped ||
      this.#events.stopping() ||
      runtime.ptyExited
    )
      return false;
    if ("text" in input && input.enter) {
      return this.submit(
        runtime,
        input.text,
        () => this.#events.noteCliInput(runtime),
        undefined,
        { holdOnWait: false, rawSingleLine: true },
      );
    }
    return runtime.runSerial(async () => {
      if (
        runtime.stopped ||
        this.#events.stopping() ||
        runtime.ptyExited ||
        !runtime.pty ||
        !runtime.cli
      )
        return false;
      const data =
        "sequence" in input
          ? input.sequence
          : "key" in input
            ? terminalInputKeySequence(
                input.key,
                runtime.modes.applicationCursor,
              )
            : /[\r\n]/u.test(input.text)
              ? terminalSubmitPaste(input.text, runtime.modes.bracketedPaste)
              : input.text;
      await runtime.pty.write(data);
      const pressed = plainKey(pressedKeys(data));
      noteApprovalInput(runtime, pressed);
      this.#events.noteCliInput(runtime);
      this.#events.updateCliState(
        runtime,
        runtime.hooks?.onInput?.(pressed, runtime.cliStatus),
      );
      return true;
    });
  }

  async sendLine(
    runtime: TerminalSession | undefined,
    line: string,
    delivered?: () => void,
    deliveryId?: string,
    notification?: Omit<TerminalPendingNotification, "id">,
  ): Promise<"queued" | "delivered"> {
    const stopped = () => {
      if (deliveryId) this.#events.rejected(deliveryId);
      return new Error("CLI is stopped. Resume the parent conversation first.");
    };
    if (!runtime?.pty || !runtime.cli) throw stopped();
    const target = runtime.pty;
    const cli = runtime.cli;
    let wasDelivered = false;
    const message = {
      line,
      notification: notification
        ? { ...notification, id: randomUUID() }
        : undefined,
      delivered: () => {
        wasDelivered = true;
        delivered?.();
      },
      deliveryId,
    };
    const ready = await runtime.runSerial(async () => {
      await runtime.ready;
      if (
        runtime.pty !== target ||
        runtime.cli !== cli ||
        runtime.stopped ||
        runtime.ptyExited
      )
        throw stopped();
      runtime.pendingLines.push(message);
      if (isParentNotice(message)) runtime.officialWakePending = false;
      this.#events.pendingChanged(runtime);
      this.sendPendingLines(runtime);
      if (!runtime.delivery || !this.#readyToDeliver(runtime)) return false;
      return {
        delivery: runtime.delivery!,
        held: runtime.deliveryHeld!.promise,
      };
    });
    if (!ready) return "queued";
    // Output parsing shares the serial queue, so delivery must wait outside it.
    const held = await Promise.race([
      ready.held.then(() => true),
      ready.delivery.then(() => false),
    ]);
    if (wasDelivered) return "delivered";
    if (held || runtime.pendingLines.includes(message)) return "queued";
    throw new Error(
      "Input delivery was interrupted. Check the CLI screen before continuing.",
    );
  }

  async sendNotifications(runtime?: TerminalSession) {
    const remaining = () => runtime?.pendingNotifications?.items.length ?? 0;
    if (!runtime) return { sent: false, remaining: 0 };
    const attempt = await runtime.runSerial(() => {
      const first = runtime.pendingLines.find((line) => line.notification);
      if (
        !first ||
        runtime.pendingLines.some(
          (line) => line.officialState === "in_flight",
        ) ||
        !runtime.pendingNotifications ||
        !this.#readyToDeliver(runtime, { ignoreInputGuard: true })
      )
        return;
      if (isParentNotice(first) && runtime.officialNotifyMode) {
        const batchId = first.officialBatchId;
        for (const line of runtime.pendingLines) {
          if (line !== first && (!batchId || line.officialBatchId !== batchId))
            continue;
          line.manual = true;
          line.officialState = undefined;
          line.officialBatchId = undefined;
        }
        runtime.officialWakePending = false;
      }
      runtime.inputGuard.clear();
      this.#events.saveCli(runtime);
      runtime.submissionStateChanged?.();
      const started = (first.started ??= Promise.withResolvers<boolean>());
      this.sendPendingLines(runtime);
      return {
        started: started.promise,
        delivery: runtime.delivery!,
        held: runtime.deliveryHeld!.promise,
      };
    });
    if (!attempt) return { sent: false, remaining: remaining() };
    // Never wait for a later approval or for the rest of the queue.
    const sent = await Promise.race([
      attempt.started,
      attempt.delivery.then(() => false),
      attempt.held.then(() => false),
    ]);
    return { sent, remaining: remaining() };
  }

  submit(
    runtime: TerminalSession,
    text: string,
    beforeWrite?: () => void,
    onAccepted?: () => void,
    options?: {
      automatic?: TerminalSession["pendingLines"][number];
      holdOnWait?: boolean;
      rawSingleLine?: boolean;
      preserveBackgroundTasks?: boolean;
      userInput?: boolean;
    },
  ): Promise<boolean> {
    const holdOnWait = options?.holdOnWait !== false;
    const child = runtime.pty;
    const cli = runtime.cli;
    const automatic = options?.automatic;
    const submission = (runtime.submission ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        let timer: NodeJS.Timeout | undefined;
        let deadline: NodeJS.Timeout | undefined;
        let output: pty.IDisposable | undefined;
        let exit: pty.IDisposable | undefined;
        if (!child) return false;
        let exited = false;
        // Only explicit input can answer an open question or approval.
        let writtenWhileWaiting = false;
        let writtenCli: CliSummary | undefined;
        let settle!: () => void;
        const redrawn = new Promise<void>((resolve) => {
          settle = resolve;
        });
        try {
          await runtime.runSerial(async () => {
            if (
              runtime.stopped ||
              this.#events.stopping() ||
              runtime.ptyExited ||
              runtime.pty !== child ||
              (automatic &&
                (runtime.cli !== cli ||
                  runtime.pendingLines[0] !== automatic ||
                  !this.#readyToDeliver(runtime)))
            )
              return;

            output = child.onData(() => {
              if (
                runtime.stopped ||
                this.#events.stopping() ||
                runtime.ptyExited
              ) {
                settle();
                return;
              }
              if (timer) clearTimeout(timer);
              timer = setTimeout(settle, SUBMIT_QUIET_MS);
            });
            exit = child.onExit(() => {
              exited = true;
              settle();
              runtime.submissionStateChanged?.();
            });
            if (automatic) {
              runtime.automaticDeliveryActive = true;
              runtime.automaticDeliveryResult = undefined;
              runtime.wakeAutomatic = settle;
            }
            beforeWrite?.();
            writtenWhileWaiting =
              !automatic && runtime.cliStatus?.state === "waiting";
            writtenCli = runtime.cli;
            deadline = setTimeout(settle, SUBMIT_MAX_WAIT_MS);
            const payload =
              options?.rawSingleLine && !/[\r\n]/u.test(text)
                ? text
                : terminalSubmitPaste(text, runtime.modes.bracketedPaste);
            try {
              await child.write(payload);
              automatic?.started?.resolve(true);
            } catch (error) {
              automatic?.started?.reject(error);
              throw error;
            }
            if (!options?.userInput)
              this.#events.noteCliInput(
                runtime,
                options?.preserveBackgroundTasks,
              );
            onAccepted?.();
            if (!timer) timer = setTimeout(settle, SUBMIT_NO_OUTPUT_MS);
          });
          if (!output) return false;
          await redrawn;
          if (timer) clearTimeout(timer);
          if (deadline) clearTimeout(deadline);
          output.dispose();
          for (;;) {
            let changed!: Promise<void>;
            const sent = await runtime.runSerial(async () => {
              if (
                exited ||
                runtime.stopped ||
                this.#events.stopping() ||
                runtime.ptyExited ||
                runtime.pty !== child ||
                (automatic && runtime.cli !== cli) ||
                // The CLI ended while the Enter was held; do not reach the shell.
                (writtenCli && !runtime.cli)
              )
                return false;
              if (automatic && runtime.automaticDeliveryResult)
                return runtime.automaticDeliveryResult === "submitted";
              if (
                holdOnWait &&
                !writtenWhileWaiting &&
                (automatic
                  ? !runtime.canSendNow || runtime.inputGuard.blocksDelivery
                  : runtime.cliStatus?.state === "waiting")
              ) {
                // Release callers even if an approval opens during redraw.
                if (runtime.deliveryHeld) {
                  runtime.deliveryHeld.resolve();
                  runtime.deliveryHeld = Promise.withResolvers<void>();
                }
                // Hooks and lifecycle changes wake this wait outside the serial queue.
                changed = new Promise<void>((resolve) => {
                  runtime.submissionStateChanged = resolve;
                });
                return undefined;
              }
              await child.write("\r");
              if (runtime.awaitingApprovalAnswer)
                noteApprovalInput(runtime, "\r");
              else runtime.inputGuard.submitted();
              if (automatic && !runtime.bufferedUserInput.length)
                runtime.automaticDeliveryActive = false;
              const inputState = runtime.hooks?.onInput?.(
                "\r",
                runtime.cliStatus,
              );
              if (options?.userInput) {
                this.#events.updateCliState(runtime, inputState, false);
                this.#events.noteCliInput(
                  runtime,
                  options.preserveBackgroundTasks,
                  true,
                );
              } else {
                this.#events.noteCliInput(
                  runtime,
                  options?.preserveBackgroundTasks,
                );
                this.#events.updateCliState(runtime, inputState);
              }
              return true;
            });
            if (sent !== undefined) {
              if (sent && automatic && runtime.bufferedUserInput.length) {
                const settled = Promise.withResolvers<void>();
                runtime.wakeAutomatic = settled.resolve;
                output = child.onData(() => settled.resolve());
                timer = setTimeout(settled.resolve, 60);
                await settled.promise;
              }
              return sent;
            }
            await changed;
          }
        } finally {
          if (timer) clearTimeout(timer);
          if (deadline) clearTimeout(deadline);
          output?.dispose();
          exit?.dispose();
          runtime.submissionStateChanged = undefined;
          if (automatic && runtime.automaticDeliveryActive) {
            await runtime.runSerial(async () => {
              if (runtime.cli !== cli || runtime.pty !== child) return;
              runtime.automaticDeliveryActive = false;
              await this.#events.flushInput(runtime);
            });
          }
          if (automatic) runtime.wakeAutomatic = undefined;
        }
      });
    runtime.submission = submission;
    void submission
      .finally(() => {
        if (runtime.submission === submission) runtime.submission = undefined;
      })
      .catch(() => {});
    return submission;
  }

  sendInitialInput(runtime: TerminalSession): void {
    if (runtime.setup || !runtime.cliReady || !runtime.initialInput) return;
    // One assignment may include several instructions. Its single receipt
    // follows the pasted line into the durable queue across Host restarts.
    const id = runtime.initialDeliveryIds?.[0];
    const assignment = id?.startsWith("assignment:") ? id : undefined;
    runtime.pendingLines.unshift({
      line: runtime.initialInput,
      deliveryId: assignment,
    });
    if (assignment) runtime.initialDeliveryIds = undefined;
    runtime.initialInput = undefined;
    this.sendPendingLines(runtime);
  }

  readyForOfficialNotify(runtime: TerminalSession) {
    const first = runtime.pendingLines.find(
      (line) => line.officialState !== "uncertain",
    );
    return !!(
      runtime.officialNotifyMode &&
      runtime.officialNotifyConnected &&
      !runtime.officialNotifyDisabled &&
      runtime.teamOptions &&
      !runtime.teamOptions.role &&
      !runtime.teamChild &&
      !runtime.teamUnrestored &&
      runtime.cli &&
      runtime.pty &&
      !runtime.ptyExited &&
      !runtime.stopped &&
      !this.#events.stopping() &&
      !runtime.setup &&
      runtime.cliReady &&
      !runtime.initialInput &&
      runtime.canSendNow &&
      !runtime.automaticDeliveryActive &&
      isParentNotice(first) &&
      !first?.manual &&
      !first?.officialState &&
      !runtime.pendingLines.some(
        (line) =>
          line.officialState === "in_flight" ||
          line.officialState === "dispatched",
      )
    );
  }

  // All batch mutations run in the same serial queue as the final PTY write check.
  takeOfficial(runtime: TerminalSession): TeamNotifyBatch | undefined {
    runtime.officialWakePending = false;
    if (!this.readyForOfficialNotify(runtime)) return;
    const batchId = randomUUID();
    let count = 0;
    let hasHealthCheck = false;
    let contiguous = true;
    for (const line of runtime.pendingLines) {
      if (!isParentNotice(line) || line.manual) {
        contiguous = false;
        continue;
      }
      // The summary covers all outstanding notices, but only new ones are sent.
      const kind = line.notification?.kind;
      hasHealthCheck ||= kind === "unresponsive" || kind === "check";
      count++;
      if (!contiguous || line.officialState) continue;
      line.officialBatchId = batchId;
      line.officialState =
        runtime.officialNotifyMode === "poll" ? "in_flight" : "dispatched";
    }
    this.#events.saveCli(runtime);
    return {
      batchId,
      count,
      hasHealthCheck,
      text: teamOfficialNotice(count, { hasHealthCheck }),
    };
  }

  disconnectOfficial(runtime: TerminalSession, batchId: string) {
    this.acknowledgeOfficial(runtime, { batchId, status: "uncertain" });
  }

  acknowledgeOfficial(runtime: TerminalSession, ack: TeamNotifyAck) {
    const batch = runtime.pendingLines.filter(
      (line) => line.officialBatchId === ack.batchId,
    );
    if (!batch.length) return;
    if (ack.status === "uncertain") {
      if (!batch.some((line) => line.officialState === "in_flight")) return;
      for (const line of batch) line.officialState = "uncertain";
    } else if (ack.status === "accepted") {
      runtime.pendingLines = runtime.pendingLines.filter(
        (line) => line.officialBatchId !== ack.batchId,
      );
      for (const line of batch) {
        line.delivered?.();
        if (line.deliveryId) this.#events.delivered(line.deliveryId);
      }
    } else {
      for (const line of batch) {
        line.officialBatchId = undefined;
        line.officialState = undefined;
      }
      if (ack.reason === "unsupported") runtime.officialNotifyDisabled = true;
    }
    this.#events.pendingChanged(runtime);
    this.sendPendingLines(runtime);
  }

  #readyToDeliver(
    runtime: TerminalSession,
    options?: { ignoreInputGuard?: boolean },
  ): boolean {
    const head = runtime.pendingLines[0];
    // Poll clients start listening before session_start. CLI readiness is the
    // fallback boundary for launches without a plugin, never a wall-clock delay.
    if (
      isParentNotice(head) &&
      !options?.ignoreInputGuard &&
      !head?.manual &&
      (head?.officialState ||
        (runtime.officialNotifyMode &&
          !runtime.officialNotifyDisabled &&
          (runtime.officialNotifyConnected ||
            runtime.officialNotifyReadyHint ||
            !runtime.cliReady ||
            runtime.initialInput)))
    )
      return false;
    const waitForBracketedPaste = cliDefinitions.find(
      (definition) => definition.id === runtime.cli?.id,
    )?.waitForBracketedPaste;
    return !(
      runtime.setup ||
      !runtime.canSendNow ||
      (!options?.ignoreInputGuard && runtime.inputGuard.blocksDelivery) ||
      runtime.automaticDeliveryActive ||
      (!runtime.cliReady &&
        runtime.pendingLines[0]?.deliveryId?.startsWith("parent-resume:")) ||
      (runtime.teamOptions &&
        ((waitForBracketedPaste &&
          (!runtime.inputModeReady ||
            // Startup probes can disable paste again before the input UI mounts.
            !runtime.modes.bracketedPaste)) ||
          (initialPromptReadyWhen(runtime) && !runtime.cliReady) ||
          (runtime.hooks?.isSessionStart && !runtime.cliReady))) ||
      !runtime.pty ||
      !runtime.cli ||
      runtime.stopped ||
      runtime.ptyExited ||
      this.#events.stopping()
    );
  }

  sendPendingLines(runtime: TerminalSession): void {
    if (this.readyForOfficialNotify(runtime)) {
      this.#events.notifyAvailable(runtime);
      return;
    }
    if (
      runtime.delivery ||
      !runtime.pendingLines.length ||
      !this.#readyToDeliver(runtime)
    )
      return;
    runtime.deliveryHeld = Promise.withResolvers<void>();
    runtime.delivery = (async () => {
      while (runtime.pendingLines.length && this.#readyToDeliver(runtime)) {
        const message = runtime.pendingLines[0]!;
        this.#events.saveCli(runtime);
        if (
          !(await this.submit(
            runtime,
            message.line,
            () => {
              // Once writing starts, an interrupted delivery must never be replayed.
              runtime.pendingLines.shift();
              this.#events.pendingChanged(runtime);
            },
            undefined,
            {
              automatic: message,
              // Internal reminders repeat until the CLI itself produces an event.
              preserveBackgroundTasks:
                message.deliveryId?.startsWith("background-wake:"),
            },
          ))
        ) {
          return;
        }
        message.delivered?.();
        if (message.deliveryId) this.#events.delivered(message.deliveryId);
        this.#events.saveCli(runtime);
      }
    })()
      .catch(() => this.#events.reportRuntimeError(runtime))
      .finally(() => {
        runtime.delivery = undefined;
        // A hook can clear the wait before this delivery has released the queue.
        runtime.deliveryHeld = undefined;
        this.sendPendingLines(runtime);
      });
  }
}
