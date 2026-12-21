import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { mkdir, mkdtemp, rm, chmod, readdir, readFile } from "node:fs/promises";
import { connect } from "node:net";
import { applyEdits, modify } from "jsonc-parser";
import {
  normalizeBrowserPreviewUrl,
  type BrowserPreviewOpenStream as Open,
  type BrowserPreviewOpenResponse as Response,
  type BrowserPreviewClientMessage as Message,
  type BrowserPreviewServerMessage as Event,
} from "@iori/protocol";
import { ReadingFailure } from "../reading-failure.ts";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import {
  Installation,
  type BrowserPreviewManagerOptions,
} from "./installation.ts";
import { PreviewProxy, loopback } from "./proxy.ts";
import { fontSettings } from "./diagnostics.ts";
import { CdpClient } from "./cdp-client.ts";
import { PreviewPage } from "./page.ts";

type Reason = Extract<Event, { type: "expired" }>["reason"];
export interface Channel {
  connection: object;
  key: string;
  send: (data: Event | Uint8Array) => void;
  end: () => void;
}
type Session = {
  id: string;
  displayId: string;
  worktreePath: string;
  key: string;
  page: PreviewPage;
  channel?: Channel;
  temporary?: string;
  timer?: NodeJS.Timeout;
};
function failure(code: Extract<Response, { ok: false }>["code"]): Response {
  return { ok: false, code, error: code };
}
function profile(root: string, path: string) {
  return join(
    root,
    "profiles",
    createHash("sha256").update(path).digest("hex"),
  );
}
const remove = { recursive: true, force: true };

// Chromium's loading predictor opens two speculative sockets to the main
// frame host. Either could consume the callback's single CONNECT grant.
export async function preparePreviewProfile(directory: string) {
  const path = join(directory, "Default");
  await mkdir(path, { recursive: true, mode: 0o700 });
  const file = join(path, "Preferences");
  const raw = await readFile(file, "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "{}";
      throw error;
    },
  );
  let source = raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      source = "{}";
    } else if (
      (parsed as { net?: { network_prediction_options?: unknown } }).net
        ?.network_prediction_options === 2
    ) {
      return;
    }
  } catch {
    source = "{}";
  }
  const edits = modify(source, ["net", "network_prediction_options"], 2, {});
  await writeFileAtomic(file, applyEdits(source, edits));
}

