// The authoritative screen remains alive while the Host is disconnected.
import { createServer } from "node:net";
import { chmod, mkdir, rename, rm, open } from "node:fs/promises";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { dirname, join } from "node:path";
import * as pty from "node-pty";
import {
  buildTerminalSnapshotRestoreSequence,
  buildWindowsPtyCompatibilityOptions,
} from "@iori/protocol/terminal-restore";
import type { CommandCaller } from "../../teams/local-command.ts";
import { EventQueue } from "./event-queue.ts";
import { HeadlessEmulator } from "./headless-emulator.ts";
import { HookReceiver } from "./hook-receiver.ts";
import { CommandReceiver } from "./command-receiver.ts";
import { capturePtyIdentity, closePtyMaster, killPty } from "./pty-kill.ts";
import { getWindowsPtyCompatibility } from "../platform.ts";
import { DaemonChannel, type Handlers } from "./channel.ts";
import {
  DAEMON_PROTOCOL,
  type DaemonRpc,
  type HostRpc,
  type PtyScreen,
  type PtyEvent,
  type PtyState,
  type PtyModes,
} from "./protocol.ts";
import type { ParserSubscriptions } from "./parser-events.ts";
import terminalNative from "@iori/terminal-native";
import type { TerminalViewAttributes } from "../shared/terminal-view-attributes.ts";

