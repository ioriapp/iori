import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { usageAppliesToModel } from "@iori/protocol";
import { readCredits, readUsage } from "./usage.ts";
// Antigravity CLI 1.5.22, `agy usage --json` (2026-12-03 JST).
const output = JSON.parse(
  readFileSync(new URL("./usage.fixture.json", import.meta.url), "utf8"),
);

const geminiPatterns = [
  "*gemini*4*neon*",
  "*gemini*4*carbon*",
  "*gemini*4*hydrogen*",
  "*orchestrator*neon*",
  "*orchestrator*carbon*",
  "*orchestrator*argon*",
];
const claudePatterns = ["*claude*opus*5*5*", "*claude*sonnet*5*5*"];

function described(window: string, description?: string) {
  return {
    command: {
      data: {
        groups: [
          {
            name: "Group",
            ...(description === undefined ? {} : { description }),
            buckets: [
              {
                window,
                remaining_fraction: 0.5,
                reset_time: "2026-12-08T06:10:14Z",
              },
            ],
          },
        ],
      },
    },
  };
}

test("Antigravity's real groups keep their bucket names, lengths and model patterns", () => {
  const usage = readUsage(output)!;
  assert.deepEqual(
    usage.windows.map(
      ({ name, minutes, remaining, resetsAt, modelPatterns }) => ({
        name,
        minutes,
        remaining,
        resetsAt,
        modelPatterns,
      }),
    ),
    [
      {
        name: "Gemini Models",
        minutes: 10080,
        remaining: 46.29930257797241,
        resetsAt: Date.parse("2026-12-08T06:10:14Z"),
        modelPatterns: geminiPatterns,
      },
      {
        name: "Gemini Models",
        minutes: 300,
        remaining: 95.05941271781921,
        resetsAt: Date.parse("2026-12-03T04:55:43Z"),
        modelPatterns: geminiPatterns,
      },
      {
        name: "Claude and GPT models",
        minutes: 10080,
        remaining: 90.94291925430298,
        resetsAt: Date.parse("2026-12-10T01:09:22Z"),
        modelPatterns: claudePatterns,
      },
      {
        name: "Claude and GPT models",
        minutes: 300,
        remaining: 81.88583254814148,
        resetsAt: Date.parse("2026-12-03T06:09:22Z"),
        modelPatterns: claudePatterns,
      },
    ],
  );
});

test("Antigravity's groups keep trimmed human-readable model labels alongside patterns", () => {
  const usage = readUsage(output)!;
  assert.deepEqual(
    usage.windows.map(({ name, modelLabels }) => ({ name, modelLabels })),
    [
      {
        name: "Gemini Models",
        modelLabels: [
          "Gemini 4 Neon",
          "Gemini 4 Carbon",
          "Gemini 4 Hydrogen",
          "Orchestrator (Neon)",
          "Orchestrator (Carbon)",
          "Orchestrator (Argon)",
        ],
      },
      {
        name: "Gemini Models",
        modelLabels: [
          "Gemini 4 Neon",
          "Gemini 4 Carbon",
          "Gemini 4 Hydrogen",
          "Orchestrator (Neon)",
          "Orchestrator (Carbon)",
          "Orchestrator (Argon)",
        ],
      },
      {
        name: "Claude and GPT models",
        modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
      },
      {
        name: "Claude and GPT models",
        modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
      },
    ],
  );
  const trimmed = readUsage(
    described(
      "weekly",
      "Models within this group:  Gemini 4 Neon ,  Claude Opus 5.5  ",
    ),
  )!;
  assert.deepEqual(trimmed.windows[0]?.modelLabels, [
    "Gemini 4 Neon",
    "Claude Opus 5.5",
  ]);
  assert.equal(
    "modelLabels" in readUsage(described("weekly"))!.windows[0]!,
    false,
  );
  assert.equal(
    "modelLabels" in
      readUsage(described("weekly", "Models within this group: ---"))!
        .windows[0]!,
    false,
  );
});

