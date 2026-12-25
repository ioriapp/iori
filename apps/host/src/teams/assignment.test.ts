import assert from "node:assert/strict";
import { test } from "node:test";
import {
  limitKey,
  teamNotice,
  type Candidate,
  type CliUsage,
  type CliUsagePool,
  type Role,
} from "@iori/protocol";
import { chooseCandidate, type RunningCli } from "./assignment.ts";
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
const roleOf = (candidates: Candidate[], limit = "99"): Role => ({
  ...role,
  limit,
  candidates: { high: [], medium: candidates, low: [] },
});
const usageContextFor = (
  poolsByCli: ReadonlyMap<string, readonly CliUsagePool[]>,
): UsageResolutionContext => ({
  cli: (cli) => {
    if (cli === "antigravity")
      return { name: "Antigravity CLI", supportsOwnUsage: true };
    if (cli === "claude")
      return { name: "Claude Code", supportsOwnUsage: true };
    if (cli === "codex") return { name: "Codex", supportsOwnUsage: true };
    if (cli === "opencode") return { name: "OpenCode", supportsOwnUsage: true };
    if (cli === "pi")
      return {
        name: "Pi",
        supportsOwnUsage: false,
        defaultMappings: [
          { kind: "provider", name: "anthropic", target: { cli: "claude" } },
          { kind: "provider", name: "openai-codex", target: { cli: "codex" } },
          {
            kind: "provider",
            name: "opencode-go",
            target: { cli: "opencode", windowName: "OpenCode Go" },
          },
        ],
      };
    return undefined;
  },
  pools: (cli) => poolsByCli.get(cli) ?? [],
});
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

test("どの利用枠にも一致しないモデルは利用枠の上限を理由に待たない", () => {
  const unmatched = candidate("unmatched", "antigravity", "other-model");
  const context = usageContextFor(
    new Map<string, CliUsagePool[]>([
      [
        "antigravity",
        [
          {
            name: "Claude and GPT models",
            modelPatterns: ["*claude*opus*5*5*", "*claude*sonnet*5*5*"],
          },
        ],
      ],
    ]),
  );
  const result = chooseCandidate(
    roleOf([unmatched]),
    "medium",
    new Set(["antigravity"]),
    [
      {
        cli: "antigravity",
        model: "claude-opus-5-5-high",
        conversation: "other",
        role: "worker",
        isChild: true,
      },
    ],
    {
      defaultTeam: "",
      limits: {
        [limitKey("antigravity", "usage", "Claude and GPT models")]: "1",
      },
    },
    "conversation",
    new Map(),
    new Set(),
    new Set(),
    undefined,
    Date.now(),
    context,
  );
  assert.equal(result.candidate, unmatched);
});

test("複数の利用枠とCLI・プロバイダー・モデル上限をANDで判定する", () => {
  const fable = candidate("fable", "pi", "anthropic/claude-fable-4-5");
  const haiku = candidate("haiku", "claude", "claude-haiku-4-5");
  const context = usageContextFor(
    new Map<string, CliUsagePool[]>([
      [
        "claude",
        [
          { name: "" },
          { name: "Fable", modelPatterns: ["fable", "claude-fable-*"] },
        ],
      ],
    ]),
  );
  const settings = {
    defaultTeam: "",
    limits: {
      [limitKey("claude", "usage", "")]: "2",
      [limitKey("claude", "usage", "Fable")]: "1",
    },
  };
  const running: RunningCli[] = [
    {
      cli: "pi",
      model: "anthropic/claude-fable-4-5",
      conversation: "other",
      role: "worker",
      isChild: true,
    },
  ];
  const choose = (candidates: Candidate[], limits = settings.limits) =>
    chooseCandidate(
      roleOf(candidates),
      "medium",
      new Set(["pi", "claude"]),
      running,
      { defaultTeam: "", limits },
      "conversation",
      new Map(),
      new Set(),
      new Set(),
      undefined,
      Date.now(),
      context,
    );
  assert.equal(choose([fable, haiku]).candidate, haiku);
  const onlyFable = choose([fable]);
  assert.equal(onlyFable.candidate, undefined);
  assert.deepEqual(onlyFable.capacityReasons, [
    {
      scope: "usage",
      cli: "claude",
      cliName: "Claude Code",
      name: "Fable",
      used: 1,
      limit: "1",
    },
  ]);

  const parentPi: RunningCli[] = [
    { cli: "pi", model: "anthropic/claude-fable-4-5" },
  ];
  const chooseWith = (
    candidates: Candidate[],
    runningEntries: RunningCli[],
    limits: Record<string, string>,
  ) =>
    chooseCandidate(
      roleOf(candidates),
      "medium",
      new Set(["pi", "claude"]),
      runningEntries,
      { defaultTeam: "", limits },
      "conversation",
      new Map(),
      new Set(),
      new Set(),
      undefined,
      Date.now(),
      context,
    );
  const existingBlocked = chooseWith([fable], parentPi, {
    [limitKey("pi", "cli")]: "1",
    [limitKey("pi", "provider", "anthropic")]: "1",
    [limitKey("pi", "model", "anthropic/claude-fable-4-5")]: "1",
  });
  assert.deepEqual(existingBlocked.capacityReasons, [
    { scope: "cli", cli: "pi", cliName: "Pi", used: 1, limit: "1" },
    {
      scope: "provider",
      cli: "pi",
      cliName: "Pi",
      name: "anthropic",
      used: 1,
      limit: "1",
    },
    {
      scope: "model",
      cli: "pi",
      cliName: "Pi",
      name: "anthropic/claude-fable-4-5",
      used: 1,
      limit: "1",
    },
  ]);
  const bothBlocked = chooseWith(
    [fable],
    [
      ...parentPi,
      {
        cli: "pi",
        model: "anthropic/claude-fable-4-5",
        conversation: "other",
        role: "worker",
        isChild: true,
      },
    ],
    {
      [limitKey("pi", "cli")]: "1",
      [limitKey("claude", "usage", "Fable")]: "1",
    },
  );
  assert.deepEqual(bothBlocked.capacityReasons, [
    { scope: "cli", cli: "pi", cliName: "Pi", used: 2, limit: "1" },
    {
      scope: "usage",
      cli: "claude",
      cliName: "Claude Code",
      name: "Fable",
      used: 1,
      limit: "1",
    },
  ]);
});

