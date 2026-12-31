import assert from "node:assert/strict";
import { test } from "node:test";
import {
  currentWebBrowserId,
  getWebSession,
  listWebBrowsers,
  readWebInvitation,
  removeWebInvitation,
  watchWebInvitations,
  webInvitationCode,
} from "./web-session.ts";

test("ブラウザの招待は同じ接続先のリンクとコードを受け付け、別のWebUIとHostの招待を区別する", () => {
  const code = "a-B_c";
  const origin = "https://web.example";
  assert.equal(webInvitationCode(code, origin), code);
  assert.equal(webInvitationCode(origin + "/#invite=" + code, origin), code);
  for (const other of [
    "https://other.example",
    origin + ":8443",
    "http://web.example",
  ]) {
    assert.deepEqual(webInvitationCode(other + "/#invite=" + code, origin), {
      error: "other_origin",
    });
  }
  for (const input of [
    "iori://pair/" + code,
    "https://",
    origin + "/#invite=",
  ]) {
    assert.deepEqual(webInvitationCode(input, origin), { error: "invalid" });
  }
  assert.equal(
    webInvitationCode("https://web.example/?invite=other#lang=ja&invite=a-B_c"),
    code,
  );
});

function setupInvitationTab() {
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
  return url;
}

test("未登録のタブでは招待コードを読み取っても URL に残し、使用後は招待だけを取り除く", () => {
  const url = setupInvitationTab();
  url.hash = "#invite=a-B_c&lang=ja";
  const stop = watchWebInvitations(false);
  assert.equal(readWebInvitation(), "a-B_c");
  assert.equal(url.href, "https://web.example/?view=main#invite=a-B_c&lang=ja");
  removeWebInvitation();
  assert.equal(url.href, "https://web.example/?view=main#lang=ja");
  stop();
});

test("登録済みのタブから招待コードだけを取り除き、登録とほかの URL 情報を保つ", async (t) => {
  const url = setupInvitationTab();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ authenticated: true, browserId: "original" }),
  );
  await getWebSession();
  const stop = watchWebInvitations(true);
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
