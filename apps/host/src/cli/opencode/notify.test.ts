import assert from "node:assert/strict";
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

async function install(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "iori-opencode-notify-"));
  const env = {
    XDG_CONFIG_HOME: root,
    IORI_CLI_HOOK_URL: "http://127.0.0.1",
    IORI_CLI_APPROVAL_FILE: "",
    IORI_CLI_NOTIFY_FILE: join(root, "routes/parent.json"),
    IORI_CLI_NOTIFY_SESSION_ID: sessionID,
    IORI_TEAM_FILES_DIRECTORY: join(root, "team"),
  };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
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
  return { root, plugin, env, polls };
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
  } = {},
) {
  const { root, plugin, env, polls } = await install(t);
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
  const subscribed = Promise.withResolvers<void>();
  const rule = { action: "shell", resource: "*", effect: "ask" };
  stop = await plugin.setup({
    session: {
      hook: async () => {},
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
