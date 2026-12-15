import assert from "node:assert/strict";
import { test } from "node:test";
import { webInvitationCode } from "./web-session.ts";

test("ブラウザーの招待コードはそのまま入力でき、リンクからは # 内のコードだけを取り出す", () => {
  const code = "a-B_c";
  assert.equal(webInvitationCode(code), code);
  assert.equal(
    webInvitationCode("https://web.example/?invite=other#lang=ja&invite=a-B_c"),
    code,
  );
});
