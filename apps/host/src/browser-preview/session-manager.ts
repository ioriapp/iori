import { randomUUID, createHash } from "node:crypto";
import { join } from "node:path";
import { mkdir, mkdtemp, rm, chmod, readdir, readFile } from "node:fs/promises";
import { connect } from "node:net";
import { applyEdits, modify } from "jsonc-parser";
import {
  normalizeBrowserPreviewUrl,
  type ResultByMethod,
  type RequestParamsByMethod,
  type BrowserPreviewShareStopReason as StopReason,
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
import { previewHelp } from "../preview-commands.ts";
import { AgentBridge, noShare } from "./agent-bridge.ts";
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
  share?: AgentBridge;
  temporary?: string;
  timer?: NodeJS.Timeout;
};
function failure(code: Extract<Response, { ok: false }>["code"]): Response {
  return { ok: false, code, error: code };
}
// Status is shared with other devices. Keep query strings and fragments local.
function statusAddress(url: string) {
  return url.split(/[?#]/u, 1)[0]!;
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
    this.installation = new Installation(
      options,
      () =>
        Array.from(this.#sessions.values(), (s) => ({
          sessionId: s.displayId,
          worktreePath: s.worktreePath,
          url: statusAddress(s.page.state.url),
          title: s.page.state.title,
        })),
      () => this.activeShares(),
    );
    this.#pending = Promise.all([
      this.#cleanupTemporary().catch(() =>
        console.error("iori-host temporary preview profile cleanup failed"),
      ),
      rm(join(this.installation.root, "share-shots"), remove).catch(() =>
        console.error("iori-host preview screenshot cleanup failed"),
      ),
    ]).then(() => undefined);
  }
  #owned(key: string, id: string) {
    const session = this.#sessions.get(id);
    if (!session || session.key !== key)
      throw new ReadingFailure("invalid_request", "Unknown preview session");
    return session;
  }
  activeShares() {
    return [...this.#sessions.values()].flatMap((s) =>
      s.share ? [s.share.summary] : [],
    );
  }
  reconcileShares() {
    for (const { share } of this.#sessions.values()) share?.valid();
  }
  shareInfo(
    key: string,
    id: string,
  ): ResultByMethod["browserPreview.shareInfo"] {
    const session = this.#owned(key, id);
    const { page, worktreePath } = session;
    const { committedOrigin: origin, pageGeneration } = page;
    const activeShare = session.share?.summary;
    const reason = activeShare
      ? "already_shared"
      : [...this.#sessions.values()].some(
            (s) => s.share && s.worktreePath === worktreePath,
          )
        ? "worktree_already_shared"
        : page.errorPage
          ? "error_page"
          : !pageGeneration || page.navigation
            ? "not_ready"
            : !origin
              ? "no_origin"
              : undefined;
    return {
      origin,
      pageGeneration,
      canShare: !reason,
      reason,
      priorErrors: page.errors.entries,
      activeShare,
    };
  }
  #publishShare(session: Session, stoppedReason?: StopReason) {
    session.channel?.send({
      type: "share",
      pageId: session.page.pageId,
      share: session.share?.summary,
      stoppedReason,
    });
    this.installation.changed();
  }
  startShare(
    key: string,
    params: RequestParamsByMethod["browserPreview.startShare"],
  ) {
    const {
      sessionId,
      terminalId,
      expectedOrigin,
      expectedPageGeneration,
      permission,
      includePriorErrors,
    } = params;
    const session = this.#owned(key, sessionId);
    const { page, worktreePath } = session;
    const { options, root } = this.installation;
    const { canShare, origin, pageGeneration } = this.shareInfo(key, sessionId);
    // The confirmation is for the exact document the user saw. The request
    // may arrive after a redirect or even a same-origin reload.
    const confirmedDocument =
      expectedOrigin === origin && expectedPageGeneration === pageGeneration;
    if (
      !canShare ||
      !confirmedDocument ||
      [...this.#sessions.values()].some(
        (s) => s.share?.summary.terminalId === terminalId,
      )
    )
      throw new ReadingFailure("invalid_request", "Cannot share this preview");
    const agent = options.shareableAgent?.(worktreePath, terminalId);
    const current = () => {
      const resolved =
        agent && options.resolveCommandSession?.(agent.commandSessionId);
      return (
        resolved?.terminalId === terminalId &&
        resolved.worktreePath === worktreePath
      );
    };
    if (!agent?.commandSessionId || !current())
      throw new ReadingFailure("invalid_request", "Agent unavailable");
    const shareId = randomUUID();
    const bridge = new AgentBridge({
      page,
      root,
      current,
      commandSessionId: agent.commandSessionId,
      summary: {
        shareId,
        displaySessionId: session.displayId,
        worktreePath,
        terminalId,
        agentLabel: agent.cliName,
        origin,
        permission,
        includesPriorErrors: includePriorErrors,
        status: "idle",
        expiresAt: Date.now() + 15 * 60_000,
      },
      changed: () => this.#publishShare(session),
      stop: (reason) => this.stopShare(shareId, reason),
    });
    session.share = bridge;
    if (!session.channel) this.#scheduleIdleClose(session);
    this.#publishShare(session);
    return { share: bridge.summary };
  }
  stopShare(shareId: string, reason: StopReason) {
    for (const session of this.#sessions.values()) {
      const { share } = session;
      if (share?.summary.shareId !== shareId) continue;
      session.share = undefined;
      share.close();
      this.#publishShare(session, reason);
      return;
    }
  }
  commandSessionEnded(id: string) {
    for (const { share } of this.#sessions.values())
      if (share?.commandSessionId === id)
        this.stopShare(share.summary.shareId, "agent_exited");
  }
  command(id: string, argv: string[]) {
    if (argv[1] === "--help")
      return Promise.resolve({ ok: true, text: previewHelp });
    for (const { share } of this.#sessions.values())
      if (share?.commandSessionId === id) return share.command(argv);
    return Promise.resolve(noShare);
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
  async #create(
    key: string,
    worktreePath: string,
    deviceScaleFactor: number,
    url: string,
  ) {
    const { root, options, config, fontConfig } = this.installation;
    const id = randomUUID();
    let lastAddress = statusAddress(url);
    const emit = (message: Event | Uint8Array) => {
      const session = this.#sessions.get(id);
      if (!session) return;
      session.channel?.send(message);
      if (!(message instanceof Uint8Array) && message.type === "state") {
        const address = statusAddress(message.url);
        if (address !== lastAddress) {
          lastAddress = address;
          this.installation.changed();
        }
      }
    };
    const proxy = new PreviewProxy({
      managementPorts: options.managementPorts,
      assignedPort: () => options.store.assignedPort(worktreePath),
      allowed: () =>
        this.installation.config.allowedWorktreeOrigins[worktreePath] ?? [],
      sharedOrigin: () => page?.share?.origin,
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
      page.state.url = url;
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
            if (same(s) && !s.share) await this.#close(s, "closed");
          if (this.#sessions.size >= maxSessions) {
            const oldest = [...this.#detached].find((s) => !s.share);
            if (!oldest) return failure("session_limit");
            await this.#close(oldest, "idle");
          }
          for (const [s, closed] of this.#closing)
            if (s.worktreePath === open.worktreePath) await closed;
          current = await this.#create(
            channel.key,
            open.worktreePath,
            open.viewport.deviceScaleFactor,
            target.url,
          );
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
        if (!session.share?.overridesViewport)
          void page.resize(open.viewport).catch(() => undefined);
        if (session.share?.valid()) {
          channel.send({
            type: "share",
            pageId: page.pageId,
            share: session.share.summary,
          });
          session.share.syncViewport();
        }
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
    if (
      session.share &&
      ["takeover", "navigate", "reload", "goBack", "goForward"].includes(m.type)
    )
      this.stopShare(session.share.summary.shareId, "user_took_over");
    if (m.type === "takeover") return;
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
      this.#scheduleIdleClose(session);
    }
  }
  #scheduleIdleClose(session: Session) {
    clearTimeout(session.timer);
    session.timer = setTimeout(
      () => {
        if (session.channel) return;
        session.share?.valid();
        if (!session.share) void this.#close(session, "idle");
        else this.#scheduleIdleClose(session);
      },
      Math.max(
        15 * 60 * 1000,
        (session.share?.summary.expiresAt ?? 0) - Date.now(),
      ),
    ).unref();
  }
  #close(session: Session, reason: Reason, force = false) {
    if (session.share)
      this.stopShare(session.share.summary.shareId, "session_closed");
    session.page.errors.clear();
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
