import { useSyncExternalStore } from "react";
import type { ForwardedPort, HostInfo } from "./native.ts";
import { isSameMachineConnection } from "./same-machine.ts";

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

function defaultPort(protocol: string) {
  if (protocol === "http:") return 80;
  if (protocol === "https:") return 443;
  return undefined;
}

/** Recognize a link to a service on the Host's loopback address. */
export function parseLocalhostUrl(rawUrl: string): {
  port: number;
  directUrl: string;
  rewrite: (localPort: number) => string;
} | null {
  let url: URL;
  try {
    url = new URL(
      /^[a-z][a-z\d+.-]*:\/\//iu.test(rawUrl) ? rawUrl : `http://${rawUrl}`,
    );
  } catch {
    return null;
  }
  const fallbackPort = defaultPort(url.protocol);
  if (fallbackPort === undefined || !localHosts.has(url.hostname)) return null;
  const port = url.port ? Number(url.port) : fallbackPort;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const original = url.href;
  const rewrite = (localPort: number) => {
    const next = new URL(original);
    next.hostname = "127.0.0.1";
    next.port = String(localPort);
    return next.href;
  };
  return {
    port,
    directUrl: url.hostname === "0.0.0.0" ? rewrite(port) : rawUrl,
    rewrite,
  };
}

export function localPortMode({
  canPortForward,
  localHostKey,
  host,
}: {
  canPortForward: boolean;
  localHostKey?: string;
  host?: Pick<
    HostInfo,
    "publicKey" | "connectionScope" | "portForwardingAvailable"
  >;
}) {
  // A loopback connection to iori-web says nothing about the browser's device.
  if (!canPortForward) return "notice";
  if (host?.portForwardingAvailable !== true) return "original";
  return isSameMachineConnection({ localHostKey, host }) ? "direct" : "forward";
}

let forwardedPorts: ForwardedPort[] = [];
let revision = 0;
const listeners = new Set<() => void>();

// The native bridge is loaded only when a forwarding is started or stopped, so
// this module's pure helpers run under plain `node --test` without Tauri.

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const snapshot = () => forwardedPorts;

function publish(next: ForwardedPort[]) {
  forwardedPorts = next;
  for (const listener of listeners) listener();
}

function sameForward(
  a: Pick<ForwardedPort, "hostKey" | "remotePort">,
  b: Pick<ForwardedPort, "hostKey" | "remotePort">,
) {
  return a.hostKey === b.hostKey && a.remotePort === b.remotePort;
}

export function useForwardedPorts(): ForwardedPort[] {
  return useSyncExternalStore(subscribe, snapshot);
}

export async function forwardPort(
  hostKey: string,
  remotePort: number,
): Promise<ForwardedPort> {
  const key = { hostKey, remotePort };
  const existing = forwardedPorts.find((item) => sameForward(item, key));
  if (existing) return existing;
  const { startPortForward } = await import("./native.ts");
  const forwarded = await startPortForward(hostKey, remotePort);
  revision++;
  publish([
    ...forwardedPorts.filter((item) => !sameForward(item, forwarded)),
    forwarded,
  ]);
  return forwarded;
}

export async function unforwardPort(
  hostKey: string,
  remotePort: number,
): Promise<void> {
  const { stopPortForward } = await import("./native.ts");
  await stopPortForward(hostKey, remotePort);
  revision++;
  publish(
    forwardedPorts.filter(
      (item) => !sameForward(item, { hostKey, remotePort }),
    ),
  );
}

export async function refreshForwardedPorts(): Promise<void> {
  const { native, listPortForwards } = await import("./native.ts");
  if (!native.canPortForward()) return;
  const startedAt = revision;
  const listed = await listPortForwards();
  if (startedAt !== revision) return;
  publish(listed);
}

/** Stop every forwarding for a Host that is being removed. */
export async function stopPortForwards(hostKey: string): Promise<void> {
  const known = forwardedPorts.filter((item) => item.hostKey === hostKey);
  revision++;
  publish(forwardedPorts.filter((item) => item.hostKey !== hostKey));
  let listed: ForwardedPort[] = [];
  let stopPortForward: typeof import("./native.ts").stopPortForward | undefined;
  try {
    const nativePorts = await import("./native.ts");
    if (!nativePorts.native.canPortForward()) return;
    stopPortForward = nativePorts.stopPortForward;
    listed = await nativePorts.listPortForwards().catch(() => []);
  } catch {
    return;
  }
  if (!stopPortForward) return;
  const stop = stopPortForward;
  const remotePorts = new Set(
    [...known, ...listed.filter((item) => item.hostKey === hostKey)].map(
      (item) => item.remotePort,
    ),
  );
  await Promise.allSettled(
    [...remotePorts].map((remotePort) => stop(hostKey, remotePort)),
  );
}
