import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { teamOfficialNotice } from "@iori/protocol";
import { hookInstallContext } from "../hook-install.ts";
import { TeamNotifyBroker, type TeamNotifyAck } from "../team-notify-broker.ts";
import { hooks } from "./hooks.ts";

const batch = {
  batchId: "notice",
  count: 1,
  hasHealthCheck: false,
  text: teamOfficialNotice(1),
};

// Run the installed extension in its own event loop. Once the mock Pi releases
// its message port, a leaked poll or retry timer would prevent a natural exit.
async function launch(
  t: TestContext,
  mode: "parent" | "unsupported" | "ordinary" = "parent",
) {
  const home = await mkdtemp(join(tmpdir(), "iori-pi-notify-"));
  const agent = join(home, ".pi", "agent");
  const broker = new TeamNotifyBroker(join(home, "notify"));
  const started = Promise.withResolvers<{ iori_notify_ready?: boolean }>();
  const prompt = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<{ last_assistant_message?: string }>();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const event = JSON.parse(body);
    if (event.hook_event_name === "session_start") started.resolve(event);
    if (event.hook_event_name === "ui_prompt_start") prompt.resolve();
    if (event.hook_event_name === "agent_end") ended.resolve(event);
    res.writeHead(204).end();
  });
  t.after(async () => {
    server.close();
    await broker.close();
    await rm(home, { recursive: true, force: true });
  });
  const env = { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: agent };
  const previous = Object.keys(env).map(
    (key) => [key, process.env[key]] as const,
  );
  try {
    Object.assign(process.env, env);
    await hooks.install(
      await hookInstallContext(
        { id: "bash", label: "Bash", executable: "/bin/bash", args: [] },
        "pi",
        "",
        true,
        undefined,
        home,
      ),
    );
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  await broker.start();
  let connected = Promise.withResolvers<void>();
  const ack = Promise.withResolvers<TeamNotifyAck>();
  const replies: TeamNotifyAck[] = [];
  let available = false;
  const register = () =>
    broker.register("parent", {
      cli: "pi",
      commandSession: "command",
      mode: "poll",
      serial: async (action) => action(),
      valid: () => true,
      connected: () => connected.resolve(),
      disconnected: () => {},
      sessionId: () => "session",
      take: () => {
        if (!available) return;
        available = false;
        return batch;
      },
      ack: (reply) => {
        replies.push(reply);
        ack.resolve(reply);
      },
    });
  const { file } = register();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const plugin = pathToFileURL(
    join(agent, "extensions", "iori-agent-status.ts"),
  ).href;
  const worker = new Worker(
    `
    const { parentPort, workerData } = require("node:worker_threads");
    import(workerData.plugin).then(({ default: install }) => {
      const handlers = new Map();
      install({
        on: (event, handler) => handlers.set(event, handler),
        sendMessage: workerData.supported ? (...args) => parentPort.postMessage(args) : undefined,
      });
      if (process.env.IORI_CLI_NOTIFY_FILE || process.env.IORI_CLI_HOOK_URL) parentPort.postMessage("inherited");
      let id = "session";
      const ctx = {sessionManager:{getSessionId:()=>id,getSessionFile:()=>undefined}};
      parentPort.on("message", ({ event, data }) => {
        if (!event) return parentPort.close();
        if(data.id) id = data.id;
        handlers.get(event)(data, ctx);
      });
      handlers.get("session_start")({}, ctx);
    });
  `,
    {
      eval: true,
      workerData: { plugin, supported: mode !== "unsupported" },
      env: {
        ...env,
        IORI_CLI_HOOK_URL: `http://127.0.0.1:${address.port}/`,
        ...(mode === "ordinary" ? {} : { IORI_CLI_NOTIFY_FILE: file }),
      },
    },
  );
  t.after(async () => {
    await worker.terminate();
  });
  const sent = Promise.withResolvers<unknown>();
  const calls: unknown[] = [];
  worker.on("message", (args) => {
    calls.push(args);
    sent.resolve(args);
  });
  const exited = once(worker, "exit");
  const emit = (event: string, data: object = {}) =>
    worker.postMessage({ event, data });
  const start = await started.promise;
  assert.equal(start.iori_notify_ready, mode === "parent" ? true : undefined);
  if (mode !== "ordinary") await connected.promise;
  return {
    emit,
    calls,
    replies,
    sent: sent.promise,
    ack: ack.promise,
    prompt: prompt.promise,
    ended: ended.promise,
    async newSession() {
      connected = Promise.withResolvers<void>();
      emit("session_start", { reason: "new", id: "new" });
      await connected.promise;
    },
    async restart() {
      await broker.close();
      await broker.start();
      connected = Promise.withResolvers<void>();
      register();
      await connected.promise;
    },
    notify() {
      available = true;
      broker.notifyAvailable("parent");
    },
    async stop(revoke = false) {
      if (revoke) broker.remove("parent");
      else emit("session_shutdown");
      worker.postMessage({});
      assert.deepEqual(await exited, [0]);
    },
  };
}

