import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { belowUsageMinimum, usageAppliesToModel } from "@iori/protocol";
import { readUsage, readUsageOutput } from "./usage.ts";
// Claude Code 2.1.310, /usage --output-format json, TZ=UTC (2026-10-25 JST).
const output = JSON.parse(
  readFileSync(new URL("./usage.fixture.json", import.meta.url), "utf8"),
);
test("OSのタイムゾーンで出たClaude Codeの利用枠を読む", () => {
  const usage = readUsage(
    {
      result:
        "You are currently using your subscription to power your Claude Code usage\n\nCurrent session: 5% used · resets Nov 20, 12:09am (Asia/Tokyo)\nCurrent week (all models): 20% used · resets Nov 23, 11:59am (Asia/Tokyo)\nCurrent week (Fable): 5% used · resets Nov 23, 11:59am (Asia/Tokyo)",
    },
    Date.parse("2026-11-19T00:00:00Z"),
  );
  assert.deepEqual(
    usage?.windows.map(({ name, remaining, minutes, resetsAt }) => ({
      name,
      remaining,
      minutes,
      resetsAt,
    })),
    [
      {
        name: undefined,
        remaining: 95,
        minutes: 300,
        resetsAt: Date.parse("2026-11-19T15:09:00Z"),
      },
      {
        name: undefined,
        remaining: 80,
        minutes: 10080,
        resetsAt: Date.parse("2026-11-23T02:59:00Z"),
      },
      {
        name: "Fable",
        remaining: 95,
        minutes: 10080,
        resetsAt: Date.parse("2026-11-23T02:59:00Z"),
      },
    ],
  );
});
test("夏時間のある地域の利用枠を夏時間でUTCへ変換する", () => {
  assert.equal(
    readUsage(
      {
        result:
          "Current session: 5% used · resets Jul 15, 12pm (America/New_York)",
      },
      Date.parse("2026-07-01T00:00:00Z"),
    )?.windows[0]?.resetsAt,
    Date.parse("2026-07-15T16:00:00Z"),
  );
});
test("Claude usage text becomes session, all-model and named weekly windows", () => {
  const usage = readUsage(output, Date.parse("2026-10-25T05:20:00Z"))!;
  assert.deepEqual(
    usage.windows.map(({ name, remaining, minutes, resetsAt }) => ({
      name,
      remaining,
      minutes,
      resetsAt,
    })),
    [
      {
        name: undefined,
        remaining: 87,
        minutes: 300,
        resetsAt: Date.parse("2026-10-24T20:59:00Z"),
      },
      {
        name: undefined,
        remaining: 60,
        minutes: 10080,
        resetsAt: Date.parse("2026-10-26T02:59:00Z"),
      },
      {
        name: "Fable",
        remaining: 100,
        minutes: 10080,
        resetsAt: Date.parse("2026-10-26T03:00:00Z"),
      },
    ],
  );
  assert.equal(usageAppliesToModel(usage.windows[2]!, "fable"), true);
  assert.equal(usageAppliesToModel(usage.windows[2]!, "claude-fable-5"), true);
  assert.equal(usageAppliesToModel(usage.windows[2]!, "sonnet"), false);
  assert.equal(belowUsageMinimum("61", usage, "sonnet"), true);
  assert.equal(belowUsageMinimum("60", usage, "fable"), false);
});
test("Claude's yearless UTC reset stays in this year just after its displayed minute", () => {
  assert.equal(
    readUsage(output, Date.parse("2026-10-24T21:00:01Z"))?.windows[0]?.resetsAt,
    Date.parse("2026-10-24T20:59:00Z"),
  );
});
test("Claude's explicit UTC reset year is retained", () => {
  assert.equal(
    readUsage(
      { result: "Current session: 5% used · resets Jan 2, 2027, 3am (UTC)" },
      Date.parse("2026-12-31T00:00:00Z"),
    )?.windows[0]?.resetsAt,
    Date.parse("2027-01-02T03:00:00Z"),
  );
});
test("日付のないリセット時刻を現在時刻に最も近い現地日時として読む", () => {
  for (const [now, reset, expected] of [
    ["2026-11-20T12:00:00Z", "11:30pm", "2026-11-20T14:30:00Z"],
    ["2026-11-20T14:55:00Z", "12:30am", "2026-11-20T15:30:00Z"],
    ["2026-11-20T15:00:10Z", "11:59pm", "2026-11-20T14:59:00Z"],
  ]) {
    assert.deepEqual(
      readUsage(
        { result: `Current session: 15% used · resets ${reset} (Asia/Tokyo)` },
        Date.parse(now!),
      ),
      {
        windows: [
          { remaining: 85, minutes: 300, resetsAt: Date.parse(expected!) },
        ],
      },
    );
  }
});
test("リセット時刻のない利用枠を読み、不正なリセット文字列は無視する", () => {
  assert.deepEqual(
    readUsage({
      result:
        "Current session: 0% used\nCurrent week (Fable): 0% used\nCurrent session: 5% used · resets invalid",
    }),
    {
      windows: [
        { remaining: 100, minutes: 300 },
        {
          remaining: 100,
          minutes: 10080,
          name: "Fable",
          modelPatterns: ["fable", "fable-*", "claude-fable-*", "claude-fable"],
        },
      ],
    },
  );
});

