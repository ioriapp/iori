import type { CliSession } from "@iori/protocol";
import { join } from "node:path";
import { definitionPath } from "../definition-file.ts";
import { claudeSettingsTarget, writeHooks } from "../definition-hooks.ts";
import { removeOwnHookFile } from "../hook-config.ts";
import {
  cliFailure,
  text,
  toolActivity,
  toolFinished,
  toolInput,
  type CliHooks,
  type HookPayload,
} from "../hooks.ts";

export function grokHome(home: string): string {
  return definitionPath(process.env.GROK_HOME?.trim() || "~/.grok", home);
}
const path = (home: string) => join(grokHome(home), "hooks", "iori.json");

const EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "Notification",
  "Stop",
  "StopFailure",
  "StopCancelled",
  "SessionEnd",
];

function eventName(payload: HookPayload): unknown {
  if (payload.hook_event_name != null) return payload.hook_event_name;
  const name = payload.hookEventName;
  if (typeof name !== "string") return undefined;
  return name.replace(/(?:^|_)([a-z])/gu, (_, letter: string) =>
    letter.toUpperCase(),
  );
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && !!value.trim();
}

function isSubagent(payload: HookPayload): boolean {
  return nonempty(payload.subagentType) || nonempty(payload.subagent_type);
}

export function grokSession(payload: HookPayload): CliSession | undefined {
  if (isSubagent(payload)) return undefined;
  const id = payload.sessionId ?? payload.session_id;
  if (!nonempty(id)) return undefined;
  const file = payload.transcriptPath ?? payload.transcript_path;
  return { id, ...(nonempty(file) ? { file } : {}) };
}

export const hooks: CliHooks = {
  install: (ctx) =>
    writeHooks(
      ctx,
      { ...claudeSettingsTarget(path(ctx.home)), own: {} },
      EVENTS,
    ),
  remove: (ctx) =>
    removeOwnHookFile(path(ctx.home), "json", ctx.id, {}, ctx.writtenPath),
  isSessionStart: (payload) =>
    !isSubagent(payload) && eventName(payload) === "SessionStart",
  normalize(payload, previous, cwd) {
    if (isSubagent(payload)) return undefined;
    const event = eventName(payload);
    const toolId = payload.toolUseId ?? payload.tool_use_id;
    switch (event) {
      case "SessionStart":
        return { state: "idle" };
      case "UserPromptSubmit":
        return { state: "active" };
      case "PreToolUse": {
        const fields = toolInput(payload.toolInput ?? payload.tool_input);
        return toolActivity(
          payload.toolName ?? payload.tool_name,
          {
            command: fields.command ?? fields.cmd,
            path: fields.filePath ?? fields.file_path ?? fields.path,
            search: fields.pattern ?? fields.query,
          },
          cwd,
          toolId,
        );
      }
      case "PostToolUse":
      case "PostToolUseFailure":
        return toolFinished(toolId);
      case "Notification": {
        if (
          (payload.notificationType ?? payload.notification_type) !==
          "permission_prompt"
        )
          return undefined;
        const activity = previous?.activity;
        return {
          state: "waiting",
          attention: {
            kind: "approval",
            ...(activity?.kind === "tool"
              ? {
                  tool: activity.tool,
                  ...(activity.summary ? { summary: activity.summary } : {}),
                }
              : {}),
          },
        };
      }
      case "Stop": {
        if (
          payload.stopHookActive === true ||
          payload.stop_hook_active === true ||
          (nonempty(payload.reason) && payload.reason !== "end_turn")
        )
          return undefined;
        const response = text(
          payload.lastAssistantMessage ?? payload.last_assistant_message,
        );
        return { state: "done", ...(response ? { response } : {}) };
      }
      case "StopFailure":
        return cliFailure(
          payload.errorDetails ??
            payload.error_details ??
            payload.lastAssistantMessage ??
            payload.last_assistant_message ??
            payload.error,
        );
      case "StopCancelled":
      case "SessionEnd":
        return { state: "stopped" };
    }
    return undefined;
  },
};
