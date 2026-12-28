import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows, clearMocks } from "@tauri-apps/api/mocks";

// Use the same platform adapter as the native Client, with Tauri's IPC fixture.
Object.assign(globalThis, { window: { crypto } });
registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "#native-platform"
        ? new URL("./native-platform-tauri.ts", import.meta.url).href
        : specifier,
      context,
    );
  },
});
const { native } = await import("./native.ts");
const { PagedList } = await import("./reading/paged.ts");
const { createReadingTransport } = await import("./reading/transport.ts");
const { ConnectionController } = await import("./connection.ts");

const host = {
  publicKey: "a".repeat(64),
  hostName: "Host",
  addresses: ["127.0.0.1:1234"],
};
const snapshot = {
  type: "snapshot",
  host: { ...host, hostName: "Updated" },
  devices: [],
  currentDevicePublicKey: "b".repeat(64),
};
type Subscription = { connectionId: string; subscriptionId: string };
const deliver = (subscription: Subscription, value: unknown) =>
  emit("native://stream", { ...subscription, json: JSON.stringify(value) });

async function connectHost(
  t: TestContext,
  onSubscribe?: (stream: Subscription) => void,
  onSetName?: (name: string) => Promise<string>,
) {
  const controller = new ConnectionController();
  const requests: string[] = [];
  const streams: Subscription[] = [];
  const disconnected: string[] = [];
  const cancelled: string[] = [];
  const cleared: string[] = [];
  mockWindows("main");
  mockIPC(
    (command, args) => {
      if (command === "native_initial_state")
        return {
          publicKey: snapshot.currentDevicePublicKey,
          hosts: [host],
          mobile: true,
        };
      if (
        command === "native_save_view" &&
        args &&
        "scope" in args &&
        "value" in args &&
        args.value === null
      )
        cleared.push(String(args.scope));
      if (command === "native_connect")
        return { connectionId: crypto.randomUUID() };
      if (command === "native_disconnect" && args && "connectionId" in args)
        disconnected.push(String(args.connectionId));
      if (command === "native_cancel_stream" && args && "streamId" in args)
        cancelled.push(String(args.streamId));
      if (!args || !("json" in args)) return;
      const { method, params } = JSON.parse(String(args.json));
      if (command === "native_request") {
        requests.push(method);
        if (method === "host.name.set") return onSetName?.(params.name);
        if (method === "teams.list")
          return JSON.stringify({
            ok: true,
            result: { teams: [], templates: {}, cliNames: {}, limits: {} },
          });
        if (method === "automation.list")
          return JSON.stringify({
            ok: true,
            result: { automations: [], timeZone: "UTC" },
          });
        if (method === "pair") {
          const device = {
            publicKey: snapshot.currentDevicePublicKey,
            name: "Mobile",
            registeredAt: 1,
          };
          return JSON.stringify({ ok: true, result: { host, device } });
        }
        return JSON.stringify({
          ok: true,
          result: method === "host.info" ? host : { folders: [] },
        });
      }
      if (command === "native_subscribe" && method === "events") {
        const subscription = {
          connectionId: String(args.connectionId),
          subscriptionId: String(args.cancelKey),
        };
        streams.push(subscription);
        onSubscribe?.(subscription);
        return { subscriptionId: subscription.subscriptionId };
      }
    },
    { shouldMockEvents: true },
  );
  t.after(() => {
    controller.setForeground(false);
    clearMocks();
  });
  await controller.initialize();
  await setImmediate();
  assert.equal(streams.length, 1);
  const history = () =>
    controller.requestHost(host.publicKey, "folders.history", {});
  return {
    controller,
    history,
    streams,
    requests,
    cancelled,
    disconnected,
    cleared,
  };
}

