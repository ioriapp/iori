import * as v from "valibot";
import type { FoldersSuggestionsResult } from "./cli.ts";
import {
  decoded,
  schema,
  pathSchema,
  identifier,
  integer,
  nonNulText,
} from "./primitives.ts";
import {
  publicKey,
  relayUrl,
  displayName,
  socketAddressArray,
  inviteSchema,
} from "./invite.ts";
import {
  record,
  string,
  fail,
  nonEmptyString,
  boolean,
  hostPath,
  nonNegativeInteger,
  readableItems,
} from "./primitives.ts";
import {
  updateChannel,
  type UpdateChannel,
  releaseVersion,
} from "./maintenance.ts";
import { webUiSummary } from "./webui.ts";
export type WorktreeCreation = {
  state: "pending" | "created" | "failed";
  path?: string;
  branch?: string;
  error?: "name_conflict" | "invalid_name" | "git_failed";
};

const nonBlank = v.pipe(
  v.string(),
  v.check((value) => value.trim().length > 0),
);
const workspaceCommand = v.object({
  id: v.pipe(v.string(), v.nonEmpty()),
  name: nonBlank,
  command: nonBlank,
});
export const workspaceCommands = v.pipe(
  v.array(workspaceCommand),
  v.check(
    (commands) =>
      new Set(commands.map(({ id }) => id)).size === commands.length,
  ),
);
const workspaceCommandsSettings = v.object({
  workspacePath: decoded((value) => hostPath(value, "workspacePath")),
  isGit: v.boolean(),
  commands: workspaceCommands,
  setupCommand: v.string(),
  removeCommand: v.string(),
});
export type WorkspaceCommand = v.InferOutput<typeof workspaceCommand>;
export type WorkspaceCommandsSettings = v.InferOutput<
  typeof workspaceCommandsSettings
>;
export const parseWorkspaceCommandsSettings = schema(
  workspaceCommandsSettings,
).parse;
export const DEFAULT_FILES_EXCLUDE = [
  "**/.git",
  "**/.svn",
  "**/.hg",
  "**/.jj",
  "**/.DS_Store",
  "**/Thumbs.db",
] as const;
export const FILES_EXCLUDE_MAX_ENTRIES = 200;
export const FILES_EXCLUDE_MAX_PATTERN_LENGTH = 512;
const defaultFilesExclude = new Set<string>(DEFAULT_FILES_EXCLUDE);

export function normalizeFileExcludePattern(pattern: string): string {
  return pattern.trim().replaceAll("\\", "/");
}

export function isValidFileExcludePattern(pattern: string): boolean {
  const normalized = normalizeFileExcludePattern(pattern);
  return (
    normalized.length > 0 &&
    normalized.length <= FILES_EXCLUDE_MAX_PATTERN_LENGTH &&
    !normalized.includes("\0") &&
    !normalized.includes("\r") &&
    !normalized.includes("\n") &&
    !normalized.startsWith("!")
  );
}

export function resolveEffectiveFilesExclude(
  exclude: Readonly<Record<string, boolean>>,
): string[] {
  return [
    ...DEFAULT_FILES_EXCLUDE.filter(
      (pattern) =>
        !Object.hasOwn(exclude, pattern) || exclude[pattern] !== false,
    ),
    ...Object.entries(exclude)
      .filter(
        ([pattern, enabled]) =>
          enabled === true && !defaultFilesExclude.has(pattern),
      )
      .map(([pattern]) => pattern),
  ];
}

export function buildFilesExcludeOverrides(
  activePatterns: readonly string[],
): Record<string, boolean> {
  const active = new Set(
    activePatterns
      .map(normalizeFileExcludePattern)
      .filter(isValidFileExcludePattern),
  );
  return Object.fromEntries([
    ...DEFAULT_FILES_EXCLUDE.filter((pattern) => !active.has(pattern)).map(
      (pattern) => [pattern, false] as const,
    ),
    ...[...active]
      .filter((pattern) => !defaultFilesExclude.has(pattern))
      .map((pattern) => [pattern, true] as const),
  ]);
}

