import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import test from "node:test";
import { CliRegistry } from "../cli/registry.ts";
import { HostStore } from "../store.ts";
import { attachTerminalDaemon, stopTerminalDaemon } from "./daemon/launch.ts";
import { RemotePtys } from "./remote-pty.ts";
import { TerminalRuntime, TERMINAL_PARSER_SUBSCRIPTIONS } from "./runtime.ts";

test(
  "cli.resume returns before the session title lookup and publishes the title afterwards",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-resume-title-"));
    const previousHome = process.env.HOME;
    const previousPiHome = process.env.PI_CODING_AGENT_DIR;
    const previousPath = process.env.PATH;
    process.env.HOME = root;
    process.env.PI_CODING_AGENT_DIR = join(root, "pi-agent");
    const bin = join(root, "bin");
    await mkdir(bin, { recursive: true });
    const pi = join(bin, "pi");
    await writeFile(
      pi,
      `#!${process.execPath}
if (process.argv.includes("--version")) {
  console.log("1.7.0");
} else {
  console.log("PI_READY");
  process.stdin.resume();
}
`,
    );
    await chmod(pi, 0o755);
    process.env.PATH = `${bin}${delimiter}${previousPath ?? ""}`;

    const store = new HostStore(join(root, "host.sqlite"));
    const clis = new CliRegistry(store, () => {});
    const { channel } = await attachTerminalDaemon(root);
    const remote = new RemotePtys(channel);
    channel.handle = {
      data: (pid, output) => remote.data(pid, output),
      event: (event) => remote.event(event),
    };
    await channel.call("attach", TERMINAL_PARSER_SUBSCRIPTIONS);
    let terminalId = "";
    const titled = Promise.withResolvers<void>();
    const events: Array<{
      type: string;
      terminal?: {
        id: string;
        title: string;
        lastUserInputAt?: number;
      };
    }> = [];
    const runtime = await TerminalRuntime.create(
      store,
      (event) => {
        events.push(event as (typeof events)[number]);
        if (
          event.type === "terminal.updated" &&
          event.terminal?.id === terminalId &&
          event.terminal.title === "Release review"
        )
          titled.resolve();
      },
      root,
      clis,
      remote,
    );
    t.after(async () => {
      channel.close();
      await runtime.disconnected();
      await clis.close();
      await stopTerminalDaemon(root).catch(() => {});
      store.close();
      await rm(root, { recursive: true, force: true });
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousPiHome === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previousPiHome;
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    });
    await channel.call("activate");
    await channel.call("commandsReady");
    const context = () => ({
      clientPublicKey: "test",
      operationId: randomUUID(),
    });
    const created = await runtime.createTerminal(context(), root);
    assert.ok(created.ok);
    terminalId = created.result.terminal.id;
    const createdAt = created.result.terminal.createdAt;
    store.setTerminalCli(terminalId, {
      cli: { id: "pi", name: "Pi" },
      command: "pi",
      observed: true,
      resumePending: true,
      session: { id: "resume-title", file: join(root, "session.jsonl") },
    });
    assert.equal(runtime.summary(terminalId)?.lastUserInputAt, undefined);

    const gate = Promise.withResolvers<string | undefined>();
    const started = Promise.withResolvers<void>();
    t.mock.method(
      clis,
      "sessionTitle",
      async (..._args: Parameters<CliRegistry["sessionTitle"]>) => {
        started.resolve();
        return gate.promise;
      },
    );
    const resuming = runtime.resumeCli(context(), terminalId);
    const first = await Promise.race([
      started.promise.then(() => "started" as const),
      resuming.then((result) => result),
    ]);
    assert.equal(first, "started");
    const outcome = await Promise.race([
      resuming,
      nextTurn().then(() => "pending" as const),
    ]);
    assert.notEqual(outcome, "pending");
    if (outcome === "pending") throw new Error("cli.resume waited");
    assert.ok(outcome.ok);
    const resumedAt = runtime.summary(terminalId)!.lastUserInputAt!;
    assert.ok(resumedAt > createdAt);
    assert.equal(
      store.terminalCli(terminalId)?.runtime?.lastUserInputAt,
      resumedAt,
    );
    assert.ok(
      events.some(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal?.id === terminalId &&
          event.terminal.lastUserInputAt === resumedAt,
      ),
    );
    assert.notEqual(runtime.summary(terminalId)?.title, "Release review");
    gate.resolve("Release review");
    await titled.promise;
    assert.equal(store.terminal(terminalId)?.title, "Release review");
    assert.ok(
      events.some(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal?.id === terminalId &&
          event.terminal.title === "Release review",
      ),
    );
  },
);