export class BrowserPreviewManager {
  readonly installation: Installation;
  readonly #sessions = new Map<string, Session>();
  readonly #detached = new Set<Session>();
  readonly #closing = new Map<Session, Promise<void>>();
  #nextId = 0;
  #pending: Promise<void>;
  constructor(options: BrowserPreviewManagerOptions) {
    this.installation = new Installation(options, () =>
      Array.from(this.#sessions.values(), (s) => ({
        sessionId: s.displayId,
        worktreePath: s.worktreePath,
        url: s.page.state.url.split(/[?#]/u, 1)[0]!,
        title: s.page.state.title,
      })),
    );
    this.#pending = this.#cleanupTemporary().catch(() =>
      console.error("iori-host temporary preview profile cleanup failed"),
    );
  }
  async #cleanupTemporary(path?: string) {
    const { root } = this.installation;
    const directory = join(root, "profiles");
    const names = await readdir(directory, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );
    for (const entry of names) {
      if (!entry.isDirectory() || !/^[a-f0-9]{64}-.+$/u.test(entry.name))
        continue;
      const candidate = join(directory, entry.name);
      if (!path || candidate.startsWith(profile(root, path) + "-"))
        await rm(candidate, remove);
    }
  }
  // Serialize profile allocation and deletion only. Renderer commands must be
  // interruptible even while another tab is opening or reconnecting.
  #exclusive<T>(run: () => Promise<T>) {
    const result = this.#pending.then(run);
    this.#pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async probePorts(path: string) {
    const start = this.installation.options.store.assignedPort(path);
    if (start === undefined) return { listeningPorts: [] };
    const ports = await Promise.all(
      Array.from(
        { length: 10 },
        (_, i) =>
          new Promise<number | undefined>((resolve) => {
            const port = start + i;
            const socket = connect({ port, ...loopback });
            const finish = (open: boolean) => {
              socket.destroy();
              resolve(open ? port : undefined);
            };
            socket.setTimeout(200, () => finish(false));
            socket.once("connect", () => finish(true));
            socket.once("error", () => finish(false));
          }),
      ),
    );
    return {
      assignedRange: { start, end: start + 9 },
      listeningPorts: ports.filter((p) => p !== undefined),
    };
  }
  allow(key: string, id: string, input: string, scope: "tab" | "worktree") {
    const session = this.#sessions.get(id);
    const url = normalizeBrowserPreviewUrl(input);
    const origin = session?.page.proxy.reportedAuthority(input)
      ? input
      : url.ok
        ? url.origin
        : undefined;
    if (!session || session.key !== key || !origin)
      throw new ReadingFailure("invalid_request", "Unknown session or origin");
    session.page.allow(origin);
    if (scope === "worktree") {
      const all = this.installation.config.allowedWorktreeOrigins;
      const list = (all[session.worktreePath] ??= []);
      if (!list.includes(origin)) {
        list.push(origin);
        this.installation.save();
      }
    }
  }
  async #create(key: string, worktreePath: string, deviceScaleFactor: number) {
    const { root, options, config, fontConfig } = this.installation;
    const id = randomUUID();
    const emit = (message: Event | Uint8Array) =>
      this.#sessions.get(id)?.channel?.send(message);
    const proxy = new PreviewProxy({
      managementPorts: options.managementPorts,
      assignedPort: () => options.store.assignedPort(worktreePath),
      allowed: () =>
        this.installation.config.allowedWorktreeOrigins[worktreePath] ?? [],
      blocked: (event, document) => page.blocked(event, document),
      failed: (document) => page.failed(document),
    });
    const persistent = profile(root, worktreePath);
    // Reserve the profile before filesystem work can race a concurrent close.
    const inUse = Array.from(this.#sessions.values()).some(
      (s) => s.worktreePath === worktreePath && !s.temporary,
    );
    await mkdir(persistent, { recursive: true, mode: 0o700 });
    await chmod(persistent, 0o700);
    const temporary = inUse ? await mkdtemp(persistent + "-") : undefined;
    let client: CdpClient | undefined;
    let page: PreviewPage;
    try {
      await preparePreviewProfile(temporary ?? persistent);
      await proxy.start();
      client = new CdpClient({
        profile: temporary ?? persistent,
        proxyPort: proxy.port,
        deviceScaleFactor,
        browserPath: config.browserPath!,
        allowNoSandbox: config.allowNoSandbox,
        fontConfig:
          fontConfig ??
          (process.platform === "linux" ? await fontSettings(root) : undefined),
      });
      page = new PreviewPage(client, proxy, emit);
      client.events.once("exit", () => {
        const session = this.#sessions.get(id);
        if (!session) return;
        emit({
          type: "crashed",
          pageId: page.pageId,
          reason: "browser_exited",
        });
        void this.#close(session, "closed");
      });
      const session: Session = {
        id,
        displayId: "s-" + ++this.#nextId,
        key,
        worktreePath,
        page,
        temporary,
      };
      this.#sessions.set(id, session);
      return session;
    } catch (error) {
      proxy.close();
      await client?.close();
      if (temporary) await rm(temporary, remove);
      throw error;
    }
  }
  async open(channel: Channel, open: Open): Promise<Response> {
    if (this.installation.status.state === "installing")
      return failure("installing");
    const target = normalizeBrowserPreviewUrl(open.url ?? "");
    let session: Session | undefined;
    try {
      const admission = await this.#exclusive(async () => {
        const { state, maxSessions } = this.installation.status;
        if (state !== "ready")
          return failure(state === "error" ? "launch_failed" : state);
        let current = open.sessionId
          ? this.#sessions.get(open.sessionId)
          : undefined;
        if (open.sessionId && !current) return failure("session_expired");
        if (current) {
          if (
            current.key !== channel.key ||
            current.worktreePath !== open.worktreePath
          )
            return failure("unauthorized");
          current.channel?.end();
          this.#detached.delete(current);
          clearTimeout(current.timer);
        } else {
          if (!target.ok) return failure("invalid_url");
          const same = (s: Session) =>
            s.key === channel.key && s.worktreePath === open.worktreePath;
          for (const s of [...this.#detached])
            if (same(s)) await this.#close(s, "closed");
          if (this.#sessions.size >= maxSessions) {
            const oldest = this.#detached.values().next().value;
            if (!oldest) return failure("session_limit");
            await this.#close(oldest, "idle");
          }
          for (const [s, closed] of this.#closing)
            if (s.worktreePath === open.worktreePath) await closed;
          current = await this.#create(
            channel.key,
            open.worktreePath,
            open.viewport.deviceScaleFactor,
          );
          current.page.state.url = target.url;
          this.installation.changed();
        }
        current.channel = channel;
        return current;
      });
      if ("ok" in admission) return admission;
      session = admission;
      const { page } = session;
      if (open.sessionId) {
        if (session.channel !== channel) return failure("session_expired");
        // Return the stream immediately so closeSession works even if the
        // renderer is stalled. Dispatch in order before new input can arrive.
        void page.active(false).catch(() => undefined);
        void page.resize(open.viewport).catch(() => undefined);
        void page.color(open.colorScheme).catch(() => undefined);
        void page.active(true).catch(() => undefined);
      } else {
        await page.initialize();
        await page.resize(open.viewport);
        await page.color(open.colorScheme);
        if (session.channel !== channel) return failure("session_expired");
        await page.active(true);
        if (target.ok) void page.navigate(target.url).catch(() => undefined);
      }
      const { url, title, canGoBack, canGoForward } = page.state;
      return {
        ok: true,
        sessionId: session.id,
        pageId: page.pageId,
        url,
        title,
        canGoBack,
        canGoForward,
        reattached: !!open.sessionId,
      };
    } catch {
      if (session?.channel === channel) await this.#close(session, "closed");
      return failure("launch_failed");
    }
  }
  async message(channel: Channel, id: string, m: Message) {
    const session = this.#sessions.get(id);
    if (!session || session.channel !== channel) return;
    if (m.type === "closeSession") return this.#close(session, "closed");
    if (m.pageId !== session.page.pageId) return;
    if (m.type === "allowOrigin")
      this.allow(channel.key, id, m.origin, m.scope);
    else await session.page.handle(m);
  }
  detach(connection: object, channel?: Channel) {
    for (const session of this.#sessions.values()) {
      if (
        session.channel?.connection !== connection ||
        (channel && session.channel !== channel)
      )
        continue;
      session.channel = undefined;
      this.#detached.add(session);
      void session.page.active(false).catch(() => undefined);
      session.timer = setTimeout(
        () => {
          if (!session.channel) void this.#close(session, "idle");
        },
        15 * 60 * 1000,
      ).unref();
    }
  }
  #close(session: Session, reason: Reason, force = false) {
    if (!this.#sessions.delete(session.id)) return this.#closing.get(session);
    this.#detached.delete(session);
    clearTimeout(session.timer);
    session.channel?.send({ type: "expired", reason });
    session.channel?.end();
    session.channel = undefined;
    session.page.proxy.close();
    const closed = session.page.client
      .close(force)
      .then(async () => {
        if (session.temporary)
          await rm(session.temporary, remove).catch(() => {
            console.error("iori-host temporary preview profile cleanup failed");
          });
      })
      .finally(() => this.#closing.delete(session));
    this.#closing.set(session, closed);
    this.installation.changed();
    return closed;
  }
  #shutdown(reason: Reason, match: (s: Session) => boolean = () => true) {
    // Interrupt live processes now, then include any profile allocation that
    // was already in flight at the time of revocation.
    let count = 0;
    const interrupt = () => {
      for (const s of this.#sessions.values()) {
        if (match(s)) {
          count++;
          void this.#close(s, reason, true);
        }
      }
    };
    interrupt();
    return this.#exclusive(async () => {
      interrupt();
      await Promise.all(
        [...this.#closing]
          .filter(([s]) => match(s))
          .map(([, closed]) => closed),
      );
      return count;
    });
  }
  async revoke(key: string) {
    await this.#shutdown("closed", (s) => s.key === key);
  }
  async stop() {
    await Promise.all([
      this.#shutdown("closed"),
      this.installation.cancel().catch(() => undefined),
    ]);
  }
  clearData(path?: string, reason: Reason = "closed") {
    const stopped = this.#shutdown(
      reason,
      (s) => !path || s.worktreePath === path,
    );
    return this.#exclusive(async () => {
      await stopped;
      const { root, config } = this.installation;
      await rm(path ? profile(root, path) : join(root, "profiles"), remove);
      if (path) await this.#cleanupTemporary(path);
      if (!path || config.allowedWorktreeOrigins[path]) {
        if (path) delete config.allowedWorktreeOrigins[path];
        else config.allowedWorktreeOrigins = {};
        this.installation.save();
      }
      if (reason === "worktree_removed")
        return { status: this.installation.status };
      const status = await this.installation.read();
      this.installation.changed();
      return { status };
    });
  }
  uninstall(force = false) {
    const stopped = force ? this.#shutdown("uninstalled") : undefined;
    return this.#exclusive(async () => {
      if (!force && this.#sessions.size)
        return { status: this.installation.status, closedSessions: 0 };
      const closedSessions = (await stopped) ?? 0;
      if (!force) await Promise.all(this.#closing.values());
      await this.installation.cancel();
      await rm(join(this.installation.root, "profiles"), remove);
      await this.installation.reset();
      return { status: this.installation.status, closedSessions };
    });
  }
}
