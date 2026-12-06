import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { encodeFrame } from "../../packages/protocol/src/index.ts";
import { loadNativeAddon } from "../../apps/host/src/native.ts";
import { localInvite } from "../../verification/host/client.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

const utf8 = new TextDecoder("utf-8", { fatal: true });

function frameBytes(value) {
  return Buffer.from(encodeFrame(value));
}

async function readExactly(stream, length, allowEnd = false) {
  const chunks = [];
  let received = 0;
  while (received < length) {
    const chunk = await stream.read(length - received);
    if (chunk === null) {
      if (allowEnd && received === 0) return null;
      throw new Error("the stream ended in the middle of a frame");
    }
    chunks.push(chunk);
    received += chunk.length;
  }
  return Buffer.concat(chunks, length);
}

/** Read one length-prefixed frame without consuming the relayed bytes after it. */
async function readFrame(stream) {
  const header = await readExactly(stream, 4, true);
  if (header === null) return null;
  return JSON.parse(
    utf8.decode(await readExactly(stream, header.readUInt32BE())),
  );
}

async function readToEnd(stream) {
  const chunks = [];
  for (;;) {
    const chunk = await stream.read(64 * 1024);
    if (chunk === null) return Buffer.concat(chunks);
    chunks.push(chunk);
  }
}

async function connectPeer({ publicKey, addresses }) {
  const addon = loadNativeAddon();
  const identity = addon.generateIdentity();
  const endpoint = await addon.Endpoint.bind(identity.secretKey, ["0.0.0.0:0"]);
  identity.secretKey.fill(0);
  try {
    const peer = await endpoint.connect(
      Buffer.from(publicKey, "hex"),
      addresses,
    );
    let closed = false;
    return {
      async pair(secret) {
        const stream = await peer.openBi();
        try {
          await stream.write(
            frameBytes({
              kind: "request",
              operationId: randomUUID(),
              method: "pair",
              params: { secret, deviceName: "Port Forward E2E" },
            }),
          );
          await stream.finish();
          const response = await readFrame(stream);
          assert.equal(
            response?.ok,
            true,
            "the test Client could not register",
          );
          return response;
        } finally {
          await stream.stop(0).catch(() => undefined);
        }
      },
      async openPort(port) {
        const stream = await peer.openBi();
        await stream.write(frameBytes({ kind: "port-forward", port }));
        return stream;
      },
      async close() {
        if (closed) return;
        closed = true;
        peer.close(0, Buffer.from("cleanup"));
        await endpoint.close();
      },
    };
  } catch (error) {
    await endpoint.close();
    throw error;
  }
}

test("登録済みClientはポート転送のストリームでローカルHTTPの本文を受け取る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const server = createServer((request, response) => {
      const body = `forwarded ${request.url}`;
      response.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
      });
      response.end(body);
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address !== null && typeof address !== "string");
    const invite = await localInvite(dataRoot);
    const registered = await connectPeer({
      publicKey: invite.hostKey,
      addresses: invite.addresses,
    });
    let stream;
    try {
      stage("招待でClientを登録する");
      const paired = await registered.pair(invite.secret);
      assert.equal(paired.result.host.portForwardingAvailable, true);
      const events = await client.events();
      const snapshot = await events.waitFor(
        (event) => event.type === "snapshot",
      );
      assert.equal(snapshot.host.portForwardingAvailable, true);
      const info = await client.request("host.info");
      assert.equal(info.portForwardingAvailable, true);
      stage("登録済みClientからポート転送のストリームを開く");
      stream = await registered.openPort(address.port);
      assert.deepEqual(await readFrame(stream), { ok: true });
      stage("転送した接続へHTTPリクエストを送り送信側を閉じる");
      await stream.write(
        Buffer.from(
          `GET /health HTTP/1.1\r\nHost: 127.0.0.1:${address.port}\r\nConnection: close\r\n\r\n`,
        ),
      );
      await stream.finish();
      stage("片方向を閉じた後もHTTPの応答本文を受け取る");
      const response = (await readToEnd(stream)).toString();
      const [head, body] = response.split("\r\n\r\n");
      assert.match(head, /^HTTP\/1\.1 200 /u);
      assert.equal(body, "forwarded /health");
    } finally {
      await stream?.stop(0).catch(() => undefined);
      await registered.close();
      await new Promise((resolve) => server.close(() => resolve()));
    }
  }));

test("未登録Clientと範囲外ポートの転送をHostは拒否する", (t) =>
  runHostTest(t, async ({ client, stage }) => {
    const info = await client.request("host.info");
    const stranger = await connectPeer({
      publicKey: info.publicKey,
      addresses: info.addresses,
    });
    try {
      stage("未登録Clientのポート転送を拒む");
      const strangerStream = await stranger.openPort(1);
      try {
        const rejected = await readFrame(strangerStream);
        assert.equal(rejected?.ok, false);
      } finally {
        await strangerStream.stop(0).catch(() => undefined);
      }
    } finally {
      await stranger.close();
    }
    stage("登録済みClientの範囲外ポートを拒む");
    const registered = await connectPeer({
      publicKey: info.publicKey,
      addresses: info.addresses,
    });
    let stream;
    try {
      const { invite: currentInvite } = await client.request("invite.create");
      await registered.pair(currentInvite.secret);
      stream = await registered.openPort(0);
      const rejected = await readFrame(stream);
      assert.equal(rejected?.ok, false);
    } finally {
      await stream?.stop(0).catch(() => undefined);
      await registered.close();
    }
  }));
