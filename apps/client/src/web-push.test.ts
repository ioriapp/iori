import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  createWebPush,
  decodeVapidKey,
  matchesWebPush,
  readWebNotification,
  webPushUnavailable,
} from "./web-push.ts";
import { readWebInvitation, type WebPushConfig } from "./web-session.ts";

const endpoint = "https://push.example.test/send/a-B_c";
const vapid = Buffer.from([4, ...new Array(32).fill([251, 255]).flat()]);
const config: WebPushConfig = {
  enabled: true,
  vapidPublicKey: vapid.toString("base64url"),
  endpointHash: createHash("sha256").update(endpoint).digest("hex"),
  settings: {
    language: "en",
    waiting: true,
    done: true,
    repeatedOutput: false,
  },
};

test("Web Push は公開鍵をバイト列に戻し、配信中でこのブラウザの購読先が一致するときだけオンになる", async () => {
  assert.deepEqual(
    decodeVapidKey(config.vapidPublicKey),
    new Uint8Array(vapid),
  );
  assert.equal(await matchesWebPush(config, { endpoint }), true);
  const otherKey = new Uint8Array(vapid);
  otherKey[1] ^= 1;
  const subscription = {
    endpoint,
    options: { applicationServerKey: otherKey.buffer },
  };
  assert.equal(await matchesWebPush(config, subscription), false);
  assert.equal(
    await matchesWebPush(config, { endpoint: endpoint + "2" }),
    false,
  );
  assert.equal(await matchesWebPush(config, null), false);
  assert.equal(
    await matchesWebPush({ ...config, enabled: false }, { endpoint }),
    false,
  );
  assert.equal(
    await matchesWebPush({ ...config, endpointHash: null }, { endpoint }),
    false,
  );
});

function setBrowser() {
  const browser = {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    maxTouchPoints: 5,
    standalone: false,
    serviceWorker: {},
  };
  const page = {
    isSecureContext: true,
    matchMedia: () => ({ matches: false }),
  };
  Object.defineProperty(globalThis, "navigator", {
    value: browser,
    configurable: true,
  });
  Object.assign(globalThis, {
    window: page,
    PushManager: undefined,
    Notification: undefined,
  });
  return { browser, page };
}

test("HTTPS、iOS・iPadOS のホーム画面、非対応、通知を拒否した端末とブラウザの案内を区別する", () => {
  const { browser, page } = setBrowser();
  page.isSecureContext = false;
  assert.equal(webPushUnavailable(), "insecure");
  page.isSecureContext = true;
  assert.equal(webPushUnavailable(), "homeScreen");
  browser.userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)";
  assert.equal(webPushUnavailable(), "homeScreen");
  browser.standalone = true;
  assert.equal(webPushUnavailable(), "unsupported");
  browser.standalone = false;
  browser.maxTouchPoints = 0;
  assert.equal(webPushUnavailable(), "unsupported");
  Object.assign(globalThis, { PushManager: {} });
  assert.equal(webPushUnavailable(), "unsupported");
  Object.assign(globalThis, { Notification: { permission: "denied" } });
  assert.equal(webPushUnavailable(), "denied");
  page.matchMedia = () => ({ matches: true });
  assert.equal(webPushUnavailable(), "deviceDenied");
});

const target = {
  hostKey: "ab".repeat(32),
  terminalId: "e6e3a59a-1f09-43a4-aaed-72688ae4c4f8",
  teamId: "c6e3a59a-1f09-43a4-aaed-72688ae4c4f8",
};

function setLocation(path: string) {
  const url = new URL(path, "https://iori.example.test");
  const history = {
    state: { ioriMobileDepth: 1 },
    replaceState(state: unknown, _name: string, next: string) {
      assert.equal(state, history.state);
      url.href = new URL(next, url).href;
    },
  };
  Object.assign(globalThis, { location: url, history });
  return url;
}

