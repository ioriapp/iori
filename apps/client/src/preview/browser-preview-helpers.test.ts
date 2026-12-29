import assert from "node:assert/strict";
import test from "node:test";
import type { TerminalSummary } from "@iori/protocol";
import { translator } from "../i18n.ts";
import {
  compactPreviewAddress,
  previewErrorMessage,
  previewLayout,
  stepPreviewZoom,
  previewActionLabels,
  previewAgents,
  previewTimeLeft,
  sharedTouch,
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

test("共有の残り時間は分未満を切り上げ、期限後は負にしない", () => {
  const end = Date.UTC(2026, 0, 1, 12, 15);
  assert.equal(
    previewTimeLeft(end, end - 899999, translator("en")),
    "15m left",
  );
  assert.equal(
    previewTimeLeft(end, end - 840000, translator("ja")),
    "残り14分",
  );
  assert.equal(previewTimeLeft(end, end + 1, translator("ja")), "残り0分");
});

test("共有中の操作と確認を日英のラベルで区別する", () => {
  assert.equal(translator("ja")(previewActionLabels.inspect), "画面確認");
  assert.equal(translator("ja")(previewActionLabels.fill), "入力");
  assert.equal(translator("en")(previewActionLabels.press), "Key input");
  assert.equal(translator("ja")(previewActionLabels.viewport), "表示幅");
});

test("共有先は Host 内で起動した worktree が一致する稼働中の CLI に限る", () => {
  const size = { cols: 80, rows: 24 };
  const agent: TerminalSummary = {
    id: "agent",
    createdAt: 1,
    shell: "bash",
    title: "Codex",
    cwd: "/project/src",
    worktreePath: "/project",
    ...size,
    lastDesktopSize: size,
    cli: { id: "codex", name: "Codex" },
    state: "running",
  };
  const terminals: TerminalSummary[] = [
    agent,
    { ...agent, id: "other", worktreePath: "/other", cwd: "/project" },
    { ...agent, id: "shell", cli: undefined },
    { ...agent, id: "resume", cliResumePending: true },
    { ...agent, id: "ended", state: "exited" },
    { ...agent, id: "child", teamChild: "developer" },
  ];
  assert.deepEqual(
    previewAgents(terminals, "/project").map((item) => item.id),
    ["agent", "child"],
  );
});

test("共有中のピンチは最初の指を保留し、片方の指を離した後もページの操作にしない", () => {
  const start = sharedTouch(undefined, "down", 1);
  assert.equal(start.takeover, false);
  const pinch = sharedTouch(start.gesture, "down", 2);
  assert.equal(pinch.takeover, false);
  const zoom = sharedTouch(pinch.gesture, "move", 2);
  assert.equal(zoom.takeover, false);
  const release = sharedTouch(zoom.gesture, "up", 2);
  assert.equal(release.takeover, false);
  const move = sharedTouch(release.gesture, "move", 1);
  assert.equal(move.takeover, false);
  assert.deepEqual(sharedTouch(move.gesture, "up", 1), {
    gesture: undefined,
    takeover: false,
  });
});

test("共有中の単指タップとドラッグは一度だけ割り込み、キャンセルは無視する", () => {
  const start = sharedTouch(undefined, "down", 1);
  assert.deepEqual(sharedTouch(start.gesture, "up", 1), {
    gesture: undefined,
    takeover: true,
  });
  assert.deepEqual(sharedTouch(start.gesture, "cancel", 1), {
    gesture: undefined,
    takeover: false,
  });
  const drag = sharedTouch(start.gesture, "move", 1);
  assert.equal(drag.takeover, true);
  const more = sharedTouch(drag.gesture, "move", 1);
  assert.equal(more.takeover, false);
  assert.deepEqual(sharedTouch(more.gesture, "up", 1), {
    gesture: undefined,
    takeover: false,
  });
});

test("共有中に拡大した画面を1本指で移動しても共有を維持し、タップで停止する", () => {
  const zoom = 2;
  const start = sharedTouch(undefined, "down", 1, zoom);
  const drag = sharedTouch(start.gesture, "move", 1, zoom);
  assert.deepEqual(drag, { gesture: "pan", takeover: false });
  assert.deepEqual(sharedTouch(drag.gesture, "up", 1, zoom), {
    gesture: undefined,
    takeover: false,
  });
  assert.deepEqual(sharedTouch(start.gesture, "up", 1, zoom), {
    gesture: undefined,
    takeover: true,
  });
});

test("ピンチで途中の倍率にした後も拡大・縮小は隣の倍率に移る", () => {
  assert.equal(stepPreviewZoom(1.18, true), 1.25);
  assert.equal(stepPreviewZoom(1.18, false), 1);
  assert.equal(stepPreviewZoom(1.5, true), 2);
  assert.equal(stepPreviewZoom(0.75, false), 0.5);
});
