import { parseArgs } from "node:util";
import type { UploadedAttachmentRef } from "../terminal/daemon/command-receiver.ts";
import type { Difficulty } from "@iori/protocol";
import { forgeCommandUsage } from "../forge-commands.ts";

export type { UploadedAttachmentRef };

const commandFooter =
  "Add --json for {ok,data}, or {ok,text} when no structured data is available.";
/** Agents asked to write the setup command learn its conditions from --help. */
export const worktreeSetupHelp = `Command to run after creating a worktree (set per repository in the workspace settings, Git):
iori runs it in the Host's default Terminal shell (PowerShell by default on Windows) before the CLI starts; "Run again" after a failure runs it from the start.
Working directory: the new worktree. Environment variable IORI_ROOT_PATH: the main worktree path ($IORI_ROOT_PATH in bash/zsh, $env:IORI_ROOT_PATH in PowerShell; e.g. pnpm install && cp "$IORI_ROOT_PATH/.env" .).
Exit code 0 starts the CLI in the same tab; otherwise the CLI does not start and the output stays in the tab.`;
/** The commands of a CLI outside a team: only those that read the Forge. */
export const forgeCommandHelp = `${forgeCommandUsage}\n${commandFooter}`;
export const commandHelp = `iori delegate --role NAME --difficulty high|medium|low --title TITLE --worktree new|parent|WORKTREE_NAME (a folder name from git worktree list) [--repo PATH] --body TEXT [--continue TASK_ID] [--skip-candidate] [--plan N]
iori plan show
iori plan goal --body TEXT [--request]
iori plan add --title TITLE [--first | --after N] [--request]
iori plan move N (--first | --after M)
iori plan update N [--state pending|in_progress|done] [--checkpoint TEXT] [--title TITLE]
iori plan cancel N --reason TEXT
iori tasks
iori read [CHILD_ID] [--latest | --all | --list [--before ID] [--instructions] | --after ID | --message ID [--lines A-B] | --attachment ID [--lines A-B]] [--json]
  Parents must specify CHILD_ID. Children can omit it to read their own task.
  --lines accepts one line or an inclusive range. For the latest message as JSON, use --latest --json. Parent read with --json alone keeps the --all format.
iori send CHILD_ID --kind answer|request|revise [--reply-to ID] --body TEXT
  Use --reply-to with --kind answer to identify the question.
iori finish CHILD_ID --decision accept|reject --reason TEXT --worktree keep|remove [--discard] [--skip-remove-command]
  (--discard also deletes uncommitted changes and a child branch with unmerged commits)
iori stop CHILD_ID
iori screen CHILD_ID
iori interrupt CHILD_ID
iori input CHILD_ID (--text TEXT [--enter] | --key KEY)
iori report --body TEXT
iori ask --body TEXT
For delegate, send, report and ask: repeat --attach PATH [--attach-title TITLE] for regular files in the working directory. Links are not allowed.
${forgeCommandUsage}
For body: --file PATH (inside the working directory) or --body - (stdin). ${commandFooter}`;
export const teamInputKeys = [
  "enter",
  "escape",
  "up",
  "down",
  "tab",
  "ctrl-c",
] as const;
export type TeamInputKey = (typeof teamInputKeys)[number];
const readModes = [
  "latest",
  "all",
  "list",
  "after",
  "message",
  "attachment",
] as const;
export type TeamCommand =
  | {
      kind: "delegate";
      attachments?: UploadedAttachmentRef[];
      role: string;
      difficulty: Difficulty;
      title: string;
      body: string;
      worktree: string;
      repo?: string;
      continuation?: string;
      skipCandidate?: boolean;
      plan?: number;
    }
  | { kind: "plan"; action: "show" }
  | { kind: "plan"; action: "goal"; body: string; request: boolean }
  | {
      kind: "plan";
      action: "add";
      title: string;
      first: boolean;
      after?: number;
      request: boolean;
    }
  | {
      kind: "plan";
      action: "move";
      number: number;
      first: boolean;
      after?: number;
    }
  | {
      kind: "plan";
      action: "update";
      number: number;
      state?: "pending" | "in_progress" | "done";
      checkpoint?: string;
      title?: string;
    }
  | { kind: "plan"; action: "cancel"; number: number; reason: string }
  | { kind: "tasks" }
  | {
      kind: "read";
      child?: string;
      mode: "default" | (typeof readModes)[number];
      before?: string;
      after?: string;
      messageId?: string;
      attachmentId?: string;
      instructionsOnly?: boolean;
      lines?: { start: number; end: number };
      /** Absent for older clients that did not transmit --json. */
      jsonRequested?: boolean;
    }
  | { kind: "stop" | "screen" | "interrupt"; child: string }
  | {
      kind: "input";
      child: string;
      text?: string;
      enter?: boolean;
      key?: TeamInputKey;
    }
  | {
      kind: "send";
      attachments?: UploadedAttachmentRef[];
      replyTo?: string;
      child: string;
      type: "answer" | "request" | "revise";
      body: string;
    }
  | {
      kind: "finish";
      child: string;
      decision: "accept" | "reject";
      reason: string;
      worktree: "keep" | "remove";
      discard: boolean;
      skipRemoveCommand?: boolean;
    }
  | {
      kind: "report" | "ask";
      body: string;
      attachments?: UploadedAttachmentRef[];
    };
