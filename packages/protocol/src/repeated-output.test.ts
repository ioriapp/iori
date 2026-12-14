import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateRepeatedOutput,
  type RepeatedOutputTracker,
} from "./repeated-output.ts";

const metadata = [
  "<ADDITIONAL_METADATA>",
  "The following context is provided automatically and may not be relevant to the request.",
  "</ADDITIONAL_METADATA>",
  "<USER_REQUEST>",
  "Continue working on the current task.",
  "</USER_REQUEST>",
];

function repeat(block: string[], times: number): string[] {
  return Array.from({ length: times }, () => block).flat();
}

function observe(
  prev: RepeatedOutputTracker | undefined,
  lines: string[],
  lastOutputAt: number,
) {
  return evaluateRepeatedOutput(prev, {
    lines,
    lastOutputAt,
    now: lastOutputAt + 1,
  });
}

test("6行の依頼が4回以上続き、次の観測でも同じ出力が進んだら一度だけ検知する", () => {
  const first = observe(undefined, [...repeat(metadata, 4), "❯", ""], 1_000);
  assert.equal(first.repeating, false);
  assert.equal(first.repeatingSince, undefined);
  const next = observe(
    first.tracker,
    [...repeat(metadata, 5), metadata[0]!],
    6_000,
  );
  assert.equal(next.repeating, true);
  assert.ok(next.repeatingSince !== undefined);
  const later = observe(
    next.tracker,
    [...repeat(metadata, 5), "›", "? for shortcuts"],
    11_000,
  );
  assert.equal(later.repeating, true);
  assert.equal(later.repeatingSince, next.repeatingSince);
});

test("Antigravity CLIの入力欄とステータスバーの上で繰り返す6行の依頼を検知する", () => {
  const footer = [
    "╭────────────────────────────────────────╮",
    "│ > Type your message                    │",
    "╰────────────────────────────────────────╯",
    "  ? for shortcuts",
    "  auto · Gemini 4 Neon · high",
  ];
  const first = observe(undefined, [...repeat(metadata, 4), ...footer], 1_000);
  const next = observe(
    first.tracker,
    [...repeat(metadata, 5), ...footer],
    6_000,
  );
  assert.equal(next.repeating, true);
  const progress = observe(
    next.tracker,
    [...repeat(metadata, 5), "Updated the project files.", ...footer],
    11_000,
  );
  assert.equal(progress.repeating, false);
});

test("同じ失敗の1行や短いブロックを何回繰り返しても検知しない", () => {
  for (const lines of [
    repeat(
      ["FAIL: connection test timed out while waiting for the next response"],
      10,
    ),
    repeat(["building the project", "running the unit tests"], 16),
  ]) {
    const first = observe(undefined, lines, 1_000);
    const next = observe(first.tracker, lines, 6_000);
    assert.equal(next.repeating, false);
  }
});

test("同じ画面でも出力が静止したら検知せず、検知済みなら解除する", () => {
  const lines = repeat([...metadata, ""], 4);
  const first = observe(undefined, lines, 1_000);
  const confirmed = observe(first.tracker, lines, 6_000);
  assert.equal(confirmed.repeating, true);
  for (const [prev, lastOutputAt] of [
    [first, 1_000],
    [confirmed, 6_000],
  ] as const) {
    const still = evaluateRepeatedOutput(prev.tracker, {
      lines,
      lastOutputAt,
      now: 11_000,
    });
    assert.equal(still.repeating, false);
    assert.equal(still.repeatingSince, undefined);
  }
});

test("次の観測で通常の出力に戻れば検知せず、検知後の進行でも解除する", () => {
  const lines = repeat(metadata, 4);
  const first = observe(undefined, lines, 1_000);
  const confirmed = observe(first.tracker, lines, 6_000);
  assert.equal(confirmed.repeating, true);
  for (const { tracker } of [first, confirmed]) {
    const progress = observe(
      tracker,
      [...lines, "Updated the project files."],
      11_000,
    );
    assert.equal(progress.repeating, false);
    assert.equal(progress.repeatingSince, undefined);
  }
});