test("Host requests wait for the event snapshot without a separate host.info request", async (t) => {
  const { controller, history, streams, requests } = await connectHost(t);
  assert.equal(
    controller.getSnapshot().hostConnectionPhase[host.publicKey],
    "connecting",
  );
  assert.equal(controller.getSnapshot().disconnectedAt, undefined);
  const reading = history();
  const stream = streams[0]!;
  await deliver({ ...stream, subscriptionId: "another-watch" }, snapshot);
  await setImmediate();
  assert.deepEqual(requests, []);
  assert.equal(controller.getSnapshot().connected, false);
  assert.deepEqual(controller.getSnapshot().connectedHosts, []);
  await deliver(stream, snapshot);
  assert.ok((await reading)?.ok);
  assert.deepEqual(requests, ["folders.history"]);
  assert.equal(controller.getSnapshot().host?.hostName, "Updated");
  assert.deepEqual(controller.getSnapshot().connectedHosts, [host.publicKey]);
  assert.ok(
    (await controller.requestHost(host.publicKey, "host.info", {}))?.ok,
  );
  assert.deepEqual(requests, ["folders.history", "host.info"]);
});

test("Host name snapshots, events and replies keep all Client lists in sync without reverting newer names", async (t) => {
  const defaults = { defaultHostName: "Desktop", hostName: "Desktop" };
  const named = (name: string) => ({
    ...defaults,
    hostName: name,
    customHostName: name,
  });
  const { controller, streams } = await connectHost(
    t,
    undefined,
    async (name) => {
      if (name === "Second") {
        await deliver(stream, { type: "host.name", ...named(name) });
        await deliver(stream, { type: "host.name", ...named("Latest") });
      }
      if (name === "Third")
        await deliver(stream, { ...snapshot, host: { ...host, ...defaults } });
      return JSON.stringify({ ok: true, result: named(name) });
    },
  );
  const stream = streams[0]!;
  const expectName = (customHostName?: string) => {
    const state = controller.getSnapshot();
    for (const current of [
      state.host,
      state.observedHosts[host.publicKey],
      state.initial?.hosts.find((item) => item.publicKey === host.publicKey),
    ]) {
      assert.equal(current?.hostName, customHostName ?? defaults.hostName);
      assert.equal(current?.defaultHostName, defaults.defaultHostName);
      assert.equal(current?.customHostName, customHostName);
    }
  };
  await deliver(stream, { ...snapshot, host: { ...host, ...named("Office") } });
  expectName("Office");
  await deliver(stream, { type: "host.name", ...defaults });
  expectName();

  assert.equal(await controller.updateHostName(host.publicKey, "First"), true);
  expectName("First");
  assert.equal(await controller.updateHostName(host.publicKey, "Second"), true);
  expectName("Latest");
  assert.equal(await controller.updateHostName(host.publicKey, "Third"), true);
  expectName();
});

test("team and automation lists share only concurrent reads on a Host", async (t) => {
  const { controller, streams, requests } = await connectHost(t);
  await deliver(streams[0]!, snapshot);
  for (const method of ["teams.list", "automation.list"] as const) {
    const read = () => controller.requestHost(host.publicKey, method, {});
    const [first, second] = await Promise.all([read(), read()]);
    assert.ok(first?.ok && second?.ok);
    assert.equal(requests.filter((name) => name === method).length, 1);
    assert.ok((await read())?.ok);
    assert.equal(requests.filter((name) => name === method).length, 2);
  }
});

test("a failed subscription send retries on a fresh connection and accepts an early snapshot", async (t) => {
  let first = true;
  const { controller, history, streams, disconnected } = await connectHost(
    t,
    (stream) => {
      if (first) {
        first = false;
        throw new Error("connection closed");
      }
      void deliver(stream, snapshot);
    },
  );
  assert.equal(controller.getSnapshot().connected, false);
  assert.equal(
    controller.getSnapshot().hostConnectionPhase[host.publicKey],
    "reconnecting",
  );
  assert.equal(controller.getSnapshot().disconnectedAt, undefined);
  assert.deepEqual(disconnected, [streams[0]!.connectionId]);
  assert.ok((await history())?.ok);
  assert.notEqual(streams[1]!.connectionId, streams[0]!.connectionId);
  assert.equal(controller.getSnapshot().connected, true);
});

