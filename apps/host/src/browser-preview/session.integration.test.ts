import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, readdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { on, once } from "node:events";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { connect } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import {
  BROWSER_PREVIEW_FRAME_JPEG,
  BROWSER_PREVIEW_FRAME_JSON,
  decodeBrowserPreviewJpegFrame,
  parseResponse,
  decodeFrame,
  parseBrowserPreviewServerMessage,
  type BrowserPreviewServerMessage,
} from "@iori/protocol";
import { handleBrowserPreview } from "../handlers/browser-preview.ts";
import { HostStore } from "../store.ts";
import {
  createStreamFrameReader,
  frameBytes,
  listenLocal,
} from "../host-transport.ts";
import {
  BrowserPreviewManager,
  preparePreviewProfile,
} from "./session-manager.ts";
import { CdpClient } from "./cdp-client.ts";
import { PreviewPage } from "./page.ts";
import { PreviewProxy } from "./proxy.ts";
import { handlePreviewStream } from "./stream-handler.ts";

function queue<T>() {
  const items: T[] = [];
  let wake: () => void = () => {};
  return {
    push(value: T) {
      items.push(value);
      wake();
    },
    async read(signal?: AbortSignal) {
      while (!items.length) {
        signal?.throwIfAborted();
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            wake = () => {};
            reject(signal!.reason);
          };
          signal?.addEventListener("abort", onAbort, { once: true });
          wake = () => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
          };
        });
      }
      return items.shift()!;
    },
  };
}
function testStream() {
  const incoming = queue<Buffer | null>();
  const outgoing = queue<Buffer>();
  const stream = {
    read: () => incoming.read(),
    async write(frame: Buffer) {
      outgoing.push(frame);
    },
    async finish() {},
    async reset() {},
    async stop() {
      incoming.push(null);
    },
    async bytesRead() {
      return 0;
    },
    stopped: () => new Promise<void>(() => {}),
  };
  return { incoming, outgoing, stream };
}
async function assertNoBrowsers(root: string) {
  if (process.platform !== "linux") return;
  let leftover: string[] = [];
  for (let attempt = 0; attempt < 20; attempt++) {
    const { stdout } = await promisify(execFile)("ps", ["-eo", "args="]);
    leftover = stdout.split("\n").filter((line) => line.includes(root));
    if (!leftover.length) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.deepEqual(leftover, []);
}
// Prefer the shell used by managed previews. Playwright only locates the test binary.
const fullBrowser = chromium.executablePath();
const shell = fullBrowser
  .replace("chromium-", "chromium_headless_shell-")
  .replace(
    "chrome-linux64/chrome",
    "chrome-headless-shell-linux64/chrome-headless-shell",
  );
for (const browserPath of new Set([shell, fullBrowser]))
  test(
    (browserPath === fullBrowser ? "Chromium" : "Chrome Headless Shell") +
      " streams JPEG, isolates fetch, handles select and confirm, persists and clears the worktree profile",
    { skip: !existsSync(browserPath) },
    async (t) => {
      const root = await mkdtemp(join(tmpdir(), "iori-preview-"));
      const store = new HostStore(join(root, "host.sqlite"));
      let published = 0;
      let displayedAddress: string | undefined;
      const manager = new BrowserPreviewManager({
        root,
        store,
        browserPath,
        managementPorts: () => [],
        publish: (status) => {
          displayedAddress = status.activeSessions[0]?.url;
          published++;
        },
      });
      let hits = 0;
      const other = createServer((req, res) => {
        hits++;
        res.setHeader("Content-Type", "text/html");
        res.end(req.url === "/cb?code=1" ? "<title>returned</title>" : "");
      });
      const otherOrigin = "http://127.0.0.1:" + (await listenLocal(other));
      const server = createServer((req, res) => {
        if (req.url === "/redirect") {
          res.writeHead(302, { Location: otherOrigin + "/cb?code=1" }).end();
          return;
        }
        res.setHeader("Content-Type", "text/html");
        if (req.url === "/mobile" || req.url === "/zoom") {
          const zoom = req.url === "/zoom";
          res.end(`<!doctype html>
            ${zoom ? '<meta name="viewport" content="width=device-width,initial-scale=1">' : ""}
            <style>body{height:3000px;width:${zoom ? "200vw" : "auto"}}button{position:absolute;left:${zoom ? 100 : 460}px;top:300px;width:60px;height:50px}</style>
            <button>Press</button>
            <script>
              scrollTo(${zoom ? 40 : 0}, 150);
              document.onclick=e=>document.title=e.pointerType+":"+e.target.tagName;
            </script>`);
          return;
        }
        if (req.url === "/canvas") {
          res.end(`<style>body{margin:0}</style><canvas width="2560" height="1600" style="width:100vw;height:100vh"></canvas>
          <script>
          document.onclick=()=>{
            const ctx=document.querySelector("canvas").getContext("2d");
            const image=ctx.createImageData(2560,1600);
            const pixels=new Uint32Array(image.data.buffer);
            for(let i=0;i<pixels.length;i++)pixels[i]=0xff000000|(Math.random()*0x1000000);
            ctx.putImageData(image,0,0);
          };
          document.title="ready";
          </script>`);
          return;
        }
        res.end(`<select style="position:absolute;left:0;top:0;width:140px;height:55px" onchange="if(confirm('save?'))document.title=localStorage.saved='saved'"><option>One</option><option>Two</option></select>
 <textarea style="position:absolute;left:0;top:60px;width:140px;height:55px"></textarea>
 <script>document.title=localStorage.saved||'loaded';fetch('${otherOrigin}').catch(()=>{});</script>`);
      });
      t.after(async () => {
        await manager.stop();
        store.close();
        server.close();
        other.close();
        await rm(root, { recursive: true, force: true });
      });
      const url = "http://127.0.0.1:" + (await listenLocal(server));
      async function request(
        params: Parameters<typeof handleBrowserPreview>[2],
      ) {
        const { stream, outgoing } = testStream();
        await handleBrowserPreview(
          { browserPreview: manager },
          { stream, session: { publicKey: "registered" } },
          params,
        );
        const result = parseResponse(
          params.method,
          decodeFrame((await outgoing.read()).subarray(4)),
        );
        assert.ok(result.ok);
        return result.result;
      }
      const operation = { kind: "request" as const, operationId: "preview" };
      async function read() {
        const status = await request({
          ...operation,
          method: "browserPreview.status",
          params: {},
        });
        assert.ok("state" in status);
        return status;
      }
      assert.equal((await read()).state, "not_installed");
      await request({
        ...operation,
        method: "browserPreview.install",
        params: { source: "system", browserPath },
      });
      if ((await read()).diagnostics?.canAllowNoSandbox)
        await request({
          ...operation,
          method: "browserPreview.setAllowNoSandbox",
          params: { allow: true },
        });
      const status = await read();
      assert.equal(status.state, "ready", JSON.stringify(status.diagnostics));
      async function open(
        address = url,
        viewport = {
          width: 480,
          height: 320,
          deviceScaleFactor: 1,
          mobile: false,
        },
      ) {
        const { incoming, outgoing, stream } = testStream();
        const read = createStreamFrameReader(stream);
        incoming.push(
          frameBytes({
            kind: "browser-preview",
            url: address,
            worktreePath: root,
            colorScheme: "light",
            viewport,
          }),
        );
        const finished = handlePreviewStream(
          {
            browserPreview: manager,
            store: { isRegistered: () => true },
            uninstalling: false,
          },
          { connection: {}, publicKey: "registered", closed: false },
          stream,
          await read(),
          read,
        );
        const response = JSON.parse(
          (await outgoing.read()).subarray(4).toString(),
        );
        assert.equal(response.ok, true, JSON.stringify(response));
        const send = (message: object) =>
          incoming.push(frameBytes({ pageId: response.pageId, ...message }));
        let jpeg = false;
        let blocked = false;
        let title = "";
        async function until(
          match: (
            event?: BrowserPreviewServerMessage,
            jpeg?: Buffer,
          ) => boolean,
        ) {
          for (;;) {
            const bytes = await outgoing.read(t.signal);
            assert.equal(bytes.readUInt32BE(), bytes.length - 4);
            if (bytes[4] === BROWSER_PREVIEW_FRAME_JPEG) {
              const frame = decodeBrowserPreviewJpegFrame(bytes.subarray(5));
              assert.equal(Buffer.from(frame.jpegBytes).readUInt16BE(), 0xffd8);
              jpeg = true;
              send({ type: "frameAck", frameId: frame.frameId });
              if (match(undefined, Buffer.from(frame.jpegBytes))) return;
            } else {
              assert.equal(bytes[4], BROWSER_PREVIEW_FRAME_JSON);
              const event = parseBrowserPreviewServerMessage(
                JSON.parse(bytes.subarray(5).toString()),
              );
              assert.ok(event);
              if (
                event.type === "blocked" &&
                event.origin === otherOrigin &&
                event.canAllow
              )
                blocked = true;
              if (event.type === "state") title = event.title;
              if (match(event)) return event;
            }
          }
        }
        return {
          send,
          detach: () => incoming.push(null),
          finished,
          until,
          loaded: (expected: string) =>
            until(() => title === expected && jpeg && blocked),
        };
      }
      await t.test(
        "mobile taps and clicks hit the visible button on scaled and scrolled pages",
        async (t) => {
          const proxy = new PreviewProxy({
            assignedPort: () => undefined,
            managementPorts: () => [],
            allowed: () => [],
            blocked: () => {},
          });
          await proxy.start();
          const profile = join(root, "mobile-profile");
          await preparePreviewProfile(profile);
          const client = new CdpClient({
            browserPath,
            profile,
            proxyPort: proxy.port,
            allowNoSandbox: status.allowNoSandbox,
            deviceScaleFactor: 2,
          });
          t.after(async () => {
            await client.close();
            proxy.close();
          });
          let focusChanges = 0;
          const clicks = queue<string>();
          client.events.on("Runtime.bindingCalled", ({ payload }) => {
            if (payload.includes(":")) clicks.push(payload);
          });
          const page = new PreviewPage(client, proxy, (event) => {
            if (event instanceof Uint8Array) {
              const { frameId } = decodeBrowserPreviewJpegFrame(event);
              queueMicrotask(
                () => void page.handle({ type: "frameAck", pageId, frameId }),
              );
            } else if (event.type === "focus") focusChanges++;
          });
          const { pageId } = page;
          await page.initialize();
          await t.test(
            "the first page cannot go back to about:blank",
            async () => {
              const loaded = once(client.events, "Page.frameStoppedLoading");
              await page.navigate(url + "/mobile");
              const [, sessionId] = await loaded;
              await page.handle({ type: "goBack", pageId });
              const { result } = await client.send<{
                result: { value: string };
              }>(
                "Runtime.evaluate",
                { expression: "location.href" },
                sessionId,
              );
              assert.equal(page.state.canGoBack, false);
              assert.equal(result.value, url + "/mobile");
            },
          );
          for (const [width, height, zoom] of [
            [390, 620, false],
            [844, 390, false],
            [390, 620, true],
          ] as const) {
            await page.resize({
              width,
              height,
              deviceScaleFactor: 2,
              mobile: true,
            });
            const loaded = once(client.events, "Page.frameStoppedLoading");
            await page.navigate(url + (zoom ? "/zoom" : "/mobile"));
            const [, sessionId] = await loaded;
            if (zoom)
              await client.send(
                "Emulation.setPageScaleFactor",
                { pageScaleFactor: 2 },
                sessionId,
              );
            // 幅や倍率を変える直前の画像が先に届くことがある。
            const frames = on(client.events, "Page.screencastFrame");
            await page.active(true);
            let metadata;
            for await (const [frame] of frames) {
              const view = frame.metadata;
              if (
                view.deviceWidth === width &&
                view.deviceHeight === height &&
                view.scrollOffsetY &&
                (zoom ? view.pageScaleFactor > 1 : view.pageScaleFactor < 1)
              ) {
                metadata = view;
                break;
              }
            }
            const { pageScaleFactor } = metadata;
            const {
              result: { value: rect },
            } = await client.send<{
              result: { value: { x: number; y: number } };
            }>(
              "Runtime.evaluate",
              {
                expression: `(()=>{
                  const r=document.querySelector("button").getBoundingClientRect();
                  return {
                    x:r.left+r.width/2-visualViewport.offsetLeft,
                    y:r.top+r.height/2-visualViewport.offsetTop
                  };
                })()`,
                returnByValue: true,
              },
              sessionId,
            );
            const x = rect.x * pageScaleFactor,
              y = rect.y * pageScaleFactor;
            assert.ok(x > 0 && x < width && y > 0 && y < height);
            const touch = (action: "start" | "move" | "end", top = y) =>
              page.handle({
                type: "touch",
                pageId,
                action,
                points: action === "end" ? [] : [{ id: 1, x, y: top }],
              });
            const before = focusChanges;
            await touch("start");
            await touch("end");
            assert.equal(focusChanges, before + 1);
            assert.equal(
              await clicks.read(),
              "touch:BUTTON",
              JSON.stringify(metadata),
            );
            for (const action of ["down", "up"] as const)
              await page.handle({
                type: "mouse",
                action,
                pageId,
                x,
                y,
                button: "left",
              });
            assert.equal(
              await clicks.read(),
              "mouse:BUTTON",
              JSON.stringify(metadata),
            );
            const afterClick = focusChanges;
            await touch("start");
            await touch("move", y - 50);
            await touch("end");
            assert.equal(
              focusChanges,
              afterClick,
              "a swipe must not reopen the keyboard",
            );
            await page.active(false);
          }
        },
      );
      await t.test(
        "textarea and background focus, select, confirm and status notifications",
        async () => {
          const beforeOpen = published;
          const first = await open();
          await first.loaded("loaded");
          assert.equal(hits, 0);
          assert.equal(published, beforeOpen + 1);
          for (const [x, editable] of [
            [35, true],
            [300, false],
          ] as const) {
            for (const action of ["down", "up"])
              first.send({ type: "mouse", action, x, y: 85, button: "left" });
            const focus = await first.until((event) => event?.type === "focus");
            assert.ok(focus?.type === "focus");
            assert.equal(focus.editable, editable);
          }
          for (const action of ["down", "up"])
            first.send({ type: "mouse", action, x: 30, y: 20, button: "left" });
          const select = await first.until(
            (event) => event?.type === "selectPopup",
          );
          assert.ok(select?.type === "selectPopup");
          assert.equal(select.options[1]?.label, "Two");
          first.send({
            type: "chooseSelect",
            selectId: select.selectId,
            selectedIndex: 1,
          });
          const dialog = await first.until((event) => event?.type === "dialog");
          assert.ok(
            dialog?.type === "dialog" && dialog.dialogType === "confirm",
          );
          first.send({
            type: "dialogResponse",
            dialogId: dialog.dialogId,
            accept: true,
          });
          await first.until(
            (event) => event?.type === "state" && event.title === "saved",
          );
          first.send({ type: "closeSession" });
          await first.finished;
        },
      );
      await t.test(
        "detached reload retains storage and allowed redirects resume at the blocked URL",
        async () => {
          let second = await open();
          await second.loaded("saved");
          for (let i = 0; i < status.maxSessions; i++) {
            second.detach();
            await second.finished;
            second = await open();
            assert.equal((await read()).activeSessions.length, 1);
            await second.loaded("saved");
          }
          second.send({ type: "navigate", url: url + "/redirect" });
          await second.until(
            (event) =>
              event?.type === "blocked" &&
              event.origin === otherOrigin &&
              event.canAllow,
          );
          second.send({
            type: "allowOrigin",
            origin: otherOrigin,
            scope: "tab",
          });
          await second.until(
            (event) =>
              event?.type === "state" &&
              event.url === otherOrigin + "/cb?code=1" &&
              event.title === "returned" &&
              !event.loading,
          );
          assert.equal(displayedAddress, otherOrigin + "/cb");
          assert.ok(hits > 0);
          const profiles = join(root, "browser-preview", "profiles");
          const [persistent] = await readdir(profiles);
          await mkdir(join(profiles, persistent + "-ABC123"));
          await request({
            ...operation,
            method: "browserPreview.clearData",
            params: { worktreePath: root },
          });
          await second.finished;
          assert.deepEqual(
            await readdir(join(root, "browser-preview", "profiles")),
            [],
          );
          assert.equal((await read()).activeSessions.length, 0);
        },
      );
      await t.test(
        "a refused connection recovers on reload after server startup",
        async () => {
          const { port } = new URL(url);
          server.close();
          await once(server, "close");
          const stopped = await open("http://localhost:" + port);
          const refused = await stopped.until(
            (event) => event?.type === "state" && !!event.error,
          );
          assert.ok(refused?.type === "state");
          assert.equal(refused.error?.code, "connection_refused");
          assert.equal(refused.error?.address, "localhost:" + port);
          assert.equal(refused.loading, false);
          server.listen(Number(port), "127.0.0.1");
          await once(server, "listening");
          stopped.send({ type: "reload" });
          await stopped.loaded("loaded");
          stopped.send({ type: "closeSession" });
          await stopped.finished;
        },
      );
      await t.test(
        "self-signed localhost accepts external redirects, typed URLs and history but blocks fetch and WebSocket",
        async (t) => {
          const key = join(root, "localhost.key");
          const cert = join(root, "localhost.crt");
          await promisify(execFile)("openssl", [
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-subj",
            "/CN=localhost",
            "-keyout",
            key,
            "-out",
            cert,
          ]);
          const requests: string[] = [];
          const tls = { key: readFileSync(key), cert: readFileSync(cert) };
          const local = createHttpsServer(tls, (req, res) => {
            requests.push(req.url!);
            res.setHeader("Content-Type", "text/html");
            res.end(`<title>${req.url}</title>`);
          });
          local.on("upgrade", (req, socket) => {
            requests.push(req.url!);
            socket.destroy();
          });
          const localUrl = "https://localhost:" + (await listenLocal(local));
          const extra = createHttpsServer(tls, (_, res) => {
            res.setHeader("Content-Type", "text/html");
            res.end("<title>allowed</title>");
          });
          const extraUrl = "https://localhost:" + (await listenLocal(extra));
          const proxy = new PreviewProxy({
            assignedPort: () => undefined,
            managementPorts: () => [],
            allowed: () => [],
            blocked: (event, document) => page.blocked(event, document),
          });
          await proxy.start();
          // Serve the external login site offline. Forward CONNECT unchanged to the preview proxy.
          const login = "http://login.test";
          const external = createServer((req, res) => {
            if (req.url === login + "/redirect") {
              res.writeHead(302, { Location: localUrl + "/cb" }).end();
              return;
            }
            res.setHeader("Content-Type", "text/html");
            res.end(`<script>
              const socket = new WebSocket("${localUrl.replace("https:", "wss:")}/ws");
              Promise.all([
                new Promise(resolve => socket.onerror = resolve),
                fetch("${localUrl}/data", {mode:"no-cors"}).catch(()=>{})
              ]).then(()=>document.title="login");
            </script>`);
          });
          external.on("connect", (req, socket, head) => {
            const upstream = connect(proxy.port, "127.0.0.1");
            upstream.write(
              `CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\n\r\n`,
            );
            upstream.write(head);
            socket.pipe(upstream).pipe(socket);
            upstream.on("error", () => socket.destroy());
            socket.on("error", () => upstream.destroy());
            socket.on("close", () => upstream.destroy());
            upstream.on("close", () => socket.destroy());
          });
          const profile = join(root, "https-profile");
          await preparePreviewProfile(profile);
          const client = new CdpClient({
            browserPath,
            proxyPort: await listenLocal(external),
            profile,
            allowNoSandbox: status.allowNoSandbox,
          });
          t.after(async () => {
            await client.close();
            proxy.close();
            external.close();
            local.close();
            extra.close();
          });
          const blocked = new Map<string, boolean>();
          let loginReady = Promise.withResolvers<void>();
          const page = new PreviewPage(client, proxy, (event) => {
            if (event instanceof Uint8Array) return;
            if (event.type === "blocked")
              blocked.set(event.origin, event.canAllow);
            if (event.type === "state" && event.title === "login")
              loginReady.resolve();
          });
          async function load(action: () => unknown, url: string) {
            const finished = once(client.events, "Page.frameStoppedLoading");
            await action();
            await finished;
            assert.equal(page.state.error, undefined);
            assert.equal(page.state.url, url);
          }
          await page.initialize();
          await load(
            () => page.navigate(localUrl + "/start"),
            localUrl + "/start",
          );
          assert.ok(requests.includes("/start"));
          async function visitLogin(action = () => page.navigate(login + "/")) {
            loginReady = Promise.withResolvers<void>();
            await load(action, login + "/");
            await loginReady.promise;
            assert.ok(!requests.includes("/data") && !requests.includes("/ws"));
            assert.ok(![...blocked.values()].includes(true));
          }
          await visitLogin();
          await load(
            () => page.navigate(login + "/redirect", false),
            localUrl + "/cb",
          );
          assert.ok(requests.includes("/cb"));
          await visitLogin();
          await load(
            () => page.navigate(localUrl + "/typed", true),
            localUrl + "/typed",
          );
          assert.ok(requests.includes("/typed"));
          await visitLogin();
          const back = async () => {
            await page.handle({ type: "goBack", pageId: page.pageId });
          };
          await load(back, localUrl + "/typed");
          await visitLogin(back);
          await load(
            () => page.handle({ type: "goForward", pageId: page.pageId }),
            localUrl + "/typed",
          );
          await visitLogin();
          await load(() => page.navigate(extraUrl + "/cb", false), login + "/");
          assert.equal(blocked.get(extraUrl), true);
          await load(() => page.allow(extraUrl), extraUrl + "/cb");
        },
      );
      await t.test(
        "HiDPI screencast sends the full resolution and recovers an oversized JPEG",
        async () => {
          const canvas = await open(url + "/canvas", {
            width: 1280,
            height: 800,
            deviceScaleFactor: 2,
            mobile: false,
          });
          try {
            let full = false;
            let ready = false;
            await canvas.until((event, jpeg) => {
              if (event?.type === "state" && event.title === "ready")
                ready = true;
              if (jpeg) {
                const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
                assert.ok(frame >= 0);
                if (
                  jpeg.readUInt16BE(frame + 7) === 2560 &&
                  jpeg.readUInt16BE(frame + 5) === 1600
                )
                  full = true;
              }
              return ready && full;
            });
            for (const action of ["down", "up"])
              canvas.send({
                type: "mouse",
                action,
                x: 10,
                y: 10,
                button: "left",
              });
            await canvas.until((_, jpeg) => {
              if (!jpeg || jpeg.length < 100000) return false;
              const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
              assert.ok(jpeg.readUInt16BE(frame + 7) < 2560);
              return true;
            });
          } finally {
            canvas.send({ type: "closeSession" });
            await canvas.finished;
          }
        },
      );
      await assertNoBrowsers(root);
    },
  );

test(
  "a stalled renderer cannot block other sessions, reattachment, closeSession, eviction or Host shutdown",
  { skip: !existsSync(fullBrowser) },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-preview-"));
    const store = new HostStore(join(root, "host.sqlite"));
    const manager = new BrowserPreviewManager({
      root,
      store,
      browserPath: fullBrowser,
      managementPorts: () => [],
      publish: () => {},
    });
    let looping = Promise.withResolvers<void>();
    const server = createServer((req, res) => {
      res.setHeader("Content-Type", "text/html");
      if (req.url === "/loop")
        res.end('<script>fetch("/started");while(true){}</script>');
      else {
        if (req.url === "/started") looping.resolve();
        res.end("ok");
      }
    });
    t.after(async () => {
      await manager.stop();
      store.close();
      server.close();
      await rm(root, { recursive: true, force: true });
    });
    const url = "http://localhost:" + (await listenLocal(server));
    const status = await manager.installation.install({
      source: "system",
      browserPath: fullBrowser,
    });
    if (status.diagnostics?.canAllowNoSandbox)
      await manager.installation.setAllow(true);
    const options = {
      kind: "browser-preview",
      worktreePath: root,
      colorScheme: "light",
      viewport: {
        width: 480,
        height: 320,
        deviceScaleFactor: 1,
        mobile: false,
      },
    } as const;
    function open(key: string, path = "", sessionId?: string) {
      const connection = {};
      const channel = { connection, key, send: () => {}, end: () => {} };
      const result = manager.open(channel, {
        ...options,
        url: url + path,
        sessionId,
      });
      return { connection, result };
    }
    const active = [];
    for (const key of ["old", "new", "three", "four"]) {
      const { connection, result } = open(key);
      const response = await result;
      assert.ok(response.ok);
      active.push({ key, connection, sessionId: response.sessionId });
    }
    assert.deepEqual(await open("extra").result, {
      ok: false,
      code: "session_limit",
      error: "session_limit",
    });
    const first = active[1]!;
    const second = active[0]!;
    manager.detach(first.connection);
    manager.detach(second.connection);
    const hung = open("hung", "/loop");
    const response = await hung.result;
    assert.ok(response.ok);
    const expired = await open(first.key, "", first.sessionId).result;
    assert.ok(!expired.ok && expired.code === "session_expired");
    await looping.promise;
    manager.detach(hung.connection);
    const { stream, incoming, outgoing } = testStream();
    const finished = handlePreviewStream(
      {
        browserPreview: manager,
        store: { isRegistered: () => true },
        uninstalling: false,
      },
      { connection: {}, publicKey: "hung", closed: false },
      stream,
      { ...options, sessionId: response.sessionId },
      createStreamFrameReader(stream),
    );
    assert.ok((await open(second.key, "", second.sessionId).result).ok);
    const reconnected = JSON.parse(
      (await outgoing.read()).subarray(4).toString(),
    );
    assert.ok(reconnected.ok && reconnected.reattached);
    assert.equal(reconnected.sessionId, response.sessionId);
    incoming.push(frameBytes({ type: "closeSession" }));
    await finished;
    assert.equal(manager.installation.status.activeSessions.length, 3);
    looping = Promise.withResolvers<void>();
    assert.ok((await open("shutdown", "/loop").result).ok);
    await looping.promise;
    await manager.stop();
    assert.deepEqual(manager.installation.status.activeSessions, []);
    await assertNoBrowsers(root);
  },
);