test("Pi は指定した通知の message_end で初めて受理を返す", async (t) => {
  const f = await launch(t);
  f.notify();
  const message = {
    customType: "iori-team-notice",
    content: batch.text,
    display: true,
    details: { deliveryId: batch.batchId },
  };
  assert.deepEqual(await f.sent, [
    message,
    { triggerTurn: true, deliverAs: "followUp" },
  ]);
  f.emit("message_end", {
    message: { ...message, role: "custom", details: { deliveryId: "other" } },
  });
  f.emit("agent_settled");
  await f.ended;
  assert.deepEqual(f.replies, []);
  f.emit("message_end", { message: { ...message, role: "custom" } });
  assert.deepEqual(await f.ack, {
    batchId: batch.batchId,
    status: "accepted",
    sessionId: "session",
  });
  await f.stop();
});

test("Pi のダイアログ表示中は通知を投入せず busy_ui を返す", async (t) => {
  const f = await launch(t);
  f.emit("ui_prompt_start", { kind: "confirm", title: "Continue?" });
  await f.prompt;
  f.notify();
  assert.deepEqual(await f.ack, {
    batchId: batch.batchId,
    status: "rejected",
    reason: "busy_ui",
    sessionId: "session",
  });
  await f.stop();
  assert.deepEqual(f.calls, []);
});

test("Pi が sendMessage に非対応なら unsupported を返す", async (t) => {
  const f = await launch(t, "unsupported");
  f.notify();
  assert.deepEqual(await f.ack, {
    batchId: batch.batchId,
    status: "rejected",
    reason: "unsupported",
    sessionId: "session",
  });
  await f.stop();
});

for (const reason of ["session_shutdown", "revoked"])
  test(`Pi は ${reason} で通知の受信待ちを終了する`, async (t) => {
    const f = await launch(t);
    await f.stop(reason === "revoked");
  });

test("通知ファイルのない Pi は従来どおり応答を送る", async (t) => {
  const f = await launch(t, "ordinary");
  f.notify();
  f.emit("agent_start");
  f.emit("message_end", {
    message: {
      role: "assistant",
      content: [{ type: "text", text: "response" }],
    },
  });
  f.emit("agent_settled");
  assert.equal((await f.ended).last_assistant_message, "response");
  await f.stop();
  assert.deepEqual(f.calls, []);
});

test("Pi は接続先を子に渡さず、Host 再起動と会話変更後も通知を受け取る", async (t) => {
  const f = await launch(t);
  assert.deepEqual(f.calls, []);
  await f.restart();
  await f.newSession();
  f.notify();
  await f.sent;
  assert.deepEqual(await f.ack, {
    batchId: batch.batchId,
    status: "uncertain",
    sessionId: "new",
  });
  await f.stop();
});