export const workspaceFilesExclude = decoded(
  (value): Record<string, boolean> => {
    const entries = Object.entries(record(value));
    if (entries.length > FILES_EXCLUDE_MAX_ENTRIES) {
      return fail("Too many file exclude patterns");
    }
    return Object.fromEntries(
      entries.map(([pattern, enabled]) => {
        if (
          pattern !== normalizeFileExcludePattern(pattern) ||
          !isValidFileExcludePattern(pattern)
        ) {
          return fail("Invalid file exclude pattern");
        }
        return [pattern, boolean(enabled, "exclude")];
      }),
    );
  },
);
const workspaceFilesSettings = v.object({
  workspacePath: decoded((value) => hostPath(value, "workspacePath")),
  exclude: workspaceFilesExclude,
});
export type WorkspaceFilesSettings = v.InferOutput<
  typeof workspaceFilesSettings
>;
export const parseWorkspaceFilesSettings = schema(workspaceFilesSettings).parse;

const commandFailure = schema(
  v.object({
    exitCode: v.optional(v.pipe(v.number(), v.integer())),
    output: v.optional(v.string()),
  }),
);
function optionalPort(value: unknown) {
  if (value === undefined) return {};
  if (!isPortForwardPort(value)) return fail("Invalid port");
  return { port: value };
}

const removalChanges = v.object({
  files: integer(0),
  added: integer(0),
  removed: integer(0),
  paths: v.optional(v.array(nonNulText)),
  morePaths: v.optional(integer(1)),
});
const parseRemovalChanges = schema(removalChanges).parse;

export interface WorktreeRemovalItem {
  removeCommand?: string;
  path: string;
  branch?: string;
  changes: v.InferOutput<typeof removalChanges>;
  commits?: number;
  detachedCommits?: number;
  rebasingBranch?: string;
  target?: string;
  merged: boolean;
  /** The branch goes with the worktree without asking: merged or no commits. */
  deleteBranch: boolean;
  /** Stopped with the worktree; the confirmation does not list them. */
  terminals: {
    id: string;
    title: string;
    open: false | "cli" | "terminal" | "team-child";
  }[];
  children: {
    id: string;
    title: string;
    path?: string;
    remove: boolean;
    open: boolean;
  }[];
  worktrees: WorktreeRemovalItem[];
  /** Work stopped by this item, including its child worktrees. */
  working?: WorktreeRemovalWorking[];
}
/** A CLI or team child whose work the deletion stops. */
export interface WorktreeRemovalWorking {
  id: string;
  name: string;
  state: "running" | "approval" | "question";
}
export interface WorktreeRemovalPreview {
  fetchFailed?: boolean;
  id: string;
  items: WorktreeRemovalItem[];
  /** Work that stops with the deletion, in the order the dialog shows it. */
  working?: WorktreeRemovalWorking[];
}
export interface WorktreeRemovalOutcome {
  removeCommandFailed?: { exitCode?: number; output?: string };
  path: string;
  removed: boolean;
  error?: string;
  /** Git refused because the worktree is locked; `reason` is the lock's own text. */
  locked?: { reason?: string };
  /** CLIs, Terminals or children were stopped before the failure. */
  stopped?: boolean;
  /** Git's own message for a failure that is not a lock. */
  gitOutput?: string;
  /** The worktree is gone but its branch could not be deleted. */
  branchRemains?: boolean;
}
export interface WorktreeRemovalResult {
  outcomes: WorktreeRemovalOutcome[];
  preview?: WorktreeRemovalPreview;
}

export type RelaySettings = v.InferOutput<typeof relaySettings>;

export interface Device {
  publicKey: string;
  name: string;
  registeredAt: number;
}

export interface HostInfo {
  /** Omitted by older Hosts, which use the stable channel. */
  updateChannel?: UpdateChannel;
  coLocatedWebUi?: v.InferOutput<typeof webUiSummary>;
  pushNotifications?: true;
  connectionScope?: "loopback" | "network";
  relay?: RelaySettings;
  publicKey: string;
  hostName: string;
  defaultHostName?: string;
  customHostName?: string;
  /** OS name for display, such as "Linux" or "Windows". */
  os?: string;
  addresses: string[];
  version?: string;
  instanceId?: string;
  terminalDaemonCanContinue?: boolean;
  maintenanceAvailable?: boolean;
  /** The Host accepts port-forwarding streams to its loopback ports. */
  portForwardingAvailable?: boolean;
  browserPreviewAvailable?: boolean;
}

