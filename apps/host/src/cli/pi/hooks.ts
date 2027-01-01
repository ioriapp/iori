import {
  removeOwnedPluginFile,
  writeOwnedPluginFile,
} from "../definition-hooks.ts";
// Derived from Orca agent-status-handler-source.ts / ui-prompt-source.ts.
// Copyright (c) 2026 Lovecast Inc.; MIT license: ../ORCA-LICENSE.txt.
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  cliFailure,
  toolActivity,
  toolFinished,
  toolInput,
  attention,
  text,
  type CliHooks,
} from "../hooks.ts";
const path = (home: string) =>
  join(
    process.env.PI_CODING_AGENT_DIR ?? join(home, ".pi", "agent"),
    "extensions",
    "iori-agent-status.ts",
  );
const source = `// Copyright (c) 2026 Lovecast Inc.; MIT license accompanies iori Host (cli/ORCA-LICENSE.txt).
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { notifyPoll, notifyAck } from NOTIFY_CLIENT;
export default function(pi) {
  // Preserve both routes across extension reloads, but keep them out of shell tools.
  const key = Symbol.for('iori.pi.notifyFile');
  if (process.env.IORI_CLI_NOTIFY_FILE) globalThis[key] = process.env.IORI_CLI_NOTIFY_FILE;
  delete process.env.IORI_CLI_NOTIFY_FILE;
  delete process.env.IORI_CLI_NOTIFY_SESSION_ID;
  const notify = globalThis[key];
  const hookKey = Symbol.for('iori.pi.hookUrl');
  if (process.env.IORI_CLI_HOOK_URL) globalThis[hookKey] = process.env.IORI_CLI_HOOK_URL;
  delete process.env.IORI_CLI_HOOK_URL;
  const url = globalThis[hookKey];
  if (!url) return;
  let serial = Promise.resolve();
  let running = false;
  let prompts = 0;
  let model;
  let response;
  let failed = false;
  let errorMessage;
  let stopReason;
  const post = (hook_event_name, extra = {}) => {
    serial = serial.then(() => new Promise(resolve => {
      const body = JSON.stringify({hook_event_name, iori_cli:'pi', ...(model ? {model:model.provider+"/"+model.id} : {}), ...extra});
      const req = request(url, {method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}}, res => {
        res.once('end',resolve);res.once('error',resolve);res.once('aborted',resolve);res.once('close',resolve);res.resume();
      });
      req.once('error',resolve);req.once('close',resolve);req.end(body);
    })).catch(() => {});
  };
  let controller;
  let pending;
  // A follow-up can remain queued for the entire run. Only time out while idle.
  const watchIdle = () => {
    if (!pending) return;
    clearTimeout(pending.timer);
    if (!running) pending.timer = setTimeout(pending.finish, 10000, {status:'uncertain'});
  };
  const deliver = ({batchId, text}, signal) => {
    if (typeof pi.sendMessage !== 'function') return {status:'rejected', reason:'unsupported'};
    if (prompts) return {status:'rejected', reason:'busy_ui'};
    return new Promise(resolve => {
      const finish = result => {
        clearTimeout(pending.timer);
        signal.removeEventListener('abort', cancel);
        pending = undefined;
        resolve(result);
      };
      const cancel = () => finish(undefined);
      pending = {batchId, finish};
      signal.addEventListener('abort', cancel, {once:true});
      watchIdle();
      // sendMessage returns void. Only the matching message_end confirms delivery.
      try {
        pi.sendMessage({
          customType:'iori-team-notice', content:text, display:true, details:{deliveryId:batchId}
        }, {triggerTurn:true, deliverAs:'followUp'});
      } catch {
        finish({status:'rejected', reason:'error'});
      }
    });
  };
  const listen = async (sessionId, signal) => {
    let retry = 500;
    while (!signal.aborted) {
      const batch = await notifyPoll({cli:'pi', sessionId}, signal, notify);
      if (signal.aborted || batch?.kind === 'revoked') return;
      if (!batch || batch.kind === 'superseded') {
        await delay(retry, undefined, {signal});
        retry = Math.min(retry * 2, 5000);
        continue;
      }
      retry = 500;
      if (batch.kind !== 'deliver') continue;
      const result = await deliver(batch, signal);
      if (!result || signal.aborted) continue;
      await notifyAck({batchId:batch.batchId, sessionId, ...result}, signal, notify);
      if (result.reason === 'unsupported') return;
      if (result.status === 'rejected') await delay(retry, undefined, {signal});
    }
  };
  pi.on('session_start', (event, ctx) => {
    model = ctx.model;
    if (event.reason !== 'reload') { running = false; prompts = 0; }
    const sessionId = ctx.sessionManager.getSessionId();
    controller?.abort();
    if (notify) {
      controller = new AbortController();
      listen(sessionId, controller.signal).catch(() => {});
    }
    post('session_start', {
      session_id:sessionId, session_file:ctx.sessionManager.getSessionFile(),
      ...(notify && typeof pi.sendMessage === 'function' ? {iori_notify_ready:true} : {})
    });
  });
  pi.on('model_select', (event, ctx) => { model = ctx.model ?? event.model; post('model_select'); });
  pi.on('before_agent_start', event => {
    running = true; response = undefined; failed = false; errorMessage = undefined; stopReason = undefined;
    post('before_agent_start', typeof event?.prompt === 'string' ? {prompt:event.prompt} : {});
    const context = process.env.IORI_CLI_HOOK_ENV_CONTEXT;
    if (context && process.env.IORI_CLI_HOOK_ENV_CLI === 'pi') return {systemPrompt: event.systemPrompt + '\\n\\n' + context};
  });
  pi.on('agent_start', () => { running = true; watchIdle(); prompts = 0; post('agent_start'); });
  pi.on('tool_call', event => post('tool_call', {tool_name:event.toolName,tool_input:event.input,toolCallId:event.toolCallId}));
  pi.on('tool_execution_end', event => { if (!prompts) post('tool_execution_end', {toolCallId:event.toolCallId}); });
  pi.on('ui_prompt_start', event => { if (++prompts === 1) post('ui_prompt_start', {tool_input:{question:event.title},prompt_kind:event.kind}); });
  pi.on('ui_prompt_end', (_event, ctx) => { if (prompts && --prompts === 0) post('ui_prompt_end', {is_idle:ctx.isIdle()}); });
  pi.on('message_end', event => {
    if (pending && event.message?.role === 'custom' && event.message.customType === 'iori-team-notice'
        && event.message.details?.deliveryId === pending.batchId) pending.finish({status:'accepted'});
    if (event.message?.role !== 'assistant') return;
    response = event.message.content?.filter(part => part.type === 'text').map(part => part.text).join('');
    stopReason = event.message.stopReason;
    failed = stopReason === 'error';
    errorMessage = event.message.errorMessage;
  });
  pi.on('agent_settled', event => { running = false; watchIdle(); if (!prompts) post(event.aborted ? 'agent_aborted' : 'agent_end', {last_assistant_message:response, failed, errorMessage, stopReason}); });
  pi.on('session_shutdown', () => { controller?.abort(); post('session_shutdown'); });
}
`;
export const hooks: CliHooks = {
  isSessionStart: (payload) => payload.hook_event_name === "session_start",
  install: (ctx) =>
    writeOwnedPluginFile(
      ctx,
      path(ctx.home),
      source.replace(
        "NOTIFY_CLIENT",
        JSON.stringify(
          pathToFileURL(join(dirname(ctx.script), "notify-client.mjs")).href,
        ),
      ),
    ),
  remove: (ctx) => removeOwnedPluginFile(ctx, path(ctx.home)),
  normalize(payload, _previous, cwd) {
    const event = payload.hook_event_name;
    if (event === "session_start") return { state: "idle" };
    if (event === "agent_end" && payload.failed === true)
      return cliFailure(payload.errorMessage);
    if (event === "agent_aborted") return { state: "stopped" };
    if (event === "session_shutdown") return { state: "stopped" };
    if (
      event === "ui_prompt_start" ||
      (event === "tool_call" &&
        ["ask", "ask_user_question", "AskUserQuestion"].includes(
          String(payload.tool_name),
        ))
    )
      return attention(
        payload.prompt_kind === "confirm" ? "approval" : "question",
        payload.tool_name,
        payload.tool_input,
      );
    if (event === "tool_execution_end") return toolFinished(payload.toolCallId);
    if (event === "tool_call") {
      const tool = payload.tool_name;
      const input = payload.tool_input;
      const fields = toolInput(input);
      return toolActivity(
        tool,
        {
          command: tool === "bash" ? fields.command : undefined,
          path: ["read", "edit", "write"].includes(String(tool))
            ? fields.path
            : undefined,
          search: ["grep", "find"].includes(String(tool))
            ? fields.pattern
            : undefined,
        },
        cwd,
        payload.toolCallId,
      );
    }
    if (
      event === "agent_end" ||
      (event === "ui_prompt_end" && payload.is_idle === true)
    )
      return {
        state: "done",
        response: text(payload.last_assistant_message),
      };
    if (
      [
        "before_agent_start",
        "agent_start",
        "tool_call",
        "tool_execution_end",
        "ui_prompt_end",
      ].includes(String(event))
    )
      return { state: "active", activity: { kind: "thinking" } };
    return undefined;
  },
};
