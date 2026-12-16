import assert from "node:assert/strict";
import { test } from "node:test";
import {
  currentWebBrowserId,
  getWebSession,
  listWebBrowsers,
  watchWebInvitations,
  webInvitationCode,
} from "./web-session.ts";

test("ブラウザの招待コードはそのまま入力でき、リンクからは # 内のコードだけを取り出す", () => {
  const code = "a-B_c";
  assert.equal(webInvitationCode(code), code);
  assert.equal(
    webInvitationCode("https://web.example/?invite=other#lang=ja&invite=a-B_c"),
    code,
  );
});

test("登録済みのタブから招待コードだけを取り除き、登録とほかの URL 情報を保つ", async (t) => {
  const url = new URL("https://web.example/?view=main");
  Object.assign(globalThis, {
    window: new EventTarget(),
    location: url,
    history: {
      replaceState(_state: unknown, _name: string, next: string) {
        url.href = new URL(next, url).href;
      },
    },
  });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ authenticated: true, browserId: "original" }),
  );
  await getWebSession();
  const stop = watchWebInvitations();
  url.hash = "#invite=a-B_c&lang=ja";
  window.dispatchEvent(new Event("hashchange"));
  assert.equal(url.href, "https://web.example/?view=main#lang=ja");
  assert.equal(currentWebBrowserId(), "original");
  stop();
});

test("ブラウザ登録が失効したらモバイルの復帰先を消去する", async (t) => {
  const key = "iori.mobileWorkspaceRestore.v1";
  const items = new Map([[key, JSON.stringify({ v: 1, hostKey: "old" })]]);
  Object.assign(globalThis, {
    sessionStorage: { removeItem: (key: string) => items.delete(key) },
  });
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 401 }),
  );
  await assert.rejects(listWebBrowsers(), /401/);
  assert.equal(items.has(key), false);
});
