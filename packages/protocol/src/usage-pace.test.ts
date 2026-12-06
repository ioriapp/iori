import assert from "node:assert/strict";
import { test } from "node:test";
import { overUsagePace } from "./cli.ts";
import { parseCandidate } from "./teams.ts";

const minute = 60_000;
const now = 1_800_000_000_000;
const window = (
  minutes: number,
  remaining: number,
  elapsed: number,
  name?: string,
) => ({
  ...(name ? { name } : {}),
  remaining,
  minutes,
  resetsAt: now + (minutes - elapsed) * minute,
});

test("usage pace allows the margin near reset and flags usage beyond it", () => {
  assert.equal(
    overUsagePace(
      "10",
      { windows: [window(10080, 99, 0)] },
      "",
      undefined,
      now,
    ),
    false,
  );
  assert.equal(
    overUsagePace(
      "10",
      { windows: [window(10080, 80, 1008)] },
      "",
      undefined,
      now,
    ),
    false,
  );
  assert.equal(
    overUsagePace(
      "10",
      { windows: [window(10080, 79, 1008)] },
      "",
      undefined,
      now,
    ),
    true,
  );
  assert.equal(
    overUsagePace(
      "0",
      { windows: [window(10080, 79.9, 1008)] },
      "",
      undefined,
      now,
    ),
    true,
  );
  assert.equal(overUsagePace("", { windows: [window(10080, 1, 1008)] }), false);
  assert.equal(
    overUsagePace(undefined, { windows: [window(10080, 1, 0)] }),
    false,
  );
  assert.equal(overUsagePace("10", undefined), false);
  assert.equal(overUsagePace("10", { windows: [] }), false);
});

test("automatic pace targets one-day windows and ignores shorter ones when they exist", () => {
  const fiveHourOver = window(300, 9, 240);
  const weekWithin = window(10080, 90, 1008);
  assert.equal(
    overUsagePace(
      "10",
      { windows: [fiveHourOver, weekWithin] },
      "",
      undefined,
      now,
    ),
    false,
  );
  assert.equal(
    overUsagePace("10", { windows: [fiveHourOver] }, "", undefined, now),
    true,
  );
});

test("selected pace windows can name several windows and fall back to automatic", () => {
  const weekWithin = window(10080, 90, 1008);
  const monthOver = window(43200, 70, 4320);
  const usage = { windows: [weekWithin, monthOver] };
  assert.equal(
    overUsagePace("10", usage, "", [{ minutes: 10080 }], now),
    false,
  );
  assert.equal(overUsagePace("10", usage, "", [{ minutes: 43200 }], now), true);
  assert.equal(
    overUsagePace(
      "10",
      usage,
      "",
      [{ minutes: 10080 }, { minutes: 43200 }],
      now,
    ),
    true,
  );
  assert.equal(overUsagePace("10", usage, "", [{ minutes: 1440 }], now), true);
});

test("windows without a reset time or usage are never over pace", () => {
  assert.equal(
    overUsagePace(
      "0",
      { windows: [{ remaining: 1, minutes: 10080 }] },
      "",
      undefined,
      now,
    ),
    false,
  );
  assert.equal(
    overUsagePace(
      "0",
      { windows: [{ ...window(10080, 1, 1008), resetsAt: now - minute }] },
      "",
      undefined,
      now,
    ),
    false,
  );
});

test("parseCandidate accepts pace settings and keeps saved teams compatible", () => {
  const candidate = {
    id: "worker",
    cli: "codex",
    model: "",
    tools: [],
    minimum: "",
  };
  assert.deepEqual(parseCandidate(candidate), candidate);
  const paced = {
    ...candidate,
    paceMargin: "10.5",
    paceWindows: [{ minutes: 10080 }, { minutes: 43200, name: "Fable" }],
  };
  assert.deepEqual(parseCandidate(paced), paced);
  assert.deepEqual(
    parseCandidate({ ...candidate, paceMargin: "", paceWindows: [] }),
    { ...candidate, paceMargin: "", paceWindows: [] },
  );
  for (const paceMargin of ["101", "-1", "1e2", "abc", " "])
    assert.throws(() => parseCandidate({ ...candidate, paceMargin }));
  for (const paceWindows of [
    null,
    {},
    [{}],
    [{ minutes: 0 }],
    [{ minutes: "10080" }],
    [{ minutes: 10080, name: "" }],
    [{ minutes: 10080, name: 1 }],
  ])
    assert.throws(() => parseCandidate({ ...candidate, paceWindows }));
});
