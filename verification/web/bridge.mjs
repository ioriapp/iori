import { removalCommands } from "./host-removal-commands.mjs";
import { updateCommands } from "./updates.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { lookup } from "node:dns/promises";
import { createServer as createTcpServer, isIP } from "node:net";
import { WebSocket, WebSocketServer } from "ws";
import { loadNativeAddon } from "../../apps/host/src/native.ts";
import { openStorage } from "./storage.mjs";

const MAX_FRAME_BYTES = 4 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const string = (value) => {
  if (typeof value !== "string") throw new Error("expected a string");
  return value;
};
const record = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("expected an object");
  return value;
};

async function resolveAddresses(addresses) {
  if (!Array.isArray(addresses)) throw new Error("expected Host addresses");
  const result = [];
  for (const entry of addresses) {
    const match = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(string(entry));
    if (!match) throw new Error("invalid Host address");
    const host = match[1] ?? match[2];
    const port = Number(match[3]);
    if (port < 1 || port > 65535) throw new Error("invalid Host port");
    const resolved = isIP(host)
      ? [{ address: host }]
      : await lookup(host, { all: true });
    for (const { address } of resolved)
      result.push(`${isIP(address) === 6 ? `[${address}]` : address}:${port}`);
  }
  if (!result.length) throw new Error("no Host addresses were provided");
  return [...new Set(result)];
}