test("名前付き利用枠のキャッシュ未作成かつ初回取得中は動的上限を素通りさせない", () => {
  const claude = candidate("claude", "antigravity", "claude-opus-5-5-high");
  const fallback = candidate("claude-code", "claude", "claude-haiku-4-5");
  const context = usageContextFor(
    new Map<string, CliUsagePool[]>([
      ["antigravity", []],
      ["claude", [{ name: "" }]],
    ]),
  );
  const settings = {
    defaultTeam: "",
    limits: {
      [limitKey("antigravity", "usage", "Claude and GPT models")]: "1",
    },
  };
  const choose = (
    candidates: Candidate[],
    initialUsagePending: ReadonlySet<string>,
    limits = settings.limits,
  ) =>
    chooseCandidate(
      roleOf(candidates),
      "medium",
      new Set(["antigravity", "claude"]),
      [],
      { defaultTeam: "", limits },
      "conversation",
      new Map(),
      new Set(),
      initialUsagePending,
      undefined,
      Date.now(),
      context,
    );
  assert.equal(
    choose([claude, fallback], new Set(["antigravity"])).candidate,
    fallback,
  );
  const onlyPending = choose([claude], new Set(["antigravity"]));
  assert.equal(onlyPending.candidate, undefined);
  assert.equal(onlyPending.waiting, "capacity");
  assert.deepEqual(onlyPending.capacityReasons, []);
  assert.equal(choose([claude], new Set()).candidate, claude);
  assert.equal(
    choose([claude], new Set(["antigravity"]), {}).candidate,
    claude,
  );
});

test("役割上限で待つときはroleのcapacityReasonを返す", () => {
  const choice = chooseCandidate(
    roleOf([candidate("claude", "claude", "haiku")], "1"),
    "medium",
    new Set(["claude"]),
    [{ cli: "claude", conversation: "conversation", role: "worker" }],
    { defaultTeam: "", limits: {} },
    "conversation",
  );
  assert.equal(choice.candidate, undefined);
  assert.equal(choice.waiting, "capacity");
  assert.deepEqual(choice.capacityReasons, [
    { scope: "role", name: "Worker", used: 1, limit: "1" },
  ]);
});

test("再割り当てでは前回の CLI 設定を保持し、順序が違う場合は同じ候補、値が違う場合は別の候補とする", () => {
  const worker = candidate("worker", "grok", "model");
  const options = { webSearch: "disabled", subagents: "disabled" };
  const saved = assignedCandidate({ ...worker, options });
  assert.deepEqual(launchCandidate(saved).options, options);
  assert.deepEqual(Object.keys(saved.options!), ["subagents", "webSearch"]);
  assert.equal(sameAssignment(saved, { ...saved, options }), true);
  assert.equal(
    sameAssignment(
      saved,
      assignedCandidate({ ...worker, options: { webSearch: "disabled" } }),
    ),
    false,
  );
  assert.equal(
    sameAssignment(assignedCandidate(worker), {
      ...assignedCandidate(worker),
      options: {},
    }),
    true,
  );
});
