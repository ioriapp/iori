import assert from "node:assert/strict";
import test from "node:test";
import {
  UserInputGuard,
  isApprovalAnswer,
  isUserKey,
  isInterruptKey,
} from "./user-input-guard.ts";

const screen = {
  cursorX: 2,
  cursorY: 1,
  showCursor: true,
  visibleLines: ["", "> "],
};

test("入力は時間で解除せず、最後の Enter で解除する", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const guard = new UserInputGuard();
  guard.input("draft", screen);
  t.mock.timers.runAll();
  assert.ok(guard.userTyping);
  guard.input("\rnext");
  assert.ok(guard.userTyping);
  guard.input("\r");
  assert.ok(!guard.userTyping);
});

test("空欄で Esc・Shift+Tab・移動キー・制御キーを押しても入力中にならない", () => {
  const guard = new UserInputGuard();
  for (const key of [
    "\x1b",
    "\x1b[27u",
    "\x1b[Z",
    "\x1b[A",
    "\x1bOD",
    "\x1b[H",
    "\x1b[F",
    "\x1b[5~",
    "\x1b[6~",
    "\x1bOP",
    "\x1b[15~",
    "\x14",
    "\x03",
    "\x0c",
  ]) {
    guard.input(key, screen);
    assert.equal(guard.userTyping, false, JSON.stringify(key));
  }
});

test("/model のメニューを Esc で閉じて空欄に戻ると保留を解除する", () => {
  const guard = new UserInputGuard();
  guard.input("/model", screen);
  guard.input("\r");
  assert.ok(
    guard.input("\x1b", { ...screen, visibleLines: ["", "Select model"] }),
  );
  guard.screenSettled(screen);
  assert.equal(guard.userTyping, false);
  assert.equal(guard.blocksDelivery, false);
});

test("応答の中断で Esc が下書きを復元すると報告を保留する", () => {
  const guard = new UserInputGuard();
  guard.input("draft", screen);
  guard.input("\r");
  assert.ok(
    guard.input("\x1b", { ...screen, visibleLines: ["Working", "> "] }),
  );
  guard.screenSettled({ ...screen, visibleLines: ["", "> draft"] });
  assert.ok(guard.userTyping);
  assert.ok(guard.blocksDelivery);
});

test("kitty の Ctrl+C と Esc は消去後に空欄へ戻ったかを確認する", () => {
  for (const key of ["\x1b[99;5u", "\x1b[99;5:1u", "\x1b[27u", "\x1b[27;1u"]) {
    const guard = new UserInputGuard();
    guard.input("原稿", screen);
    assert.ok(guard.input(key), JSON.stringify(key));
    guard.screenSettled(screen);
    assert.equal(guard.userTyping, false);
  }
});

test("kitty の改行は下書きに残し、Enter で解除する", () => {
  const guard = new UserInputGuard();
  assert.equal(guard.input("\x1b[13;2u", screen), false);
  assert.ok(guard.userTyping);
  guard.input("\x1b[13u");
  assert.ok(!guard.userTyping);
});

test("kitty のキーを離しても入力や全消去確認に影響しない", () => {
  const release = "\x1b[99;5:3u";
  assert.equal(isUserKey(release), false);
  assert.equal(isUserKey(release + "\x1b[1;1:3A"), false);
  const guard = new UserInputGuard();
  guard.input("draft", screen);
  assert.ok(guard.input("\x1b[99;5u" + release));
  const generation = guard.generation;
  guard.input(release);
  assert.equal(guard.generation, generation);
});

test("承認の p と Shift+Tab を回答として扱い、矢印と Tab は移動として扱う", () => {
  for (const key of [
    "p",
    "\x1b[Z",
    "\x1b[9;2u",
    "\x1b[9;66:1u",
    "\x1b[9;130:2u",
  ])
    assert.equal(isApprovalAnswer(key), true, JSON.stringify(key));
  for (const key of ["\x1b[A", "\t", "\x1b[9u", "\x1b[9;2:3u"])
    assert.equal(isApprovalAnswer(key), false, JSON.stringify(key));
});

test("NumLock と CapsLock が有効でも kitty の Ctrl+C と Esc で中断する", () => {
  assert.ok(isInterruptKey("\x1b[99;133u"));
  assert.ok(isInterruptKey("\x1b[27;65u"));
  assert.equal(isInterruptKey("\x1b[99;133:3u"), false);
});

