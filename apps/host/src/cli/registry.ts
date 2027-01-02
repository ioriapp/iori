import { isDeepStrictEqual } from "node:util";
import {
  collectExternalSessions,
  resolveExternalSessionMatch,
  storedCliSessions,
} from "./external-sessions.ts";
import { ModelCommandError } from "./models.ts";
import { hookInstallContext } from "./hook-install.ts";
import type { CliHooks } from "./hooks.ts";
import {
  extractUsagePoolsFromWindows,
  orderUsageWindows,
  resolveUsageTarget,
  type CliListResult,
  type CliSession,
  type CliSummary,
  type CliUsagePool,
  type CliUsageSourceInfo,
  type ResolvedUsageTarget,
  type Response,
  type Event,
  type UsageMappingRule,
} from "@iori/protocol";
import type { HostStore } from "../store.ts";
import { isWindowsHost, type ShellDefinition } from "../terminal/platform.ts";
import { refreshWindowsPath } from "./windows-login-environment.ts";
import {
  cliDefinitions,
  cliSupport,
  definitionInfo,
  failedDefinitions,
  listsModels,
  loadCliDefinitions,
  type CliDefinition,
} from "./definitions.ts";
import { simpleFields } from "./user-definitions.ts";
import { invocation } from "./shell-command.ts";
import { CliDiscovery } from "./cli-discovery.ts";
import {
  buildCliLaunch,
  type LaunchOptions,
  type CliLaunch,
} from "./cli-launch.ts";
import {
  CliDefinitionEditor,
  definitionFiles,
} from "./registry-definitions.ts";
import type { UsageResolutionContext } from "./usage-context.ts";

function usageSummaryFields(
  store: HostStore,
  definition: CliDefinition,
): Pick<
  CliSummary,
  | "defaultUsageMappings"
  | "usageMappings"
  | "usageGroups"
  | "usageNamedGroupsOnly"
> {
  const usageMappings = store.cliUsageMappings(definition.id);
  return {
    ...(definition.defaultUsageMappings?.length
      ? { defaultUsageMappings: [...definition.defaultUsageMappings] }
      : {}),
    ...(usageMappings.length ? { usageMappings } : {}),
    ...(definition.usageGroups?.length
      ? { usageGroups: [...definition.usageGroups] }
      : {}),
    ...(definition.usageNamedGroupsOnly ? { usageNamedGroupsOnly: true } : {}),
  };
}

export class CliRegistry extends CliDefinitionEditor {
  readonly #discovery: CliDiscovery;
  readonly #publish: (event: Event) => void;
  readonly #controller = new AbortController();
  readonly #modelRequests = new Map<
    string,
    Promise<Response<import("@iori/protocol").CliModels>>
  >();
  readonly #hookInstalls = new Map<
    string,
    {
      hooks: CliHooks;
      ready: boolean;
      failed: boolean;
      pending?: Promise<void>;
    }
  >();
  constructor(
    store: HostStore,
    publish: (event: Event) => void,
    definitionsRoot?: string,
  ) {
    super(store, definitionsRoot);
    this.#discovery = new CliDiscovery(this.#controller.signal, publish);
    this.#publish = publish;
    this.#restoreUsagePools();
  }

  readonly usage = new Map<string, import("@iori/protocol").CliUsage>();
  readonly initialUsagePending = new Set<string>();
  readonly #observedUsagePools = new Map<string, CliUsagePool[]>();
  readonly #usageMonitors = new Map<string, "active" | "ended">();
  readonly #usageRefresh = new Map<string, () => void | Promise<void>>();
  readonly #requestedRefresh = new Map<
    string,
    { started: number; pending?: Promise<void> }
  >();
  #missingCliIds = new Set<string>();

