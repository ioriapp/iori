import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { openConnection } from "./connection.ts";
import { createDevicesRepository } from "./devices.ts";

const host = {
  publicKey: "host",
  hostName: "Host",
  defaultHostName: "Host",
  os: "linux",
};

function operation(clientPublicKey: string) {
  return { clientPublicKey, operationId: randomUUID() };
}

function registeredPhone(t: TestContext) {
  const connection = openConnection(":memory:");
  t.after(() => connection.database.close());
  const store = createDevicesRepository(connection);

  function invite(now: number) {
    const secret = randomBytes(32).toString("base64url");
    const response = store.createInvite(
      operation("host"),
      host,
      [],
      secret,
      now,
    );
    assert.ok(response.ok);
    return response.result.invite;
  }

  function register(key: string, name: string, now: number) {
    const { secret } = invite(now);
    const { response } = store.pair(
      operation(key),
      host,
      [],
      name,
      secret,
      now,
    );
    assert.ok(response.ok);
    return response.result.device;
  }

  const phone = register("phone", "Phone", 100);
  return { store, database: connection.database, invite, register, phone };
}

test("同じ公開鍵で再登録するとデバイス名だけが変わり、登録日時と一覧の順序は変わらない", (t) => {
  const { store, database, invite, register, phone } = registeredPhone(t);
  const tablet = register("tablet", "Tablet", 200);
  const pc = register("pc", "PC", 200);
  const { secret } = invite(300);
  const context = operation(phone.publicKey);
  const pair = () => store.pair(context, host, [], "Mobile", secret, 300);
  const { response, event } = pair();
  const renamed = { ...phone, name: "Mobile" };
  assert.ok(response.ok);
  assert.deepEqual(response.result.device, renamed);
  assert.ok(event?.type === "device.registered");
  assert.deepEqual(event.device, renamed);
  assert.equal(store.currentInvite(), undefined);
  assert.deepEqual(pair(), { response });

  const row = database
    .prepare("SELECT name, registered_at FROM devices WHERE public_key = ?")
    .get(phone.publicKey);
  assert.equal(row?.name, renamed.name);
  assert.equal(row?.registered_at, phone.registeredAt);
  const list = store.devices(pc.publicKey);
  assert.ok(list.ok);
  assert.deepEqual(list.result.devices, [renamed, pc, tablet]);
});

test("登録済みのデバイスでも有効期限に達した招待での再登録は拒否する", (t) => {
  const { store, invite, phone } = registeredPhone(t);
  const { secret, expiresAt } = invite(200);
  const { response } = store.pair(
    operation(phone.publicKey),
    host,
    [],
    "Mobile",
    secret,
    expiresAt,
  );
  assert.deepEqual(response, { ok: false, error: { code: "invite_rejected" } });
  assert.deepEqual(store.listDevices(), [phone]);
});

test("解除後に同じ公開鍵で登録すると新しい登録日時を記録する", (t) => {
  const { store, register, phone } = registeredPhone(t);
  const pc = register("pc", "PC", 200);
  assert.ok(store.revoke(operation(pc.publicKey), phone.publicKey).response.ok);
  const registered = register(phone.publicKey, phone.name, 300);
  assert.equal(registered.registeredAt, 300);
  assert.deepEqual(store.listDevices(), [pc, registered]);
});