async function readExactly(stream, length, allowEnd = false) {
  const chunks = [];
  let received = 0;
  while (received < length) {
    const chunk = await stream.read(length - received);
    if (chunk === null) {
      if (allowEnd && received === 0) return null;
      throw new Error("stream ended in the middle of a frame");
    }
    chunks.push(chunk);
    received += chunk.length;
  }
  return Buffer.concat(chunks, length);
}
async function readFrame(stream, peer) {
  const header = await readExactly(stream, 4, true);
  if (header === null) return null;
  const length = header.readUInt32BE();
  if (length > MAX_FRAME_BYTES) {
    peer.close(0, Buffer.from("frame exceeds 4 MiB limit"));
    throw new Error("frame exceeds 4 MiB limit");
  }
  return utf8.decode(await readExactly(stream, length));
}
function writeFrame(stream, json) {
  const bytes = Buffer.from(string(json));
  if (bytes.length > MAX_FRAME_BYTES)
    throw new Error("frame exceeds 4 MiB limit");
  const header = Buffer.alloc(4);
  header.writeUInt32BE(bytes.length);
  return stream.write(Buffer.concat([header, bytes]));
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

async function relayPort(socket, peer, remotePort) {
  let stream;
  let sendFinished = false;
  let completed = false;
  const cancel = () => {
    if (stream && !completed)
      void Promise.allSettled([
        ...(sendFinished ? [] : [stream.reset(0)]),
        stream.stop(0),
      ]);
  };
  const closed = (hadError) => {
    if (hadError || !socket.readableEnded || !socket.writableFinished) cancel();
  };
  socket.on("error", () => socket.destroy());
  socket.once("close", closed);
  try {
    if (!peer) return;
    stream = await peer.openBi();
    if (socket.destroyed) return;
    await writeFrame(
      stream,
      JSON.stringify({ kind: "port-forward", port: remotePort }),
    );
    if (JSON.parse(await readFrame(stream, peer))?.ok !== true) return;
    await Promise.all([
      (async () => {
        for await (const chunk of socket) await stream.write(chunk);
        await stream.finish();
        sendFinished = true;
      })(),
      (async () => {
        for (;;) {
          const chunk = await stream.read(64 * 1024);
          if (chunk === null) break;
          await new Promise((resolve, reject) => {
            socket.write(chunk, (error) => (error ? reject(error) : resolve()));
          });
        }
        socket.end();
      })(),
    ]);
    completed = true;
  } catch {
    // A rejected stream or socket ends this TCP connection, not the listener.
  } finally {
    if (!completed) {
      cancel();
      socket.destroy();
    }
    socket.off("close", closed);
  }
}

function requestFaults() {
  const active = new Map();
  const keyFor = (method, hostKey) => JSON.stringify([method, hostKey ?? null]);
  const install = async (method, hostKey, fault) => {
    const key = keyFor(method, hostKey);
    await active.get(key)?.clear();
    fault.clear = async () => {
      if (active.get(key) === fault) active.delete(key);
      fault.unblock?.();
    };
    active.set(key, fault);
    return fault;
  };
  const faults = {
    async failNative(command, { scope } = {}) {
      return install("native:" + command, scope, { kind: "fail", count: 0 });
    },
    async fail(method, { hostKey } = {}) {
      return install(method, hostKey, { kind: "fail", count: 0 });
    },
    async count(method, { hostKey } = {}) {
      return install(method, hostKey, { kind: "count", count: 0 });
    },
    async hold(method, { hostKey } = {}) {
      let unblock;
      const ready = new Promise((resolve) => {
        unblock = resolve;
      });
      const hold = await install(method, hostKey, {
        kind: "hold",
        ready,
        unblock,
      });
      hold.release = () => hold.clear();
      return hold;
    },
    async holdResponse(method, { hostKey } = {}) {
      let notify, unblock;
      const ready = new Promise((resolve) => {
        notify = resolve;
      });
      const released = new Promise((resolve) => {
        unblock = resolve;
      });
      const hold = await install(method, hostKey, {
        kind: "holdResponse",
        ready,
        released,
        notify,
        unblock,
      });
      hold.release = () => hold.clear();
      return hold;
    },
    async dropResponse(method, { hostKey } = {}) {
      return install(method, hostKey, { kind: "dropResponse" });
    },
    async holdNative(command) {
      let notify, unblock;
      const ready = new Promise((resolve) => {
        notify = resolve;
      });
      const released = new Promise((resolve) => {
        unblock = resolve;
      });
      const hold = await install(`native:${command}`, undefined, {
        kind: "holdNative",
        ready,
        released,
        notify,
        unblock,
      });
      hold.release = () => hold.clear();
      return hold;
    },
    async clear() {
      await Promise.all([...active.values()].map((fault) => fault.clear()));
    },
  };
  return {
    faults,
    async interceptNative(command, { scope } = {}) {
      const fault =
        active.get(keyFor("native:" + command, scope)) ??
        active.get(keyFor("native:" + command));
      if (!fault) return;
      if (fault.kind === "holdNative") {
        fault.notify();
        await fault.released;
        return;
      }
      fault.count++;
      // Match a rejected native command, rather than a Host response envelope.
      throw new Error("view database is unavailable");
    },
    async intercept(method, hostKey) {
      const fault =
        active.get(keyFor(method, hostKey)) ?? active.get(keyFor(method));
      if (!fault) return {};
      if (fault.kind === "hold") await fault.ready;
      if (fault.kind === "fail") {
        fault.count++;
        // host.ts sends this envelope when request handling throws.
        return {
          failure: JSON.stringify({
            ok: false,
            error: { code: "internal_error" },
          }),
        };
      }
      if (fault.kind === "count") fault.count++;
      if (fault.kind === "dropResponse") await fault.clear();
      return { fault };
    },
  };
}

// One browser connection owns its iroh connections/streams. Page closure detaches,
// but never closes the Host's PTYs. Storage/identity are shared by this dev Client.
function session(
  ws,
  endpoint,
  storage,
  interceptRequest,
  interceptNative,
  onRequest,
  onResponse,
  transformResponse,
  onEvent,
  onHostEventStream,
  onTerminalEvent,
  isOffline,
  updateSource,
  updateDownload = false,
  hostUninstall = false,
) {
  const connections = new Map();
  const byHost = new Map();
  const streams = new Map();
  const earlyCancels = new Set();
  const forwards = new Map();
  let disposed = false;
  const emit = (event, payload) => {
    if (ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ event, payload }));
  };
  const connection = (id) => {
    const entry = connections.get(string(id));
    if (!entry) throw new Error("connection is not available");
    return entry;
  };
  const stop = async (entry) => {
    entry.cancelled = true;
    entry.ack?.();
    if (entry.stream && !entry.opening)
      await Promise.allSettled([
        entry.stream.stop(0),
        // FIN already handed the request to the Host. Resetting that send half
        // can replace FIN before it is read, corrupting a valid envelope.
        ...(entry.finished
          ? []
          : [entry.terminal ? entry.stream.finish() : entry.stream.reset(0)]),
      ]);
  };
  const register = (id) => {
    if (earlyCancels.delete(id)) throw new Error("read cancelled");
    const entry = {
      opening: true,
      finished: false,
      cancelled: false,
      stream: undefined,
      ack: undefined,
      writer: Promise.resolve(),
    };
    streams.set(id, entry);
    return entry;
  };
  const open = async (connectionId, id, json, finish) => {
    const peer = connection(connectionId);
    const entry = register(id);
    entry.connection = peer;
    try {
      entry.stream = await peer.openBi();
      // Complete the already-opened envelope before stopping it. Resetting a
      // half-written envelope is a malformed request on the real Host, not a
      // cancellation. No request is retried and no new stream is opened here.
      await writeFrame(entry.stream, json);
      if (finish) {
        await entry.stream.finish();
        entry.finished = true;
      }
      entry.opening = false;
      if (entry.cancelled || disposed) {
        await stop(entry);
        throw new Error("read cancelled");
      }
      return entry;
    } catch (error) {
      entry.opening = false;
      await stop(entry);
      if (streams.get(id) === entry) streams.delete(id);
      throw error;
    }
  };
  const receive = async (entry, id, connectionId, terminal) => {
    let reason = null;
    try {
      while (!entry.cancelled) {
        const json = await readFrame(entry.stream, entry.connection);
        if (json === null) break;
        if (terminal) {
          // Register the ack before emitting; never read ahead of xterm's apply.
          const applied = new Promise((resolve) => {
            entry.ack = resolve;
          });
          onTerminalEvent?.({
            stage: "receive",
            streamId: id,
            kind: JSON.parse(json).kind,
            terminalId: entry.terminalId,
            frame: JSON.parse(json),
          });
          emit("native://terminal-frame", { connectionId, streamId: id, json });
          await applied;
          entry.ack = undefined;
        } else {
          const payload = { connectionId, subscriptionId: id, json };
          onEvent?.(payload, (json) =>
            emit("native://stream", { ...payload, json }),
          );
          emit("native://stream", payload);
        }
      }
    } catch (error) {
      if (!entry.cancelled) reason = error.message;
    } finally {
      if (!terminal) {
        await stop(entry);
        if (streams.get(id) === entry) streams.delete(id);
      }
      emit(
        terminal ? "native://terminal-ended" : "native://subscription-ended",
        {
          connectionId,
          ...(terminal ? { streamId: id } : { subscriptionId: id }),
          reason,
        },
      );
    }
  };

  const forwardKey = (hostKey, remotePort) =>
    JSON.stringify([hostKey, remotePort]);
  const stopForward = async (key) => {
    const entry = forwards.get(key);
    if (!entry) return;
    entry.stopping ??= (async () => {
      await entry.ready.catch(() => {});
      if (forwards.get(key) !== entry) return;
      for (const socket of entry.sockets) socket.destroy();
      await new Promise((resolve) => entry.server.close(resolve));
      if (forwards.get(key) === entry) forwards.delete(key);
    })();
    return entry.stopping;
  };
  const stopHostForwards = (hostKey) =>
    Promise.all(
      [...forwards]
        .filter(([, entry]) => entry.hostKey === hostKey)
        .map(([key]) => stopForward(key)),
    );

  // Match the WebUI's per-field save in a single synchronous SQLite turn.
  const saveSettings = (scope, value) => {
    if (!Array.isArray(value?.changes)) return storage.save(scope, value);
    const saved = storage.load(scope) ?? {};
    for (const { path, value: next } of value.changes) {
      let target = saved;
      for (const key of path.slice(0, -1)) {
        if (!Object.hasOwn(target, key))
          Object.defineProperty(target, key, {
            value: {},
            enumerable: true,
            configurable: true,
            writable: true,
          });
        target = target[key];
      }
      const field = path.at(-1);
      if (next === undefined) delete target[field];
      else
        Object.defineProperty(target, field, {
          value: next,
          enumerable: true,
          configurable: true,
          writable: true,
        });
    }
    if (scope === "preferences" && saved.terminalInput)
      saved.terminalInput.desktopWidth ??= false;
    storage.save(scope, saved);
  };

  const commands = {
    ...updateCommands(updateSource, { download: updateDownload }),
    ...(hostUninstall ? removalCommands(onResponse) : {}),
    native_initial_state: (args) =>
      storage.initial({
        language: string(args.language),
        mobile: Boolean(args.mobile),
      }),
    native_save_host: ({ host, select }) => {
      record(host);
      string(host.publicKey);
      string(host.hostName);
      if (
        !Array.isArray(host.addresses) ||
        !host.addresses.every((a) => typeof a === "string")
      )
        throw new Error("expected Host addresses");
      storage.saveHost(host, Boolean(select));
    },
    native_load_view: ({ scope }) => storage.load("view:" + string(scope)),
    native_save_view: async ({ scope, value }) => {
      await interceptNative("native_save_view", { scope });
      const name = "view:" + string(scope);
      if (scope.startsWith("teams:") && scope.endsWith(":drafts"))
        saveSettings(name, value);
      else storage.save(name, value);
    },
    native_load_workspace_layout: ({ scopeKey }) =>
      storage.load("layout:" + string(scopeKey)),
    native_save_workspace_layout: ({ scopeKey, layout }) =>
      storage.save("layout:" + string(scopeKey), layout),
    native_load_client_preferences: () => storage.load("preferences"),
    native_save_client_preferences: ({ preferences }) =>
      saveSettings("preferences", preferences),
    // Installed-font stand-in for the development browser, which has no native
    // font enumeration. Keep these names aligned with the UI preview fixture.
    native_font_families: () => [
      "BIZ UDGothic",
      "Cascadia Code",
      "Cascadia Mono",
      "Consolas",
      "DejaVu Sans Mono",
      "Fira Mono",
      "FiraCode Nerd Font",
      "JetBrains Mono",
      "MS Gothic",
      "Noto Sans Mono",
      "Segoe UI",
      "Ubuntu Mono",
    ],
    native_scan_qr: () => {
      throw new Error("QR scanning is available on Android only");
    },
    native_back_default: () => {},
    native_notification_permission: () => "granted",
    native_connect: async ({ publicKey, addresses }) => {
      if (isOffline()) throw new Error("verification connection offline");
      const key = string(publicKey).toLowerCase();
      if (!/^[a-fA-F0-9]{64}$/.test(key))
        throw new Error("invalid Host public key");
      if (!byHost.has(key)) {
        const connecting = (async () => {
          const peer = await endpoint.connect(
            Buffer.from(key, "hex"),
            await resolveAddresses(addresses),
          );
          if (disposed || isOffline()) {
            peer.close(0, Buffer.from("browser closed"));
            throw new Error("browser closed");
          }
          // iroh authenticates the invited key, not the IP/name.
          if (peer.remotePublicKeyHex !== key) {
            peer.close(0, Buffer.from("unexpected Host identity"));
            throw new Error("Host identity did not match");
          }
          const connectionId = randomUUID();
          connections.set(connectionId, peer);
          void peer.closed().then((reason) => {
            if (connections.delete(connectionId)) {
              byHost.delete(key);
              if (reason.includes("not_registered")) void stopHostForwards(key);
              emit("native://disconnected", {
                connectionId,
                reason: reason.includes("not_registered")
                  ? "not_registered"
                  : reason,
              });
            }
          });
          return { connectionId };
        })();
        byHost.set(key, connecting);
        void connecting.catch(() => {
          if (byHost.get(key) === connecting) byHost.delete(key);
        });
      }
      return byHost.get(key);
    },
    native_port_forward_start: async ({ hostKey, remotePort }) => {
      string(hostKey);
      if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)
        throw new Error("Invalid port.");
      const key = forwardKey(hostKey, remotePort);
      while (forwards.get(key)?.stopping) await forwards.get(key).stopping;
      if (disposed) throw new Error("browser closed");
      const previous = forwards.get(key);
      if (previous) return previous.ready;
      const sockets = new Set();
      const server = createTcpServer({ allowHalfOpen: true }, (socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
        const peer = [...connections.values()].find(
          (peer) => peer.remotePublicKeyHex === hostKey,
        );
        void relayPort(socket, peer, remotePort);
      });
      const entry = { hostKey, sockets, server };
      entry.ready = (async () => {
        try {
          try {
            await listen(server, remotePort);
          } catch (error) {
            if (error.code !== "EADDRINUSE" && error.code !== "EACCES")
              throw error;
            await listen(server, 0);
          }
          return { hostKey, remotePort, localPort: server.address().port };
        } catch (error) {
          if (forwards.get(key) === entry) forwards.delete(key);
          throw error;
        }
      })();
      forwards.set(key, entry);
      return entry.ready;
    },
    native_port_forward_stop: ({ hostKey, remotePort }) =>
      stopForward(forwardKey(string(hostKey), remotePort)),
    native_port_forward_list: async () => {
      const ports = await Promise.all(
        [...forwards.values()]
          .filter((entry) => !entry.stopping)
          .map((entry) => entry.ready),
      );
      return ports.sort((a, b) =>
        a.hostKey < b.hostKey
          ? -1
          : a.hostKey > b.hostKey
            ? 1
            : a.remotePort - b.remotePort,
      );
    },
    native_disconnect: async ({ connectionId }) => {
      const peer = connections.get(string(connectionId));
      if (!peer) return;
      connections.delete(connectionId);
      for (const [key, pending] of byHost)
        void pending.then((value) => {
          if (
            value.connectionId === connectionId &&
            byHost.get(key) === pending
          )
            byHost.delete(key);
        });
      peer.close(0, Buffer.from("client disconnected"));
      await stopHostForwards(peer.remotePublicKeyHex);
    },
    native_request: async ({ connectionId, json, cancelKey }) => {
      const { method, params } = JSON.parse(json);
      const hostKey = connection(connectionId).remotePublicKeyHex;
      const { failure, fault } = await interceptRequest(method, hostKey);
      if (failure !== undefined) return failure;
      const replacement = onRequest?.(method, params);
      if (replacement !== undefined) return replacement;
      const id = cancelKey === undefined ? randomUUID() : string(cancelKey);
      const entry = await open(connectionId, id, json, true);
      try {
        const response = await readFrame(entry.stream, entry.connection);
        if (response === null)
          throw new Error("the response stream ended before a frame arrived");
        await onResponse?.(method, response);
        if (fault?.kind === "dropResponse")
          throw new Error("the response stream ended before a frame arrived");
        if (fault?.kind === "holdResponse") {
          fault.notify();
          await fault.released;
        }
        return transformResponse?.(method, response, hostKey) ?? response;
      } finally {
        await stop(entry);
        if (streams.get(id) === entry) streams.delete(id);
      }
    },
    native_subscribe: async ({ connectionId, json, cancelKey }) => {
      const id = cancelKey === undefined ? randomUUID() : string(cancelKey);
      // The Client selects its new subscription before opening the stream.
      // Older subscriptions may still deliver frames after this selection.
      if (JSON.parse(json).method === "events")
        onHostEventStream?.({ connectionId, subscriptionId: id }, (json) =>
          emit("native://stream", { connectionId, subscriptionId: id, json }),
        );
      const entry = await open(connectionId, id, json, true);
      void receive(entry, id, connectionId, false);
      return { subscriptionId: id };
    },
    native_cancel_stream: async ({ streamId }) => {
      const id = string(streamId);
      const entry = streams.get(id);
      if (entry) await stop(entry);
      else {
        earlyCancels.add(id);
        if (earlyCancels.size > 64)
          earlyCancels.delete(earlyCancels.values().next().value);
      }
    },
    native_terminal_open: async ({ connectionId, streamId, json }) => {
      const id = string(streamId);
      const previous = streams.get(id);
      if (previous) await stop(previous);
      const entry = await open(connectionId, id, json, false);
      entry.terminal = true;
      entry.terminalId = JSON.parse(json).terminalId;
      void receive(entry, id, connectionId, true);
    },
    native_terminal_acknowledge: ({ streamId }) => {
      onTerminalEvent?.({
        stage: "ack",
        streamId,
        waiting: Boolean(streams.get(string(streamId))?.ack),
        terminalId: streams.get(string(streamId))?.terminalId,
      });
      streams.get(string(streamId))?.ack?.();
    },
    native_terminal_write: ({ streamId, json }) => {
      const entry = streams.get(string(streamId));
      if (!entry || entry.cancelled)
        throw new Error("terminal stream is closed");
      const writing = entry.writer.then(() => writeFrame(entry.stream, json));
      entry.writer = writing.catch(() => {});
      return writing;
    },
    native_terminal_detach: async ({ streamId }) => {
      const id = string(streamId);
      const entry = streams.get(id);
      if (entry) {
        streams.delete(id);
        await stop(entry);
      }
    },
  };
  ws.on("message", (data) => {
    void (async () => {
      let id;
      try {
        const message = record(JSON.parse(data.toString()));
        if (!Number.isSafeInteger(message.id))
          throw new Error("invalid call id");
        id = message.id;
        if (!Object.hasOwn(commands, message.command))
          throw new Error("unsupported bridge command");
        await interceptNative(message.command);
        const result = await commands[message.command](record(message.args));
        if (ws.readyState === WebSocket.OPEN)
          ws.send(JSON.stringify({ id, result }));
      } catch (error) {
        // Preserve the cause, without appending the request's json or other arguments.
        if (ws.readyState === WebSocket.OPEN)
          ws.send(
            JSON.stringify({
              id,
              // JSON.parse errors can quote invitation-bearing input fragments.
              error:
                error instanceof SyntaxError
                  ? "開発用bridgeがJSONを読み取れませんでした。"
                  : error.message,
            }),
          );
      }
    })();
  });
  const close = async () => {
    disposed = true;
    await Promise.all([...forwards.keys()].map(stopForward));
    await Promise.all([...streams.values()].map(stop));
    for (const peer of connections.values())
      peer.close(0, Buffer.from("browser closed"));
    connections.clear();
    byHost.clear();
  };
  close.disconnect = async () => {
    const peers = [...connections.values()];
    for (const peer of peers)
      peer.close(0, Buffer.from("verification connection offline"));
    await Promise.all(peers.map((peer) => peer.closed()));
  };
  return close;
}