/** The first frame of a port-forwarding bi-stream. */
export interface PortForwardRequest {
  kind: "port-forward";
  port: number;
}

/** The Host's answer before raw tunneled bytes or the stream's end. */
export type PortForwardResponse = { ok: true } | { ok: false; error: string };

export const parseFoldersSuggestionsResult: (
  value: unknown,
) => FoldersSuggestionsResult = schema(
  v.object({
    folders: v.array(
      v.object({
        path: pathSchema,
        name: identifier,
        updatedAt: v.pipe(v.number(), v.finite()),
        cliIds: v.array(identifier),
        inSidebar: v.optional(v.boolean()),
      }),
    ),
  }),
).parse;

export interface FolderEntry {
  name: string;
  path: string;
}

export type ForgeMapping = v.InferOutput<typeof forgeMapping>;

export interface GitHubAccounts {
  available: boolean;
  accounts: { login: string; active: boolean; verified: boolean }[];
}

export interface RepositoryGitSettings {
  mainPath: string;
  setupCommand: string;
  githubAccount: string;
  githubAutoAccount: string;
  remotes: {
    name: string;
    url: string;
    remoteHost?: string;
    webUrl?: string;
    forge?: { id: string; label: string };
    detecting: boolean;
    mapping?: string;
    sharedRepositories: string[];
  }[];
}

export interface ForgeStatus {
  pullRequest?: {
    number: number;
    state: "open" | "draft" | "merged" | "closed";
    url: string;
  };
  /** `other`: only states iori does not know; `word` is the Forge's word. */
  checks?: {
    state: "passed" | "failed" | "running" | "cancelled" | "other";
    url: string;
    word?: string;
  };
}

export interface Worktree {
  port?: number;
  path: string;
  branch?: string;
  /** Unix milliseconds, when the worktree's creation time is available. */
  createdAt?: number;
  detached: boolean;
  primary: boolean;
  merged?: boolean;
  /** The Host is deleting this worktree. */
  removing?: boolean;
}

export interface FolderHistoryItem {
  port?: number;
  path: string;
  workspacePath: string;
  kind: "folder" | "git";
  openedAt: number;
  inSidebar: boolean;
  sidebarPosition?: number;
  worktrees?: Worktree[];
}

const relaySettings = v.object({
  url: decoded(relayUrl),
  token: v.optional(v.pipe(v.string(), v.regex(/^[\x21-\x7e]+$/u))),
});
const parseRelaySettings = schema(relaySettings).parse;

export function optionalRelay(input: Record<string, unknown>): {
  relay?: RelaySettings;
} {
  return input.relay == null ? {} : { relay: parseRelaySettings(input.relay) };
}

export function parseDevice(value: unknown): Device {
  const input = record(value);
  return {
    publicKey: publicKey(input.publicKey, "publicKey"),
    name: displayName(input.name, "name"),
    registeredAt: nonNegativeInteger(input.registeredAt, "registeredAt"),
  };
}

// The OS name is display-only; a value that cannot be shown is dropped.
function optionalOs(value: unknown): { os?: string } {
  if (value === undefined) return {};
  try {
    return { os: displayName(value, "os") };
  } catch {
    return {};
  }
}

function hostNameFields(input: Record<string, unknown>) {
  return {
    hostName: displayName(input.hostName, "hostName"),
    ...(input.customHostName === undefined
      ? {}
      : {
          customHostName: displayName(input.customHostName, "customHostName"),
        }),
  };
}

export function parseHostNameSettings(value: unknown) {
  const input = record(value);
  return {
    ...hostNameFields(input),
    defaultHostName: displayName(input.defaultHostName, "defaultHostName"),
  };
}

export function hostUpdateChannel(
  host: Pick<HostInfo, "updateChannel">,
): UpdateChannel {
  return host.updateChannel ?? "stable";
}

