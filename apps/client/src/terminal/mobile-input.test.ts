import assert from "node:assert/strict";
import test from "node:test";
import {
  batchInputHeight,
  resizeTerminalKeyboard,
  trackTerminalTouch,
} from "./mobile-input.ts";
import { TERMINAL_ACCESSORY_KEYS } from "./terminal-accessory-keys.ts";
import {
  getDefaultTerminalAccessoryLayout,
  getVisibleTerminalAccessoryKeys,
  normalizeTerminalAccessoryLayout,
  terminalAccessoryBandItems,
  terminalAccessoryEntries,
} from "./terminal-accessory-layout.ts";

const actions = [
  "action:inputMode",
  "action:widthMode",
  "action:paste",
  "action:snippets",
  "action:image",
];

test("キー帯の既定は名前を隠した5操作と従来の順のキー", () => {
  const layout = getDefaultTerminalAccessoryLayout();
  assert.equal(layout.showButtonNames, false);
  assert.deepEqual(layout.orderedIds, [
    ...actions,
    ...TERMINAL_ACCESSORY_KEYS.map((key) => key.id),
  ]);
  assert.deepEqual(layout.visibleIds, [
    ...actions,
    ...TERMINAL_ACCESSORY_KEYS.filter((key) => !key.defaultHidden).map(
      (key) => key.id,
    ),
  ]);
  assert.deepEqual(normalizeTerminalAccessoryLayout(undefined), layout);
  assert.deepEqual(normalizeTerminalAccessoryLayout(false), layout);
});

test("旧設定ではキーの順序・表示とボタン名の設定を保ち、先頭に5操作を表示する", () => {
  const saved = {
    orderedIds: ["enter", "custom-help", "escape", "home"],
    visibleIds: ["enter", "custom-help", "home"],
    customKeys: [
      { id: "custom-help", kind: "text", text: "/help", enter: true },
    ],
    swipeUp: { enter: "escape" },
  };
  const layout = normalizeTerminalAccessoryLayout({
    ...saved,
    showButtonNames: true,
  });
  assert.equal(layout.showButtonNames, true);
  assert.equal(normalizeTerminalAccessoryLayout(saved).showButtonNames, false);
  assert.deepEqual(
    layout.orderedIds.slice(0, actions.length + saved.orderedIds.length),
    [...actions, ...saved.orderedIds],
  );
  assert.deepEqual(layout.visibleIds, [...actions, ...saved.visibleIds]);
  assert.equal(layout.swipeUp.enter, "escape");
  assert.deepEqual(
    getVisibleTerminalAccessoryKeys(layout).map((key) => key.id),
    saved.visibleIds,
  );
});

test("操作とキーを混ぜた順序と非表示を復元し、操作はスワイプ先に含めない", () => {
  const saved = {
    orderedIds: ["escape", "action:image", "enter", "action:paste"],
    visibleIds: ["escape", "enter", "action:paste"],
    showButtonNames: true,
  };
  const layout = normalizeTerminalAccessoryLayout(saved);
  assert.equal(layout.showButtonNames, true);
  assert.deepEqual(layout.orderedIds.slice(0, 7), [
    ...saved.orderedIds,
    "action:inputMode",
    "action:widthMode",
    "action:snippets",
  ]);
  assert.deepEqual(
    terminalAccessoryBandItems(layout)
      .filter((entry) => entry.visible)
      .map((entry) => entry.id),
    saved.visibleIds,
  );
  assert.ok(
    terminalAccessoryEntries(layout).every(
      ({ key }) => !key.id.startsWith("action:"),
    ),
  );
  assert.deepEqual(normalizeTerminalAccessoryLayout(layout), layout);
});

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
