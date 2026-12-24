import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { existsSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import test from "node:test";
import { chromium } from "@playwright/test";
import type { BrowserPreviewServerMessage as Event } from "@iori/protocol";
import { HostStore } from "../store.ts";
import { listenLocal } from "../host-transport.ts";
import { PageErrors } from "./page-errors.ts";
import { BrowserPreviewManager } from "./session-manager.ts";

test("page errors preserve JavaScript punctuation while stripping URL queries and fragments", () => {
  const errors = new PageErrors();
  const events = new EventEmitter();
  errors.subscribe(events, () => "main");
  events.emit("Runtime.executionContextCreated", {
    context: { id: 1, auxData: { frameId: "main", isDefault: true } },
  });
  events.emit("Runtime.exceptionThrown", {
    exceptionDetails: {
      executionContextId: 1,
      exception: {
        subtype: "error",
        description: "Private field '#x' must be declared? a : b",
      },
    },
  });
  for (const value of [
    "Ready? https://example.org/app?secret#hash or http://example.org/#hash ? a : b",
    "GET /callback?code=SECRET123 failed",
    "ws failed wss://h.example/s?key=SECRET123",
    "Route not found: /app?session=SECRET123#x",
    "https://e.org/a?code=SECRET123 failed",
  ]) {
    events.emit("Runtime.consoleAPICalled", {
      executionContextId: 1,
      type: "error",
      args: [{ value }],
    });
  }
  assert.deepEqual(
    errors.entries.map((e) => e.message),
    [
      "Private field '#x' must be declared? a : b",
      "Ready? https://example.org/app or http://example.org/ ? a : b",
      "GET /callback failed",
      "ws failed wss://h.example/s",
      "Route not found: /app",
      "https://e.org/a failed",
    ],
  );
});

const browserPath = chromium.executablePath();
test(
  "a shared tab grants only its current CLI the selected access until stopped",
  { skip: !existsSync(browserPath) },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-preview-share-"));
    const store = new HostStore(join(root, "host.sqlite"));
    const terminalId = "terminal";
    const key = "registered";
    const commandSessionId = "current";
    const events: Event[] = [];
    const published: string[] = [];
    let inspecting: PromiseWithResolvers<void> | undefined;
    const manager = new BrowserPreviewManager({
      root,
      store,
      browserPath,
      managementPorts: () => [],
      publish: (status) => {
        published.push(JSON.stringify(status.activeShares));
        const share = status.activeShares?.[0];
        if (share?.status === "acting" && share.lastAction === "inspect")
          inspecting?.resolve();
      },
      shareableAgent: (path, id) =>
        path === root && id === terminalId
          ? { commandSessionId, cliName: "Agent" }
          : undefined,
      resolveCommandSession: (id) =>
        id === commandSessionId
          ? { terminalId, worktreePath: root }
          : undefined,
    });
    let hits = 0;
    const other = createServer((req, res) => {
      if (req.url !== "/frame") hits++;
      res.setHeader("Content-Type", "text/html");
      res.end("<button>iframe-secret</button>");
    });
    const external = "http://127.0.0.1:" + (await listenLocal(other));
    const server = createServer((req, res) => {
      if (req.url === "/redirect")
        return res.writeHead(302, { Location: external + "/escaped" }).end();
      if (req.url?.startsWith("/missing"))
        return res.writeHead(404).end("secret-body");
      if (req.url === "/failed") return res.destroy();
      res.setHeader("Content-Type", "text/html");
      res.end(`<!doctype html>
   <style>body{height:3000px}</style>
   <input aria-label="Name" onkeydown="if(event.key==='Enter')document.title=this.value">
   <input aria-label="Password" type=password value="password-secret">
   <input aria-label="OTP" autocomplete="one-time-code" value="otp-secret">
   <input type=hidden value="hidden-secret">
   <button style="opacity:0">hidden-secret</button>
   <button onclick="console.error('after')">Record</button>
   <button onclick="window.open('${external}/popup')">Popup</button>
   <a href="${external}/new" target="_blank">External</a>
   <a href="/redirect">Redirect</a>
   <button onclick="confirm('human?')">Dialog</button>
   <button onclick="showLongPage()">Long page</button>
   <iframe src="${external}/frame"></iframe>
   <script>
    function showLongPage() {
      document.body.style.margin = "0";
      document.body.innerHTML = ('<button style="display:block;height:4px;padding:0;border:0" aria-label="' + 'a'.repeat(240) + '"></button>').repeat(150)
        + '<button id="bottom" style="margin-top:200px">Bottom</button>';
      document.querySelector("#bottom").onclick = () => console.error("clicked");
      scrollTo(0, 0);
      onscroll = () => { if (scrollY > 0) document.title = "scrolled"; };
    }
    console.error("before\\x1b", {secret:"object-secret"});
    Promise.allSettled([fetch("/missing?secret-query#secret-hash"),fetch("/failed")]).then(()=>document.title="ready");
    throw new Error("exception");
   </script>`);
    });
    t.after(async () => {
      await manager.stop();
      store.close();
      server.close();
      other.close();
      await rm(root, { recursive: true, force: true });
    });
    const origin = "http://127.0.0.1:" + (await listenLocal(server));
    const { installation } = manager;
    assert.equal(installation.status.defaultAgentPermission, "view");
    installation.setDefaultAgentPermission("control");
    assert.equal(
      JSON.parse(store.browserPreviewConfig()!).defaultAgentPermission,
      "control",
    );
    installation.config.allowedWorktreeOrigins[root] = [external];
    const status = await installation.install({
      source: "system",
      browserPath,
    });
    if (status.diagnostics?.canAllowNoSandbox)
      await installation.setAllow(true);
    let loaded = Promise.withResolvers<void>();
    const scrolled = Promise.withResolvers<void>();
    const channel = {
      key,
      connection: {},
      send: (event: Event | Uint8Array) => {
        if (event instanceof Uint8Array) return;
        events.push(event);
        if (event.type === "state" && event.title === "scrolled")
          scrolled.resolve();
        if (event.type === "state" && event.title === "ready" && !event.loading)
          loaded.resolve();
      },
      end: () => {},
    };
    const open = {
      kind: "browser-preview",
      url: origin + "/?secret-query#secret-hash",
      worktreePath: root,
      colorScheme: "light",
      viewport: {
        width: 800,
        height: 600,
        deviceScaleFactor: 1,
        mobile: false,
      },
    } as const;
    const response = await manager.open(channel, open);
    assert.ok(response.ok);
    const { pageId, sessionId } = response;
    await loaded.promise;
    const info = () => manager.shareInfo(key, sessionId);
    const { pageGeneration, priorErrors } = info();
    assert.equal(info().origin, origin);
    assert.throws(() => manager.shareInfo("other", sessionId));
    assert.doesNotMatch(JSON.stringify(priorErrors), /secret|\\u001b/u);
    const params = {
      sessionId,
      terminalId,
      expectedOrigin: origin,
      expectedPageGeneration: pageGeneration,
      permission: "control",
      includePriorErrors: true,
    } as const;
    const command = (...args: string[]) =>
      manager.command(commandSessionId, ["preview", ...args]);
    const run = async (...args: string[]) => {
      const result = await command(...args);
      assert.ok(result.ok, args.join(" ") + " " + result.text);
      return result.text;
    };
    const snapshot = async () => {
      const text = await run("snapshot");
      assert.doesNotMatch(text, /secret/u);
      const { elements } = JSON.parse(text) as {
        elements: { ref: string; name: string }[];
      };
      return (name: string) => {
        const item = elements.find((e) => e.name === name);
        assert.ok(item, name);
        return item.ref;
      };
    };
    const denied = await command("status");
    assert.equal(denied.ok, false);
    assert.match(await run("--help"), /snapshot/u);
    await t.test(
      "view omits earlier errors and rejects controls and mismatched confirmations",
      async () => {
        assert.throws(() => manager.startShare("other", params));
        assert.throws(() =>
          manager.startShare(key, { ...params, terminalId: "other" }),
        );
        assert.throws(() =>
          manager.startShare(key, { ...params, expectedOrigin: external }),
        );
        assert.throws(() =>
          manager.startShare(key, {
            ...params,
            expectedPageGeneration: pageGeneration - 1,
          }),
        );
        const { share } = manager.startShare(key, {
          ...params,
          permission: "view",
          includePriorErrors: false,
        });
        assert.throws(() => manager.startShare(key, params));
        assert.deepEqual(
          await manager.command("other", ["preview", "snapshot"]),
          denied,
        );
        assert.equal(info().reason, "already_shared");
        assert.equal(
          share.displaySessionId,
          installation.status.activeSessions[0]!.sessionId,
        );
        assert.ok(!published.join("").includes(sessionId));
        assert.equal(
          events.some((e) => e.type === "agentViewport"),
          false,
        );
        const errors = await run("errors");
        assert.match(errors, /not included/u);
        assert.doesNotMatch(errors, /console_error/u);
        const ref = await snapshot();
        for (const args of [
          ["click", ref("Record")],
          ["reload"],
          ["scroll", "up"],
          ["viewport", "mobile"],
        ])
          assert.equal((await command(...args)).ok, false);
        const shot = await run("screenshot");
        await run("stop");
        assert.equal(existsSync(shot), false);
        assert.deepEqual(await command("status"), denied);
      },
    );
    const { share } = manager.startShare(key, params);
    const ref = await snapshot();
    await t.test(
      "control verifies refs, protects credentials, collects only sanitized document errors and restores viewport",
      async () => {
        const before = await run("errors");
        for (const kind of [
          "http_error",
          "request_failed",
          "console_error",
          "exception",
        ])
          assert.ok(before.includes(kind), before);
        assert.doesNotMatch(before, /secret/u);
        for (const field of ["Password", "OTP"]) {
          assert.equal(
            (await command("fill", ref(field), "--body", "test")).ok,
            false,
          );
          assert.equal(
            (await command("press", ref(field), "Backspace")).ok,
            false,
          );
        }
        await run("fill", ref("Name"), "--body", "typed");
        await run("press", ref("Name"), "Enter");
        assert.ok(
          events.some((e) => e.type === "state" && e.title === "typed"),
        );
        await run("click", ref("Record"));
        assert.match(await run("errors"), /after/u);
        await run("scroll", "down");
        await run("viewport", "desktop");
        await run("viewport", "mobile");
        assert.ok(
          events.some(
            (e) => e.type === "agentViewport" && e.width === 390 && e.mobile,
          ),
        );
        assert.ok(
          published.some(
            (s) => s.includes('"acting"') && s.includes('"click"'),
          ),
        );
      },
    );
    await t.test(
      "even previously allowed destinations cannot be opened by link, popup or redirect",
      async () => {
        for (const name of ["External", "Popup", "Redirect"]) {
          const result = await command("click", ref(name));
          assert.match(result.text, /blocked/u, name);
          assert.equal(result.ok, false);
        }
        assert.ok(
          events.some(
            (e) => e.type === "blocked" && e.origin === external && !e.canAllow,
          ),
        );
        assert.equal(hits, 0);
      },
    );
    await t.test("the user must handle dialogs", async () => {
      assert.match((await command("click", ref("Dialog"))).text, /human/u);
      const dialog = events.find((e) => e.type === "dialog");
      assert.ok(dialog);
      await manager.message(channel, sessionId, {
        type: "dialogResponse",
        pageId,
        dialogId: dialog.dialogId,
        accept: false,
      });
    });
    await t.test(
      "reconnect retains the deadline, reload invalidates refs, takeover removes the screenshot",
      async () => {
        await manager.message(channel, sessionId, {
          type: "setActive",
          pageId,
          active: false,
        });
        manager.detach(channel.connection);
        const shot = await run("screenshot");
        assert.equal(
          dirname(shot),
          join(root, "browser-preview", "share-shots", share.shareId),
        );
        if (process.platform !== "win32") {
          assert.equal(statSync(dirname(shot)).mode & 0o777, 0o700);
          assert.equal(statSync(shot).mode & 0o777, 0o600);
        }
        events.length = 0;
        assert.ok((await manager.open(channel, { ...open, sessionId })).ok);
        assert.ok(
          events.some(
            (e) => e.type === "share" && e.share?.expiresAt === share.expiresAt,
          ),
        );
        loaded = Promise.withResolvers<void>();
        await run("reload");
        await loaded.promise;
        assert.ok(info().pageGeneration > pageGeneration);
        assert.equal((await command("click", ref("Record"))).ok, false);
        assert.doesNotMatch(await run("errors"), /after/u);
        await manager.message(channel, sessionId, { type: "takeover", pageId });
        assert.equal(existsSync(dirname(shot)), false);
        assert.ok(
          events.some(
            (e) =>
              e.type === "agentViewport" &&
              e.width === 800 &&
              e.mode === "auto",
          ),
        );
        assert.ok(
          events.some(
            (e) => e.type === "share" && e.stoppedReason === "user_took_over",
          ),
        );
        assert.deepEqual(await command("snapshot"), denied);
      },
    );
    await t.test(
      "CLI termination or child report and expiry immediately revoke the share",
      async () => {
        const next = {
          ...params,
          expectedPageGeneration: info().pageGeneration,
        };
        manager.startShare(key, next);
        const shot = await run("screenshot");
        inspecting = Promise.withResolvers<void>();
        const pending = command("snapshot");
        await inspecting.promise;
        const queued = command("errors");
        manager.commandSessionEnded(commandSessionId);
        assert.deepEqual(await pending, denied);
        assert.deepEqual(await queued, denied);
        assert.equal(existsSync(shot), false);
        t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
        const { share } = manager.startShare(key, next);
        assert.equal(share.expiresAt, Date.now() + 15 * 60_000);
        const expiredShot = await run("screenshot");
        t.mock.timers.tick(15 * 60_000);
        t.mock.timers.reset();
        assert.equal(existsSync(expiredShot), false);
        assert.ok(
          events.some(
            (e) => e.type === "share" && e.stoppedReason === "expired",
          ),
        );
        assert.deepEqual(await command("status"), denied);
      },
    );
    const { share: original } = manager.startShare(key, {
      ...params,
      expectedPageGeneration: info().pageGeneration,
    });
    await t.test(
      "scroll down makes a button beyond the snapshot byte limit accessible",
      async () => {
        const initial = await snapshot();
        await run("click", initial("Long page"));
        await run("scroll", "down");
        await scrolled.promise;
        const ref = await snapshot();
        await run("click", ref("Bottom"));
        assert.match(await run("errors"), /clicked/u);
      },
    );
    await t.test(
      "a server restart allows reload on the original share after a failed load",
      async () => {
        await server[Symbol.asyncDispose]();
        const failed = await command("reload");
        assert.equal(failed.ok, false);
        assert.match(failed.text, /iori preview reload/u);
        assert.equal(JSON.parse(await run("status")).shareId, original.shareId);
        await run("errors");
        for (const args of [
          ["snapshot"],
          ["screenshot"],
          ["scroll", "down"],
          ["viewport", "desktop"],
          ["click", "e1"],
          ["fill", "e1", "--body", "test"],
          ["press", "e1", "Enter"],
        ]) {
          const result = await command(...args);
          assert.equal(result.ok, false);
          assert.match(result.text, /iori preview reload/u);
        }
        server.listen(Number(new URL(origin).port), "127.0.0.1");
        await once(server, "listening");
        loaded = Promise.withResolvers<void>();
        await run("reload");
        await loaded.promise;
        assert.equal(info().activeShare?.shareId, original.shareId);
        assert.equal(info().origin, origin);
        const ref = await snapshot();
        await run("click", ref("Record"));
        assert.match(await run("errors"), /after/u);
      },
    );
  },
);