export function parseHostInfo(value: unknown): HostInfo {
  const input = record(value);
  return {
    ...(input.updateChannel === undefined
      ? {}
      : {
          updateChannel: schema(updateChannel).parse(input.updateChannel),
        }),
    ...(input.coLocatedWebUi === undefined
      ? {}
      : {
          coLocatedWebUi: schema(webUiSummary).parse(input.coLocatedWebUi),
        }),
    ...(input.pushNotifications === true ? { pushNotifications: true } : {}),
    ...(input.connectionScope === "loopback" ||
    input.connectionScope === "network"
      ? { connectionScope: input.connectionScope }
      : {}),
    ...optionalRelay(input),
    publicKey: publicKey(input.publicKey, "publicKey"),
    ...hostNameFields(input),
    ...(input.defaultHostName === undefined
      ? {}
      : {
          defaultHostName: displayName(
            input.defaultHostName,
            "defaultHostName",
          ),
        }),
    ...optionalOs(input.os),
    ...(input.version === undefined
      ? {}
      : { version: releaseVersion(input.version) }),
    ...(input.instanceId === undefined
      ? {}
      : { instanceId: nonEmptyString(input.instanceId, "instanceId") }),
    ...(input.terminalDaemonCanContinue === undefined
      ? {}
      : {
          terminalDaemonCanContinue: boolean(
            input.terminalDaemonCanContinue,
            "terminalDaemonCanContinue",
          ),
        }),
    ...(input.maintenanceAvailable === undefined
      ? {}
      : {
          maintenanceAvailable: boolean(
            input.maintenanceAvailable,
            "maintenanceAvailable",
          ),
        }),
    ...(input.portForwardingAvailable === undefined
      ? {}
      : {
          portForwardingAvailable: boolean(
            input.portForwardingAvailable,
            "portForwardingAvailable",
          ),
        }),
    ...(typeof input.browserPreviewAvailable === "boolean"
      ? { browserPreviewAvailable: input.browserPreviewAvailable }
      : {}),
    addresses: socketAddressArray(input.addresses, "addresses"),
  };
}

export const PORT_FORWARD_MAX_PORT = 65_535;

export function isPortForwardFrame(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>).kind === "port-forward"
  );
}

export function isPortForwardPort(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= PORT_FORWARD_MAX_PORT
  );
}

export function parsePortForwardRequest(value: unknown): PortForwardRequest {
  const input = record(value);
  if (input.kind !== "port-forward") return fail("kind must be port-forward");
  if (!isPortForwardPort(input.port)) {
    return fail(`port must be an integer from 1 to ${PORT_FORWARD_MAX_PORT}`);
  }
  return { kind: "port-forward", port: input.port };
}

export function parsePortForwardResponse(value: unknown): PortForwardResponse {
  const input = record(value);
  if (input.ok === true) return { ok: true };
  if (input.ok !== false) return fail("invalid port forwarding response");
  return { ok: false, error: nonEmptyString(input.error, "error") };
}

function parseFolderEntry(value: unknown): FolderEntry {
  const input = record(value);
  return {
    name: nonEmptyString(input.name, "name"),
    path: hostPath(input.path, "path"),
  };
}

