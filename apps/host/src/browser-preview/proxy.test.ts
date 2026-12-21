import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { listenLocal } from "../host-transport.ts";
import { PreviewProxy } from "./proxy.ts";
test("preview proxy isolates control ports, metadata, mixed DNS, and local origins after remote navigation", async (t) => {
  const server = createServer((_, res) => res.end("local"));
  const port = await listenLocal(server);
  const target = "http://localhost:" + port;
  const allowed: string[] = [];
  let management: number[] = [];
  const blocked = new Map<string, boolean>();
  const proxy = new PreviewProxy({
    managementPorts: () => management,
    assignedPort: () => undefined,
    allowed: () => allowed,
    blocked: (event) => blocked.set(event.origin, event.canAllow),
    resolve: async () => [{ address: "127.0.0.1" }, { address: "8.8.8.8" }],
  });
  await proxy.start();
  t.after(() => {
    proxy.close();
    server.close();
  });
  const get = (path: string, headers: Record<string, string> = {}) =>
    new Promise<number | undefined>((resolve, reject) => {
      request(
        { host: "127.0.0.1", port: proxy.port, path, headers, agent: false },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      )
        .on("error", reject)
        .end();
    });
  proxy.top(new URL("http://localhost:8080"), true);
  for (const address of [
    "169.254.169.254",
    "[::ffff:169.254.169.254]",
    "[fe80::1]",
    "0.0.0.0",
    "rebind.test:" + port,
    "127.0.0.1:" + proxy.port,
  ]) {
    const origin = new URL("http://" + address).origin;
    proxy.allow(origin);
    assert.equal(await get(origin), 403, origin);
    assert.equal(blocked.get(origin), false);
  }
  assert.equal(await get(target), 403);
  assert.equal(blocked.get(target), true);
  proxy.allow(target);
  assert.equal(await get(target), 200);
  const other = "http://127.0.0.1:" + port;
  assert.equal(await get(other), 403);
  allowed.push(other);
  assert.equal(await get(other), 200);
  management = [port];
  assert.equal(await get(target), 403);
  assert.equal(blocked.get(target), false);
  management = [];
  const documentHeaders = {
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Dest": "document",
  };
  proxy.document(new URL("https://example.org"));
  // A download or 204 has no commit.
  assert.equal(await get(target), 200);
  proxy.top(new URL("https://example.org"));
  assert.equal(await get(other), 403);
  assert.equal(await get(target), 403);
  assert.equal(blocked.get(target), false);
  const callback = target + "/cb?code=1";
  assert.equal(await get(callback, documentHeaders), 403);
  proxy.document(new URL(callback));
  assert.equal(await get(callback), 403);
  assert.equal(
    await get(callback, { ...documentHeaders, "Sec-Fetch-Dest": "iframe" }),
    403,
  );
  assert.equal(await get(target, documentHeaders), 403);
  assert.equal(await tunnel(proxy, "localhost:" + port), 403);
  assert.equal(await get(callback, documentHeaders), 200);
  assert.equal(await get(callback, documentHeaders), 403);
  const lan = new URL("http://192.168.1.10:8080/cb?code=1");
  proxy.allow(lan.origin);
  assert.equal(proxy.document(lan), true);
  const lanRequest = { url: lan.href, headers: {} };
  assert.equal((await proxy.resolveRequest(lanRequest, false))?.document, lan);
  assert.equal(await proxy.resolveRequest(lanRequest, false), undefined);
  proxy.top(new URL(callback));
  assert.equal(await get(target), 200);
});

function tunnel(proxy: PreviewProxy, authority: string) {
  return new Promise<number | undefined>((resolve, reject) => {
    request({
      host: "127.0.0.1",
      port: proxy.port,
      method: "CONNECT",
      path: authority,
      agent: false,
    })
      .once("connect", (res, socket) => {
        socket.destroy();
        resolve(res.statusCode);
      })
      .once("error", reject)
      .end();
  });
}
test("CONNECT matches loopback authorities across HTTP and HTTPS", async (t) => {
  const server = createServer((_, res) => res.end("ok"));
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(0, "::1", resolve),
  ).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== "EADDRNOTAVAIL" && error.code !== "EAFNOSUPPORT")
      throw error;
    await listenLocal(server);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const authority = "localhost:" + address.port;
  const blocked = new Map<string, boolean>();
  const proxy = new PreviewProxy({
    managementPorts: () => [],
    assignedPort: () => undefined,
    allowed: () => [],
    blocked: (event) => blocked.set(event.origin, event.canAllow),
  });
  await proxy.start();
  t.after(() => {
    proxy.close();
    server.close();
  });
  proxy.top(new URL("http://localhost:8080"), true);
  assert.equal(await tunnel(proxy, authority), 403);
  assert.deepEqual([...blocked], [[authority, true]]);
  proxy.allow("http://127.0.0.1:" + address.port);
  assert.equal(await tunnel(proxy, authority), 200);
  proxy.top(new URL("chrome-error://chromewebdata/"));
  assert.equal(await tunnel(proxy, authority), 200);
  proxy.top(new URL("https://example.org"));
  const callback = new URL("https://" + authority + "/cb");
  assert.equal(proxy.document(callback), false);
  assert.equal(blocked.get(callback.origin), true);
  assert.equal(await tunnel(proxy, authority), 403);
  assert.equal(blocked.get(authority), false);
  proxy.allow(callback.origin);
  assert.equal(proxy.document(callback), true);
  assert.equal(proxy.blocksResource(callback), true);
  assert.equal(await tunnel(proxy, "127.0.0.1:" + address.port), 403);
  assert.equal(await tunnel(proxy, authority), 200);
  assert.equal(await tunnel(proxy, authority), 403);
  proxy.retryCertificate(callback);
  assert.equal(await tunnel(proxy, authority), 200);
  proxy.retryCertificate(callback);
  assert.equal(await tunnel(proxy, authority), 403);
  proxy.top(callback);
  assert.equal(proxy.blocksResource(callback), false);
  assert.equal(await tunnel(proxy, authority), 200);
});

test("public HTTP uses the checked address and DNS failure is reported for the document only", async () => {
  const failed: URL[] = [];
  const proxy = new PreviewProxy({
    managementPorts: () => [],
    assignedPort: () => undefined,
    allowed: () => [],
    blocked: (event) => assert.fail(event.origin),
    failed: (url) => failed.push(url),
    resolve: async (name) =>
      name === "public.test" ? [{ address: "8.8.8.8" }] : [],
  });
  const url = new URL("http://public.test/");
  const route = await proxy.resolveRequest(
    { url: url.href, headers: {} },
    false,
  );
  assert.equal(route?.ip, "8.8.8.8");
  assert.equal(route?.local, false);
  const missing = new URL("http://missing.test/");
  await proxy.resolveRequest({ url: missing.href, headers: {} }, false);
  assert.deepEqual(failed, []);
  proxy.document(missing);
  await proxy.resolveRequest({ url: missing.href, headers: {} }, false);
  assert.deepEqual(failed, [missing]);
});
