import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TeamNotifyBroker, type TeamNotifyAck } from "./team-notify-broker.ts";
import { teamOfficialNotice } from "@iori/protocol";

test("通知の接続先は本人限定で、再登録・削除で旧経路を失効し、端末ごとに最後の受信者だけに届ける", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-notify-"));
  const broker = new TeamNotifyBroker(join(root, "cli-notifications"));
  const original = process.env.IORI_CLI_NOTIFY_FILE;
  t.after(async () => {
    if (original === undefined) delete process.env.IORI_CLI_NOTIFY_FILE;
    else process.env.IORI_CLI_NOTIFY_FILE = original;
    await broker.close();
    await rm(root, { recursive: true, force: true });
  });
  await broker.start();
  const { readNotifyEndpoint, notifyPoll, notifyAck, notifyClaim } =
    await import(new URL("./notify-client.mjs", import.meta.url).href);
  const batch = {
    batchId: "batch",
    count: 1,
    hasHealthCheck: false,
    text: teamOfficialNotice(1),
  };
  let available = false;
  const accepted: TeamNotifyAck[] = [];
  const opened = Promise.withResolvers<void>();
  const options = {
    cli: "actor",
    commandSession: "command",
    mode: "poll" as const,
    serial: async (action: () => void) => action(),
    valid: () => true,
    connected: opened.resolve,
    disconnected: () => {},
    sessionId: () => "active",
    take: () => (available ? batch : undefined),
    ack: (data: TeamNotifyAck) => accepted.push(data),
  };
  const { file } = broker.register("terminal", options);
  if (process.platform !== "win32") {
    assert.equal((await stat(broker.directory)).mode & 0o777, 0o700);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
  process.env.IORI_CLI_NOTIFY_FILE = file;
  const { url } = await readNotifyEndpoint();
  assert.match(
    url,
    new RegExp(`^http://127\\.0\\.0\\.1:${broker.port}/[a-f0-9]{64}$`),
  );
  assert.equal((await fetch(url + "/poll")).status, 404);
  const post = (path: string, body = "{}") =>
    fetch(path, { method: "POST", body });
  assert.equal((await post(url + "bad/poll")).status, 404);
  assert.equal((await post(url + "/poll", "あ".repeat(5500))).status, 413);
  const payload = { cli: options.cli, sessionId: "active" };
  assert.deepEqual(await notifyPoll({ ...payload, cli: "other" }), {
    kind: "revoked",
  });
  const first = notifyPoll(payload);
  await opened.promise;
  const second = notifyPoll({ ...payload, sessionId: "new" });
  assert.deepEqual(await first, { kind: "superseded" });
  available = true;
  broker.notifyAvailable("terminal");
  assert.deepEqual(await second, {
    kind: "deliver",
    ...batch,
  });
  const ack = {
    batchId: batch.batchId,
    status: "accepted",
    sessionId: "active",
  };
  assert.deepEqual(await notifyAck(ack), { ok: true });
  assert.deepEqual(accepted, [ack]);

  const { wake } = broker.register("terminal", {
    ...options,
    mode: "claude-file-changed",
  });
  assert.ok(wake);
  const next = await readNotifyEndpoint();
  assert.notEqual(next.url, url);
  assert.equal((await post(url + "/poll")).status, 404);
  const claim = { ...payload, filePath: wake };
  assert.deepEqual(await notifyClaim({ ...claim, sessionId: "old" }), {
    wake: false,
  });
  assert.deepEqual(await notifyClaim({ ...claim, filePath: wake + ".old" }), {
    wake: false,
  });
  assert.deepEqual(await notifyClaim(claim), { wake: true, ...batch });
  const reconnect = Promise.withResolvers<void>();
  const poll = broker.register("poll", {
    ...options,
    connected: reconnect.resolve,
  });
  available = false;
  const pending = notifyPoll(payload, undefined, poll.file);
  await reconnect.promise;
  const inode = (await stat(wake)).ino;
  await broker.close();
  assert.equal(await pending, undefined);
  assert.equal((await stat(wake)).ino, inode);
  await assert.rejects(stat(file), { code: "ENOENT" });
  await broker.start();
  const reconnected = Promise.withResolvers<void>();
  broker.register("poll", { ...options, connected: reconnected.resolve });
  const active = notifyPoll(payload, undefined, poll.file);
  await reconnected.promise;
  broker.remove("poll");
  assert.deepEqual(await active, { kind: "revoked" });
  available = true;
  broker.register("terminal", { ...options, mode: "claude-file-changed" });
  assert.notEqual((await readNotifyEndpoint()).url, next.url);
  assert.equal((await stat(wake)).ino, inode);
  assert.deepEqual(await notifyClaim(claim), { wake: true, ...batch });
  const current = await readNotifyEndpoint();
  broker.remove("terminal");
  assert.equal((await post(current.url + "/claim")).status, 404);

  await assert.rejects(stat(file), { code: "ENOENT" });
  await assert.rejects(stat(wake), { code: "ENOENT" });
});
