import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  createStreamFrameReader,
  writeStreamFrame,
} from "../../apps/host/src/host-transport.ts";
import { loadNativeAddon } from "../../apps/host/src/native.ts";
import { parseResponse } from "../../packages/protocol/src/index.ts";
import { localInvite } from "../../verification/host/client.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

// connectClient registers automatically, so use a new connection to observe both
// the pre-registration denial and the actual pair response.
async function withNewClient(invite, body) {
  const addon = loadNativeAddon();
  const identity = addon.generateIdentity();
  const endpoint = await addon.Endpoint.bind(identity.secretKey, ["0.0.0.0:0"]);
  identity.secretKey.fill(0);
  try {
    const peer = await endpoint.connect(
      Buffer.from(invite.hostKey, "hex"),
      invite.addresses,
    );
    try {
      await body(async (method, params) => {
        const stream = await peer.openBi();
        await writeStreamFrame(stream, {
          kind: "request",
          operationId: randomUUID(),
          method,
          params,
        });
        await stream.finish();
        const read = createStreamFrameReader(stream);
        const response = parseResponse(method, await read());
        await read();
        return response;
      });
    } finally {
      peer.close(0, Buffer.from("cleanup"));
    }
  } finally {
    await endpoint.close();
  }
}

function assertNames(host, expected) {
  assert.equal(host.hostName, expected.hostName);
  assert.equal(host.defaultHostName, expected.defaultHostName);
  assert.equal(host.customHostName, expected.customHostName);
}

test("Host名は登録済みの端末から変更でき、招待と別の端末にも反映される", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("初期のHost情報とスナップショットには既定名がある");
    const info = await client.request("host.info");
    const { defaultHostName } = info;
    assert.ok(defaultHostName);
    const defaults = { hostName: defaultHostName, defaultHostName };
    assertNames(info, defaults);
    const events = await client.events();
    const snapshot = await events.waitFor((event) => event.type === "snapshot");
    assertNames(snapshot.host, defaults);

    stage("招待には任意名を使う");
    const name = defaultHostName === "開発用PC" ? "仕事用PC" : "開発用PC";
    const custom = { hostName: name, defaultHostName, customHostName: name };
    assert.deepEqual(await client.request("host.name.set", { name }), custom);
    assert.equal((await localInvite(dataRoot)).hostName, name);
    const { invite } = await client.request("invite.create");
    assert.equal(invite.hostName, name);

    await withNewClient(invite, async (request) => {
      stage("未登録の端末はHost名を変更できない");
      assert.deepEqual(await request("host.name.set", { name: "未登録" }), {
        ok: false,
        error: { code: "not_registered" },
      });
      stage("登録の応答に最新のHost名が含まれる");
      const paired = await request("pair", {
        secret: invite.secret,
        deviceName: "Tablet",
      });
      assert.ok(paired.ok);
      assertNames(paired.result.host, custom);

      stage("既定名と同じ任意名を固定して元の端末に通知する");
      const fixed = { ...defaults, customHostName: defaultHostName };
      assert.deepEqual(
        await request("host.name.set", { name: defaultHostName }),
        {
          ok: true,
          result: fixed,
        },
      );
      assert.deepEqual(
        await events.waitFor(
          (event) =>
            event.type === "host.name" &&
            event.customHostName === defaultHostName,
        ),
        { type: "host.name", ...fixed },
      );
      assertNames(await client.request("host.info"), fixed);
    });
  }));

test("Host名は再起動後も残り、不正な値では変わらず、解除すると既定名に戻る", (t) =>
  runHostTest(t, async ({ client, restart, stage }) => {
    stage("任意名を保存して再起動する");
    const name = "作業用 🖥️";
    const saved = await client.request("host.name.set", { name });
    client = await restart();
    assertNames(await client.request("host.info"), saved);
    assert.equal(saved.customHostName, name);

    stage("不正な名前を拒否して保存済みの名前を保つ");
    for (const invalid of ["a".repeat(64), "a\0b", ""]) {
      await assert.rejects(
        client.request("host.name.set", { name: invalid }),
        /invalid_request/u,
      );
    }
    assertNames(await client.request("host.info"), saved);

    stage("任意名を解除し、再起動後も既定名を使う");
    const defaults = {
      hostName: saved.defaultHostName,
      defaultHostName: saved.defaultHostName,
    };
    assert.deepEqual(await client.request("host.name.set", {}), defaults);
    client = await restart();
    assertNames(await client.request("host.info"), defaults);
  }));
