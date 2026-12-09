import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { grokHome, grokSession, hooks } from "./hooks.ts";
import type { HookInstallContext } from "../hooks.ts";

test("Both event formats report the Grok conversation lifecycle", () => {
  for (const [legacy, modern, state] of [
    ["SessionStart", "session_start", "idle"],
    ["UserPromptSubmit", "user_prompt_submit", "active"],
    ["StopCancelled", "stop_cancelled", "stopped"],
    ["SessionEnd", "session_end", "stopped"],
  ]) {
    assert.deepEqual(hooks.normalize({ hook_event_name: legacy }), { state });
    assert.deepEqual(hooks.normalize({ hookEventName: modern }), { state });
  }
  assert.equal(
    hooks.isSessionStart?.({ hookEventName: "session_start" }),
    true,
  );
  assert.equal(
    hooks.isSessionStart?.({
      hook_event_name: "SessionStart",
      hookEventName: "stop",
    }),
    true,
  );
});

test("Tool summaries carry into permission notifications and finish when the tool returns", () => {
  for (const [pre, notification, post, failure] of [
    [
      {
        hook_event_name: "PreToolUse",
        toolName: "Shell",
        toolInput: { command: "git status\nother", secret: "not forwarded" },
        toolUseId: "tool",
      },
      {
        hook_event_name: "Notification",
        notificationType: "permission_prompt",
      },
      { hook_event_name: "PostToolUse", toolUseId: "tool" },
      { hook_event_name: "PostToolUseFailure", toolUseId: "tool" },
    ],
    [
      {
        hookEventName: "pre_tool_use",
        tool_name: "Shell",
        tool_input: { command: "git status\nother", secret: "not forwarded" },
        tool_use_id: "tool",
      },
      { hookEventName: "notification", notification_type: "permission_prompt" },
      { hookEventName: "post_tool_use", tool_use_id: "tool" },
      { hookEventName: "post_tool_use_failure", tool_use_id: "tool" },
    ],
  ] as const) {
    const active = hooks.normalize(pre)!;
    assert.deepEqual(active, {
      state: "active",
      activity: { kind: "tool", tool: "Shell", summary: "git status" },
      toolEvent: { phase: "start", id: "tool" },
    });
    assert.deepEqual(hooks.normalize(notification, { ...active, since: 1 }), {
      state: "waiting",
      attention: { kind: "approval", tool: "Shell", summary: "git status" },
    });
    for (const event of [post, failure])
      assert.deepEqual(hooks.normalize(event), {
        state: "active",
        activity: { kind: "thinking" },
        toolEvent: { phase: "end", id: "tool" },
      });
  }
  assert.equal(
    hooks.normalize({
      hookEventName: "notification",
      notification_type: "idle_prompt",
    }),
    undefined,
  );
  assert.equal(
    hooks.normalize({
      hookEventName: "notification",
      notification_type: "task_complete",
    }),
    undefined,
  );
});

test("Only a completed turn reports a response; failure and cancellation stay distinct", () => {
  assert.deepEqual(
    hooks.normalize({
      hook_event_name: "Stop",
      reason: "end_turn",
      lastAssistantMessage: "Result",
    }),
    { state: "done", response: "Result" },
  );
  assert.deepEqual(
    hooks.normalize({
      hookEventName: "stop",
      last_assistant_message: "Result",
    }),
    { state: "done", response: "Result" },
  );
  for (const fields of [
    { reason: "channel_closed" },
    { reason: "shutdown" },
    { stopHookActive: true },
    { stop_hook_active: true },
  ])
    assert.equal(
      hooks.normalize({ hookEventName: "stop", ...fields }),
      undefined,
    );
  assert.deepEqual(
    hooks.normalize({
      hookEventName: "stop_failure",
      error_details: "Request failed",
    }),
    {
      state: "done",
      outcome: "failure",
      failure: "Request failed",
    },
  );
  assert.deepEqual(
    hooks.normalize({
      hook_event_name: "StopFailure",
      errorDetails: "Request failed",
    }),
    {
      state: "done",
      outcome: "failure",
      failure: "Request failed",
    },
  );
});

test("Session IDs and paths in both payload formats are captured only for the main agent", () => {
  assert.deepEqual(
    grokSession({ sessionId: "session", transcriptPath: "transcript" }),
    { id: "session", file: "transcript" },
  );
  assert.deepEqual(
    grokSession({ session_id: "session", transcript_path: "transcript" }),
    { id: "session", file: "transcript" },
  );
  assert.deepEqual(grokSession({ session_id: "session" }), { id: "session" });
  assert.equal(grokSession({ sessionId: " " }), undefined);
  for (const marker of [
    { subagentType: "worker" },
    { subagent_type: "worker" },
  ]) {
    const payload = {
      hookEventName: "session_start",
      sessionId: "child",
      ...marker,
    };
    assert.equal(hooks.normalize(payload), undefined);
    assert.equal(hooks.isSessionStart?.(payload), false);
    assert.equal(grokSession(payload), undefined);
  }
});

test("GROK_HOME resolves the dedicated hooks file without disturbing the user's file", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "iori-grok-hooks-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const previous = process.env.GROK_HOME;
  t.after(() => {
    if (previous === undefined) delete process.env.GROK_HOME;
    else process.env.GROK_HOME = previous;
  });
  delete process.env.GROK_HOME;
  assert.equal(grokHome(home), join(home, ".grok"));
  process.env.GROK_HOME = "  ~/grok-config  ";
  const file = join(home, "grok-config", "hooks", "iori.json");
  const command = `node "${join(home, ".iori", "hooks", "iori-cli-hook.mjs")}" grok`;
  const ctx: HookInstallContext = {
    id: "grok",
    home,
    command,
    commandForEvent: () => command,
    script: "",
    cliCommand: "grok",
    shell: { id: "bash", label: "Bash", executable: "/bin/bash", args: [] },
    run: async () => ({ output: "", code: 0 }),
  };
  await hooks.install(ctx);
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(Object.keys(saved.hooks), [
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
  ]);
  assert.deepEqual(saved.hooks.PreToolUse, [
    { hooks: [{ type: "command", command }], matcher: "*" },
  ]);
  await hooks.remove(ctx);
  await assert.rejects(readFile(file), { code: "ENOENT" });

  await mkdir(dirname(file), { recursive: true });
  const userFile = JSON.stringify({
    hooks: { Stop: [{ hooks: [{ type: "command", command: "user-hook" }] }] },
  });
  await writeFile(file, userFile);
  await hooks.install(ctx);
  assert.equal(await readFile(file, "utf8"), userFile);
  await hooks.remove(ctx);
  assert.equal(await readFile(file, "utf8"), userFile);
});
