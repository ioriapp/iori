import { setTimeout as delay } from "node:timers/promises";
import {
  TerminalSession,
  type TeamTerminalOptions as SessionTeamOptions,
} from "./terminal-session.ts";
export type TeamTerminalOptions = SessionTeamOptions & {
  /** The conversation switch publishes the new parent and saves the operation result. */
  handoff?: boolean;
};
import {
  queueFrame,
  queueOutput,
  allBehind,
  resumeIfCaughtUp,
  detachSubscriber,
  abortStream,
  sendTerminalError,
  OUTPUT_HIGH_WATERMARK,
  OVERFLOW_RESET_CODE,
  type TerminalSubscriber,
  type NativeBiStream,
  type NativeConnection,
} from "./output-pump.ts";
import { hookInstallContext } from "../cli/hook-install.ts";
import { TeamNotifyBroker } from "../cli/team-notify-broker.ts";
import { ApprovalBroker } from "../cli/approval-broker.ts";
import {
  CliInput,
  initialPromptReadyWhen,
  isParentNotice,
  noteApprovalInput,
} from "./cli-input.ts";
import { commitAtomicFile } from "../fs/atomic-write.ts";
import { restoreIssueSetups } from "../automations/issue-setup.ts";
import { copyDeliveryFile } from "../fs/delivery-file.ts";
import { teamRequestPrompt } from "../cli/team-rules.ts";
import { filterKittyKeyReleases } from "./kitty-key-release.ts";
import {
  plainKey,
  isInterruptKey,
  isUserKey,
  isApprovalAnswer,
  pressedKeys,
} from "./user-input-guard.ts";
import { CliRepeatedOutputMonitor } from "./cli-repeated-output-monitor.ts";
import { CliStallMonitor } from "./cli-stall-monitor.ts";
import type { TeamInputKey } from "../teams/commands.ts";
import { trustTeamWorkspace } from "../teams/workspace-trust.ts";
import { teamPlanSummary } from "../teams/plan.ts";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { realpath, stat, mkdir, open, rm } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { RemotePtys } from "./remote-pty.ts";
import type { PtyScreen } from "./daemon/protocol.ts";
import {
  commandKey,
  type CommandCaller,
  type CliCaller,
} from "../teams/local-command.ts";
import {
  encodeFrame,
  notificationText,
  MAX_TERMINAL_SNAPSHOT_LINES,
  terminalClientMessageSchema,
  type Event,
  type CliStatus,
  type Response,
  type TeamStallReason,
  type TerminalImageExtension,
  type TerminalClientMessage,
  type TerminalClosedResult,
  type TerminalCreatedResult,
  type TerminalDefaultShellResult,
  type TerminalListResult,
  type TerminalOpenStream,
  type TerminalServerMessage,
  type TerminalSnapshot as WireSnapshot,
  type TerminalSummary,
  type TerminalPendingNotification,
  type TerminalViewAttributes,
  type TerminalWindowsPty,
} from "@iori/protocol";
/** Shell argv for a managed CLI or worktree setup command. Shared with native
 * verification so the shell-to-CLI boundary uses the product's launch shape. */
export function managedCommandArguments(
  command: string,
  shell: ShellDefinition,
): string[] | string {
  const dialect = shellDialect(shell);
  return dialect === "powershell"
    ? ["-NoLogo", "-Command", command]
    : dialect === "cmd"
      ? `/s /c "${command}"`
      : ["-l", "-i", "-c", command];
}

import type { CliLaunch } from "../cli/cli-launch.ts";
import type { StoredCli, StoredCommand } from "../store/terminals.ts";
import type { workspacePaths } from "../worktree-ports.ts";
import type {
  HostStore,
  StoredTerminal,
  StoreContext,
  WorktreeSetup,
} from "../store.ts";

import type { TerminalSnapshot } from "./daemon/types.ts";
import type {
  OscEvent,
  ParserEvent,
  ParserSubscriptions,
} from "./daemon/parser-events.ts";
import { applyTerminalMetadata } from "./terminal-metadata.ts";

export const TERMINAL_PARSER_SUBSCRIPTIONS: ParserSubscriptions = {
  osc: [0, 2, 7, 133, 7501],
  csi: [{ prefix: "?", final: "h" }],
};
import {
  buildProcessBoundaryGround,
  ABORT_TRUNCATED_CONTROL_STRING,
} from "./shared/terminal-mode-reset-profiles.ts";
import {
  buildFreshShellViewportBlankingSequence,
  buildTerminalRestartRecoverySequence,
} from "./restart-sequence.ts";
import {
  getHomeDirectory,
  getWindowsPtyCompatibility,
  getWindowsPtySpawnOptions,
  isWindowsHost,
  ptyEnvironment,
  type ShellDefinition,
} from "./platform.ts";
import { discoverShells, resolveShell } from "./shells.ts";

import { shellActivity, type ShellActivity } from "./shell-activity.ts";

import { ToolActivity, type HookState } from "../cli/hooks.ts";
import { cliDefinitions, withCurrentCliIcon } from "../cli/definitions.ts";
import { osc7501Fields } from "../cli/osc7501.ts";
import type { CliRegistry } from "../cli/registry.ts";
import { readCommonHook } from "../cli/common-hook.ts";
import {
  conversationTitle,
  isGenericTitle,
  userPromptFromHook,
} from "../cli/title.ts";
export type RuntimeCli = Pick<
  CliRegistry,
  | "launch"
  | "refreshUsage"
  | "resolveUsageTargetFor"
  | "resumeWithTeamPrompt"
  | "sessionTitle"
>;
import {
  withCommandPath,
  cliStartup,
  resolveShellCommand,
  shellCommand,
  shellDialect,
} from "../cli/shell-command.ts";
import { startupArgumentWords } from "../cli/team-startup-arguments.ts";
import { LineEditorReady } from "./line-editor-ready.ts";
import { shellOwnsForeground } from "./linux-foreground.ts";
import { ShellIntegration } from "./shell-integration.ts";

const SCROLLBACK_LINES = MAX_TERMINAL_SNAPSHOT_LINES;

const CHECKPOINT_INTERVAL_MS = 5_000;
// Automatic permission replies were observed at ~100ms. Only presentation waits;
// input delivery and submission must see the waiting state immediately.
const CLI_WAIT_PRESENTATION_MS = 1_000;
// Pi enabled paste in its first output (184–249ms after spawn); a plain-input
// CLI drew its screen in one chunk (23–25ms). No startup output gaps preceded
// readiness in those samples. Allow 300ms of quiet for CLIs without a signal.
const INITIAL_INPUT_QUIET_MS = 300;
const PROMPT_TITLE_READ_BYTES = 16 * 1024;
const RESTART_SEPARATOR_TEXT = "Host の再起動で前の shell は終了しました";

