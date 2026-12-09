import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readUsage } from "./usage.ts";

const output = JSON.parse(
  readFileSync(new URL("./usage.fixture.json", import.meta.url), "utf8"),
);

test("Codex reads windows, credit balance and the earliest available reset expiration", () => {
  assert.deepEqual(readUsage(output), {
    windows: [
      { remaining: 80, minutes: 300, resetsAt: 1800000000000 },
      { remaining: 55, minutes: 10080 },
    ],
    credits: { unit: "credits", remaining: 12.5 },
    bankedResets: { availableCount: 2, nextExpiresAt: 1800050000000 },
  });
});

test("Codex partial notifications preserve credits and banked resets, full reads do not", () => {
  const previous = readUsage(output)!;
  const update = {
    rateLimits: {
      primary: { usedPercent: 35, windowDurationMins: 300 },
      credits: null,
    },
  };
  assert.deepEqual(readUsage(update, previous, true), {
    windows: [{ remaining: 65, minutes: 300 }],
    credits: previous.credits,
    bankedResets: previous.bankedResets,
  });
  assert.deepEqual(readUsage({ rateLimits: {} }, previous, true), {
    windows: previous.windows,
    credits: previous.credits,
    bankedResets: previous.bankedResets,
  });
  assert.deepEqual(readUsage(update, previous), {
    windows: [{ remaining: 65, minutes: 300 }],
  });
});

test("Codex partial notifications explicitly clear unavailable credits and resets", () => {
  const previous = readUsage(output)!;
  assert.deepEqual(
    readUsage(
      {
        rateLimits: { credits: { hasCredits: false } },
        rateLimitResetCredits: { availableCount: 0 },
      },
      previous,
      true,
    ),
    { windows: previous.windows },
  );
  assert.equal(
    readUsage(
      {
        rateLimits: {
          primary: null,
          secondary: null,
          credits: { hasCredits: false },
        },
        rateLimitResetCredits: { availableCount: 0 },
      },
      previous,
      true,
    ),
    undefined,
  );
});

test("Codex credits can be unlimited, available without a balance, or have zero balance", () => {
  for (const [input, expected] of [
    [
      { unlimited: true, hasCredits: false },
      { unit: "credits", unlimited: true },
    ],
    [
      { hasCredits: true, balance: null },
      { unit: "credits", available: true },
    ],
    [
      { hasCredits: true, balance: 0 },
      { unit: "credits", remaining: 0 },
    ],
  ]) {
    assert.deepEqual(readUsage({ rateLimits: { credits: input } }), {
      windows: [],
      credits: expected,
    });
  }
});

test("Codex ignores invalid balances, counts and expirations", () => {
  for (const balance of ["", " ", -1, "not a number", Infinity, true]) {
    assert.deepEqual(
      readUsage({ rateLimits: { credits: { hasCredits: true, balance } } })
        ?.credits,
      { unit: "credits", available: true },
    );
  }
  for (const availableCount of [
    -1,
    0.5,
    Infinity,
    "2",
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.equal(
      readUsage({ rateLimitResetCredits: { availableCount } }),
      undefined,
    );
  }
  assert.deepEqual(
    readUsage({
      rateLimitResetCredits: {
        availableCount: 1,
        credits: [
          { status: "available", expiresAt: Infinity },
          { status: "available", expiresAt: Number.MAX_VALUE },
          { status: "expired", expiresAt: 1800050000 },
        ],
      },
    }),
    { windows: [], bankedResets: { availableCount: 1 } },
  );
});
