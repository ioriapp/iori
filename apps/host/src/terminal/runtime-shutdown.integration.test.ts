import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  decodeFrame,
  terminalServerMessageSchema,
  type TerminalOpenStream,
} from "@iori/protocol";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { setImmediate as nextTurn } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { TerminalManager } from "./manager.ts";
import { TerminalRuntime, TERMINAL_PARSER_SUBSCRIPTIONS } from "./runtime.ts";
import { RemotePtys } from "./remote-pty.ts";
import { attachTerminalDaemon, stopTerminalDaemon } from "./daemon/launch.ts";
import { HostStore } from "../store.ts";
import { CliRegistry } from "../cli/registry.ts";
import { loadNativeAddon } from "../native.ts";

const run = promisify(execFile);
const daemonEntry = fileURLToPath(
  new URL("./daemon/entry.ts", import.meta.url),
);

// The daemon deliberately outlives its Host, so ending node:test's worker does
// not own its lifetime. Only these tests own the unique root and its daemons.
// Use OS termination here: the product shutdown request can itself be the
// operation that timed out. No unrelated Host or daemon is selected.
async function stopOwnedDaemons(root: string) {
  // These integration tests run only in the Linux CI container, not on Windows.
  const descriptor = await readFile(
    join(root, "terminal-daemon", "connection.json"),
    "utf8",
  ).then(
    (value) => JSON.parse(value) as { endpoint: string },
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    },
  );
  const { stdout } = await run("ps", ["-eww", "-o", "pid=,ppid=,args="]);
  const processes = stdout
    .trim()
    .split("\n")
    .map((line) => {
      const [, pid, parent, command] = line.match(
        /^\s*(\d+)\s+(\d+)\s+(.*)$/u,
      )!;
      return { pid: Number(pid), parent: Number(parent), command: command! };
    });
  const owned = processes.filter(
    ({ command }) => command.includes(daemonEntry) && command.includes(root),
  );
  for (const parent of owned) {
    for (const child of processes) {
      if (child.parent === parent.pid && !owned.includes(child))
        owned.push(child);
    }
  }
  // PTYs have their own process groups. Killing only the daemon's group would
  // miss the shell; stop the descendants before their parent can disappear.
  for (const { pid } of owned.reverse()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ESRCH"
      ))
        throw error;
    }
  }
  if (descriptor)
    await rm(dirname(descriptor.endpoint), { recursive: true, force: true });
}

function openScreen(id: string): TerminalOpenStream {
  return {
    kind: "terminal",
    action: "open",
    operationId: randomUUID(),
    terminalId: id,
    viewId: randomUUID(),
    cols: 80,
    rows: 24,
    deviceClass: "desktop",
    snapshotMaxLines: 5000,
    snapshotMaxBytes: 1024 * 1024,
    viewAttributes: {
      foreground: [255, 255, 255],
      background: [0, 0, 0],
      cursor: [255, 255, 255],
      ansi: Array.from({ length: 16 }, () => [0, 0, 0]),
      colorSchemeMode: "dark",
      cursorStyle: "block",
      cursorBlink: false,
    },
  };
}

