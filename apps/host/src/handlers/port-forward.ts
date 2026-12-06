import { createConnection, type Socket } from "node:net";
import {
  parsePortForwardRequest,
  type PortForwardResponse,
} from "@iori/protocol";
import type { NativeBiStream } from "../native.ts";
import { writeStreamFrame } from "../host-transport.ts";

export const PORT_FORWARD_MAX_STREAMS = 64;
export const PORT_FORWARD_MAX_STREAMS_PER_CONNECTION = 32;
const RELAY_CHUNK_BYTES = 64 * 1024;
const DEVICE_ERROR = "Device is not registered.";
const PORT_ERROR = "Invalid port.";
const LIMIT_ERROR = "Too many forwarded connections.";
const CONNECT_ERROR = "Could not connect to the port.";

export interface PortForwardHost {
  store: { isRegistered(publicKey: string): boolean };
}

export interface PortForwardSession {
  readonly publicKey: string;
}

/**
 * Holds the Host-wide and per-connection number of open tunnels. The returned
 * function releases the slot once; calling it again changes nothing.
 */
export class PortForwardLimiter {
  private readonly totalLimit: number;
  private readonly connectionLimit: number;
  private total = 0;
  private readonly connections = new WeakMap<object, number>();

  constructor(
    totalLimit = PORT_FORWARD_MAX_STREAMS,
    connectionLimit = PORT_FORWARD_MAX_STREAMS_PER_CONNECTION,
  ) {
    this.totalLimit = totalLimit;
    this.connectionLimit = connectionLimit;
  }

  acquire(connection: object): (() => void) | undefined {
    if (this.total >= this.totalLimit) return undefined;
    const open = this.connections.get(connection) ?? 0;
    if (open >= this.connectionLimit) return undefined;
    this.total += 1;
    this.connections.set(connection, open + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.total -= 1;
      const remaining = (this.connections.get(connection) ?? 1) - 1;
      if (remaining === 0) this.connections.delete(connection);
      else this.connections.set(connection, remaining);
    };
  }
}

const limiter = new PortForwardLimiter();

export async function handlePortForward(
  host: PortForwardHost,
  session: PortForwardSession,
  stream: NativeBiStream,
  frame: unknown,
  tunnels: PortForwardLimiter = limiter,
): Promise<void> {
  if (!host.store.isRegistered(session.publicKey)) {
    await reject(stream, DEVICE_ERROR);
    return;
  }
  let port: number;
  try {
    port = parsePortForwardRequest(frame).port;
  } catch {
    await reject(stream, PORT_ERROR);
    return;
  }
  const release = tunnels.acquire(session);
  if (!release) {
    await reject(stream, LIMIT_ERROR);
    return;
  }
  try {
    await forward(stream, port);
  } finally {
    release();
  }
}

async function reject(stream: NativeBiStream, error: string): Promise<void> {
  const response: PortForwardResponse = { ok: false, error };
  try {
    await writeStreamFrame(stream, response);
  } catch {
    return;
  }
  await stream.finish().catch(() => undefined);
  await stream.stop(0).catch(() => undefined);
}

async function forward(stream: NativeBiStream, port: number): Promise<void> {
  let socket: Socket;
  try {
    socket = await connectLoopback(port);
  } catch {
    await reject(stream, CONNECT_ERROR);
    return;
  }
  // Keep an early socket failure from reaching the process before relay
  // attaches its own handler.
  socket.on("error", () => undefined);
  try {
    await writeStreamFrame(stream, { ok: true } satisfies PortForwardResponse);
  } catch {
    socket.destroy();
    return;
  }
  await relay(stream, socket);
}

async function connectLoopback(port: number): Promise<Socket> {
  try {
    return await connectTo("127.0.0.1", port);
  } catch (error) {
    if (!isAddressUnavailable(error)) throw error;
    return connectTo("::1", port);
  }
}

function isAddressUnavailable(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ECONNREFUSED" || code === "EADDRNOTAVAIL";
}

function connectTo(host: string, port: number): Promise<Socket> {
  return new Promise<Socket>((resolve, reject) => {
    const socket = createConnection({ host, port });
    const onConnect = () => {
      socket.off("error", onError);
      resolve(socket);
    };
    const onError = (error: Error) => {
      socket.off("connect", onConnect);
      socket.destroy();
      reject(error);
    };
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
}

async function relay(stream: NativeBiStream, socket: Socket): Promise<void> {
  let failed = false;
  let active = true;
  let pending = Promise.resolve();
  const closed = new Promise<void>((resolve) => {
    if (socket.destroyed) {
      resolve();
      return;
    }
    socket.once("close", () => resolve());
  });

  socket.on("data", (chunk) => {
    if (!active) return;
    // A paused socket stops reading the TCP peer while the QUIC stream takes
    // the previous chunk.
    socket.pause();
    pending = pending
      .then(() => stream.write(chunk))
      .catch(() => {
        failed = true;
        active = false;
        socket.destroy();
      })
      .finally(() => {
        if (!socket.destroyed) socket.resume();
      });
  });
  socket.on("error", () => {
    failed = true;
    active = false;
    socket.destroy();
  });

  const reading = (async () => {
    try {
      for (;;) {
        const chunk = await stream.read(RELAY_CHUNK_BYTES);
        if (chunk === null) {
          // The Client finished its request direction. The TCP peer may still
          // have a response to send, so end only the write half and keep
          // reading until it closes.
          socket.end();
          return;
        }
        if (!(await writeSocket(socket, chunk))) {
          failed = true;
          socket.destroy();
          return;
        }
      }
    } catch {
      socket.destroy();
    }
  })();

  await closed;
  active = false;
  await pending.catch(() => undefined);
  if (failed) await stream.reset(0).catch(() => undefined);
  else await stream.finish().catch(() => undefined);
  // Unblock a read still waiting for the Client after the TCP peer is gone.
  await stream.stop(0).catch(() => undefined);
  await reading.catch(() => undefined);
}

function writeSocket(socket: Socket, chunk: Buffer): Promise<boolean> {
  if (socket.destroyed) return Promise.resolve(false);
  if (socket.write(chunk)) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const done = (written: boolean) => {
      socket.off("drain", onDrain);
      socket.off("close", onClose);
      socket.off("error", onError);
      resolve(written);
    };
    const onDrain = () => done(true);
    const onClose = () => done(false);
    const onError = () => done(false);
    socket.on("drain", onDrain);
    socket.on("close", onClose);
    socket.on("error", onError);
    if (socket.destroyed) done(false);
  });
}