test("a subscription rejection before the native reply revokes the device", async (t) => {
  const { controller, history, streams, disconnected } = await connectHost(
    t,
    (stream) => {
      void deliver(stream, { ok: false, error: { code: "not_registered" } });
    },
  );
  assert.equal(controller.getSnapshot().revoked, true);
  assert.equal(await history(), undefined);
  assert.deepEqual(disconnected, [streams[0]!.connectionId]);
  await deliver(streams[0]!, snapshot);
  assert.equal(controller.getSnapshot().connected, false);
  assert.equal(streams.length, 1);
});

test("revocation and forgetting a Host clear its saved workspace list", async (t) => {
  const { controller, streams, cleared } = await connectHost(t);
  const scope = `workspace-catalog:${host.publicKey}`;
  await deliver(streams[0]!, snapshot);
  await deliver(streams[0]!, {
    type: "device.revoked",
    publicKey: snapshot.currentDevicePublicKey,
  });
  await setImmediate();
  assert.equal(
    controller.getSnapshot().hostConnectionPhase[host.publicKey],
    "revoked",
  );
  assert.deepEqual(cleared, [scope]);
  await controller.forgetHost(host.publicKey);
  assert.deepEqual(cleared, [scope, scope]);
  assert.equal(
    controller.getSnapshot().hostConnectionPhase[host.publicKey],
    undefined,
  );
});

test("a lost first snapshot after registration retries without reusing the invitation", async (t) => {
  const { controller, history, streams, requests } = await connectHost(t);
  await deliver(streams[0]!, { ok: false, error: { code: "not_registered" } });
  const registered = controller.pair(
    {
      version: 1,
      hostKey: host.publicKey,
      hostName: host.hostName,
      addresses: host.addresses,
      secret: "A".repeat(43),
      expiresAt: Number.MAX_SAFE_INTEGER,
    },
    "Mobile",
  );
  await setImmediate();
  await emit("native://subscription-ended", streams[1]);
  assert.equal(await registered, true);
  assert.equal(controller.getSnapshot().revoked, false);
  assert.equal(controller.getSnapshot().connected, false);
  const reading = history();
  await setImmediate();
  await deliver(streams[2]!, snapshot);
  assert.ok((await reading)?.ok);
  assert.deepEqual(requests, ["pair", "folders.history"]);
});

test("failed or cancelled subscriptions release pending requests and ignore late snapshots", async (t) => {
  const { controller, history, streams, cancelled, disconnected } =
    await connectHost(t);
  const first = history();
  await deliver(streams[0]!, { ...snapshot, host: {} });
  assert.equal(await first, undefined);
  assert.deepEqual(cancelled, [streams[0]!.subscriptionId]);
  const second = history();
  await setImmediate();
  await emit("native://subscription-ended", streams[1]);
  assert.equal(await second, undefined);
  const third = history();
  await setImmediate();
  await emit("native://disconnected", {
    connectionId: streams[2]!.connectionId,
    reason: "closed",
  });
  assert.equal(await third, undefined);
  const fourth = history();
  await setImmediate();
  controller.setForeground(false);
  assert.equal(await fourth, undefined);
  assert.deepEqual(disconnected, [streams[3]!.connectionId]);
  controller.setForeground(true);
  await setImmediate();
  for (const stream of streams.slice(0, 4)) await deliver(stream, snapshot);
  assert.equal(controller.getSnapshot().connected, false);
  await deliver(streams[4]!, snapshot);
  assert.ok((await history())?.ok);
});

test("a failed notification fetch releases its pending-event listener", async (t) => {
  t.after(clearMocks);
  let reads = 0;
  mockIPC(
    (command) => {
      assert.equal(command, "native_take_notifications");
      if (++reads === 1) throw new Error("fetch failed");
      return [];
    },
    { shouldMockEvents: true },
  );
  await assert.rejects(
    native.onNotification(() => {}),
    /fetch failed/u,
  );
  await emit("native://notification-pending");
  assert.equal(reads, 1);
});

