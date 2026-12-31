import { createServer, isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { stat } from "node:fs/promises";
import type { WebUiTailscaleStatus as Status } from "@iori/protocol";
import { run, WebUiFailure } from "./service.ts";

type Rule = Status["existingRules"][number];
interface Serve {
  TCP?: Record<
    string,
    {
      HTTP?: boolean;
      HTTPS?: boolean;
      TCPForward?: string;
      TerminateTLS?: string;
    }
  >;
  Web?: Record<string, { Handlers: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
  Foreground?: Record<string, Serve>;
  Services?: Record<string, Serve>;
}
interface Info {
  BackendState?: string;
  Self?: { DNSName?: string; TailscaleIPs?: string[] };
  CurrentTailnet?: { MagicDNSEnabled?: boolean };
  CertDomains?: string[];
}
export interface Probes {
  cli?: string;
  info?: Info;
  serve?: Serve;
}
export async function probe(): Promise<Probes> {
  const win = process.platform === "win32";
  const paths = (process.env.PATH ?? "")
    .split(delimiter)
    .filter(isAbsolute)
    .map((path) => join(path, win ? "tailscale.exe" : "tailscale"));
  const fallback =
    win && process.env.ProgramFiles
      ? [join(process.env.ProgramFiles, "Tailscale/tailscale.exe")]
      : process.platform === "darwin"
        ? [
            "/usr/local/bin/tailscale",
            "/opt/homebrew/bin/tailscale",
            "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
          ]
        : [];
  for (const file of [...paths, ...fallback]) {
    if (
      !(await stat(file).then(
        (s) => s.isFile(),
        () => false,
      ))
    )
      continue;
    const read = (args: string[]) =>
      run(file, [...args, "status", "--json"], undefined, {
        ...process.env,
        TAILSCALE_BE_CLI: "1",
      })
        .then(JSON.parse)
        .catch(() => undefined);
    const [info, serve] = await Promise.all([read([]), read(["serve"])]);
    return {
      cli: paths.includes(file)
        ? "tailscale"
        : win
          ? "& '" + file.replaceAll("'", "''") + "'"
          : file,
      info,
      serve: serve === null ? {} : serve,
    };
  }
  return {};
}
function name(host: string) {
  return host.toLowerCase().replace(/\.+$/u, "");
}
function local(target: string, root = false) {
  const url = URL.parse(target.includes("://") ? target : "http://" + target);
  if (!url || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    return;
  if (
    root &&
    (url.protocol !== "http:" ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      url.username ||
      url.password)
  )
    return;
  return Number(url.port || (url.protocol === "https:" ? 443 : 80));
}
export function free(port: number, host = "127.0.0.1") {
  return new Promise<boolean>((resolve) => {
    const server = createServer().once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}
function addresses(info?: Info) {
  const tail = (info?.Self?.TailscaleIPs ?? []).filter(isIPv4);
  const ips = Object.values(networkInterfaces()).flatMap((entries) =>
    (entries ?? [])
      .filter(
        (e) => !e.internal && e.family === "IPv4" && !tail.includes(e.address),
      )
      .map((e) => e.address),
  );
  return [...new Set([...ips, ...tail])].filter((ip) => {
    const first = Number(ip.split(".")[0]);
    return (
      first > 0 && first < 224 && first !== 127 && !ip.startsWith("169.254.")
    );
  });
}
export async function describe(
  { cli, info, serve }: Probes,
  current?: number,
  publicUrl?: string,
): Promise<Status> {
  const dns = name(info?.Self?.DNSName ?? "");
  const rules: Rule[] = [];
  const groups: { config: Serve; persistence: Rule["persistence"] }[] = [];
  const funnels = new Set<string>(),
    used = new Set<number>(),
    targets = new Set<number>(),
    exposed = new Set<number>(),
    other = new Set<string>();
  function collect(config: Serve, persistence: Rule["persistence"]) {
    groups.push({ config, persistence });
    for (const [key, on] of Object.entries(config.AllowFunnel ?? {}))
      if (on) {
        const [host, port] = key.split(":");
        funnels.add(name(host) + ":" + port);
        used.add(Number(port));
      }
    for (const inner of Object.values(config.Foreground ?? {}))
      collect(inner, "foreground");
    for (const inner of Object.values(config.Services ?? {}))
      collect(inner, "service");
  }
  collect(serve ?? {}, "background");
  function record(target: string, funnel: boolean) {
    const port = local(target);
    if (port) {
      targets.add(port);
      if (funnel) exposed.add(port);
    }
  }
  for (const { config, persistence } of groups) {
    for (const [port, tcp] of Object.entries(config.TCP ?? {})) {
      used.add(Number(port));
      const host = name(tcp.TerminateTLS || dns);
      if (tcp.TCPForward)
        record(tcp.TCPForward, funnels.has(host + ":" + port));
      if (
        tcp.TerminateTLS ||
        (tcp.HTTPS &&
          !Object.keys(config.Web ?? {}).some((key) =>
            key.endsWith(":" + port),
          ))
      )
        other.add(host);
    }
    for (const [key, web] of Object.entries(config.Web ?? {})) {
      const [raw, port] = key.split(":");
      const host = name(raw),
        httpsPort = Number(port);
      used.add(httpsPort);
      const funnel = funnels.has(host + ":" + port);
      for (const [path, handler] of Object.entries(web.Handlers)) {
        const target = handler.Proxy ?? "";
        record(target, funnel);
        if (!config.TCP?.[port]?.HTTP)
          rules.push({ host, httpsPort, path, target, funnel, persistence });
      }
    }
  }
  let port = current ?? 8787;
  if (!current)
    while (targets.has(port) || !(await free(port))) {
      if (++port > 65535) throw new WebUiFailure("port");
    }
  let recommended = 443;
  while (used.has(recommended)) {
    recommended = recommended === 443 ? 8443 : recommended + 1;
    if (recommended > 65535) throw new WebUiFailure("port");
  }
  const url = publicUrl ? URL.parse(publicUrl) : null;
  const configured = url
    ? name(url.hostname) + ":" + (url.port || 443)
    : undefined;
  const rank = (r: Rule) => [
    r.host + ":" + r.httpsPort === configured ? 0 : 1,
    ["background", "service", "foreground"].indexOf(r.persistence),
    r.httpsPort,
  ];
  const matched = rules
    .filter(
      (r) =>
        r.host &&
        (r.host === dns || r.persistence === "service") &&
        r.path === "/" &&
        local(r.target, true) === port,
    )
    .sort((a, b) => {
      const x = rank(a),
        y = rank(b);
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    })[0];
  const host = matched?.host ?? dns;
  const result: Status = {
    installed: !!cli,
    loggedIn: info?.BackendState === "Running",
    backendState: info?.BackendState,
    statusReadError: !!cli && !info?.BackendState,
    serveReadError: !!cli && !serve,
    dnsName: dns || undefined,
    magicDnsEnabled: info?.CurrentTailnet?.MagicDNSEnabled,
    httpsAvailable: info?.CertDomains && info.CertDomains.length > 0,
    existingRules: rules,
    otherHttpsServicesOnHost:
      other.has(host) || rules.some((r) => r.host === host && r !== matched),
    funnelOnTarget:
      exposed.has(port) || !!(configured && funnels.has(configured)),
    foregroundOnlyOnTarget: matched?.persistence === "foreground",
    suggestedLocalPort: port,
    recommendedHttpsPort: recommended,
    ipv4Addresses: addresses(info),
  };
  if (matched) {
    const { httpsPort, target, persistence, funnel } = matched;
    result.matchedRule = {
      httpsPort,
      target,
      persistence,
      funnel,
      publicUrl: "https://" + host + (httpsPort === 443 ? "" : ":" + httpsPort),
    };
    if (cli && persistence === "background")
      result.removeCommand = `${cli} serve --https=${httpsPort} --set-path=/ off`;
  }
  if (cli && serve && info?.BackendState)
    result.recommendedCommand = `${cli} serve --bg${recommended === 443 ? "" : " --https=" + recommended} ${port}`;
  return result;
}
