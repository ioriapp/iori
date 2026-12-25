import { randomBytes, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import {
  chmodSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import terminalNative from "@iori/terminal-native";

export type TeamNotifyBatch = {
  batchId: string;
  count: number;
  hasHealthCheck: boolean;
  text: string;
};
export type TeamNotifyAck = {
  batchId: string;
  status: "accepted" | "rejected" | "uncertain";
  reason?: string;
};

type Registration = {
  cli: string;
  commandSession: string;
  mode: "poll" | "claude-file-changed";
  claimMissed?: () => void;
  serial: (action: () => void) => Promise<void>;
  valid: () => boolean;
  connected: () => void;
  take: () => TeamNotifyBatch | undefined;
  ack: (ack: TeamNotifyAck) => void;
  disconnected: (batchId: string) => void;
  sessionId: () => string | undefined;
};
type Route = Registration & {
  path: string;
  wake?: string;
  pending?: ServerResponse;
  unwatch?: () => void;
};

function reply(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

function normalizedPath(path: string) {
  const absolute = resolvePath(path);
  return process.platform === "win32" ? absolute.toLowerCase() : absolute;
}

function restrict(path: string, mode: number) {
  if (process.platform === "win32") terminalNative.restrictToCurrentUser(path);
  else chmodSync(path, mode);
}

/** Only the parent CLI gets the path. The URL stays local to the Host and file. */
export class TeamNotifyBroker {
  readonly #routes = new Map<string, Route>();
  readonly #terminals = new Map<string, Route>();
  readonly #server = createServer((req, res) => {
    void this.#handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(400).end();
    });
  });
  #port = 0;
  get port() {
    return this.#port;
  }
  readonly directory: string;
  constructor(directory: string) {
    this.directory = directory;
  }
  async start() {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    restrict(this.directory, 0o700);
    this.#server.requestTimeout = 0;
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(0, "127.0.0.1", resolve);
    });
    const address = this.#server.address();
    if (address && typeof address === "object") this.#port = address.port;
  }

  file(id: string) {
    return join(this.directory, `${id}.json`);
  }
  register(id: string, registration: Registration) {
    // Replacing a route and its file is one operation, including on reconnect.
    const previous = this.#revoke(id);
    const path = "/" + randomBytes(32).toString("hex");
    const file = this.file(id);
    const temporary = file + "." + randomUUID();
    const wake =
      registration.mode === "claude-file-changed"
        ? join(this.directory, id + ".wake")
        : undefined;
    const { cli, commandSession } = registration;
    try {
      if (previous?.wake && !wake) rmSync(previous.wake, { force: true });
      if (wake) {
        writeFileSync(wake, "", { flag: "a", mode: 0o600 });
        restrict(wake, 0o600);
      }
      writeFileSync(
        temporary,
        JSON.stringify({
          url: `http://127.0.0.1:${this.#port}${path}`,
          cli,
          commandSession,
        }),
        { flag: "wx", mode: 0o600 },
      );
      restrict(temporary, 0o600);
      renameSync(temporary, file);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
    const route = { ...registration, path, wake };
    this.#routes.set(path, route);
    this.#terminals.set(id, route);
    return { file, wake };
  }

  touchWake(id: string) {
    const path = this.#terminals.get(id)?.wake;
    if (path) writeFileSync(path, randomUUID(), { mode: 0o600 });
  }

  async #handle(req: IncomingMessage, res: ServerResponse) {
    const match = /^(\/[a-f0-9]{64})\/(poll|ack|claim)$/u.exec(req.url ?? "");
    const route = match && this.#routes.get(match[1]!);
    if (req.method !== "POST" || !route) {
      res.writeHead(404).end();
      return;
    }
    const action = match[2];
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > 16 * 1024) {
        res.writeHead(413).end();
        req.resume();
        return;
      }
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.writeHead(400).end();
      return;
    }
    await route.serial(() => {
      if (res.destroyed) return;
      if (!this.#live(route)) return reply(res, { kind: "revoked" }, 410);
      const cliMatches = body.cli === undefined || body.cli === route.cli;
      if (action === "claim") {
        const batch =
          cliMatches &&
          route.wake &&
          typeof body.filePath === "string" &&
          normalizedPath(body.filePath) === normalizedPath(route.wake) &&
          body.sessionId &&
          body.sessionId === route.sessionId() &&
          route.take();
        if (!batch) route.claimMissed?.();
        return reply(res, batch ? { wake: true, ...batch } : { wake: false });
      }
      if (!cliMatches || route.mode !== "poll")
        return reply(res, { kind: "revoked" }, 410);
      if (action === "ack") {
        if (
          typeof body.batchId !== "string" ||
          !["accepted", "rejected", "uncertain"].includes(body.status)
        )
          return reply(res, { ok: false }, 400);
        route.ack(body);
        return reply(res, { ok: true });
      }

      route.connected();
      if (route.pending) reply(route.pending, { kind: "superseded" });
      route.pending = res;
      this.#deliver(route);
      if (!route.pending) return;
      const timer = setTimeout(() => {
        if (route.pending !== res) return;
        route.pending = undefined;
        reply(res, { kind: "noop" });
      }, 25_000);
      res.once("close", () => {
        clearTimeout(timer);
        if (route.pending === res) route.pending = undefined;
      });
    });
  }

  #live(route: Route) {
    return this.#routes.get(route.path) === route && route.valid();
  }

  #deliver(route: Route) {
    const res = route.pending;
    if (!res || res.destroyed || !this.#live(route)) return;
    const socket = res.socket;
    const batch = route.take();
    if (!batch) return;
    route.pending = undefined;
    // Response completion only means Node handed the bytes to the socket.
    // Track its close until the extension explicitly acknowledges this batch.
    route.unwatch?.();
    const closed = () => {
      void route
        .serial(() => {
          if (this.#live(route)) route.disconnected(batch.batchId);
        })
        .catch(() => {});
    };
    socket?.once("close", closed);
    route.unwatch = () => socket?.off("close", closed);
    reply(res, {
      kind: "deliver",
      ...batch,
    });
  }

  notifyAvailable(id: string) {
    const route = this.#terminals.get(id);
    if (route?.pending)
      void route.serial(() => this.#deliver(route)).catch(() => {});
  }

  #revoke(id: string, closing = false) {
    const route = this.#terminals.get(id);
    if (!route) return;
    this.#routes.delete(route.path);
    this.#terminals.delete(id);
    route.unwatch?.();
    if (route.pending) {
      if (closing) route.pending.writeHead(503).end();
      else reply(route.pending, { kind: "revoked" }, 410);
    }
    return route;
  }

  remove(id: string) {
    this.#remove(id, false);
  }

  #remove(id: string, closing: boolean) {
    const route = this.#revoke(id, closing);
    if (!route) return;
    // A live Claude process is still watching the same inode across Host updates.
    for (const path of [this.file(id), closing ? undefined : route.wake]) {
      if (!path) continue;
      try {
        rmSync(path, { force: true });
      } catch {
        // A locked file cannot authorize a request after revocation. Finish
        // retiring the command session and its PTY even in that case.
      }
    }
  }

  async close() {
    for (const id of this.#terminals.keys()) this.#remove(id, true);
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }
}
