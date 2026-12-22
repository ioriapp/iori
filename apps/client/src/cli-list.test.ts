import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";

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
const { ConnectionController } = await import("./connection.ts");
const { updateCliList } = await import("./cli-list.ts");

test("three CLI consumers share a scan, receive changes and rescan on reconnect", async (t) => {
  const controller = new ConnectionController();
  const host = {
    publicKey: "a".repeat(64),
    hostName: "Host",
    addresses: ["127.0.0.1:1234"],
  };
  const publicKey = "b".repeat(64);
  let stream: { connectionId: string; subscriptionId: string };
  const deliver = (event: unknown) =>
    emit("native://stream", { ...stream, json: JSON.stringify(event) });
  let reads = 0;
  mockWindows("main");
  mockIPC(
    (command, args) => {
      if (command === "native_initial_state")
        return { hosts: [host], mobile: true, publicKey };
      if (command === "native_connect")
        return { connectionId: crypto.randomUUID() };
      if (!args || !("json" in args)) return;
      if (command === "native_subscribe") {
        stream = {
          connectionId: String(args.connectionId),
          subscriptionId: String(args.cancelKey),
        };
        void deliver({
          type: "snapshot",
          host,
          devices: [],
          currentDevicePublicKey: publicKey,
        });
      }
      if (
        command === "native_request" &&
        JSON.parse(String(args.json)).method === "cli.list"
      ) {
        reads++;
        return JSON.stringify({
          ok: true,
          result: {
            shell: "sh",
            clis: [
              { id: "a", name: "A" },
              { id: "b", name: "B" },
            ],
          },
        });
      }
    },
    { shouldMockEvents: true },
  );
  t.after(() => {
    controller.setForeground(false);
    clearMocks();
  });
  await controller.initialize();
  const read = () => controller.requestHost(host.publicKey, "cli.list", {});
  await Promise.all([read(), read(), read()]);
  assert.equal(reads, 1);
  await deliver({ type: "cli.order.changed", order: ["b", "a"] });
  await deliver({ type: "cli.hidden.changed", cliId: "b", hidden: true });
  await deliver({ type: "cli.version", cliId: "b", shell: "sh", version: "2" });
  const changed = await read();
  assert.ok(changed?.ok);
  assert.equal(changed.result.clis[0]?.id, "b");
  assert.equal(changed.result.clis[0]?.hidden, true);
  assert.equal(changed.result.clis[0]?.version, "2");
  assert.equal(reads, 1);
  const displayed = () =>
    controller.cliListOf(host.publicKey)?.getSnapshot().list;
  controller.setForeground(false);
  assert.equal(displayed(), changed.result);
  controller.setForeground(true);
  await setImmediate();
  assert.equal(displayed(), changed.result);
  await Promise.all([read(), read()]);
  assert.equal(reads, 2);
  assert.equal(displayed()?.clis[0]?.id, "a");
  await deliver({ type: "device.revoked", publicKey });
  assert.equal(displayed(), undefined);
});

test("cli.usage の usagePools 更新で対象ソースの usagePools と namedGroups を重複なくマージする", () => {
  const initial = {
    hostKey: "host",
    error: false,
    list: {
      clis: [{ id: "antigravity", name: "Antigravity CLI", hidden: false }],
      usageSources: [
        {
          cli: "antigravity",
          name: "Antigravity CLI",
          namedGroupsOnly: true,
          namedGroups: ["Gemini Models"],
          pending: true,
        },
        {
          cli: "codex",
          name: "Codex",
          pending: false,
        },
      ],
    },
  };
  const updated = updateCliList(initial, "host", {
    type: "changed",
    event: {
      type: "cli.usage",
      cliId: "antigravity",
      usagePools: [
        { name: "" },
        { name: "Gemini Models", modelLabels: ["Gemini 4 Neon"] },
        { name: "Claude and GPT models", modelLabels: ["Claude Opus 5.5"] },
      ],
      pending: false,
    },
  });
  assert.deepEqual(updated.list.usageSources?.[0], {
    cli: "antigravity",
    name: "Antigravity CLI",
    namedGroupsOnly: true,
    namedGroups: ["Gemini Models", "Claude and GPT models"],
    usagePools: [
      { name: "" },
      { name: "Gemini Models", modelLabels: ["Gemini 4 Neon"] },
      { name: "Claude and GPT models", modelLabels: ["Claude Opus 5.5"] },
    ],
    pending: false,
  });
  assert.deepEqual(updated.list.usageSources?.[1], {
    cli: "codex",
    name: "Codex",
    pending: false,
  });

  // 非空名が無い場合、namedGroups が未定義なら未定義のまま保つ
  const unnamedOnly = updateCliList(initial, "host", {
    type: "changed",
    event: {
      type: "cli.usage",
      cliId: "codex",
      usagePools: [{ name: "" }],
    },
  });
  assert.equal(unnamedOnly.list.usageSources?.[1]?.namedGroups, undefined);
  assert.deepEqual(unnamedOnly.list.usageSources?.[1]?.usagePools, [
    { name: "" },
  ]);
});
