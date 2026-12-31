import { worktreePorts } from "../worktree-ports.ts";
import {
  displayName,
  parseReleaseChannels,
  parseUsageMappingRules,
  parseWorkspaceFilesSettings,
  type ReleaseChannelsManifest,
  type UpdateChannel,
  type CliUsagePool,
  type UsageMappingRule,
  type WorkspaceFilesSettings,
} from "@iori/protocol";
import type {
  WorkspaceCommand,
  WorkspaceCommandsSettings,
  ResultByMethod,
  WorktreeCreation,
} from "@iori/protocol";
import {
  type Connection,
  type Mutation,
  type StoreContext,
  succeeded,
} from "./connection.ts";

function normalizeUsageGroups(value: unknown): CliUsagePool[] {
  if (!Array.isArray(value)) return [];
  const pools: CliUsagePool[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const input = item as Record<string, unknown>;
    if (typeof input.name !== "string" || input.name.length === 0) continue;
    if (!Array.isArray(input.modelPatterns)) continue;
    const modelPatterns = [
      ...new Set(
        input.modelPatterns.filter(
          (pattern): pattern is string =>
            typeof pattern === "string" && pattern.length > 0,
        ),
      ),
    ];
    if (!modelPatterns.length) continue;
    const modelLabels = Array.isArray(input.modelLabels)
      ? [
          ...new Set(
            input.modelLabels.filter(
              (label): label is string =>
                typeof label === "string" && label.length > 0,
            ),
          ),
        ]
      : [];
    pools.push({
      name: input.name,
      modelPatterns,
      ...(modelLabels.length ? { modelLabels } : {}),
    });
  }
  return pools;
}

