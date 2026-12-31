import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  compareVersions,
  parseResult,
  type WebUiParams,
  type WebUiStatus,
  type HostInfo,
} from "@iori/protocol";
import type { HostIdentity, HostStore } from "../store.ts";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import {
  ChannelIndexMissing,
  ReleaseFailure,
  type ReleaseSource,
} from "../maintenance/release.ts";
import { createConcurrencyLimiter } from "../resource-limits.ts";
import {
  checkPaths,
  exists,
  manage,
  run,
  webService,
  type WebPaths,
  type WebService,
  WebUiFailure,
} from "./service.ts";
import { describe, probe, free } from "./tailscale.ts";
import {
  applyUpdate,
  confirmVersion,
  extract,
  installMetadata,
  verifiedArchive,
} from "./update.ts";

type Settings = Pick<
  HostStore,
  | "updateChannel"
  | "savedReleaseChannels"
  | "releaseGeneration"
  | "acceptReleaseGeneration"
  | "isRegistered"
>;
export interface WebUiOptions {
  paths: WebPaths;
  source: ReleaseSource;
  service?: WebService;
  probes?: typeof probe;
}
function listenPort(status: WebUiStatus) {
  const port = Number(status.listen?.split(":").at(-1));
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new WebUiFailure("port");
  return port;
}

export class WebUiManager {
  readonly #paths: WebPaths;
  readonly #service: WebService;
  readonly #source: ReleaseSource;
  readonly #probes: typeof probe;
  readonly #store: Settings;
  readonly #identity: HostIdentity;
  readonly #exclusive = createConcurrencyLimiter(1);

