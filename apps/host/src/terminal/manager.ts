import { migrateFinalScreens } from "../teams/migration.ts";
import { randomUUID } from "node:crypto";
import { parseTerminalSnapshot } from "@iori/protocol";
import type {
  Event,
  Response,
  TeamStallReason,
  TerminalCreatedResult,
  TerminalListResult,
  TerminalSummary,
  TerminalPendingNotification,
} from "@iori/protocol";
import type { HostStore, StoreContext } from "../store.ts";
import type { NativeBiStream, NativeConnection } from "../native.ts";
import { sessionKey, storedCliSessions } from "../cli/external-sessions.ts";
import { CliRegistry } from "../cli/registry.ts";
import { applyTerminalMetadata } from "./terminal-metadata.ts";
import { cliDefinitions } from "../cli/definitions.ts";
import type { HookState } from "../cli/hooks.ts";
import { type ShellDefinition } from "./platform.ts";
import { discoverShells } from "./shells.ts";
import { TerminalRuntime, type TeamTerminalOptions } from "./runtime.ts";
import { RemotePtys } from "./remote-pty.ts";
import { attachTerminalDaemon, stopTerminalDaemon } from "./daemon/launch.ts";
import { TERMINAL_PARSER_SUBSCRIPTIONS } from "./runtime.ts";
import type { DaemonChannel } from "./daemon/channel.ts";
import type { HostRpc } from "./daemon/protocol.ts";
import type { Handlers } from "./daemon/channel.ts";
import type { OscEvent } from "./daemon/parser-events.ts";
import {
  commandKey,
  executeRawCommand,
  type Caller,
  type CommandCaller,
  type CommandHandlers,
  type CommandResult,
} from "../teams/local-command.ts";
import type { TeamCommand, TeamInputKey } from "../teams/commands.ts";
import type { ForgeCommand } from "../forge-commands.ts";

/** Reads the Forge for an `iori` command of the CLI whose worktree is `path`. */
export type ForgeCommandRunner = (
  path: string,
  command: ForgeCommand,
) => Promise<CommandResult>;
export type { TeamTerminalOptions } from "./runtime.ts";

