import { stat } from "node:fs/promises";
import type { Event } from "@iori/protocol";
import type { ShellDefinition } from "../terminal/platform.ts";
import { cliDefinitions, type CliDefinition } from "./definitions.ts";
import {
  shellCommand,
  resolveShellCommands,
  runInShell,
  canResolveLaunchCommand,
} from "./shell-command.ts";

type VersionProbe = {
  file?: string;
  version?: string;
  rawVersion?: string;
  pending?: Promise<void>;
  published?: Set<string>;
  matched?: Set<string>;
};

export class CliDiscovery {
  readonly #signal: AbortSignal;
  readonly #publish: (event: Event) => void;
  readonly #versions = new Map<string, VersionProbe>();
  readonly #commandFiles = new Map<string, string | undefined>();
  readonly #resolved = new Map<string, Map<string, string>>();
  constructor(signal: AbortSignal, publish: (event: Event) => void) {
    this.#signal = signal;
    this.#publish = publish;
  }
  #find(shell: ShellDefinition, names: string[]) {
    return resolveShellCommands(shell, names, true, (command, file) =>
      this.#commandFiles.set(`${shell.executable}\u0000${command}`, file),
    );
  }

  async #select(
    definition: CliDefinition,
    shell: ShellDefinition,
    commands: (string | undefined)[],
  ): Promise<string | undefined> {
    if (!definition.matchesCommand) return commands.find(Boolean);
    for (const command of commands) {
      if (!command) continue;
      const key = this.#versionKey(definition, shell, command);
      let probe: VersionProbe | undefined;
      const matches = await definition.matchesCommand(command, async () => {
        probe = await this.#readVersion(definition, shell, command);
        // Another discovery may have invalidated the backing file while this
        // probe was pending. Classify only from the current generation.
        for (;;) {
          await probe.pending;
          const current = this.#versions.get(key);
          if (!current || current === probe) break;
          probe = current;
        }
        return probe.rawVersion;
      });
      if (matches) {
        if (probe) {
          (probe.matched ??= new Set()).add(definition.id);
          this.#publishVersion(definition, shell, key, probe);
        }
        return command;
      }
    }
    return undefined;
  }

  /** The first of the CLI's command names that this shell finds and that
   * matches its definition. A command line is found as the shell runs it. */
  async resolve(
    definition: CliDefinition,
    shell: ShellDefinition,
    useCached = false,
  ): Promise<string | undefined> {
    const cached =
      useCached && this.#resolved.get(shell.executable)?.get(definition.id);
    if (cached && (await this.#select(definition, shell, [cached])))
      return cached;
    const names = [definition.command, ...(definition.aliases ?? [])];
    const commands = definition.commandLine
      ? [
          (await canResolveLaunchCommand(shell, definition.command))
            ? definition.command
            : undefined,
        ]
      : await this.#find(shell, names);
    const selected = await this.#select(definition, shell, commands);
    if (selected && useCached && definition.matchesCommand)
      this.#resolved.get(shell.executable)?.set(definition.id, selected);
    if (!selected) this.#resolved.get(shell.executable)?.delete(definition.id);
    return selected;
  }
  async list(definitions: CliDefinition[], shell: ShellDefinition) {
    const names = definitions.map((definition) =>
      definition.commandLine
        ? []
        : [definition.command, ...(definition.aliases ?? [])],
    );
    const found = await this.#find(shell, names.flat());
    let offset = 0;
    const named = names.map((list) => {
      const commands = found.slice(offset, offset + list.length);
      offset += list.length;
      return commands;
    });
    const commands = await Promise.all(
      definitions.map((definition, index) =>
        definition.commandLine
          ? this.resolve(definition, shell)
          : this.#select(definition, shell, named[index]!),
      ),
    );
    this.#resolved.set(
      shell.executable,
      new Map(
        definitions.flatMap((definition, index) =>
          commands[index] ? [[definition.id, commands[index]!]] : [],
        ),
      ),
    );
    return commands;
  }

  #versionKey(
    definition: CliDefinition,
    shell: ShellDefinition,
    command: string,
  ) {
    // Definitions may share a command but not their version arguments.
    return JSON.stringify([
      shell.executable,
      command,
      definition.versionArguments,
      definition.commandLine,
    ]);
  }

  #publishVersion(
    definition: CliDefinition,
    shell: ShellDefinition,
    key: string,
    probe: VersionProbe,
  ) {
    if (
      !probe.version ||
      probe.published?.has(definition.id) ||
      this.#signal.aborted ||
      this.#versions.get(key) !== probe
    )
      return;
    (probe.published ??= new Set()).add(definition.id);
    this.#publish({
      type: "cli.version",
      shell: shell.id,
      cliId: definition.id,
      version: probe.version,
      ...(definition.launchEffortForVersion
        ? { launchEffort: definition.launchEffortForVersion(probe.version) }
        : {}),
    });
  }

  async probeVersion(
    id: string,
    shell: ShellDefinition,
    command: string,
  ): Promise<VersionProbe> {
    const definition = cliDefinitions.find((cli) => cli.id === id);
    if (!definition) return {};
    const key = this.#versionKey(definition, shell, command);
    // A predicate has already probed and selected this command. Reuse that
    // result, including failure, until the next discovery.
    const cached = this.#versions.get(key);
    if (cached?.matched?.has(id)) return cached;
    const probe = await this.#readVersion(definition, shell, command);
    void probe.pending?.then(() =>
      this.#publishVersion(definition, shell, key, probe),
    );
    return probe;
  }

  async #readVersion(
    definition: CliDefinition,
    shell: ShellDefinition,
    command: string,
  ) {
    const commandKey = `${shell.executable}\u0000${command}`;
    const key = this.#versionKey(definition, shell, command);
    const info = await stat(
      this.#commandFiles.get(commandKey) ?? command,
    ).catch(() => undefined);
    const file = info
      ? `${info.mtimeMs}:${info.ctimeMs}:${info.size}:${info.ino}`
      : undefined;
    let cached = this.#versions.get(key);
    if (!cached || cached.file !== file) {
      cached = { file };
      this.#versions.set(key, cached);
    }
    const probe = cached;
    const args = definition.versionArguments;
    const needsVersion = definition.matchesCommand
      ? probe.rawVersion === undefined
      : !probe.version;
    if (args && needsVersion && !probe.pending && !this.#signal.aborted) {
      probe.pending = shellCommand(command, args, shell, {
        commandLine: definition.commandLine,
      })
        .then((script) => runInShell(shell, script, this.#signal))
        .then(({ output, code }) => {
          if (
            code !== 0 ||
            this.#signal.aborted ||
            this.#versions.get(key) !== probe
          )
            return;
          probe.rawVersion = output.trim();
          probe.version = output.match(/\bv?(\d+\.\d+[^\s\u001b]*)/u)?.[1];
        })
        .catch(() => {
          /* A missing version does not hide an installed CLI by itself. */
        })
        .finally(() => {
          probe.pending = undefined;
        });
    }
    return probe;
  }
}
