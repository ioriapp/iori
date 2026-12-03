import assert from "node:assert/strict";
import test from "node:test";
import {
  overlayThumbMetrics,
  verticalWheelToHorizontalDelta,
} from "./horizontal-wheel.ts";

test("縦ホイールを水平スクロール量へ変換し、ctrlKey は無視する", () => {
  assert.equal(
    verticalWheelToHorizontalDelta(
      { deltaX: 0, deltaY: 120, deltaMode: 0 },
      400,
    ),
    120,
  );
  assert.equal(
    verticalWheelToHorizontalDelta(
      { deltaX: 0, deltaY: -80, deltaMode: 0 },
      400,
    ),
    -80,
  );
  assert.equal(
    verticalWheelToHorizontalDelta(
      { deltaX: 0, deltaY: 120, deltaMode: 0, ctrlKey: true },
      400,
    ),
    0,
  );
});

test("横ホイール優先・斜め入力では横成分が大きい・同等のときに 0 を返す", () => {
  assert.equal(
    verticalWheelToHorizontalDelta(
      { deltaX: 40, deltaY: 0, deltaMode: 0 },
      400,
    ),
    0,
  );
  assert.equal(
    verticalWheelToHorizontalDelta(
      { deltaX: 50, deltaY: 50, deltaMode: 0 },
      400,
    ),
    0,
  );
  assert.equal(
    verticalWheelToHorizontalDelta(
      { deltaX: -60, deltaY: 30, deltaMode: 0 },
      400,
    ),
    0,
  );
  assert.equal(
    verticalWheelToHorizontalDelta(
      { deltaX: 15, deltaY: 60, deltaMode: 0 },
      400,
    ),
    60,
  );
});

test("deltaMode に応じて pixel / line / page の倍率を掛ける", () => {
  assert.equal(
    verticalWheelToHorizontalDelta({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 400),
    72,
  );
  assert.equal(
    verticalWheelToHorizontalDelta({ deltaX: 0, deltaY: 2, deltaMode: 2 }, 320),
    640,
  );
  assert.equal(
    verticalWheelToHorizontalDelta({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 0),
    1,
  );
});

test("はみ出しが無いときは null を返す", () => {
  assert.equal(overlayThumbMetrics(0, 300, 300), null);
  assert.equal(overlayThumbMetrics(0, 300, 301), null);
  assert.equal(overlayThumbMetrics(0, 0, 300), null);
});

test("つまみの幅・最小幅クランプと先頭・中間・末尾の位置を計算する", () => {
  assert.deepEqual(overlayThumbMetrics(0, 200, 400), { left: 0, width: 100 });
  assert.deepEqual(overlayThumbMetrics(100, 200, 400), {
    left: 50,
    width: 100,
  });
  assert.deepEqual(overlayThumbMetrics(200, 200, 400), {
    left: 100,
    width: 100,
  });
  // Over-scroll / negative scroll clamping
  assert.deepEqual(overlayThumbMetrics(-20, 200, 400), {
    left: 0,
    width: 100,
  });
  assert.deepEqual(overlayThumbMetrics(999, 200, 400), {
    left: 100,
    width: 100,
  });
  // Minimum thumb width clamp (200 * 200 / 10000 = 4 -> 24)
  assert.deepEqual(overlayThumbMetrics(4900, 200, 10000), {
    left: 88,
    width: 24,
  });
  // Client narrower than minThumbWidth clamps to clientWidth
  assert.deepEqual(overlayThumbMetrics(10, 16, 100), {
    left: 0,
    width: 16,
  });
});
