import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { getWebSession, mobileWorkspaceSessionKey } from "./web-session.ts";
import { webNotifications } from "./web-push.ts";

const target = {
  hostKey: "ab".repeat(32),
  terminalId: "e6e3a59a-1f09-43a4-aaed-72688ae4c4f8",
};
const saved = {
  v: 1,
  hostKey: target.hostKey,
  workspacePath: "/repo",
  folderPath: "/repo",
  worktreePath: "/repo",
  activeTabId: "files",
};
const storage = new Map<string, string>();
Object.assign(globalThis, {
  __IORI_WEB_BUILD__: true,
  window: new EventTarget(),
  document: new EventTarget(),
  location: new URL("https://web.example/"),
  sessionStorage: {
    getItem: (key: string) => storage.get(key),
    removeItem: (key: string) => storage.delete(key),
  },
});
registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "#native-platform"
        ? new URL("./native-platform-web.ts", import.meta.url).href
        : specifier,
      context,
    );
  },
});
const { readMobileWorkspaceSession } =
  await import("./hooks/use-mobile-workspace.ts");

test("通知先の消滅や取得失敗でホームの保留を解除する", async () => {
  for (const result of [
    async () => {},
    async () => {
      throw new Error("offline");
    },
  ]) {
    webNotifications.queue(target);
    assert.equal(webNotifications.pending(), true);
    await webNotifications.open(webNotifications.take()[0]!, result);
    assert.equal(webNotifications.pending(), false);
  }
});

test("通常の再読み込みでは v1 の復帰先を使い、別のブラウザ登録の復帰先は使わない", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ authenticated: true, browserId: "new" }),
  );
  await getWebSession();
  storage.set(mobileWorkspaceSessionKey, JSON.stringify(saved));
  assert.equal(readMobileWorkspaceSession()?.activeTabId, "files");
  storage.set(
    mobileWorkspaceSessionKey,
    JSON.stringify({ ...saved, browserId: "old" }),
  );
  assert.equal(readMobileWorkspaceSession(), undefined);
});