export class TerminalManager {
  readonly #store: HostStore;
  readonly #publish: (event: Event) => void;
  readonly #root: string;
  readonly #shells: ShellDefinition[];
  readonly #clis: CliRegistry;
  readonly #forgeCommand?: ForgeCommandRunner;
  #channel!: DaemonChannel;
  #runtime!: TerminalRuntime;
  get managementPorts() {
    return this.#runtime.managementPorts;
  }
  #ready = Promise.resolve();
  #closing = false;
  #repeatedOutputEnabled = false;
  #eventsReady = false;
  readonly #operationChains = new Map<string, Promise<void>>();
  continuedTerminals = false;
  onTerminalsLost?: () => void;
  onDaemonReconnected?: () => void;
  onRestoreTeamTerminals?: (terminalId?: string) => Promise<void>;
  onPreviousParentRemoved?: (conversationId: string) => void;
  onCliExit?: (id: string, reason: "exit" | "user") => void | Promise<void>;
  onSetupFailed?: (id: string, exitCode: number) => void | Promise<void>;
  onCliNotification?: (terminal: TerminalSummary) => void;
  onCliState?: (id: string, state: HookState) => void | Promise<void>;
  onCliInput?: (id: string) => void;
  onCliStalled?: (
    stalled: { id: string; since: number; reason: TeamStallReason }[],
  ) => void | Promise<void>;
  onCliStallCleared?: (id: string) => void;
  onCliProcessesChanged?: () => void;
  onDelivered?: (id: string) => void;
  onPendingDeliveriesLost?: (ids: Set<string>) => void;
  onCliCommandSessionEnded?: TerminalRuntime["onCliCommandSessionEnded"];
  onPreviewCommand?: CommandHandlers["preview"];
  browserPreviewReady?: () => boolean;
  onCliResumed?: (terminalId: string) => void;
  onUsageChanged?: () => void;
  onTeamCommand?: (
    caller: Caller,
    command: TeamCommand,
    commandSessionId?: string,
  ) => Promise<CommandResult>;
  /** The Terminal of a team's parent or child, for its Forge commands. */
  onTeamTerminal?: (caller: Caller) => string | undefined;
  private constructor(
    store: HostStore,
    publish: (event: Event) => void,
    root: string,
    shells: ShellDefinition[],
    forgeCommand?: ForgeCommandRunner,
  ) {
    this.#store = store;
    this.#publish = publish;
    this.#root = root;
    this.#shells = shells;
    this.#forgeCommand = forgeCommand;
    this.#clis = new CliRegistry(store, publish, root);
    this.#clis.onUsageChanged = () => this.onUsageChanged?.();
  }
  static async create(
    store: HostStore,
    publish: (event: Event) => void,
    root: string,
    forgeCommand?: ForgeCommandRunner,
  ) {
    const { shells } = await discoverShells();
    const manager = new TerminalManager(
      store,
      publish,
      root,
      shells,
      forgeCommand,
    );
    await manager.#connect();
    return manager;
  }
  async #connect(
    deliveries: Iterable<{
      terminalId: string;
      id: string;
      delivered: () => void;
    }> = [],
  ) {
    const attached = await attachTerminalDaemon(this.#root);
    this.#channel = attached.channel;
    this.continuedTerminals = attached.continued;
    this.#saveShutdownScreens(attached.previous);
    const remote = new RemotePtys(this.#channel);
    this.#channel.handle = {
      data: (pid, output) => remote.data(pid, output),
      event: async (event) => {
        if (this.#closing) throw new Error("Terminal Host is stopping");
        try {
          await remote.event(event);
        } catch (error) {
          if (this.#closing || this.#channel !== attached.channel) throw error;
          console.error("Terminal event processing failed");
        }
      },
      command: (caller, argv, commandSessionId) =>
        executeRawCommand(
          {
            preview: this.onPreviewCommand,
            team: (caller, command, session) => {
              if (!this.onTeamCommand)
                throw new Error("Team command handler unavailable");
              return this.onTeamCommand(caller, command, session);
            },
            forge: (caller, command) => this.#readForge(caller, command),
          },
          caller,
          argv,
          commandSessionId,
        ),
    } satisfies Handlers<HostRpc>;
    const screens = await this.#channel.call(
      "attach",
      TERMINAL_PARSER_SUBSCRIPTIONS,
    );
    if (!this.#runtime)
      await migrateFinalScreens(this.#store, this.#root, screens, (id) =>
        remote.remove(id),
      ).catch(() =>
        console.warn("iori-host final screen migration rolled back"),
      );
    if (!attached.continued) this.#store.markTerminalsForRestart();
    this.#runtime = await TerminalRuntime.create(
      this.#store,
      this.#publish,
      this.#root,
      this.#clis,
      remote,
      attached.continued,
    );
    this.#runtime.onRestoreTeamTerminal = async (id) =>
      this.onRestoreTeamTerminals?.(id);
    this.#runtime.onPreviousParentRemoved = (id) =>
      this.onPreviousParentRemoved?.(id);
    this.#runtime.onCliExit = (id, reason) => {
      return this.onCliExit?.(id, reason);
    };
    this.#runtime.onCliNotification = (terminal) =>
      this.onCliNotification?.(terminal);
    this.#runtime.onCliState = (id, state) => {
      return this.onCliState?.(id, state);
    };
    this.#runtime.onSetupFailed = (id, code) => this.onSetupFailed?.(id, code);
    this.#runtime.onCliInput = (id) => this.onCliInput?.(id);
    this.#runtime.onCliStalled = (stalled) => this.onCliStalled?.(stalled);
    this.#runtime.onCliStallCleared = (id) => this.onCliStallCleared?.(id);
    this.#runtime.onCliProcessesChanged = () => this.onCliProcessesChanged?.();
    this.#runtime.onDelivered = (id) => this.onDelivered?.(id);
    this.#runtime.onPendingDeliveriesLost = this.onPendingDeliveriesLost;
    this.#runtime.browserPreviewReady = () =>
      this.browserPreviewReady?.() ?? false;
    this.#runtime.onCliCommandSessionEnded = (info) =>
      this.onCliCommandSessionEnded?.(info);
    this.#runtime.onCliResumed = (id) => this.onCliResumed?.(id);
    await this.#runtime.restore(screens);
    this.#runtime.setRepeatedOutputEnabled(this.#repeatedOutputEnabled);
    if (attached.continued) {
      for (const { id, terminalId, delivered } of deliveries)
        this.bindDelivery(id, delivered, terminalId);
    }
    await this.onRestoreTeamTerminals?.();
    await this.#channel.call("activate");
    this.#channel.disconnected = () => {
      if (!this.#closing) {
        const pending = [...this.#runtime.pendingDeliveries()];
        this.#ready = this.#runtime
          .disconnected()
          .then(() => this.#connect(pending))
          .then(async () => {
            for (const terminal of this.#store.listTerminals())
              this.refreshSummary(terminal.id);
            if (!this.continuedTerminals) this.onTerminalsLost?.();
            this.onDaemonReconnected?.();
            this.onCliProcessesChanged?.();
            if (this.#eventsReady) await this.activateTeamEvents();
          });
        void this.#ready.catch(() => {});
      }
    };
  }
  /** The worktree a CLI started in decides the repository and branch it reads. */
  #readForge(caller: CommandCaller, command: ForgeCommand) {
    const terminal =
      "terminal" in caller ? caller.terminal : this.onTeamTerminal?.(caller);
    const path = terminal && this.#store.terminalWorktree(terminal);
    if (!path || !this.#forgeCommand)
      throw new Error("The CLI that called iori has ended.");
    return this.#forgeCommand(path, command);
  }
  async activateTeamEvents() {
    this.#eventsReady = true;
    this.#runtime.onPendingDeliveriesLost = this.onPendingDeliveriesLost;
    this.#runtime.flushLostDeliveries();
    await this.#channel.call("commandsReady");
    this.#runtime.flushPending();
  }
  async pauseTeamEvents() {
    this.#eventsReady = false;
    await this.#channel.call("pauseCommands").catch(() => {});
  }
  async sendNotifications(id: string) {
    await this.#ready;
    return this.#runtime.sendNotifications(id);
  }
  stalledInfo(terminalId: string) {
    return this.#runtime.stalledInfo(terminalId);
  }
  revokeOfficialNotify(terminalId: string) {
    this.#runtime.revokeOfficialNotify(terminalId);
  }
  cancelParentNotices(terminalId: string) {
    this.#runtime.cancelParentNotices(terminalId);
  }
  bindDelivery(id: string, delivered: () => void, terminalId?: string) {
    this.#runtime.bindDelivery(id, delivered, terminalId);
  }
  retireCommand(key: string, expectedSession?: string) {
    return this.#channel
      .call("retireRoute", key, expectedSession)
      .catch(() => {});
  }
  listShareableAgents(worktreePath: string) {
    return this.#runtime.listShareableAgents(worktreePath);
  }
  resolveCommandSession(commandSessionId: string) {
    return this.#runtime.resolveCommandSession(commandSessionId);
  }
  commandSessionEnded(
    id: string,
    reason: "reported" | "replaced",
    expectedSession?: string,
  ) {
    this.#runtime.commandSessionEnded(id, reason, expectedSession);
  }
  get preservesTerminals() {
    return !this.#channel.socket.destroyed;
  }
  async #call<T>(method: string, ...args: unknown[]): Promise<T> {
    await this.#ready;
    const action = Reflect.get(this.#runtime, method) as (
      ...args: unknown[]
    ) => T;
    return action.apply(this.#runtime, args);
  }
  isCliRunning(id: string) {
    return this.#runtime.isCliRunning(id);
  }
  setRepeatedOutputEnabled(enabled: boolean) {
    this.#repeatedOutputEnabled = enabled;
    this.#runtime.setRepeatedOutputEnabled(enabled);
  }
  runningClis() {
    return this.#runtime.runningClis();
  }
  list(): Response<TerminalListResult> {
    return this.#runtime.list();
  }
  publicList(): Response<TerminalListResult> {
    const response = this.list();
    if (response.ok)
      response.result.terminals = response.result.terminals.filter((t) =>
        this.#store.publicTerminal(t.id),
      );
    return response;
  }
  async markSeen(terminalId: string) {
    await this.#ready;
    return this.#runtime.markSeen(terminalId);
  }
  shellActivity(id: string) {
    return this.#runtime.shellActivity(id);
  }
  workGeneration(id: string) {
    return this.#runtime.workGeneration(id);
  }
  summary(id: string): TerminalSummary | undefined {
    return this.#runtime.summary(id);
  }
  refreshSummary(id: string) {
    const terminal = this.summary(id);
    if (terminal) this.#publish({ type: "terminal.updated", terminal });
  }
  visibleScreenLines(id: string): Promise<string[] | undefined> {
    return this.#call("visibleScreenLines", id);
  }
  sendCliInput(
    id: string,
    input:
      | { text: string; enter?: boolean }
      | { key: TeamInputKey }
      | { sequence: string },
  ): Promise<boolean> {
    return this.#call("sendCliInput", id, input);
  }
  canResumeWithInput(id: string) {
    return this.#runtime.canResumeWithInput(id);
  }
  #shell() {
    const id = this.#store.defaultTerminalShell();
    return this.#shells.find((shell) => shell.id === id)!;
  }
  externalSessions(
    options: Parameters<CliRegistry["externalSessions"]>[1],
    signal: AbortSignal,
  ) {
    return this.#clis.externalSessions(this.#shell(), options, signal);
  }
  cliModels(id: string) {
    return this.#clis.models(id, this.#shell());
  }
  requestCliUsageRefresh(cliId?: string) {
    return this.#clis.requestUsageRefresh(cliId);
  }
  listClis(refreshUsage: boolean | "assignment" = false) {
    return this.#clis.list(this.#shell(), refreshUsage);
  }
  cliDefinitionIds() {
    return this.#clis.definitionIds();
  }
  checkCliDefinition(
    definition: string,
    id?: string,
    files?: import("@iori/protocol").CliDefinitionAttachment[],
    owner?: string,
  ) {
    return this.#clis.checkDefinition(
      definition,
      this.#shell(),
      id,
      files,
      owner,
    );
  }
  saveCliDefinition(
    context: StoreContext,
    definition: string,
    id?: string,
    files?: import("@iori/protocol").CliDefinitionAttachment[],
  ) {
    return this.#withOperation(context, () =>
      this.#clis.saveDefinition(context, definition, id, files),
    );
  }
  saveSimpleCliDefinition(
    context: StoreContext,
    simple: import("@iori/protocol").CliSimpleDefinition,
    id?: string,
  ) {
    return this.#withOperation(context, () =>
      this.#clis.saveSimple(context, simple, id),
    );
  }
  removeCliDefinition(context: StoreContext, id: string) {
    return this.#withOperation(context, () =>
      this.#clis.removeDefinition(context, id),
    );
  }
  writeDefinitionFile(
    owner: string,
    params: import("@iori/protocol").CliDefinitionParams["cli.definition.file.write"],
  ) {
    return this.#clis.writeDefinitionFile(owner, params);
  }
  readCliDefinitionFile(id: string, name: string) {
    return this.#clis.readDefinitionFile(id, name);
  }
  discardDefinitionFiles(owner: string, ids: string[]) {
    return this.#clis.discardDefinitionFiles(owner, ids);
  }
  readCliIcon(hash: string, offset: number) {
    return this.#clis.readIcon(hash, offset);
  }
  setCliIcon(
    context: StoreContext,
    params: import("@iori/protocol").CliDefinitionParams["cli.icon.set"],
  ) {
    return this.#withOperation(context, () =>
      this.#clis.setIcon(context, params),
    );
  }
  initialUsagePending() {
    return this.#clis.initialUsagePending;
  }
  usageContext() {
    return this.#clis.usageContext();
  }
  resolveUsageTargetFor(cliId: string, model: string) {
    return this.#clis.resolveUsageTargetFor(cliId, model);
  }
  cliUsage() {
    return this.#clis.usage;
  }
  teamCommandDirectory(id: string) {
    return cliDefinitions.find((d) => d.id === id)?.teamCommandDirectory?.();
  }
  async registerCommand(
    caller: Caller,
    base?: string,
    options?: { rotate?: boolean; prepareOnly?: boolean },
  ) {
    const key = commandKey(caller);
    const env = await this.#channel.call(
      "commandRoute",
      key,
      caller,
      base,
      options,
    );
    const session = env.IORI_COMMAND_SESSION;
    return { env, session, dispose: () => this.retireCommand(key, session) };
  }
  markTeamTerminalUnrestored(id: string) {
    this.#runtime.markTeamTerminalUnrestored(id);
  }
  configureTeamTerminal(id: string, options: TeamTerminalOptions) {
    this.#runtime.configureTeamTerminal(id, options);
  }
  identifyTeamChild(id: string, child: string, conversation: string) {
    void this.#call("identifyTeamChild", id, child, conversation).catch(
      () => {},
    );
  }
  async sendLine(
    id: string,
    line: string,
    delivered?: () => void,
    deliveryId?: string,
    notification?: Omit<TerminalPendingNotification, "id">,
  ): Promise<"queued" | "delivered"> {
    const delivery = deliveryId ?? (delivered ? randomUUID() : undefined);
    return this.#runtime.sendLine(id, line, delivered, delivery, notification);
  }
  async sessionTokens(
    id: string,
  ): Promise<import("@iori/protocol").TokenUsage | undefined> {
    const cli = this.#store.terminalCli(id);
    if (!cli?.session) return undefined;
    const reader = cliDefinitions.find(
      (definition) => definition.id === cli.cli.id,
    )?.sessionTokens;
    if (!reader) {
      // A definition without a tokens script uses what its plugin sent.
      await this.#ready;
      return this.#runtime.commonTokens(id, cli.session.id);
    }
    const record = this.#store.terminalSummary(id);
    const shell =
      this.#shells.find((candidate) => candidate.id === record?.shell) ??
      this.#shell();
    try {
      return await reader.read(cli.session, shell, record?.cwd);
    } catch {
      return undefined;
    } finally {
      if (!this.isCliRunning(id)) await reader.release(cli.session);
    }
  }
  /** Whether this CLI's tokens come from a definition's script. */
  usesScriptTokens(id: string): boolean {
    const saved = this.#store.terminalCli(id);
    if (!saved) return false;
    return (
      cliDefinitions.find((definition) => definition.id === saved.cli.id)
        ?.sessionTokens?.script === true
    );
  }
  releaseSessionTokens(id: string): Promise<void> | undefined {
    const cli = this.#store.terminalCli(id);
    if (cli?.session)
      return cliDefinitions
        .find((definition) => definition.id === cli.cli.id)
        ?.sessionTokens?.release(cli.session);
    return undefined;
  }
  async runWorkspaceCommand(
    ...args: Parameters<TerminalRuntime["runWorkspaceCommand"]>
  ): ReturnType<TerminalRuntime["runWorkspaceCommand"]> {
    return this.#call("runWorkspaceCommand", ...args);
  }
  async changeWorkspaceCommand(
    ...args: Parameters<TerminalRuntime["changeWorkspaceCommand"]>
  ): ReturnType<TerminalRuntime["changeWorkspaceCommand"]> {
    return this.#call("changeWorkspaceCommand", ...args);
  }
  async createTerminal(
    ...args: Parameters<TerminalRuntime["createTerminal"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["createTerminal"]>>> {
    const previous = this.#store.terminalOperationResult<
      Extract<
        Awaited<ReturnType<TerminalRuntime["createTerminal"]>>,
        { ok: true }
      >["result"]
    >(args[0]);
    if (previous) return { ok: true, result: previous };
    return this.#call("createTerminal", ...args);
  }
  async launchExternalSession(
    context: StoreContext,
    cliId: string,
    sessionId: string,
    cwd: string,
    setup?: () => Promise<import("../store.ts").WorktreeSetup | undefined>,
  ) {
    const key = sessionKey(cliId, sessionId);
    return this.#withOperation(
      context,
      async () => {
        const previous =
          this.#store.terminalOperationResult<TerminalCreatedResult>(context);
        if (previous) return { ok: true as const, result: previous };
        await this.#ready;
        if (this.#store.hasFinalScreenCliSession(cliId, sessionId))
          return { ok: false, error: { code: "invalid_request" } } as const;
        const { open, teamChildren } = storedCliSessions(this.#store, false);
        const childId = teamChildren.get(key);
        const match = open.get(key);
        if (!childId && match?.resumePending)
          return this.resumeCli(context, match.openTerminalId);
        const terminalId = childId ?? match?.openTerminalId;
        if (terminalId && this.isCliRunning(terminalId)) {
          const result = { terminal: this.#runtime.summary(terminalId)! };
          this.#store.saveTerminalOperationResult(context, result);
          return { ok: true as const, result };
        }
        if (childId)
          return { ok: false, error: { code: "invalid_request" } } as const;
        return this.createTerminal(
          context,
          cwd,
          undefined,
          cliId,
          undefined,
          await setup?.(),
          undefined,
          sessionId,
        );
      },
      key,
    );
  }
  async resolveSetup(
    ...args: Parameters<TerminalRuntime["resolveSetup"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["resolveSetup"]>>> {
    return this.#call("resolveSetup", ...args);
  }
  async closeTerminal(
    ...args: Parameters<TerminalRuntime["closeTerminal"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["closeTerminal"]>>> {
    const previous = this.#store.terminalOperationResult<
      Extract<
        Awaited<ReturnType<TerminalRuntime["closeTerminal"]>>,
        { ok: true }
      >["result"]
    >(args[0]);
    if (previous) return { ok: true, result: previous };
    return this.#call("closeTerminal", ...args);
  }
  async resumeCli(
    ...args: Parameters<TerminalRuntime["resumeCli"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["resumeCli"]>>> {
    const previous = this.#store.terminalOperationResult<
      Extract<
        Awaited<ReturnType<TerminalRuntime["resumeCli"]>>,
        { ok: true }
      >["result"]
    >(args[0]);
    if (previous) return { ok: true, result: previous };
    return this.#call("resumeCli", ...args);
  }
  async setDefaultShell(
    ...args: Parameters<TerminalRuntime["setDefaultShell"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["setDefaultShell"]>>> {
    const previous = this.#store.terminalOperationResult<
      Extract<
        Awaited<ReturnType<TerminalRuntime["setDefaultShell"]>>,
        { ok: true }
      >["result"]
    >(args[0]);
    if (previous) return { ok: true, result: previous };
    return this.#call("setDefaultShell", ...args);
  }
  async restartTeamTerminal(
    ...args: Parameters<TerminalRuntime["restartTeamTerminal"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["restartTeamTerminal"]>>> {
    return this.#call("restartTeamTerminal", ...args);
  }
  async saveStoppedScreen(id: string) {
    await this.#ready;
    await this.#runtime.saveStoppedScreen(id);
  }
  async releaseTerminal(id: string) {
    await this.#ready;
    return this.#runtime.releaseTerminal(id);
  }
  async stopTeamTerminal(
    ...args: Parameters<TerminalRuntime["stopTeamTerminal"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["stopTeamTerminal"]>>> {
    return this.#call("stopTeamTerminal", ...args);
  }
  async respondApproval(
    ...args: Parameters<TerminalRuntime["respondApproval"]>
  ) {
    await this.#ready;
    return this.#runtime.respondApproval(...args);
  }
  async writeImage(
    ...args: Parameters<TerminalRuntime["writeImage"]>
  ): Promise<Awaited<ReturnType<TerminalRuntime["writeImage"]>>> {
    return this.#call("writeImage", ...args);
  }
  detachConnection(connection: NativeConnection) {
    this.#runtime.detachConnection(connection);
  }
  async openStream(
    connection: NativeConnection,
    stream: NativeBiStream,
    open: import("@iori/protocol").TerminalOpenStream,
    readFrame: () => Promise<unknown | undefined>,
  ) {
    await this.#ready;
    return this.#runtime.openStream(connection, stream, open, readFrame);
  }
  #saveShutdownScreens(screens: unknown) {
    if (!Array.isArray(screens)) return;
    for (const screen of screens) {
      if (typeof screen?.id !== "string") continue;
      const record = this.#store.terminal(screen.id);
      if (!record) continue;
      const restored = { ...record };
      try {
        restored.snapshot = parseTerminalSnapshot(screen.snapshot);
      } catch {
        // A different daemon version may only supply usable OSC metadata.
      }
      if (Array.isArray(screen.state?.osc)) {
        const osc = screen.state.osc.filter(
          (event: unknown): event is OscEvent =>
            typeof event === "object" &&
            event !== null &&
            "kind" in event &&
            event.kind === "osc" &&
            "number" in event &&
            typeof event.number === "number" &&
            "data" in event &&
            typeof event.data === "string",
        );
        const savedCli = this.#store.terminalCli(screen.id);
        const cli = savedCli?.cli;
        const shellLabel = this.#shells.find(
          (shell) => shell.id === record.shell,
        )?.label;
        applyTerminalMetadata(
          restored,
          osc,
          cli?.name ?? shellLabel ?? record.title,
          cli
            ? {
                cli,
                shellLabel,
                command: savedCli?.command,
                windows: process.platform === "win32",
              }
            : undefined,
        );
      }
      this.#store.putTerminal(restored);
    }
  }
  async stopForUninstall() {
    await this.#ready;
    this.#closing = true;
    await this.#clis.close();
    await this.#runtime.close();
    this.#saveShutdownScreens(await stopTerminalDaemon(this.#root));
    this.#store.markTerminalsForRestart();
    this.#channel.close();
  }
  async close() {
    this.#closing = true;
    await this.#clis.close();
    try {
      await this.#runtime.close();
    } finally {
      this.#channel.close();
    }
  }
  async #withOperation<T>(
    context: StoreContext,
    action: () => Promise<T>,
    key = `${context.clientPublicKey}:${context.operationId}`,
  ) {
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
      if (this.#operationChains.get(key) === current)
        this.#operationChains.delete(key);
    }
  }
}
