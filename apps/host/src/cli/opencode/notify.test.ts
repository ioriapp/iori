import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { teamOfficialNotice } from "@iori/protocol";
import { hookInstallContext } from "../hook-install.ts";
import { TeamNotifyBroker, type TeamNotifyAck } from "../team-notify-broker.ts";
import { hooks } from "./hooks.ts";

const sessionID = "ses_parent";
const batch = {
  batchId: "c7bf8261-7477-4400-95cd-291582fffc42",
  text: teamOfficialNotice(1),
  count: 1,
  hasHealthCheck: false,
};

async function install(
  t: TestContext,
  options: { env?: Record<string, string | undefined> } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "iori-opencode-notify-"));
  const env: Record<string, string | undefined> = {
    XDG_CONFIG_HOME: root,
    IORI_CLI_HOOK_URL: "http://127.0.0.1",
    IORI_CLI_APPROVAL_FILE: "",
    IORI_CLI_NOTIFY_FILE: join(root, "routes/parent.json"),
    IORI_CLI_NOTIFY_SESSION_ID: sessionID,
    IORI_TEAM_FILES_DIRECTORY: join(root, "team"),
    ...options.env,
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  t.after(() => {
    Reflect.deleteProperty(globalThis, Symbol.for("iori.opencode.notify"));
    return rm(root, { recursive: true, force: true });
  });
  const ctx = await hookInstallContext(
    { id: "bash", label: "Bash", executable: "bash", args: [] },
    "opencode",
    "",
    false,
  );
  // Observe the real client's pending HTTP requests without a sleep after cleanup.
  const client = join(root, "notify-client.mjs");
  await writeFile(
    client,
    `
    import { notifyPoll as poll, notifyAck } from ${JSON.stringify(new URL("../notify-client.mjs", import.meta.url).href)};
    export { notifyAck };
    export const polls = [];
    export function notifyPoll(payload, signal, file) {
      const result = poll(payload, signal, file);
      polls.push({ signal, result });
      return result;
    }
  `,
  );
  await writeFile(
    join(root, "approval-client.mjs"),
    `export { approvalRequest } from ${JSON.stringify(new URL("../approval-client.mjs", import.meta.url).href)};`,
  );
  await hooks.install({
    ...ctx,
    script: join(root, "hook.mjs"),
    writtenPath: join(root, "written.json"),
  });
  const { default: plugin } = await import(
    pathToFileURL(join(root, "opencode/plugins/iori-status.js")).href
  );
  const { polls } = await import(pathToFileURL(client).href);
  return { root, plugin, env: env as Record<string, string>, polls };
}

test("V1のserverにPluginInputを渡しても承認待ちを記録・解除できる", async (t) => {
  const { plugin } = await install(t);
  const server = await plugin.server({ client: {} });
  server.event({
    event: { type: "permission.asked", properties: { id: "request" } },
  });
  server.event({
    event: { type: "permission.replied", properties: { requestID: "request" } },
  });
});

