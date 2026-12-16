import assert from "node:assert/strict";
import test from "node:test";
import {
  batchInputHeight,
  resizeTerminalKeyboard,
  trackTerminalTouch,
} from "./mobile-input.ts";

const viewport = {
  width: 360,
  height: 800,
  orientation: 0,
  scale: 1,
  focused: true,
  composing: false,
  web: true,
};

test("Web の Terminal で入力中に画面が縮み、キーボードを閉じて元の高さに戻るとフォーカスを外す", () => {
  const initial = resizeTerminalKeyboard(undefined, viewport);
  const opening = resizeTerminalKeyboard(initial, { ...viewport, height: 710 });
  const open = resizeTerminalKeyboard(opening, { ...viewport, height: 510 });
  const closing = resizeTerminalKeyboard(open, { ...viewport, height: 690 });
  const closed = resizeTerminalKeyboard(closing, viewport);
  assert.equal(open?.blur, false);
  assert.equal(closing?.blur, false);
  assert.equal(closed?.blur, true);
  assert.equal(resizeTerminalKeyboard(closed, viewport)?.blur, false);
});

const small = { ...viewport, height: 510 };
for (const [reason, changes] of [
  ["初回表示後の高さの増加", [{ ...viewport, height: 870 }]],
  ["アドレスバーの開閉", [{ ...viewport, height: 740 }, viewport]],
  [
    "入力欄にフォーカスがない間の縮小",
    [{ ...small, focused: false }, viewport],
  ],
  ["ピンチズーム", [{ ...small, scale: 1.5 }, viewport]],
  ["画面の回転", [small, { ...viewport, orientation: 180 }]],
  ["変換中の高さの復帰", [small, { ...viewport, composing: true }, viewport]],
] as const) {
  test(`${reason}で Web の Terminal のフォーカスを外さない`, () => {
    let state = resizeTerminalKeyboard(undefined, viewport);
    for (const change of changes) {
      state = resizeTerminalKeyboard(state, change);
      assert.ok(!state?.blur);
    }
  });
}

test("短いスワイプや始点近くに戻すスワイプで Terminal のタップを実行せず、静止タップは許可する", () => {
  const point = (distance: number) => ({
    clientX: 120,
    clientY: 300 - distance,
  });
  const start = trackTerminalTouch(undefined, point(0));
  assert.equal(trackTerminalTouch(start, point(0)).swiped, false);
  assert.equal(trackTerminalTouch(start, point(24)).swiped, true);
  const moved = trackTerminalTouch(start, point(75));
  assert.equal(trackTerminalTouch(moved, point(24)).swiped, true);
  assert.equal(trackTerminalTouch(moved, point(0)).swiped, true);
});

test("まとめて入力は文字サイズに合わせて 5 行まで伸び、長い下書きでも出力を押し出さない", () => {
  // scrollHeight includes vertical padding but excludes the border.
  assert.equal(batchInputHeight(76, 20, 16, 2), 78);
  assert.equal(batchInputHeight(116, 20, 16, 2), 118);
  assert.equal(batchInputHeight(416, 20, 16, 2), 118);
  assert.equal(batchInputHeight(624, 30, 24, 2), 176);
});
