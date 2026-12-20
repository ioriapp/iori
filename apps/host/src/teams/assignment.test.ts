import assert from "node:assert/strict";
import { test } from "node:test";
import {
  limitKey,
  teamNotice,
  type Candidate,
  type CliUsage,
  type Role,
} from "@iori/protocol";
import { chooseCandidate } from "./assignment.ts";
import type { UsageResolutionContext } from "../cli/usage-context.ts";
import {
  assignedCandidate,
  launchCandidate,
  sameAssignment,
} from "./records.ts";
const candidate = (id: string, cli: string, model: string): Candidate => ({
  id,
  cli,
  model,
  tools: [],
  minimum: "",
});
const first = candidate("first", "pi", "openai/luna"),
  second = candidate("second", "pi", "other/luna"),
  third = candidate("third", "claude", "haiku");
test("assigned candidates keep their selected speed across launches and distinguish speed changes", () => {
  const base = assignedCandidate(third);
  const fast = assignedCandidate({ ...third, serviceTier: "fast" });
  assert.equal(launchCandidate(fast).serviceTier, "fast");
  assert.equal(sameAssignment(fast, base), false);
  assert.equal(
    sameAssignment(fast, { ...fast, serviceTier: "default" }),
    false,
  );
  assert.equal(sameAssignment(base, { ...base, serviceTier: "" }), true);
});
const role: Role = {
  id: "worker",
  name: "Worker",
  when: "work",
  limit: "2",
  reuse: true,
  split: true,
  candidates: { high: [first, second, third], medium: [third], low: [] },
  instruction: "",
  request: "",
  report: "",
};
test("candidate priority respects all concurrency scopes without crossing difficulty", () => {
  const available = new Set(["pi", "claude"]);
  const settings = {
    defaultTeam: "",
    limits: { [limitKey("pi", "provider", "openai")]: "1" },
  };
  const running = [{ cli: "pi", model: "openai/sol" }];
  assert.equal(
    chooseCandidate(role, "high", available, running, settings, "conversation")
      .candidate,
    second,
  );
  settings.limits[limitKey("pi", "model", "other/luna")] = "1";
  assert.equal(
    chooseCandidate(
      role,
      "high",
      available,
      [...running, { cli: "pi", model: "other/luna" }],
      settings,
      "conversation",
    ).candidate,
    third,
  );
  settings.limits[limitKey("pi", "cli")] = "1";
  assert.equal(
    chooseCandidate(
      role,
      "high",
      new Set(["pi"]),
      running,
      settings,
      "conversation",
    ).waiting,
    "capacity",
  );
  assert.equal(
    chooseCandidate(role, "low", available, [], settings, "conversation")
      .waiting,
    "candidates",
  );
  assert.equal(
    chooseCandidate(
      { ...role, split: false },
      "low",
      available,
      [],
      settings,
      "conversation",
    ).candidate,
    third,
  );
  assert.equal(
    chooseCandidate(
      role,
      "high",
      available,
      [
        { cli: "pi", conversation: "conversation", role: "worker" },
        { cli: "claude", conversation: "conversation", role: "worker" },
      ],
      settings,
      "conversation",
    ).waiting,
    "capacity",
  );
});
test("notices remain one line when externally supplied titles contain controls", () => {
  assert.equal(
    teamNotice("Worker\r", "title\nnext\u2028line", "reported"),
    '[iori] Worker  "title next line" reported. Run iori tasks and iori read to check.',
  );
});

test("usage minimum preserves priority at the boundary, skips depleted candidates and permits unknown usage", () => {
  const codex = { ...candidate("codex", "codex", "gpt-6-luna"), minimum: "25" };
  const choice = {
    ...role,
    split: false,
    candidates: { high: [], medium: [codex, third], low: [] },
  };
  const available = new Set(["codex", "claude"]);
  const settings = { enabled: true, defaultTeam: "", limits: {} };
  const choose = (
    windows: { remaining: number; minutes: number }[] | undefined,
  ) =>
    chooseCandidate(
      choice,
      "medium",
      available,
      [],
      settings,
      "conversation",
      new Map(windows ? [["codex", { windows }]] : []),
    );
  assert.equal(
    choose([
      { remaining: 25, minutes: 300 },
      { remaining: 80, minutes: 10080 },
    ]).candidate,
    codex,
  );
  assert.equal(
    choose([
      { remaining: 24, minutes: 300 },
      { remaining: 80, minutes: 10080 },
    ]).candidate,
    third,
  );
  assert.equal(
    choose([
      { remaining: 80, minutes: 300 },
      { remaining: 24, minutes: 10080 },
    ]).candidate,
    third,
  );
  assert.equal(choose(undefined).candidate, codex);
  assert.equal(
    chooseCandidate(
      choice,
      "medium",
      new Set(["codex"]),
      [],
      settings,
      "conversation",
      new Map([["codex", { windows: [{ remaining: 0, minutes: 300 }] }]]),
    ).waiting,
    "candidates",
  );
});