async function readTextHead(
  path: string | undefined,
): Promise<string | undefined> {
  if (!path) return undefined;
  try {
    const file = await open(path, "r");
    try {
      const info = await file.stat();
      if (!info.isFile()) return undefined;
      const buffer = Buffer.alloc(Math.min(info.size, PROMPT_TITLE_READ_BYTES));
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead).toString("utf8");
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

type FrameReader = () => Promise<unknown | undefined>;
type Publish = (event: Event) => void;

async function shellIdle(
  pid: number,
  shell: ShellDefinition,
): Promise<boolean | undefined> {
  if (!isWindowsHost()) return shellOwnsForeground(pid);
  const activity = await shellActivity(pid, {
    name: false,
    shellExecutable: shell.executable,
  });
  return activity.unknown ? undefined : !activity.busy;
}

function success<T>(result: T): Response<T> {
  return { ok: true, result };
}

function failed(code: "invalid_request" | "internal_error"): Response<never> {
  return { ok: false, error: { code } };
}

// Some CLIs enable paste on startup dialogs before SessionStart. Only skip
// that hook on a known resume path with no initial request to acknowledge.
function canResumeWithoutSessionStart(runtime: TerminalSession): boolean {
  return (
    !runtime.initialInput &&
    !runtime.initialDeliveryIds?.length &&
    cliDefinitions.find((d) => d.id === runtime.cli?.id)
      ?.resumeSkipsSessionStart === true
  );
}

function osc7501ResumeState(event: OscEvent, cliId: string | undefined) {
  if (event.number !== 7501) return;
  const fields = osc7501Fields(event.data);
  const app = fields?.get("app");
  if (app === undefined || app === cliId) return fields?.get("state");
}

function toSummary(
  record: StoredTerminal,
  cwdFromShell = false,
): TerminalSummary {
  return {
    id: record.id,
    createdAt: record.createdAt,
    shell: record.shell,
    cwd: record.cwd,
    ...(cwdFromShell ? { cwdFromShell } : {}),
    title: record.title,
    state: record.state,
    exitCode: record.exitCode ?? null,
    cols: record.cols,
    rows: record.rows,
    lastDesktopSize: record.lastDesktopSize,
    restartPending: record.restartPending,
  };
}

function sameViewAttributes(
  left: TerminalViewAttributes | null,
  right: TerminalViewAttributes,
): boolean {
  if (
    !left ||
    left.colorSchemeMode !== right.colorSchemeMode ||
    left.cursorStyle !== right.cursorStyle ||
    left.cursorBlink !== right.cursorBlink ||
    left.ansi.length !== right.ansi.length
  ) {
    return false;
  }
  const sameRgb = (
    a: TerminalViewAttributes["foreground"],
    b: TerminalViewAttributes["foreground"],
  ) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  if (
    !sameRgb(left.foreground, right.foreground) ||
    !sameRgb(left.background, right.background) ||
    !sameRgb(left.cursor, right.cursor)
  ) {
    return false;
  }
  return left.ansi.every((color, index) => sameRgb(color, right.ansi[index]!));
}

function toWireSnapshot(snapshot: TerminalSnapshot): WireSnapshot {
  return {
    snapshotAnsi: snapshot.snapshotAnsi,
    scrollbackAnsi: snapshot.scrollbackAnsi,
    ...(snapshot.oscLinks === undefined ? {} : { oscLinks: snapshot.oscLinks }),
    ...(snapshot.frameRestoreAnsi === undefined
      ? {}
      : { frameRestoreAnsi: snapshot.frameRestoreAnsi }),
    rehydrateSequences: snapshot.rehydrateSequences,
    modes: snapshot.modes,
    cols: snapshot.cols,
    rows: snapshot.rows,
    ...(snapshot.pendingEscapeTailAnsi === undefined
      ? {}
      : { pendingEscapeTailAnsi: snapshot.pendingEscapeTailAnsi }),
  };
}

type SessionEndReason =
  "exited" | "stopped" | "resumed" | "replaced" | "reported";

export class TerminalRuntime {
  readonly #commandSessions = new Map<
    string,
    { terminalId: string; worktreePath: string; caller: CommandCaller }
  >();
  onCliCommandSessionEnded?: (info: {
    terminalId: string;
    commandSessionId: string;
    reason: SessionEndReason;
  }) => void;
  browserPreviewReady?: () => boolean;

  #caller(runtime: TerminalSession): CommandCaller {
    const team = runtime.teamOptions;
    if (!team) {
      // A restored PTY can exit before TeamManager reattaches its options.
      const id = runtime.record.id;
      const parent = this.#store.teamConversationByTerminal(id);
      if (parent)
        return { conversation: parent.id, parentRouteId: parent.parentRouteId };
      return this.#store.teamChildIdentityByTerminal(id) ?? { terminal: id };
    }
    return {
      conversation: team.conversation,
      ...(team.child && { child: team.child }),
      ...(team.parentRouteId && { parentRouteId: team.parentRouteId }),
    };
  }

  #bindCommandSession(runtime: TerminalSession) {
    const commandSessionId = runtime.commandSession;
    if (
      !commandSessionId ||
      !runtime.cli ||
      runtime.setup ||
      !runtime.pty ||
      runtime.ptyExited ||
      runtime.stopped
    )
      return;
    const terminalId = runtime.record.id;
    const worktreePath = this.#store.terminalWorktree(terminalId);
    if (worktreePath)
      this.#commandSessions.set(commandSessionId, {
        terminalId,
        worktreePath,
        caller: this.#caller(runtime),
      });
  }

  resolveCommandSession(commandSessionId: string) {
    const session = this.#commandSessions.get(commandSessionId);
    if (!session || this.#stopping) return;
    const runtime = this.#runtimes.get(session.terminalId);
    if (
      runtime?.cli &&
      runtime.commandSession === commandSessionId &&
      !runtime.pendingCliCommand &&
      runtime.pty &&
      !runtime.ptyExited &&
      !runtime.stopped &&
      !runtime.setup
    )
      return session;
  }

  listShareableAgents(worktreePath: string) {
    return [...this.#commandSessions.keys()].flatMap((commandSessionId) => {
      const session = this.resolveCommandSession(commandSessionId);
      if (!session || session.worktreePath !== worktreePath) return [];
      const { terminalId } = session;
      const cli = this.#runtimes.get(terminalId)!.cli!;
      return [
        {
          terminalId,
          commandSessionId,
          worktreePath,
          cliId: cli.id,
          cliName: cli.name,
        },
      ];
    });
  }

  commandSessionEnded(
    terminalId: string,
    reason: SessionEndReason,
    expectedSession?: string,
  ) {
    const runtime = this.#runtimes.get(terminalId);
    const commandSessionId = runtime?.commandSession;
    if (
      !runtime ||
      !commandSessionId ||
      (expectedSession && commandSessionId !== expectedSession)
    )
      return;
    // Reporting revokes shares, but the same child can still receive more work.
    if (reason !== "reported") {
      this.revokeOfficialNotify(terminalId);
      this.#commandSessions.delete(commandSessionId);
      runtime.commandSession = undefined;
      if (!this.#stopping) {
        const caller = this.#caller(runtime);
        this.#remote.send(
          "retireRoute",
          "terminal" in caller ? terminalId : commandKey(caller),
          commandSessionId,
        );
      }
    }
    this.onCliCommandSessionEnded?.({ terminalId, commandSessionId, reason });
  }

  readonly #store: HostStore;
  readonly #imagesRoot: string;
  readonly #shellIntegration: ShellIntegration;
  readonly #clis: RuntimeCli;
  readonly #publish: Publish;
  readonly #shells: ShellDefinition[];
  #defaultShell: string;
  readonly #windowsPty: TerminalWindowsPty | undefined;
  readonly #runtimes = new Map<string, TerminalSession>();
  readonly #operationChains = new Map<string, Promise<void>>();
  #stopping = false;
  readonly #checkpointQueue = new Set<TerminalSession>();
  #checkpointActive?: TerminalSession;
  #checkpointRunner?: Promise<void>;
  readonly #remote: RemotePtys;
  readonly #approvals: ApprovalBroker;
  readonly #teamNotify: TeamNotifyBroker;
  #hookPort = 0;
  get managementPorts() {
    return [this.#approvals.port, this.#hookPort, this.#teamNotify.port];
  }
  onDelivered?: (id: string) => void;
  readonly #lostPendingDeliveries = new Set<string>();
  onPendingDeliveriesLost?: (ids: Set<string>) => void;
  onCliResumed?: (terminalId: string) => void;
  onRestoreTeamTerminal?: (id: string) => Promise<void>;
  onPreviousParentRemoved?: (conversationId: string) => void;
  onCliExit?: (
    terminalId: string,
    reason: "exit" | "user",
  ) => void | Promise<void>;
  onCliNotification?: (terminal: TerminalSummary) => void;
  onCliState?: (terminalId: string, state: HookState) => void | Promise<void>;
  onSetupFailed?: (
    terminalId: string,
    exitCode: number,
  ) => void | Promise<void>;
  onCliInput?: (terminalId: string) => void;
  onCliStalled?: (
    stalled: { id: string; since: number; reason: TeamStallReason }[],
  ) => void | Promise<void>;
  onCliStallCleared?: (terminalId: string) => void;
  onCliProcessesChanged?: () => void;
  readonly #repeatedOutput = new CliRepeatedOutputMonitor(
    this.#runtimes,
    (id) => this.#remote.channel.call("visibleLines", id),
    (session) => {
      if (this.#stopping || session.stopped) return;
      const terminal = this.#summary(session.record);
      this.onCliNotification?.(terminal);
      this.#publish({ type: "terminal.updated", terminal });
    },
  );
  readonly #stall = new CliStallMonitor(
    this.#runtimes,
    (session) => {
      this.#repeatedOutput.reset(session);
      this.#saveCli(session);
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(session.record),
      });
    },
    (items) => this.onCliStalled?.(items),
  );
  readonly #input = new CliInput({
    stopping: () => this.#stopping,
    noteCliInput: (session, preserve, userInput) =>
      this.#noteCliInput(session, preserve, userInput),
    updateCliState: (session, state, publish) =>
      this.#updateCliState(session, state, publish),
    saveCli: (session) => this.#saveCli(session),
    pendingChanged: (session) => this.#pendingChanged(session),
    notifyAvailable: (session) => {
      if (session.officialNotifyMode === "poll") {
        this.#teamNotify.notifyAvailable(session.record.id);
      } else if (!session.officialWakePending) {
        this.#teamNotify.touchWake(session.record.id);
        session.officialWakePending = true;
      }
    },
    flushInput: (session) => this.#flushInput(session),
    reportRuntimeError: (session) => this.#reportRuntimeError(session),
    delivered: (id) => this.onDelivered?.(id),
    rejected: (id) => {
      this.#lostPendingDeliveries.add(id);
      this.flushLostDeliveries();
    },
  });
  stalledInfo(
    terminalId: string,
  ): { since: number; reason: TeamStallReason } | undefined {
    const runtime = this.#runtimes.get(terminalId);
    const since = runtime?.cliStatus?.stalledSince;
    if (
      runtime?.stallReason &&
      since !== undefined &&
      this.isCliRunning(terminalId)
    )
      return { since, reason: runtime.stallReason };
  }

  revokeOfficialNotify(terminalId: string) {
    this.#teamNotify.remove(terminalId);
  }

  isCliRunning(id: string): boolean {
    const runtime = this.#runtimes.get(id);
    return Boolean(runtime?.pty && runtime.cli && !runtime.stopped);
  }

  setRepeatedOutputEnabled(enabled: boolean): void {
    if (!this.#stopping) this.#repeatedOutput.setEnabled(enabled);
  }

  async visibleScreenLines(id: string): Promise<string[] | undefined> {
    const runtime = this.#runtimes.get(id);
    if (runtime?.pty && !runtime.stopped && !this.#stopping) {
      const lines = await this.#remote.channel
        .call("visibleLines", id)
        .catch(() => undefined);
      if (lines) return lines;
    }
    const snapshot =
      this.#store.getFinalScreen(id)?.snapshot ??
      this.#store.terminal(id)?.snapshot;
    if (snapshot)
      return this.#remote.channel.call("visibleLinesFromSnapshot", snapshot);
  }

  runningClis(): import("../teams/assignment.ts").RunningCli[] {
    return [...this.#runtimes.values()]
      .filter((r) => r.pty && r.cli && !r.stopped)
      .map((r) => ({
        cli: r.cli!.id,
        ...(r.observedModel ? { model: r.observedModel } : {}),
        ...(r.teamOptions
          ? {
              model: r.observedModel ?? r.teamOptions.team.candidate.model,
              conversation: r.teamOptions.conversation,
              role: r.teamOptions.role,
            }
          : {}),
        ...(r.teamChild || r.teamOptions?.role ? { isChild: true } : {}),
      }));
  }
  markTeamTerminalUnrestored(id: string): void {
    const runtime = this.#storedSession(id);
    if (runtime) runtime.teamUnrestored = true;
    this.revokeOfficialNotify(id);
  }
  configureTeamTerminal(id: string, options: TeamTerminalOptions): void {
    const runtime = this.#storedSession(id);
    if (runtime) {
      runtime.configureTeam(options);
      if (
        runtime.commandSession &&
        options.env.IORI_COMMAND_SESSION === runtime.commandSession
      ) {
        this.#bindCommandSession(runtime);
        if (
          runtime.pty &&
          !runtime.ptyExited &&
          !runtime.stopped &&
          !runtime.setup
        )
          this.#registerOfficialNotify(runtime, runtime.commandSession);
      }
      if (options.role && !runtime.teamChild) {
        runtime.teamChild = this.#store.teamChildIdentityByTerminal(id);
      }
    }
  }
  #storedSession(id: string) {
    const existing = this.#runtimes.get(id);
    if (existing) return existing;
    const record = this.#store.terminal(id);
    return record && this.#runtimeForStored(record);
  }
  /** Only queued messages can survive a reconnection to the same daemon. */
  *pendingDeliveries() {
    for (const runtime of this.#runtimes.values()) {
      for (const { deliveryId, delivered } of runtime.pendingLines) {
        if (deliveryId && delivered)
          yield { terminalId: runtime.record.id, id: deliveryId, delivered };
      }
      for (const id of runtime.initialDeliveryIds ?? []) {
        const delivered =
          runtime.initialArgumentDelivered ?? runtime.initialReceipts?.get(id);
        if (delivered) yield { terminalId: runtime.record.id, id, delivered };
      }
    }
  }
  sendNotifications(id: string) {
    return this.#input.sendNotifications(this.#runtimes.get(id));
  }
  #pendingChanged(runtime: TerminalSession) {
    if (runtime.pendingLines.length) this.#checkBaseline(runtime);
    this.#saveCli(runtime);
    this.#publish({
      type: "terminal.updated",
      terminal: this.#summary(runtime.record),
    });
  }
  cancelParentNotices(terminalId: string) {
    const runtime = this.#runtimes.get(terminalId);
    if (!runtime) return;
    const lines = runtime.pendingLines.filter((line) => {
      if (!isParentNotice(line)) return true;
      line.started?.resolve(false);
      return false;
    });
    if (lines.length === runtime.pendingLines.length) return;
    runtime.pendingLines = lines;
    runtime.officialWakePending = false;
    this.#pendingChanged(runtime);
    this.#input.sendPendingLines(runtime);
  }
  bindDelivery(id: string, delivered: () => void, terminalId?: string) {
    const sessions = terminalId
      ? [this.#runtimes.get(terminalId)]
      : this.#runtimes.values();
    for (const session of sessions) {
      if (!session) continue;
      const line = session.pendingLines.find(
        (message) => message.deliveryId === id,
      );
      if (line) line.delivered = delivered;
      else if (session.initialDeliveryIds?.includes(id))
        (session.initialReceipts ??= new Map()).set(id, delivered);
    }
  }
  async sendCliInput(
    id: string,
    input:
      | { text: string; enter?: boolean }
      | { key: TeamInputKey }
      | { sequence: string },
  ): Promise<boolean> {
    if (this.#store.isPreviousParent(id)) return false;
    return this.#input.sendCliInput(this.#runtimes.get(id), input);
  }
  async sendLine(
    id: string,
    line: string,
    delivered?: () => void,
    deliveryId?: string,
    notification?: Omit<TerminalPendingNotification, "id">,
  ): Promise<"queued" | "delivered"> {
    return this.#input.sendLine(
      this.#runtimes.get(id),
      line,
      delivered,
      deliveryId,
      notification,
    );
  }
  async saveStoppedScreen(id: string) {
    const runtime = this.#runtimes.get(id);
    if (!runtime?.hasScreen) return;
    await runtime.runSerial(() => this.#persist(runtime).catch(() => {}));
  }

  async stopTeamTerminal(id: string): Promise<void> {
    const runtime = this.#runtimes.get(id);
    if (!runtime) return;
    await runtime.runSerial(async () => {
      if (runtime.stopped) return;
      if (runtime.hasScreen) {
        await this.#persist(runtime).catch(() => {
          runtime.record.snapshot = this.#store.terminal(id)?.snapshot ?? null;
        });
      }
      await this.#killAndWait(runtime);
      const parent = this.#isTeamParent(runtime);
      this.#clearCli(runtime, false);
      if (parent) {
        const saved = this.#store.terminalCli(id);
        if (saved)
          this.#store.setTerminalCli(id, { ...saved, resumePending: true });
      }
      runtime.record.state = "error";
      runtime.record.restartPending = false;
      runtime.record.exitCode = null;
      this.#store.putTerminalCheckpoint(runtime.record);
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
      this.onCliProcessesChanged?.();
    });
  }
  /** The tokens that a CLI's plugin last sent for this conversation. */
  commonTokens(
    id: string,
    sessionId: string,
  ): import("@iori/protocol").TokenUsage | undefined {
    const tokens = this.#runtimes.get(id)?.hookTokens;
    return tokens && tokens.sessionId === sessionId ? tokens.usage : undefined;
  }
  async canResumeWithInput(id: string): Promise<boolean> {
    const saved = this.#store.terminalCli(id);
    if (!saved?.session) return false;
    const definition = cliDefinitions.find((d) => d.id === saved.cli.id);
    if (definition?.resumeWithInputArguments) return true;
    const record = this.#store.terminal(id);
    const shell = record && resolveShell(this.#shells, record.shell);
    return !!shell && this.#clis.resumeWithTeamPrompt(saved.cli.id, shell);
  }
  async restartTeamTerminal(
    id: string,
    options: TeamTerminalOptions,
  ): Promise<boolean> {
    const runtime = this.#storedSession(id);
    if (!runtime) return false;
    return runtime.runSerial(() => this.#restartTeamTerminal(runtime, options));
  }
  async #restartTeamTerminal(
    runtime: TerminalSession,
    options: TeamTerminalOptions,
  ) {
    const id = runtime.record.id;
    const saved = this.#store.terminalCli(id);
    const record = this.#store.terminal(id);
    const definition = cliDefinitions.find((d) => d.id === saved?.cli.id);
    const initialArgs =
      saved?.session && options.team.initial
        ? definition?.resumeWithInputArguments?.(
            saved.session,
            options.team.initial,
          )
        : undefined;
    const args =
      initialArgs ??
      (saved?.session
        ? definition?.resumeArguments?.(saved.session)
        : undefined);
    if (!saved || !record || (options.role && !args?.length)) return false;
    options.team.trustWorkspace = await trustTeamWorkspace(
      record.cwd,
      this.#store.sidebarOrder(),
    );
    const shell = resolveShell(this.#shells, record.shell)!;
    const teamPrompt =
      !!options.team.initial &&
      (await this.#clis.resumeWithTeamPrompt(saved.cli.id, shell));
    const launch = await this.#clis.launch(
      saved.cli.id,
      shell,
      {
        ...(await this.#teamLaunch(options, shell, saved.cli.id)),
        resume: true,
        initial: teamPrompt
          ? // One line: cmd /c stops reading its command at a line break.
            definition?.teamRules
            ? options.team.initial
            : `Read ${options.team.instructionFile} and follow its instructions. ${options.team.initial}`
          : undefined,
      },
      {
        cwd: record.cwd,
        browserPreviewReady: this.browserPreviewReady?.(),
        worktreeEnvironment: await this.#worktreeEnvironment(record),
        waitForVersion: true,
        arguments: args,
      },
    );
    // A handoff may have completed while the resume command was prepared.
    if (runtime.stopped || this.#store.isPreviousParent(id)) return false;
    if (!options.role && !this.#store.terminalCli(id)?.resumePending)
      return false;
    runtime.configureTeam(options);
    runtime.initialArgumentDelivered = initialArgs
      ? options.initialDelivered
      : undefined;
    runtime.initialDeliveryIds =
      initialArgs || teamPrompt ? options.initialDeliveryIds : undefined;
    if (!(await this.#resumeProcess(runtime, saved, shell, launch, args)))
      return false;
    if (teamPrompt && launch) {
      options.initialDelivered?.();
      runtime.initialDeliveryIds = undefined;
      this.#saveCli(runtime);
    }
    this.#publish({
      type: "terminal.updated",
      terminal: this.#summary(runtime.record),
    });
    return true;
  }

  private constructor(
    store: HostStore,
    publish: Publish,
    shells: ShellDefinition[],
    defaultShell: string,
    windowsPty: TerminalWindowsPty | undefined,
    imagesRoot: string,
    shellIntegration: ShellIntegration,
    clis: RuntimeCli,
    remote: RemotePtys,
    approvals: ApprovalBroker,
    teamNotify: TeamNotifyBroker,
  ) {
    this.#teamNotify = teamNotify;
    this.#approvals = approvals;
    this.#remote = remote;
    this.#imagesRoot = imagesRoot;
    this.#shellIntegration = shellIntegration;
    this.#store = store;
    this.#clis = clis;
    this.#publish = publish;
    this.#shells = shells;
    this.#defaultShell = defaultShell;
    this.#windowsPty = windowsPty;
  }

  static async create(
    store: HostStore,
    publish: Publish,
    storageRoot: string,
    clis: RuntimeCli,
    remote: RemotePtys,
    preserveImages = false,
  ): Promise<TerminalRuntime> {
    const discovered = await discoverShells();
    const stored = store.defaultTerminalShell();
    const defaultShell =
      resolveShell(discovered.shells, stored)?.id ?? discovered.preferred;
    if (defaultShell) store.setDefaultTerminalShell(defaultShell);
    const approvals = new ApprovalBroker(join(storageRoot, "cli-approvals"));
    const teamNotify = new TeamNotifyBroker(
      join(storageRoot, "cli-notifications"),
    );
    await teamNotify.start();
    try {
      await approvals.start();
    } catch (error) {
      await teamNotify.close();
      throw error;
    }
    const manager = new TerminalRuntime(
      store,
      publish,
      discovered.shells,
      defaultShell,
      getWindowsPtyCompatibility(),
      join(storageRoot, "terminal-images"),
      new ShellIntegration(storageRoot),
      clis,
      remote,
      approvals,
      teamNotify,
    );
    await restoreIssueSetups(store, storageRoot);
    if (!preserveImages) {
      await manager.#removeImages(manager.#imagesRoot);
      for (const terminal of store.listTerminals()) {
        const setup = store.terminalSetup(terminal.id);
        if (setup?.state !== "running") continue;
        store.saveTerminalSetup(terminal.id, {
          ...setup,
          state: "failed",
          exitCode: undefined,
        });
        if (setup.automation)
          store.recordAutomationSetup(setup.automation.runId, {});
        terminal.state = "error";
        terminal.exitCode = null;
        terminal.restartPending = false;
        store.putTerminalSummary(terminal);
      }
    }
    return manager;
  }

  #saveCli(runtime: TerminalSession, managed?: boolean) {
    const saved = this.#store.terminalCli(runtime.record.id);
    if (!saved) return;
    const next = {
      ...saved,
      runtime: {
        marker: runtime.cliMarker,
        observedModel: runtime.observedModel,
        userInputSinceActivity: runtime.userInputSinceActivity,
        lastUserInputAt: runtime.lastUserInputAt,
        ready: runtime.cliReady,
        shellReady: runtime.shellReady,
        status: runtime.cliStatus,
        stallReason:
          runtime.cliStatus?.stalledSince === undefined
            ? undefined
            : runtime.stallReason,
        officialNotifyMode: runtime.officialNotifyMode,
        officialNotifyConnected: runtime.officialNotifyConnected || undefined,
        officialNotifyDisabled: runtime.officialNotifyDisabled || undefined,
        officialNotifySessionId: runtime.officialNotifySessionId,
        managed:
          managed ?? saved.runtime?.managed ?? Boolean(runtime.teamOptions),
        // Keep the previous non-secret ID for the resume notification.
        // Only a live PTY can reattach it to the command index.
        commandSession: runtime.commandSession ?? saved.runtime?.commandSession,
        pendingCommand: runtime.pendingCliCommand,
        initialInput: runtime.initialInput,
        initialDeliveryIds: runtime.initialDeliveryIds,
        userTyping: runtime.inputGuard.userTyping || undefined,
        pasting: runtime.inputGuard.pasting || undefined,
        pendingLines: runtime.pendingLines.map(
          ({
            line,
            deliveryId,
            notification,
            officialBatchId,
            officialState,
          }) => ({
            officialBatchId,
            officialState,
            line,
            deliveryId,
            notification,
          }),
        ),
      },
    };
    if (JSON.stringify(saved.runtime) !== JSON.stringify(next.runtime))
      this.#store.setTerminalCli(runtime.record.id, next);
  }
  async restore(screens: PtyScreen[]) {
    for (const screen of screens) {
      const record = this.#store.terminal(screen.id);
      if (!record) continue;
      record.snapshot = toWireSnapshot(screen.snapshot);
      record.cols = screen.snapshot.cols;
      record.rows = screen.snapshot.rows;
      if (screen.live || screen.exit) record.restartPending = false;
      const runtime = this.#runtimeForStored(record)!;
      await runtime.ready;
      runtime.applyDaemonState(screen.state);
      if (record.state !== "running" || (!screen.live && !screen.exit))
        continue;
      const saved = this.#store.terminalCli(record.id),
        state = saved?.runtime;
      const shell = resolveShell(this.#shells, record.shell);
      if (!shell) {
        record.restartPending = true;
        this.#store.putTerminal(record);
        if (saved)
          this.#store.setTerminalCli(record.id, {
            ...saved,
            resumePending: true,
          });
        continue;
      }
      runtime.pty = this.#remote.attach(screen);
      runtime.ptyExited = !screen.live;
      runtime.cliMarker = state?.marker;
      runtime.observedModel = state?.observedModel;
      runtime.userInputSinceActivity = state?.userInputSinceActivity;
      runtime.lastUserInputAt = state?.lastUserInputAt;
      runtime.cli = saved && !saved.resumePending ? saved.cli : undefined;
      runtime.hooks = saved?.observed
        ? cliDefinitions.find((d) => d.id === saved.cli.id)?.hooks
        : undefined;
      runtime.cliReady = state?.ready ?? false;
      runtime.initialPromptSignaled = state?.ready ?? false;
      runtime.inputModeReady =
        screen.snapshot.modes.bracketedPaste &&
        (!cliDefinitions.find((d) => d.id === runtime.cli?.id)
          ?.waitForInputCursor ||
          runtime.showCursor);
      runtime.cliStatus = state?.status;
      runtime.stallReason = state?.stallReason;
      runtime.officialNotifyMode = state?.officialNotifyMode;
      runtime.officialNotifyConnected =
        runtime.officialNotifyMode === "claude-file-changed" &&
        !!state?.officialNotifyConnected;
      runtime.officialNotifyReadyHint = false;
      runtime.officialNotifyDisabled = !!state?.officialNotifyDisabled;
      runtime.officialNotifySessionId = state?.officialNotifySessionId;
      runtime.awaitingApprovalAnswer = runtime.cliStatus?.state === "waiting";
      if (runtime.cliStatus?.attention?.approval)
        delete runtime.cliStatus.attention.approval;
      if (
        runtime.cliStatus?.state === "active" &&
        runtime.cliStatus.stalledSince === undefined
      )
        runtime.stallResetAt = Date.now();
      if (runtime.cliStatus?.state === "waiting")
        this.#deferWaitingPresentation(runtime);
      runtime.pendingCliCommand = state?.pendingCommand;
      this.#applyParserEvents(runtime, shell, screen.state.osc, true);
      runtime.commandSession =
        runtime.cli && !runtime.setup ? state?.commandSession : undefined;
      // Team callers are reattached by configureTeamTerminal.
      if (!state?.managed && !this.#store.teamConversationByTerminal(record.id))
        this.#bindCommandSession(runtime);
      runtime.initialInput = state?.initialInput;
      runtime.pendingLines = state?.pendingLines ?? [];
      for (const line of runtime.pendingLines)
        if (line.officialState === "in_flight")
          line.officialState = "uncertain";
      runtime.inputGuard.userTyping = state?.userTyping ?? false;
      runtime.inputGuard.pasting = state?.pasting ?? false;
      runtime.initialDeliveryIds = state?.initialDeliveryIds;
      runtime.shellReady = state?.shellReady || runtime.modes.bracketedPaste;
      if (shellDialect(shell) === "posix") {
        runtime.lineEditorReady = new LineEditorReady();
        runtime.lineEditorReady.scan(
          screen.snapshot.pendingEscapeTailAnsi ?? "",
        );
      }
      this.#observe(
        runtime,
        shell,
        state?.managed ?? !!this.#store.terminalCommand(record.id),
      );
      if (runtime.cli && !runtime.setup) await this.#registerCliHooks(runtime);
      // Re-observe the actual foreground process after a gap in raw output.
      if (
        screen.live &&
        runtime.cli &&
        !runtime.setup &&
        !state?.managed &&
        !runtime.pendingCliCommand
      ) {
        const atShell = await shellIdle(screen.pid, shell);
        if (atShell === true) this.#clearCli(runtime);
        if (atShell === false) runtime.cliEnteredForeground = true;
      }
      // Older Hosts could persist ready=false after resuming without
      // SessionStart. A fresh launch can enable paste before it is ready.
      if (
        screen.live &&
        runtime.cli &&
        !runtime.setup &&
        !runtime.pendingCliCommand &&
        !runtime.cliReady &&
        !initialPromptReadyWhen(runtime) &&
        Boolean(saved?.session) &&
        canResumeWithoutSessionStart(runtime)
      ) {
        // Keep listening if the Host restarted on a sign-in screen.
        runtime.resumedSession = true;
        const cliId = runtime.cli.id;
        const resumeState = screen.state.osc
          .map((event) => osc7501ResumeState(event, cliId))
          .findLast((value) => value !== undefined);
        runtime.resumePromptReady =
          resumeState === "idle" || resumeState === "done";
        if (
          runtime.inputModeReady &&
          runtime.modes.bracketedPaste &&
          (runtime.resumePromptReady ||
            (resumeState === undefined &&
              runtime.cliStatus !== undefined &&
              runtime.cliStatus.state !== "waiting"))
        ) {
          runtime.cliReady = true;
          this.#saveCli(runtime);
        }
      }
      if (runtime.pendingCliCommand && runtime.shellReady) {
        await runtime.pty.write(runtime.pendingCliCommand + "\r");
        runtime.pendingCliCommand = undefined;
      }
      this.#store.putTerminal(record);
    }
    this.#stall.schedule();
  }

  flushLostDeliveries() {
    if (!this.onPendingDeliveriesLost || !this.#lostPendingDeliveries.size)
      return;
    this.onPendingDeliveriesLost(new Set(this.#lostPendingDeliveries));
    this.#lostPendingDeliveries.clear();
  }

  flushPending() {
    for (const runtime of this.#runtimes.values()) {
      this.#input.sendInitialInput(runtime);
      this.#input.sendPendingLines(runtime);
    }
  }

  identifyTeamChild(
    terminalId: string,
    child: string,
    conversation: string,
  ): void {
    const runtime = this.#runtimes.get(terminalId);
    if (runtime?.pty) runtime.teamChild = { child, conversation };
  }

  summary(id: string): TerminalSummary | undefined {
    const record = this.#store.terminalSummary(id);
    return record ? this.#summary(record) : undefined;
  }

  async markSeen(terminalId: string): Promise<{ seen: boolean }> {
    const runtime = this.#runtimes.get(terminalId);
    if (!runtime) return { seen: false };
    return { seen: await runtime.runSerial(() => this.#markSeen(runtime)) };
  }

  #markSeen(runtime: TerminalSession): boolean {
    const status = runtime.cliStatus;
    if (
      runtime.stopped ||
      this.#store.isPreviousParent(runtime.record.id) ||
      status?.state !== "done"
    )
      return false;
    if (status.outcome === "failure") {
      if (status.seen !== false) return false;
      runtime.cliStatus = { ...status, seen: true };
      this.#saveCli(runtime);
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
      return true;
    }
    const backgroundTasks = status.backgroundTasks;
    runtime.cliStatus = {
      state: "idle",
      since: Date.now(),
      ...(backgroundTasks?.length ? { backgroundTasks } : {}),
    };
    this.#saveCli(runtime);
    this.#publish({
      type: "terminal.updated",
      terminal: this.#summary(runtime.record),
    });
    return true;
  }

  workGeneration(id: string): string | undefined {
    const runtime = this.#runtimes.get(id);
    if (!runtime) return undefined;
    return (runtime.cliWorkGeneration ??= randomUUID());
  }

  list(): Response<TerminalListResult> {
    return success({
      terminals: this.#store
        .listTerminals()
        .map((record) => this.#summary(record)),
      shells: this.#shells.map(({ id, label }) => ({ id, label })),
      defaultShell: this.#defaultShell,
      homeDirectory: getHomeDirectory(),
      ...(this.#windowsPty ? { windowsPty: this.#windowsPty } : {}),
    });
  }

  #serializeCommand<T>(
    worktree: string,
    commandId: string,
    action: () => Promise<T>,
  ): Promise<T> {
    // Match commandTerminal's uniqueness boundary. Waiting for one PTY to
    // stop must not queue unrelated commands behind it.
    return this.#serialize(
      `command:${JSON.stringify([worktree, commandId])}`,
      action,
    );
  }
  async runWorkspaceCommand(
    context: StoreContext,
    paths: Awaited<ReturnType<typeof workspacePaths>>,
    commandId: string,
  ): Promise<Response<TerminalCreatedResult>> {
    return this.#serializeCommand(paths.worktreePath, commandId, async () => {
      const previous =
        this.#store.terminalOperationResult<TerminalCreatedResult>(context);
      if (previous) return success(previous);
      const { worktreePath, workspacePath, isGit } = paths;
      const id = this.#store.commandTerminal(
        worktreePath,
        commandId,
        "running",
      );
      const existing = id && this.summary(id);
      if (existing) {
        const result = { terminal: existing };
        this.#store.saveTerminalOperationResult(context, result);
        return success(result);
      }
      const command = this.#store
        .workspaceCommands(workspacePath, isGit)
        .commands.find((item) => item.id === commandId);
      if (!command) return failed("invalid_request");
      const exited = this.#store.commandTerminal(
        worktreePath,
        commandId,
        "exited",
      );
      if (exited) return this.#changeWorkspaceCommand(context, exited, true);
      return this.#createTerminal(context, worktreePath, {
        workspacePath,
        commandId,
        name: command.name,
        command: command.command,
        state: "running",
      });
    });
  }
  async changeWorkspaceCommand(
    context: StoreContext,
    id: string,
    restart: boolean,
  ): Promise<Response<TerminalCreatedResult>> {
    const saved = this.#store.terminalCommand(id);
    if (!saved) return this.#changeWorkspaceCommand(context, id, restart);
    const cwd =
      this.#store.terminalWorktree(id) ?? this.#store.terminalSummary(id)?.cwd;
    if (!cwd) return this.#changeWorkspaceCommand(context, id, restart);
    return this.#serializeCommand(cwd, saved.commandId, () =>
      this.#changeWorkspaceCommand(context, id, restart),
    );
  }
  async #changeWorkspaceCommand(
    context: StoreContext,
    id: string,
    restart: boolean,
  ): Promise<Response<TerminalCreatedResult>> {
    const previous =
      this.#store.terminalOperationResult<TerminalCreatedResult>(context);
    if (previous) return success(previous);
    const saved = this.#store.terminalCommand(id);
    const record = this.#store.terminal(id);
    const shell = resolveShell(this.#shells, this.#defaultShell);
    const runtime = record && this.#runtimeForStored(record);
    if (!saved || !runtime || (restart && !shell))
      return failed("invalid_request");
    return runtime.runSerial(async () => {
      if (runtime.stopped) return failed("invalid_request");
      const cwd = this.#store.terminalWorktree(id) ?? runtime.record.cwd;
      const running = this.#store.commandTerminal(
        cwd,
        saved.commandId,
        "running",
      );
      if (restart && running && running !== id)
        return failed("invalid_request");
      if (runtime.pty) {
        const code = await this.#killAndWait(runtime);
        await this.#commandExited(runtime, saved, code, !restart);
      }
      if (restart && shell) {
        const latest = this.#store
          .workspaceCommands(saved.workspacePath, false)
          .commands.find((item) => item.id === saved.commandId);
        const next: StoredCommand = {
          workspacePath: saved.workspacePath,
          commandId: saved.commandId,
          name: latest?.name ?? saved.name,
          command: latest?.command ?? saved.command,
          state: "running",
        };
        runtime.record.cwd = cwd;
        runtime.record.title = next.name;
        runtime.record.shell = shell.id;
        this.#store.saveTerminalCommand(id, next);
        try {
          await this.#spawn(runtime, shell, next.command);
        } catch (error) {
          await this.#killAndWait(runtime);
          await this.#commandExited(runtime, next);
          throw error;
        }
        this.#publish({
          type: "terminal.updated",
          terminal: this.#summary(runtime.record),
        });
      }
      const result = { terminal: this.#summary(runtime.record) };
      this.#store.saveTerminalOperationResult(context, result);
      return success(result);
    });
  }
  async #commandExited(
    runtime: TerminalSession,
    saved: StoredCommand,
    code?: number,
    manuallyStopped = false,
  ) {
    runtime.record.state = "exited";
    runtime.record.restartPending = false;
    runtime.record.exitCode = code ?? null;
    this.#store.transaction(() => {
      this.#store.saveTerminalCommand(runtime.record.id, {
        ...saved,
        state: "exited",
        // The PTY keeps the actual exit code. A requested stop has no
        // command result, even when the OS reports a nonzero signal code.
        exitCode: manuallyStopped ? undefined : code,
      });
      this.#store.putTerminalSummary(runtime.record);
    });
    await this.#persist(runtime);
    this.#publish({
      type: "terminal.updated",
      terminal: this.#summary(runtime.record),
    });
  }

  async createTerminal(
    context: StoreContext,
    cwd: string,
    shellId?: string,
    cliId?: string,
    teamOptions?: TeamTerminalOptions,
    setup?: WorktreeSetup,
    execution?: {
      candidate: import("@iori/protocol").Candidate;
      instructionFile: string;
    },
    sessionId?: string,
  ): Promise<Response<TerminalCreatedResult>> {
    return this.#createTerminal(
      context,
      cwd,
      undefined,
      shellId,
      cliId,
      teamOptions,
      setup,
      execution,
      sessionId,
    );
  }
  async #createTerminal(
    context: StoreContext,
    cwd: string,
    runCommand?: StoredCommand,
    shellId?: string,
    cliId?: string,
    teamOptions?: TeamTerminalOptions,
    setup?: WorktreeSetup,
    execution?: {
      candidate: import("@iori/protocol").Candidate;
      instructionFile: string;
    },
    sessionId?: string,
  ): Promise<Response<TerminalCreatedResult>> {
    return this.#withOperation(context, async () => {
      const previous =
        this.#store.terminalOperationResult<TerminalCreatedResult>(context);
      if (previous) return success(previous);
      const shell = resolveShell(this.#shells, shellId ?? this.#defaultShell);
      if (!shell) return failed("invalid_request");
      if (teamOptions?.handoff) {
        // Shell command discovery normally defers paths to the shell. A
        // missing executable must not cost the user their current parent.
        const definition = cliDefinitions.find((d) => d.id === cliId);
        if (definition?.commandLine) {
          const command =
            shellDialect(shell) === "powershell"
              ? definition.command.replace(/^\s*&\s+/u, "")
              : definition.command;
          const path = startupArgumentWords(command, shell)?.[0]?.value;
          if (
            path &&
            isAbsolute(path) &&
            !/[$%!*?[{`]/u.test(path) &&
            !(await resolveShellCommand(shell, path))
          )
            return failed("invalid_request");
        }
      }
      let directory: string;
      try {
        directory = await realpath(cwd);
        if (!(await stat(directory)).isDirectory())
          return failed("invalid_request");
      } catch {
        return failed("invalid_request");
      }
      const runningSizes = [...this.#runtimes.values()]
        .filter(
          (runtime) => runtime.pty && !runtime.ptyExited && !runtime.stopped,
        )
        .map((runtime) => runtime.record.lastDesktopSize);
      const sizes = runningSizes.length
        ? runningSizes
        : this.#store
            .listTerminals()
            .map((terminal) => terminal.lastDesktopSize);
      const initialSize = sizes.reduce(
        (widest, size) => (size.cols > widest.cols ? size : widest),
        sizes[0] ?? { cols: 80, rows: 24 },
      );
      const record: StoredTerminal = {
        id: randomUUID(),
        shell: shell.id,
        cwd: directory,
        worktreePath: directory,
        title: runCommand?.name ?? shell.label,
        state: "running",
        exitCode: null,
        cols: initialSize.cols,
        rows: initialSize.rows,
        lastDesktopSize: { ...initialSize },
        restartPending: false,
        imageSequence: 0,
        snapshot: null,
        createdAt: Date.now(),
      };
      try {
        let initial: string | undefined;
        let initialTitleText: string | undefined;
        let teamFilesDirectory: string | undefined;
        let commandDirectory: string | undefined;
        if (cliId && !teamOptions) {
          // Every CLI gets the team's session directory lifecycle; its route
          // reads the Forge, and only a team's routes use the team commands.
          const route = await this.#commandRoute(record.id, cliId, {
            prepareOnly: true,
          });
          commandDirectory = route.IORI_COMMAND_DIRECTORY;
          teamFilesDirectory = route.IORI_TEAM_FILES_DIRECTORY!;
          if (execution) {
            initialTitleText = await readTextHead(execution.instructionFile);
            const instruction = await copyDeliveryFile(
              execution.instructionFile,
              teamFilesDirectory,
            );
            initial = `Read ${instruction} and follow its instructions.`;
          }
          if (!initialTitleText && setup?.automation)
            initialTitleText = setup.automation.instruction;
        }
        if (teamOptions)
          teamOptions.team.trustWorkspace = await trustTeamWorkspace(
            directory,
            this.#store.sidebarOrder(),
          );
        const launch = cliId
          ? await this.#clis.launch(
              cliId,
              shell,
              teamOptions &&
                (await this.#teamLaunch(teamOptions, shell, cliId)),
              {
                cwd: directory,
                browserPreviewReady: this.browserPreviewReady?.(),
                worktreeEnvironment: await this.#worktreeEnvironment(
                  record,
                  setup?.rootPath,
                ),
                contextDirectory: teamFilesDirectory,
                prepareSession: !sessionId,
                externalSessionId: sessionId,
                execution: execution
                  ? {
                      candidate: execution.candidate,
                      initial,
                      teamFilesDirectory,
                    }
                  : undefined,
                commandDirectory,
              },
            )
          : undefined;
        if (cliId && !launch) {
          await this.#remote.channel.call("retireRoute", record.id);
          return failed("invalid_request");
        }
        const runtime = new TerminalSession(
          record,
          this.#store.terminalSetup(record.id),
          this.#remote,
        );
        if (teamOptions) runtime.configureTeam(teamOptions);
        this.#runtimes.set(record.id, runtime);
        runtime.initialInput = launch?.initialInput;
        runtime.initialDeliveryIds = teamOptions?.initialDeliveryIds;
        await runtime.ready;
        record.snapshot = toWireSnapshot(
          await this.#remote.snapshot(record.id, 0),
        );
        // Children have no independent entry. A replacement parent gets its
        // predecessor's number only once the conversation switch commits.
        this.#store.putTerminal(record, {
          numberOnCreate: !teamOptions?.role && !teamOptions?.handoff,
        });
        if (runCommand) this.#store.saveTerminalCommand(record.id, runCommand);
        let launchTitleApplied = false;
        if (launch) {
          this.#store.setTerminalCli(record.id, {
            cli: launch.cli,
            command: launch.storedCommand ?? launch.command,
            ...(launch.session ? { session: launch.session } : {}),
            observed: Boolean(launch.hooks),
            ...(execution ? { candidate: execution.candidate } : {}),
          });
          runtime.cli = launch.cli;
          runtime.lastUserInputAt = record.createdAt;
          runtime.officialNotifyMode = launch.officialNotifyMode;
          if (launch.officialNotifyMode === "poll")
            runtime.officialNotifySessionId = launch.session?.id;
          runtime.hooks = launch.hooks;
          runtime.record.title = launch.cli.name;
          this.#saveCli(runtime);
          const titleCandidate =
            launch.sessionTitle ?? (teamOptions ? undefined : initialTitleText);
          if (titleCandidate)
            launchTitleApplied = this.#applyAutoTitle(runtime, titleCandidate);
          try {
            this.#store.putTerminalSummary(runtime.record);
          } catch {
            this.#markDirty(runtime);
          }
          if (!teamOptions?.handoff) this.#store.setLastUsedCli(launch.cli.id);
        }
        if (setup) {
          runtime.setup = {
            ...setup,
            cliCommand: launch?.command,
            state: "running",
          };
          this.#store.saveTerminalSetup(record.id, runtime.setup);
        }
        // A view opened before the shell exists waits for it here, instead of
        // starting another shell that drops the pending CLI command.
        await runtime.runSerial(() =>
          this.#spawn(
            runtime,
            shell,
            runCommand?.command ?? setup?.command ?? launch?.command,
            setup ? undefined : launch?.env,
          ),
        );
        if (!teamOptions?.handoff) {
          this.#publish({
            type: "terminal.created",
            terminal: this.#summary(record),
          });
          if (launchTitleApplied)
            this.#publish({
              type: "terminal.updated",
              terminal: this.#summary(record),
            });
        }
      } catch {
        const session = this.#runtimes.get(record.id);
        if (session) {
          await this.#killAndWait(session).catch(() => {});
          this.#disposeTerminal(session);
        }
        this.#store.removeTerminal(record.id);
        await this.#remote.remove(record.id).catch(() => {});
        await this.#remote.channel
          .call("retireRoute", record.id)
          .catch(() => {});
        return failed("internal_error");
      }
      const result = { terminal: this.#summary(record) };
      if (!teamOptions?.handoff)
        this.#store.saveTerminalOperationResult(context, result);
      return success(result);
    });
  }

  async resolveSetup(
    context: StoreContext,
    id: string,
    action: "retry" | "skip",
  ): Promise<Response<TerminalCreatedResult>> {
    return this.#withOperation(context, async () => {
      const previous =
        this.#store.terminalOperationResult<TerminalCreatedResult>(context);
      if (previous) return success(previous);
      const record = this.#store.terminal(id);
      const runtime = record && this.#runtimeForStored(record);
      if (!runtime) return failed("invalid_request");
      return runtime.runSerial(async () => {
        const setup = runtime.setup;
        const shell = resolveShell(this.#shells, runtime.record.shell);
        if (!setup || setup.state !== "failed" || !shell)
          return failed("invalid_request");
        // The failed process is gone; the terminal screen and its subscribers remain.
        const saved = this.#store.terminalCli(id);
        try {
          runtime.record.cwd =
            this.#store.terminalWorktree(id) ?? runtime.record.cwd;
          // The daemon may have retired the original delivery directory. Rebuild
          // both argument-based and interactive prompts on the current route.
          const launch = setup.automation
            ? await this.#cliLaunch(runtime, shell, setup.automation)
            : undefined;
          if (setup.automation && !launch) return failed("invalid_request");
          const cliCommand = launch?.command ?? setup.cliCommand;
          runtime.setup =
            action === "retry"
              ? { ...setup, cliCommand, state: "running", exitCode: undefined }
              : undefined;
          this.#store.saveTerminalSetup(id, runtime.setup);
          if (saved) {
            runtime.cliExitNotified = false;
            runtime.resetInput();
            runtime.cli = saved.cli;
            if (launch) runtime.officialNotifyMode = launch.officialNotifyMode;
            runtime.officialNotifySessionId =
              runtime.officialNotifyMode === "poll"
                ? saved.session?.id
                : undefined;
            runtime.initialInput = launch
              ? launch.initialInput
              : (runtime.initialInput ?? saved.runtime?.initialInput);
            runtime.pendingLines =
              saved.runtime?.pendingLines ?? runtime.pendingLines;
            runtime.hooks = saved.observed
              ? cliDefinitions.find((d) => d.id === saved.cli.id)?.hooks
              : undefined;
            this.#store.setTerminalCli(id, { ...saved, resumePending: false });
          }
          await this.#spawn(
            runtime,
            shell,
            action === "retry" ? setup.command : cliCommand,
            action === "skip"
              ? (launch?.env ?? (await this.#launchEnvironment(runtime, shell)))
              : undefined,
          );
        } catch {
          // A post-spawn write can fail after the daemon allocated the PTY.
          try {
            await this.#killAndWait(runtime);
          } finally {
            runtime.setup = setup;
            this.#store.saveTerminalSetup(id, setup);
            if (saved) this.#store.setTerminalCli(id, saved);
            runtime.record.state = "error";
            runtime.record.exitCode = setup.exitCode ?? null;
            this.#store.putTerminalSummary(runtime.record);
            this.#publish({
              type: "terminal.updated",
              terminal: this.#summary(runtime.record),
            });
          }
          return failed("internal_error");
        }
        if (setup.automation?.instruction)
          this.#applyAutoTitle(runtime, setup.automation.instruction);
        if (setup.automation) {
          this.#store.recordAutomationSetup(setup.automation.runId);
          this.#publish({ type: "automation.changed" });
        }
        this.#store.putTerminalSummary(runtime.record);
        const result = { terminal: this.#summary(runtime.record) };
        this.#store.saveTerminalOperationResult(context, result);
        this.#publish({ type: "terminal.updated", ...result });
        return success(result);
      });
    });
  }

  async setDefaultShell(
    context: StoreContext,
    shellId: string,
  ): Promise<Response<TerminalDefaultShellResult>> {
    return this.#withOperation(context, async () => {
      const previous =
        this.#store.terminalOperationResult<TerminalDefaultShellResult>(
          context,
        );
      if (previous) return success(previous);
      if (!this.#shells.some((shell) => shell.id === shellId)) {
        return failed("invalid_request");
      }
      this.#store.setDefaultTerminalShell(shellId);
      this.#defaultShell = shellId;
      const result = { shell: shellId };
      this.#store.saveTerminalOperationResult(context, result);
      return success(result);
    });
  }

  async #restoreParentOptions(runtime: TerminalSession) {
    if (this.#store.teamConversationByTerminal(runtime.record.id)) {
      await this.onRestoreTeamTerminal?.(runtime.record.id);
      return Boolean(runtime.teamOptions) && !runtime.teamUnrestored;
    }
    return !runtime.teamUnrestored;
  }

  async resumeCli(
    context: StoreContext,
    terminalId: string,
  ): Promise<Response<TerminalCreatedResult>> {
    return this.#withOperation(context, async () => {
      const previous =
        this.#store.terminalOperationResult<TerminalCreatedResult>(context);
      if (previous) return success(previous);
      if (this.#store.isPreviousParent(terminalId))
        return failed("invalid_request");
      const runtime = this.#storedSession(terminalId);
      if (!runtime) return failed("invalid_request");
      return runtime.runSerial(async () => {
        const saved = this.#store.terminalCli(terminalId);
        if (
          runtime.stopped ||
          runtime.setup ||
          !saved?.resumePending ||
          !(await this.#restoreParentOptions(runtime))
        )
          return failed("invalid_request");
        if (runtime.teamOptions && !runtime.teamOptions.role) {
          try {
            if (
              !(await this.#restartTeamTerminal(runtime, runtime.teamOptions))
            )
              return failed("invalid_request");
          } finally {
            if (!runtime.pty) runtime.clearCli(true);
          }
          const result = { terminal: this.#summary(runtime.record) };
          this.#store.saveTerminalOperationResult(context, result);
          return success(result);
        }
        if (runtime.record.restartPending && !runtime.pty)
          await this.#startAfterHostRestart(
            runtime,
            runtime.record.cols,
            runtime.record.rows,
            false,
          );
        const shell = resolveShell(this.#shells, runtime.record.shell);
        if (!shell) return failed("invalid_request");
        const definition = cliDefinitions.find(
          (definition) => definition.id === saved.cli.id,
        );
        const args = saved.session
          ? definition?.resumeArguments?.(saved.session)
          : undefined;
        // A CLI whose definition is gone resumes with the saved command.
        if (runtime.teamOptions)
          runtime.teamOptions.team.trustWorkspace = await trustTeamWorkspace(
            runtime.record.cwd,
            this.#store.sidebarOrder(),
          );
        const route =
          !runtime.teamOptions &&
          (await this.#commandRoute(terminalId, saved.cli.id, {
            rotate: true,
            prepareOnly: true,
          }));
        const launch = await this.#clis.launch(
          saved.cli.id,
          shell,
          runtime.teamOptions
            ? {
                ...(await this.#teamLaunch(
                  runtime.teamOptions,
                  shell,
                  saved.cli.id,
                )),
                initial: undefined,
                resume: true,
              }
            : undefined,
          {
            cwd: runtime.record.cwd,
            browserPreviewReady: this.browserPreviewReady?.(),
            worktreeEnvironment: await this.#worktreeEnvironment(
              runtime.record,
            ),
            waitForVersion: true,
            arguments: args,
            ...(saved.candidate
              ? { execution: { candidate: saved.candidate } }
              : {}),
            ...(route && {
              commandDirectory: route.IORI_COMMAND_DIRECTORY,
              contextDirectory: route.IORI_TEAM_FILES_DIRECTORY,
            }),
          },
        );
        if (!(await this.#resumeProcess(runtime, saved, shell, launch, args)))
          return failed("invalid_request");
        this.#scheduleSessionTitle(runtime);
        const result = { terminal: this.#summary(runtime.record) };
        this.#store.saveTerminalOperationResult(context, result);
        this.#publish({ type: "terminal.updated", terminal: result.terminal });
        return success(result);
      });
    });
  }

  // Called inside runSerial so that input cannot race the foreground check.
  async #resumeProcess(
    runtime: TerminalSession,
    saved: StoredCli,
    shell: ShellDefinition,
    launch: CliLaunch | undefined,
    args: readonly string[] = [],
  ): Promise<boolean> {
    const id = runtime.record.id;
    const observed = launch ? Boolean(launch.hooks) : saved.observed;
    const hooks = observed
      ? (launch?.hooks ??
        cliDefinitions.find((d) => d.id === saved.cli.id)?.hooks)
      : undefined;
    const command =
      launch?.command ??
      (await shellCommand(saved.command, args, shell, { commandLine: true }));
    // The new credentials belong in a fresh PTY, never in shell input.
    // A recovery shell may already be running the user's own command.
    if (
      runtime.pty &&
      !runtime.teamOptions?.role &&
      (await shellIdle(runtime.pty.pid, shell)) !== true
    )
      return false;
    // A parent resumed from a recovery shell should still return to a
    // prompt on exit, even though the shell itself must be replaced.
    const interactiveParent = Boolean(
      runtime.pty && runtime.teamOptions && !runtime.teamOptions.role,
    );
    if (runtime.commandSession) this.commandSessionEnded(id, "resumed");
    else if (saved.runtime?.commandSession)
      this.onCliCommandSessionEnded?.({
        terminalId: id,
        commandSessionId: saved.runtime.commandSession,
        reason: "resumed",
      });
    if (runtime.pty) {
      await this.#killAndWait(runtime);
      runtime.retireHook();
    }
    runtime.persistGeneration++;
    runtime.cliExitNotified = false;
    runtime.cliEnteredForeground = false;
    runtime.resetInput();
    runtime.resumedSession = Boolean(saved.session);
    runtime.cli = saved.cli;
    runtime.officialNotifyMode = launch?.officialNotifyMode;
    runtime.officialNotifySessionId =
      runtime.officialNotifyMode === "poll" && args.length
        ? saved.session?.id
        : undefined;
    runtime.hooks = hooks;
    runtime.cliReady = false;
    runtime.inputModeReady = false;
    this.#store.setTerminalCli(id, {
      ...saved,
      observed,
      ...(launch ? { command: launch.storedCommand ?? launch.command } : {}),
      resumePending: false,
    });
    try {
      await this.#spawn(
        runtime,
        shell,
        command,
        launch?.env,
        interactiveParent,
      );
    } catch (error) {
      try {
        await this.#killAndWait(runtime);
      } finally {
        this.#clearCli(runtime, false);
        this.#store.setTerminalCli(id, saved);
      }
      throw error;
    }
    this.#advanceLastUserInputAt(runtime);
    this.#saveCli(runtime);
    if (runtime.teamOptions && !runtime.teamOptions.role)
      this.onCliResumed?.(id);
    return true;
  }

  async #removeImages(path: string): Promise<void> {
    // A locked temporary image must not prevent starting or closing a Terminal.
    // A new daemon attempts to remove old images; Host reconnect keeps them.
    await rm(path, { recursive: true, force: true }).catch(() => {});
  }

  async writeImage(params: {
    terminalId: string;
    imageId: string;
    extension: TerminalImageExtension;
    data: string;
    first: boolean;
    last: boolean;
  }): Promise<Response<{ path: string }>> {
    const runtime = this.#runtimes.get(params.terminalId);
    if (!runtime) return failed("invalid_request");
    return runtime.runSerial(async () => {
      if (runtime.stopped || !runtime.pty) return failed("invalid_request");
      const directory = join(this.#imagesRoot, runtime.record.id);
      const partial = join(directory, `${params.imageId}.part`);
      const bytes = Buffer.from(params.data, "base64");
      try {
        if (params.first)
          await mkdir(directory, { recursive: true, mode: 0o700 });
        // Later chunks open an existing file, never recreate one after closing.
        const file = await open(
          partial,
          params.first ? "wx" : constants.O_WRONLY | constants.O_APPEND,
          0o600,
        );
        try {
          await file.writeFile(bytes);
        } finally {
          await file.close();
        }
        if (!params.last) return success({ path: "" });
        // Transfer IDs keep interleaved chunks separate. Allocate the short
        // visible name only on completion, inside this Terminal's serial queue.
        const imageSequence = runtime.imageSequence + 1;
        this.#store.setTerminalImageSequence(runtime.record.id, imageSequence);
        runtime.imageSequence = imageSequence;
        const path = join(directory, `${imageSequence}.${params.extension}`);
        await commitAtomicFile(partial, path);
        return success({ path });
      } catch {
        await rm(partial, { force: true }).catch(() => {});
        return failed("internal_error");
      }
    });
  }

  async shellActivity(terminalId: string): Promise<ShellActivity> {
    const runtime = this.#runtimes.get(terminalId);
    return runtime?.pty
      ? shellActivity(runtime.pty.pid, {
          shellExecutable: resolveShell(this.#shells, runtime.record.shell)
            ?.executable,
        })
      : { busy: false };
  }

  // The owning transaction has committed. Invalidate pending writes before
  // yielding to the daemon or any subscriber.
  async releaseTerminal(id: string) {
    const runtime = this.#runtimes.get(id);
    if (runtime) this.#disposeTerminal(runtime);
    this.#publish({ type: "terminal.closed", terminalId: id });
    this.#remote.send("retireRoute", id);
    await Promise.all([
      this.#remote
        .remove(id)
        .catch(() => console.warn("iori-host terminal cleanup failed")),
      basename(id) === id && id !== "." && id !== ".." && id
        ? this.#removeImages(join(this.#imagesRoot, id))
        : undefined,
    ]);
  }

  async #removeTerminal(id: string, processExited = false) {
    await this.#remote.remove(id);
    this.#remote.send("retireRoute", id);
    await this.#removeImages(join(this.#imagesRoot, id));
    const conversation = this.#store.teamConversationByTerminal(id);
    if (conversation)
      this.#remote.send(
        "retireRoute",
        conversation.parentRouteId ?? conversation.id,
      );
    this.#store.removeTerminal(id);
    this.#publish({
      type: "terminal.closed",
      terminalId: id,
      ...(processExited ? { processExited } : {}),
    });
    if (conversation?.previousParentTerminalId) {
      await this.closeTerminal(
        {
          clientPublicKey: `team:${conversation.id}`,
          operationId: randomUUID(),
        },
        conversation.previousParentTerminalId,
        true,
      );
      delete conversation.previousParentTerminalId;
      this.#store.putTeamConversation(conversation);
      this.onPreviousParentRemoved?.(conversation.id);
    }
  }

  async closeTerminal(
    context: StoreContext,
    terminalId: string,
    confirm: boolean,
  ): Promise<Response<TerminalClosedResult>> {
    return this.#withOperation(context, async () => {
      const previous =
        this.#store.terminalOperationResult<TerminalClosedResult>(context);
      if (previous) return success(previous);
      const record = this.#store.terminalSummary(terminalId);
      if (!record) {
        const result = { terminalId };
        this.#store.saveTerminalOperationResult(context, result);
        return success(result);
      }
      const runtime = this.#runtimes.get(terminalId);
      let confirmationRequired = false;
      let busyPid: number | undefined;
      let command: string | undefined;
      if (runtime) {
        await runtime.runSerial(async () => {
          await runtime.ready;
          if (!this.#store.terminalSummary(terminalId)) return;
          if (!confirm && runtime.pty) {
            const activity = await shellActivity(runtime.pty.pid, {
              name: isWindowsHost(),
              shellExecutable: resolveShell(this.#shells, record.shell)
                ?.executable,
            });
            if (activity.busy) {
              confirmationRequired = true;
              if (isWindowsHost()) command = activity.command;
              else busyPid = runtime.pty.pid;
              return;
            }
          }
          runtime.persistGeneration++;
          await this.#killAndWait(runtime);
          this.#notifyCliExit(runtime, "user");
          this.#disposeTerminal(runtime);
          await this.#removeTerminal(terminalId);
        });
      } else if (this.#store.terminalSummary(terminalId)) {
        await this.#removeTerminal(terminalId);
      }
      if (confirmationRequired) {
        if (busyPid !== undefined)
          command = (await shellActivity(busyPid)).command;
        return success({
          terminalId,
          confirmationRequired: true,
          ...(command ? { command } : {}),
        });
      }
      const result = { terminalId };
      this.#store.saveTerminalOperationResult(context, result);
      return success(result);
    });
  }

  detachConnection(connection: NativeConnection): void {
    for (const runtime of this.#runtimes.values()) {
      for (const subscriber of runtime.subscribers) {
        if (subscriber.connection === connection) {
          detachSubscriber(runtime, subscriber, OVERFLOW_RESET_CODE);
        }
      }
    }
  }

  async openStream(
    connection: NativeConnection,
    stream: NativeBiStream,
    open: TerminalOpenStream,
    readFrame: FrameReader,
  ): Promise<void> {
    const stored = this.#store.terminal(open.terminalId);
    if (!stored || !this.#store.publicTerminal(open.terminalId)) {
      await sendTerminalError(stream, "Terminal not found");
      return;
    }
    let runtime = this.#runtimes.get(open.terminalId);
    if (!runtime) runtime = this.#runtimeForStored(stored);
    if (!runtime) {
      await sendTerminalError(stream, "Terminal is unavailable");
      return;
    }

    let subscriber: TerminalSubscriber | undefined;
    let terminalClosed = false;
    try {
      await runtime.ready;
      await this.#remote.frozen(runtime.record.id, () =>
        runtime.runSerial(async () => {
          await runtime.ready;
          if (
            this.#stopping ||
            runtime.stopped ||
            this.#runtimes.get(open.terminalId) !== runtime ||
            !this.#store.terminalSummary(open.terminalId)
          ) {
            terminalClosed = true;
            return;
          }
          const runCommand = this.#store.terminalCommand(runtime.record.id);
          const previous = this.#store.isPreviousParent(open.terminalId);
          if (
            !previous &&
            !runCommand &&
            runtime.record.restartPending &&
            !runtime.setup
          ) {
            await this.#startAfterHostRestart(runtime, open.cols, open.rows);
          } else if (
            !previous &&
            !runCommand &&
            !runtime.setup &&
            runtime.record.state === "running" &&
            !runtime.pty
          ) {
            const shell = resolveShell(this.#shells, runtime.record.shell);
            if (shell) await this.#spawn(runtime, shell);
          }
          subscriber = {
            connection,
            stream,
            terminalId: open.terminalId,
            viewId: open.viewId,
            viewAttributes: open.viewAttributes,
            deviceClass: open.deviceClass,
            cols: open.cols,
            rows: open.rows,
            frames: [],
            queuedBytes: 0,
            queuedOutputBytes: 0,
            writing: false,
            finishWhenDrained: false,
            detached: false,
            sizeSuperseded: false,
            onDetach: (view) => this.#composition(runtime, view, false),
          };
          // A replacement stream keeps this view's identity while accepted
          // input can still be draining on its predecessor. Deliver that input,
          // but never let its old dimensions undo the replacement's resize.
          for (const previous of runtime.subscribers) {
            if (previous.viewId === open.viewId) previous.sizeSuperseded = true;
          }
          this.#setSize(
            runtime,
            open.cols,
            open.rows,
            subscriber,
            open.claimSize !== false,
          );
          runtime.subscribers.add(subscriber);
          const snapshot = await this.#snapshotForOpen(runtime, open);
          if (!snapshot) {
            queueFrame(runtime, subscriber, {
              kind: "terminal.error",
              message: "Terminal snapshot exceeds the receiving device's limit",
            });
            subscriber.finishWhenDrained = true;
            return;
          }
          queueFrame(runtime, subscriber, {
            kind: "terminal.snapshot",
            terminal: this.#summary(runtime.record),
            snapshot,
            sequence: runtime.sequence,
            sizeOwnerViewId: runtime.sizeOwnerViewId,
            submitResult: true,
          });
          if (
            !runtime.setup &&
            !runCommand &&
            (runtime.record.state === "error" || !runtime.pty)
          ) {
            if (runtime.record.state === "error") {
              queueFrame(runtime, subscriber, {
                kind: "terminal.exit",
                code: runtime.record.exitCode ?? null,
                signal: null,
              });
            }
            subscriber.finishWhenDrained = true;
          }
        }),
      );
      if (terminalClosed) {
        await stream.finish().catch(() => undefined);
        await stream.stop(0).catch(() => undefined);
        return;
      }
      if (!subscriber) return;
      await this.#readClientFrames(runtime, subscriber, readFrame);
    } catch {
      if (subscriber)
        detachSubscriber(runtime, subscriber, OVERFLOW_RESET_CODE);
      else await abortStream(stream, OVERFLOW_RESET_CODE);
    } finally {
      if (subscriber && !subscriber.detached) {
        detachSubscriber(runtime, subscriber, OVERFLOW_RESET_CODE);
      }
    }
  }

  disconnected(): Promise<void> {
    this.#stopping = true;
    this.#repeatedOutput.setEnabled(false);
    this.#checkpointQueue.clear();
    const closed = Promise.all([
      this.#approvals.close(),
      this.#teamNotify.close(),
    ]);
    void this.#stall.close();
    for (const runtime of this.#runtimes.values()) {
      this.#disposeTerminal(runtime);
    }
    this.#remote.dispose();
    return Promise.all([closed, this.#checkpointRunner]).then(() => undefined);
  }
  async close(): Promise<void> {
    this.#stopping = true;
    this.#repeatedOutput.setEnabled(false);
    this.#checkpointQueue.clear();
    for (const runtime of this.#runtimes.values()) runtime.clearPersistTimer();
    await Promise.all([this.#approvals.close(), this.#teamNotify.close()]);
    await this.#stall.close();
    try {
      for (const runtime of this.#runtimes.values()) {
        if (!runtime.hasScreen) continue;
        runtime.submissionStateChanged?.();
        await runtime.delivery;
        this.#saveCli(runtime);
        await runtime.runSerial(() => this.#persist(runtime));
      }
    } finally {
      for (const runtime of this.#runtimes.values())
        this.#disposeTerminal(runtime);
      this.#remote.dispose();
      await this.#checkpointRunner;
    }
  }

  #notifyCliExit(runtime: TerminalSession, reason: "user" | "exit") {
    if (runtime.cliExitNotified) return;
    runtime.cliExitNotified = true;
    runtime.notifications = runtime.notifications
      .then(() => this.onCliExit?.(runtime.record.id, reason))
      .catch(() => {
        console.error("Terminal CLI exit notification failed");
      });
  }

  // During restore, a parent can exit before TeamManager reattaches its
  // options. During launch, the live options can precede the stored team.
  #isTeamParent(runtime: TerminalSession): boolean {
    return runtime.teamOptions
      ? !runtime.teamOptions.role
      : Boolean(this.#store.teamConversationByTerminal(runtime.record.id));
  }

  #canAutoTitle(runtime: TerminalSession): boolean {
    if (!runtime.cli || runtime.teamOptions || runtime.teamChild) return false;
    const id = runtime.record.id;
    return !(
      this.#store.teamConversationByTerminal(id) ||
      this.#store.teamChildIdentityByTerminal(id) ||
      this.#store.terminalCommand(id)
    );
  }

  #applyAutoTitle(runtime: TerminalSession, candidate: string): boolean {
    if (!candidate || !this.#canAutoTitle(runtime)) return false;
    const cli = runtime.cli!;
    const shell = resolveShell(this.#shells, runtime.record.shell);
    const next = conversationTitle(runtime.record.title, candidate, {
      fallback: cli.name,
      genericNames: [cli.id, shell?.label],
      cwd: runtime.record.cwd,
      command: this.#store.terminalCli(runtime.record.id)?.command,
    });
    if (next === runtime.record.title) return false;
    runtime.record.title = next;
    return true;
  }

  #persistTitle(runtime: TerminalSession): void {
    try {
      this.#store.putTerminalSummary(runtime.record);
    } catch {
      this.#markDirty(runtime);
    }
  }

  #scheduleSessionTitle(runtime: TerminalSession): void {
    if (!this.#canAutoTitle(runtime) || runtime.titleLookup) return;
    const cli = runtime.cli!;
    const saved = this.#store.terminalCli(runtime.record.id);
    if (!saved?.session) return;
    const shell = resolveShell(this.#shells, runtime.record.shell);
    if (!shell) return;
    if (
      !isGenericTitle(runtime.record.title, [cli.name, cli.id, shell.label], {
        cwd: runtime.record.cwd,
        command: saved.command,
      })
    )
      return;
    const cliId = cli.id;
    const lookup = this.#clis
      .sessionTitle(cliId, shell, saved.session, runtime.record.cwd)
      .catch(() => undefined);
    runtime.titleLookup = lookup
      .then((title) =>
        title
          ? runtime.runSerial(() => {
              if (
                runtime.stopped ||
                this.#stopping ||
                runtime.cli?.id !== cliId ||
                !this.#applyAutoTitle(runtime, title)
              )
                return;
              this.#persistTitle(runtime);
              this.#publish({
                type: "terminal.updated",
                terminal: this.#summary(runtime.record),
              });
            })
          : undefined,
      )
      .then(
        () => undefined,
        () => undefined,
      )
      .finally(() => {
        runtime.titleLookup = undefined;
      });
  }

  #clearCli(runtime: TerminalSession, notifyExit = true): void {
    this.commandSessionEnded(
      runtime.record.id,
      notifyExit ? "exited" : "stopped",
    );
    const team = runtime.teamOptions;
    const hadCli = Boolean(runtime.cli);
    this.#approvals.remove(runtime.record.id);
    this.revokeOfficialNotify(runtime.record.id);
    this.#repeatedOutput.reset(runtime);
    const parent = !this.#stopping && hadCli && this.#isTeamParent(runtime);
    // CliInput removes a line immediately before writing it. A Host shutdown
    // leaves the queue intact for reconnection to the same daemon.
    if (!this.#stopping && runtime.pendingLines.length) {
      for (const line of runtime.pendingLines)
        if (line.deliveryId) this.#lostPendingDeliveries.add(line.deliveryId);
      this.flushLostDeliveries();
    }
    runtime.clearCli(!this.#stopping);
    if (parent) this.#saveCli(runtime);
    if (!notifyExit || this.#stopping) return;
    this.onCliStallCleared?.(runtime.record.id);
    if (hadCli && !team && !parent)
      this.#store.setTerminalCli(runtime.record.id);
    if (parent) {
      const saved = this.#store.terminalCli(runtime.record.id);
      if (saved)
        this.#store.setTerminalCli(runtime.record.id, {
          ...saved,
          resumePending: true,
        });
    }
    if (hadCli) {
      this.#notifyCliExit(
        runtime,
        runtime.userInputSinceActivity ? "user" : "exit",
      );
      runtime.userInputSinceActivity = false;
      this.onCliProcessesChanged?.();
    }
  }

  #runtimeForStored(record: StoredTerminal): TerminalSession | undefined {
    const existing = this.#runtimes.get(record.id);
    if (existing) return existing;
    try {
      const runtime = new TerminalSession(
        record,
        this.#store.terminalSetup(record.id),
        this.#remote,
      );
      this.#runtimes.set(record.id, runtime);
      return runtime;
    } catch {
      return undefined;
    }
  }

  // The directory is the shell's own only after it reported one (OSC 7);
  // otherwise it is where the shell started and may be out of date.
  #summary(record: StoredTerminal): TerminalSummary {
    const runtime = this.#runtimes.get(record.id);
    const { worktreePath, displayNumber } = this.#store.terminalDisplay(
      record.id,
      record.cwd,
    );
    if (this.#store.isPreviousParent(record.id))
      return {
        ...toSummary(record, runtime?.cwdReported ?? false),
        worktreePath,
        teamPreviousParent: true,
      };
    const recovery = this.#store.terminalCli(record.id);
    const lastUserInputAt =
      runtime?.lastUserInputAt ?? recovery?.runtime?.lastUserInputAt;
    let presentedStatus = runtime?.waitPresentation
      ? runtime.waitPresentation.previous
      : runtime?.cliStatus;
    // Derive this live flag when publishing. A new active hook cannot erase
    // it, and neither the detector nor its timestamp enters saved CLI state.
    if (runtime && presentedStatus?.state === "active") {
      const repeatingSince = this.#repeatedOutput.repeatingSince(runtime);
      if (repeatingSince !== undefined)
        presentedStatus = { ...presentedStatus, repeatingSince };
    }
    const storedCommand = this.#store.terminalCommand(record.id);
    const setup = runtime?.setup ?? this.#store.terminalSetup(record.id);
    const teamOptions = runtime?.teamOptions;
    const childIdentity =
      runtime?.teamChild ??
      (!runtime?.cli && !teamOptions && recovery
        ? this.#store.teamChildIdentityByTerminal(record.id)
        : undefined);
    const resumedConversation =
      !teamOptions && !childIdentity && !runtime?.cli
        ? this.#store.teamConversationByTerminal(record.id)
        : undefined;
    const teamConversation =
      teamOptions?.conversation ??
      childIdentity?.conversation ??
      resumedConversation?.id;
    const isTeamParent =
      Boolean(teamConversation) && !childIdentity && !teamOptions?.role;
    const conversation = isTeamParent
      ? (resumedConversation ?? this.#store.teamConversation(teamConversation!))
      : undefined;
    const teamId = isTeamParent
      ? (teamOptions?.teamId ?? conversation?.teamId)
      : undefined;
    const teamName = teamId
      ? this.#store.readTeamCurrent(teamId)?.saved.name
      : undefined;
    const teamGoal = conversation?.plan?.goal?.trim() || undefined;
    const teamPlan = teamPlanSummary(conversation?.plan);
    const pendingNotifications = runtime?.pendingNotifications;
    return {
      ...toSummary(record, runtime?.cwdReported ?? false),
      ...(lastUserInputAt === undefined ? {} : { lastUserInputAt }),
      ...(storedCommand
        ? {
            runCommand: {
              commandId: storedCommand.commandId,
              name: storedCommand.name,
              command: storedCommand.command,
              state: storedCommand.state,
              exitCode: storedCommand.exitCode,
            },
          }
        : {}),
      ...(setup
        ? { setup: { state: setup.state, exitCode: setup.exitCode } }
        : {}),
      ...(teamConversation ? { teamConversation } : {}),
      ...(isTeamParent
        ? {
            teamConversationStartedAt:
              conversation?.startedAt ?? record.createdAt,
            teamParentCandidate:
              conversation?.parent ?? teamOptions?.team.candidate,
            ...(conversation?.previousParentTerminalId
              ? {
                  previousParentTerminalId:
                    conversation.previousParentTerminalId,
                }
              : {}),
          }
        : {}),
      ...(teamName ? { teamName } : {}),
      ...(teamGoal ? { teamGoal } : {}),
      ...(teamPlan ? { teamPlan } : {}),
      ...(childIdentity ? { teamChild: childIdentity.child } : {}),
      worktreePath,
      ...(displayNumber !== undefined ? { displayNumber } : {}),
      ...(setup && recovery ? { cli: withCurrentCliIcon(recovery.cli) } : {}),
      ...(!setup && recovery?.resumePending
        ? {
            cli: withCurrentCliIcon(recovery.cli),
            cliResumePending: true,
            ...(record.state === "error" && isTeamParent
              ? { cliResumeReason: "exit" as const }
              : {}),
          }
        : {}),
      ...(runtime?.cli ? { cli: withCurrentCliIcon(runtime.cli) } : {}),
      ...(pendingNotifications ? { pendingNotifications } : {}),
      ...(runtime?.cli && presentedStatus
        ? { cliStatus: presentedStatus }
        : {}),
    };
  }

  #deferWaitingPresentation(
    runtime: TerminalSession,
    previous?: CliStatus,
  ): void {
    const elapsed = Date.now() - runtime.cliStatus!.since;
    if (elapsed >= CLI_WAIT_PRESENTATION_MS) return;
    runtime.waitPresentation = {
      previous,
      timer: setTimeout(() => {
        runtime.waitPresentation = undefined;
        if (runtime.stopped || this.#stopping || !runtime.cli) return;
        this.#notifyCliState(runtime, runtime.cliStatus!);
        this.#publish({
          type: "terminal.updated",
          terminal: this.#summary(runtime.record),
        });
      }, CLI_WAIT_PRESENTATION_MS - elapsed),
    };
  }

  #notifyCliState(runtime: TerminalSession, state: HookState): void {
    this.onCliNotification?.(this.#summary(runtime.record));
    runtime.notifications = runtime.notifications
      .then(() => this.onCliState?.(runtime.record.id, state))
      .catch(() => {
        console.error("Terminal CLI state notification failed");
      });
  }

  #endBackgroundWait(
    runtime: TerminalSession,
    publishTerminalUpdate = true,
  ): boolean {
    if (!runtime.cliStatus?.backgroundTasks?.length) return false;
    const { backgroundTasks: _backgroundTasks, ...status } = runtime.cliStatus;
    runtime.cliStatus = status;
    this.#saveCli(runtime);
    if (publishTerminalUpdate)
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
    return true;
  }

  #advanceLastUserInputAt(runtime: TerminalSession): boolean {
    const previous = runtime.lastUserInputAt;
    const now = Date.now();
    runtime.lastUserInputAt =
      previous === undefined ? now : Math.max(now, previous + 1);
    return runtime.lastUserInputAt !== previous;
  }

  #noteCliInput(
    runtime: TerminalSession,
    preserveBackgroundTasks = false,
    userInput = false,
  ): void {
    this.#repeatedOutput.reset(runtime);
    if (userInput) {
      this.#advanceLastUserInputAt(runtime);
      if (
        !preserveBackgroundTasks &&
        runtime.cliStatus?.backgroundTasks?.length
      ) {
        const { backgroundTasks: _backgroundTasks, ...status } =
          runtime.cliStatus;
        runtime.cliStatus = status;
      }
      runtime.resetStallTracking();
      if (runtime.cliStatus?.stalledSince !== undefined) {
        if (runtime.initialCliStall) {
          runtime.initialCliStall = false;
          runtime.cliStatus = undefined;
        } else {
          const { stalledSince: _stalledSince, ...rest } = runtime.cliStatus;
          runtime.cliStatus = rest;
        }
        runtime.notifications = runtime.notifications
          .then(() => this.onCliStallCleared?.(runtime.record.id))
          .catch(() => this.#reportRuntimeError(runtime));
        this.#stall.schedule();
      }
      this.#saveCli(runtime);
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
      return;
    }
    if (!preserveBackgroundTasks) this.#endBackgroundWait(runtime);
    runtime.resetStallTracking();
    if (runtime.cliStatus?.stalledSince === undefined) return;
    if (runtime.initialCliStall) {
      runtime.initialCliStall = false;
      runtime.cliStatus = undefined;
    } else {
      const { stalledSince: _stalledSince, ...rest } = runtime.cliStatus;
      runtime.cliStatus = rest;
    }
    runtime.notifications = runtime.notifications
      .then(() => this.onCliStallCleared?.(runtime.record.id))
      .catch(() => this.#reportRuntimeError(runtime));
    this.#saveCli(runtime);
    this.#publish({
      type: "terminal.updated",
      terminal: this.#summary(runtime.record),
    });
    this.#stall.schedule();
  }

  #updateCliState(
    runtime: TerminalSession,
    next: HookState | undefined,
    publishTerminalUpdate = true,
  ): boolean {
    if (!next || !runtime.cli || runtime.stopped || this.#stopping)
      return false;
    if (next.state !== "active" || runtime.cliStatus?.state !== "active")
      this.#repeatedOutput.reset(runtime);
    // A CLI may stay in "waiting" throughout tool execution. A new request
    // can also have exactly the same summary as the one just answered.
    if (next.state !== "waiting") runtime.awaitingApprovalAnswer = false;
    else if (runtime.cliStatus?.state !== "waiting" || next.attention)
      runtime.awaitingApprovalAnswer = true;
    const pending = runtime.cliStatus?.attention?.approval;
    if (pending && !next.attention?.approval) {
      if (next.state === "waiting" && next.attention?.kind === "approval") {
        next = { ...next, attention: runtime.cliStatus!.attention };
      } else this.#approvals.cancel(runtime.record.id);
    }
    runtime.resetStallTracking();
    const initialStall = runtime.initialCliStall;
    if (initialStall) {
      runtime.initialCliStall = false;
      runtime.cliStatus = undefined;
    }
    next = (runtime.toolActivity ??= new ToolActivity()).update(next);
    if (next.response)
      next = { ...next, response: notificationText(next.response) };
    const sameInternalState =
      runtime.cliStatus?.state === next.state &&
      runtime.cliStatus.outcome === next.outcome &&
      runtime.cliStatus.failure === next.failure &&
      JSON.stringify(runtime.cliStatus.attention) ===
        JSON.stringify(next.attention);
    const activityOnly =
      !next.backgroundTasks?.length &&
      sameInternalState &&
      runtime.cliStatus?.response === next.response &&
      JSON.stringify(runtime.cliStatus?.backgroundTasks) ===
        JSON.stringify(next.backgroundTasks);
    const hadStall =
      initialStall || runtime.cliStatus?.stalledSince !== undefined;
    if (
      activityOnly &&
      JSON.stringify(runtime.cliStatus?.activity) ===
        JSON.stringify(next.activity) &&
      !hadStall
    ) {
      if (next.state === "done") this.#scheduleSessionTitle(runtime);
      return false;
    }
    const previous = runtime.cliStatus;
    if (
      (next.state === "active" || next.state === "waiting") &&
      (!previous ||
        (previous.state !== "active" && previous.state !== "waiting"))
    )
      runtime.cliWorkGeneration = randomUUID();
    // An unseen wait must not restart elapsed time when the CLI resumes the
    // same activity. Keep that continuity in the saved/internal state too.
    const continued =
      next.state !== "waiting"
        ? (runtime.waitPresentation?.previous ?? previous)
        : previous;
    const sameState =
      !next.backgroundTasks?.length &&
      continued?.state === next.state &&
      continued.outcome === next.outcome &&
      JSON.stringify(continued.attention) === JSON.stringify(next.attention);
    const resumedUnseen = Boolean(runtime.waitPresentation && sameState);
    const failure = next.state === "done" && next.outcome === "failure";
    const previousFailure =
      previous?.state === "done" && previous.outcome === "failure";
    const seen = failure
      ? previousFailure
        ? previous?.seen
        : false
      : undefined;
    const { seen: _hookSeen, ...nextState } = next;
    runtime.cliStatus = {
      ...nextState,
      ...(seen === undefined ? {} : { seen }),
      since: sameState ? continued!.since : Date.now(),
      ...(next.state === "waiting"
        ? {
            waitingSince:
              previous?.state === "waiting"
                ? (previous.waitingSince ?? previous.since)
                : Date.now(),
          }
        : {}),
    };
    if (next.state !== "waiting") runtime.clearWaitingPresentation();
    else if (previous?.state !== "waiting")
      this.#deferWaitingPresentation(runtime, previous);
    if (!activityOnly && !runtime.waitPresentation && !resumedUnseen)
      this.#notifyCliState(runtime, next);
    if (hadStall) {
      runtime.notifications = runtime.notifications
        .then(() => this.onCliStallCleared?.(runtime.record.id))
        .catch(() => this.#reportRuntimeError(runtime));
    }
    if (next.state === "waiting" && runtime.automaticDeliveryActive) {
      runtime.wakeAutomatic?.();
      void runtime
        .runSerial(async () => {
          runtime.automaticDeliveryActive = false;
          await this.#flushInput(runtime);
        })
        .catch(() => this.#reportRuntimeError(runtime));
    }
    runtime.submissionStateChanged?.();
    this.#saveCli(runtime);
    this.#checkBaseline(runtime);
    this.#input.sendPendingLines(runtime);
    if (publishTerminalUpdate)
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
    if (runtime.cliStatus.state === "active") this.#stall.schedule();
    if (next.state === "done") this.#scheduleSessionTitle(runtime);
    return true;
  }

  /** A CLI outside a team has its own route; the Host lets it read the Forge only. */
  #commandRoute(
    id: string,
    cliId: string,
    options?: { rotate?: boolean; prepareOnly?: boolean },
  ): Promise<Record<string, string>> {
    return this.#remote.channel.call(
      "commandRoute",
      id,
      { terminal: id } satisfies CliCaller,
      cliDefinitions
        .find((definition) => definition.id === cliId)
        ?.teamCommandDirectory?.(),
      options,
    );
  }

  #worktreeEnvironment(record: StoredTerminal, root?: string) {
    return this.#store.worktreeEnvironment(
      this.#store.terminalWorktree(record.id) ?? record.cwd,
      root,
    );
  }

  async #teamLaunch(
    options: TeamTerminalOptions,
    shell: ShellDefinition,
    cliId: string,
  ) {
    if (!options.role && !options.child) {
      options.team.isParent = true;
      if (cliDefinitions.find((d) => d.id === cliId)?.officialTeamNotify) {
        const context = await hookInstallContext(shell, cliId, "", false);
        options.team.notifyHookCommand = context.commandForEvent("FileChanged");
      }
    }
    return options.team;
  }

  async #launchEnvironment(
    runtime: TerminalSession,
    shell: ShellDefinition,
  ): Promise<Record<string, string> | undefined> {
    const launch = await this.#cliLaunch(runtime, shell);
    runtime.officialNotifyMode = launch?.officialNotifyMode;
    return launch?.env;
  }

  async #cliLaunch(
    runtime: TerminalSession,
    shell: ShellDefinition,
    automation?: WorktreeSetup["automation"],
  ) {
    const saved = this.#store.terminalCli(runtime.record.id);
    const cliId = runtime.cli?.id ?? saved?.cli.id;
    if (!cliId) return undefined;
    if (runtime.teamOptions)
      runtime.teamOptions.team.trustWorkspace = await trustTeamWorkspace(
        runtime.record.cwd,
        this.#store.sidebarOrder(),
      );
    const route =
      !runtime.teamOptions &&
      (await this.#commandRoute(runtime.record.id, cliId, {
        prepareOnly: true,
      }));
    let initial: string | undefined;
    if (automation) {
      const directory =
        runtime.teamOptions?.team.teamFilesDirectory ||
        (route && route.IORI_TEAM_FILES_DIRECTORY);
      if (!directory || (route && !saved?.candidate)) return undefined;
      const path = await copyDeliveryFile(
        automation.runId + ".md",
        directory,
        automation.instruction,
      );
      initial = runtime.teamOptions
        ? teamRequestPrompt(
            cliDefinitions.find((definition) => definition.id === cliId),
            runtime.teamOptions.team.instructionFile,
            path,
          )
        : `Read ${path} and follow its instructions.`;
    }
    return this.#clis.launch(
      cliId,
      shell,
      runtime.teamOptions
        ? {
            ...(await this.#teamLaunch(runtime.teamOptions, shell, cliId)),
            ...(initial && { initial }),
            ...(automation && saved?.session && { resume: true }),
          }
        : undefined,
      {
        cwd: runtime.record.cwd,
        browserPreviewReady: this.browserPreviewReady?.(),
        worktreeEnvironment: await this.#worktreeEnvironment(
          runtime.record,
          runtime.setup?.rootPath,
        ),
        ...(automation && saved?.session && { savedSession: saved.session }),
        ...(route && {
          ...(automation && { commandDirectory: route.IORI_COMMAND_DIRECTORY }),
          contextDirectory: route.IORI_TEAM_FILES_DIRECTORY,
        }),
        ...(!route || !saved?.candidate
          ? {}
          : {
              execution: {
                candidate: saved.candidate,
                initial,
                teamFilesDirectory: route.IORI_TEAM_FILES_DIRECTORY,
              },
            }),
      },
    );
  }

  respondApproval(
    terminalId: string,
    approvalId: string,
    decision: "allow" | "deny",
  ) {
    const runtime = this.#runtimes.get(terminalId);
    if (!runtime?.cli || runtime.stopped)
      return { status: "unavailable" as const };
    const result = this.#approvals.respond(terminalId, approvalId, decision);
    if (result.status === "sent") {
      const changed = this.#advanceLastUserInputAt(runtime);
      const statePublished =
        runtime.cliStatus?.attention?.approval?.id === approvalId &&
        this.#updateCliState(runtime, {
          state: "active",
          ...(runtime.cliStatus.backgroundTasks
            ? { backgroundTasks: runtime.cliStatus.backgroundTasks }
            : {}),
        });
      if (changed && !statePublished) {
        this.#saveCli(runtime);
        this.#publish({
          type: "terminal.updated",
          terminal: this.#summary(runtime.record),
        });
      }
    }
    return result;
  }

  #refreshUsageAfterResponse(runtime: TerminalSession): void {
    const cliId = runtime.cli?.id;
    this.#clis.refreshUsage(cliId);
    if (!cliId) return;
    const model =
      runtime.observedModel ?? runtime.teamOptions?.team.candidate.model ?? "";
    const target = this.#clis.resolveUsageTargetFor(cliId, model).target;
    if (target && target.cli !== cliId) this.#clis.refreshUsage(target.cli);
  }
  async #registerCliHooks(runtime: TerminalSession): Promise<void> {
    if (runtime.hooks?.approval && !runtime.approvalFile) {
      runtime.approvalFile = await this.#approvals.register(
        runtime.record.id,
        (payload, id) =>
          runtime.runSerial(() => {
            if (
              this.#stopping ||
              runtime.stopped ||
              (payload.iori_cli && runtime.cli?.id !== payload.iori_cli)
            )
              return false;
            const session = cliDefinitions
              .find((d) => d.id === runtime.cli?.id)
              ?.session?.(payload);
            const currentSession = this.#store.terminalCli(
              runtime.record.id,
            )?.session;
            if (session && currentSession && session.id !== currentSession.id)
              return false;
            const approval = runtime.hooks?.approval?.(payload, id);
            if (!approval) return false;
            const next = runtime.hooks?.normalize(
              payload,
              runtime.cliStatus,
              runtime.record.cwd,
            );
            if (next?.attention?.kind !== "approval") return false;
            this.#updateCliState(runtime, {
              ...next,
              attention: { ...next.attention, approval },
            });
            return true;
          }),
        (id) => {
          if (runtime.cliStatus?.attention?.approval?.id !== id) return;
          const { approval: _approval, ...attention } =
            runtime.cliStatus.attention;
          // Removing the capability cannot end the CLI's own approval prompt.
          runtime.cliStatus = { ...runtime.cliStatus, attention };
          if (!runtime.waitPresentation && !this.#stopping)
            this.#notifyCliState(runtime, runtime.cliStatus);
          this.#saveCli(runtime);
          this.#publish({
            type: "terminal.updated",
            terminal: this.#summary(runtime.record),
          });
        },
      );
    }
    if (runtime.hooks?.observe && !runtime.hookObserver) {
      runtime.hookObserver = runtime.hooks.observe((state) => {
        void runtime
          .runSerial(() => {
            this.#updateCliState(runtime, state);
            if (state.state === "done")
              this.#refreshUsageAfterResponse(runtime);
          })
          .catch(() => this.#reportRuntimeError(runtime));
      });
      await runtime.hookObserver.restore(
        this.#store.terminalCli(runtime.record.id)?.session?.file,
        runtime.cliStatus,
      );
    }

    if (runtime.hooks && !runtime.hookRoute)
      runtime.hookRoute = await this.#remote.hook(
        runtime.record.id,
        (payload) =>
          runtime.runSerial(async () => {
            if (this.#stopping) throw new Error("Terminal Host is stopping");
            if (!runtime.cli || runtime.stopped) return;
            // Not another CLI's hooks: a CLI can also run the hooks that iori
            // wrote for another CLI (Grok reads Claude Code's settings). A
            // hook without an id, written before hooks carried one, is this
            // Terminal's CLI's.
            if (payload.iori_cli && payload.iori_cli !== runtime.cli.id) return;
            // Nested Claude commands inherit the hook URL. Ignore their entire
            // lifecycle before it can change the parent transcript or status.
            if (
              runtime.officialNotifyMode === "claude-file-changed" &&
              runtime.officialNotifySessionId &&
              typeof payload.session_id === "string" &&
              runtime.officialNotifySessionId !== payload.session_id &&
              (payload.hook_event_name !== "SessionStart" ||
                payload.source === "startup" ||
                payload.iori_cli_entrypoint === "sdk-cli")
            )
              return;
            const applyState = await runtime.hookObserver?.onHook(payload);
            // A CLI's own plugin sends the common shape; the values come from
            // outside iori and are read for their form.
            const common = readCommonHook(payload);
            const promptText =
              applyState === false ? undefined : userPromptFromHook(payload);
            const titleChanged = promptText
              ? this.#applyAutoTitle(runtime, promptText)
              : false;
            const observedModel =
              common?.model ??
              cliDefinitions
                .find((d) => d.id === runtime.cli?.id)
                ?.observedModel?.(payload);
            if (observedModel && runtime.observedModel !== observedModel) {
              runtime.observedModel = observedModel;
              this.onCliProcessesChanged?.();
            }
            const identity =
              common?.session ??
              cliDefinitions
                .find((definition) => definition.id === runtime.cli?.id)
                ?.session?.(payload);
            if (identity) {
              const cli = this.#store.terminalCli(runtime.record.id);
              if (cli)
                this.#store.setTerminalCli(runtime.record.id, {
                  ...cli,
                  session: identity,
                });
              if (common?.tokens)
                runtime.hookTokens = {
                  sessionId: identity.id,
                  usage: common.tokens,
                };
            } else if (common?.tokens) {
              const session = this.#store.terminalCli(
                runtime.record.id,
              )?.session;
              if (session)
                runtime.hookTokens = {
                  sessionId: session.id,
                  usage: common.tokens,
                };
            }
            const sessionStart = runtime.hooks?.isSessionStart?.(payload);
            let dispatchedBatch: string | undefined;
            if (
              runtime.officialNotifyMode === "poll" &&
              applyState !== false &&
              payload.iori_notify_ready === true
            )
              runtime.officialNotifyReadyHint = true;
            if (
              runtime.officialNotifyMode === "claude-file-changed" &&
              applyState !== false
            ) {
              const sessionId =
                typeof payload.session_id === "string"
                  ? payload.session_id
                  : undefined;
              if (sessionStart) {
                if (runtime.officialNotifySessionId !== sessionId) {
                  for (const line of runtime.pendingLines)
                    if (line.officialState === "dispatched")
                      line.officialState = "uncertain";
                }
                runtime.officialNotifyConnected =
                  payload.iori_notify_watch_registered === true && !!sessionId;
                runtime.officialNotifySessionId = sessionId;
                runtime.officialWakePending = false;
              } else if (
                sessionId &&
                sessionId === runtime.officialNotifySessionId &&
                ["UserPromptSubmit", "PreToolUse", "Stop"].includes(
                  String(payload.hook_event_name),
                )
              ) {
                dispatchedBatch = runtime.pendingLines.find(
                  (line) => line.officialState === "dispatched",
                )?.officialBatchId;
              }
            }
            if (sessionStart) {
              if (!initialPromptReadyWhen(runtime)) runtime.cliReady = true;
              // A paste-based initial prompt still waits for the actual PTY write.
              if (!runtime.initialInput) {
                runtime.initialArgumentDelivered?.();
                if (runtime.initialReceipts) {
                  for (const callback of new Set(
                    runtime.initialReceipts.values(),
                  ))
                    callback();
                  runtime.initialReceipts = undefined;
                }
                for (const id of runtime.initialDeliveryIds ?? [])
                  this.onDelivered?.(id);
                runtime.initialArgumentDelivered = undefined;
                runtime.initialDeliveryIds = undefined;
              }
            }
            const next =
              applyState === false
                ? undefined
                : (common?.state ??
                  runtime.hooks?.normalize(
                    payload,
                    runtime.cliStatus,
                    runtime.record.cwd,
                  ));
            const backgroundWaitChanged =
              applyState !== false && this.#endBackgroundWait(runtime, false);
            // A resumed CLI may skip SessionStart. A main conversation event
            // proves it is running, but does not acknowledge initial arguments.
            const sessionEnd = [
              payload.hook_event_name,
              payload.hookEventName,
              payload.event,
            ].some(
              (event) =>
                event === "SessionEnd" ||
                event === "session_shutdown" ||
                event === "session_end",
            );
            if (next && !sessionEnd) {
              if (
                runtime.hooks?.isSessionStart &&
                !initialPromptReadyWhen(runtime)
              )
                runtime.cliReady = true;
              if (["active", "done"].includes(next.state))
                runtime.userInputSinceActivity = false;
            }
            if (
              !dispatchedBatch &&
              next &&
              (payload.hook_event_name === "UserPromptSubmit" ||
                next.state === "done")
            )
              runtime.inputGuard.confirmed();
            if (titleChanged) this.#persistTitle(runtime);
            const statePublished = this.#updateCliState(runtime, next);
            if ((titleChanged || backgroundWaitChanged) && !statePublished)
              this.#publish({
                type: "terminal.updated",
                terminal: this.#summary(runtime.record),
              });
            if (dispatchedBatch)
              this.#input.acknowledgeOfficial(runtime, {
                batchId: dispatchedBatch,
                status: "accepted",
              });
            if (next?.state === "done")
              this.#refreshUsageAfterResponse(runtime);
            this.#input.sendInitialInput(runtime);
            // SessionStart can signal readiness without changing the CLI state.
            this.#input.sendPendingLines(runtime);
            this.#saveCli(runtime);
          }),
      );
    if (runtime.hookRoute)
      this.#hookPort = Number(new URL(runtime.hookRoute.url).port);
  }

  #registerOfficialNotify(runtime: TerminalSession, commandSession: string) {
    const mode = runtime.officialNotifyMode;
    const cli = runtime.cli?.id;
    if (
      !cli ||
      !mode ||
      !runtime.teamOptions ||
      runtime.teamOptions.role ||
      runtime.teamChild ||
      runtime.teamUnrestored ||
      runtime.officialNotifyDisabled
    )
      return;
    const id = runtime.record.id;
    const { file, wake } = this.#teamNotify.register(id, {
      mode,
      cli,
      commandSession,
      serial: (action) => runtime.runSerial(action),
      valid: () =>
        !!runtime.teamOptions &&
        !runtime.teamOptions.role &&
        !runtime.teamChild &&
        !runtime.teamUnrestored &&
        !runtime.officialNotifyDisabled &&
        runtime.cli?.id === cli &&
        runtime.commandSession === commandSession &&
        this.resolveCommandSession(commandSession)?.terminalId === id,
      connected: () => {
        if (runtime.officialNotifyConnected) return;
        runtime.officialNotifyConnected = true;
        this.#saveCli(runtime);
      },
      sessionId: () => runtime.officialNotifySessionId,
      claimMissed: () => {
        runtime.officialWakePending = false;
      },
      take: () => this.#input.takeOfficial(runtime),
      ack: (ack) => this.#input.acknowledgeOfficial(runtime, ack),
      disconnected: (batchId) =>
        this.#input.disconnectOfficial(runtime, batchId),
    });
    return {
      file,
      wake,
      sessionId: mode === "poll" ? runtime.officialNotifySessionId : undefined,
    };
  }

  async #spawn(
    runtime: TerminalSession,
    shell: ShellDefinition,
    command?: string,
    launchEnvironment?: Record<string, string>,
    interactiveParent = false,
  ): Promise<void> {
    runtime.persistGeneration++;
    await runtime.ready;
    const setup = runtime.setup?.state === "running";
    const cliId = !setup && command ? runtime.cli?.id : undefined;
    if (cliId) await this.#registerCliHooks(runtime);
    const marker = randomUUID();
    runtime.cliMarker = marker;
    const dialect = shellDialect(shell);
    const team = cliId ? runtime.teamOptions : undefined;
    let commandEnvironment: Record<string, string> | undefined;
    if (cliId) {
      const caller = this.#caller(runtime);
      commandEnvironment =
        "terminal" in caller
          ? await this.#commandRoute(runtime.record.id, cliId)
          : {
              ...team?.env,
              ...(await this.#remote.channel.call(
                "commandRoute",
                commandKey(caller),
                caller,
              )),
            };
    }
    const runCommand = this.#store.terminalCommand(runtime.record.id);
    const managed =
      setup || !!runCommand || Boolean(team && !interactiveParent);
    const integration =
      !managed && commandEnvironment
        ? await this.#shellIntegration.prepare(shell, process.env)
        : undefined;
    // Supported interactive shells restore PATH after reading user profiles,
    // before the line editor starts. Managed commands and other shells keep
    // their existing prefix; none of these prefixes enter the stored command.
    const commandPath = Boolean(
      !integration && (team || (commandEnvironment && dialect === "posix")),
    );
    if (command && commandPath) command = withCommandPath(command, shell);
    runtime.inputModeReady = false;
    runtime.initialPromptWorking = false;
    runtime.initialPromptSignaled = false;
    if ((setup || runCommand) && dialect === "powershell")
      command = `$global:LASTEXITCODE=0\n${command}\nif (-not $?) { if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; exit 1 }`;
    const args = managed
      ? managedCommandArguments(command!, shell)
      : command
        ? cliStartup(
            command,
            integration ? { ...shell, args: integration.args } : shell,
            marker,
          )
        : (integration?.args ?? shell.args);
    const hasLineEditor = !["sh", "dash"].includes(basename(shell.executable));
    runtime.shellReady = dialect !== "posix" || !hasLineEditor;
    runtime.promptMarkerRepeats = false;
    runtime.cliEnteredForeground = false;
    if (!managed && dialect === "posix" && hasLineEditor) {
      runtime.pendingCliCommand = command;
      runtime.lineEditorReady = new LineEditorReady();
    }
    const worktreeEnvironment = launchEnvironment?.IORI_PORT
      ? undefined
      : await this.#worktreeEnvironment(
          runtime.record,
          runtime.setup?.rootPath ?? runCommand?.workspacePath,
        );
    const notify = commandEnvironment?.IORI_COMMAND_SESSION
      ? this.#registerOfficialNotify(
          runtime,
          commandEnvironment.IORI_COMMAND_SESSION,
        )
      : undefined;
    const env = ptyEnvironment(
      {
        ...process.env,
        ...worktreeEnvironment,
        TERM: "xterm-256color",
        IORI_CLI_HOOK_URL: runtime.hookRoute?.url ?? "",
        IORI_CLI_HOOK_ENV_CONTEXT: "",
        IORI_CLI_HOOK_ENV_CLI: "",
        IORI_CLI_HOOK_ENV_FORMAT: "",
        IORI_CLI_HOOK_ENV_EVENT: "",
        IORI_CLI_HOOK_INSTRUCTION_FILE: "",
        IORI_CLI_HOOK_INSTRUCTION_ONCE: "",
        IORI_CLI_APPROVAL_FILE: runtime.approvalFile ?? "",
        IORI_CLI_NOTIFY_FILE: notify?.file ?? "",
        IORI_CLI_NOTIFY_WATCH_PATH: notify?.wake ?? "",
        IORI_CLI_NOTIFY_WATCH_CLI: "",
        IORI_CLI_NOTIFY_SESSION_ID: notify?.sessionId ?? "",
        IORI_CLI_TRANSCRIPT_REVIEWER: "",
        ...(dialect === "cmd"
          ? { IORI_ESCAPE: "\u001b", IORI_BELL: "\u0007" }
          : {}),
        ...(cliId && runtime.hooks?.env),
        IORI_COMMAND_BIN: "",
        IORI_COMMAND_DIRECTORY: "",
        IORI_COMMAND_AUTH: "",
        IORI_COMMAND_SESSION: "",
        IORI_TEAM_FILES_DIRECTORY: "",
        ...launchEnvironment,
        ...commandEnvironment,
        ...integration?.env,
        ...(team
          ? cliDefinitions
              .find((definition) => definition.id === cliId)
              ?.teamEnvironment?.(team.team)
          : {}),
      },
      commandEnvironment?.IORI_COMMAND_BIN,
    );
    const child = await this.#remote.spawn({
      id: runtime.record.id,
      executable: shell.executable,
      args,
      seed: "",
      options: {
        name: "xterm-256color",
        cols: runtime.record.cols,
        rows: runtime.record.rows,
        cwd: runtime.record.cwd,
        env,
        encoding: "utf8",
        ...getWindowsPtySpawnOptions(),
      },
    });
    runtime.pty = child;
    runtime.commandSession = commandEnvironment?.IORI_COMMAND_SESSION;
    runtime.submissionStateChanged?.();
    runtime.ptyExited = false;
    this.#bindCommandSession(runtime);
    runtime.userInputSinceActivity = false;
    runtime.cliReady = false;
    this.onCliProcessesChanged?.();
    runtime.backpressured = false;
    runtime.record.state = "running";
    runtime.record.exitCode = null;
    runtime.record.restartPending = false;
    this.#store.putTerminalSummary(runtime.record);
    // A replacement PTY invalidates an older checkpoint even if it has not
    // produced output yet.
    runtime.persistGeneration++;
    this.#markDirty(runtime);
    this.#observe(runtime, shell, managed);
    if (runtime.teamOptions && !runtime.cliStatus) runtime.resetStallTracking();
    this.#stall.schedule();
    // Argument-based launches without a SessionStart hook have no later
    // receipt. Do not acknowledge the preceding worktree setup process.
    if (
      cliId &&
      !runtime.initialInput &&
      !runtime.hooks?.isSessionStart &&
      !runtime.initialArgumentDelivered &&
      runtime.initialDeliveryIds?.[0]?.startsWith("assignment:")
    ) {
      for (const id of runtime.initialDeliveryIds) this.onDelivered?.(id);
      runtime.initialDeliveryIds = undefined;
    }
    this.#saveCli(runtime, managed);
    if (!managed && command && dialect === "posix" && !hasLineEditor)
      await child.write(command + "\r");
  }
  #applyParserEvents(
    runtime: TerminalSession,
    shell: ShellDefinition,
    events: ParserEvent[],
    historical = false,
  ): void {
    for (const event of events) {
      if (event.kind === "csi") {
        const cursor = cliDefinitions.find(
          (d) => d.id === runtime.cli?.id,
        )?.waitForInputCursor;
        if (
          !runtime.pendingCliCommand &&
          (cursor
            ? event.params.includes(25) && event.modes.bracketedPaste
            : event.params.includes(2004))
        )
          runtime.inputModeReady = true;
      } else {
        if (
          !historical &&
          !runtime.pendingCliCommand &&
          event.number === 7501
        ) {
          if (canResumeWithoutSessionStart(runtime)) {
            const state = osc7501ResumeState(event, runtime.cli?.id);
            if (state === "idle" || state === "done")
              runtime.resumePromptReady = true;
            else if (state === "blocked") runtime.resumePromptReady = false;
          }
          if (initialPromptReadyWhen(runtime) === "osc7501-idle") {
            const state = osc7501Fields(event.data)?.get("state");
            if (state === "working") runtime.initialPromptWorking = true;
            if (state === "idle" && runtime.initialPromptWorking)
              runtime.initialPromptSignaled = true;
          }
        }
        const cli = runtime.cli;
        const titleEvent = event.number === 0 || event.number === 2;
        const command =
          titleEvent && cli
            ? this.#store.terminalCli(runtime.record.id)?.command
            : undefined;
        // Historical OSC replay uses the same generic filter: stale shell,
        // folder and launch-command titles never roll back a saved title,
        // while a concrete OSC title from the CLI itself still wins.
        if (
          applyTerminalMetadata(
            runtime.record,
            [event],
            cli?.name ?? shell.label,
            cli
              ? {
                  cli: { id: cli.id, name: cli.name },
                  shellLabel: shell.label,
                  command,
                  windows: process.platform === "win32",
                  ignoreTitle: Boolean(runtime.pendingCliCommand),
                }
              : undefined,
          )
        )
          runtime.cwdReported = true;
        if (runtime.pendingCliCommand && titleEvent) {
          const fallback = cli?.name ?? shell.label;
          if (
            !cli ||
            isGenericTitle(
              runtime.record.title,
              [cli.name, cli.id, shell.label],
              { cwd: runtime.record.cwd, command },
            )
          )
            runtime.record.title = fallback;
        }
        if (
          !historical &&
          event.number === 133 &&
          shellDialect(shell) !== "posix" &&
          event.data === `D;${runtime.cliMarker}`
        ) {
          this.#clearCli(runtime);
          runtime.record.title = shell.label;
        }
        if (!historical)
          this.#updateCliState(
            runtime,
            runtime.hookObserver?.onOsc?.(
              event.number,
              event.data,
              runtime.cliStatus,
            ),
          );
      }
    }
  }

  #scheduleInputReady(runtime: TerminalSession) {
    const { cli, pty } = runtime;
    if (
      !cli ||
      !pty ||
      runtime.setup ||
      runtime.cliReady ||
      runtime.pendingCliCommand ||
      runtime.initialInputTimer ||
      !runtime.initialInput ||
      runtime.hooks?.isSessionStart ||
      cliDefinitions.find((definition) => definition.id === cli.id)
        ?.waitForBracketedPaste
    )
      return;
    const timer = setTimeout(() => {
      void runtime
        .runSerial(() => {
          // A later output chunk or disposal cancels even a callback
          // already queued behind parsing. Never write into another CLI.
          if (runtime.initialInputTimer !== timer) return;
          runtime.initialInputTimer = undefined;
          if (
            runtime.stopped ||
            this.#stopping ||
            runtime.ptyExited ||
            runtime.pty !== pty ||
            runtime.cli !== cli
          )
            return;
          runtime.cliReady = true;
          this.#input.sendInitialInput(runtime);
          this.#input.sendPendingLines(runtime);
          this.#saveCli(runtime);
        })
        .catch(() => this.#reportRuntimeError(runtime));
    }, INITIAL_INPUT_QUIET_MS);
    runtime.initialInputTimer = timer;
  }

  #observe(runtime: TerminalSession, shell: ShellDefinition, managed: boolean) {
    const child = runtime.pty!,
      dialect = shellDialect(shell);
    const hasLineEditor = !["sh", "dash"].includes(basename(shell.executable));
    const output = child.onData((batch) => {
      const { data } = batch;
      runtime.clearInitialInputTimer();
      if (runtime.stopped || this.#stopping) return;
      if (data.length > 0) runtime.lastOutputAt = Date.now();
      // Bound pending parser work at the PTY's read boundary, without delaying other terminals.
      child.pause();
      return runtime
        .runSerial(async () => {
          if (runtime.stopped || this.#stopping || runtime.pty !== child)
            return;
          const previousCli = runtime.cli;
          const reported = runtime.cwdReported;
          const previousCwd = runtime.record.cwd,
            previousTitle = runtime.record.title;
          if (batch.modes) {
            runtime.modes = batch.modes.modes;
            runtime.showCursor = batch.modes.showCursor;
          }
          this.#applyParserEvents(runtime, shell, batch.events);
          if (
            !runtime.cliReady &&
            !runtime.setup &&
            !runtime.pendingCliCommand &&
            runtime.inputModeReady &&
            runtime.modes.bracketedPaste
          ) {
            if (initialPromptReadyWhen(runtime))
              runtime.cliReady = Boolean(runtime.initialPromptSignaled);
            else if (
              runtime.resumedSession &&
              canResumeWithoutSessionStart(runtime)
            )
              runtime.cliReady = runtime.resumePromptReady;
            else runtime.cliReady = !runtime.hooks?.isSessionStart;
          }
          this.#input.sendInitialInput(runtime);
          this.#input.sendPendingLines(runtime);
          runtime.sequence += 1;
          this.#checkBaseline(runtime);

          const editorReady = runtime.lineEditorReady?.scan(data);
          if (editorReady) runtime.shellReady = true;
          if (
            editorReady === "prompt" &&
            (runtime.pendingCliCommand || !runtime.cli)
          )
            runtime.promptMarkerRepeats = true;
          const useForeground = !hasLineEditor || !runtime.promptMarkerRepeats;
          if (runtime.pendingCliCommand && editorReady) {
            const input = runtime.pendingCliCommand;
            runtime.pendingCliCommand = undefined;
            runtime.inputModeReady = false;
            await child.write(input + "\r");
          } else if (
            !managed &&
            runtime.cli &&
            !runtime.setup &&
            dialect === "posix" &&
            !runtime.pendingCliCommand &&
            (editorReady === "prompt" || useForeground)
          ) {
            const ownsForeground = await shellIdle(child.pid, shell);
            // sh/dash and Bash 3.2 lack a recurring prompt notification.
            // Observe the child before treating shell output as CLI exit.
            if (useForeground && ownsForeground === false)
              runtime.cliEnteredForeground = true;
            // A CLI may itself enable bracketed paste. Only recognize the
            // recurring shell marker when the shell owns the foreground.
            if (ownsForeground === true && editorReady === "prompt")
              runtime.promptMarkerRepeats = true;
            if (
              ownsForeground === true &&
              (useForeground
                ? runtime.cliEnteredForeground
                : editorReady === "prompt")
            ) {
              this.#clearCli(runtime);
              runtime.record.title = shell.label;
            }
          }
          const changed =
            previousCli !== runtime.cli ||
            previousCwd !== runtime.record.cwd ||
            previousTitle !== runtime.record.title ||
            runtime.cwdReported !== reported;
          for (const subscriber of runtime.subscribers) {
            queueOutput(runtime, subscriber, data, runtime.sequence);
          }
          if (changed) {
            try {
              this.#store.putTerminalSummary(runtime.record);
            } catch {
              this.#markDirty(runtime);
            }
            this.#publish({
              type: "terminal.updated",
              terminal: this.#summary(runtime.record),
            });
          }
          this.#saveCli(runtime);
          this.#markDirty(runtime);
          this.#scheduleInputReady(runtime);
        })
        .catch(() => this.#reportRuntimeError(runtime))
        .finally(() => {
          if (runtime.stopped || this.#stopping || runtime.pty !== child)
            return;
          if (allBehind(runtime, OUTPUT_HIGH_WATERMARK))
            runtime.backpressured = true;
          else child.resume();
        });
    });
    runtime.dataDisposer = {
      dispose: () => {
        runtime.clearInitialInputTimer();
        output.dispose();
      },
    };
    runtime.exitDisposer = child.onExit(({ exitCode, signal }) => {
      if (runtime.pty === child) {
        runtime.ptyExited = true;
        this.commandSessionEnded(runtime.record.id, "exited");
        this.#repeatedOutput.reset(runtime);
        runtime.persistGeneration++;
      }
      return runtime
        .runSerial(async () => {
          if (this.#stopping) throw new Error("Terminal Host is stopping");
          if (runtime.stopped || runtime.pty !== child) return;
          const reportedExitCode =
            signal !== undefined && signal !== 0 ? 128 + signal : exitCode;
          runtime.clearPersistTimer();
          runtime.detachPtyObservers();
          runtime.pty = undefined;
          const command = this.#store.terminalCommand(runtime.record.id);
          if (command) {
            await this.#commandExited(runtime, command, reportedExitCode);
            return;
          }
          if (runtime.setup) {
            if (reportedExitCode === 0) {
              const command = runtime.setup.cliCommand;
              runtime.setup = undefined;
              this.#store.saveTerminalSetup(runtime.record.id, undefined);
              runtime.record.cwd =
                this.#store.terminalWorktree(runtime.record.id) ??
                runtime.record.cwd;
              await this.#spawn(
                runtime,
                shell,
                command,
                await this.#launchEnvironment(runtime, shell),
              );
            } else {
              runtime.setup = {
                ...runtime.setup,
                state: "failed",
                exitCode: reportedExitCode,
              };
              this.#store.saveTerminalSetup(runtime.record.id, runtime.setup);
              if (runtime.setup.automation) {
                this.#store.recordAutomationSetup(
                  runtime.setup.automation.runId,
                  { exitCode: reportedExitCode },
                );
                this.#publish({ type: "automation.changed" });
              }
              runtime.record.state = "error";
              runtime.record.exitCode = reportedExitCode;
              await this.#persist(runtime);
              this.#store.putTerminalSummary(runtime.record);
              runtime.notifications = runtime.notifications
                .then(() =>
                  this.onSetupFailed?.(runtime.record.id, reportedExitCode),
                )
                .catch(() => {
                  console.error("Terminal setup failure notification failed");
                });
              this.onCliProcessesChanged?.();
            }
            this.#publish({
              type: "terminal.updated",
              terminal: this.#summary(runtime.record),
            });
            return;
          }
          const wasTeam =
            Boolean(runtime.teamOptions) || this.#isTeamParent(runtime);
          this.#clearCli(runtime);
          for (const subscriber of runtime.subscribers) {
            queueFrame(runtime, subscriber, {
              kind: "terminal.exit",
              code: reportedExitCode,
              signal: signal ?? null,
            });
            subscriber.finishWhenDrained = true;
          }
          if (reportedExitCode === 0 && !wasTeam) {
            await this.#removeTerminal(runtime.record.id, true);
            this.#disposeTerminal(runtime, true);
          } else {
            await this.#removeImages(join(this.#imagesRoot, runtime.record.id));
            await this.#persist(runtime);
            runtime.persistDirty = false;
            runtime.record.state = "error";
            runtime.record.exitCode = reportedExitCode;
            runtime.record.restartPending = false;
            try {
              this.#store.putTerminalSummary(runtime.record);
            } catch {
              this.#markDirty(runtime);
            }
            this.#publish({
              type: "terminal.updated",
              terminal: this.#summary(runtime.record),
            });
          }
        })
        .then(() => runtime.notifications)
        .catch((error: unknown) => {
          this.#reportRuntimeError(runtime);
          throw error;
        });
    });
  }

  async #writeScreen(runtime: TerminalSession, data: string) {
    const state = await this.#remote.channel.call(
      "screenWrite",
      runtime.record.id,
      data,
    );
    runtime.applyDaemonState(state);
  }
  async #startAfterHostRestart(
    runtime: TerminalSession,
    cols: number,
    rows: number,
    startShell = true,
  ): Promise<void> {
    runtime.persistGeneration++;
    await runtime.ready;
    if (runtime.record.snapshot) {
      await this.#writeScreen(runtime, ABORT_TRUNCATED_CONTROL_STRING);
      const recovery = this.#store.terminalCli(runtime.record.id);
      if (
        recovery?.resumePending &&
        runtime.record.snapshot.modes.alternateScreen
      ) {
        // A CLI's alternate buffer is its last visible screen. Keep it in the
        // normal history before resizing: shrinking the alternate buffer can
        // discard the reply above its cursor without putting it in history.
        const savedRows = runtime.record.rows;
        const viewport = (await this.#remote.snapshot(runtime.record.id, 0))
          .snapshotAnsi;
        await this.#writeScreen(
          runtime,
          buildProcessBoundaryGround({ keepFocusReporting: false }),
        );
        await this.#writeScreen(
          runtime,
          `\x1b[${savedRows};1H${"\r\n".repeat(savedRows)}\x1b[H${viewport}${buildProcessBoundaryGround({ keepFocusReporting: false, leaveAlternateScreen: false })}\x1b[${savedRows};1H`,
        );
      }
      await this.#writeScreen(
        runtime,
        buildTerminalRestartRecoverySequence(
          runtime.record.snapshot,
          RESTART_SEPARATOR_TEXT,
        ),
      );
    }
    await this.#remote.channel.call("resize", runtime.record.id, cols, rows);
    runtime.record.cols = cols;
    runtime.record.rows = rows;
    const shell = resolveShell(this.#shells, runtime.record.shell);
    if (!shell) {
      runtime.record.state = "error";
      runtime.record.exitCode = null;
      runtime.record.restartPending = false;
      await this.#persist(runtime);
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
      return;
    }
    if (runtime.record.snapshot && isWindowsHost()) {
      await this.#writeScreen(
        runtime,
        buildFreshShellViewportBlankingSequence(
          runtime.record.rows,
          await this.#remote.channel.call("screenCursor", runtime.record.id),
        ),
      );
    }
    // Direct resume starts its own PTY after restoring the screen.
    if (!startShell) return;
    // Recovery shells do not inherit credentials for a future CLI.
    await this.#spawn(runtime, shell);
    runtime.record.restartPending = false;
    await this.#persist(runtime);
    this.#publish({
      type: "terminal.updated",
      terminal: this.#summary(runtime.record),
    });
  }

  async #snapshotForOpen(
    runtime: TerminalSession,
    open: TerminalOpenStream,
  ): Promise<WireSnapshot | undefined> {
    let lineLimit = Math.min(open.snapshotMaxLines, SCROLLBACK_LINES);
    while (true) {
      const full = await this.#remote.snapshot(runtime.record.id, lineLimit);
      const snapshot = toWireSnapshot(full);
      // The Client offers the rest only when this snapshot leaves some out.
      if ((full.scrollbackLines ?? 0) > lineLimit)
        snapshot.scrollbackTruncated = true;
      const message: TerminalServerMessage = {
        kind: "terminal.snapshot",
        terminal: this.#summary(runtime.record),
        snapshot,
        sequence: runtime.sequence,
        sizeOwnerViewId: runtime.sizeOwnerViewId,
        submitResult: true,
      };
      try {
        const encoded = encodeFrame(message);
        if (encoded.byteLength <= open.snapshotMaxBytes + 4) return snapshot;
      } catch {
        // A full frame can exceed the global transport cap before the receiver cap.
      }
      if (lineLimit === 0) return undefined;
      lineLimit = Math.floor(lineLimit / 2);
    }
  }

  #setSize(
    runtime: TerminalSession,
    cols: number,
    rows: number,
    subscriber: TerminalSubscriber,
    claimSize = true,
  ): void {
    if (
      subscriber.sizeSuperseded ||
      this.#store.isPreviousParent(runtime.record.id)
    )
      return;
    const { deviceClass, viewId, viewAttributes } = subscriber;
    if (!claimSize) {
      if (
        runtime.sizeOwnerViewId !== viewId ||
        sameViewAttributes(runtime.viewAttributes, viewAttributes)
      ) {
        return;
      }
      runtime.viewAttributes = viewAttributes;
      this.#remote.send("attributes", runtime.record.id, viewAttributes);
      return;
    }
    const sizeChanged =
      runtime.record.cols !== cols || runtime.record.rows !== rows;
    const lastDesktopSizeChanged =
      deviceClass === "desktop" &&
      (runtime.record.lastDesktopSize.cols !== cols ||
        runtime.record.lastDesktopSize.rows !== rows);
    const ownerChanged = runtime.sizeOwnerViewId !== viewId;
    const ownerAttributesChanged =
      !ownerChanged &&
      runtime.sizeOwnerViewId === viewId &&
      !sameViewAttributes(runtime.viewAttributes, viewAttributes);
    if (
      !sizeChanged &&
      !lastDesktopSizeChanged &&
      !ownerChanged &&
      !ownerAttributesChanged
    ) {
      return;
    }
    if (sizeChanged) {
      runtime.persistGeneration++;
      if (runtime.record.cols !== cols) runtime.inputGuard.resized();
      runtime.record.cols = cols;
      runtime.record.rows = rows;
      runtime.pty?.resize(cols, rows);
    }
    if (lastDesktopSizeChanged) {
      runtime.record.lastDesktopSize = { cols, rows };
    }
    if (ownerChanged || ownerAttributesChanged) {
      if (ownerChanged) runtime.sizeOwnerViewId = viewId;
      runtime.viewAttributes = viewAttributes;
      this.#remote.send("attributes", runtime.record.id, viewAttributes);
    }
    if (sizeChanged || lastDesktopSizeChanged) {
      this.#store.putTerminalSummary(runtime.record);
    }
    if (sizeChanged) this.#markDirty(runtime);
    if (sizeChanged || lastDesktopSizeChanged || ownerChanged) {
      for (const subscriber of runtime.subscribers) {
        queueFrame(runtime, subscriber, {
          kind: "terminal.size",
          cols: runtime.record.cols,
          rows: runtime.record.rows,
          lastDesktopSize: runtime.record.lastDesktopSize,
          sizeOwnerViewId: runtime.sizeOwnerViewId,
        });
      }
    }
    if (sizeChanged || lastDesktopSizeChanged) {
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
    }
  }

  async #readClientFrames(
    runtime: TerminalSession,
    subscriber: TerminalSubscriber,
    readFrame: FrameReader,
  ): Promise<void> {
    // Retiring slow output must not discard accepted input on the other half.
    // Keep reading until the Client sends FIN after draining its send queue.
    while (!runtime.stopped) {
      let frame: unknown | undefined;
      try {
        frame = await readFrame();
      } catch {
        detachSubscriber(runtime, subscriber, 0);
        return;
      }
      if (frame === undefined) {
        detachSubscriber(runtime, subscriber, 0);
        return;
      }
      let message: TerminalClientMessage | undefined;
      try {
        message = terminalClientMessageSchema.parse(frame);
        if (!message) continue;
      } catch {
        queueFrame(runtime, subscriber, {
          kind: "terminal.error",
          message: "Invalid terminal stream message",
        });
        subscriber.finishWhenDrained = true;
        return;
      }
      await runtime.runSerial(async () => {
        if (message.kind === "terminal.seen") {
          this.#markSeen(runtime);
          return;
        }
        if (runtime.stopped || this.#store.isPreviousParent(runtime.record.id))
          return;
        if (message.kind === "terminal.composition") {
          this.#composition(runtime, subscriber, message.active);
          return;
        }
        if (message.kind === "terminal.theme") {
          subscriber.viewAttributes = message.viewAttributes;
          if (runtime.sizeOwnerViewId === subscriber.viewId) {
            runtime.viewAttributes = message.viewAttributes;
            this.#remote.send(
              "attributes",
              runtime.record.id,
              message.viewAttributes,
            );
          }
          return;
        }
        if (
          message.kind === "terminal.resize" ||
          message.kind === "terminal.focus"
        ) {
          subscriber.cols = message.cols;
          subscriber.rows = message.rows;
          this.#setSize(runtime, message.cols, message.rows, subscriber);
          return;
        }
        this.#setSize(runtime, subscriber.cols, subscriber.rows, subscriber);
        const data =
          message.kind === "terminal.submit"
            ? message.data
            : filterKittyKeyReleases(
                message.data,
                runtime.modes.kittyKeyboardFlags,
              );
        if (!data) return;
        if (runtime.pendingCliCommand) {
          runtime.pendingCliCommand = undefined;
          this.#clearCli(runtime);
          const label = resolveShell(this.#shells, runtime.record.shell)!.label;
          runtime.record.title = label;
          try {
            this.#store.putTerminalSummary(runtime.record);
          } catch {
            this.#markDirty(runtime);
          }
          this.#publish({
            type: "terminal.updated",
            terminal: this.#summary(runtime.record),
          });
        }
        if (message.kind === "terminal.submit") {
          runtime.userInputSinceActivity = true;
          this.onCliInput?.(runtime.record.id);
          let accepted = false;
          void this.#input
            .submit(
              runtime,
              message.data,
              undefined,
              () => {
                accepted = true;
                if (message.id)
                  queueFrame(runtime, subscriber, {
                    kind: "terminal.submitted",
                    id: message.id,
                    success: true,
                  });
              },
              { userInput: true },
            )
            .then((success) => {
              if (message.id && !accepted)
                queueFrame(runtime, subscriber, {
                  kind: "terminal.submitted",
                  id: message.id,
                  success,
                });
            })
            .catch(() => {
              if (message.id && !accepted) {
                queueFrame(runtime, subscriber, {
                  kind: "terminal.submitted",
                  id: message.id,
                  success: false,
                });
                return;
              }
              queueFrame(runtime, subscriber, {
                kind: "terminal.error",
                message:
                  "Input could not be sent. Check the connection before continuing.",
              });
            });
          return;
        }
        const key = isUserKey(data, message.origin);
        // A lone Enter submits the notification. After buffered text it
        // belongs to the user's next line and must stay behind that text.
        const pressed = pressedKeys(data);
        const manualEnter =
          plainKey(pressed) === "\r" && !runtime.bufferedUserInput.length;
        // Esc while answering an approval rejects the tool, not the pending notification.
        const interrupt = isInterruptKey(pressed);
        if (
          key &&
          !runtime.awaitingApprovalAnswer &&
          ((runtime.automaticDeliveryActive && !manualEnter) ||
            (interrupt && runtime.wakeAutomatic))
        ) {
          runtime.bufferedUserInput.push({ data: pressed, subscriber });
          if (interrupt) {
            runtime.automaticDeliveryResult ??= "aborted";
            runtime.wakeAutomatic?.();
            runtime.submissionStateChanged?.();
            runtime.automaticDeliveryActive = false;
            await this.#flushInput(runtime);
          }
          return;
        }
        await this.#writeInput(runtime, subscriber, data, key);
      });
    }
  }

  #composition(
    runtime: TerminalSession,
    subscriber: TerminalSubscriber,
    active: boolean,
  ) {
    const subscribers = runtime.composingSubscribers;
    if (active) {
      if (subscriber.detached || !runtime.cli || subscribers.has(subscriber))
        return;
      subscribers.add(subscriber);
    } else if (!subscribers.delete(subscriber)) return;
    runtime.submissionStateChanged?.();
    this.#checkBaseline(runtime);
    this.#input.sendPendingLines(runtime);
    if (runtime.pendingNotifications)
      this.#publish({
        type: "terminal.updated",
        terminal: this.#summary(runtime.record),
      });
  }

  async #flushInput(runtime: TerminalSession) {
    for (const { data, subscriber } of runtime.bufferedUserInput.splice(0))
      await this.#writeInput(runtime, subscriber, data, true);
  }

  async #writeInput(
    runtime: TerminalSession,
    subscriber: TerminalSubscriber,
    data: string,
    key: boolean,
  ) {
    const guard = runtime.inputGuard;
    const typing = guard.userTyping;
    const pasting = guard.pasting;
    let checkScreen = false;
    let submitted = false;
    const pressed = plainKey(pressedKeys(data));
    const approvalAnswer =
      key &&
      runtime.cli &&
      runtime.awaitingApprovalAnswer &&
      runtime.cliStatus?.attention?.kind !== "question" &&
      isApprovalAnswer(pressed) &&
      !isInterruptKey(pressed);
    try {
      if (!runtime.pty || runtime.ptyExited) throw new Error("CLI is stopped");
      if (key && runtime.cli && runtime.awaitingApprovalAnswer) {
        await runtime.pty.write(data);
        noteApprovalInput(runtime, pressed);
        submitted = pressed === "\r" && !pasting;
      } else if (key && runtime.cli) {
        const before =
          !guard.blocksDelivery && pressed !== "\r"
            ? await this.#remote.channel
                .call("screenState", runtime.record.id)
                .catch(() => undefined)
            : undefined;
        await runtime.pty.write(data);
        clearTimeout(runtime.baselineTimer);
        runtime.baselineTimer = undefined;
        checkScreen = guard.input(data, before, runtime.record.cols);
        submitted = guard.lastInputSubmitted;
        if (checkScreen) runtime.baselineSequence ??= runtime.sequence;
        else runtime.baselineSequence = undefined;
        // A manual Enter can finish an already written notification. An
        // approval answer or pasted carriage return never submits its text.
        if (pressed === "\r" && !pasting && runtime.wakeAutomatic) {
          runtime.automaticDeliveryResult ??= "submitted";
          runtime.wakeAutomatic();
        }
      } else await runtime.pty.write(data);
    } catch {
      queueFrame(runtime, subscriber, {
        kind: "terminal.error",
        message:
          "Input could not be sent. Check the connection before continuing.",
      });
      return;
    }
    if (key) {
      runtime.userInputSinceActivity = true;
      this.onCliInput?.(runtime.record.id);
      if (submitted || approvalAnswer) {
        this.#updateCliState(
          runtime,
          runtime.hooks?.onInput?.(pressed, runtime.cliStatus),
          false,
        );
        this.#noteCliInput(runtime, false, true);
      } else {
        this.#noteCliInput(runtime);
        this.#updateCliState(
          runtime,
          runtime.hooks?.onInput?.(pressed, runtime.cliStatus),
        );
      }
      if (typing !== guard.userTyping || pasting !== guard.pasting)
        this.#saveCli(runtime);
      if (checkScreen) this.#checkBaseline(runtime);
      if (!guard.blocksDelivery) {
        runtime.submissionStateChanged?.();
        this.#input.sendPendingLines(runtime);
      }
    }
  }

  #checkBaseline(runtime: TerminalSession) {
    const guard = runtime.inputGuard;
    // Only the first comparison after a key needs evidence of new output.
    // Later redraws and incoming notices can recheck the current prompt.
    const outputSequence = runtime.baselineSequence;
    if (
      runtime.baselineTimer ||
      (outputSequence === undefined && !guard.needsRecheck) ||
      !runtime.canSendNow ||
      guard.pasting
    )
      return;
    const generation = guard.generation;
    const current = () =>
      runtime.inputGuard === guard &&
      guard.generation === generation &&
      !runtime.stopped &&
      !runtime.ptyExited &&
      !this.#stopping;
    const started = Date.now();
    const check = () => {
      void runtime
        .runSerial(async () => {
          if (!current()) return;
          runtime.baselineTimer = undefined;
          if (!runtime.canSendNow || guard.pasting) return;
          const now = Date.now();
          const delay = Math.min(
            400 - (now - started),
            150 - (now - (runtime.lastOutputAt ?? started)),
          );
          if (delay > 0) {
            runtime.baselineTimer = setTimeout(check, delay);
            return;
          }
          const state =
            runtime.sequence === outputSequence
              ? undefined
              : await this.#remote.channel
                  .call("screenState", runtime.record.id)
                  .catch(() => undefined);
          if (!current() || !runtime.canSendNow || guard.pasting) return;
          // A failed screen read is not evidence that the key had no effect.
          if (!state && runtime.sequence !== outputSequence) return;
          runtime.baselineSequence = undefined;
          const typing = guard.userTyping;
          guard.screenSettled(
            state,
            outputSequence === undefined ? "redraw" : "key",
          );
          if (typing !== guard.userTyping) this.#saveCli(runtime);
          if (guard.blocksDelivery) return;
          runtime.submissionStateChanged?.();
          this.#input.sendPendingLines(runtime);
        })
        .catch(() => this.#reportRuntimeError(runtime));
    };
    runtime.baselineTimer = setTimeout(check, 150);
  }

  #markDirty(runtime: TerminalSession): void {
    runtime.persistDirty = true;
    this.#schedulePersist(runtime);
  }

  #schedulePersist(runtime: TerminalSession): void {
    if (
      runtime.persistScheduled ||
      this.#checkpointActive === runtime ||
      this.#checkpointQueue.has(runtime) ||
      runtime.stopped ||
      this.#stopping
    ) {
      return;
    }
    runtime.persistScheduled = setTimeout(() => {
      runtime.persistScheduled = undefined;
      if (runtime.stopped || this.#stopping) return;
      this.#checkpointQueue.add(runtime);
      this.#checkpointRunner ??= this.#drainCheckpoints().finally(() => {
        this.#checkpointRunner = undefined;
      });
    }, CHECKPOINT_INTERVAL_MS);
  }

  async #drainCheckpoints(): Promise<void> {
    while (!this.#stopping) {
      // Pass through I/O polling before requesting another snapshot.
      // Shutdown waits for this short timer with the checkpoint runner.
      await delay(0);
      const runtime = this.#checkpointQueue.values().next().value;
      if (!runtime || this.#stopping) return;
      this.#checkpointQueue.delete(runtime);
      this.#checkpointActive = runtime;
      try {
        await this.#checkpoint(runtime);
      } catch {
        // #checkpoint restores the dirty flag only for the current generation.
        if (!runtime.stopped && !this.#stopping) resumeIfCaughtUp(runtime);
      } finally {
        this.#checkpointActive = undefined;
        if (runtime.persistDirty) this.#schedulePersist(runtime);
      }
    }
  }

  async #checkpoint(runtime: TerminalSession): Promise<void> {
    if (runtime.stopped || this.#stopping || !runtime.persistDirty) return;
    await runtime.ready;
    if (runtime.stopped || this.#stopping || !runtime.persistDirty) return;
    const generation = runtime.persistGeneration;
    runtime.persistDirty = false;
    try {
      const snapshot = await this.#remote.snapshot(
        runtime.record.id,
        SCROLLBACK_LINES,
      );
      if (
        runtime.stopped ||
        this.#stopping ||
        runtime.persistGeneration !== generation
      )
        return;
      runtime.record.snapshot = toWireSnapshot(snapshot);
      this.#store.putTerminalCheckpoint(runtime.record);
    } catch (error) {
      if (
        !runtime.stopped &&
        !this.#stopping &&
        runtime.persistGeneration === generation
      )
        runtime.persistDirty = true;
      throw error;
    }
  }

  async #persist(runtime: TerminalSession): Promise<void> {
    if (runtime.stopped) return;
    runtime.persistGeneration++;
    try {
      await runtime.ready;
      const snapshot = await this.#remote.snapshot(
        runtime.record.id,
        SCROLLBACK_LINES,
      );
      if (runtime.stopped) return;
      runtime.record.snapshot = toWireSnapshot(snapshot);
      try {
        this.#store.putTerminalCheckpoint(runtime.record);
      } catch {
        runtime.persistDirty = true;
        this.#schedulePersist(runtime);
      }
    } finally {
      // Invalidate checkpoints that started while this confirmed save was in flight.
      runtime.persistGeneration++;
    }
  }

  async #killAndWait(runtime: TerminalSession): Promise<number | undefined> {
    if (!runtime.pty) {
      this.revokeOfficialNotify(runtime.record.id);
      return;
    }
    this.commandSessionEnded(runtime.record.id, "stopped");
    runtime.detachPtyObservers();
    const exit = await this.#remote.kill(runtime.record.id);
    runtime.ptyExited = true;
    this.#repeatedOutput.reset(runtime);
    runtime.pty = undefined;
    runtime.submissionStateChanged?.();
    this.onCliProcessesChanged?.();
    return exit?.signal ? 128 + exit.signal : exit?.exitCode;
  }

  #disposeTerminal(runtime: TerminalSession, drainOutput = false): void {
    runtime.persistGeneration++;
    runtime.stopped = true;
    this.#checkpointQueue.delete(runtime);
    runtime.clearPersistTimer();
    runtime.persistDirty = false;
    runtime.detachPtyObservers();
    runtime.pty = undefined;
    this.#clearCli(runtime, false);
    if (!drainOutput) {
      for (const subscriber of runtime.subscribers)
        detachSubscriber(runtime, subscriber, OVERFLOW_RESET_CODE);
    }
    this.#runtimes.delete(runtime.record.id);
  }

  #reportRuntimeError(runtime: TerminalSession): void {
    // The PTY and its live subscribers can continue despite an internal failure.
    // Retry keeping the screen up to date at the existing checkpoint cadence.
    if (runtime.stopped || this.#stopping) return;
    this.#markDirty(runtime);
    resumeIfCaughtUp(runtime);
  }

  async #withOperation<T>(
    context: StoreContext,
    action: () => Promise<T>,
  ): Promise<T> {
    return this.#serialize(
      `${context.clientPublicKey}:${context.operationId}`,
      action,
    );
  }

  async #serialize<T>(key: string, action: () => Promise<T>): Promise<T> {
    const previous = this.#operationChains.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#operationChains.set(key, current);
    await previous;
    try {
      return await action();
    } finally {
      release();
      if (this.#operationChains.get(key) === current) {
        this.#operationChains.delete(key);
      }
    }
  }
}