const fields: Record<string, string[]> = {
  delegate: [
    "role",
    "difficulty",
    "title",
    "body",
    "worktree",
    "repo",
    "continue",
    "skip-candidate",
    "plan",
  ],
  plan: [
    "body",
    "request",
    "title",
    "first",
    "after",
    "state",
    "checkpoint",
    "reason",
  ],
  tasks: [],
  read: [...readModes, "before", "instructions", "lines"],
  stop: [],
  screen: [],
  interrupt: [],
  input: ["text", "enter", "key"],
  send: ["kind", "body", "reply-to"],
  finish: ["decision", "reason", "worktree", "discard", "skip-remove-command"],
  report: ["body"],
  ask: ["body"],
};
const booleanFields = new Set([
  "latest",
  "all",
  "list",
  "instructions",
  "discard",
  "skip-remove-command",
  "request",
  "first",
  "enter",
  "skip-candidate",
]);
/** Whether `iori NAME` is a team command, which only a team conversation can use. */
export function isTeamCommand(name: unknown): boolean {
  return typeof name === "string" && Object.hasOwn(fields, name);
}
function parseLines(value: string) {
  const match = /^([1-9][0-9]*)(?:-([1-9][0-9]*))?$/u.exec(value);
  const start = Number(match?.[1]);
  const end = Number(match?.[2] ?? start);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end)
    throw new Error("Expected --lines N or --lines A-B with 1 <= A <= B.");
  return { start, end };
}

