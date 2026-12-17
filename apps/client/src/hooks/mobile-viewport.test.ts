import assert from "node:assert/strict";
import test from "node:test";
import { isMobileViewport, usesShortScreen } from "./mobile-viewport.ts";

test("横向きのスマホでは Web と Android ともにモバイル表示を保つ", () => {
  for (const allowShortScreen of [
    usesShortScreen(true, "Mozilla/5.0 (iPhone)"),
    usesShortScreen(false, "Mozilla/5.0 (Linux; Android 14; wv)"),
  ]) {
    const landscape = { width: 844, height: 390, allowShortScreen };
    assert.equal(isMobileViewport(landscape), true);
    assert.equal(
      isMobileViewport({ ...landscape, previousWidth: 390, editing: true }),
      true,
    );
    assert.equal(isMobileViewport({ ...landscape, height: 500 }), false);
    const keyboard = { ...landscape, previousWidth: 844, editing: true };
    assert.equal(isMobileViewport({ ...keyboard, wasMobile: false }), false);
    assert.equal(isMobileViewport({ ...keyboard, wasMobile: true }), true);
    assert.equal(isMobileViewport({ ...keyboard, editing: false }), true);
  }
});

test("デスクトップアプリのウィンドウは高さだけでモバイル表示に切り替えない", () => {
  const allowShortScreen = usesShortScreen(
    false,
    "Mozilla/5.0 (Windows NT 10.0)",
  );
  assert.equal(
    isMobileViewport({ width: 800, height: 390, allowShortScreen }),
    false,
  );
  assert.equal(
    isMobileViewport({ width: 390, height: 844, allowShortScreen }),
    true,
  );
});