export function forgeRemoteHost(value: unknown): string {
  return nonEmptyString(
    nonEmptyString(value, "remoteHost").trim(),
    "remoteHost",
  ).toLowerCase();
}
function forgeWebUrl(value: unknown): string {
  const text = nonEmptyString(value, "webUrl").trim();
  try {
    const url = new URL(text);
    // Only the origin is used, so credentials and paths are never stored.
    if (url.protocol === "http:" || url.protocol === "https:")
      return url.origin;
  } catch {
    /* Report the URL input, without testing connectivity. */
  }
  return fail("webUrl must be an http or https URL");
}
export const forgeMapping = v.object({
  remoteHost: decoded(forgeRemoteHost),
  webUrl: decoded(forgeWebUrl),
});
export const parseForgeMapping = schema(forgeMapping).parse;
export function parseGitHubAccounts(value: unknown): GitHubAccounts {
  const input = record(value);
  if (!Array.isArray(input.accounts)) return fail("Invalid GitHub accounts");
  return {
    available: boolean(input.available, "available"),
    accounts: input.accounts.map((value) => {
      const account = record(value);
      return {
        login: nonEmptyString(account.login, "login"),
        active: boolean(account.active, "active"),
        verified: boolean(account.verified, "verified"),
      };
    }),
  };
}
export function parseRepositoryGitValues(value: unknown) {
  const input = record(value);
  return {
    setupCommand: string(input.setupCommand, "setupCommand"),
    githubAccount: string(input.githubAccount, "githubAccount"),
  };
}
export function parseRepositoryGitSettings(
  value: unknown,
): RepositoryGitSettings {
  const input = record(value);
  if (!Array.isArray(input.remotes)) return fail("Invalid repository settings");
  return {
    mainPath: hostPath(input.mainPath, "mainPath"),
    ...parseRepositoryGitValues(input),
    githubAutoAccount: string(input.githubAutoAccount, "githubAutoAccount"),
    remotes: input.remotes.map((value) => {
      const remote = record(value);
      if (!Array.isArray(remote.sharedRepositories))
        return fail("Invalid repositories");
      return {
        name: nonEmptyString(remote.name, "name"),
        url: string(remote.url, "url"),
        ...(remote.remoteHost === undefined
          ? {}
          : { remoteHost: forgeRemoteHost(remote.remoteHost) }),
        ...(remote.webUrl === undefined
          ? {}
          : { webUrl: forgeWebUrl(remote.webUrl) }),
        ...(remote.forge === undefined
          ? {}
          : {
              forge: {
                id: nonEmptyString(record(remote.forge).id, "id"),
                label: nonEmptyString(record(remote.forge).label, "label"),
              },
            }),
        detecting: boolean(remote.detecting, "detecting"),
        ...(remote.mapping === undefined
          ? {}
          : { mapping: forgeWebUrl(remote.mapping) }),
        sharedRepositories: remote.sharedRepositories.map((path) =>
          hostPath(path, "path"),
        ),
      };
    }),
  };
}

export function parseForgeStatus(value: unknown): ForgeStatus {
  const input = record(value);
  const result: ForgeStatus = {};
  if (input.pullRequest !== undefined) {
    const pull = record(input.pullRequest);
    if (!["open", "draft", "merged", "closed"].includes(String(pull.state)))
      return fail("Invalid PR state");
    result.pullRequest = {
      number: nonNegativeInteger(pull.number, "number"),
      state: pull.state as NonNullable<ForgeStatus["pullRequest"]>["state"],
      url: nonEmptyString(pull.url, "url"),
    };
  }
  if (input.checks !== undefined) {
    const checks = record(input.checks);
    if (
      !["passed", "failed", "running", "other"].includes(String(checks.state))
    )
      return fail("Invalid checks state");
    result.checks = {
      state: checks.state as NonNullable<ForgeStatus["checks"]>["state"],
      url: nonEmptyString(checks.url, "url"),
      ...(checks.word === undefined
        ? {}
        : { word: string(checks.word, "word") }),
    };
  }
  return result;
}

export function parseWorktree(value: unknown): Worktree {
  const input = record(value);
  if (typeof input.detached !== "boolean")
    return fail("detached must be a boolean");
  if (typeof input.primary !== "boolean")
    return fail("primary must be a boolean");
  const branch = input.branch;
  return {
    path: hostPath(input.path, "path"),
    ...(branch === undefined
      ? {}
      : { branch: nonEmptyString(branch, "branch") }),
    ...optionalPort(input.port),
    ...(typeof input.createdAt === "number" &&
    Number.isInteger(input.createdAt) &&
    input.createdAt > 0
      ? { createdAt: input.createdAt }
      : {}),
    detached: input.detached,
    primary: input.primary,
    ...(input.merged === undefined
      ? {}
      : { merged: boolean(input.merged, "merged") }),
    ...(input.removing === undefined
      ? {}
      : { removing: boolean(input.removing, "removing") }),
  };
}

const removalWork = schema(
  v.object({
    working: v.optional(
      v.array(
        v.object({
          id: v.string(),
          name: v.string(),
          state: v.picklist(["running", "approval", "question"]),
        }),
      ),
    ),
  }),
);