  constructor(options: WebUiOptions, store: Settings, identity: HostIdentity) {
    this.#paths = options.paths;
    this.#service = options.service ?? webService(options.paths);
    this.#source = options.source;
    this.#probes = options.probes ?? probe;
    this.#store = store;
    this.#identity = identity;
  }
  async #status(signal?: AbortSignal): Promise<WebUiStatus> {
    const paths = this.#paths;
    const { publicKey, hostName } = this.#identity;
    const base = {
      installed: await checkPaths(paths),
      running: false,
      hosts: [],
      coLocatedHost: { publicKey, hostName },
    };
    if (!base.installed) return base;
    if (!(await exists(paths.config))) return { ...base, controlError: true };
    try {
      const {
        running,
        version,
        publicUrl,
        listen,
        bootId,
        webPublicKey,
        hosts,
        controlError,
      } = await manage(paths, "status", {}, signal);
      const status = parseResult("webUi.status", {
        ...base,
        running,
        version,
        publicUrl,
        listen,
        bootId,
        webPublicKey,
        hosts,
        controlError,
      });
      status.coLocatedHostAdded =
        !!status.webPublicKey &&
        this.#store.isRegistered(status.webPublicKey) &&
        status.hosts.some((h) => h.publicKey === publicKey);
      return status;
    } catch {
      // A stored version may be stale after self-update. Don't start an update
      // against an unresponsive CLI on the strength of that version.
      if (signal) return { ...base, controlError: true };
      const running = await this.#service.active().catch(() => false);
      const config = await readFile(paths.config, "utf8")
        .then(JSON.parse)
        .catch(() => undefined);
      const version = await readFile(paths.version, "utf8").catch(
        () => undefined,
      );
      const fallback = { ...base, running, controlError: true };
      try {
        return parseResult("webUi.status", {
          ...fallback,
          version: version?.trim(),
          publicUrl: config?.public_url,
          listen: config?.listen,
        });
      } catch {
        return fallback;
      }
    }
  }
  #summary?: Promise<HostInfo["coLocatedWebUi"]>;
  summary(): Promise<HostInfo["coLocatedWebUi"]> {
    // Share a pending probe between host.info and the initial snapshot.
    // eslint-disable-next-line iori/no-fixed-timeout-failure -- Bound the optional status subprocess only. Host connections still succeed.
    return (this.#summary ??= this.#status(AbortSignal.timeout(1500))
      .then(({ installed, running, publicUrl, version }) => ({
        installed,
        running,
        publicUrl,
        version,
      }))
      .finally(() => {
        this.#summary = undefined;
      }));
  }
  async status() {
    const status = await this.#status();
    return { ...status, ...(await this.#service.linger()) };
  }
  syncChannel() {
    return this.#exclusive(async () => {
      if (await checkPaths(this.#paths))
        await manage(this.#paths, "updates_channel", {
          channel: this.#store.updateChannel(),
        });
    }).catch(() => {});
  }
  async #installed() {
    const status = await this.#status();
    if (!status.installed) throw new WebUiFailure("not_installed");
    return status;
  }
  async tailscale() {
    const status = await this.#status();
    const paths = this.#paths;
    let port = status.listen ? listenPort(status) : undefined;
    if (!status.installed) {
      if (await exists(paths.pending)) {
        const pending = Number(await readFile(paths.pending, "utf8"));
        if (
          Number.isInteger(pending) &&
          pending > 0 &&
          pending <= 65535 &&
          (await free(pending))
        )
          port = pending;
      }
    }
    const result = await describe(await this.#probes(), port, status.publicUrl);
    if (!status.installed && port !== result.suggestedLocalPort) {
      await mkdir(paths.directory, { recursive: true, mode: 0o700 });
      await writeFileAtomic(paths.pending, String(result.suggestedLocalPort));
    }
    return result;
  }
  async #address(input: WebUiParams["webUi.changeUrl"], port: number) {
    const url = new URL(input.publicUrl);
    if (url.protocol !== "https:" || url.username || url.password)
      throw new WebUiFailure("url");
    const tailscale = await describe(await this.#probes(), port, url.origin);
    if (tailscale.funnelOnTarget) throw new WebUiFailure("funnel_blocked");
    if (
      input.accessMode === "tailscale" &&
      (!tailscale.loggedIn ||
        tailscale.matchedRule?.publicUrl !== url.origin ||
        tailscale.matchedRule.persistence === "foreground" ||
        input.listenScope !== "loopback")
    )
      throw new WebUiFailure("serve");
    const host =
      input.listenScope === "loopback" ||
      tailscale.matchedRule?.publicUrl === url.origin
        ? "127.0.0.1"
        : "0.0.0.0";
    return { url: url.origin, listen: host + ":" + port, host };
  }
  async #configure(address: { url: string; listen: string }) {
    const { bin, data } = this.#paths;
    await run(bin, [
      "config",
      "set",
      "--public-url",
      address.url,
      "--listen",
      address.listen,
      "--data-dir",
      data,
    ]).catch(() => {
      throw new WebUiFailure("configure");
    });
  }
  async #start() {
    const control = join(this.#paths.data, "control.json");
    if ((await exists(control)) && !(await this.#service.active()))
      await rm(control, { force: true });
    await this.#service.start().catch(() => {
      throw new WebUiFailure("start");
    });
    for (;;) {
      const status = await this.#installed();
      if (status.running && !status.controlError) return status;
      if (
        !(await this.#service.active()) ||
        (status.controlError && (await exists(control)))
      )
        throw new WebUiFailure("start");
      await setTimeout(200);
    }
  }
  async #stop(uninstall = false) {
    await manage(this.#paths, "shutdown").catch(() => {});
    await this.#service.stop(uninstall).catch(() => {
      throw new WebUiFailure("stop");
    });
    if ((await this.#status()).running) throw new WebUiFailure("stop");
  }
  async #release(version?: string) {
    if (version) return { version, manifestSha256: undefined };
    const channel = this.#store.updateChannel();
    const saved = this.#store.savedReleaseChannels();
    let selected;
    try {
      selected = await this.#source.channel(
        channel,
        this.#store.releaseGeneration() === null,
      );
    } catch (error) {
      if (
        error instanceof ChannelIndexMissing &&
        channel === "stable" &&
        saved
      ) {
        return saved.stable;
      }
      throw error;
    }
    if (
      !this.#store.acceptReleaseGeneration(
        channel,
        selected.generation,
        "manifest" in selected ? selected.manifest : undefined,
      )
    ) {
      if (channel === "stable" && saved) return saved.stable;
      throw new ReleaseFailure("verification");
    }
    return selected;
  }
  setup(input: WebUiParams["webUi.setup"]) {
    return this.#exclusive(async () => {
      const paths = this.#paths;
      if (await checkPaths(paths)) throw new WebUiFailure("already_exists");
      const address = await this.#address(input, input.localPort);
      if (!(await free(input.localPort, address.host)))
        throw new WebUiFailure("port_in_use");
      const { version, manifestSha256 } = await this.#release(input.version);
      await verifiedArchive(
        paths,
        this.#source,
        version,
        async (work, archive) => {
          const staged = await extract(paths, work, archive);
          await this.#service.prepare();
          const previous = (await exists(paths.config))
            ? await readFile(paths.config)
            : undefined;
          const hadMetadata = await exists(paths.metadata);
          await rename(staged, paths.bin);
          let starting = false;
          try {
            await this.#configure(address);
            await installMetadata(paths);
            await writeFileAtomic(paths.version, version);
            await manage(paths, "updates_channel", {
              channel: this.#store.updateChannel(),
            }).catch(() => {});
            starting = true;
            confirmVersion(await this.#start(), version, true);
          } catch (error) {
            if (starting) await this.#stop(true);
            if (previous) await writeFileAtomic(paths.config, previous);
            else await rm(paths.config, { force: true });
            if (!hadMetadata) await rm(paths.metadata, { force: true });
            await rm(paths.bin);
            await rm(paths.version, { force: true });
            throw error;
          }
        },
        manifestSha256,
      );
      await rm(paths.pending, { force: true });
      if (input.addCoLocatedHost) await this.#pair().catch(() => {});
      return this.status();
    });
  }
  changeUrl(input: WebUiParams["webUi.changeUrl"]) {
    return this.#exclusive(async () => {
      const before = await this.#installed();
      const port = input.localPort ?? listenPort(before);
      const address = await this.#address(input, port);
      const previous = await readFile(this.#paths.config);
      if (before.running) await this.#stop();
      let starting = false;
      try {
        if (!(await free(port, address.host)))
          throw new WebUiFailure("port_in_use");
        await this.#configure(address);
        if (before.running) {
          starting = true;
          await this.#start();
        }
      } catch (error) {
        if (starting) await this.#stop();
        await writeFileAtomic(this.#paths.config, previous);
        if (before.running) await this.#start();
        throw error;
      }
      return this.status();
    });
  }
  control(action: "webUi.start" | "webUi.restart" | "webUi.stop") {
    return this.#exclusive(async () => {
      const status = await this.#installed();
      if (action !== "webUi.start") await this.#stop();
      if (
        action === "webUi.restart" ||
        (action === "webUi.start" && !status.running)
      )
        await this.#start();
      return this.status();
    });
  }
  update(requested?: string) {
    return this.#exclusive(async () => {
      const before = await this.#installed();
      if (!before.version || before.controlError)
        throw new WebUiFailure("control");
      const { version, manifestSha256 } = await this.#release(requested);
      if (compareVersions(version, before.version) > 0) {
        await verifiedArchive(
          this.#paths,
          this.#source,
          version,
          async (work, archive) => {
            await applyUpdate(
              this.#paths,
              work,
              archive,
              version,
              this.#store.updateChannel(),
              {
                status: () => this.#status(),
                start: () => this.#start(),
                stop: () => this.#stop(),
              },
            );
          },
          manifestSha256,
        );
      }
      return this.status();
    });
  }
  uninstall(deleteData: boolean) {
    return this.#exclusive(async () => {
      const status = await this.#installed();
      const paths = this.#paths;
      const { removeCommand } = status.listen
        ? await describe(
            await this.#probes(),
            listenPort(status),
            status.publicUrl,
          )
        : {};
      await this.#stop(true);
      for (const file of [
        paths.version,
        paths.pending,
        paths.metadata,
        join(paths.directory, "iori-web.bak"),
        join(paths.directory, "iori-web.new"),
      ])
        await rm(file, { force: true });
      await rm(paths.bin);
      if (deleteData) await rm(paths.data, { recursive: true, force: true });
      return removeCommand ? { removeCommand } : {};
    });
  }
  async #pair(expected = this.#identity.publicKey) {
    if (expected !== this.#identity.publicKey)
      throw new WebUiFailure("host_mismatch");
    const result = await manage(this.#paths, "pair_local_host", {
      expectedPublicKey: expected,
    });
    if (result.host?.publicKey !== expected)
      throw new WebUiFailure("host_mismatch");
  }
  addHost(expected?: string) {
    return this.#exclusive(async () => {
      await this.#installed();
      await this.#pair(expected);
      return this.status();
    });
  }
  browser(
    op:
      | "invite_create"
      | "invite_status"
      | "invite_cancel"
      | "browsers_list"
      | "browser_revoke",
    id?: string,
  ) {
    return this.#exclusive(async () => {
      const status = await this.#installed();
      if (op === "invite_create") {
        if (!status.running || status.controlError || !status.publicUrl)
          throw new WebUiFailure("control");
        const forwarding = await describe(
          await this.#probes(),
          listenPort(status),
          status.publicUrl,
        );
        if (forwarding.funnelOnTarget) throw new WebUiFailure("funnel_blocked");
      }
      const result = await manage(
        this.#paths,
        op,
        id === undefined ? {} : { id },
      );
      // Older manage-json returns an empty object even when registration won the race.
      if (op === "invite_cancel" && result.cancelled === undefined) {
        const invite = await manage(this.#paths, "invite_status", { id });
        return { cancelled: invite.status === "cancelled" };
      }
      return result;
    });
  }
}