test("通知の移動先を URL から除去し、招待とクエリを保持する。不正な値は開かない", () => {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const url = setLocation("/?view=main#invite=a-B_c&notify=" + encode(target));
  assert.deepEqual(readWebNotification(), target);
  assert.equal(url.hash, "#invite=a-B_c");
  assert.equal(readWebInvitation(), "a-B_c");
  assert.equal(url.search, "?view=main");
  for (const invalid of [
    "",
    "@@@",
    "AA",
    encode({ ...target, teamId: "../path" }),
  ]) {
    url.hash = "#notify=" + invalid;
    assert.equal(readWebNotification(), undefined);
    assert.equal(url.hash, "");
  }
  url.hash = "#invite=keep";
  assert.equal(readWebNotification(), undefined);
  assert.equal(url.hash, "#invite=keep");
});

test("Service Worker は通知を表示し、Files 専用タブを除外して既存タブか新しいタブに対象だけを渡す", async () => {
  const origin = "https://iori.example.test";
  const calls: unknown[] = [];
  const main = {
    url: origin + "/",
    focus: () => calls.push("focus"),
    postMessage: (message: unknown) => calls.push(structuredClone(message)),
  };
  const windows = [
    { ...main, url: "https://different.example.test/" },
    { ...main, url: origin + "/?files-tab=one" },
    { ...main, url: origin + "/#files-tab=one" },
    { ...main, url: origin + "/api/downloads/file" },
    {
      ...main,
      focus: async () => {
        calls.push("closed");
        throw new Error("Window closed");
      },
    },
    {
      ...main,
      focus: () => calls.push("closing"),
      postMessage: () => {
        throw new Error("Window closed");
      },
    },
    main,
  ];
  let options: NotificationOptions = {};
  let attempt = 0;
  const self = Object.assign(new EventTarget(), {
    location: { origin },
    registration: {
      showNotification: async (
        title: string,
        notification: NotificationOptions,
      ) => {
        calls.push(title);
        options = structuredClone(notification);
      },
    },
    clients: {
      matchAll: async (filter: unknown) => {
        calls.push(structuredClone(filter));
        return windows;
      },
      openWindow: async (url: string) => calls.push(url),
    },
  });
  runInNewContext(
    readFileSync(new URL("../public-web/sw.js", import.meta.url), "utf8"),
    {
      self,
      URL,
      URLSearchParams,
      btoa,
      crypto: { randomUUID: () => String(++attempt) },
    },
  );
  function dispatch(name: string, detail: object) {
    let work: Promise<unknown> | undefined;
    self.dispatchEvent(
      Object.assign(new Event(name), detail, {
        waitUntil: (promise: Promise<unknown>) => {
          work = promise;
        },
      }),
    );
    assert.ok(work);
    return work;
  }
  const payload = {
    v: 1,
    kind: "teamCandidates",
    id: `child:${target.hostKey}:${target.terminalId}`,
    title: "Team",
    body: "会話の一部",
    target: { ...target, body: "preview" },
  };
  await dispatch("push", { data: { json: () => payload } });
  assert.deepEqual(calls.splice(0), [payload.title]);
  assert.deepEqual(options, {
    body: payload.body,
    tag: `team:${target.hostKey}:${target.teamId}`,
    data: { target },
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
  });
  const notification = { data: options.data, close: () => calls.push("close") };
  await dispatch("notificationclick", { notification });
  const filter = { type: "window", includeUncontrolled: true };
  const prepare = (id: string) => ({
    type: "iori:notification-prepare",
    id,
    target,
  });
  assert.deepEqual(calls.splice(0), [
    "close",
    filter,
    prepare("1"),
    "closed",
    { type: "iori:notification-cancel", id: "1" },
    prepare("1"),
    "focus",
    { type: "iori:notification-click", id: "1", target },
  ]);
  windows.pop();
  await dispatch("notificationclick", { notification });
  assert.deepEqual(calls.splice(0), [
    "close",
    filter,
    prepare("2"),
    "closed",
    { type: "iori:notification-cancel", id: "2" },
    "/#notify=" + Buffer.from(JSON.stringify(target)).toString("base64url"),
  ]);
  windows.length = 0;
  await dispatch("notificationclick", { notification });
  assert.deepEqual(calls.splice(0, 2), ["close", filter]);
  const path = String(calls.pop());
  assert.match(path, /^\/#notify=[a-zA-Z0-9_-]+$/);
  assert.deepEqual(
    JSON.parse(Buffer.from(path.split("=")[1], "base64url").toString()),
    target,
  );
  const url = setLocation(path);
  assert.deepEqual(readWebNotification(), target);
  assert.equal(url.hash, "");
  await dispatch("push", {
    data: {
      json() {
        throw new SyntaxError();
      },
    },
  });
  assert.deepEqual(calls, ["iori"]);
});

test("明示的な登録、許可の取り消し、設定変更と停止の失敗後の再試行でブラウザとサーバーの状態を保つ", async (t) => {
  const { browser } = setBrowser();
  const keys = { p256dh: "p256dh", auth: "auth" };
  const calls: string[] = [];
  const saved: unknown[] = [];
  let permission: NotificationPermission = "default";
  const notification = {
    permission: "default" as NotificationPermission,
    requestPermission: async () => {
      calls.push("permission");
      return (notification.permission = permission);
    },
  };
  let subscribed = false;
  const subscription = {
    endpoint,
    options: { applicationServerKey: new Uint8Array(vapid).buffer },
    toJSON: () => ({ keys, expirationTime: null }),
    unsubscribe: async () => {
      calls.push("browser:unsubscribe");
      subscribed = false;
    },
  };
  const pushManager = {
    getSubscription: async () => (subscribed ? subscription : null),
    subscribe: async (options: PushSubscriptionOptionsInit) => {
      calls.push("browser:subscribe");
      assert.equal(options.userVisibleOnly, true);
      assert.deepEqual(options.applicationServerKey, new Uint8Array(vapid));
      subscription.options.applicationServerKey = new Uint8Array(vapid).buffer;
      subscribed = true;
      return subscription;
    },
  };
  browser.serviceWorker = {
    register: async () => ({ active: true, pushManager }),
  };
  Object.assign(globalThis, { PushManager: {}, Notification: notification });
  let server = {
    ...config,
    enabled: false,
    endpointHash: null,
  } as WebPushConfig;
  let fail = "";
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.credentials, "same-origin");
    calls.push(url);
    if (url === "/api/push/config") return Response.json(server);
    assert.equal(init.method, "POST");
    const headers = new Headers(init.headers);
    assert.equal(headers.get("X-Iori-Request"), "1");
    assert.equal(headers.get("Content-Type"), "application/json");
    const body = JSON.parse(String(init.body));
    if (url === fail) return new Response(null, { status: 503 });
    saved.push(body);
    if (url === "/api/push/subscribe")
      server = {
        ...config,
        settings: { ...server.settings, ...body.settings },
      };
    if (url === "/api/push/settings")
      server = { ...server, settings: { ...server.settings, ...body } };
    if (url === "/api/push/unsubscribe")
      server = { ...server, enabled: false, endpointHash: null };
    return Response.json(server);
  });
  const push = createWebPush();
  const state = push.getSnapshot;
  const retry = () => {
    const operation = state().failed;
    assert.ok(operation);
    return push.run(operation);
  };
  await push.setLanguage("en");
  const checking = push.run({ kind: "check" });
  assert.deepEqual(state().pending, ["check"]);
  await checking;
  assert.equal(state().config?.enabled, false);
  await push.setLanguage("ja");
  assert.deepEqual(calls.splice(0), ["/api/push/config"]);
  await push.run({ kind: "subscribe" });
  assert.equal(state().config?.enabled, false);
  assert.equal(state().failed, undefined);
  assert.deepEqual(calls.splice(0), ["permission"]);

  permission = "granted";
  fail = "/api/push/subscribe";
  const enabling = push.run({ kind: "subscribe" });
  assert.deepEqual(state().pending, ["subscribe"]);
  assert.deepEqual(calls, ["permission"]);
  await enabling;
  assert.equal(state().config?.enabled, false);
  assert.deepEqual(calls.splice(0), ["permission", "browser:subscribe", fail]);
  fail = "";
  assert.equal(await retry(), true);
  assert.equal(state().config?.enabled, true);
  assert.deepEqual(calls.splice(0), [
    "browser:subscribe",
    "/api/push/subscribe",
  ]);
  assert.deepEqual(saved.pop(), {
    subscription: { endpoint, keys },
    settings: { language: "ja" },
  });
  const reloaded = createWebPush();
  await reloaded.setLanguage("ja");
  assert.equal(reloaded.getSnapshot().config?.enabled, true);
  assert.deepEqual(calls.splice(0), ["/api/push/config"]);
  await push.setLanguage("en");
  assert.deepEqual(saved.pop(), { language: "en" });
  fail = "/api/push/settings";
  await push.run({ kind: "waiting", checked: false });
  assert.equal(state().config?.settings.waiting, true);
  fail = "";
  await retry();
  await Promise.all([
    push.run({ kind: "done", checked: false }),
    push.run({ kind: "repeatedOutput", checked: true }),
  ]);
  assert.deepEqual(saved.splice(0), [
    { waiting: false },
    { done: false },
    { repeatedOutput: true },
  ]);
  const choices = {
    language: "en",
    waiting: false,
    done: false,
    repeatedOutput: true,
  };
  assert.deepEqual(state().config?.settings, choices);
  assert.deepEqual(server.settings, choices);

  await t.test(
    "出力の繰り返しの画面内表示に、起動時の設定・種別の変更・購読の停止と再開を反映する",
    async () => {
      const page = createWebPush();
      let visible = false;
      const stop = page.subscribe(() => {
        visible = page.notifyRepeatedOutput();
      });
      await page.setLanguage("en");
      assert.equal(visible, true);
      await page.run({ kind: "repeatedOutput", checked: false });
      assert.equal(visible, false);
      await page.run({ kind: "repeatedOutput", checked: true });
      assert.equal(visible, true);
      await page.run({ kind: "unsubscribe" });
      assert.equal(visible, false);
      await page.run({ kind: "subscribe" });
      assert.equal(visible, true);
      stop();
    },
  );

  notification.permission = "denied";
  await push.run({ kind: "check" });
  assert.equal(state().blocked, "denied");
  assert.equal(state().config, undefined);
  notification.permission = "granted";
  await push.run({ kind: "check" });
  assert.equal(state().config?.enabled, false);
  await push.run({ kind: "subscribe" });
  assert.equal(state().config?.enabled, true);
  calls.length = 0;
  fail = "/api/push/unsubscribe";
  const stopping = push.run({ kind: "unsubscribe" });
  assert.deepEqual(state().pending, ["unsubscribe"]);
  await stopping;
  assert.equal(state().config?.enabled, true);
  assert.deepEqual(calls.splice(0), [fail]);
  fail = "";
  await retry();
  assert.deepEqual(calls.splice(0), [
    "/api/push/unsubscribe",
    "browser:unsubscribe",
  ]);
  assert.deepEqual(saved.pop(), {});
  assert.equal(state().config?.enabled, false);
  assert.equal(notification.permission, "granted");
  await push.setLanguage("ja");
  assert.deepEqual(calls.splice(0), []);
  await push.run({ kind: "subscribe" });
  assert.deepEqual(server.settings, { ...choices, language: "ja" });

  async function withExistingSubscription(key: Uint8Array<ArrayBuffer>) {
    subscription.options.applicationServerKey = key.buffer;
    subscribed = true;
    server = { ...server, enabled: false, endpointHash: null };
    await push.run({ kind: "check" });
    calls.length = 0;
  }

  await t.test(
    "起動時に購読先が一致しても VAPID 公開鍵が異なる場合はオフと表示し、再設定できる",
    async () => {
      const oldKey = new Uint8Array(vapid);
      oldKey[1] ^= 1;
      subscription.options.applicationServerKey = oldKey.buffer;
      const restarted = createWebPush();
      await restarted.setLanguage("ja");
      assert.equal(restarted.getSnapshot().config?.enabled, false);
      assert.equal(await restarted.run({ kind: "subscribe" }), true);
      assert.equal(restarted.getSnapshot().config?.enabled, true);
    },
  );

  await t.test(
    "VAPID 公開鍵が変わったら古い購読を解除してから購読する",
    async () => {
      const oldKey = new Uint8Array(vapid);
      oldKey[oldKey.length - 1] ^= 1;
      await withExistingSubscription(oldKey);
      assert.equal(await push.run({ kind: "subscribe" }), true);
      assert.deepEqual(calls, [
        "browser:unsubscribe",
        "browser:subscribe",
        "/api/push/subscribe",
      ]);
    },
  );

  await t.test(
    "InvalidStateError のときは既存の購読を解除して一度だけ再試行する",
    async (t) => {
      await withExistingSubscription(new Uint8Array(vapid));
      t.mock.method(
        pushManager,
        "subscribe",
        async () => {
          calls.push("browser:subscribe");
          throw new DOMException("", "InvalidStateError");
        },
        { times: 1 },
      );
      assert.equal(await push.run({ kind: "subscribe" }), true);
      assert.deepEqual(calls, [
        "browser:subscribe",
        "browser:unsubscribe",
        "browser:subscribe",
        "/api/push/subscribe",
      ]);
    },
  );

  async function openTabs() {
    server = config;
    const a = createWebPush();
    const b = createWebPush();
    await Promise.all([a.setLanguage("en"), b.setLanguage("en")]);
    assert.deepEqual(a.getSnapshot().config, config);
    assert.deepEqual(b.getSnapshot().config, config);
    return [a, b] as const;
  }

  await t.test(
    "2 タブで別々の通知をオフにすると、各タブは変更した項目だけを送信しサーバー応答を反映する",
    async () => {
      const expected = { ...config.settings, waiting: false, done: false };
      for (const [first, second] of [
        ["waiting", "done"],
        ["done", "waiting"],
      ] as const) {
        const [a, b] = await openTabs();
        saved.length = 0;
        await Promise.all([
          a.run({ kind: first, checked: false }),
          b.run({ kind: second, checked: false }),
        ]);
        assert.deepEqual(saved, [{ [first]: false }, { [second]: false }]);
        assert.deepEqual(b.getSnapshot().config?.settings, expected);
        await Promise.all([a.run({ kind: "check" }), b.run({ kind: "check" })]);
        assert.deepEqual(a.getSnapshot().config?.settings, expected);
        assert.deepEqual(b.getSnapshot().config?.settings, expected);
      }
    },
  );

  await t.test(
    "別タブでの言語変更と再購読では、通知種別を上書きする項目を送信しない",
    async () => {
      const [a, b] = await openTabs();
      saved.length = 0;
      await a.run({ kind: "waiting", checked: false });
      await b.setLanguage("ja");
      assert.deepEqual(saved, [{ waiting: false }, { language: "ja" }]);
      const localized = { ...config.settings, language: "ja", waiting: false };
      assert.deepEqual(b.getSnapshot().config?.settings, localized);

      await b.run({ kind: "unsubscribe" });
      await a.run({ kind: "done", checked: false });
      const expected = { ...localized, done: false };
      assert.equal(await b.run({ kind: "subscribe" }), true);
      assert.deepEqual(b.getSnapshot().config?.settings, expected);
      assert.deepEqual(saved.pop(), {
        subscription: { endpoint, keys },
        settings: { language: "ja" },
      });
    },
  );
});