test("kitty の Ctrl+U・Ctrl+W と Alt+Backspace でも全消去を確認する", () => {
  for (const key of ["\x1b[117;5u", "\x1b[119;5u", "\x1b\x7f"]) {
    const guard = new UserInputGuard();
    guard.input("draft", screen);
    assert.ok(guard.input(key), JSON.stringify(key));
    guard.screenSettled(screen);
    assert.equal(guard.userTyping, false);
  }
});

test("Alt+p で画面が変わらなければ入力中にしない", () => {
  const guard = new UserInputGuard();
  const check = guard.input("\x1bp", screen);
  assert.equal(guard.userTyping, false);
  assert.ok(check);
  assert.ok(guard.blocksDelivery);
  guard.screenSettled(screen);
  assert.ok(!guard.blocksDelivery);
  assert.equal(guard.userTyping, false);
});

test("履歴・補完・貼り戻しは画面が変わったら保護し、元の空欄で解除する", () => {
  for (const key of ["\x1b[A", "\t", "\x19"]) {
    const guard = new UserInputGuard();
    assert.ok(guard.input(key, screen));
    guard.screenSettled({ ...screen, visibleLines: ["", "> previous"] });
    assert.ok(guard.userTyping);
    assert.ok(guard.input("\x15"));
    guard.screenSettled(screen);
    assert.equal(guard.userTyping, false);
  }
});

test("非文字キーで一時的にカーソルや隣の行が変わっても空欄への再描画で解除する", () => {
  for (const changed of [
    { ...screen, showCursor: false },
    { ...screen, visibleLines: ["Working", "> "] },
  ]) {
    const guard = new UserInputGuard();
    guard.input("\x7f", screen);
    guard.screenSettled(changed);
    assert.ok(guard.blocksDelivery);
    guard.screenSettled(screen, "redraw");
    assert.ok(!guard.blocksDelivery);
  }
});

test("再描画だけでは履歴・応答中の文字入力・貼り付けを解除しない", () => {
  const guard = new UserInputGuard();
  guard.input("request\r", screen);
  guard.input("\x1b[A", screen);
  const history = { ...screen, visibleLines: ["", "> previous"] };
  guard.screenSettled(history);
  guard.screenSettled(history, "redraw");
  assert.ok(guard.blocksDelivery);
  for (const input of ["draft", "\x1b[200~draft\x1b[201~"]) {
    const editing = new UserInputGuard();
    editing.input("request\r", screen);
    editing.input("\x7f", screen);
    editing.screenSettled({ ...screen, showCursor: false });
    editing.input(input);
    editing.confirmed();
    editing.screenSettled(screen, "redraw");
    assert.ok(editing.blocksDelivery);
  }
});

test("履歴を呼び出す前の画面がないときは再描画でも保留を解除しない", () => {
  const guard = new UserInputGuard();
  guard.input("\x1b[A");
  guard.screenSettled({ ...screen, visibleLines: ["", "> previous"] });
  guard.screenSettled(screen, "redraw");
  assert.ok(guard.blocksDelivery);
});

test("ブラケットペーストの区切りが分割されても内部の改行で送信しない", () => {
  const guard = new UserInputGuard();
  for (const part of ["\x1b[20", "0~a", "\r", "\n", "b\x1b", "[201~"]) {
    guard.input(part, screen);
    assert.ok(guard.userTyping);
  }
  guard.input("\r");
  assert.ok(!guard.userTyping);
});

test("スクロール・フォーカス・マウス・端末の応答はキー入力に含めない", () => {
  assert.equal(isUserKey("\x1b[A", "scroll"), false);
  for (const data of [
    "\x1b[I",
    "\x1b[<0;10;5M",
    "\x1b[?1;2c",
    "\x1b[12;20R",
    "\x1b[0n",
  ])
    assert.equal(isUserKey(data), false);
});

test("行数が変わっても Backspace で空欄へ戻れば解除し、桁数変更で比較を無効にする", () => {
  const guard = new UserInputGuard();
  guard.input("x", screen);
  assert.ok(guard.input("\x7f"));
  guard.screenSettled({ ...screen, visibleLines: ["", "> x"] });
  assert.ok(guard.userTyping);
  guard.screenSettled({
    ...screen,
    cursorY: 2,
    visibleLines: ["history", "", "> ", ""],
  });
  assert.ok(!guard.userTyping);
  guard.input("x", screen);
  guard.resized();
  guard.input("\x7f");
  guard.screenSettled(screen);
  assert.ok(guard.userTyping);
});