function parseRemovalItem(value: unknown): WorktreeRemovalItem {
  const input = record(value);
  if (
    !Array.isArray(input.terminals) ||
    !Array.isArray(input.children) ||
    !Array.isArray(input.worktrees)
  )
    return fail("Invalid worktree removal details");
  return {
    path: hostPath(input.path, "path"),
    ...(input.branch === undefined
      ? {}
      : { branch: string(input.branch, "branch") }),
    ...(input.commits === undefined
      ? {}
      : { commits: nonNegativeInteger(input.commits, "commits") }),
    ...(typeof input.detachedCommits === "number" &&
    Number.isInteger(input.detachedCommits) &&
    input.detachedCommits > 0
      ? { detachedCommits: input.detachedCommits }
      : {}),
    ...(input.rebasingBranch === undefined
      ? {}
      : { rebasingBranch: string(input.rebasingBranch, "rebasingBranch") }),
    ...(input.target === undefined
      ? {}
      : { target: string(input.target, "target") }),
    changes: parseRemovalChanges(input.changes),
    merged: boolean(input.merged, "merged"),
    ...(input.removeCommand === undefined
      ? {}
      : { removeCommand: string(input.removeCommand, "removeCommand") }),
    deleteBranch: boolean(input.deleteBranch, "deleteBranch"),
    terminals: input.terminals.map((value) => {
      const item = record(value);
      if (
        item.open !== false &&
        item.open !== "cli" &&
        item.open !== "terminal" &&
        item.open !== "team-child"
      )
        return fail("Invalid worktree removal process activity");
      return {
        id: string(item.id, "id"),
        title: string(item.title, "title"),
        open: item.open,
      };
    }),
    children: input.children.map((value) => {
      const item = record(value);
      return {
        id: string(item.id, "id"),
        title: string(item.title, "title"),
        ...(item.path === undefined
          ? {}
          : { path: hostPath(item.path, "path") }),
        remove: boolean(item.remove, "remove"),
        open: boolean(item.open, "open"),
      };
    }),
    worktrees: input.worktrees.map(parseRemovalItem),
    ...removalWork.parse(input),
  };
}
export function parseRemovalPreview(value: unknown): WorktreeRemovalPreview {
  const input = record(value);
  if (!Array.isArray(input.items)) return fail("items must be an array");
  return {
    id: string(input.id, "id"),
    items: input.items.map(parseRemovalItem),
    ...removalWork.parse(input),
    ...(input.fetchFailed === undefined
      ? {}
      : { fetchFailed: boolean(input.fetchFailed, "fetchFailed") }),
  };
}
export function parseRemovalResult(value: unknown): WorktreeRemovalResult {
  const input = record(value);
  if (!Array.isArray(input.outcomes)) return fail("outcomes must be an array");
  return {
    ...(input.preview === undefined
      ? {}
      : { preview: parseRemovalPreview(input.preview) }),
    outcomes: input.outcomes.map((value) => {
      const item = record(value);
      return {
        path: hostPath(item.path, "path"),
        ...(item.removeCommandFailed === undefined
          ? {}
          : {
              removeCommandFailed: commandFailure.parse(
                item.removeCommandFailed,
              ),
            }),
        removed: boolean(item.removed, "removed"),
        ...(item.error === undefined
          ? {}
          : { error: string(item.error, "error") }),
        ...(item.locked === undefined
          ? {}
          : {
              locked: (() => {
                const locked = record(item.locked);
                return locked.reason === undefined
                  ? {}
                  : { reason: string(locked.reason, "reason") };
              })(),
            }),
        ...(item.stopped === undefined
          ? {}
          : { stopped: boolean(item.stopped, "stopped") }),
        ...(item.gitOutput === undefined
          ? {}
          : { gitOutput: string(item.gitOutput, "gitOutput") }),
        ...(item.branchRemains === undefined
          ? {}
          : { branchRemains: boolean(item.branchRemains, "branchRemains") }),
      };
    }),
  };
}

