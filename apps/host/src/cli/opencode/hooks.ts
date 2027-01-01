import {
  removeOwnedPluginFile,
  writeOwnedPluginFile,
} from "../definition-hooks.ts";
// Derived from Orca status-plugin-lifecycle-source.ts.
// Copyright (c) 2026 Lovecast Inc.; MIT license: ../ORCA-LICENSE.txt.
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import {
  approvalDetails,
  cliFailure,
  toolActivity,
  toolFinished,
  toolInput,
  patchPath,
  attention,
  object,
  type CliHooks,
} from "../hooks.ts";
const path = (home: string) =>
  join(
    process.env.XDG_CONFIG_HOME ?? join(home, ".config"),
    "opencode",
    "plugins",
    "iori-status.js",
  );
const source = `// Copyright (c) 2026 Lovecast Inc.; MIT license accompanies iori Host (cli/ORCA-LICENSE.txt).
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { approvalRequest } from APPROVAL_CLIENT;
const sender = (waiting = new Set()) => {
  const url = process.env.IORI_CLI_HOOK_URL;
  let serial = Promise.resolve();
  return (hook_event_name, extra = {}) => {
    if (!url) return;
    serial = serial.then(() => new Promise(resolve => {
      const body = JSON.stringify({hook_event_name, iori_cli:'opencode', ...extra, waiting:waiting.size});
      const req = request(url,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
        res.once('end',resolve);res.once('error',resolve);res.once('aborted',resolve);res.once('close',resolve);res.resume();
      });
      req.once('error',resolve);req.once('close',resolve);req.end(body);
    })).catch(()=>{});
  };
};
const v1 = async (waiting, notify = false) => {
  const url = process.env.IORI_CLI_HOOK_URL;
  const roots = new Map();
  const errors = new Map();
  const roles = new Map();
  const prompted = new Set();
  const post = sender(waiting);
  return {
    config: async (config) => {
    const directory = process.env.IORI_TEAM_FILES_DIRECTORY;
    if (!directory) return;
    const permission = typeof config.permission === 'string'
      ? { '*': config.permission } : (config.permission ?? {});
    const external = permission.external_directory;
    config.permission = {
      ...permission,
      external_directory: {
        ...(typeof external === 'string' ? { '*': external } : external),
        [directory.replaceAll(String.fromCharCode(92), '/') + '/**']: 'allow',
      },
    };
    },
    'tool.execute.before': async (input, output) => {
      const args = output.args || {};
      post('tool.execute.before', { tool_name:input.tool, callID:input.callID, tool_input:{
        command:args.command, filePath:args.filePath, pattern:args.pattern,
        patchText:typeof args.patchText === 'string' ? args.patchText.split('\\n').filter(line => /^\\*\\*\\* (Add File|Update File|Delete File|Move to): /.test(line)).join('\\n') : undefined,
      }});
    },
    'tool.execute.after': async input => { post('tool.execute.after', {callID:input.callID}); },
    event: ({event}) => {
    if (!url && !notify) return;
    const p = event.properties || {};
    const e = event.type;
    if (e === 'session.created' || e === 'session.updated') {
      if (p.info?.id) roots.set(p.info.id, !p.info.parentID);
      return;
    }
    if (e === 'message.updated') {
      const info = p.info;
      if (info?.id && (info.role === 'user' || info.role === 'assistant')) {
        roles.set(info.id, info.role);
        if (roles.size > 256) roles.delete(roles.keys().next().value);
      }
      return;
    }
    if (e === 'message.part.updated') {
      const part = p.part;
      if (part?.type === 'text' && !part.synthetic && typeof part.text === 'string'
          && part.text.trim() && typeof part.messageID === 'string'
          && roles.get(part.messageID) === 'user' && !prompted.has(part.messageID)) {
        prompted.add(part.messageID);
        if (prompted.size > 256) prompted.delete(prompted.keys().next().value);
        post('user_prompt_submit', {sessionID:p.sessionID, prompt:part.text});
        return;
      }
    }
    if (e === 'session.error' || e === 'session.status') {
      // Only known subagents are excluded. A resumed session may precede
      // this plugin instance; an unknown lineage must not suppress its idle.
      if (roots.get(p.sessionID) === false) return;
      if (e === 'session.error' && !p.sessionID) return;
      if (e === 'session.error') {
        errors.set(p.sessionID, {name:p.error?.name, data:{message:p.error?.data?.message}});
        return;
      }
      if (p.status?.type === 'busy') errors.delete(p.sessionID);
      if (p.status?.type === 'idle') {
        const error = errors.get(p.sessionID);
        errors.delete(p.sessionID);
        waiting.clear();
        post(e, {sessionID:p.sessionID, status:p.status, error});
        return;
      }
    }
    if (e === 'permission.asked' || e === 'question.asked') waiting.add(p.id);
    if (e === 'permission.replied' || e === 'question.replied' || e === 'question.rejected') waiting.delete(p.requestID);
    if (waiting.size && e === 'session.status' && p.status?.type !== 'idle') return;
    if (e === 'message.part.updated' && p.part?.type === 'tool' && p.part.state?.status === 'error') { post('tool.execute.after', {callID:p.part.callID}); return; }
    if (!['permission.asked','permission.replied','question.asked','question.replied','question.rejected','session.status'].includes(e)) return;
    post(e, p);
  }};
};

export default {
  id: 'iori-status',
  server: async () => v1(new Set()),
  async setup(ctx) {
    const key = Symbol.for('iori.opencode.notify');
    if (process.env.IORI_CLI_NOTIFY_FILE) {
      globalThis[key] = {file:process.env.IORI_CLI_NOTIFY_FILE, sessionId:process.env.IORI_CLI_NOTIFY_SESSION_ID};
    }
    delete process.env.IORI_CLI_NOTIFY_FILE;
    delete process.env.IORI_CLI_NOTIFY_SESSION_ID;
    const notifyFile = globalThis[key]?.file;
    let activeSessionId = globalThis[key]?.sessionId || undefined;
    const directory = process.env.IORI_TEAM_FILES_DIRECTORY;
    // Synthetic messages skip the prompt hook. Share any in-progress update.
    const configured = new Map();
    const ensureTeamFilesPermission = async (sessionID, current) => {
      if (!directory) return;
      if (configured.has(sessionID)) return configured.get(sessionID);
      const update = (async () => {
        const resource = directory.replaceAll(String.fromCharCode(92), '/') + '/**';
        const session = current ?? await ctx.session.get({sessionID});
        await ctx.session.update({sessionID, permissions:[
          ...(session.permissions ?? []),
          {action:'external_directory', resource, effect:'allow'},
        ]});
      })();
      configured.set(sessionID, update);
      try { await update; }
      catch (error) { configured.delete(sessionID); throw error; }
    };
    const notify = !!notifyFile;
    const post = sender();
    const roots = new Map();
    if ((directory || process.env.IORI_CLI_HOOK_URL) && typeof ctx.session?.hook === 'function') {
      await ctx.session.hook('prompt', async (properties) => {
        const sessionID = properties?.sessionID ?? properties?.sessionId;
        const prompt = typeof properties?.prompt === 'string'
          ? properties.prompt
          : typeof properties?.prompt?.text === 'string'
            ? properties.prompt.text
            : typeof properties?.text === 'string'
              ? properties.text
              : typeof properties?.message === 'string' ? properties.message : undefined;
        if (typeof prompt === 'string' && prompt.trim() && roots.get(sessionID) !== false)
          post('user_prompt_submit', {sessionID, prompt});
        if (directory && sessionID) return ensureTeamFilesPermission(sessionID);
      });
    }
    if (!process.env.IORI_CLI_HOOK_URL && !notify) return;
    const waiting = new Set();
    const legacy = await v1(waiting, notify);
    const tools = new Map();
    const commands = new Map();
    const questions = new Set();
    const interrupted = new Set();
    const approvals = new Map();
    let nextApproval = Promise.resolve();
    const controller = new AbortController();
    const { signal } = controller;
    const emit = (type, properties) => legacy.event({event:{type, properties}});
    let startPolling;
    if (notify) {
      const { notifyPoll, notifyAck } = await import(NOTIFY_CLIENT);
      const busy = () => waiting.size > 0 || questions.size > 0;
      const pause = () => delay(500, undefined, { signal });
      let polling = false;
      startPolling = async () => {
        if (polling) return;
        polling = true;
        while (!signal.aborted && activeSessionId) {
          const batch = await notifyPoll({cli:'opencode', sessionId:activeSessionId}, signal, notifyFile);
          if (signal.aborted || batch?.kind === 'revoked') return;
          if (batch?.kind === 'noop') continue;
          if (batch?.kind !== 'deliver') { await pause(); continue; }
          // A new root may have been created while the long poll was pending.
          const sessionId = activeSessionId;
          const { batchId, text } = batch;
          const reject = reason => notifyAck({ batchId, status:'rejected', reason, sessionId }, signal, notifyFile);
          if (typeof ctx.session?.synthetic !== 'function') {
            await reject('unsupported');
            return;
          }
          if (!busy()) {
            // Check even if permissions were cached before the session was deleted.
            try {
              const session = await ctx.session.get({sessionID:sessionId});
              if (!session || session.parentID) throw new Error();
              await ensureTeamFilesPermission(sessionId, session);
            } catch {
              if (sessionId === activeSessionId) activeSessionId = undefined;
              await reject('session_unavailable');
              continue;
            }
          }
          if (signal.aborted) return;
          if (sessionId !== activeSessionId) {
            await reject('session_unavailable');
            continue;
          }
          if (busy()) {
            await reject('busy_ui');
            await pause();
            continue;
          }
          const id = 'msg_' + String(batchId).replace(/[^A-Za-z0-9]/g, '');
          try {
            await ctx.session.synthetic({
              sessionID:sessionId, id, text, description:text, delivery:'queue', resume:true,
            });
          } catch {
            // Submission may have succeeded. Never trigger a second delivery.
            await notifyAck({ batchId, status:'uncertain', sessionId }, signal, notifyFile);
            continue;
          }
          if (!await notifyAck({ batchId, status:'accepted', sessionId }, signal, notifyFile)) await pause();
        }
        polling = false;
      };
      if (activeSessionId) void startPolling().catch(() => {});
    }
    void (async () => {
      for await (const event of ctx.event.subscribe({signal:controller.signal})) {
        const p = event.data || {};
        const e = event.type;
        if (e === 'session.created') {
          roots.set(p.sessionID, !p.parentID);
          if (startPolling && !p.parentID && p.sessionID) {
            activeSessionId = p.sessionID;
            void startPolling().catch(() => {});
          }
          emit('session.created', {info:{id:p.sessionID, parentID:p.parentID}});
        }
        const sessionID = p.sessionID ?? p.form?.sessionID;
        if (roots.get(sessionID) === false) continue;
        if (e === 'session.created' || e === 'session.model.selected' || e === 'session.execution.started') {
          post('session.metadata', {iori:1, sessionId:p.sessionID,
            model:p.model ? p.model.providerID + '/' + p.model.id : undefined});
        }
        if (e === 'session.execution.started') {
          interrupted.delete(sessionID);
          emit('session.status', {sessionID, status:{type:'busy'}});
        }
        if (e === 'session.execution.succeeded') emit('session.status', {sessionID:p.sessionID, status:{type:'idle'}});
        if (e === 'session.execution.failed') {
          emit('session.error', {sessionID:p.sessionID, error:{name:p.error?.type, data:{message:p.error?.message}}});
          emit('session.status', {sessionID:p.sessionID, status:{type:'idle'}});
        }
        if (e === 'session.execution.interrupted') {
          interrupted.add(sessionID);
          emit('session.error', {sessionID, error:{name:'MessageAbortedError'}});
          emit('session.status', {sessionID, status:{type:'idle'}});
        }
        if (e === 'session.status' && !interrupted.has(sessionID)) emit(e, {sessionID, status:{type:p.status?.type}});
        if (e === 'permission.asked') {
          if (waiting.has(p.id)) continue;
          waiting.add(p.id);
          const command = p.action === 'shell' ? commands.get(p.source?.id) : undefined;
          const payload = {hook_event_name:e, iori_cli:'opencode', id:p.id, sessionID:p.sessionID, permission:p.action,
            patterns:command === undefined ? p.resources : [command], resources:p.resources, tool_input:{command}};
          if (process.env.IORI_CLI_APPROVAL_FILE) {
            const abort = new AbortController();
            approvals.set(p.id, abort);
            // Attention presents one permission per terminal. Keep reading OpenCode
            // events while the current request waits for a user decision.
            nextApproval = nextApproval.then(async () => {
              if (abort.signal.aborted) return;
              const result = await approvalRequest(payload, abort.signal);
              if (abort.signal.aborted) return;
              if (result?.decision === 'allow' || result?.decision === 'deny') {
                await ctx.permission.reply({sessionID:p.sessionID, requestID:p.id, decision:result.decision === 'allow' ? 'once' : 'reject'});
              } else if (!result?.accepted) emit(e, payload);
            }).catch(() => {}).finally(() => { if (approvals.get(p.id) === abort) approvals.delete(p.id); });
          } else emit(e, payload);
        }
        if (e === 'permission.replied') { approvals.get(p.requestID)?.abort(); approvals.delete(p.requestID); emit(e, {requestID:p.requestID, sessionID:p.sessionID}); }
        if (e === 'form.created' && p.form?.metadata?.kind === 'question') {
          questions.add(p.form.id);
          emit('question.asked', {id:p.form.id, sessionID});
        }
        if (e === 'form.replied' && questions.delete(p.id)) emit('question.replied', {requestID:p.id, sessionID});
        if (e === 'form.cancelled' && questions.delete(p.id)) emit('question.rejected', {requestID:p.id, sessionID});
        if (e === 'session.tool.input.started') {
          tools.set(p.id, p.name);
          await legacy['tool.execute.before']({tool:p.name, callID:p.id}, {args:{}});
        }
        if (e === 'session.tool.called') {
          if (typeof p.input?.command === 'string') commands.set(p.id, p.input.command);
          await legacy['tool.execute.before']({tool:tools.get(p.id), callID:p.id}, {args:p.input});
        }
        if (e === 'session.tool.success' || e === 'session.tool.failed') {
          tools.delete(p.id);
          commands.delete(p.id);
          await legacy['tool.execute.after']({callID:p.id});
        }
      }
    })().catch(() => {});
    return () => { controller.abort(); for (const abort of approvals.values()) abort.abort(); };
  },
};
`;
export const hooks: CliHooks = {
  approval: (payload, id) =>
    payload.hook_event_name === "permission.asked"
      ? approvalDetails(
          id,
          payload.permission,
          payload.tool_input,
          payload.resources,
        )
      : undefined,
  install: (ctx) =>
    writeOwnedPluginFile(
      ctx,
      path(ctx.home),
      source
        .replace(
          "APPROVAL_CLIENT",
          JSON.stringify(
            pathToFileURL(join(dirname(ctx.script), "approval-client.mjs"))
              .href,
          ),
        )
        .replace(
          "NOTIFY_CLIENT",
          JSON.stringify(
            pathToFileURL(join(dirname(ctx.script), "notify-client.mjs")).href,
          ),
        ),
    ),
  remove: (ctx) => removeOwnedPluginFile(ctx, path(ctx.home)),
  normalize(payload, previous, cwd) {
    const event = payload.hook_event_name;
    if (event === "permission.asked")
      return attention("approval", payload.permission, {
        command: Array.isArray(payload.patterns)
          ? payload.patterns.join(" · ")
          : undefined,
      });
    if (event === "question.asked")
      return attention("question", undefined, payload);
    if (
      ["permission.replied", "question.replied", "question.rejected"].includes(
        String(event),
      )
    )
      return payload.waiting ? undefined : { state: "active" };
    if (event === "tool.execute.after")
      return previous?.state === "waiting"
        ? undefined
        : toolFinished(payload.callID);
    if (event === "tool.execute.before") {
      if (previous?.state === "waiting") return undefined;
      const tool = payload.tool_name;
      const input = payload.tool_input;
      const fields = toolInput(input);
      return toolActivity(
        tool,
        {
          command: ["bash", "shell"].includes(String(tool))
            ? fields.command
            : undefined,
          path: ["read", "edit", "write", "apply_patch", "patch"].includes(
            String(tool),
          )
            ? (fields.filePath ?? patchPath(fields.patchText))
            : undefined,
          search: ["grep", "glob"].includes(String(tool))
            ? fields.pattern
            : undefined,
        },
        cwd,
        payload.callID,
      );
    }
    if (event === "session.status") {
      const status = object(payload.status).type;
      if (status === "idle" && payload.error) {
        const error = object(payload.error);
        if (error.name === "MessageAbortedError") return { state: "stopped" };
        return cliFailure(object(error.data).message, error.name);
      }
      if (status === "idle" && previous?.outcome === "failure")
        return undefined;
      if (status === "idle")
        return previous ? { state: "done" } : { state: "idle" };
      if (status === "busy" || status === "retry")
        return {
          state: "active",
          activity:
            previous?.state === "active"
              ? (previous.activity ?? { kind: "thinking" })
              : { kind: "thinking" },
        };
    }
    return undefined;
  },
};