// E2E cannot place Host shutdown between opening a saved terminal and the real
// daemon finishing its screen restoration, or make both requests arrive in one
// socket read. Corking the real socket coalesces writes without mocking replies.
test("opening a saved terminal during shutdown never requests a missing daemon screen", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-terminal-shutdown-"));
  const store = new HostStore(join(root, "host.sqlite"));
  const addon = loadNativeAddon();
  let server: Awaited<ReturnType<typeof addon.Endpoint.bind>> | undefined;
  let client: Awaited<ReturnType<typeof addon.Endpoint.bind>> | undefined;
  const clis = new CliRegistry(store, () => {});
  let manager: TerminalManager | undefined;
  let runtime: TerminalRuntime | undefined;
  let channel:
    Awaited<ReturnType<typeof attachTerminalDaemon>>["channel"] | undefined;
  t.after(async () => {
    channel?.close();
    runtime?.disconnected();
    clis.close();
    // Start local shutdown, but never await the operation this test may have
    // timed out in. Killing its owned daemon releases the pending IPC calls.
    void manager?.close().catch(() => {});
    try {
      await stopOwnedDaemons(root);
    } finally {
      await Promise.all([client?.close(), server?.close()]);
      store.close();
    }
    await rm(root, { recursive: true, force: true });
  });
  server = await addon.Endpoint.bind(addon.generateIdentity().secretKey, [
    "127.0.0.1:0",
  ]);
  client = await addon.Endpoint.bind(addon.generateIdentity().secretKey, [
    "127.0.0.1:0",
  ]);
  manager = await TerminalManager.create(store, () => {}, root);
  const created = await manager.createTerminal(
    { clientPublicKey: "test", operationId: randomUUID() },
    root,
  );
  assert.ok(created.ok);
  const id = created.result.terminal.id;
  await manager.close();
  t.signal.throwIfAborted();
  manager = undefined;
  // The saved screen is already persisted. Preparing its restoration must not
  // depend on the fresh shell handling a graceful shutdown signal.
  await stopOwnedDaemons(root);
  t.signal.throwIfAborted();
  store.markTerminalsForRestart();
  ({ channel } = await attachTerminalDaemon(root));
  await channel.call("attach", TERMINAL_PARSER_SUBSCRIPTIONS);
  runtime = await TerminalRuntime.create(
    store,
    () => {},
    root,
    clis,
    new RemotePtys(channel),
  );
  const incoming = server.accept().then((value) => {
    assert.ok(value);
    return value.handshake();
  });
  const connection = await client.connect(
    Buffer.from(server.publicKeyHex, "hex"),
    server.boundSockets,
  );
  const hostConnection = await incoming;
  const stream = await connection.openBi();
  await stream.write(Buffer.from("open"));
  const hostStream = await hostConnection.acceptBi();
  assert.ok(hostStream);
  await hostStream.read(4);
  channel.socket.cork();
  const opening = runtime.openStream(
    hostConnection,
    hostStream,
    openScreen(id),
    async () => undefined,
  );
  const closing = runtime.close();
  await nextTurn();
  channel.socket.uncork();
  await Promise.all([opening, closing]);
  runtime = undefined;
  assert.ok(store.terminal(id)?.snapshot);
});

// E2E cannot close the daemon connection in the turn where restoring a saved
// team CLI has sent its screen and hook requests but has not received replies.
test("failed team CLI restoration never leaves an unhandled screen rejection", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-terminal-restoration-"));
  // Launching Pi installs its hooks into this test's home, not the user's.
  const home = process.env.HOME;
  const piHome = process.env.PI_CODING_AGENT_DIR;
  process.env.HOME = root;
  delete process.env.PI_CODING_AGENT_DIR;
  const store = new HostStore(join(root, "host.sqlite"));
  const clis = new CliRegistry(store, () => {});
  let manager: TerminalManager | undefined;
  let runtime: TerminalRuntime | undefined;
  let channel:
    Awaited<ReturnType<typeof attachTerminalDaemon>>["channel"] | undefined;
  t.after(async () => {
    channel?.close();
    runtime?.disconnected();
    clis.close();
    void manager?.close().catch(() => {});
    try {
      await stopOwnedDaemons(root);
    } finally {
      store.close();
    }
    await rm(root, { recursive: true, force: true });
    // Restored only after the CLIs are closed, so no hook write reaches the
    // user's home.
    if (home === undefined) delete process.env.HOME;
    else process.env.HOME = home;
    if (piHome !== undefined) process.env.PI_CODING_AGENT_DIR = piHome;
  });
  manager = await TerminalManager.create(store, () => {}, root);
  const created = await manager.createTerminal(
    { clientPublicKey: "test", operationId: randomUUID() },
    root,
  );
  assert.ok(created.ok);
  const id = created.result.terminal.id;
  await manager.close();
  t.signal.throwIfAborted();
  manager = undefined;
  // As above, this stop only prepares a saved screen for restoration.
  await stopOwnedDaemons(root);
  t.signal.throwIfAborted();
  store.markTerminalsForRestart();
  // The saved CLI identity is restoration input; no model or CLI process is
  // needed because the daemon disconnects before a process can be started.
  store.setTerminalCli(id, {
    cli: { id: "pi", name: "Pi", icon: { light: "pi-badge.svg" } },
    command: "pi",
    observed: true,
    session: { id: "restoration", file: join(root, "session.jsonl") },
    resumePending: true,
  });
  ({ channel } = await attachTerminalDaemon(root));
  await channel.call("attach", TERMINAL_PARSER_SUBSCRIPTIONS);
  runtime = await TerminalRuntime.create(
    store,
    () => {},
    root,
    clis,
    new RemotePtys(channel),
  );
  channel.socket.cork();
  const resuming = runtime.restartTeamTerminal(id, {
    conversation: "restoration",
    env: {},
    team: {
      trustWorkspace: false,
      candidate: {
        id: "parent",
        cli: "pi",
        model: "openai/gpt-6-luna",
        tools: [],
        minimum: "",
      },
      instructions: "",
      instructionFile: join(root, "instructions.md"),
      teamFilesDirectory: root,
      commandDirectory: root,
    },
  });
  const rejected = assert.rejects(
    resuming,
    /Terminal daemon connection closed/u,
  );
  await nextTurn();
  // Stop through the real daemon's independent control connection. Its socket
  // close rejects both outstanding requests, including the deferred screen.
  await stopTerminalDaemon(root);
  t.signal.throwIfAborted();
  await rejected;
  await nextTurn();
  runtime.disconnected();
  runtime = undefined;
});

