import { lookup } from "node:dns/promises";
import { createServer, request, type IncomingMessage } from "node:http";
import {
  BlockList,
  connect,
  isIP,
  type Socket,
  type LookupFunction,
} from "node:net";
import type { Duplex } from "node:stream";
import type { BrowserPreviewServerMessage } from "@iori/protocol";
import { listenLocal } from "../host-transport.ts";
import { webhookAddressAllowed } from "../automations/webhook-address.ts";

type Blocked = Omit<
  Extract<BrowserPreviewServerMessage, { type: "blocked" }>,
  "pageId"
>;
type ProxyOptions = {
  managementPorts: () => number[];
  assignedPort: () => number | undefined;
  allowed: () => string[];
  sharedOrigin?: () => string | undefined;
  blocked: (event: Blocked, document?: URL) => void;
  failed?: (document: URL) => void;
  resolve?: (host: string) => Promise<{ address: string }[]>;
};
const forbidden = new BlockList();
for (const [base, prefix] of [
  ["0.0.0.0", 8],
  ["169.254.0.0", 16],
  ["224.0.0.0", 3],
  ["192.0.0.0", 24],
  ["198.18.0.0", 15],
] as const)
  forbidden.addSubnet(base, prefix);
for (const [base, prefix] of [
  ["::", 96],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96],
  ["2002::", 16],
] as const)
  forbidden.addSubnet(base, prefix, "ipv6");
forbidden.addAddress("fd00:ec2::254", "ipv6");
forbidden.addAddress("100.100.100.200");

function addressKind(address: string) {
  const family = isIP(address);
  if (!family) return "forbidden";
  if (webhookAddressAllowed(address, "local")) return "local_port";
  if (forbidden.check(address, family === 4 ? "ipv4" : "ipv6"))
    return "forbidden";
  if (webhookAddressAllowed(address, "lan")) return "private_network";
  return "public";
}
function host(url: URL) {
  return url.hostname.replace(/^\[|\]$/gu, "");
}
function port(url: URL) {
  return Number(url.port || (url.protocol === "https:" ? 443 : 80));
}
function literalKind(url: URL) {
  const name = host(url);
  return name === "localhost"
    ? "local_port"
    : isIP(name)
      ? addressKind(name)
      : "public";
}
function authority(url: URL) {
  return url.hostname + ":" + port(url);
}
function endpoint(url: URL) {
  const name = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ? "localhost"
    : url.hostname;
  return name + ":" + port(url);
}
// Keep localhost independent of system DNS, including when IPv4 is unavailable.
const loopbackLookup: LookupFunction = (_host, _options, done) => {
  queueMicrotask(() =>
    done(null, [
      { address: "127.0.0.1", family: 4 },
      { address: "::1", family: 6 },
    ]),
  );
};
export const loopback = {
  host: "localhost",
  autoSelectFamily: true,
  lookup: loopbackLookup,
};
function connection(url: URL, ip: string) {
  return {
    port: port(url),
    ...(host(url) === "localhost" ? loopback : { host: ip }),
  };
}
const proxyPorts = new Set<number>();

