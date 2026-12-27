import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import webPush from "web-push";
import type {
  CliStatus,
  PushNotificationPayload,
  PushSubscription,
  TerminalSummary,
} from "@iori/protocol";
import { refreshRepeatedOutput } from "./handlers/devices.ts";
import type { HostServices } from "./handlers/context.ts";
import { PushNotifications } from "./push-notifications.ts";
import { HostStore } from "./store.ts";

const settings = { language: "ja", waiting: true, done: true } as const;
function subscription(device: string) {
  return {
    endpoint: `https://example.test/${device}`,
    keys: { p256dh: "test-key", auth: "test-auth" },
  };
}

function devices(t: TestContext, ...keys: string[]) {
  const store = new HostStore(":memory:");
  t.after(() => store.close());
  const host = {
    publicKey: "host",
    hostName: "Host",
    defaultHostName: "Host",
    os: "linux",
  };
  for (const clientPublicKey of keys) {
    const secret = randomBytes(32).toString("base64url");
    const operation = () => ({ clientPublicKey, operationId: randomUUID() });
    store.createInvite(operation(), host, [], secret, Date.now());
    const result = store.pair(
      operation(),
      host,
      [],
      clientPublicKey,
      secret,
      Date.now(),
    );
    assert.ok(result.response.ok);
  }
  return store;
}

test("出力の繰り返しをオンにしたデバイスが接続中かPushを購読中の間だけ監視する", (t) => {
  const store = devices(t, "pc", "phone");
  const sessionsByKey = new Map();
  let enabled: boolean | undefined;
  function monitoring() {
    refreshRepeatedOutput({
      store,
      sessionsByKey,
      terminalManager: {
        setRepeatedOutputEnabled(value: boolean) {
          enabled = value;
        },
      },
    } as HostServices);
    return enabled;
  }
  sessionsByKey.set("pc", new Set(["connection"]));
  const mobile = { ...settings, subscription: subscription("phone") };
  store.setPushNotificationSettings("phone", mobile);
  assert.equal(monitoring(), false);
  store.setPushNotificationSettings("pc", {
    ...settings,
    repeatedOutput: true,
  });
  assert.equal(monitoring(), true);
  sessionsByKey.delete("pc");
  assert.equal(monitoring(), false);
  const subscribed = { ...mobile, repeatedOutput: true };
  store.setPushNotificationSettings("phone", subscribed);
  assert.equal(monitoring(), true);
  store.removePushSubscription("phone", subscribed);
  assert.equal(monitoring(), false);
  sessionsByKey.set("pc", new Set(["connection"]));
  assert.equal(monitoring(), true);
  store.setPushNotificationSettings("pc", {
    ...settings,
    repeatedOutput: false,
  });
  assert.equal(monitoring(), false);
  store.setPushNotificationSettings("phone", subscribed);
  store.revoke({ clientPublicKey: "pc", operationId: randomUUID() }, "phone");
  assert.equal(monitoring(), false);
});

test("未接続で設定がオンのデバイスだけに繰り返しごとに一度通知し、承認待ちと完了も通知する", async (t) => {
  const store = devices(t, "phone", "connected", "off");
  for (const key of ["phone", "connected", "off"])
    store.setPushNotificationSettings(key, {
      ...settings,
      repeatedOutput: key !== "off",
      subscription: subscription(key),
    });
  const push = new PushNotifications(
    store,
    "host",
    (key) => key === "connected",
    async () => ({ folders: [] }),
  );
  t.after(() => push.close());
  const received: { endpoint: string; payload: PushNotificationPayload }[] = [];
  t.mock.method(
    webPush,
    "sendNotification",
    async ({ endpoint }: PushSubscription, data: string) => {
      received.push({ endpoint, payload: JSON.parse(data) });
    },
  );
  function notify(cliStatus: CliStatus) {
    const terminal: TerminalSummary = {
      id: "terminal",
      title: "private text",
      createdAt: 1,
      shell: "sh",
      cwd: "/project",
      cols: 80,
      rows: 24,
      lastDesktopSize: { cols: 80, rows: 24 },
      cli: { id: "agy", name: "Antigravity CLI" },
      cliStatus,
    };
    push.notify(terminal);
  }
  const active = { state: "active", since: 1 } as const;
  notify({ ...active, repeatingSince: 10 });
  notify({ ...active, repeatingSince: 10 });
  await nextTurn();
  notify({ ...active, repeatingSince: 10 });
  await nextTurn();
  assert.deepEqual(
    received.map((item) => item.endpoint),
    [subscription("phone").endpoint],
  );
  const repeated = received[0]!.payload;
  assert.equal(repeated.body, "CLIが同じ内容を繰り返し出力しています。");
  notify(active);
  notify({ ...active, repeatingSince: 20 });
  await nextTurn();
  notify({ state: "waiting", since: 30, waitingSince: 30 });
  await nextTurn();
  notify({ state: "done", since: 40 });
  await nextTurn();
  const phone = received.filter(
    (item) => item.endpoint === subscription("phone").endpoint,
  );
  assert.deepEqual(
    phone.map(({ payload }) => payload.title.split(" ").at(-1)),
    ["出力の繰り返し", "出力の繰り返し", "承認待ち", "完了"],
  );
  assert.notEqual(repeated.id, phone[2]!.payload.id);
});