export function parseFolderHistoryItem(value: unknown): FolderHistoryItem {
  const input = record(value);
  if (input.kind !== "folder" && input.kind !== "git") {
    return fail("unsupported folder kind");
  }
  if (typeof input.inSidebar !== "boolean") {
    return fail("inSidebar must be a boolean");
  }
  const worktrees = input.worktrees;
  if (worktrees !== undefined && !Array.isArray(worktrees)) {
    return fail("worktrees must be an array");
  }
  return {
    path: hostPath(input.path, "path"),
    workspacePath: hostPath(input.workspacePath, "workspacePath"),
    ...optionalPort(input.port),
    kind: input.kind,
    openedAt: nonNegativeInteger(input.openedAt, "openedAt"),
    inSidebar: input.inSidebar,
    ...(input.sidebarPosition === undefined
      ? {}
      : {
          sidebarPosition: nonNegativeInteger(
            input.sidebarPosition,
            "sidebarPosition",
          ),
        }),
    ...(worktrees === undefined
      ? {}
      : { worktrees: worktrees.map(parseWorktree) }),
  };
}

export function parsePairResult(value: unknown) {
  const input = record(value);
  return {
    device: parseDevice(input.device),
    host: parseHostInfo(input.host),
  };
}

export function parseDevicesListResult(value: unknown) {
  const input = record(value);
  if (!Array.isArray(input.devices)) return fail("devices must be an array");
  return {
    devices: readableItems(parseDevice, input.devices),
    currentDevicePublicKey: publicKey(
      input.currentDevicePublicKey,
      "currentDevicePublicKey",
    ),
  };
}

export function parseInviteCreateResult(value: unknown) {
  const input = record(value);
  return { invite: inviteSchema.parse(input.invite) };
}

export function parseRevokeResult(value: unknown) {
  const input = record(value);
  return { publicKey: publicKey(input.publicKey, "publicKey") };
}

export function parseFoldersBrowseResult(value: unknown) {
  const input = record(value);
  if (!Array.isArray(input.entries)) return fail("entries must be an array");
  return {
    homePath: hostPath(input.homePath, "homePath"),
    ...(input.path === undefined ? {} : { path: hostPath(input.path, "path") }),
    ...(input.parentPath === undefined
      ? {}
      : { parentPath: hostPath(input.parentPath, "parentPath") }),
    entries: input.entries.map(parseFolderEntry),
  };
}

export function isValidFolderName(name: string, windows = false): boolean {
  return (
    name.trim().length > 0 &&
    name.length <= 255 &&
    name !== "." &&
    name !== ".." &&
    !/[/\\\p{Cc}]/u.test(name) &&
    !(
      windows &&
      (/[<>:"|?*]|[. ]$/u.test(name) ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(name))
    )
  );
}

export type FoldersCreateResult = { path: string };
export const parseFoldersCreateResult: (value: unknown) => FoldersCreateResult =
  schema(v.object({ path: pathSchema })).parse;

export const folderHistoryCursor = v.object({
  folder: integer(0),
  worktree: integer(0),
});

export function parseFoldersHistoryResult(value: unknown) {
  const input = record(value);
  if (!Array.isArray(input.folders)) return fail("folders must be an array");
  return {
    folders: input.folders.map(parseFolderHistoryItem),
    ...(input.next === undefined
      ? {}
      : { next: schema(folderHistoryCursor).parse(input.next) }),
    // Hosts without priority reads return the complete history without this flag.
    ...(input.partial === undefined
      ? {}
      : { partial: boolean(input.partial, "partial") }),
  };
}

export function parseFoldersOpenResult(value: unknown) {
  const input = record(value);
  return { folder: parseFolderHistoryItem(input.folder) };
}

export function parseFoldersSidebarRemoveResult(value: unknown) {
  const input = record(value);
  return { path: hostPath(input.path, "path") };
}

export function parseWorktreeCreation(value: unknown): WorktreeCreation {
  const input = record(value);
  const state = input.state;
  if (state !== "pending" && state !== "created" && state !== "failed")
    return fail("invalid creation state");
  const error = input.error;
  if (
    error !== undefined &&
    error !== "name_conflict" &&
    error !== "invalid_name" &&
    error !== "git_failed"
  )
    return fail("invalid creation error");
  return {
    state,
    ...(input.path === undefined ? {} : { path: hostPath(input.path, "path") }),
    ...(input.branch === undefined
      ? {}
      : { branch: string(input.branch, "branch") }),
    ...(error === undefined ? {} : { error }),
  };
}