export class PreviewProxy {
  readonly #options: ProxyOptions;
  readonly #server = createServer();
  readonly #sockets = new Set<Socket>();
  readonly #privateConnections = new Set<Socket>();
  readonly #reported = new Set<string>();
  readonly #tab = new Set<string>();
  #external = false;
  #document?: URL;
  #consumed = false;
  #certificateRetried = false;
  port = 0;
  constructor(options: ProxyOptions) {
    this.#options = options;
    this.#server.on("connection", (socket) => {
      this.#sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.once("close", () => this.#sockets.delete(socket));
    });
    this.#server.on("request", (req, res) => {
      void this.resolveRequest(req, false)
        .then((target) => {
          if (!target) {
            res.writeHead(403).end();
            return;
          }
          if (res.destroyed) return;
          const { url, ip, local, document } = target;
          const headers: IncomingMessage["headers"] = {
            ...req.headers,
            host: url.host,
            connection: "close",
          };
          delete headers["proxy-authorization"];
          delete headers["proxy-connection"];
          const upstream = request(
            {
              agent: false,
              ...connection(url, ip),
              method: req.method,
              path: url.pathname + url.search,
              headers,
            },
            (response) => {
              res.writeHead(response.statusCode ?? 502, response.headers);
              response.on("error", () => res.destroy()).pipe(res);
            },
          );
          upstream.on("socket", (socket) =>
            this.#track(socket, local, document),
          );
          upstream.on("error", () => {
            if (!res.headersSent) {
              if (document && !res.destroyed) this.#options.failed?.(document);
              res.writeHead(502);
            }
            res.end();
          });
          res.on("close", () => upstream.destroy());
          req.pipe(upstream);
        })
        .catch(() => res.destroy());
    });
    this.#server.on("connect", (req, socket, head) => {
      void this.#connect(req, socket, head).catch(() => socket.destroy());
    });
  }
  async start() {
    this.port = await listenLocal(this.#server);
    proxyPorts.add(this.port);
  }
  close() {
    proxyPorts.delete(this.port);
    this.#server.close();
    for (const socket of this.#sockets) socket.destroy();
    for (const socket of this.#privateConnections) socket.destroy();
  }
  #track(socket: Socket, local: boolean, document?: URL) {
    if (!local) return;
    if (this.#external && (!document || document !== this.#document)) {
      socket.destroy();
      return;
    }
    this.#privateConnections.add(socket);
    socket.once("close", () => this.#privateConnections.delete(socket));
  }
  async #connect(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const target = /[/?#\\@]/u.test(req.url ?? "")
      ? undefined
      : await this.resolveRequest(req, true);
    if (!target) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    if (socket.destroyed) return;
    let connected = false;
    const upstream = connect(connection(target.url, target.ip), () => {
      connected = true;
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    this.#track(upstream, target.local, target.document);
    socket.once("close", () => upstream.destroy());
    upstream.once("close", () => socket.destroy());
    upstream.once("error", () => {
      if (!connected && target.document && !socket.destroyed)
        this.#options.failed?.(target.document);
      socket.destroy();
    });
  }
  #reserved(url: URL) {
    return (
      !port(url) ||
      proxyPorts.has(port(url)) ||
      this.#options.managementPorts().includes(port(url))
    );
  }
  #allowed(url: URL, tunnel = false) {
    const start = this.#options.assignedPort();
    const grants = [...this.#tab, ...this.#options.allowed()];
    return (
      grants.includes(url.origin) ||
      (tunnel &&
        grants.some((origin) => {
          const grant = URL.parse(
            origin.includes("://") ? origin : "http://" + origin,
          );
          return grant && endpoint(grant) === endpoint(url);
        })) ||
      (literalKind(url) === "local_port" &&
        start !== undefined &&
        port(url) >= start &&
        port(url) < start + 10)
    );
  }
  reportedAuthority(input: string) {
    return this.#reported.has(input) && !input.includes("://");
  }
  allow(origin: string) {
    this.#tab.add(origin);
    this.#reported.delete(origin);
    if (origin.includes("://"))
      this.#reported.delete(authority(new URL(origin)));
  }
  grant(url: URL) {
    const kind = literalKind(url);
    if (kind === "local_port" || kind === "private_network")
      this.allow(url.origin);
  }
  // Only the main frame can reserve a single callback request. A download or
  // 204 response leaves the current document's permissions intact.
  document(url?: URL) {
    if (this.#external)
      for (const socket of this.#privateConnections) socket.destroy();
    this.#document = url;
    this.#consumed = false;
    this.#certificateRetried = false;
    if (!url) return true;
    const kind = literalKind(url);
    if (kind === "public") return true;
    const forbidden = kind === "forbidden" || this.#reserved(url);
    if (!forbidden && this.#allowed(url)) return true;
    this.#document = undefined;
    this.#options.blocked(
      {
        type: "blocked",
        origin: url.origin,
        kind: forbidden ? "forbidden" : kind,
        canAllow: !forbidden && (!this.#external || kind === "local_port"),
      },
      url,
    );
    return false;
  }
  blocksResource(url: URL) {
    return this.#external && literalKind(url) !== "public";
  }
  top(url: URL, user = false) {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      this.document();
      return;
    }
    this.#document = undefined;
    if (user) this.grant(url);
    const kind = literalKind(url);
    this.#external = !(
      (kind === "local_port" || kind === "private_network") &&
      this.#allowed(url)
    );
    if (this.#external)
      for (const socket of this.#privateConnections) socket.destroy();
    this.#reported.clear();
  }
  #sameDocument(url: URL) {
    return (
      this.#document !== undefined &&
      this.#document.origin === url.origin &&
      this.#document.pathname === url.pathname &&
      this.#document.search === url.search
    );
  }
  certificateAllowed(url: URL) {
    const allowedProtocol = this.#external
      ? url.protocol === "https:" && this.#sameDocument(url)
      : url.protocol === "https:" || url.protocol === "wss:";
    return (
      allowedProtocol &&
      literalKind(url) === "local_port" &&
      !this.#reserved(url) &&
      this.#allowed(url)
    );
  }
  retryCertificate(url: URL) {
    // Chromium opens a fresh tunnel after the certificate error is accepted.
    if (
      this.#external &&
      this.#sameDocument(url) &&
      this.#consumed &&
      !this.#certificateRetried
    ) {
      this.#consumed = false;
      this.#certificateRetried = true;
    }
  }
  async resolveRequest(
    req: Pick<IncomingMessage, "url" | "headers">,
    tunnel: boolean,
  ) {
    const input = req.url ?? "";
    const url = URL.parse(tunnel ? "https://" + input : input);
    if (!url) return;
    // Secondary page targets can issue their own requests. Do not treat
    // top-level HTTP navigations as permitted subresources or OAuth returns.
    const shared = this.#options.sharedOrigin?.();
    if (
      shared &&
      !tunnel &&
      req.headers["sec-fetch-dest"] === "document" &&
      url.origin !== shared
    ) {
      this.#options.blocked(
        {
          type: "blocked",
          origin: url.origin,
          kind: "forbidden",
          canAllow: false,
        },
        url,
      );
      return;
    }
    const pending = this.#consumed ? undefined : this.#document;
    // Insecure LAN HTTP may omit Fetch Metadata. Still require the exact
    // pending main-frame URL and never accept conflicting metadata.
    const navigation =
      (req.headers["sec-fetch-mode"] === "navigate" &&
        req.headers["sec-fetch-dest"] === "document") ||
      (!req.headers["sec-fetch-mode"] &&
        !req.headers["sec-fetch-dest"] &&
        literalKind(url) !== "local_port");
    const matches =
      pending &&
      (tunnel
        ? pending.protocol === "https:" && authority(pending) === authority(url)
        : pending.origin === url.origin &&
          pending.pathname === url.pathname &&
          pending.search === url.search &&
          navigation);
    const document = matches ? pending : undefined;
    if (document) this.#consumed = true;
    const origin = document?.origin ?? (tunnel ? authority(url) : url.origin);
    const deny = (kind: Blocked["kind"] = "forbidden") => {
      if (!this.#reported.has(origin) || document) {
        this.#reported.add(origin);
        this.#options.blocked(
          {
            type: "blocked",
            origin,
            kind,
            canAllow: kind !== "forbidden" && !this.#external,
          },
          document,
        );
      }
      return undefined;
    };
    if (
      url.username ||
      url.password ||
      url.protocol !== (tunnel ? "https:" : "http:") ||
      this.#reserved(url)
    )
      return deny();
    const name = host(url);
    const addresses =
      name === "localhost"
        ? [{ address: "127.0.0.1" }]
        : isIP(name)
          ? [{ address: name }]
          : await (
              this.#options.resolve?.(name) ?? lookup(name, { all: true })
            ).catch(() => []);
    const ip = addresses[0]?.address;
    if (!ip) {
      if (document) this.#options.failed?.(document);
      return;
    }
    if (this.#reserved(url)) return deny();
    const kind = addressKind(ip);
    if (
      kind === "forbidden" ||
      addresses.some((a) => addressKind(a.address) !== kind)
    )
      return deny();
    if (kind === "public") return { url, ip, local: false, document };
    if (
      this.#external
        ? !document || literalKind(url) === "public" || !this.#allowed(url)
        : !this.#allowed(url, tunnel)
    )
      return deny(kind);
    return { url, ip, local: true, document };
  }
}
