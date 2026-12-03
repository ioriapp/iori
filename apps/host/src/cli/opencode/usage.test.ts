import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { usageAppliesToModel } from "@iori/protocol";
import { readUsage } from "./usage.ts";

// OpenCode v2.3.0, `opencode api experimental.usage.limits --standalone`.
const output = JSON.parse(
  readFileSync(new URL("./usage.fixture.json", import.meta.url), "utf8"),
);

function monthlyPercent(resetsAt: unknown, percent = 50) {
  return readUsage({
    data: {
      go: {
        monthly: {
          percent,
          ...(resetsAt === undefined ? {} : { resetsAt }),
        },
      },
    },
  });
}

function monthlyMinutes(resetsAt: unknown) {
  return monthlyPercent(resetsAt)?.windows[0]?.minutes;
}

test("OpenCode Go's real windows become 5h, 7d and one calendar month", () => {
  const usage = readUsage(output)!;
  assert.deepEqual(usage.windows, [
    {
      name: "OpenCode Go",
      modelPatterns: ["opencode-go/*"],
      minutes: 300,
      remaining: 96,
      resetsAt: 1796272050000,
    },
    {
      name: "OpenCode Go",
      modelPatterns: ["opencode-go/*"],
      minutes: 10080,
      remaining: 99,
      resetsAt: 1796601600000,
    },
    {
      name: "OpenCode Go",
      modelPatterns: ["opencode-go/*"],
      minutes: 31 * 1440,
      remaining: 100,
      resetsAt: 1798930774000,
    },
  ]);
});

test("OpenCode Go's windows apply only to opencode-go models", () => {
  const window = readUsage(output)!.windows[0]!;
  assert.equal(
    usageAppliesToModel(window, "opencode-go/deepseek-v4.1-flash"),
    true,
  );
  assert.equal(
    usageAppliesToModel(window, "opencode/deepseek-v4.1-flash"),
    false,
  );
  assert.equal(usageAppliesToModel(window, "opencode/claude-opus-5-5"), false);
});

test("OpenCode Go's monthly allowance follows the calendar month before the reset", () => {
  // 31-day previous month: January reset follows December.
  assert.equal(monthlyMinutes(Date.UTC(2027, 0, 15)), 31 * 1440);
  // 30-day previous month: May reset follows April.
  assert.equal(monthlyMinutes(Date.UTC(2027, 4, 15)), 30 * 1440);
  // A non-leap February is 28 days.
  assert.equal(monthlyMinutes(Date.UTC(2027, 2, 15)), 28 * 1440);
  // A leap February is 29 days.
  assert.equal(monthlyMinutes(Date.UTC(2028, 2, 15)), 29 * 1440);
  // March 31 clamps to the previous month's last day.
  assert.equal(monthlyMinutes(Date.UTC(2027, 2, 31)), 31 * 1440);
  assert.equal(monthlyMinutes(Date.UTC(2028, 2, 31)), 31 * 1440);
  // Without a usable reset time the allowance falls back to 30 days.
  assert.equal(monthlyPercent(undefined)?.windows[0]?.minutes, 30 * 1440);
});

test("OpenCode's malformed payloads yield no usage", () => {
  assert.equal(readUsage(undefined), undefined);
  assert.equal(readUsage({}), undefined);
  assert.equal(readUsage({ data: null }), undefined);
  assert.equal(readUsage({ data: [] }), undefined);
  assert.equal(readUsage({ data: {} }), undefined);
  assert.equal(readUsage({ data: { go: null } }), undefined);
  assert.equal(readUsage({ data: { go: "monthly" } }), undefined);
  assert.equal(readUsage({ data: { go: [] } }), undefined);
  assert.equal(
    readUsage({
      data: {
        go: {
          rolling: { percent: -1 },
          weekly: { percent: 101 },
          monthly: { percent: "4" },
        },
      },
    }),
    undefined,
  );
});

test("OpenCode's invalid reset times are dropped but the window remains", () => {
  for (const resetsAt of [0, -1, "not a date", Number.POSITIVE_INFINITY]) {
    assert.deepEqual(
      readUsage({ data: { go: { weekly: { percent: 25, resetsAt } } } })
        ?.windows,
      [
        {
          name: "OpenCode Go",
          modelPatterns: ["opencode-go/*"],
          minutes: 10080,
          remaining: 75,
        },
      ],
      String(resetsAt),
    );
  }
});