// Names a browser uses for this machine. A forwarded port changes the port in
// the page's address but not the name.
const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

// Loopback alone doesn't prevent a hostile web page from opening a socket. The
// page's origin must name this machine and be either the address the browser
// used to reach this server (a forwarded port changes it) or the configured one.
function trustedOrigin({ origin: sent, host }, configured) {
  if (typeof sent !== "string") return false;
  let hostname;
  try {
    ({ hostname } = new URL(sent));
  } catch {
    return false;
  }
  return (
    LOOPBACK_HOSTNAMES.has(hostname) &&
    (sent === configured || sent === `http://${host}`)
  );
}

// With httpServer, the bridge shares that server's port (the page server's)
// and answers only /bridge/<token>; its other upgrades stay with their owner.
// Its url is then that path, to resolve against the address the page was
// opened at. Without httpServer, the bridge listens on a port of its own.
export async function startBridge({
  storageRoot,
  origin,
  httpServer,
  onRequest,
  onResponse,
  transformResponse,
  onEvent,
  onHostEventStream,
  onTerminalEvent,
  updateSource,
  updateDownload = false,
  hostUninstall = false,
}) {
  const storage = await openStorage(storageRoot);
  const { faults, intercept, interceptNative } = requestFaults();
  const addon = loadNativeAddon();
  let endpoint, upgrade;
  const server =
    httpServer ??
    createServer((_request, response) => {
      response.writeHead(404).end();
    });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_FRAME_BYTES * 8,
  });
  const sessions = new Set();
  // Keep input connections alive until shutdown so FIN reaches the Host.
  const inputPeers = new Set();
  let offline = false;
  const token = randomBytes(32).toString("hex");
  try {
    // Match the product Client's endpoint(): both IP families on all interfaces,
    // with IPv4 fallback when IPv6 cannot bind. The shared Rust builder still
    // supplies iroh's authenticated, direct-only transport configuration.
    try {
      endpoint = await addon.Endpoint.bind(storage.identity.secretKey, [
        "0.0.0.0:0",
        "[::]:0",
      ]);
    } catch (ipv6Error) {
      try {
        endpoint = await addon.Endpoint.bind(storage.identity.secretKey, [
          "0.0.0.0:0",
        ]);
      } catch (ipv4Error) {
        throw new Error(
          `could not bind a network endpoint: ${ipv4Error.message}; IPv6 attempt: ${ipv6Error.message}`,
        );
      }
    }
    upgrade = (request, socket, head) => {
      if (httpServer && !request.url?.startsWith("/bridge/")) return;
      if (
        !trustedOrigin(request.headers, origin) ||
        request.url !== `/bridge/${token}`
      ) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        const close = session(
          ws,
          endpoint,
          storage,
          intercept,
          interceptNative,
          onRequest,
          onResponse,
          transformResponse,
          onEvent,
          onHostEventStream,
          onTerminalEvent,
          () => offline,
          updateSource,
          updateDownload,
          hostUninstall,
        );
        sessions.add(close);
        ws.on("error", () => {});
        ws.once("close", () => {
          void close().finally(() => sessions.delete(close));
        });
      });
    };
    server.on("upgrade", upgrade);
    if (!httpServer)
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
  } catch (error) {
    await endpoint?.close();
    storage.close();
    throw error;
  }
  return {
    faults,
    url: httpServer
      ? `/bridge/${token}`
      : `ws://127.0.0.1:${server.address().port}/bridge/${token}`,
    async sendTerminalInput(hostKey, addresses, terminalId, data) {
      const peer = await endpoint.connect(
        Buffer.from(hostKey, "hex"),
        await resolveAddresses(addresses),
      );
      inputPeers.add(peer);
      const stream = await peer.openBi();
      try {
        await writeFrame(
          stream,
          JSON.stringify({
            kind: "terminal",
            operationId: randomUUID(),
            action: "open",
            terminalId,
            viewId: randomUUID(),
            deviceClass: "desktop",
            cols: 80,
            rows: 24,
            snapshotMaxLines: 100,
            snapshotMaxBytes: 1048576,
            viewAttributes: {
              foreground: [255, 255, 255],
              background: [0, 0, 0],
              cursor: [255, 255, 255],
              ansi: Array.from({ length: 256 }, () => [0, 0, 0]),
              colorSchemeMode: "dark",
              cursorStyle: "block",
              cursorBlink: false,
            },
          }),
        );
        const snapshot = JSON.parse(await readFrame(stream, peer));
        if (snapshot.kind !== "terminal.snapshot")
          throw new Error(
            `terminal snapshot unavailable: ${snapshot.message ?? snapshot.kind}`,
          );
        await writeFrame(
          stream,
          JSON.stringify({ kind: "terminal.input", data }),
        );
        await stream.finish();
      } finally {
        await stream.stop(0);
      }
    },
    async requestHost(hostKey, addresses, method, params) {
      const peer = await endpoint.connect(
        Buffer.from(hostKey, "hex"),
        await resolveAddresses(addresses),
      );
      const stream = await peer.openBi();
      try {
        await writeFrame(
          stream,
          JSON.stringify({
            kind: "request",
            operationId: randomUUID(),
            method,
            params,
          }),
        );
        await stream.finish();
        return JSON.parse(await readFrame(stream, peer));
      } finally {
        await stream.stop(0);
        peer.close(0, Buffer.from("verification complete"));
      }
    },
    async setOffline(value) {
      offline = value;
      if (value) {
        await Promise.all([...sessions].map((close) => close.disconnect()));
      }
    },
    async close() {
      // Reject reconnects before terminating clients; teardown must not acquire a new socket.
      const socketsClosed = new Promise((resolve) => wss.close(resolve));
      await faults.clear();
      for (const ws of wss.clients) ws.terminate();
      try {
        await Promise.all([...sessions].map((close) => close()));
      } finally {
        for (const peer of inputPeers)
          peer.close(0, Buffer.from("verification complete"));
        inputPeers.clear();
      }
      await endpoint.close();
      await socketsClosed;
      if (httpServer) server.off("upgrade", upgrade);
      else await new Promise((resolve) => server.close(resolve));
      storage.close();
    },
  };
}