export function parseCommand(
  argv: unknown,
  context: {
    child?: string;
    jsonRequested?: boolean;
    attachments?: UploadedAttachmentRef[];
  } = {},
): TeamCommand {
  if (
    !Array.isArray(argv) ||
    argv.some((v) => typeof v !== "string" || v.includes("\0"))
  )
    throw new Error("Invalid command arguments.");
  const [kind, ...args] = argv as string[];
  if (!kind || !Object.hasOwn(fields, kind)) throw new Error(commandHelp);
  const { child, jsonRequested, attachments } = context;
  const files = attachments?.length ? { attachments } : {};
  const stringOptions = new Set(
    fields[kind]!.filter((name) => !booleanFields.has(name)).map(
      (name) => `--${name}`,
    ),
  );
  const normalizedArgs: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]!;
    const next = args[index + 1];
    if (argument === "--") {
      normalizedArgs.push(...args.slice(index));
      break;
    }
    if (
      kind !== "read" &&
      argument !== "--reply-to" &&
      stringOptions.has(argument) &&
      next !== undefined &&
      next !== "--"
    ) {
      normalizedArgs.push(`${argument}=${next}`);
      index++;
    } else {
      normalizedArgs.push(argument);
    }
  }
  const { values, positionals } = parseArgs({
    args: normalizedArgs,
    allowPositionals: true,
    options: Object.fromEntries(
      fields[kind]!.map((name) => [
        name,
        {
          type: booleanFields.has(name)
            ? ("boolean" as const)
            : ("string" as const),
        },
      ]),
    ),
  });
  const text = (name: string) => {
    const value = values[name];
    if (typeof value !== "string" || !value.trim())
      throw new Error(`Required: --${name}.`);
    return value;
  };
  const oneOf = <T extends string>(name: string, options: readonly T[]): T => {
    const value = text(name);
    if (!options.includes(value as T))
      throw new Error(`--${name}: ${options.join("|")}.`);
    return value as T;
  };
  const number = (value: string, name: string): number => {
    const n = Number(value);
    if (!/^[1-9][0-9]*$/u.test(value) || !Number.isSafeInteger(n))
      throw new Error(`Expected a task number: ${name}.`);
    return n;
  };
  if (kind === "plan") {
    const [action, task] = positionals;
    if (
      positionals.length !==
      (["move", "update", "cancel"].includes(action ?? "") ? 2 : 1)
    )
      throw new Error(commandHelp);
    switch (action) {
      case "show":
        return { kind, action };
      case "goal":
        return {
          kind,
          action,
          body: text("body"),
          request: values.request === true,
        };
      case "add": {
        const first = values.first === true;
        if (first && values.after !== undefined)
          throw new Error("Specify either --first or --after, not both.");
        return {
          kind,
          action,
          title: text("title"),
          first,
          ...(values.after !== undefined
            ? { after: number(text("after"), "after") }
            : {}),
          request: values.request === true,
        };
      }
      case "move": {
        const target = number(task!, "task");
        const first = values.first === true;
        if (first && values.after !== undefined)
          throw new Error("Specify either --first or --after, not both.");
        if (!first && values.after === undefined)
          throw new Error("Required: --first or --after.");
        const after =
          values.after !== undefined
            ? number(text("after"), "after")
            : undefined;
        if (after === target)
          throw new Error("Cannot move a plan task after itself.");
        return {
          kind,
          action,
          number: target,
          first,
          ...(after !== undefined ? { after } : {}),
        };
      }
      case "update":
        return {
          kind,
          action,
          number: number(task!, "task"),
          ...(values.state
            ? {
                state: oneOf("state", [
                  "pending",
                  "in_progress",
                  "done",
                ] as const),
              }
            : {}),
          ...(values.checkpoint !== undefined
            ? { checkpoint: String(values.checkpoint) }
            : {}),
          ...(values.title ? { title: text("title") } : {}),
        };
      case "cancel":
        return {
          kind,
          action,
          number: number(task!, "task"),
          reason: text("reason"),
        };
      default:
        throw new Error(commandHelp);
    }
  }
  if (kind === "read") {
    const target = positionals[0];
    if (
      positionals.length > 1 ||
      (target === undefined ? child === undefined : !target.trim())
    )
      throw new Error("Specify one child ID.");
    if (child !== undefined && target !== undefined && target !== child)
      throw new Error("Children can only read their own task.");
    const selected = readModes.filter((mode) => values[mode] !== undefined);
    if (selected.length > 1) throw new Error("Specify only one read mode.");
    const mode = selected[0] ?? "default";
    if (mode !== "list" && (values.before !== undefined || values.instructions))
      throw new Error("--before and --instructions require --list.");
    if (
      values.lines !== undefined &&
      mode !== "message" &&
      mode !== "attachment"
    )
      throw new Error("--lines requires --message or --attachment.");
    return {
      kind,
      mode,
      ...(target !== undefined ? { child: target } : {}),
      ...(jsonRequested !== undefined ? { jsonRequested } : {}),
      ...(values.before !== undefined ? { before: text("before") } : {}),
      ...(values.instructions ? { instructionsOnly: true } : {}),
      ...(mode === "after" ? { after: text("after") } : {}),
      ...(mode === "message" ? { messageId: text("message") } : {}),
      ...(mode === "attachment" ? { attachmentId: text("attachment") } : {}),
      ...(values.lines !== undefined
        ? { lines: parseLines(text("lines")) }
        : {}),
    };
  }
  const needsChild = [
    "stop",
    "screen",
    "interrupt",
    "send",
    "finish",
    "input",
  ].includes(kind);
  if (positionals.length !== (needsChild ? 1 : 0))
    throw new Error(
      needsChild ? "Specify one child ID." : "Unexpected positional arguments.",
    );
  switch (kind) {
    case "delegate":
      if (values["skip-candidate"] === true && !values.continue)
        throw new Error("--skip-candidate requires --continue.");
      return {
        kind,
        ...files,
        role: text("role"),
        difficulty: oneOf("difficulty", ["high", "medium", "low"]),
        title: text("title"),
        body: text("body"),
        worktree: text("worktree"),
        ...(values.repo !== undefined ? { repo: text("repo") } : {}),
        ...(values.continue ? { continuation: text("continue") } : {}),
        ...(values["skip-candidate"] === true ? { skipCandidate: true } : {}),
        ...(values.plan ? { plan: number(text("plan"), "plan") } : {}),
      };
    case "tasks":
      return { kind };
    case "stop":
    case "screen":
    case "interrupt":
      return { kind, child: positionals[0]! };
    case "input": {
      const hasText = values.text !== undefined;
      const hasKey = values.key !== undefined;
      const enter = values.enter === true;
      if (hasText === hasKey)
        throw new Error("Specify one of --text or --key.");
      if (hasKey) {
        if (enter) throw new Error("--enter cannot be combined with --key.");
        return {
          kind,
          child: positionals[0]!,
          key: oneOf("key", teamInputKeys),
        };
      }
      const value = values.text;
      if (typeof value !== "string" || value.length === 0)
        throw new Error("Required: --text.");
      return {
        kind,
        child: positionals[0]!,
        text: value,
        enter,
      };
    }
    case "send":
      if (values["reply-to"] !== undefined && values.kind !== "answer")
        throw new Error("--reply-to requires --kind answer.");
      return {
        kind,
        ...files,
        ...(values["reply-to"] !== undefined
          ? { replyTo: text("reply-to") }
          : {}),
        child: positionals[0]!,
        type: oneOf("kind", ["answer", "request", "revise"]),
        body: text("body"),
      };
    case "finish":
      return {
        kind,
        child: positionals[0]!,
        decision: oneOf("decision", ["accept", "reject"]),
        reason: text("reason"),
        worktree: oneOf("worktree", ["keep", "remove"]),
        ...(values["skip-remove-command"] ? { skipRemoveCommand: true } : {}),
        discard: values.discard === true,
      };
    case "report":
    case "ask":
      return { kind, body: text("body"), ...files };
    default:
      throw new Error(commandHelp);
  }
}