async function connectedRuntime(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "iori-terminal-setup-"));
  const store = new HostStore(join(root, "host.sqlite"));
  const clis = new CliRegistry(store, () => {});
  const { channel } = await attachTerminalDaemon(root);
  const remote = new RemotePtys(channel);
  channel.handle = {
    data: (pid, output) => remote.data(pid, output),
    event: (event) => remote.event(event),
  };
  await channel.call("attach", TERMINAL_PARSER_SUBSCRIPTIONS);
  const runtime = await TerminalRuntime.create(
    store,
    () => {},
    root,
    clis,
    remote,
  );
  t.after(async () => {
    channel.close();
    await runtime.disconnected();
    await clis.close();
    await stopOwnedDaemons(root);
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  await channel.call("activate");
  await channel.call("commandsReady");
  return { runtime, root, store, channel, remote };
}

test("a failed request to start setup leaves the saved setup available to retry or skip", async (t) => {
  const { runtime, root, store, channel } = await connectedRuntime(t);
  const failed = Promise.withResolvers<void>();
  runtime.onSetupFailed = () => failed.resolve();
  const context = () => ({
    clientPublicKey: "test",
    operationId: randomUUID(),
  });
  const created = await runtime.createTerminal(
    context(),
    root,
    undefined,
    undefined,
    undefined,
    { command: "exit 23", rootPath: root },
  );
  assert.ok(created.ok);
  await failed.promise;
  const id = created.result.terminal.id;
  channel.close();
  for (const action of ["retry", "skip"] as const) {
    const result = await runtime.resolveSetup(context(), id, action);
    assert.deepEqual(result, { ok: false, error: { code: "internal_error" } });
    assert.equal(store.terminalSetup(id)?.state, "failed");
    assert.equal(runtime.summary(id)?.setup?.state, "failed");
  }
});

// Close the real daemon socket after the view has opened and before its next
// key is written, while the Client stream itself remains connected.
test("a rejected key write reaches the attached view as an input error", async (t) => {
  const { runtime, root, channel } = await connectedRuntime(t);
  const created = await runtime.createTerminal(
    { clientPublicKey: "test", operationId: randomUUID() },
    root,
  );
  assert.ok(created.ok);
  const errors: string[] = [];
  let sent = false;
  await runtime.openStream(
    {},
    {
      async write(bytes) {
        const message = terminalServerMessageSchema.parse(
          decodeFrame(bytes.subarray(4)),
        );
        if (message?.kind === "terminal.error") errors.push(message.message);
      },
      async finish() {},
      async reset() {},
      async stop() {},
    },
    openScreen(created.result.terminal.id),
    async () => {
      if (sent) return;
      sent = true;
      channel.close();
      return { kind: "terminal.input", data: "x" };
    },
  );
  assert.deepEqual(errors, [
    "Input could not be sent. Check the connection before continuing.",
  ]);
});

// Delay delivery of real daemon replies at the RPC boundary, not PTY writes.
test("periodic snapshots serialize across terminals without delaying input or overwriting confirmed saves", async (t) => {
  const release = Promise.withResolvers<void>();
  const releaseSecond = Promise.withResolvers<void>();
  const releaseThird = Promise.withResolvers<void>();
  const releaseDeletion = Promise.withResolvers<void>();
  t.after(() => {
    release.resolve();
    releaseSecond.resolve();
    releaseThird.resolve();
    releaseDeletion.resolve();
  });
  const { runtime, root, store, remote } = await connectedRuntime(t);
  const context = () => ({
    clientPublicKey: "test",
    operationId: randomUUID(),
  });
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const created = await runtime.createTerminal(context(), root);
    assert.ok(created.ok);
    ids.push(created.result.terminal.id);
  }
  const first = Promise.withResolvers<string>();
  const second = Promise.withResolvers<string>();
  const third = Promise.withResolvers<string>();
  const deleting = Promise.withResolvers<void>();
  let resizingId: string | undefined;
  const snapshot = remote.snapshot.bind(remote);
  let requests = 0;
  let pending = 0;
  let secondPending = 0;
  let finalSave = false;
  let resizedCheckpointStarted = false;
  t.mock.method(remote, "snapshot", async (id: string, lines?: number) => {
    // View opens request only their requested scrollback, not the full checkpoint.
    if (lines === 100) return snapshot(id, lines);
    if (finalSave) return snapshot(id, lines);
    const number = ++requests;
    ++pending;
    try {
      const result = await snapshot(id, lines);
      if (number === 1) {
        resizingId = id;
        first.resolve(id);
        await release.promise;
      } else if (number === 2) {
        secondPending = pending;
        second.resolve(id);
        await releaseSecond.promise;
      } else if (id === resizingId && !resizedCheckpointStarted) {
        resizedCheckpointStarted = true;
        third.resolve(id);
        await releaseThird.promise;
      } else if (id === resizingId) {
        deleting.resolve();
        await releaseDeletion.promise;
      }
      return result;
    } finally {
      --pending;
    }
  });
  const views = new Map<
    string,
    {
      send: (value: unknown) => void;
      resized: Promise<void>;
      output: Promise<void>;
      nextOutput: Promise<void>;
      opening: Promise<void>;
    }
  >();
  for (const id of ids) {
    let input = Promise.withResolvers<unknown>();
    const opened = Promise.withResolvers<void>();
    const resized = Promise.withResolvers<void>();
    const output = Promise.withResolvers<void>();
    const nextOutput = Promise.withResolvers<void>();
    let seenOutput = "";
    const opening = runtime.openStream(
      {},
      {
        async write(bytes) {
          const frame = terminalServerMessageSchema.parse(
            decodeFrame(bytes.subarray(4)),
          );
          if (frame?.kind === "terminal.snapshot") opened.resolve();
          if (frame?.kind === "terminal.size" && frame.cols === 101)
            resized.resolve();
          if (frame?.kind === "terminal.output") {
            seenOutput += frame.data;
            if (seenOutput.includes("checkpoint-output")) output.resolve();
            if (seenOutput.includes("next-output")) nextOutput.resolve();
          }
        },
        async finish() {},
        async reset() {},
        async stop() {},
      },
      { ...openScreen(id), snapshotMaxLines: 100 },
      async () => {
        const value = await input.promise;
        input = Promise.withResolvers<unknown>();
        return value;
      },
    );
    views.set(id, {
      send: (value) => input.resolve(value),
      resized: resized.promise,
      output: output.promise,
      nextOutput: nextOutput.promise,
      opening,
    });
    await opened.promise;
  }
  const id = await first.promise;
  const view = views.get(id)!;
  const before = store.terminal(id)?.snapshot;
  try {
    view.send({
      kind: "terminal.input",
      data: "printf 'checkpoint-%s\n' output\r",
    });
    assert.equal(
      await Promise.race([
        view.output.then(() => "input"),
        second.promise.then(() => "snapshot"),
      ]),
      "input",
    );
    view.send({ kind: "terminal.resize", cols: 101, rows: 31 });
    await view.resized;
    assert.equal(store.terminal(id)?.cols, 101);
  } finally {
    release.resolve();
  }
  const secondId = await second.promise;
  assert.equal(secondPending, 1, "periodic snapshots must not overlap");
  assert.deepEqual(
    store.terminal(id)?.snapshot,
    before,
    "pre-resize checkpoint was discarded",
  );
  // A confirmed save made while the old checkpoint reply is pending wins.
  const secondView = views.get(secondId)!;
  secondView.send({
    kind: "terminal.input",
    data: "printf 'checkpoint-%s\n' output\r",
  });
  await secondView.output;
  finalSave = true;
  try {
    await runtime.stopTeamTerminal(secondId);
  } finally {
    finalSave = false;
    releaseSecond.resolve();
  }
  const confirmed = store.terminal(secondId);
  assert.equal(confirmed?.state, "error");
  assert.match(confirmed!.snapshot!.snapshotAnsi, /checkpoint-output/u);
  // New output and the resize caused another checkpoint after the stale result.
  assert.equal(await third.promise, id);
  assert.deepEqual(store.terminal(secondId), confirmed);
  // Output arriving during this snapshot must itself trigger another save.
  view.send({ kind: "terminal.input", data: "printf 'next-%s\n' output\r" });
  await view.nextOutput;
  releaseThird.resolve();
  await deleting.promise;
  assert.equal(store.terminal(id)?.snapshot?.cols, 101);
  assert.match(
    store.terminal(id)!.snapshot!.snapshotAnsi,
    /checkpoint-output/u,
  );
  assert.ok((await runtime.closeTerminal(context(), id, true)).ok);
  assert.equal(store.terminal(id), undefined);
  releaseDeletion.resolve();
  await nextTurn();
  assert.equal(store.terminal(id), undefined);
  for (const view of views.values()) view.send(undefined);
  await Promise.all([...views.values()].map((view) => view.opening));
});

