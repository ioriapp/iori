import assert from "node:assert/strict";
import { test } from "node:test";
import release from "../../../release-version.json" with { type: "json" };
import { getWebSession } from "./web-session.ts";

test("a bridge restart notifies once for the same browser and never replays Terminal input", async (t) => {
  let browserId = "original";
  let online = true;
  t.mock.method(globalThis, "fetch", async () => {
    if (!online) throw new Error("restarting");
    return Response.json({ authenticated: true, browserId });
  });
  const commands: string[] = [];
  let socket: Socket;
  class Socket extends EventTarget {
    constructor() {
      super();
      socket = this;
      queueMicrotask(() => this.hello());
    }
    message(value: object) {
      this.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(value) }),
      );
    }
    hello() {
      this.message({
        type: "hello",
        version: release.version,
        protocolVersion: 1,
      });
    }
    send(data: string) {
      const { id, command } = JSON.parse(data);
      commands.push(command);
      if (command === "native_terminal_write") this.close();
      else this.message({ id, result: null });
    }
    close() {
      this.dispatchEvent(new Event("close"));
    }
  }
  Object.assign(globalThis, {
    __IORI_WEB_BUILD__: true,
    __IORI_WEB_BRIDGE_URL__: "/ws",
    window: new EventTarget(),
    document: Object.assign(new EventTarget(), {
      documentElement: { lang: "en" },
    }),
    location: new URL("https://example.test/"),
    WebSocket: Socket,
  });
  const { invoke, listen } = await import("./native-platform-web.ts");
  await getWebSession();
  let reconnects = 0;
  await listen("native://web-reconnected", () => reconnects++);
  await invoke("native_load_view");
  assert.equal(reconnects, 0);
  online = false;
  await assert.rejects(invoke("native_terminal_write"));
  await assert.rejects(invoke("native_save_view"));
  online = true;
  await invoke("native_load_view");
  socket!.hello();
  assert.equal(reconnects, 1);
  browserId = "replacement";
  socket!.close();
  await assert.rejects(invoke("native_load_view"));
  assert.equal(reconnects, 1);
  assert.deepEqual(commands, [
    "native_load_view",
    "native_terminal_write",
    "native_load_view",
  ]);
});