async function connect(
  t: TestContext,
  options: {
    event?: unknown;
    unsupported?: boolean;
    noSession?: boolean;
    failFirstSynthetic?: boolean;
    hookUrl?: string;
  } = {},
) {
  const { root, plugin, env, polls } = await install(
    t,
    options.hookUrl ? { env: { IORI_CLI_HOOK_URL: options.hookUrl } } : {},
  );
  if (options.noSession) delete process.env.IORI_CLI_NOTIFY_SESSION_ID;
  const broker = new TeamNotifyBroker(join(root, "routes"));
  let connected = Promise.withResolvers<void>();
  let ack = Promise.withResolvers<TeamNotifyAck>();
  let pending: typeof batch | undefined;
  await broker.start();
  let stop: (() => void) | undefined;
  t.after(async () => {
    stop?.();
    await broker.close();
  });
  const register = () =>
    broker.register("parent", {
      cli: "opencode",
      commandSession: "command",
      mode: "poll",
      serial: async (action) => action(),
      valid: () => true,
      connected: connected.resolve,
      sessionId: () => sessionID,
      disconnected: () => {},
      take: () => {
        const next = pending;
        pending = undefined;
        return next;
      },
      ack: (reply) => ack.resolve(reply),
    });
  register();
  const events = new PassThrough({ objectMode: true });
  t.after(() => {
    events.end();
  });
  let deleted = false;
  let failSynthetic = options.failFirstSynthetic;
  const calls: unknown[] = [];
  const promptHooks: Array<(properties: unknown) => unknown> = [];
  const subscribed = Promise.withResolvers<void>();
  const rule = { action: "shell", resource: "*", effect: "ask" };
  stop = await plugin.setup({
    session: {
      hook: async (name: string, handler: (properties: unknown) => unknown) => {
        if (name === "prompt") promptHooks.push(handler);
      },
      get: async () => {
        if (deleted) throw new Error("Session not found");
        return { permissions: [rule] };
      },
      update: async (update: unknown) => calls.push(update),
      synthetic: options.unsupported
        ? undefined
        : async (message: unknown) => {
            if (failSynthetic) {
              failSynthetic = false;
              throw new Error("Submission failed");
            }
            calls.push(message);
          },
    },
    event: {
      subscribe: async function* () {
        if (options.event) yield options.event;
        subscribed.resolve();
        for await (const event of events) {
          yield event.data;
          event.done();
        }
      },
    },
  });
  await subscribed.promise;
  if (!options.noSession) await connected.promise;
  return {
    calls,
    polls,
    promptHooks,
    rule,
    env,
    removeSession: () => {
      deleted = true;
    },
    async create(sessionID: string, parentID?: string) {
      deleted = false;
      const done = Promise.withResolvers<void>();
      events.write({
        data: { type: "session.created", data: { sessionID, parentID } },
        done: done.resolve,
      });
      await done.promise;
    },
    async emit(type: string, data: unknown) {
      const done = Promise.withResolvers<void>();
      events.write({ data: { type, data }, done: done.resolve });
      await done.promise;
    },
    async restart() {
      await broker.close();
      await broker.start();
      connected = Promise.withResolvers<void>();
      register();
      await connected.promise;
    },
    stop: () => stop?.(),
    revoke: () => broker.remove("parent"),
    deliver(batchId = batch.batchId) {
      ack = Promise.withResolvers<TeamNotifyAck>();
      pending = { ...batch, batchId };
      broker.notifyAvailable("parent");
      return ack.promise;
    },
  };
}

test("V2はチームのファイルを許可してから親の会話へ通知を送り、受理を返す", async (t) => {
  const { deliver, calls, rule, env } = await connect(t);
  assert.deepEqual(await deliver(), {
    batchId: batch.batchId,
    status: "accepted",
    sessionId: sessionID,
  });
  assert.deepEqual(calls, [
    {
      sessionID,
      permissions: [
        rule,
        {
          action: "external_directory",
          resource: env.IORI_TEAM_FILES_DIRECTORY.replaceAll("\\", "/") + "/**",
          effect: "allow",
        },
      ],
    },
    {
      sessionID,
      id: "msg_c7bf82617477440095cd291582fffc42",
      text: batch.text,
      description: batch.text,
      delivery: "queue",
      resume: true,
    },
  ]);
});

for (const event of [
  {
    type: "permission.asked",
    data: { id: "req", sessionID, action: "shell", resources: ["pwd"] },
  },
  {
    type: "form.created",
    data: { form: { id: "form", sessionID, metadata: { kind: "question" } } },
  },
]) {
  test(`V2は${event.type}の回答待ちに通知を送らない`, async (t) => {
    const { deliver, calls } = await connect(t, { event });
    assert.deepEqual(await deliver(), {
      batchId: batch.batchId,
      status: "rejected",
      reason: "busy_ui",
      sessionId: sessionID,
    });
    assert.deepEqual(calls, []);
  });
}

test("V2でsyntheticが使えないときは非対応を返す", async (t) => {
  const { deliver } = await connect(t, { unsupported: true });
  assert.deepEqual(await deliver(), {
    batchId: batch.batchId,
    status: "rejected",
    reason: "unsupported",
    sessionId: sessionID,
  });
});

test("V2 は synthetic が例外を投げると受理不明を返し、次の通知を受け取る", async (t) => {
  const { deliver } = await connect(t, { failFirstSynthetic: true });
  assert.deepEqual(await deliver(), {
    batchId: batch.batchId,
    status: "uncertain",
    sessionId: sessionID,
  });
  const next = "77773eff-f810-4b8b-98ef-42199026eb1d";
  assert.deepEqual(await deliver(next), {
    batchId: next,
    status: "accepted",
    sessionId: sessionID,
  });
});

test("V2 はプラグインの process.env から接続情報を除き、Host 再起動後も再接続して受信する", async (t) => {
  const f = await connect(t);
  assert.equal(process.env.IORI_CLI_NOTIFY_FILE, undefined);
  assert.equal(process.env.IORI_CLI_NOTIFY_SESSION_ID, undefined);
  await f.restart();
  assert.equal((await f.deliver()).status, "accepted");
});