test("refresh reads the current page after the previous read fails", async () => {
  let failPrevious!: (error: Error) => void;
  const previous = new Promise<{ items: string[] }>((_, reject) => {
    failPrevious = reject;
  });
  let reads = 0;
  const list = new PagedList(() =>
    ++reads === 1
      ? previous
      : Promise.resolve({ items: ["current"], total: 1 }),
  );
  const errors: unknown[] = [];
  list.subscribe(() => {
    if (list.error) errors.push(list.error);
  });
  list.ensure(0, 0);
  list.refresh();
  failPrevious(new Error("previous page failed"));
  await setImmediate();
  assert.deepEqual(errors, []);
  assert.equal(list.get(0), "current");
});

test("ending one reading watch restores only that subscription and rereads the folder", async (t) => {
  t.after(clearMocks);
  mockWindows("main");
  const ids: string[] = [];
  mockIPC(
    (command, args) => {
      if (command === "native_subscribe" && args && "cancelKey" in args) {
        const subscriptionId = String(args.cancelKey);
        ids.push(subscriptionId);
        return { subscriptionId };
      }
    },
    { shouldMockEvents: true },
  );
  const controller = new ConnectionController();
  t.mock.method(controller, "connectionIdOf", () => "connection");
  t.mock.method(controller, "getSnapshot", () => ({
    connectedHosts: ["host"],
  }));
  const changes: unknown[] = [];
  const stop = createReadingTransport("host", controller).watch(
    "/folder",
    "files",
    (change) => changes.push(change),
    assert.fail,
  );
  t.after(() => {
    stop();
  });
  await setImmediate();
  const ended = (id: string) =>
    emit("native://subscription-ended", {
      connectionId: "connection",
      subscriptionId: id,
    });
  const [first] = ids;
  assert.ok(first);
  await ended("another-watch");
  assert.deepEqual(ids, [first]);
  await ended(first);
  await setImmediate();
  assert.equal(ids.length, 2);
  assert.notEqual(ids[1], first);
  assert.deepEqual(changes, [{}, {}]);
  stop();
  await ended(ids[1]);
  assert.equal(ids.length, 2);
});

test("a delayed CLI snapshot preserves intervening order and usage updates", async () => {
  const { updateCliList } = await import("./cli-list.ts");
  const previousUsage = { windows: [{ minutes: 60, remaining: 80 }] };
  const newUsage = { windows: [{ minutes: 60, remaining: 65 }] };
  const first = { id: "a", name: "A", hidden: false, usage: previousUsage };
  const second = { id: "b", name: "B", hidden: false };
  let state = updateCliList(
    { hostKey: "host", list: { clis: [] }, error: false },
    "host",
    { type: "reading" },
  );
  state = updateCliList(state, "host", {
    type: "changed",
    event: { type: "cli.usage", cliId: "a" },
  });
  state = updateCliList(state, "host", {
    type: "changed",
    event: { type: "cli.order.changed", order: ["b", "a"] },
  });
  state = updateCliList(state, "host", {
    type: "changed",
    event: { type: "cli.usage", cliId: "b", usage: newUsage },
  });
  const { list } = updateCliList(state, "host", {
    type: "received",
    list: { clis: [first, second] },
  });
  assert.deepEqual(list.clis, [
    { ...second, usage: newUsage },
    { ...first, usage: undefined },
  ]);
});

