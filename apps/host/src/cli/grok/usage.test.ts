import assert from "node:assert/strict";
import { test } from "node:test";
import { readUsage } from "./usage.ts";

// Anonymized grok usage --json output.
const output = {
  status: "ok",
  plan: "Free",
  period: null,
  usedPercent: 12.34,
  resetsAt: "2026-01-01T00:00:00Z",
  payAsYouGo: { mode: "disabled" },
  partialFailure: null,
};
const now = Date.parse("2025-12-30T00:00:00Z");

test("Free usage reports the remaining weekly pool, without invented credits", () => {
  assert.deepEqual(readUsage(output, now), {
    windows: [
      {
        remaining: 100 - 12.34,
        minutes: 10080,
        resetsAt: Date.parse(output.resetsAt),
      },
    ],
  });
});
test("Explicit periods determine the allowance duration", () => {
  for (const [period, minutes] of [
    ["weekly", 10080],
    ["monthly", 31 * 1440],
    ["daily", 1440],
    ["hourly", 60],
    ["5H", 300],
    ["2d", 2880],
    [{ start: "2025-12-29T00:00:00Z", end: "2026-01-01T00:00:00Z" }, 4320],
  ] as const)
    assert.equal(
      readUsage({ ...output, period }, now)?.windows[0]?.minutes,
      minutes,
    );
  assert.deepEqual(
    readUsage({ ...output, period: "monthly", resetsAt: "invalid" }, now),
    {
      windows: [{ remaining: 100 - 12.34, minutes: 30 * 1440 }],
    },
  );
});
test("An unspecified period with a reset more than a week away is a legacy monthly pool", () => {
  assert.equal(
    readUsage({ ...output, resetsAt: "2026-03-31T00:00:00Z" }, now)?.windows[0]
      ?.minutes,
    31 * 1440,
  );
  assert.equal(
    readUsage({ ...output, resetsAt: "2026-01-06T00:00:00Z" }, now)?.windows[0]
      ?.minutes,
    10080,
  );
});
test("Invalid usage does not create an allowance", () => {
  for (const value of [
    { ...output, status: "error" },
    { ...output, usedPercent: -1 },
    { ...output, usedPercent: 101 },
    { ...output, usedPercent: NaN },
    { ...output, usedPercent: Infinity },
    { ...output, usedPercent: "12" },
    { ...output, period: "unknown" },
    { ...output, period: { start: "invalid", end: output.resetsAt } },
    { ...output, period: { start: output.resetsAt, end: output.resetsAt } },
    "not JSON",
    null,
    {},
  ])
    assert.equal(readUsage(value, now), undefined);
});