test("V2 は最初の親会話と /new に追従し、削除時は次の親会話まで受信を止める", async (t) => {
  const f = await connect(t, { noSession: true });
  await f.create("child", "parent");
  assert.equal(f.polls.length, 0);
  await f.create("first");
  assert.equal(f.polls.length, 1);
  await f.create("child2", "first");
  assert.deepEqual(await f.deliver(), {
    batchId: batch.batchId,
    status: "accepted",
    sessionId: "first",
  });
  await f.create("second");
  assert.deepEqual(await f.deliver(), {
    batchId: batch.batchId,
    status: "accepted",
    sessionId: "second",
  });
  f.removeSession();
  assert.deepEqual(await f.deliver(), {
    batchId: batch.batchId,
    status: "rejected",
    sessionId: "second",
    reason: "session_unavailable",
  });
  const polls = f.polls.length;
  await f.create("third");
  assert.deepEqual(await f.deliver(), {
    batchId: batch.batchId,
    status: "accepted",
    sessionId: "third",
  });
  assert.equal(f.polls.length, polls + 1);
});

test("V2プラグインの終了時に通知の受信を中断する", async (t) => {
  const { polls, stop } = await connect(t);
  stop();
  assert.ok(polls[0].signal.aborted);
  await polls[0].result;
  assert.equal(polls.length, 1);
});

test("V2で通知の接続先を失効させると再接続しない", async (t) => {
  const { polls, revoke } = await connect(t);
  revoke();
  assert.deepEqual(await polls[0].result, { kind: "revoked" });
  assert.equal(polls.length, 1);
});

test("V2は通知先が無くてもチームのファイル許可を登録し、許可の失敗を握りつぶさない", async (t) => {
  const { root, plugin } = await install(t, {
    env: {
      IORI_CLI_HOOK_URL: undefined,
      IORI_CLI_NOTIFY_FILE: undefined,
      IORI_CLI_NOTIFY_SESSION_ID: undefined,
    },
  });
  const rule = { action: "shell", resource: "*", effect: "ask" };
  const handlers = new Map<string, (properties: unknown) => unknown>();
  const updates: unknown[] = [];
  let failUpdate = false;
  const session = {
    hook: async (name: string, handler: (properties: unknown) => unknown) => {
      handlers.set(name, handler);
    },
    get: async () => ({ permissions: [rule] }),
    update: async (update: unknown) => {
      if (failUpdate) throw new Error("permission update failed");
      updates.push(update);
    },
  };
  await plugin.setup({
    session,
    event: {
      subscribe: async function* () {},
    },
  });
  const prompt = handlers.get("prompt");
  assert.ok(typeof prompt === "function");
  await prompt({ sessionID });
  assert.deepEqual(updates, [
    {
      sessionID,
      permissions: [
        rule,
        {
          action: "external_directory",
          resource: root.replaceAll("\\", "/") + "/team/**",
          effect: "allow",
        },
      ],
    },
  ]);
  failUpdate = true;
  await assert.rejects(async () => {
    await prompt({ sessionID: "ses_failure" });
  }, /permission update failed/u);
  await assert.rejects(
    plugin.setup({
      session: {
        ...session,
        hook: async () => {
          throw new Error("prompt hook registration failed");
        },
      },
      event: {
        subscribe: async function* () {},
      },
    }),
    /prompt hook registration failed/u,
  );
});

test("V2は1回のユーザー依頼で user_prompt_submit を1回だけ送る", async (t) => {
  const received: Array<Record<string, unknown>> = [];
  const second = Promise.withResolvers<void>();
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const payload = JSON.parse(body) as Record<string, unknown>;
      received.push(payload);
      response.end("ok");
      if (
        payload.hook_event_name === "user_prompt_submit" &&
        payload.prompt === "Second request"
      )
        second.resolve();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const f = await connect(t, {
    hookUrl: `http://127.0.0.1:${address.port}`,
  });
  assert.equal(f.promptHooks.length, 1);
  const prompt = f.promptHooks[0]!;
  await prompt({ sessionID, prompt: "First request" });
  await f.emit("session.inbox.enqueued", {
    sessionID,
    item: { type: "user", payload: { text: "First request" } },
  });
  await f.emit("session.next.prompt.admitted", {
    sessionID,
    prompt: "First request",
  });
  await prompt({ sessionID, prompt: "Second request" });
  await second.promise;
  const submitted = received
    .filter((payload) => payload.hook_event_name === "user_prompt_submit")
    .map((payload) => [payload.sessionID, payload.prompt]);
  assert.deepEqual(submitted, [
    [sessionID, "First request"],
    [sessionID, "Second request"],
  ]);
});
