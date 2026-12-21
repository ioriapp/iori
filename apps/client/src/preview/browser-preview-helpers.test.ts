import assert from "node:assert/strict";
import test from "node:test";
import {
  compactPreviewAddress,
  previewErrorMessage,
  previewLayout,
  previewPoint,
  previewTextInput,
} from "./browser-preview-helpers.ts";
import { defaultBrowserPreviewStrings } from "./types.ts";

test("縮小したデスクトップと縦長のページで余白を除き、ページ外を端に収める", () => {
  const frame = { width: 1280, height: 800 };
  const area = { width: 400, height: 600 };
  const scroll = { x: 0, y: 0 };
  const layout = previewLayout(area, frame, 1);
  assert.deepEqual(previewPoint({ x: 200, y: 300 }, layout, frame, scroll), {
    x: 640,
    y: 400,
  });
  assert.deepEqual(previewPoint({ x: 401, y: 100 }, layout, frame, scroll), {
    x: 1279,
    y: 0,
  });
  const portrait = { width: 390, height: 844 };
  assert.deepEqual(
    previewPoint(
      { x: 402.5, y: 211 },
      previewLayout({ width: 1000, height: 422 }, portrait, 1),
      portrait,
      scroll,
    ),
    { x: 0, y: 422 },
  );
});

test("ピンチ拡大したページでスクロールと余白を同時に換算する", () => {
  const frame = { width: 1280, height: 800 };
  const layout = previewLayout({ width: 400, height: 600 }, frame, 2);
  assert.deepEqual(
    previewPoint({ x: 50, y: 300 }, layout, frame, { x: 150, y: 0 }),
    { x: 320, y: 400 },
  );
});

test("非編集中はポートとパスを残してクエリとフラグメントを隠す", () => {
  assert.equal(
    compactPreviewAddress("https://[::1]:8080/app%3F?token=123#order"),
    "https://[::1]:8080/app%3F",
  );
  assert.equal(
    compactPreviewAddress("http://localhost:5173/#id"),
    "http://localhost:5173/",
  );
});

test("Webプレビューのエラーは内部コードや詳細を表示せず、日英で原因を伝える", () => {
  const ja = defaultBrowserPreviewStrings("ja");
  const en = defaultBrowserPreviewStrings("en");
  for (const [code, japanese, english] of [
    ["session_limit", "上限", "Too many"],
    ["launch_failed", "起動", "start"],
    ["uninstalling", "アンインストール中", "Uninstalling"],
    ["installing", "インストール中", "Installing"],
    ["not_installed", "未インストール", "Not installed"],
    ["invalid_url", "URL", "URL"],
    ["session_expired", "終了", "ended"],
    ["unauthorized", "権限", "permission"],
    ["missing_libraries", "共有ライブラリ", "libraries"],
    ["sandbox_unavailable", "サンドボックス", "sandbox"],
    ["browser_blocked", "ブロック", "blocked"],
    ["download_failed", "ダウンロード", "download"],
    ["disk_full", "空き容量", "disk space"],
    ["verification_failed", "検証", "verify"],
    ["unsupported_platform", "インストールできません", "can’t be installed"],
  ] as const) {
    for (const [strings, expected] of [
      [ja, japanese],
      [en, english],
    ] as const) {
      const message = previewErrorMessage(strings, code);
      assert.ok(message.includes(expected), code);
      assert.ok(!message.includes(code), code);
    }
  }
  assert.equal(previewErrorMessage(ja, "browser_exited"), ja.failed);
  assert.equal(previewErrorMessage(en, "toString"), en.failed);
});

test("IME の変換中と確定直後の input を抑止し、次の同じ文字は送る", () => {
  const start = previewTextInput({ composing: false }, "compositionstart", "");
  const draft = previewTextInput(start.state, "input", "りょうしゅうしょ");
  assert.equal(draft.insert, undefined);
  const end = previewTextInput(draft.state, "compositionend", "領収書");
  assert.equal(end.insert, "領収書");
  const echo = previewTextInput(end.state, "input", "領収書");
  assert.equal(echo.insert, undefined);
  assert.equal(
    previewTextInput(echo.state, "input", "領収書").insert,
    "領収書",
  );
  const again = previewTextInput(end.state, "compositionstart", "");
  assert.equal(
    previewTextInput(again.state, "compositionend", "領収書").insert,
    "領収書",
  );
  assert.equal(
    previewTextInput(again.state, "compositionend", "").insert,
    undefined,
  );
});