test("Antigravity's described groups apply to the real model IDs of that group", () => {
  const [gemini, , claude] = readUsage(output)!.windows;
  for (const model of [
    "gemini-4-neon-high",
    "gemini-4-carbon-medium",
    "gemini-4-hydrogen-xhigh",
    "gemini-pro-orchestrator-neon",
    "gemini-pro-orchestrator-argon",
  ])
    assert.equal(usageAppliesToModel(gemini!, model), true, model);
  for (const model of [
    "claude-opus-5-5-low",
    "claude-opus-5-5-high",
    "claude-sonnet-5-5-medium",
  ])
    assert.equal(usageAppliesToModel(claude!, model), true, model);
  assert.equal(usageAppliesToModel(gemini!, "claude-opus-5-5-high"), false);
  assert.equal(usageAppliesToModel(gemini!, "claude-sonnet-5-5-low"), false);
  assert.equal(usageAppliesToModel(claude!, "gemini-4-neon-high"), false);
  assert.equal(
    usageAppliesToModel(claude!, "gemini-pro-orchestrator-neon"),
    false,
  );
});

test("Antigravity's unused bucket sentinel does not become a reset time", () => {
  const usage = readUsage({
    command: {
      data: {
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              {
                window: "weekly",
                remaining_fraction: 1,
                reset_time: "1970-01-01T00:00:00Z",
              },
            ],
          },
        ],
      },
    },
  });
  assert.deepEqual(usage?.windows, [
    {
      name: "Gemini Models",
      modelPatterns: [],
      minutes: 10080,
      remaining: 100,
    },
  ]);
});

test("Antigravity's unknown windows and malformed buckets are ignored", () => {
  assert.equal(readUsage({}), undefined);
  assert.equal(
    readUsage({ command: { data: { groups: "weekly" } } }),
    undefined,
  );
  assert.equal(readUsage({ command: { data: { groups: [{}] } } }), undefined);

  const usage = readUsage({
    command: {
      data: {
        groups: [
          {
            name: "Group",
            description: "Models within this group: Gemini 4 Neon",
            buckets: [
              { window: "monthly", remaining_fraction: 0.5 },
              { window: "weekly", remaining_fraction: 1.5 },
              { window: "weekly", remaining_fraction: -0.1 },
              { window: "weekly", remaining_fraction: "0.5" },
              { window: "weekly", remaining_fraction: 0.5 },
            ],
          },
        ],
      },
    },
  });
  assert.deepEqual(
    usage?.windows.map(({ minutes, remaining }) => ({ minutes, remaining })),
    [{ minutes: 10080, remaining: 50 }],
  );
});

test("Antigravity's hour windows become minutes and their reset time is optional", () => {
  assert.equal(readUsage(described("5h"))?.windows[0]?.minutes, 300);
  assert.equal(readUsage(described("24h"))?.windows[0]?.minutes, 1440);
  assert.equal(readUsage(described("0h"))?.windows, undefined);
  assert.deepEqual(
    readUsage(described("weekly", "No model list"))?.windows[0]?.modelPatterns,
    [],
  );
  assert.equal(
    readUsage({
      command: {
        data: {
          groups: [
            {
              name: "Group",
              buckets: [{ window: "daily", remaining_fraction: 1 }],
            },
          ],
        },
      },
    })?.windows[0]?.resetsAt,
    undefined,
  );
});

test("Antigravity reads a positive credit balance and omits unavailable credits", () => {
  const credits = JSON.parse(
    readFileSync(new URL("./credits.fixture.json", import.meta.url), "utf8"),
  );
  assert.deepEqual(readCredits(credits), { unit: "credits", remaining: 12345 });
  for (const remaining_credits of [
    0,
    -1,
    Infinity,
    NaN,
    "12345",
    null,
    undefined,
  ]) {
    assert.equal(
      readCredits({ command: { data: { remaining_credits } } }),
      undefined,
    );
  }
  assert.equal(readCredits({}), undefined);
});
