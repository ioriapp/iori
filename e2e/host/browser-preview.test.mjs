import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readdir, stat, symlink } from "node:fs/promises";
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
  parseResponse,
} from "../../packages/protocol/src/index.ts";
import { localInvite } from "../../verification/host/client.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import { stopTerminalDaemon } from "../../verification/terminal/daemon-process.mjs";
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
  const response = parseResponse(method, responses[0]);
  assert.equal(response.ok, true, method);
  return response.result;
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

async function exposeBrowser(dataRoot) {
  if (process.platform !== "linux") return;
  const path = join(dataRoot, "bin", "chromium");
  await symlink(chromium.executablePath(), path);
  return path;
}

async function withPreview(dataRoot, worktreePath, url, run) {
  const invite = await localInvite(dataRoot);
  const addon = loadNativeAddon();
  const identity = addon.generateIdentity();
  const endpoint = await addon.Endpoint.bind(identity.secretKey, ["0.0.0.0:0"]);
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
    async function nextMessage() {
      const { value: frame, done } = await incoming.next();
      assert.ok(!done);
      if (frame[0] === 0x02) {
        const { jpegBytes, frameId } = decodeBrowserPreviewJpegFrame(
          frame.subarray(1),
        );
        await send({ type: "frameAck", pageId, frameId });
        return { type: "jpeg", jpegBytes };
      }
      assert.equal(frame[0], 0x01);
      const event = parseBrowserPreviewServerMessage(
        decodeFrame(frame.subarray(1)),
      );
      assert.ok(event);
      return event;
    }
    await run({ peer, send, nextMessage, sessionId, pageId });
  } finally {
    peer?.close(0, Buffer.from("cleanup"));
    await endpoint.close();
  }
}

test("HostのWebプレビューで待ち受けポートを検出し、許可した別ポートにだけ接続して、使用解除で終了する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    const worktreePath = join(dataRoot, "project");
    await mkdir(worktreePath);
    // Expose Playwright's real browser only on the isolated Host's PATH.
    const linux = process.platform === "linux";
    const browserPath = await exposeBrowser(dataRoot);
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
    await withPreview(dataRoot, worktreePath, url, async (preview) => {
      const { peer, send, nextMessage, sessionId, pageId } = preview;
      stage("JPEGとページの状態を受け取り、別ポートの通信が遮断される");
      let painted = false;
      let blocked = false;
      let loaded = false;
      let allowed = false;
      for (;;) {
        const event = await nextMessage();
        if (event.type === "jpeg") {
          assert.equal(Buffer.from(event.jpegBytes).readUInt16BE(), 0xffd8);
          painted = true;
        }
        if (event.type === "blocked" && event.origin === origin)
          blocked = event.canAllow;
        if (event.type === "state" && event.url === url) {
          if (event.title === "Preview") loaded = true;
          if (event.title === "allowed updated") break;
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
    });
  }));

// actorCommand は失敗したコマンドで例外を投げるので、拒否理由も検証するときは応答を直接読む。
async function deniedPreview(pty, id, ...args) {
  await pty.input(JSON.stringify({ id, command: ["preview", ...args] }) + "\r");
  const response = new RegExp("ACTOR_RESULT:" + id + ":([^\\n]+)\\n", "u");
  const result = JSON.parse((await pty.output(response)).match(response)[1]);
  assert.equal(result.ok, false);
  return result;
}