export function createSettingsRepository({
  database,
  transaction,
  readOperation,
  saveOperation,
  replayOperation,
}: Connection) {
  function updateChannel(): UpdateChannel {
    const row = database
      .prepare("SELECT value FROM host_settings WHERE key = 'updateChannel'")
      .get() as { value: Uint8Array } | undefined;
    return row && Buffer.from(row.value).toString() === "prerelease"
      ? "prerelease"
      : "stable";
  }
  function setUpdateChannel(channel: UpdateChannel) {
    database
      .prepare(
        "INSERT INTO host_settings(key,value) VALUES ('updateChannel',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(Buffer.from(channel));
  }
  function savedReleaseChannels(): ReleaseChannelsManifest | undefined {
    const row = database
      .prepare("SELECT value FROM host_settings WHERE key = 'releaseChannels'")
      .get() as { value: Uint8Array } | undefined;
    if (!row) return undefined;
    try {
      return parseReleaseChannels(
        JSON.parse(Buffer.from(row.value).toString("utf8")),
      );
    } catch {
      return undefined;
    }
  }
  // Both channels share the same signed index. Include observations made by older Hosts.
  function releaseGeneration() {
    const saved = savedReleaseChannels();
    const row = database
      .prepare(
        "SELECT MAX(CAST(value AS INTEGER)) AS generation FROM host_settings WHERE key IN ('releaseGeneration.stable','releaseGeneration.prerelease')",
      )
      .get() as { generation: number | null };
    if (saved && (row.generation === null || saved.generation > row.generation))
      return saved.generation;
    return row.generation;
  }
  function acceptReleaseGeneration(
    channel: UpdateChannel,
    generation: number | undefined,
    manifest?: ReleaseChannelsManifest,
  ) {
    const latest = releaseGeneration();
    if (generation === undefined) return latest === null;
    if (latest !== null && generation < latest) return false;
    if (manifest) {
      database
        .prepare(
          "INSERT INTO host_settings(key,value) VALUES ('releaseChannels',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        )
        .run(Buffer.from(JSON.stringify(manifest)));
    }
    return (
      database
        .prepare(
          "INSERT INTO host_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(value AS INTEGER) <= CAST(excluded.value AS INTEGER)",
        )
        .run("releaseGeneration." + channel, Buffer.from(String(generation)))
        .changes !== 0
    );
  }

  function listeningPort(): number | undefined {
    const row = database
      .prepare("SELECT value FROM host_settings WHERE key = 'listeningPort'")
      .get() as { value: Uint8Array } | undefined;
    return row ? Number(Buffer.from(row.value).toString()) : undefined;
  }

  function saveListeningPort(port: number): void {
    database
      .prepare(
        "INSERT INTO host_settings(key, value) VALUES ('listeningPort', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(Buffer.from(String(port)));
  }

  function customHostName(): string | undefined {
    const row = database
      .prepare("SELECT value FROM host_settings WHERE key = 'customHostName'")
      .get();
    if (!row) return undefined;
    try {
      const name = new TextDecoder("utf-8", { fatal: true }).decode(
        row.value as Uint8Array,
      );
      return displayName(name, "customHostName");
    } catch {
      return undefined;
    }
  }

  function saveCustomHostName(name: string | undefined): void {
    if (name === undefined) {
      database
        .prepare("DELETE FROM host_settings WHERE key = 'customHostName'")
        .run();
      return;
    }
    database
      .prepare(
        "INSERT INTO host_settings(key, value) VALUES ('customHostName', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(Buffer.from(name));
  }

  function relayCredentials(): Buffer | undefined {
    const row = database
      .prepare("SELECT value FROM host_settings WHERE key = 'relay'")
      .get() as { value: Uint8Array } | undefined;
    return row ? Buffer.from(row.value) : undefined;
  }

  function saveRelayCredentials(value: Buffer): void {
    database
      .prepare(
        "INSERT INTO host_settings(key, value) VALUES ('relay', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(value);
  }
  function worktreeCreation(
    context: StoreContext,
  ): WorktreeCreation | undefined {
    return readOperation(context.clientPublicKey, context.operationId);
  }

  function saveWorktreeCreation(
    context: StoreContext,
    result: WorktreeCreation,
  ): void {
    saveOperation(context, succeeded(result), true);
  }
  function worktreeSetupCommand(rootPath: string): string {
    const row = database
      .prepare(
        "SELECT setup_command FROM worktree_settings WHERE root_path = ?",
      )
      .get(rootPath) as { setup_command: string } | undefined;
    return row?.setup_command ?? "";
  }

  function saveWorktreeSetupCommand(rootPath: string, command: string): void {
    database
      .prepare(
        "INSERT INTO worktree_settings(root_path, setup_command) VALUES (?, ?) ON CONFLICT(root_path) DO UPDATE SET setup_command = excluded.setup_command",
      )
      .run(rootPath, command);
  }

  function worktreeRemoveCommand(path: string): string {
    return String(
      database
        .prepare(
          "SELECT remove_command FROM worktree_settings WHERE root_path = ?",
        )
        .get(path)?.remove_command ?? "",
    );
  }
  function workspaceCommands(
    workspacePath: string,
    isGit: boolean,
  ): WorkspaceCommandsSettings {
    const row = database
      .prepare(
        "SELECT commands_json FROM workspace_commands WHERE workspace_path = ?",
      )
      .get(workspacePath);
    return {
      workspacePath,
      isGit,
      commands: row
        ? (JSON.parse(String(row.commands_json)) as WorkspaceCommand[])
        : [],
      setupCommand: isGit ? worktreeSetupCommand(workspacePath) : "",
      removeCommand: isGit ? worktreeRemoveCommand(workspacePath) : "",
    };
  }
  function saveWorkspaceCommands(
    context: StoreContext,
    path: string,
    isGit: boolean,
    values: Partial<
      Pick<
        WorkspaceCommandsSettings,
        "commands" | "setupCommand" | "removeCommand"
      >
    >,
  ): Mutation<WorkspaceCommandsSettings> {
    const previous = replayOperation<WorkspaceCommandsSettings>(context);
    if (previous) return { response: previous };
    return transaction(() => {
      if (values.commands !== undefined)
        database
          .prepare(
            "INSERT INTO workspace_commands(workspace_path, commands_json) VALUES (?, ?) ON CONFLICT(workspace_path) DO UPDATE SET commands_json = excluded.commands_json",
          )
          .run(path, JSON.stringify(values.commands));
      if (isGit && values.setupCommand !== undefined)
        saveWorktreeSetupCommand(path, values.setupCommand);
      if (isGit && values.removeCommand !== undefined)
        database
          .prepare(
            "INSERT INTO worktree_settings(root_path, setup_command, remove_command) VALUES (?, '', ?) ON CONFLICT(root_path) DO UPDATE SET remove_command = excluded.remove_command",
          )
          .run(path, values.removeCommand);
      const response = succeeded(workspaceCommands(path, isGit));
      saveOperation(context, response);
      return { response, changed: true };
    });
  }
  function workspaceFiles(workspacePath: string): Record<string, boolean> {
    const row = database
      .prepare(
        "SELECT exclude_json FROM workspace_files_settings WHERE workspace_path = ?",
      )
      .get(workspacePath);
    if (!row) return {};
    try {
      return parseWorkspaceFilesSettings({
        workspacePath,
        exclude: JSON.parse(String(row.exclude_json)),
      }).exclude;
    } catch {
      return {};
    }
  }
  function saveWorkspaceFiles(
    context: StoreContext,
    workspacePath: string,
    exclude: Record<string, boolean>,
  ): Mutation<WorkspaceFilesSettings> {
    const previous = replayOperation<WorkspaceFilesSettings>(context);
    if (previous) return { response: previous };
    return transaction(() => {
      database
        .prepare(
          "INSERT INTO workspace_files_settings(workspace_path, exclude_json) VALUES (?, ?) ON CONFLICT(workspace_path) DO UPDATE SET exclude_json = excluded.exclude_json",
        )
        .run(workspacePath, JSON.stringify(exclude));
      const response = succeeded({ workspacePath, exclude });
      saveOperation(context, response);
      return { response, changed: true };
    });
  }
  function repositoryGitAccount(rootPath: string): string {
    const row = database
      .prepare(
        "SELECT github_account FROM repository_git_settings WHERE root_path = ?",
      )
      .get(rootPath) as { github_account: string } | undefined;
    return row?.github_account ?? "";
  }

  function repositoryGitAutoAccount(rootPath: string): string {
    const row = database
      .prepare(
        "SELECT account FROM repository_github_auto_accounts WHERE root_path = ?",
      )
      .get(rootPath) as { account: string } | undefined;
    return row?.account ?? "";
  }

  function saveRepositoryGitAutoAccount(
    rootPath: string,
    account: string,
  ): void {
    if (account)
      database
        .prepare(
          "INSERT INTO repository_github_auto_accounts(root_path, account) VALUES (?, ?) ON CONFLICT(root_path) DO UPDATE SET account = excluded.account",
        )
        .run(rootPath, account);
    else
      database
        .prepare(
          "DELETE FROM repository_github_auto_accounts WHERE root_path = ?",
        )
        .run(rootPath);
  }

  function saveRepositoryGitSettings(
    context: StoreContext,
    rootPath: string,
    values: { setupCommand?: string; githubAccount?: string },
  ): Mutation<ResultByMethod["repository.git.set"]> {
    const previous =
      replayOperation<ResultByMethod["repository.git.set"]>(context);
    if (previous) return { response: previous };
    return transaction(() => {
      if (values.setupCommand !== undefined)
        saveWorktreeSetupCommand(rootPath, values.setupCommand);
      if (values.githubAccount !== undefined)
        database
          .prepare(
            "INSERT INTO repository_git_settings(root_path, github_account) VALUES (?, ?) ON CONFLICT(root_path) DO UPDATE SET github_account = excluded.github_account",
          )
          .run(rootPath, values.githubAccount);
      const response = succeeded({
        setupCommand: worktreeSetupCommand(rootPath),
        githubAccount: repositoryGitAccount(rootPath),
      });
      saveOperation(context, response);
      return { response, changed: true };
    });
  }
  function cliOrder(): string[] {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = ?")
      .get("cliOrder") as { value: string } | undefined;
    return row ? JSON.parse(row.value) : [];
  }

  function saveCliOrder(order: string[]): void {
    database
      .prepare(
        "INSERT INTO terminal_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run("cliOrder", JSON.stringify(order));
  }

  function cliHidden(id: string): boolean {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = ?")
      .get(`cliHidden:${id}`) as { value: string } | undefined;
    return row?.value === "true";
  }
  function saveCliHidden(id: string, hidden: boolean): void {
    database
      .prepare(
        "INSERT INTO terminal_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(`cliHidden:${id}`, String(hidden));
  }

  function cliStartupArguments(id: string): string {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = ?")
      .get(`cliArguments:${id}`) as { value: string } | undefined;
    return row?.value ?? "";
  }

  function saveCliStartupArguments(id: string, value: string): void {
    database
      .prepare(
        "INSERT INTO terminal_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(`cliArguments:${id}`, value);
  }

  function cliUsageMappings(id: string): UsageMappingRule[] {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = ?")
      .get(`cliUsageMappings:${id}`) as { value: string } | undefined;
    if (!row) return [];
    try {
      return parseUsageMappingRules(JSON.parse(row.value));
    } catch {
      return [];
    }
  }

  function setCliUsageMappings(
    id: string,
    mappings: UsageMappingRule[],
  ): UsageMappingRule[] {
    const normalized = parseUsageMappingRules(mappings);
    const key = `cliUsageMappings:${id}`;
    if (normalized.length === 0)
      database.prepare("DELETE FROM terminal_settings WHERE key = ?").run(key);
    else
      database
        .prepare(
          "INSERT INTO terminal_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .run(key, JSON.stringify(normalized));
    return normalized;
  }

  function cliUsageGroups(id: string): CliUsagePool[] {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = ?")
      .get(`cliUsageGroups:${id}`) as { value: string } | undefined;
    if (!row) return [];
    try {
      return normalizeUsageGroups(JSON.parse(row.value));
    } catch {
      return [];
    }
  }

  function setCliUsageGroups(id: string, pools: CliUsagePool[]): void {
    const key = `cliUsageGroups:${id}`;
    const normalized = normalizeUsageGroups(pools);
    if (normalized.length === 0)
      database.prepare("DELETE FROM terminal_settings WHERE key = ?").run(key);
    else
      database
        .prepare(
          "INSERT INTO terminal_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .run(key, JSON.stringify(normalized));
  }

  /** A deleted definition is no longer the CLI that the launcher selects. */
  function forgetLastUsedCli(): void {
    database
      .prepare("DELETE FROM terminal_settings WHERE key = 'lastUsedCli'")
      .run();
  }
  function lastUsedCli(): string | undefined {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = 'lastUsedCli'")
      .get() as { value: string } | undefined;
    return row?.value;
  }

  function setLastUsedCli(id: string): void {
    const opened = openedClis();
    if (!opened.includes(id)) {
      database
        .prepare(
          "INSERT INTO terminal_settings (key, value) VALUES ('openedClis', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .run(JSON.stringify([...opened, id]));
    }
    database
      .prepare(
        "INSERT INTO terminal_settings (key, value) VALUES ('lastUsedCli', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(id);
  }

  function openedClis(): string[] {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = 'openedClis'")
      .get() as { value: string } | undefined;
    // Preserve the CLI known to have been opened before this setting existed.
    const previous = lastUsedCli();
    return [
      ...new Set([
        ...(row ? JSON.parse(row.value) : []),
        ...(previous ? [previous] : []),
      ]),
    ];
  }
  function defaultTerminalShell(): string | undefined {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = 'defaultShell'")
      .get() as { value: string } | undefined;
    return row?.value;
  }

  function setDefaultTerminalShell(shell: string): void {
    database
      .prepare(
        "INSERT INTO terminal_settings (key, value) VALUES ('defaultShell', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(shell);
  }
  return {
    ...worktreePorts(database),
    browserPreviewConfig(): string | undefined {
      const row = database
        .prepare(
          "SELECT value FROM host_settings WHERE key = 'browserPreview.config'",
        )
        .get();
      return row ? Buffer.from(row.value as Uint8Array).toString() : undefined;
    },
    saveBrowserPreviewConfig(config: string) {
      database
        .prepare(
          "INSERT INTO host_settings(key, value) VALUES ('browserPreview.config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        )
        .run(Buffer.from(config));
    },
    worktreeRemoveCommand,
    workspaceCommands,
    saveWorkspaceCommands,
    workspaceFiles,
    saveWorkspaceFiles,
    updateChannel,
    setUpdateChannel,
    savedReleaseChannels,
    releaseGeneration,
    acceptReleaseGeneration,
    listeningPort,
    saveListeningPort,
    customHostName,
    saveCustomHostName,
    relayCredentials,
    saveRelayCredentials,
    worktreeCreation,
    saveWorktreeCreation,
    worktreeSetupCommand,
    saveWorktreeSetupCommand,
    repositoryGitAccount,
    repositoryGitAutoAccount,
    saveRepositoryGitAutoAccount,
    saveRepositoryGitSettings,
    cliOrder,
    saveCliOrder,
    cliHidden,
    saveCliHidden,
    cliStartupArguments,
    saveCliStartupArguments,
    cliUsageMappings,
    setCliUsageMappings,
    cliUsageGroups,
    setCliUsageGroups,
    forgetLastUsedCli,
    lastUsedCli,
    setLastUsedCli,
    openedClis,
    defaultTerminalShell,
    setDefaultTerminalShell,
  };
}