test("a failed checkpoint request or SQLite write is retried without another input", async (t) => {
  const { runtime, root, store, remote } = await connectedRuntime(t);
  const created = await runtime.createTerminal(
    { clientPublicKey: "test", operationId: randomUUID() },
    root,
  );
  assert.ok(created.ok);
  const id = created.result.terminal.id;
  const saved = store.terminal(id)?.snapshot;
  const snapshot = remote.snapshot.bind(remote);
  const retry = Promise.withResolvers<void>();
  let requests = 0;
  t.mock.method(
    remote,
    "snapshot",
    async (terminalId: string, lines?: number) => {
      const result = await snapshot(terminalId, lines);
      if (++requests === 1)
        throw new Error("Deliberately failed snapshot reply");
      if (requests === 3) retry.resolve();
      return result;
    },
  );
  const prepare = DatabaseSync.prototype.prepare;
  let failWrite = true;
  const databaseMock = t.mock.method(
    DatabaseSync.prototype,
    "prepare",
    function (this: DatabaseSync, sql: string) {
      if (
        failWrite &&
        /^UPDATE terminals SET[\s\S]*snapshot_json = \?/u.test(sql)
      ) {
        failWrite = false;
        throw new Error("Deliberately failed snapshot write");
      }
      return prepare.call(this, sql);
    },
  );
  try {
    await retry.promise;
    await nextTurn();
    assert.equal(failWrite, false);
    assert.notDeepEqual(store.terminal(id)?.snapshot, saved);
    assert.ok(store.terminal(id)?.snapshot);
  } finally {
    databaseMock.mock.restore();
  }
});