const stream = readFileSync(
  new URL("./usage-stream.fixture.jsonl", import.meta.url),
  "utf8",
);
test("Claude prefers structured stream-json usage over the result text", () => {
  assert.deepEqual(readUsageOutput("invalid line\n" + stream), {
    windows: [
      {
        minutes: 300,
        remaining: 87.5,
        resetsAt: Date.parse("2027-01-02T04:00:00Z"),
      },
      {
        minutes: 10080,
        remaining: 60,
        resetsAt: Date.parse("2027-01-06T05:00:00Z"),
      },
      {
        minutes: 10080,
        remaining: 100,
        name: "Fable",
        modelPatterns: ["fable", "fable-*", "claude-fable-*", "claude-fable"],
      },
    ],
    credits: { unit: "currency", currency: "USD", used: 2.5, limit: 10 },
  });
  const structured = JSON.parse(stream.split("\n")[1]!);
  assert.deepEqual(readUsage(structured), readUsageOutput(stream));
});

test("Claude reads capped and unlimited extra usage in the currency's major units", () => {
  for (const [extra_usage, expected] of [
    [
      {
        currency: "USD",
        is_enabled: false,
        monthly_limit: 1000,
        used_credits: 0,
      },
      { unit: "currency", currency: "USD", used: 0, limit: 10 },
    ],
    [
      {
        currency: "JPY",
        is_enabled: true,
        monthly_limit: 1000,
        used_credits: 150,
      },
      { unit: "currency", currency: "JPY", used: 150, limit: 1000 },
    ],
    [
      {
        currency: "USD",
        is_enabled: true,
        monthly_limit: null,
        used_credits: 350,
      },
      { unit: "currency", currency: "USD", unlimited: true, used: 3.5 },
    ],
    [
      { currency: "USD", is_enabled: true },
      { unit: "currency", currency: "USD", unlimited: true },
    ],
    [{ currency: "USD", is_enabled: false, monthly_limit: null }, undefined],
    [{ currency: "invalid", is_enabled: true }, undefined],
    [undefined, undefined],
  ]) {
    const rate_limits = {
      limits: [{ kind: "session", percent: 0 }],
      extra_usage,
    };
    assert.deepEqual(
      readUsageOutput(JSON.stringify({ usage_report: { rate_limits } })),
      {
        windows: [{ minutes: 300, remaining: 100 }],
        ...(expected ? { credits: expected } : {}),
      },
    );
  }
});

test("Claude falls back to legacy result text when stream-json has no usage report", () => {
  const now = Date.parse("2026-10-25T05:20:00Z");
  assert.deepEqual(
    readUsageOutput(
      '{"type":"system","subtype":"init"}\ninvalid\n' +
        JSON.stringify({ ...output, type: "result" }),
      now,
    ),
    readUsage(output, now),
  );
  assert.deepEqual(
    readUsageOutput(JSON.stringify(output, null, 2), now),
    readUsage(output, now),
  );
});
