import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readdir, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { WebSocketServer } from "ws";
import { loadNativeAddon } from "../../apps/host/src/native.ts";
import {
  decodeBrowserPreviewJpegFrame,
  decodeFrame,
  encodeFrame,
  FrameDecoder,
  parseBrowserPreviewServerMessage,
} from "../../packages/protocol/src/index.ts";
import { localInvite } from "../../verification/host/client.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

async function* frames(stream) {
  const decoder = new FrameDecoder();
  for (;;) {
    const chunk = await stream.read(64 * 1024);
    if (chunk === null) return decoder.finish();
    yield* decoder.push(chunk);
  }
}

async function request(peer, method, params) {
  const stream = await peer.openBi();
  await stream.write(
    Buffer.from(
      encodeFrame({
        kind: "request",
        operationId: randomUUID(),
        method,
        params,
      }),
    ),
  );
  await stream.finish();
  const responses = await Array.fromAsync(frames(stream), decodeFrame);
  assert.equal(responses[0]?.ok, true, method);
}

async function listen(server, port = 0) {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

function previewProcesses(dataRoot) {
  const profile = join(dataRoot, "iori-host", "browser-preview");
  return execFileSync("ps", ["-eo", "args="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(profile));
}

test("HostのWebプレビューで待ち受けポートを検出し、許可した別ポートにだけ接続して、使用解除で終了する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const worktreePath = join(dataRoot, "project");
    await mkdir(worktreePath);
    // Expose Playwright's real browser only on the isolated Host's PATH.
    const linux = process.platform === "linux";
    const browserPath = linux ? join(dataRoot, "bin", "chromium") : undefined;
    if (linux) await symlink(chromium.executablePath(), browserPath);
    const status = () => client.request("browserPreview.status");
    assert.equal(
      (await client.request("host.info")).browserPreviewAvailable,
      true,
    );
    const initial = await status();
    assert.equal(initial.state, "not_installed");
    assert.equal(initial.allowNoSandbox, false);
    assert.deepEqual(initial.activeSessions, []);
    if (linux) assert.deepEqual(previewProcesses(dataRoot), []);

    stage("検出したブラウザを有効にする");
    let installed = await client.request("browserPreview.install", {
      source: "system",
      browserPath,
    });
    if (linux && process.getuid() === 0) {
      assert.equal(installed.state, "error");
      assert.equal(installed.diagnostics?.kind, "sandbox_unavailable");
    }
    stage(
      "Host の再起動後も起動診断の結果を保持し、残った一時プロファイルを削除する",
    );
    const profiles = join(dataRoot, "iori-host", "browser-preview", "profiles");
    const persistent = "a".repeat(64);
    client = await restart({
      async whileStopped() {
        await mkdir(join(profiles, persistent), { recursive: true });
        await mkdir(join(profiles, persistent + "-ABC123"));
      },
    });
    assert.equal((await status()).state, installed.state);
    assert.deepEqual(await readdir(profiles), [persistent]);
    if (installed.diagnostics?.canAllowNoSandbox)
      installed = await client.request("browserPreview.setAllowNoSandbox", {
        allow: true,
      });
    assert.equal(
      installed.state,
      "ready",
      JSON.stringify(installed.diagnostics),
    );

    stage("worktreeの範囲内で待ち受けているポートだけを検出する");
    let hits = 0;
    await using other = createServer((_, res) => {
      hits++;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.end("allowed");
    });
    const origin = await listen(other);
    const hmr = new WebSocketServer({ server: other });
    hmr.on("connection", (socket) => socket.send("updated"));
    t.after(() => hmr.close());
    const { folder } = await client.request("folders.open", {
      path: worktreePath,
    });
    await using server = createServer((_, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(`<title>Preview</title><body>Preview
        <script>fetch('${origin}').then(r => r.text()).then(text => {
          const socket=new WebSocket('${origin.replace("http:", "ws:")}');
          socket.onmessage=event=>{ document.title=text+" "+event.data; socket.close(); };
        }).catch(() => {});</script>`);
    });
    const port = folder.port + 3;
    const url = (await listen(server, port)) + "/?code=private#token";
    const ipv6 = createServer();
    t.after(() => {
      if (ipv6.listening) ipv6.close();
    });
    ipv6.listen(port + 1, "::1");
    const ipv6Available = await once(ipv6, "listening").then(
      () => true,
      (error) => {
        if (!["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(error.code))
          throw error;
        t.diagnostic("この環境では ::1 を使用できないため IPv6 の検出は未確認");
        return false;
      },
    );
    assert.deepEqual(
      await client.request("browserPreview.probePorts", { worktreePath }),
      {
        assignedRange: { start: folder.port, end: folder.port + 9 },
        listeningPorts: ipv6Available ? [port, port + 1] : [port],
      },
    );

    stage("登録したClientからWebプレビューのストリームを開く");
    const invite = await localInvite(dataRoot);
    const addon = loadNativeAddon();
    const identity = addon.generateIdentity();
    const endpoint = await addon.Endpoint.bind(identity.secretKey, [
      "0.0.0.0:0",
    ]);
    identity.secretKey.fill(0);
    let peer;
    try {
      peer = await endpoint.connect(
        Buffer.from(invite.hostKey, "hex"),
        invite.addresses,
      );
      await request(peer, "pair", {
        secret: invite.secret,
        deviceName: "Web Preview E2E",
      });
      const stream = await peer.openBi();
      const send = (message) => stream.write(Buffer.from(encodeFrame(message)));
      await send({
        kind: "browser-preview",
        worktreePath,
        url,
        colorScheme: "light",
        viewport: {
          width: 640,
          height: 480,
          deviceScaleFactor: 1,
          mobile: false,
        },
      });
      const incoming = frames(stream);
      const opened = decodeFrame((await incoming.next()).value);
      assert.equal(opened.ok, true, opened.error);
      const { sessionId, pageId } = opened;
      stage("JPEGとページの状態を受け取り、別ポートの通信が遮断される");
      let painted = false;
      let blocked = false;
      let loaded = false;
      let allowed = false;
      let received = false;
      for await (const frame of incoming) {
        if (frame[0] === 0x02) {
          const { jpegBytes, frameId } = decodeBrowserPreviewJpegFrame(
            frame.subarray(1),
          );
          assert.equal(Buffer.from(jpegBytes).readUInt16BE(), 0xffd8);
          await send({ type: "frameAck", pageId, frameId });
          painted = true;
        } else {
          assert.equal(frame[0], 0x01);
          const event = parseBrowserPreviewServerMessage(
            decodeFrame(frame.subarray(1)),
          );
          assert.ok(event);
          if (event.type === "blocked" && event.origin === origin)
            blocked = event.canAllow;
          if (event.type === "state" && event.url === url) {
            if (event.title === "Preview") loaded = true;
            if (event.title === "allowed updated") {
              received = true;
              break;
            }
          }
        }
        if (painted && blocked && loaded && !allowed) {
          assert.equal(hits, 0);
          stage(
            "このタブで許可すると再読み込み後に別ポートの HTTP と HMR の WebSocket が通る",
          );
          await request(peer, "browserPreview.allowOrigin", {
            sessionId,
            origin,
            scope: "tab",
          });
          allowed = true;
          await send({ type: "reload", pageId });
        }
      }
      assert.ok(allowed);
      assert.ok(received);
      assert.equal(hits, 1);
      stage("使用解除するとセッションとブラウザが終了する");
      const [display] = (await status()).activeSessions;
      assert.notEqual(display.sessionId, sessionId);
      assert.equal(display.url, url.split("?")[0]);
      if (linux) assert.ok(previewProcesses(dataRoot).length);
      const removed = await client.request("browserPreview.uninstall", {
        force: true,
      });
      assert.equal(removed.closedSessions, 1);
      assert.equal((await status()).state, "not_installed");
      assert.deepEqual(removed.status.activeSessions, []);
      if (linux) assert.deepEqual(previewProcesses(dataRoot), []);
    } finally {
      peer?.close(0, Buffer.from("cleanup"));
      await endpoint.close();
    }
  }));
