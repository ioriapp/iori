import assert from "node:assert/strict";
import { createServer, type Server, type Socket } from "node:net";
import test, { type TestContext } from "node:test";
import { decodeFrame } from "@iori/protocol";
import type { NativeBiStream } from "../native.ts";
import {
  PortForwardLimiter,
  handlePortForward,
  type PortForwardHost,
  type PortForwardSession,
} from "./port-forward.ts";

class TestStream implements NativeBiStream {
  readonly writes: Buffer[] = [];
  finished = false;
  resetCode: number | undefined;
  stopCode: number | undefined;
  private readonly chunks: Buffer[] = [];
  private ended = false;
  private readonly waiting: (() => void)[] = [];

  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.wake();
  }

  end(): void {
    this.ended = true;
    this.wake();
  }

  async read(): Promise<Buffer | null> {
    for (;;) {
      if (this.stopCode !== undefined) {
        throw new Error("stream receive was stopped");
      }
      const chunk = this.chunks.shift();
      if (chunk !== undefined) return chunk;
      if (this.ended) return null;
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
  }

  async write(bytes: Buffer): Promise<void> {
    if (this.finished || this.resetCode !== undefined) {
      throw new Error("stream send was reset");
    }
    this.writes.push(Buffer.from(bytes));
  }

  async finish(): Promise<void> {
    this.finished = true;
    this.wake();
  }

  async reset(code: number): Promise<void> {
    this.resetCode = code;
    this.wake();
  }

  async stop(code: number): Promise<void> {
    this.stopCode = code;
    this.wake();
  }

  async bytesRead(): Promise<number> {
    return 0;
  }

  async stopped(): Promise<void> {
    return new Promise<void>(() => undefined);
  }

  private wake(): void {
    for (const resolve of this.waiting.splice(0)) resolve();
  }
}

const host: PortForwardHost = {
  store: { isRegistered: () => true },
};
const registeredSession: PortForwardSession = { publicKey: "a".repeat(64) };

function request(port: number) {
  return { kind: "port-forward", port };
}

function firstFrame(stream: TestStream): unknown {
  const bytes = Buffer.concat(stream.writes);
  assert.ok(bytes.byteLength >= 4, "the Host sent no response frame");
  const length = bytes.readUInt32BE(0);
  assert.ok(bytes.byteLength >= 4 + length, "the response frame is incomplete");
  return decodeFrame(bytes.subarray(4, 4 + length));
}

function rawWrites(stream: TestStream): Buffer {
  const bytes = Buffer.concat(stream.writes);
  assert.ok(bytes.byteLength >= 4);
  return bytes.subarray(4 + bytes.readUInt32BE(0));
}

async function startEchoServer(t: TestContext): Promise<number> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    socket.on("data", (chunk) => socket.write(chunk));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  return address.port;
}

test("登録済みClientの最初のフレームをローカルTCPへ中継する", async (t) => {
  const port = await startEchoServer(t);
  const tunnels = new PortForwardLimiter(1, 1);
  const stream = new TestStream();
  const handled = handlePortForward(
    host,
    registeredSession,
    stream,
    request(port),
    tunnels,
  );

  await t.waitFor(() => assert.ok(stream.writes.length > 0));
  assert.deepEqual(firstFrame(stream), { ok: true });
  stream.push(Buffer.from("hello"));
  await t.waitFor(() => assert.equal(rawWrites(stream).toString(), "hello"));

  stream.end();
  await handled;
  assert.equal(stream.finished, true);
  assert.equal(stream.resetCode, undefined);
  const released = tunnels.acquire({});
  assert.ok(released);
});

test("未登録のClientからはポートへ接続しない", async () => {
  const tunnels = new PortForwardLimiter(1, 1);
  const stream = new TestStream();
  await handlePortForward(
    { store: { isRegistered: () => false } },
    registeredSession,
    stream,
    request(1),
    tunnels,
  );
  assert.deepEqual(firstFrame(stream), {
    ok: false,
    error: "Device is not registered.",
  });
  assert.equal(stream.finished, true);
  const released = tunnels.acquire({});
  assert.ok(released);
});

test("範囲外のポートは接続せずに断る", async () => {
  const tunnels = new PortForwardLimiter(1, 1);
  for (const port of [0, 65_536, 1.5]) {
    const stream = new TestStream();
    await handlePortForward(
      host,
      registeredSession,
      stream,
      request(port),
      tunnels,
    );
    assert.deepEqual(firstFrame(stream), { ok: false, error: "Invalid port." });
    assert.equal(stream.finished, true);
  }
  const released = tunnels.acquire({});
  assert.ok(released);
});

test("接続先が無いときは接続失敗を1フレームで返す", async () => {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== "string");
  await new Promise<void>((resolve) => server.close(() => resolve()));

  const tunnels = new PortForwardLimiter(1, 1);
  const stream = new TestStream();
  await handlePortForward(
    host,
    registeredSession,
    stream,
    request(address.port),
    tunnels,
  );
  assert.deepEqual(firstFrame(stream), {
    ok: false,
    error: "Could not connect to the port.",
  });
  assert.equal(stream.finished, true);
  const released = tunnels.acquire({});
  assert.ok(released);
});

test("Host全体と接続ごとの上限を超えたストリームを待たせず断る", async (t) => {
  const port = await startEchoServer(t);
  const tunnels = new PortForwardLimiter(2, 1);
  const first = new TestStream();
  const firstHandled = handlePortForward(
    host,
    registeredSession,
    first,
    request(port),
    tunnels,
  );
  await t.waitFor(() => assert.ok(first.writes.length > 0));
  assert.deepEqual(firstFrame(first), { ok: true });

  const sameConnection = new TestStream();
  await handlePortForward(
    host,
    registeredSession,
    sameConnection,
    request(port),
    tunnels,
  );
  assert.deepEqual(firstFrame(sameConnection), {
    ok: false,
    error: "Too many forwarded connections.",
  });

  const otherSession: PortForwardSession = { publicKey: "b".repeat(64) };
  const second = new TestStream();
  const secondHandled = handlePortForward(
    host,
    otherSession,
    second,
    request(port),
    tunnels,
  );
  await t.waitFor(() => assert.ok(second.writes.length > 0));
  assert.deepEqual(firstFrame(second), { ok: true });

  const third = new TestStream();
  await handlePortForward(
    host,
    { publicKey: "c".repeat(64) },
    third,
    request(port),
    tunnels,
  );
  assert.deepEqual(firstFrame(third), {
    ok: false,
    error: "Too many forwarded connections.",
  });

  first.end();
  second.end();
  await Promise.all([firstHandled, secondHandled]);
  const releaseA = tunnels.acquire({});
  const releaseB = tunnels.acquire({});
  assert.ok(releaseA);
  assert.ok(releaseB);
  assert.equal(tunnels.acquire({}), undefined);
});
