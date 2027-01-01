import { homedir } from "node:os";
import { notificationText } from "@iori/protocol";
import type { ShellDefinition } from "../terminal/platform.ts";
import { startupArgumentWords } from "./team-startup-arguments.ts";

const MAX_TITLE_GRAPHEMES = 120;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Console's inherited shell executable title is not a CLI title. */
export function cliTitle(
  title: string,
  fallback: string,
  windows: boolean,
): string {
  const clean = title
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, "")
    .trim()
    // CLI status symbols do not belong in the displayed or stored title.
    .replace(/^[\p{So}\s]+/u, "");
  return !clean ||
    (windows &&
      /(?:^|[\\/:\s])(?:cmd|pwsh|powershell|bash)(?:\.exe)["']?$/iu.test(clean))
    ? fallback
    : clean;
}

function cleanLine(line: string): string {
  return line
    .replace(/\t/gu, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** The first meaningful line of a prompt or session title, safe to store. */
export function textTitle(
  value: string | undefined | null,
): string | undefined {
  if (typeof value !== "string") return undefined;
  for (const rawLine of value.split(/\r\n|\r|\n/u)) {
    let line = cleanLine(notificationText(rawLine));
    if (!line) continue;
    const heading = /^#{1,6}(?:\s+|$)/u.exec(line);
    if (heading) {
      line = line.slice(heading[0].length).trim();
      if (!line) continue;
    }
    const parts = [...graphemes.segment(line)].map(({ segment }) => segment);
    if (parts.length > MAX_TITLE_GRAPHEMES)
      return parts.slice(0, MAX_TITLE_GRAPHEMES - 1).join("") + "…";
    return line;
  }
  return undefined;
}

function comparableTitle(value: string | undefined | null): string {
  return typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f-\u009f]/gu, "")
        .replace(/\s+/gu, " ")
        .trim()
        .toLowerCase()
    : "";
}

function comparablePath(value: string | undefined | null): string {
  const normalized = comparableTitle(value)
    .replace(/\\/gu, "/")
    .replace(/\/+/gu, "/");
  return normalized.length > 1 ? normalized.replace(/\/+$/u, "") : normalized;
}

function basenameOf(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? path : path.slice(index + 1);
}

function folderIdentity(cwd: string | undefined) {
  const path = comparablePath(cwd);
  if (!path) return undefined;
  const base = path === "/" ? "/" : basenameOf(path);
  const home = comparablePath(homedir());
  const tilde =
    home && path === home
      ? "~"
      : home && path.startsWith(home + "/")
        ? "~" + path.slice(home.length)
        : undefined;
  return { path, base, tilde };
}

function isTruncatedFolderBase(value: string, base: string): boolean {
  const stem = value.endsWith("...")
    ? value.slice(0, -3)
    : value.endsWith("…")
      ? value.slice(0, -1)
      : undefined;
  return Boolean(
    stem &&
    stem.length >= 10 &&
    stem.length < base.length &&
    base.startsWith(stem),
  );
}

function isFolderValue(
  value: string,
  folder: NonNullable<ReturnType<typeof folderIdentity>>,
): boolean {
  if (
    value === folder.base ||
    value === folder.path ||
    isTruncatedFolderBase(value, folder.base)
  )
    return true;
  if (value === "~" && folder.tilde === "~") return true;
  const path = comparablePath(value);
  if (folder.tilde && path === folder.tilde) return true;
  if (/^(?:~\/|\/|[a-z]:\/)/u.test(path) && basenameOf(path) === folder.base)
    return true;
  return false;
}

const piStatusPrefix = /^π\s+[-:>!|\u2800-\u28ff\p{So}]\s*(.+)$/u;

function isDecoratedFolderTitle(
  value: string,
  prefixes: readonly (string | undefined)[],
  folder: NonNullable<ReturnType<typeof folderIdentity>>,
): boolean {
  const piMatch = piStatusPrefix.exec(value);
  if (piMatch?.[1] && isFolderValue(piMatch[1].trim(), folder)) return true;
  for (const name of prefixes) {
    const prefix = comparableTitle(name);
    if (!prefix) continue;
    for (const separator of [" -", ":"]) {
      const start = prefix + separator;
      if (!value.startsWith(start)) continue;
      const rest = value.slice(start.length).trim();
      if (rest && isFolderValue(rest, folder)) return true;
    }
  }
  return false;
}

const POSIX_PARSE_SHELL: ShellDefinition = {
  id: "bash",
  label: "Bash",
  executable: "bash",
  args: [],
};
const WINDOWS_PARSE_SHELL: ShellDefinition = {
  id: "cmd",
  label: "Command Prompt",
  executable: "cmd.exe",
  args: [],
};

function parseCommandWords(value: string, windows: boolean): string[] {
  const parsed = startupArgumentWords(
    value,
    windows ? WINDOWS_PARSE_SHELL : POSIX_PARSE_SHELL,
  );
  if (parsed) return parsed.map((word) => word.value).filter(Boolean);
  return value.split(/\s+/u).filter(Boolean);
}

const COMMAND_INTERPRETERS = new Set([
  "node",
  "node.exe",
  "bun",
  "deno",
  "python",
  "python3",
  "sh",
  "bash",
  "zsh",
  "fish",
]);

function commandIdentity(command: string | undefined, windows: boolean) {
  const normalized = comparableTitle(command);
  if (!normalized) return undefined;
  const words = parseCommandWords(normalized, windows);
  const values = new Set([normalized, words.join(" ")]);
  const executables = new Set<string>();
  const addPath = (word: string, target: Set<string>) => {
    const path = comparablePath(word);
    if (!path) return;
    target.add(path);
    const base = basenameOf(path);
    if (base) target.add(base);
  };
  const first = words[0];
  if (first) {
    values.add(first);
    if (first.includes("/") || first.includes("\\"))
      addPath(first, executables);
    else executables.add(first);
    const firstBase = basenameOf(comparablePath(first));
    const script = COMMAND_INTERPRETERS.has(firstBase) ? words[1] : undefined;
    if (script) {
      values.add(script);
      addPath(script, executables);
    }
  }
  for (const word of words.slice(1)) {
    if (word.includes("/") || word.includes("\\")) {
      addPath(word, values);
      addPath(word, executables);
    }
  }
  return { values, executables };
}

function matchesExecutableWord(
  word: string,
  executables: ReadonlySet<string>,
): boolean {
  if (executables.has(word)) return true;
  const path = comparablePath(word);
  if (executables.has(path)) return true;
  return (
    /^(?:~\/|\/|[a-z]:\/)/u.test(path) && executables.has(basenameOf(path))
  );
}

function isCommandFlagOrPath(word: string): boolean {
  return (
    word.startsWith("-") ||
    /^(?:~(?:$|\/)|\/|\.{1,2}\/|[a-z]:[\\/])/iu.test(word)
  );
}

function isLaunchCommandTitle(
  value: string,
  command: NonNullable<ReturnType<typeof commandIdentity>>,
  windows: boolean,
): boolean {
  if (command.values.has(value)) return true;
  const path = comparablePath(value);
  if (command.values.has(path)) return true;
  if (matchesExecutableWord(value, command.executables)) return true;
  const words = parseCommandWords(value, windows);
  const first = words[0];
  if (!first) return false;
  const firstBase = basenameOf(comparablePath(first));
  if (COMMAND_INTERPRETERS.has(firstBase)) {
    return Boolean(
      words[1] && matchesExecutableWord(words[1], command.executables),
    );
  }
  return Boolean(
    matchesExecutableWord(first, command.executables) &&
    words[1] &&
    isCommandFlagOrPath(words[1]),
  );
}

const shellPromptTitle = /^[^\s@]+@[^\s@:]+:\s*(?:~|\/|[a-z]:[\\/]).*$/iu;
const windowsShellTitle =
  /(?:^|[\\/:\s])(?:cmd|pwsh|powershell|bash)(?:\.exe)["']?$/iu;

export interface GenericTitleContext {
  cwd?: string;
  command?: string;
  windows?: boolean;
}

export function isGenericTitle(
  title: string,
  names: readonly (string | undefined)[],
  context: GenericTitleContext = {},
): boolean {
  const value = comparableTitle(title);
  if (!value) return true;
  if (windowsShellTitle.test(value)) return true;
  if (
    names.some((name) => {
      const candidate = comparableTitle(name);
      return Boolean(candidate) && value === candidate;
    })
  )
    return true;
  if (shellPromptTitle.test(value)) return true;
  const folder = folderIdentity(context.cwd);
  if (folder) {
    if (isFolderValue(value, folder)) return true;
    if (isDecoratedFolderTitle(value, ["π", ...names], folder)) return true;
  }
  const windows = context.windows ?? process.platform === "win32";
  const command = commandIdentity(context.command, windows);
  return Boolean(command && isLaunchCommandTitle(value, command, windows));
}

export interface TitleContext {
  fallback: string;
  genericNames?: readonly (string | undefined)[];
  cwd?: string;
  command?: string;
  windows?: boolean;
}

/** OSC 0 / 2 titles from a CLI: meaningful window titles win over guessed ones. */
export function applyOscTitle(
  current: string,
  raw: string,
  context: TitleContext,
): string {
  const windows = context.windows ?? process.platform === "win32";
  const cleaned = cliTitle(raw, context.fallback, windows);
  const names = [context.fallback, ...(context.genericNames ?? [])];
  const generic = { cwd: context.cwd, command: context.command, windows };
  if (!isGenericTitle(cleaned, names, generic)) return cleaned;
  // A generic CLI title never erases a concrete conversation title.
  return isGenericTitle(current, names, generic) ? context.fallback : current;
}

export interface ConversationTitleContext {
  fallback: string;
  genericNames?: readonly (string | undefined)[];
  cwd?: string;
  command?: string;
  windows?: boolean;
}

/** Prompt / session-derived titles only fill the CLI-name placeholder. */
export function conversationTitle(
  current: string,
  candidate: string | undefined | null,
  context: ConversationTitleContext,
): string {
  const currentTitle = current.trim() ? current : context.fallback;
  const names = [context.fallback, ...(context.genericNames ?? [])];
  const generic = {
    cwd: context.cwd,
    command: context.command,
    windows: context.windows,
  };
  const formatted = textTitle(candidate);
  if (!formatted || isGenericTitle(formatted, names, generic))
    return currentTitle;
  return isGenericTitle(currentTitle, names, generic)
    ? formatted
    : currentTitle;
}

function promptField(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const text = (value as Record<string, unknown>).text;
    if (typeof text === "string") return text;
  }
  return undefined;
}

const PROMPT_EVENTS = new Set(["userpromptsubmit", "beforeagentstart"]);

/** The user's own request from a structured CLI hook payload, if present. */
export function userPromptFromHook(
  payload: Record<string, unknown>,
): string | undefined {
  const event =
    payload.hook_event_name ?? payload.hookEventName ?? payload.event;
  if (typeof event !== "string") return undefined;
  if (!PROMPT_EVENTS.has(event.toLowerCase().replace(/[^a-z0-9]/gu, "")))
    return undefined;
  for (const key of [
    "prompt",
    "user_prompt",
    "userPrompt",
    "message",
    "text",
  ]) {
    const text = promptField(payload[key]);
    if (text?.trim()) return text;
  }
  return undefined;
}