test("an opening terminal drains accepted input through stream replacement and tab close", async (t) => {
  const { TerminalStreamController } =
    await import("./terminal/terminal-stream-controller.ts");
  let finishOpening!: () => void;
  const opened = new Promise<void>((resolve) => {
    finishOpening = resolve;
  });
  let finishWriting!: () => void;
  const written = new Promise<void>((resolve) => {
    finishWriting = resolve;
  });
  const messages: { command: string; id: string; data?: string }[] = [];
  mockIPC(
    async (command, args) => {
      if (!args || !("streamId" in args)) return;
      const id = String(args.streamId);
      if (command === "native_terminal_open") await opened;
      if (command === "native_terminal_write") await written;
      const data =
        "json" in args ? JSON.parse(String(args.json)).data : undefined;
      messages.push({ command, id, data });
    },
    { shouldMockEvents: true },
  );
  t.after(clearMocks);
  const stream = new TerminalStreamController(
    "view",
    () => true,
    () => ({ cols: 80, rows: 24 }),
    assert.fail,
  );
  const stop = stream.attach({
    connectionId: "connection",
    terminalId: "terminal",
    mobile: false,
    fullHistory: () => true,
    measure: async () => ({
      fitted: true,
      attributes: {
        foreground: [255, 255, 255],
        background: [0, 0, 0],
        cursor: [255, 255, 255],
        ansi: Array.from({ length: 256 }, () => [0, 0, 0]),
        colorSchemeMode: "dark",
        cursorStyle: "block",
        cursorBlink: true,
      },
    }),
    claimOnOpen: () => true,
    apply: async () => {},
    ended: () => true,
  });
  const first = stream.snapshot().id;
  stream.input("first");
  await setImmediate();
  stream.reopen();
  const second = stream.snapshot().id;
  stream.input("second");
  stop();
  await setImmediate();
  assert.equal(messages.length, 0);
  finishOpening();
  await setImmediate();
  assert.ok(
    messages.every((message) => message.command === "native_terminal_open"),
  );
  finishWriting();
  await setImmediate();
  for (const [id, data] of [
    [first, "first"],
    [second, "second"],
  ]) {
    assert.deepEqual(
      messages.filter((message) => message.id === id),
      [
        { command: "native_terminal_open", id, data: undefined },
        { command: "native_terminal_write", id, data },
        { command: "native_terminal_detach", id, data: undefined },
      ],
    );
  }
});

test("window-scoped events are listened for as the current webview window", async (t) => {
  t.after(clearMocks);
  mockWindows("main", "popout-files");
  const listened: { event: unknown; target: unknown }[] = [];
  let nextHandler = 0;
  mockIPC((command, args) => {
    if (command === "plugin:event|listen" && args && "event" in args) {
      listened.push({ event: args.event, target: args.target });
      return ++nextHandler;
    }
    if (command === "plugin:event|unlisten") return null;
  });
  const stops = await Promise.all([
    native.onWindowChrome(() => {}),
    native.onPopoutEvent("native://popout-to-main", () => {}),
    native.onPopoutClosed(() => {}),
    native.onForeground(() => {}),
  ]);
  try {
    assert.deepEqual(listened, [
      {
        event: "native://window-chrome",
        target: { kind: "WebviewWindow", label: "main" },
      },
      {
        event: "native://popout-to-main",
        target: { kind: "WebviewWindow", label: "main" },
      },
      {
        event: "native://popout-closed",
        target: { kind: "WebviewWindow", label: "main" },
      },
      {
        event: "native://foreground",
        target: { kind: "WebviewWindow", label: "main" },
      },
    ]);
  } finally {
    for (const stop of stops) stop();
  }
});

test("a download cancels the temporary save if the revision or size changes", async (t) => {
  const { saveFile } = await import("./files/save-file.ts");
  t.after(clearMocks);
  mockWindows("main");
  const controller = new ConnectionController();
  t.mock.method(controller, "connectionIdOf", () => "connection");
  t.mock.method(controller, "getSnapshot", () => ({
    connectedHosts: ["host"],
  }));
  for (const change of [{ revision: "new" }, { sizeBytes: 3 }]) {
    const commands: string[] = [];
    mockIPC((command, args) => {
      if (command === "native_request" && args && "json" in args) {
        const {
          params: { offset },
        } = JSON.parse(String(args.json));
        return JSON.stringify({
          ok: true,
          result: {
            offset,
            nextOffset: offset + 1,
            bytesBase64: offset ? "Yg==" : "YQ==",
            eof: offset > 0,
            sizeBytes: 2,
            revision: "original",
            ...(offset ? change : {}),
          },
        });
      }
      commands.push(command);
      if (command === "native_file_save_begin") return "temporary";
    });
    await assert.rejects(
      saveFile(
        createReadingTransport("host", controller),
        "/project",
        "notes.txt",
        new AbortController().signal,
        () => {},
        (task) => task(),
      ),
    );
    assert.deepEqual(commands, [
      "native_file_save_begin",
      "native_file_save_write",
      "native_file_save_cancel",
    ]);
  }
});