test("usage pace soft-defers over-pace candidates and keeps priority when all are over pace", () => {
  const minute = 60_000;
  const now = 1_800_000_000_000;
  const usageWindow = (remaining: number) => ({
    remaining,
    minutes: 10080,
    resetsAt: now + (10080 - 1008) * minute,
  });
  const over = {
    ...candidate("over", "codex", "gpt-luna"),
    paceMargin: "10",
  };
  const within = {
    ...candidate("within", "claude", "haiku"),
    paceMargin: "10",
  };
  const paceRole: Role = {
    ...role,
    candidates: { high: [over, within], medium: [], low: [] },
  };
  const usage = new Map<string, CliUsage>([
    ["codex", { windows: [usageWindow(79)] }],
    ["claude", { windows: [usageWindow(90)] }],
  ]);
  const choose = (initialUsagePending: ReadonlySet<string> = new Set()) =>
    chooseCandidate(
      paceRole,
      "high",
      new Set(["codex", "claude"]),
      [],
      { defaultTeam: "", limits: {} },
      "conversation",
      usage,
      new Set(),
      initialUsagePending,
      undefined,
      now,
    ).candidate;
  assert.equal(choose(), within);
  usage.set("claude", { windows: [usageWindow(70)] });
  assert.equal(choose(), over);
  assert.equal(choose(new Set(["codex"]))?.id, over.id);
});

test("candidate assignment uses the selected usage window and falls back when it is missing", () => {
  const codex = {
    ...candidate("codex", "codex", "gpt-6-luna"),
    minimum: "50",
    minimumWindow: { minutes: 10080 },
  };
  const choice = {
    ...role,
    candidates: { high: [], medium: [codex, third], low: [] },
  };
  const choose = (windows: CliUsage["windows"]) =>
    chooseCandidate(
      choice,
      "medium",
      new Set(["codex", "claude"]),
      [],
      { defaultTeam: "", limits: {} },
      "conversation",
      new Map([["codex", { windows }]]),
    ).candidate;

  assert.equal(
    choose([
      { remaining: 20, minutes: 300 },
      { remaining: 80, minutes: 10080 },
    ]),
    codex,
  );
  assert.equal(
    choose([
      { remaining: 80, minutes: 300 },
      { remaining: 20, minutes: 10080 },
    ]),
    third,
  );
  assert.equal(choose([{ remaining: 20, minutes: 300 }]), third);
});

test("参照先の利用枠で消費ペースを判定し、遅い候補を後回しにする", () => {
  const minute = 60_000;
  const now = 1_800_000_000_000;
  const paceWindow = (remaining: number) => ({
    remaining,
    minutes: 10080,
    resetsAt: now + (10080 - 1008) * minute,
  });
  const over: Candidate = {
    ...candidate("over", "pi", "opencode-go/model"),
    paceMargin: "10",
  };
  const within: Candidate = {
    ...candidate("within", "claude", "haiku"),
    paceMargin: "10",
  };
  const paceRole: Role = {
    ...role,
    candidates: { high: [over, within], medium: [], low: [] },
  };
  const usage = new Map<string, CliUsage>([
    ["pi", { windows: [paceWindow(90)] }],
    ["opencode", { windows: [paceWindow(79)] }],
    ["claude", { windows: [paceWindow(90)] }],
  ]);
  const context: UsageResolutionContext = {
    cli: (cli) =>
      cli === "pi"
        ? {
            name: "Pi",
            supportsOwnUsage: false,
            defaultMappings: [
              {
                kind: "provider",
                name: "opencode-go",
                target: { cli: "opencode" },
              },
            ],
            userMappings: [],
          }
        : cli === "opencode"
          ? { name: "OpenCode", supportsOwnUsage: true, userMappings: [] }
          : cli === "claude"
            ? { name: "Claude Code", supportsOwnUsage: true, userMappings: [] }
            : undefined,
  };
  const choose = (initialUsagePending: ReadonlySet<string> = new Set()) =>
    chooseCandidate(
      paceRole,
      "high",
      new Set(["pi", "opencode", "claude"]),
      [],
      { defaultTeam: "", limits: {} },
      "conversation",
      usage,
      new Set(),
      initialUsagePending,
      undefined,
      now,
      context,
    ).candidate;
  assert.equal(choose(), within);
  usage.set("opencode", { windows: [paceWindow(90)] });
  assert.equal(choose(), over);
  assert.equal(choose(new Set(["opencode"])), over);
});