interface Session {
  id: string;
  child?: pty.IPty;
  identity?: ReturnType<typeof capturePtyIdentity>;
  conptyDll?: boolean;
  emulator: HeadlessEmulator;
  serial: Promise<void>;
  exit?: { exitCode: number; signal?: number };
  exited: Promise<void>;
  stopping?: Promise<void>;
  frozen: boolean;
  parsed: Promise<void>;
  paused: boolean;
  attributes: TerminalViewAttributes | null;
  sequence: number;
  sentModes?: string;
}
export async function runTerminalDaemon(root: string, endpoint: string) {
  const token = randomBytes(32),
    descriptorPath = join(root, "terminal-daemon", "connection.json");
  const sessions = new Map<string, Session>();
  const peers = new Set<DaemonChannel<HostRpc, DaemonRpc>>();
  const hooks = new HookReceiver();
  const hookRoutes = new Map<string, ReturnType<HookReceiver["register"]>>();
  type Route = Awaited<ReturnType<CommandReceiver["prepare" | "register"]>>;
  const routes = new Map<string, Route>();
  // RPC handlers can overlap while a directory is being created.
  const routeChanges = new Map<string, Promise<void>>();
  async function changeRoute<T>(
    key: string,
    change: (route?: Route) => Promise<T>,
  ) {
    const previous = routeChanges.get(key);
    const next = Promise.withResolvers<void>();
    routeChanges.set(key, next.promise);
    try {
      await previous;
      return await change(routes.get(key));
    } finally {
      next.resolve();
      if (routeChanges.get(key) === next.promise) routeChanges.delete(key);
    }
  }
  const events = new EventQueue();
  const draining = new Set<string>();
  let host: DaemonChannel<HostRpc, DaemonRpc> | undefined,
    active = false,
    eventsReady = false,
    ending = false;
  let subscriptions: ParserSubscriptions = { osc: [], csi: [] };
  const waiters = new Set<() => void>();
  function wake() {
    for (const done of waiters) done();
    waiters.clear();
  }
  function retain(event: PtyEvent) {
    events.push(event);
    if (!eventsReady) events.trim();
    else if (!draining.has(event.id)) void deliver(event.id);
  }
  function drain() {
    for (const id of events.ids) if (!draining.has(id)) void deliver(id);
  }
  async function deliver(id: string) {
    draining.add(id);
    const recipient = host;
    try {
      let entry;
      while (eventsReady && host && (entry = events.first(id))) {
        await host.call("event", entry);
        events.remove(entry);
      }
    } catch {
      /* Unprocessed hooks and exits remain for the next Host. */
    } finally {
      draining.delete(id);
      if (host && host !== recipient && eventsReady) drain();
    }
  }
  const commands: CommandReceiver<CommandCaller> =
    new CommandReceiver<CommandCaller>(async (caller, argv, session) => {
      while (!host || !eventsReady) {
        if (ending) throw new Error("Terminal daemon stopped");
        await new Promise<void>((resolve) => waiters.add(resolve));
      }
      if (!commands.hasSession(session))
        throw new Error("Command session ended");
      // A call already handed to the Host is never repeated after a disconnect.
      try {
        return await host.call("command", caller, argv, session);
      } catch {
        return {
          ok: false,
          text: "結果は分かりません。`iori tasks` で状態を確かめてから、必要なら実行し直してください。\n",
        };
      }
    });
  await commands.listen(root);
  await hooks.listen();
  const modes = (s: Session): PtyModes => ({
    modes: s.emulator.getModes(),
    showCursor: s.emulator.showCursor,
  });
  const state = (s: Session): PtyState => {
    // A complete state is also delivered by attach and screenWrite. The next
    // output must compare against the modes this Host actually received.
    s.sentModes = undefined;
    return {
      ...modes(s),
      sequence: s.sequence,
      osc: [...s.emulator.parserEvents.latest.values()],
    };
  };
  const screen = (s: Session): PtyScreen => ({
    id: s.id,
    pid: s.child?.pid ?? 0,
    live: Boolean(s.child && !s.exit),
    exit: s.exit,
    snapshot: s.emulator.getSnapshot(),
    state: state(s),
  });
  async function snapshots() {
    for (const s of sessions.values()) s.child?.pause();
    await Promise.all([...sessions.values()].map((s) => s.serial));
    return [...sessions.values()].map(screen);
  }
  async function stop(s: Session) {
    const child = s.child;
    if (!s.stopping && child && (!s.exit || s.conptyDll)) {
      const stopping = Promise.resolve()
        .then(async () => {
          s.paused = false;
          s.frozen = false;
          wake();
          child.resume();
          if (!s.exit) {
            await killPty(child, s.identity, s.exited);
            // No exit notification: detach without inventing an exit status.
            if (!s.exit) {
              closePtyMaster(child);
              s.child = undefined;
            }
          } else if (s.conptyDll) child.kill();
        })
        .catch((error: unknown) => {
          if (s.stopping === stopping) s.stopping = undefined;
          throw error;
        });
      s.stopping = stopping;
    }
    await s.stopping;
  }
  const server = createServer((socket) => {
    const peer = new DaemonChannel<HostRpc, DaemonRpc>(socket);
    peers.add(peer);
    let authenticated = false;
    peer.disconnected = () => {
      peers.delete(peer);
      if (host === peer) {
        host = undefined;
        active = false;
        eventsReady = false;
        events.trim();
        wake();
        for (const s of sessions.values()) {
          s.paused = false;
          s.frozen = false;
          s.child?.resume();
        }
      }
    };
    peer.authorize = (method) => {
      if (!authenticated && method !== "hello") {
        peer.close();
        throw new Error("Unauthorized terminal connection");
      }
      if (
        authenticated &&
        method !== "attach" &&
        method !== "shutdown" &&
        host !== peer
      )
        throw new Error("Terminal Host is not attached");
    };
    peer.handle = {
      hello(supplied) {
        if (
          authenticated ||
          typeof supplied !== "string" ||
          !/^[a-f0-9]{64}$/u.test(supplied) ||
          !timingSafeEqual(Buffer.from(supplied, "hex"), token)
        ) {
          peer.close();
          throw new Error("Unauthorized terminal connection");
        }
        authenticated = true;
        return { version: DAEMON_PROTOCOL, pid: process.pid };
      },
      async shutdown() {
        ending = true;
        eventsReady = false;
        events.trim();
        wake();
        const saved = await snapshots();
        await Promise.all([...sessions.values()].map(stop));
        for (const s of sessions.values()) s.emulator.dispose();
        await hooks.close();
        await Promise.all(routeChanges.values());
        for (const route of routes.values())
          if (!("session" in route)) await route.dispose();
        await commands.close();
        await rm(descriptorPath, { force: true });
        if (process.platform !== "win32")
          await rm(dirname(endpoint), { recursive: true, force: true });
        setImmediate(() => {
          for (const connection of peers) connection.socket.end();
          server.close();
        });
        return saved;
      },
      async attach(requested) {
        subscriptions = requested;
        for (const s of sessions.values())
          s.emulator.parserEvents.subscribe(subscriptions);
        host?.close();
        host = undefined;
        active = false;
        eventsReady = false;
        events.trim();
        for (const session of sessions.values()) {
          session.frozen = false;
          session.paused = false;
        }
        wake();
        const saved = await snapshots();
        host = peer;
        return saved;
      },
      activate() {
        active = true;
        wake();
        for (const s of sessions.values()) if (!s.paused) s.child?.resume();
      },
      commandsReady() {
        eventsReady = true;
        wake();
        drain();
      },
      pauseCommands() {
        eventsReady = false;
        events.trim();
      },
      commandRoute(key, caller, base, options) {
        return changeRoute(key, async (route) => {
          if (route && options?.rotate) {
            routes.delete(key);
            await route.dispose();
            route = undefined;
          }
          if (options?.prepareOnly) {
            route ??= await commands.prepare(base);
            if ("session" in route) {
              const {
                IORI_COMMAND_AUTH: _auth,
                IORI_COMMAND_SESSION: _session,
                ...paths
              } = route.env;
              return paths;
            }
          } else if (!route || !("session" in route)) {
            route = await commands.register(caller, base, route);
          }
          routes.set(key, route);
          return route.env;
        });
      },
      retireRoute(key, expectedSession) {
        return changeRoute(key, async (route) => {
          if (
            !route ||
            (expectedSession != null &&
              route.env.IORI_COMMAND_SESSION !== expectedSession)
          )
            return;
          routes.delete(key);
          await route.dispose();
        });
      },
      hookRoute(id) {
        let route = hookRoutes.get(id);
        if (!route) {
          route = hooks.register(async (payload) => {
            retain({ id, kind: "hook", payload });
          });
          hookRoutes.set(id, route);
        }
        return route.url;
      },
      retireHook(id) {
        hookRoutes.get(id)?.dispose();
        hookRoutes.delete(id);
      },
      async screen(id, cols, rows, seed, links) {
        if (sessions.has(id)) return state(sessions.get(id)!);
        let session!: Session;
        const windowsHost = process.platform === "win32";
        const emulator = new HeadlessEmulator({
          cols,
          rows,
          scrollback: 5000,
          ...buildWindowsPtyCompatibilityOptions(getWindowsPtyCompatibility()),
          onQueryReply: (reply) => session?.child?.write(reply),
        });
        if (windowsHost)
          emulator.installConptyPrimaryDeviceAttributesOverride();
        emulator.installViewAttributeResponder(
          () => session?.attributes ?? null,
        );
        emulator.parserEvents.subscribe(subscriptions);
        emulator.setRestoredOscLinks(links);
        await emulator.write(seed);
        session = {
          id,
          emulator,
          serial: Promise.resolve(),
          parsed: Promise.resolve(),
          exited: Promise.resolve(),
          paused: false,
          frozen: false,
          attributes: null,
          sequence: 0,
        };
        sessions.set(id, session);
        return state(session);
      },
      async snapshot(id, scrollbackRows) {
        const s = sessions.get(id)!;
        await s.parsed;
        return s.emulator.getSnapshot({
          scrollbackRows,
        });
      },
      async screenState(id) {
        const session = sessions.get(id);
        if (!session?.child) return undefined;
        await session.parsed;
        return session.emulator.getScreenState();
      },
      async visibleLines(id) {
        const session = sessions.get(id);
        if (!session?.child) return undefined;
        await session.parsed;
        return session.emulator.getVisibleLines();
      },
      async visibleLinesFromSnapshot(snapshot) {
        const emulator = new HeadlessEmulator({
          cols: snapshot.cols,
          rows: snapshot.rows,
          scrollback: 0,
          ...buildWindowsPtyCompatibilityOptions(getWindowsPtyCompatibility()),
        });
        try {
          await emulator.write(buildTerminalSnapshotRestoreSequence(snapshot));
          return emulator.getVisibleLines();
        } finally {
          emulator.dispose();
        }
      },
      async screenWrite(id, data) {
        const s = sessions.get(id)!;
        s.parsed = s.emulator.write(data);
        await s.parsed;
        return state(s);
      },
      screenCursor(id) {
        return sessions.get(id)!.emulator.getCursorRow();
      },
      async freeze(id) {
        const s = sessions.get(id)!;
        s.child?.pause();
        s.serial = s.serial.then(() => {
          s.frozen = true;
        });
        await s.serial;
      },
      thaw(id) {
        const s = sessions.get(id);
        if (s) {
          s.frozen = false;
          wake();
          if (!s.paused) s.child?.resume();
        }
      },
      async spawn(request) {
        const session = sessions.get(request.id)!;
        await stop(session);
        if (ending || sessions.get(request.id) !== session)
          throw new Error("Terminal is stopped");
        const emulator = session.emulator;
        const child = pty.spawn(
          request.executable,
          request.args,
          request.options,
        );
        let exited!: () => void;
        session.child = child;
        session.identity = capturePtyIdentity(child.pid);
        session.conptyDll =
          process.platform === "win32" &&
          "useConptyDll" in request.options &&
          Boolean(request.options.useConptyDll);
        session.exit = undefined;
        session.stopping = undefined;
        session.exited = new Promise((resolve) => {
          exited = resolve;
        });
        child.onData((data) => {
          if (session.stopping || session.child !== child) return;
          child.pause();
          session.serial = session.serial
            .then(async () => {
              while (
                ((host && !active) || session.frozen) &&
                !ending &&
                !session.stopping
              )
                await new Promise<void>((resolve) => waiters.add(resolve));
              if (session.stopping || session.child !== child) return;
              emulator.parserEvents.take();
              session.parsed = emulator.write(data, {
                forwardQueryReplies: true,
              });
              await session.parsed;
              session.sequence++;
              const events = emulator.parserEvents.take();
              const currentModes = modes(session);
              const encodedModes = JSON.stringify(currentModes);
              if (
                host &&
                active &&
                !session.stopping &&
                session.child === child
              ) {
                await host
                  .call("data", child.pid, {
                    sequence: session.sequence,
                    data,
                    events,
                    ...(session.sentModes === encodedModes
                      ? {}
                      : { modes: currentModes }),
                  })
                  .then(
                    () => {
                      session.sentModes = encodedModes;
                    },
                    () => {},
                  );
              }
            })
            .finally(() => {
              if (!session.paused && !session.frozen && !ending) child.resume();
            });
        });
        child.onExit((value) => {
          if (session.child !== child) return;
          session.exit = value;
          exited();
          session.serial = session.serial.then(() => {
            retain({
              id: session.id,
              kind: "exit",
              pid: child.pid,
              ...value,
            });
          });
        });
        return { pid: child.pid };
      },
      write(id, data) {
        const session = sessions.get(id);
        if (!session?.child || session.exit || session.stopping)
          throw new Error("Terminal is stopped");
        session.child.write(data);
      },
      resize(id, cols, rows) {
        const s = sessions.get(id);
        if (s) {
          s.emulator.resize(cols, rows);
          s.child?.resize(cols, rows);
        }
      },
      attributes(id, attributes) {
        const s = sessions.get(id);
        if (s) {
          s.attributes = attributes;
          s.emulator.applyPushedViewAttributes(s.attributes);
        }
      },
      pause(id) {
        const s = sessions.get(id);
        if (s) {
          s.paused = true;
          s.child?.pause();
        }
      },
      resume(id) {
        const s = sessions.get(id);
        if (s) {
          s.paused = false;
          if (!s.frozen) s.child?.resume();
        }
      },
      async kill(id) {
        const s = sessions.get(id);
        if (s) {
          await stop(s);
          return s.exit;
        }
      },
      async remove(id) {
        const s = sessions.get(id);
        if (s) {
          await stop(s);
          s.emulator.dispose();
          sessions.delete(s.id);
        }
      },
    } satisfies Handlers<DaemonRpc>;
  });
  await mkdir(join(root, "terminal-daemon"), { recursive: true, mode: 0o700 });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(endpoint, resolve);
  });
  if (process.platform === "win32")
    terminalNative.restrictTerminalPipe(endpoint);
  else await chmod(endpoint, 0o600);
  const descriptor = await open(descriptorPath + ".tmp", "w", 0o600);
  try {
    await descriptor.writeFile(
      JSON.stringify({
        version: DAEMON_PROTOCOL,
        pid: process.pid,
        token: token.toString("hex"),
        endpoint,
      }),
    );
    await descriptor.sync();
  } finally {
    await descriptor.close();
  }
  await rename(descriptorPath + ".tmp", descriptorPath);
  if (process.send) {
    process.send("ready");
    process.disconnect();
  }
}
