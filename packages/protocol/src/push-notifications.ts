import * as v from "valibot";
import { cliNotificationId, notificationText } from "./cli.ts";
import type { CliNotification, CliNotificationTarget } from "./cli.ts";
import type { FolderHistoryItem } from "./host-values.ts";
import type { TerminalSummary } from "./terminal.ts";

const pushSubscription = v.object({
  endpoint: v.pipe(
    v.string(),
    v.maxLength(2048),
    v.check((text) => new URL(text).protocol === "https:"),
  ),
  keys: v.object({
    // Unpadded canonical base64url for an uncompressed P-256 point and a 16-byte secret.
    p256dh: v.pipe(
      v.string(),
      v.regex(/^[A-Za-z0-9_-]{86}[AEIMQUYcgkosw048]$/u),
      v.check(
        (key) =>
          atob(key.replaceAll("-", "+").replaceAll("_", "/")).charCodeAt(0) ===
          4,
      ),
    ),
    auth: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{21}[AQgw]$/u)),
  }),
});
export const pushSettings = v.object({
  language: v.picklist(["ja", "en"]),
  waiting: v.boolean(),
  done: v.boolean(),
  repeatedOutput: v.optional(v.boolean()),
  subscription: v.optional(pushSubscription),
});
export type PushSubscription = v.InferOutput<typeof pushSubscription>;
export type PushNotificationSettings = v.InferOutput<typeof pushSettings>;
export interface PushNotificationPayload extends CliNotification {
  v: 1;
  target: { hostKey: string; terminalId: string };
}

// Based on Orca notification-options.ts; Copyright (c) 2026 Lovecast Inc.
// MIT license: ../../../apps/host/src/cli/ORCA-LICENSE.txt.
// Iterate Unicode characters so a notification never splits a surrogate pair.
export const notificationPreview = (value: string, maximum = 180) => {
  const characters = [...notificationText(value).replace(/\s+/gu, " ").trim()];
  return characters.length > maximum
    ? characters.slice(0, maximum - 1).join("") + "…"
    : characters.join("");
};

export const notificationLabels = {
  ja: {
    Failed: "失敗",
    Done: "完了",
    "Needs input": "入力待ち",
    "Waiting for approval": "承認待ち",
    "Repeated output": "出力の繰り返し",
    "The CLI is repeating the same output.":
      "CLIが同じ内容を繰り返し出力しています。",
  },
  en: {
    Failed: "Failed",
    Done: "Done",
    "Needs input": "Needs input",
    "Waiting for approval": "Waiting for approval",
    "Repeated output": "Repeated output",
    "The CLI is repeating the same output.":
      "The CLI is repeating the same output.",
  },
};

const basename = (path: string) =>
  path
    .replace(/[\\/]+$/, "")
    .split(/[\\/]/)
    .at(-1) || path;

export function cliRepeatedOutputNotificationId(
  target: CliNotificationTarget,
): number {
  // Pair adjacent IDs so the same Terminal's wait/completion ID stays distinct.
  // The reserved IDs 0 and 1 form a separate pair.
  return cliNotificationId(target) ^ 1;
}

export function createCliNotification(
  hostKey: string,
  terminal: TerminalSummary,
  folders: FolderHistoryItem[],
  t: (key: keyof typeof notificationLabels.en) => string,
): CliNotification | undefined {
  const status = terminal.cliStatus;
  if (!terminal.cli || !status) return undefined;
  let kind: keyof typeof notificationLabels.en;
  if (status.state === "active" && status.repeatingSince !== undefined)
    kind = "Repeated output";
  else if (status.state === "done")
    kind = status.outcome === "failure" ? "Failed" : "Done";
  else if (status.state === "waiting")
    kind =
      status.attention?.kind === "question"
        ? "Needs input"
        : "Waiting for approval";
  else return undefined;
  const worktreePath = terminal.worktreePath ?? terminal.cwd;
  const folder = folders.find(
    (folder) =>
      folder.path === worktreePath ||
      folder.worktrees?.some((worktree) => worktree.path === worktreePath),
  );
  const context = [
    folder?.kind === "git" ? basename(folder.workspacePath) : undefined,
    basename(worktreePath),
  ]
    .filter(Boolean)
    .join(" / ");
  const target = { hostKey, terminalId: terminal.id };
  const repeating = kind === "Repeated output";
  return {
    id: repeating
      ? cliRepeatedOutputNotificationId(target)
      : cliNotificationId(target),
    title: `${notificationPreview(context, 80)} - ${notificationPreview(terminal.cli.name, 40)} ${t(kind)}`,
    body: repeating
      ? t("The CLI is repeating the same output.")
      : notificationPreview(
          (status.state === "done"
            ? status.response
            : status.attention?.summary) || terminal.title,
        ),
    target,
  };
}