test("Webプレビューの共有権限を起動中のCLIだけに付与し、終了後は再開しても引き継がない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage, restart }) => {
    stage("Hostの再起動後も共有時の既定の権限を保持する");
    const status = () => client.request("browserPreview.status");
    assert.equal((await status()).defaultAgentPermission, "view");
    for (const permission of ["control", "view"]) {
      await client.request("browserPreview.setDefaultAgentPermission", {
        permission,
      });
      client = await restart();
      assert.equal((await status()).defaultAgentPermission, permission);
    }
    const installed = await client.request("browserPreview.install", {
      source: "system",
      browserPath: await exposeBrowser(dataRoot),
    });
    if (installed.diagnostics?.canAllowNoSandbox)
      await client.request("browserPreview.setAllowNoSandbox", { allow: true });

    const worktreePath = join(dataRoot, "project");
    await mkdir(worktreePath);
    const { folder } = await client.request("folders.open", {
      path: worktreePath,
    });
    const cliId = await registerScriptedCli(client, dataRoot, {
      resumable: true,
    });
    const { terminal } = await client.request("cli.launch", {
      cliId,
      cwd: worktreePath,
    });
    const terminalId = terminal.id;
    const pty = await client.terminal(terminalId);
    const first = await pty.output(/ACTOR_START:[\w-]+\r?\n/u);
    const run = async (id, ...args) =>
      (await actorCommand(pty, id, ["preview", ...args])).data;
    const snapshot = async (id) => {
      const { elements } = await run(id, "snapshot");
      return (name) => {
        const element = elements.find((item) => item.name === name);
        assert.ok(element, name);
        return element.ref;
      };
    };
    stage("タブの有無にかかわらず共有前は同じ理由で拒否する");
    const denied = await deniedPreview(pty, "absent", "snapshot");
    assert.deepEqual(denied, {
      ok: false,
      text: "No Web Preview tab is shared with this session.",
    });

    let hits = 0;
    await using other = createServer((_, res) => {
      hits++;
      res.end("External");
    });
    // 通常はプロキシが許可するworktree内の別ポートを使う。
    const external = await listen(other, folder.port + 2);
    let loads = 0;
    await using server = createServer((req, res) => {
      if (!req.url.startsWith("/app")) return res.writeHead(204).end();
      res.setHeader("Content-Type", "text/html");
      res.end(`<input aria-label="Name">
        <button onclick="document.title=document.querySelector('input').value">Apply</button>
        <a href="${external}/" target="_blank">External</a>
        <script>console.error("Failed " + location.href);document.title="Ready ${++loads}"</script>`);
    });
    const origin = await listen(server);
    const url = origin + "/app?code=private#fragment";
    await withPreview(dataRoot, worktreePath, url, async (preview) => {
      const { peer, sessionId, nextMessage } = preview;
      async function waitFor(matches) {
        for (;;) {
          const message = await nextMessage();
          if (matches(message)) return message;
        }
      }
      const title = (text) =>
        waitFor(
          (event) =>
            event.type === "state" && !event.loading && event.title === text,
        );
      await title("Ready 1");
      assert.deepEqual(
        await deniedPreview(pty, "unshared", "snapshot"),
        denied,
      );
      const info = await request(peer, "browserPreview.shareInfo", {
        sessionId,
      });
      assert.equal(info.origin, origin);
      const before = info.priorErrors.find(
        (error) => error.kind === "console_error",
      );
      assert.equal(before?.message, "Failed " + origin + "/app");
      assert.doesNotMatch(
        JSON.stringify(info.priorErrors),
        /private|fragment/u,
      );
      const start = (permission, includePriorErrors) =>
        request(peer, "browserPreview.startShare", {
          sessionId,
          terminalId,
          expectedOrigin: origin,
          expectedPageGeneration: info.pageGeneration,
          permission,
          includePriorErrors,
        });

      stage(
        "表示のみでは共有前のエラーを除外し、画面を取得できても操作は拒否する",
      );
      const { share } = await start("view", false);
      const view = await snapshot("view");
      assert.deepEqual((await run("view-errors", "errors")).errors, []);
      const image = await run("view-shot", "screenshot");
      assert.ok((await stat(image)).size > 0);
      assert.match(
        (await deniedPreview(pty, "denied", "click", view("Apply"))).text,
        /view only/u,
      );
      await request(peer, "browserPreview.stopShare", {
        shareId: share.shareId,
      });
      await assert.rejects(stat(image), { code: "ENOENT" });

      stage(
        "表示と操作で再共有し、共有前のエラーを確認して入力とクリックを行う",
      );
      await start("control", true);
      assert.deepEqual(
        (await run("control-errors", "errors")).errors,
        info.priorErrors,
      );
      const control = await snapshot("control");
      await run("fill", "fill", control("Name"), "--body", "Hello preview");
      await run("click", "click", control("Apply"));
      await title("Hello preview");
      await run("reload", "reload");
      await title("Ready 2");
      await run("mobile", "viewport", "mobile");
      await waitFor(
        (event) =>
          event.type === "agentViewport" &&
          event.mode === "mobile" &&
          event.mobile,
      );
      stage("共有中は許可済みの別オリジンへの移動も遮断する");
      const refreshed = await snapshot("refreshed");
      assert.match(
        (await deniedPreview(pty, "external", "click", refreshed("External")))
          .text,
        /another origin was blocked/u,
      );
      assert.equal(hits, 0);
      const shot = await run("control-shot", "screenshot");
      assert.ok((await stat(shot)).size > 0);

      stage(
        "検証用デーモンとCLIの終了で共有が失効し、スクリーンショットを削除する",
      );
      const events = await client.events();
      await events.waitFor((event) => event.type === "snapshot");
      await stopTerminalDaemon(join(dataRoot, "iori-host"));
      await events.waitFor(
        (event) =>
          event.type === "terminal.updated" &&
          event.terminal.id === terminalId &&
          event.terminal.cliResumePending,
      );
      assert.deepEqual((await status()).activeShares, []);
      await assert.rejects(stat(shot), { code: "ENOENT" });
      stage("同じTerminalで再開したCLIに共有は引き継がれない");
      const resumed = await client.terminal(terminalId);
      await client.request("cli.resume", { terminalId });
      await resumed.waitFor(({ output }) =>
        [...output.matchAll(/ACTOR_START:[\w-]+(?=\r?\n)/gu)].some(
          ([start]) => !first.includes(start),
        ),
      );
      assert.deepEqual(
        await deniedPreview(resumed, "resumed", "snapshot"),
        denied,
      );
    });
  }));