  #restoreUsagePools(): void {
    for (const definition of cliDefinitions)
      if (!this.#observedUsagePools.has(definition.id))
        this.#observedUsagePools.set(
          definition.id,
          this.store.cliUsageGroups(definition.id),
        );
  }
  #observedPools(cliId: string): readonly CliUsagePool[] {
    const observed = this.#observedUsagePools.get(cliId);
    if (observed) return observed;
    const stored = this.store.cliUsageGroups(cliId);
    if (stored.length) this.#observedUsagePools.set(cliId, stored);
    return stored;
  }
  usagePools(cliId: string): CliUsagePool[] {
    const definition = cliDefinitions.find((cli) => cli.id === cliId);
    if (definition?.supportsUsage !== true) return [];
    const pools: CliUsagePool[] = definition.usageNamedGroupsOnly
      ? []
      : [{ name: "" }];
    const observed = this.#observedPools(cliId);
    for (const pool of observed)
      pools.push({
        name: pool.name,
        ...(pool.modelPatterns
          ? { modelPatterns: [...pool.modelPatterns] }
          : {}),
        ...(pool.modelLabels ? { modelLabels: [...pool.modelLabels] } : {}),
      });
    if (
      // eslint-disable-next-line iori/no-cli-name-branch -- Owner-approved static OpenCode Go pool until the first usage fetch supplies it.
      cliId === "opencode" &&
      !observed.some((pool) => pool.name === "OpenCode Go")
    )
      pools.push({ name: "OpenCode Go", modelPatterns: ["opencode-go/*"] });
    return pools;
  }

  usageContext(): UsageResolutionContext {
    const definitions = new Map(
      cliDefinitions.map((definition) => [definition.id, definition]),
    );
    const userMappings = new Map<string, UsageMappingRule[]>();
    const mappingsOf = (cliId: string) => {
      let mappings = userMappings.get(cliId);
      if (!mappings) {
        mappings = this.store.cliUsageMappings(cliId);
        userMappings.set(cliId, mappings);
      }
      return mappings;
    };
    return {
      cli: (cliId) => {
        const definition = definitions.get(cliId);
        return {
          name: definition?.name ?? cliId,
          supportsOwnUsage: !!definition?.supportsUsage,
          ...(definition?.defaultUsageMappings
            ? { defaultMappings: definition.defaultUsageMappings }
            : {}),
          userMappings: mappingsOf(cliId),
        };
      },
      pools: (cliId) => this.usagePools(cliId),
    };
  }
  resolveUsageTargetFor(cliId: string, model: string): ResolvedUsageTarget {
    const policy = this.usageContext().cli(cliId);
    return resolveUsageTarget({
      cli: cliId,
      model,
      supportsOwnUsage: !!policy?.supportsOwnUsage,
      ...(policy?.defaultMappings
        ? { defaultMappings: policy.defaultMappings }
        : {}),
      ...(policy?.userMappings ? { userMappings: policy.userMappings } : {}),
    });
  }
  #usageSources(): CliUsageSourceInfo[] {
    return cliDefinitions
      .filter((definition) => definition.supportsUsage === true)
      .map((definition) => {
        const windows = this.usage.get(definition.id)?.windows ?? [];
        const pools = this.usagePools(definition.id);
        const namedGroups = [
          ...new Set([
            ...(definition.usageGroups ?? []),
            ...windows.flatMap((window) => (window.name ? [window.name] : [])),
            ...pools.flatMap((pool) => (pool.name ? [pool.name] : [])),
          ]),
        ];
        return {
          cli: definition.id,
          name: definition.name,
          ...(this.#missingCliIds.has(definition.id) ? { missing: true } : {}),
          ...(this.store.cliHidden(definition.id) ? { hidden: true } : {}),
          ...(this.initialUsagePending.has(definition.id)
            ? { pending: true }
            : {}),
          ...(namedGroups.length ? { namedGroups } : {}),
          ...(definition.usageNamedGroupsOnly ? { namedGroupsOnly: true } : {}),
          usagePools: pools,
        };
      });
  }

  async requestUsageRefresh(cliId?: string): Promise<void> {
    const ids = cliId ? [cliId] : [...this.#usageRefresh.keys()];
    await Promise.all(
      ids.map(async (id) => {
        const previous = this.#requestedRefresh.get(id);
        if (previous?.pending) return previous.pending;
        if (previous && Date.now() - previous.started < 60_000) return;
        const refresh = this.#usageRefresh.get(id);
        if (!refresh) return;
        const entry: { started: number; pending?: Promise<void> } = {
          started: Date.now(),
        };
        this.#requestedRefresh.set(id, entry);
        entry.pending = Promise.resolve()
          .then(refresh)
          .finally(() => {
            entry.pending = undefined;
          });
        await entry.pending;
      }),
    );
  }
  onUsageChanged?: () => void;
  refreshUsage(cliId?: string): void {
    if (cliId) this.#usageRefresh.get(cliId)?.();
  }
  async close(): Promise<void> {
    this.#controller.abort();
    await super.close();
  }

  async definitionIds(): Promise<Set<string>> {
    if (this.definitionsRoot) await loadCliDefinitions(this.definitionsRoot);
    this.#restoreUsagePools();
    return new Set(cliDefinitions.map((definition) => definition.id));
  }

  #watchUsage(
    definition: CliDefinition,
    shell: ShellDefinition,
    command: string,
    refreshUsage: boolean | "assignment",
  ) {
    if (!definition.usageMonitor) return;
    const monitor = this.#usageMonitors.get(definition.id);
    // Assignment starts the first read. Only a Client list can retry a
    // missing value or restart a monitor that exited without a result.
    if (refreshUsage === "assignment" && monitor) return;
    if (refreshUsage || !this.usage.has(definition.id))
      this.#usageRefresh.get(definition.id)?.();
    if (monitor === "active") return;
    this.#usageMonitors.set(definition.id, "active");
    if (!monitor) {
      this.initialUsagePending.add(definition.id);
      this.#publish({
        type: "cli.usage",
        cliId: definition.id,
        usagePools: this.usagePools(definition.id),
        pending: true,
      });
    }
    definition
      .usageMonitor(
        shell,
        command,
        this.#controller.signal,
        (usage) => {
          const wasPending = this.initialUsagePending.delete(definition.id);
          const previous = this.usage.get(definition.id);
          if (!wasPending && !usage && !previous) return;
          const previousPools = this.usagePools(definition.id);
          if (usage)
            usage = {
              ...usage,
              windows: orderUsageWindows(usage.windows),
              observedAt: usage.observedAt ?? Date.now(),
            };
          if (usage && usage.windows.length > 0) {
            const namedPools = extractUsagePoolsFromWindows(
              usage.windows,
              true,
            );
            const observed = this.#observedUsagePools.get(definition.id);
            if (
              !this.#observedUsagePools.has(definition.id) ||
              !isDeepStrictEqual(observed, namedPools)
            ) {
              this.#observedUsagePools.set(definition.id, namedPools);
              this.store.setCliUsageGroups(definition.id, namedPools);
            }
          }
          if (usage) this.usage.set(definition.id, usage);
          else this.usage.delete(definition.id);
          const usagePools = this.usagePools(definition.id);
          this.#publish({
            type: "cli.usage",
            cliId: definition.id,
            ...(usage ? { usage } : {}),
            usagePools,
            ...(wasPending ? { pending: false } : {}),
          });
          // Keep the observation time fresh for Clients. Assignment only
          // depends on the initial result and the periodic usage windows.
          if (
            wasPending ||
            !isDeepStrictEqual(previous?.windows, usage?.windows) ||
            !isDeepStrictEqual(previousPools, usagePools)
          )
            this.onUsageChanged?.();
        },
        (refresh) => {
          if (refresh) this.#usageRefresh.set(definition.id, refresh);
          else this.#usageRefresh.delete(definition.id);
        },
        this.definitionsRoot,
      )
      .catch(() => {})
      .finally(() => {
        if (this.initialUsagePending.delete(definition.id)) {
          const usage = this.usage.get(definition.id);
          this.#publish({
            type: "cli.usage",
            cliId: definition.id,
            ...(usage ? { usage } : {}),
            usagePools: this.usagePools(definition.id),
            pending: false,
          });
          this.onUsageChanged?.();
        }
        this.#usageMonitors.set(definition.id, "ended");
      });
  }

  async list(
    shell: ShellDefinition,
    refreshUsage: boolean | "assignment" = false,
  ): Promise<Response<CliListResult>> {
    if (isWindowsHost()) await refreshWindowsPath();
    if (this.definitionsRoot) await loadCliDefinitions(this.definitionsRoot);
    this.#restoreUsagePools();
    const definitions = [...cliDefinitions];
    const commands = await this.#discovery.list(definitions, shell);
    this.#missingCliIds = new Set(
      definitions.flatMap((definition, index) =>
        commands[index] ? [] : [definition.id],
      ),
    );
    const detected = await Promise.all(
      definitions.map(async (definition, index) => {
        const command = commands[index];
        const info = definitionInfo(definition);
        // The AI agents screen edits the definition in use. Only a user's
        // definition is made from the name and command fields; a bundled
        // one with a command line (Kiro CLI) is edited as JSON.
        const simple =
          info?.source === "user" && simpleFields(info.file, info.text);
        const edit = info && {
          ...(definition.icon ? { icon: definition.icon } : {}),
          ...(definition.customIcon ? { customIcon: true } : {}),
          source: info.source,
          definition: info.text,
          ...(simple ? { simple } : {}),
          ...(!simple ? { files: definitionFiles(info.file) } : {}),
        };
        if (!command)
          // Only a user's definition is listed before its CLI is installed.
          return info?.source === "user" || info?.source === "override"
            ? {
                id: definition.id,
                name: definition.name,
                launchEffort: definition.launchEffort,
                ...edit,
                missing: true,
                hidden: this.store.cliHidden(definition.id),
                support: cliSupport(definition, undefined),
                ...usageSummaryFields(this.store, definition),
              }
            : undefined;
        const cached = await this.#discovery.probeVersion(
          definition.id,
          shell,
          command,
        );
        this.#watchUsage(definition, shell, command, refreshUsage);
        if (this.store.openedClis().includes(definition.id))
          this.#prepareHooks(definition.id, shell, command);
        const {
          officialTeamNotify: _officialTeamNotify,
          usageMonitor: _usageMonitor,
          modelCatalog: _modelCatalog,
          session: _session,
          listSessionsNeedsVersion: _listSessionsNeedsVersion,
          resumeWithInputArguments: _resumeWithInputArguments,
          resumeWithTeamPrompt: _resumeWithTeamPrompt,
          sessionTitle: _sessionTitle,
          resumeArguments: _resumeArguments,
          command: _command,
          interrupt: _interrupt,
          hooks: _hooks,
          worktreeContext: _worktreeContext,
          teamRules: _teamRules,
          launchArguments: _args,
          supportsHooks: _supportsHooks,
          observedModel: _observedModel,
          teamArguments: _teamArguments,
          managedTeamArguments: _managedTeamArguments,
          teamEnvironment: _teamEnvironment,
          launchEnvironment: _launchEnvironment,
          launchEffortForVersion: _launchEffortForVersion,
          teamInput: _teamInput,
          waitForBracketedPaste: _waitForBracketedPaste,
          waitForInputCursor: _waitForInputCursor,
          resumeSkipsSessionStart: _resumeSkipsSessionStart,
          teamCommandDirectory: _teamCommandDirectory,
          commandPathArguments: _commandPathArguments,
          commandDirectoryArguments: _commandDirectoryArguments,
          aliases: _aliases,
          versionArguments: _versionArguments,
          matchesCommand: _matchesCommand,
          defaultUsageMappings: _defaultUsageMappings,
          usageMappings: _usageMappings,
          usageGroups: _usageGroups,
          usageNamedGroupsOnly: _usageNamedGroupsOnly,
          commandLine,
          ...summary
        } = definition;
        return {
          ...summary,
          ...usageSummaryFields(this.store, definition),
          ...(definition.launchEffortForVersion
            ? {
                launchEffort: definition.launchEffortForVersion(cached.version),
              }
            : {}),
          ...edit,
          hidden: this.store.cliHidden(definition.id),
          support: cliSupport(definition, cached.version),
          supportsUsage: !!definition.supportsUsage,
          // A command line made from the name and command is edited itself.
          ...(commandLine
            ? {}
            : {
                startupArguments: this.store.cliStartupArguments(definition.id),
              }),
          ...(this.usage.has(definition.id)
            ? { usage: this.usage.get(definition.id) }
            : {}),
          ...(cached.version ? { version: cached.version } : {}),
        };
      }),
    );
    const order = this.store.cliOrder();
    const clis = detected.filter((cli) => cli !== undefined);
    clis.sort((a, b) => {
      const ai = order.indexOf(a.id);
      const bi = order.indexOf(b.id);
      return (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi);
    });
    const failed = failedDefinitions();
    return {
      ok: true,
      result: {
        shell: shell.id,
        clis,
        orderable: true,
        ...(this.store.lastUsedCli()
          ? { lastUsedId: this.store.lastUsedCli() }
          : {}),
        ...(failed.length ? { failed } : {}),
        usageSources: this.#usageSources(),
      },
    };
  }

  models(
    id: string,
    shell: ShellDefinition,
  ): Promise<Response<import("@iori/protocol").CliModels>> {
    const key = JSON.stringify([shell.id, shell.executable, id]);
    const pending = this.#modelRequests.get(key);
    if (pending) return pending;
    const request = this.#readModels(id, shell).finally(() => {
      this.#modelRequests.delete(key);
    });
    this.#modelRequests.set(key, request);
    return request;
  }
  async #readModels(
    id: string,
    shell: ShellDefinition,
  ): Promise<Response<import("@iori/protocol").CliModels>> {
    const definition = cliDefinitions.find((c) => c.id === id);
    try {
      if (!definition)
        return {
          ok: true,
          result: { models: [], permissions: [], error: "not_found" },
        };
      if (!definition.modelCatalog)
        return {
          ok: true,
          result: { models: [], permissions: [], error: "unsupported" },
        };
      const resolved = await this.#discovery.resolve(definition, shell);
      if (!resolved)
        return {
          ok: true,
          result: { models: [], permissions: [], error: "not_found" },
        };
      const result = await definition.modelCatalog(
        shell,
        this.#invocation(definition, resolved, shell),
        this.#controller.signal,
      );
      return {
        ok: true,
        result: {
          ...result,
          ...(result.models.length || result.error || !listsModels(definition)
            ? {}
            : { error: "invalid_output" as const }),
        },
      };
    } catch (error) {
      return {
        ok: true,
        result: {
          models: [],
          permissions: [],
          error: "command_failed",
          ...(error instanceof ModelCommandError
            ? { errorDetail: error.detail }
            : {}),
        },
      };
    }
  }
  /** How the shell runs the resolved command; a command line runs as it is. */
  #invocation(
    definition: CliDefinition | undefined,
    resolved: string,
    shell: ShellDefinition,
  ): string {
    return definition?.commandLine ? resolved : invocation(resolved, shell);
  }

  async externalSessions(
    shell: ShellDefinition,
    options: {
      cliId?: string;
      cwd?: string;
      limit: number;
      requireResume?: boolean;
    },
    requestSignal: AbortSignal,
  ) {
    if (isWindowsHost()) await refreshWindowsPath();
    if (this.definitionsRoot) await loadCliDefinitions(this.definitionsRoot);
    this.#restoreUsagePools();
    const signal = AbortSignal.any([requestSignal, this.#controller.signal]);
    const definitions = cliDefinitions.filter(
      (cli) =>
        cli.listSessions &&
        (!options.cliId || cli.id === options.cliId) &&
        (!options.requireResume || cli.resumeArguments) &&
        !this.store.cliHidden(cli.id),
    );
    const sources = definitions.map((cli) => ({
      cliId: cli.id,
      cliName: cli.name,
      list: async () => {
        const resolved = await this.#discovery.resolve(cli, shell, true);
        if (!resolved) return undefined;
        const probe = cli.listSessionsNeedsVersion
          ? await this.#discovery.probeVersion(cli.id, shell, resolved)
          : undefined;
        await probe?.pending;
        return cli.listSessions!({
          shell,
          command: this.#invocation(cli, resolved, shell),
          version: probe?.version,
          cwd: options.cwd,
          limit: options.limit,
          signal,
        });
      },
    }));
    return collectExternalSessions(
      sources,
      options.cwd,
      () => storedCliSessions(this.store),
      signal,
    );
  }

  async resumeWithTeamPrompt(
    id: string,
    shell: ShellDefinition,
  ): Promise<boolean> {
    const definition = cliDefinitions.find((cli) => cli.id === id);
    if (!definition?.resumeWithTeamPrompt) return false;
    const resolved = await this.#discovery.resolve(definition, shell, true);
    if (!resolved) return false;
    const probe = await this.#discovery.probeVersion(id, shell, resolved);
    await probe.pending;
    return definition.resumeWithTeamPrompt(probe.version);
  }

  async launch(
    id: string,
    shell: ShellDefinition,
    team?: import("./definitions.ts").TeamLaunch,
    options?: LaunchOptions & {
      externalSessionId?: string;
      savedSession?: CliSession;
    },
  ): Promise<CliLaunch | undefined> {
    const definition = cliDefinitions.find((cli) => cli.id === id);
    if (!definition) return undefined;
    const resolved = await this.#discovery.resolve(definition, shell, true);
    if (!resolved) return undefined;
    let probe =
      options?.externalSessionId === undefined ||
      definition.listSessionsNeedsVersion
        ? await this.#discovery.probeVersion(id, shell, resolved)
        : undefined;
    let session = options?.savedSession;
    let sessionTitle: string | undefined;
    if (!session && options?.externalSessionId !== undefined) {
      if (!definition.listSessions) return undefined;
      try {
        await probe?.pending;
        const rows = await definition.listSessions({
          shell,
          command: this.#invocation(definition, resolved, shell),
          version: probe?.version,
          cwd: options.cwd,
          limit: 100,
          signal: this.#controller.signal,
        });
        const match = await resolveExternalSessionMatch(
          rows,
          options.externalSessionId,
          options.cwd,
        );
        session = match?.session;
        sessionTitle = match?.title;
      } catch {
        return undefined;
      }
      if (!session) return undefined;
    }
    if (session) {
      const args = definition.resumeArguments?.(session);
      if (!args?.length) return undefined;
      options = { ...options, prepareSession: false, arguments: args };
    }
    // A command line from the name and command has no startup arguments.
    const savedArguments = definition.commandLine
      ? ""
      : this.store.cliStartupArguments(id);
    const installation = this.#prepareHooks(id, shell, resolved, true);
    if (
      team ||
      options?.execution ||
      options?.waitForVersion ||
      definition.launchEnvironment ||
      definition.launchArguments ||
      definition.supportsHooks
    ) {
      probe ??= await this.#discovery.probeVersion(id, shell, resolved);
      await probe.pending;
    }
    await installation?.pending;
    const launch = await buildCliLaunch(
      definition,
      resolved,
      shell,
      savedArguments,
      probe?.version,
      !!installation?.ready,
      team,
      options,
    );
    const execution = team ?? options?.execution;
    if (
      options?.prepareSession &&
      !team?.resume &&
      !options.arguments?.length &&
      execution &&
      definition.prepareSession &&
      definition.resumeArguments
    ) {
      const session = await definition.prepareSession({
        shell,
        command: resolved,
        commandLine: definition.commandLine,
        cwd: options.cwd,
        version: probe?.version,
        candidate: execution.candidate,
        savedArguments,
        env: launch.env,
        signal: this.#controller.signal,
      });
      if (session) {
        const args = definition.resumeArguments(session);
        if (args?.length)
          return {
            ...(await buildCliLaunch(
              definition,
              resolved,
              shell,
              savedArguments,
              probe?.version,
              !!installation?.ready,
              team,
              { ...options, arguments: args },
            )),
            session,
          };
      }
    }
    return session
      ? { ...launch, session, ...(sessionTitle ? { sessionTitle } : {}) }
      : launch;
  }

  async sessionTitle(
    id: string,
    shell: ShellDefinition,
    session: CliSession,
    cwd?: string,
  ): Promise<string | undefined> {
    const definition = cliDefinitions.find((cli) => cli.id === id);
    if (!definition?.sessionTitle) return undefined;
    const resolved = await this.#discovery.resolve(definition, shell, true);
    if (!resolved) return undefined;
    try {
      let probe;
      if (definition.listSessionsNeedsVersion) {
        probe = await this.#discovery.probeVersion(id, shell, resolved);
        await probe.pending;
      }
      return await definition.sessionTitle({
        session,
        cwd,
        version: probe?.version,
      });
    } catch {
      return undefined;
    }
  }

  #prepareHooks(
    id: string,
    shell: ShellDefinition,
    resolved: string,
    retry = false,
  ) {
    const definition = cliDefinitions.find((cli) => cli.id === id);
    const hooks = definition?.hooks;
    if (!hooks || this.#controller.signal.aborted) return undefined;
    // Settings belong to the CLI, not the shell that resolved its command.
    // A definition read again with other hooks installs those.
    const key = id;
    const existing = this.#hookInstalls.get(key);
    if (existing?.hooks === hooks && (!existing.failed || !retry))
      return existing;
    const installation: {
      hooks: CliHooks;
      ready: boolean;
      failed: boolean;
      pending?: Promise<void>;
    } = { hooks, ready: false, failed: false };
    this.#hookInstalls.set(key, installation);
    // Every launch waits for its hooks, including bridges loaded by arguments.
    // Failed installs remain unobserved and never prevent the CLI from starting.
    installation.pending = hookInstallContext(
      shell,
      id,
      this.#invocation(definition, resolved, shell),
      true,
      this.#controller.signal,
      this.definitionsRoot,
    )
      .then((ctx) => hooks.install(ctx))
      .then(() => {
        installation.ready = !this.#controller.signal.aborted;
      })
      .catch((error) => {
        installation.failed = true;
        const reason = error instanceof Error ? error.message : String(error);
        console.error(
          `iori-host cli-hooks-install-failed: ${id}: ${reason.replace(/\s+/gu, " ").trim()}`,
        );
        /* A failed or pending installation leaves this CLI unobserved. */
      });
    return installation;
  }
}
