import {
  buildTerminalSnapshotRestoreSequence,
  type CliStatus,
  type CliSummary,
  type TerminalViewAttributes,
  type TerminalPendingNotification,
} from "@iori/protocol";
import type { IDisposable } from "node-pty";
import type { StoredTerminal, StoredWorktreeSetup } from "../store.ts";
import type { CliHooks, ToolActivity } from "../cli/hooks.ts";
import type { PtyState } from "./daemon/protocol.ts";
import type { TerminalModes } from "./daemon/types.ts";
import type { LineEditorReady } from "./line-editor-ready.ts";
import type { TerminalSubscriber } from "./output-pump.ts";
import { UserInputGuard } from "./user-input-guard.ts";
import type { RemotePty, RemotePtys } from "./remote-pty.ts";
export interface TeamTerminalOptions {
  initialDelivered?: () => void;
  initialDeliveryIds?: string[];
  team: import("../cli/definitions.ts").TeamLaunch;
  env: Record<string, string>;
  conversation: string;
  parentRouteId?: string;
  teamId?: string;
  role?: string;
  child?: string;
}

export type TeamChildIdentity = { child: string; conversation: string };

export class TerminalSession {
  setup?: StoredWorktreeSetup;
  imageSequence: number;
  observedModel?: string;
  /** The conversation tokens that a CLI's plugin sent in the common shape;
   * used when its definition has no tokens script. */
  hookTokens?: {
    sessionId?: string;
    usage: import("@iori/protocol").TokenUsage;
  };
  teamOptions?: TeamTerminalOptions;
  teamChild?: TeamChildIdentity;
  teamUnrestored?: boolean;
  cliExitNotified?: boolean;
  initialInput?: string;
  initialInputTimer?: NodeJS.Timeout;
  initialArgumentDelivered?: () => void;
  initialReceipts?: Map<string, () => void>;
  initialDeliveryIds?: string[];
  inputGuard = new UserInputGuard();
  awaitingApprovalAnswer = false;
  composingSubscribers = new Set<TerminalSubscriber>();
  automaticDeliveryActive = false;
  automaticDeliveryResult?: "aborted" | "submitted";
  wakeAutomatic?: () => void;
  bufferedUserInput: { data: string; subscriber: TerminalSubscriber }[] = [];
  baselineTimer?: NodeJS.Timeout;
  baselineSequence?: number;
  delivery?: Promise<void>;
  deliveryHeld?: PromiseWithResolvers<void>;
  submission?: Promise<boolean>;
  submissionStateChanged?: () => void;
  cli?: CliSummary;
  cliStatus?: CliStatus;
  lastUserInputAt?: number;
  cliWorkGeneration?: string;
  toolActivity?: ToolActivity;
  lastOutputAt?: number;
  stallResetAt?: number;
  stallGeneration = 0;
  initialCliStall?: boolean;
  stallReason?: import("@iori/protocol").TeamStallReason;
  officialNotifyMode?: import("../cli/cli-launch.ts").CliLaunch["officialNotifyMode"];
  officialNotifyConnected = false;
  officialNotifyReadyHint = false;
  officialNotifyDisabled = false;
  officialNotifySessionId?: string;
  officialWakePending = false;
  stoppedDescendantSince?: Map<number, number>;
  waitPresentation?: {
    timer: NodeJS.Timeout;
    previous?: CliStatus;
  };
  pendingLines: {
    line: string;
    delivered?: () => void;
    deliveryId?: string;
    officialBatchId?: string;
    officialState?: "in_flight" | "dispatched" | "uncertain";
    manual?: boolean;
    notification?: TerminalPendingNotification;
    started?: PromiseWithResolvers<boolean>;
  }[] = [];
  cliReady = false;
  resumedSession = false;
  resumePromptReady = false;
  inputModeReady = false;
  initialPromptWorking?: boolean;
  initialPromptSignaled?: boolean;
  ptyExited = false;
  hooks?: CliHooks;
  approvalFile?: string;
  hookRoute?: { url: string; dispose: () => void };
  /** The non-secret command route inherited by this PTY. */
  commandSession?: string;
  hookObserver?: ReturnType<NonNullable<CliHooks["observe"]>>;
  titleLookup?: Promise<void>;
  pendingCliCommand?: string;
  lineEditorReady?: LineEditorReady;
  promptMarkerRepeats?: boolean;
  cliEnteredForeground?: boolean;
  userInputSinceActivity?: boolean;
  cliMarker?: string;
  shellReady?: boolean;
  record: StoredTerminal;
  modes: TerminalModes = {
    bracketedPaste: false,
    mouseTracking: false,
    mouseTrackingMode: "none",
    sgrMouseMode: false,
    sgrMousePixelsMode: false,
    applicationCursor: false,
    alternateScreen: false,
    kittyKeyboardFlags: 0,
  };
  showCursor = true;
  cwdReported = false;
  pty?: RemotePty;
  subscribers = new Set<TerminalSubscriber>();
  sequence = 0;
  sizeOwnerViewId = "";
  viewAttributes: TerminalViewAttributes | null = null;
  serial = Promise.resolve();
  notifications = Promise.resolve();
  #screen?: Promise<void>;
  readonly #remote: RemotePtys;
  get hasScreen() {
    return this.#screen !== undefined;
  }
  persistScheduled?: NodeJS.Timeout;
  persistGeneration = 0;
  persistDirty = false;
  stopped = false;
  dataDisposer?: IDisposable;
  exitDisposer?: IDisposable;
  /** The PTY is not being read because the shown view is behind. */
  backpressured = false;
  constructor(
    record: StoredTerminal,
    setup: StoredWorktreeSetup | undefined,
    remote: RemotePtys,
  ) {
    this.record = record;
    this.setup = setup;
    this.imageSequence = record.imageSequence;
    this.#remote = remote;
  }
  get ready() {
    const record = this.record;
    return (this.#screen ??= this.#remote.channel
      .call(
        "screen",
        record.id,
        record.cols,
        record.rows,
        record.snapshot
          ? buildTerminalSnapshotRestoreSequence(record.snapshot)
          : "",
        record.snapshot?.oscLinks,
      )
      .then((state) => this.applyDaemonState(state)));
  }
  async runSerial<T>(action: () => Promise<T> | T): Promise<T> {
    const run = this.serial.then(action, action);
    this.serial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  clearWaitingPresentation(): void {
    if (this.waitPresentation) clearTimeout(this.waitPresentation.timer);
    this.waitPresentation = undefined;
  }

  clearInitialInputTimer(): void {
    if (this.initialInputTimer) clearTimeout(this.initialInputTimer);
    this.initialInputTimer = undefined;
  }

  clearPersistTimer(): void {
    if (!this.persistScheduled) return;
    clearTimeout(this.persistScheduled);
    this.persistScheduled = undefined;
  }

  resetStallTracking(now = Date.now()): void {
    this.stallResetAt = now;
    this.stallGeneration += 1;
    this.stoppedDescendantSince?.clear();
  }

  applyDaemonState(state: PtyState): void {
    this.modes = state.modes;
    this.showCursor = state.showCursor;
  }

  configureTeam(options: TeamTerminalOptions) {
    const { team, env, conversation, role, teamId, child, parentRouteId } =
      options;
    this.teamOptions = {
      team,
      env,
      conversation,
      role,
      teamId,
      child,
      parentRouteId,
    };
    this.teamChild = child ? { child, conversation } : undefined;
    this.teamUnrestored = false;
  }

  detachPtyObservers() {
    this.dataDisposer?.dispose();
    this.exitDisposer?.dispose();
    this.dataDisposer = undefined;
    this.exitDisposer = undefined;
  }

  retireHook() {
    this.hookRoute?.dispose();
    this.hookRoute = undefined;
  }

  resetInput() {
    this.resumedSession = false;
    this.resumePromptReady = false;
    this.inputGuard = new UserInputGuard();
    this.awaitingApprovalAnswer = false;
    this.composingSubscribers.clear();
    this.automaticDeliveryActive = false;
    this.automaticDeliveryResult = undefined;
    this.wakeAutomatic?.();
    this.wakeAutomatic = undefined;
    this.bufferedUserInput = [];
    clearTimeout(this.baselineTimer);
    this.baselineTimer = undefined;
    this.baselineSequence = undefined;
    this.submissionStateChanged?.();
  }

  get canSendNow() {
    return (
      this.cliStatus?.state !== "waiting" && !this.composingSubscribers.size
    );
  }
  get pendingNotifications() {
    if (!this.cli || this.stopped || this.ptyExited || !this.pty) return;
    const items = this.pendingLines.flatMap((line) =>
      line.notification ? [line.notification] : [],
    );
    if (items.length) return { items, canSendNow: this.canSendNow };
  }

  clearCli(retireHook: boolean) {
    this.resetInput();
    this.officialNotifyMode = undefined;
    this.officialNotifySessionId = undefined;
    this.officialNotifyConnected = false;
    this.officialNotifyReadyHint = false;
    this.officialNotifyDisabled = false;
    this.officialWakePending = false;
    this.teamOptions = undefined;
    this.teamChild = undefined;
    this.teamUnrestored = false;
    this.initialReceipts = undefined;
    this.initialArgumentDelivered = undefined;
    this.initialDeliveryIds = undefined;
    this.approvalFile = undefined;
    this.hookObserver?.dispose();
    this.hookObserver = undefined;
    if (retireHook) this.retireHook();
    else this.hookRoute = undefined;
    this.hooks = undefined;
    this.toolActivity = undefined;
    this.clearWaitingPresentation();
    this.cliStatus = undefined;
    this.resetStallTracking();
    this.lastOutputAt = undefined;
    this.pendingLines = [];
    this.clearInitialInputTimer();
    this.initialInput = undefined;
    this.cliReady = false;
    this.initialPromptWorking = false;
    this.initialPromptSignaled = false;
    this.cli = undefined;
    this.observedModel = undefined;
  }
}
