import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { WebSocket } from "ws";
import { startWeb } from "./dev.mjs";

// Port forwarding relays a local port the browser opens to the dev server's
// port, so the browser's Host and Origin name the forwarded port.
describe("dev:webを別のポートへ転送したブラウザーから開く", () => {
  const sockets = new Set();
  let storageRoot, web, forwarder, pagePort, forwardPort, bridgePath;

  before(async () => {
    storageRoot = await mkdtemp(join(tmpdir(), "iori-forwarded-port-"));
    web = await startWeb({ storageRoot, port: 0 });
    pagePort = Number(new URL(web.url).port);
    // The page takes its bridge address from the globals Vite serves it.
    const env = await (await fetch(`${web.url}/@vite/env`)).text();
    bridgePath = JSON.parse(
      /"__IORI_WEB_BRIDGE_URL__":\s*("[^"]*")/.exec(env)[1],
    );
    forwarder = createServer((client) => {
      const upstream = createConnection({ host: "127.0.0.1", port: pagePort });
      const drop = () => {
        client.destroy();
        upstream.destroy();
      };
      for (const socket of [client, upstream]) {
        sockets.add(socket);
        socket.on("error", drop);
      }
      client.pipe(upstream);
      upstream.pipe(client);
    });
    await new Promise((resolve) => forwarder.listen(0, "127.0.0.1", resolve));
    forwardPort = forwarder.address().port;
  });

  after(async () => {
    for (const socket of sockets) socket.destroy();
    if (forwarder) await new Promise((resolve) => forwarder.close(resolve));
    await web?.close();
    await rm(storageRoot, { recursive: true, force: true });
  });

  // Resolves true when the bridge accepts the connection and answers a command.
  const connects = (port, { path = bridgePath, ...options } = {}) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, options);
      ws.once("error", () => resolve(false));
      ws.once("open", () =>
        ws.send(
          JSON.stringify({
            id: 1,
            command: "native_initial_state",
            args: { language: "en", mobile: false },
          }),
        ),
      );
      ws.once("message", (data) => {
        ws.close();
        resolve(JSON.parse(String(data)).id === 1);
      });
    });

  it("ページへ渡すbridgeの接続先は、画面と同じサーバーの相対パスである", () => {
    assert.match(bridgePath, /^\/bridge\/[0-9a-f]{64}$/);
  });

  it("画面サーバーのポートへ直接接続できる", async () => {
    assert.equal(
      await connects(pagePort, { origin: `http://127.0.0.1:${pagePort}` }),
      true,
    );
  });

  for (const hostname of ["127.0.0.1", "localhost", "[::1]"])
    it(`転送先のポートを指すHostとOrigin（${hostname}）で接続できる`, async () => {
      const host = `${hostname}:${forwardPort}`;
      assert.equal(
        await connects(forwardPort, {
          headers: { Host: host },
          origin: `http://${host}`,
        }),
        true,
      );
    });

  it("別のサイトのOriginは拒否する", async () => {
    assert.equal(
      await connects(forwardPort, { origin: "https://evil.example" }),
      false,
    );
  });

  it("ループバックでない名前は、HostとOriginが一致しても拒否する", async () => {
    const host = `evil.example:${forwardPort}`;
    assert.equal(
      await connects(forwardPort, {
        headers: { Host: host },
        origin: `http://${host}`,
      }),
      false,
    );
  });

  it("接続先と違うポートのループバックのOriginは拒否する", async () => {
    assert.equal(
      await connects(forwardPort, { origin: "http://127.0.0.1:9" }),
      false,
    );
  });

  it("Originの無い接続は拒否する", async () => {
    assert.equal(await connects(forwardPort), false);
  });

  it("tokenが違う接続は、正しいHostとOriginでも拒否する", async () => {
    assert.equal(
      await connects(forwardPort, {
        path: `/bridge/${"0".repeat(64)}`,
        origin: `http://127.0.0.1:${forwardPort}`,
      }),
      false,
    );
  });

  it("ViteのHMR用WebSocketは同じポートで開いたまま保たれる", async () => {
    const stayed = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${pagePort}/`, "vite-hmr");
      ws.once("open", () => ws.ping());
      ws.once("pong", () => {
        ws.close();
        resolve(true);
      });
      ws.once("close", () => resolve(false));
      ws.once("error", () => resolve(false));
    });
    assert.equal(stayed, true);
  });
});
