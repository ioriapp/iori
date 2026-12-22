import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ProtocolValidationError,
  belowResolvedUsageMinimum,
  defaultUsageTargetForScope,
  eventSchema,
  extractUsagePoolsFromWindows,
  overResolvedUsagePace,
  parseCliUsagePools,
  parseCliUsageSourceInfo,
  parseRequest,
  parseResponse,
  parseUsageMappingRule,
  parseUsageMappingRules,
  parseUsageSourceTarget,
  resolveModelUsage,
  resolveModelUsagePools,
  resolveUsageTarget,
  resolveUsageWindows,
  sameUsageTarget,
  stripModelForCrossCliMatch,
  type CliUsage,
  type CliUsagePool,
  type CliUsageSourceInfo,
  type UsageMappingRule,
} from "./index.ts";

test("利用枠の参照先・対応規則・情報のパーサーは有効な形だけを返す", () => {
  assert.equal(parseUsageSourceTarget(null), null);
  assert.deepEqual(parseUsageSourceTarget({ cli: "opencode" }), {
    cli: "opencode",
  });
  assert.deepEqual(
    parseUsageSourceTarget({ cli: "opencode", windowName: "OpenCode Go" }),
    { cli: "opencode", windowName: "OpenCode Go" },
  );
  assert.deepEqual(parseUsageSourceTarget({ cli: "opencode", extra: true }), {
    cli: "opencode",
  });
  for (const value of [
    undefined,
    {},
    { cli: "" },
    { cli: 1 },
    { cli: "x", windowName: "" },
    { cli: "x", windowName: 1 },
    [],
    "opencode",
  ])
    assert.equal(parseUsageSourceTarget(value), undefined);

  const rules = [
    { kind: "all", name: "", target: null },
    { kind: "provider", name: "opencode-go", target: { cli: "opencode" } },
    {
      kind: "model",
      name: "claude-fable-4-5",
      target: { cli: "claude", windowName: "Fable" },
    },
  ] as const;
  for (const rule of rules) assert.deepEqual(parseUsageMappingRule(rule), rule);
  for (const value of [
    null,
    [],
    {},
    { kind: "all", name: "x", target: null },
    { kind: "provider", name: "", target: null },
    { kind: "model", name: "", target: null },
    { kind: "cli", name: "x", target: null },
    { kind: "all", name: "" },
    { kind: "all", name: "", target: { cli: "" } },
  ])
    assert.equal(parseUsageMappingRule(value), undefined);
  assert.deepEqual(
    parseUsageMappingRules([
      rules[0],
      { kind: "model", name: "", target: null },
      rules[2],
    ]),
    [rules[0], rules[2]],
  );
  assert.deepEqual(parseUsageMappingRules("not an array"), []);

  assert.deepEqual(
    parseCliUsageSourceInfo({
      cli: "opencode",
      name: "OpenCode",
      missing: true,
      hidden: false,
      pending: true,
      namedGroups: ["OpenCode Go", 3, "Fable"],
      namedGroupsOnly: true,
    }),
    {
      cli: "opencode",
      name: "OpenCode",
      missing: true,
      hidden: false,
      pending: true,
      namedGroups: ["OpenCode Go", "Fable"],
      namedGroupsOnly: true,
    },
  );
  assert.deepEqual(parseCliUsageSourceInfo({ cli: "a", name: "A" }), {
    cli: "a",
    name: "A",
  });
  for (const value of [
    null,
    [],
    {},
    { cli: "", name: "A" },
    { cli: "a", name: "" },
    { cli: 1, name: "A" },
  ])
    assert.equal(parseCliUsageSourceInfo(value), undefined);
});

test("利用枠プールを名前ごとに重複なくまとめ、モデルの所属するすべての枠を解決する", () => {
  const windows: CliUsage["windows"] = [
    {
      name: "Gemini Models",
      modelPatterns: ["*gemini*4*neon*"],
      modelLabels: ["Gemini 4 Neon"],
      remaining: 90,
      minutes: 10080,
    },
    {
      name: "Gemini Models",
      modelPatterns: ["*orchestrator*neon*"],
      modelLabels: ["Orchestrator (Neon)", "Gemini 4 Neon"],
      remaining: 80,
      minutes: 300,
    },
    {
      name: "Claude and GPT models",
      modelPatterns: ["*claude*opus*5*5*", "*claude*sonnet*5*5*"],
      modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
      remaining: 70,
      minutes: 10080,
    },
    {
      name: "Claude and GPT models",
      modelPatterns: ["*claude*sonnet*5*5*"],
      modelLabels: ["Claude Sonnet 5.5"],
      remaining: 60,
      minutes: 300,
    },
    { name: "Display only", remaining: 50, minutes: 300 },
  ];
  const namedOnly: CliUsagePool[] = [
    {
      name: "Gemini Models",
      modelPatterns: ["*gemini*4*neon*", "*orchestrator*neon*"],
      modelLabels: ["Gemini 4 Neon", "Orchestrator (Neon)"],
    },
    {
      name: "Claude and GPT models",
      modelPatterns: ["*claude*opus*5*5*", "*claude*sonnet*5*5*"],
      modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
    },
  ];
  assert.deepEqual(extractUsagePoolsFromWindows(windows), [
    { name: "" },
    ...namedOnly,
  ]);
  assert.deepEqual(extractUsagePoolsFromWindows(windows, true), namedOnly);

  const poolsByCli = new Map<string, CliUsagePool[]>([
    ["antigravity", namedOnly],
    ["opencode", [{ name: "OpenCode Go", modelPatterns: ["opencode-go/*"] }]],
    ["codex", [{ name: "" }]],
    [
      "claude",
      [
        { name: "" },
        { name: "Fable", modelPatterns: ["fable", "claude-fable-*"] },
      ],
    ],
  ]);
  const antigravity = {
    cli: "antigravity",
    supportsOwnUsage: true,
    poolsByCli,
  };
  for (const model of [
    "claude-opus-5-5-high",
    "claude-opus-5-5-medium",
    "claude-opus-5-5-low",
  ])
    assert.deepEqual(
      resolveModelUsagePools({ ...antigravity, model }),
      [{ cli: "antigravity", name: "Claude and GPT models" }],
      model,
    );
  for (const model of ["gemini-4-neon-high", "gemini-pro-orchestrator-neon"])
    assert.deepEqual(
      resolveModelUsagePools({ ...antigravity, model }),
      [{ cli: "antigravity", name: "Gemini Models" }],
      model,
    );
  assert.deepEqual(
    resolveModelUsagePools({ ...antigravity, model: "unmatched-model" }),
    [],
  );

  const piDefaults: UsageMappingRule[] = [
    {
      kind: "provider",
      name: "opencode-go",
      target: { cli: "opencode", windowName: "OpenCode Go" },
    },
    {
      kind: "provider",
      name: "openai-codex",
      target: { cli: "codex" },
    },
  ];
  const pi = {
    cli: "pi",
    supportsOwnUsage: false,
    defaultMappings: piDefaults,
    poolsByCli,
  };
  assert.deepEqual(
    resolveModelUsagePools({ ...pi, model: "opencode-go/glm-5" }),
    [{ cli: "opencode", name: "OpenCode Go" }],
  );
  assert.deepEqual(
    resolveModelUsagePools({ ...pi, model: "openai-codex/gpt-5.4" }),
    [{ cli: "codex", name: "" }],
  );
  assert.deepEqual(
    resolveModelUsagePools({
      cli: "claude",
      model: "claude-fable-4-5#high",
      supportsOwnUsage: true,
      poolsByCli,
    }),
    [
      { cli: "claude", name: "" },
      { cli: "claude", name: "Fable" },
    ],
  );
  assert.deepEqual(
    resolveModelUsagePools({
      ...pi,
      model: "opencode-go/glm-5",
      userMappings: [{ kind: "provider", name: "opencode-go", target: null }],
    }),
    [],
  );
  assert.deepEqual(
    resolveModelUsagePools({
      cli: "claude",
      model: "claude-fable-4-5",
      supportsOwnUsage: true,
      poolsByCli: new Map(),
    }),
    [],
  );

  const source = {
    cli: "antigravity",
    name: "Antigravity CLI",
    namedGroups: ["Claude and GPT models"],
    usagePools: namedOnly,
  };
  assert.deepEqual(parseCliUsageSourceInfo(source), source);
  assert.deepEqual(
    parseCliUsagePools([
      { name: "", modelPatterns: [], modelLabels: ["", "A"] },
      { name: "Bad", modelPatterns: "x" },
      { name: 1 },
    ]),
    [{ name: "", modelLabels: ["A"] }],
  );
  assert.deepEqual(
    eventSchema.parse({
      type: "cli.usage",
      cliId: "antigravity",
      usagePools: namedOnly,
    }),
    { type: "cli.usage", cliId: "antigravity", usagePools: namedOnly },
  );
});

test("CLI一覧・イベント・メソッドで利用枠の対応規則と取得状態を読む", () => {
  const mappings: UsageMappingRule[] = [
    { kind: "all", name: "", target: { cli: "opencode" } },
    {
      kind: "provider",
      name: "opencode-go",
      target: { cli: "opencode", windowName: "OpenCode Go" },
    },
  ];
  const sources: CliUsageSourceInfo[] = [
    {
      cli: "opencode",
      name: "OpenCode",
      pending: true,
      namedGroups: ["OpenCode Go"],
      namedGroupsOnly: true,
    },
    { cli: "claude", name: "Claude", missing: true },
  ];
  assert.deepEqual(
    parseResponse("cli.list", {
      ok: true,
      result: {
        clis: [
          {
            id: "pi",
            name: "Pi",
            supportsUsage: true,
            defaultUsageMappings: mappings,
            usageMappings: [
              mappings[1],
              { kind: "model", name: "", target: null },
            ],
            usageGroups: ["OpenCode Go"],
            usageNamedGroupsOnly: true,
          },
        ],
        usageSources: [sources[0], { cli: "", name: "Broken" }, sources[1]],
      },
    }),
    {
      ok: true,
      result: {
        clis: [
          {
            id: "pi",
            name: "Pi",
            supportsUsage: true,
            hidden: false,
            defaultUsageMappings: mappings,
            usageMappings: [mappings[1]],
            usageGroups: ["OpenCode Go"],
            usageNamedGroupsOnly: true,
          },
        ],
        usageSources: sources,
      },
    },
  );

  const usage = { windows: [{ remaining: 80, minutes: 300 }] };
  assert.deepEqual(
    eventSchema.parse({
      type: "cli.usage",
      cliId: "opencode",
      usage,
      pending: true,
    }),
    { type: "cli.usage", cliId: "opencode", usage, pending: true },
  );
  assert.deepEqual(
    eventSchema.parse({
      type: "cli.usage",
      cliId: "opencode",
      usage,
      pending: "yes",
    }),
    { type: "cli.usage", cliId: "opencode", usage },
  );
  assert.deepEqual(
    eventSchema.parse({
      type: "cli.usage.mappings.changed",
      cliId: "opencode",
      mappings: [
        mappings[0],
        { kind: "model", name: "", target: null },
        mappings[1],
      ],
    }),
    {
      type: "cli.usage.mappings.changed",
      cliId: "opencode",
      mappings,
    },
  );
  assert.throws(() =>
    eventSchema.parse({
      type: "cli.usage.mappings.changed",
      cliId: "opencode",
      mappings: {},
    }),
  );

  const params = { cliId: "opencode", mappings };
  assert.deepEqual(
    parseRequest({
      kind: "request",
      operationId: "set-usage-mappings",
      method: "cli.usage.mappings.set",
      params,
    }),
    {
      kind: "request",
      operationId: "set-usage-mappings",
      method: "cli.usage.mappings.set",
      params,
    },
  );
  for (const bad of [
    { cliId: "", mappings: [] },
    { cliId: "opencode", mappings: [{ kind: "all", name: "x", target: null }] },
    {
      cliId: "opencode",
      mappings: [{ kind: "provider", name: "", target: null }],
    },
    {
      cliId: "opencode",
      mappings: [{ kind: "all", name: "", target: { cli: "" } }],
    },
    {
      cliId: "opencode",
      mappings: [
        {
          kind: "model",
          name: "m",
          target: { cli: "claude", windowName: "" },
        },
      ],
    },
    { cliId: "opencode", mappings: [{ kind: "all", name: "" }] },
  ])
    assert.throws(
      () =>
        parseRequest({
          kind: "request",
          operationId: "bad",
          method: "cli.usage.mappings.set",
          params: bad,
        }),
      ProtocolValidationError,
    );
  assert.deepEqual(
    parseResponse("cli.usage.mappings.set", {
      ok: true,
      result: {
        cliId: "opencode",
        mappings: [...mappings, { kind: "model", name: "", target: null }],
      },
    }),
    { ok: true, result: params },
  );
});

test("利用枠の参照先を比較し、クロスCLI向けにモデル名を整形する", () => {
  const named = { cli: "opencode", windowName: "OpenCode Go" };
  assert.equal(sameUsageTarget(null, null), true);
  assert.equal(sameUsageTarget(undefined, undefined), true);
  assert.equal(sameUsageTarget(null, undefined), true);
  assert.equal(sameUsageTarget({ cli: "opencode" }, { cli: "opencode" }), true);
  assert.equal(
    sameUsageTarget(
      { cli: "opencode" },
      { cli: "opencode", windowName: "OpenCode Go" },
    ),
    false,
  );
  assert.equal(
    sameUsageTarget(named, { cli: "opencode", windowName: "OpenCode Go" }),
    true,
  );
  assert.equal(
    sameUsageTarget(named, { cli: "opencode", windowName: "Other" }),
    false,
  );
  assert.equal(
    sameUsageTarget(named, { cli: "pi", windowName: "OpenCode Go" }),
    false,
  );
  assert.equal(sameUsageTarget(null, { cli: "opencode" }), false);
  assert.equal(
    stripModelForCrossCliMatch("anthropic/claude-fable-4-5#high"),
    "claude-fable-4-5",
  );
  assert.equal(
    stripModelForCrossCliMatch("claude-fable-4-5#high"),
    "claude-fable-4-5",
  );
  assert.equal(stripModelForCrossCliMatch("a/b/c"), "b/c");
  assert.equal(stripModelForCrossCliMatch("opencode/foo"), "foo");
  assert.equal(stripModelForCrossCliMatch("plain"), "plain");
  assert.equal(stripModelForCrossCliMatch(""), "");
});

test("スコープごとの既定の参照先はモデル・プロバイダー・全体・自CLIの順に選ぶ", () => {
  const defaultMappings: UsageMappingRule[] = [
    { kind: "all", name: "", target: { cli: "all-cli" } },
    {
      kind: "provider",
      name: "Anthropic",
      target: { cli: "claude", windowName: "Claude" },
    },
    {
      kind: "model",
      name: "Claude-Fable-4-5",
      target: { cli: "claude", windowName: "Fable" },
    },
    { kind: "model", name: "blocked", target: null },
  ];
  const base = { cli: "pi", supportsOwnUsage: true, defaultMappings };
  assert.deepEqual(
    defaultUsageTargetForScope({
      ...base,
      kind: "model",
      name: "claude-fable-4-5",
    }),
    { cli: "claude", windowName: "Fable" },
  );
  assert.deepEqual(
    defaultUsageTargetForScope({
      ...base,
      kind: "model",
      name: "anthropic/claude-fable-4-5#high",
    }),
    { cli: "claude", windowName: "Claude" },
  );
  assert.equal(
    defaultUsageTargetForScope({ ...base, kind: "model", name: "blocked" }),
    null,
  );
  assert.deepEqual(
    defaultUsageTargetForScope({
      ...base,
      kind: "model",
      name: "unknown/model",
    }),
    { cli: "all-cli" },
  );
  assert.deepEqual(
    defaultUsageTargetForScope({
      ...base,
      kind: "provider",
      name: "ANTHROPIC",
    }),
    { cli: "claude", windowName: "Claude" },
  );
  assert.deepEqual(
    defaultUsageTargetForScope({
      ...base,
      kind: "provider",
      name: "openai",
    }),
    { cli: "all-cli" },
  );
  assert.deepEqual(
    defaultUsageTargetForScope({ ...base, kind: "all", name: "" }),
    { cli: "all-cli" },
  );
  assert.deepEqual(
    defaultUsageTargetForScope({
      ...base,
      defaultMappings: undefined,
      kind: "all",
      name: "",
    }),
    { cli: "pi" },
  );
  assert.deepEqual(
    defaultUsageTargetForScope({
      ...base,
      defaultMappings: undefined,
      kind: "model",
      name: "x/y",
    }),
    { cli: "pi" },
  );
  assert.equal(
    defaultUsageTargetForScope({
      ...base,
      supportsOwnUsage: false,
      defaultMappings: undefined,
      kind: "all",
      name: "",
    }),
    null,
  );
});

test("参照先はユーザー規則・既定規則・自CLIの優先順で解決し既定の参照先を返す", () => {
  const cli = "pi";
  const model = "openai/gpt-6#high";
  const defaults: UsageMappingRule[] = [
    { kind: "all", name: "", target: { cli: "default-all" } },
    { kind: "provider", name: "openai", target: { cli: "default-provider" } },
    { kind: "model", name: model, target: { cli: "default-model" } },
  ];
  const userAll: UsageMappingRule = {
    kind: "all",
    name: "",
    target: { cli: "user-all" },
  };
  const userProvider: UsageMappingRule = {
    kind: "provider",
    name: "OPENAI",
    target: { cli: "user-provider" },
  };
  const userModel: UsageMappingRule = {
    kind: "model",
    name: model.toUpperCase(),
    target: { cli: "user-model" },
  };
  const input = {
    cli,
    model,
    supportsOwnUsage: true,
    defaultMappings: defaults,
  };
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      userMappings: [userAll, userProvider, userModel],
    }),
    {
      target: { cli: "user-model" },
      ruleSource: "user",
      matchedKind: "model",
      matchedName: model.toUpperCase(),
      defaultTarget: { cli: "default-model" },
    },
  );
  assert.deepEqual(
    resolveUsageTarget({ ...input, userMappings: [userAll, userProvider] }),
    {
      target: { cli: "default-model" },
      ruleSource: "default",
      matchedKind: "model",
      matchedName: model,
      defaultTarget: { cli: "default-model" },
    },
  );
  const defaultsNoModel = defaults.filter((rule) => rule.kind !== "model");
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      defaultMappings: defaultsNoModel,
      userMappings: [userAll, userProvider],
    }),
    {
      target: { cli: "user-provider" },
      ruleSource: "user",
      matchedKind: "provider",
      matchedName: "OPENAI",
      defaultTarget: { cli: "default-provider" },
    },
  );
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      defaultMappings: defaultsNoModel,
      userMappings: [userAll],
    }),
    {
      target: { cli: "default-provider" },
      ruleSource: "default",
      matchedKind: "provider",
      matchedName: "openai",
      defaultTarget: { cli: "default-provider" },
    },
  );
  const defaultsOnlyAll = defaults.filter((rule) => rule.kind === "all");
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      defaultMappings: defaultsOnlyAll,
      userMappings: [userAll],
    }),
    {
      target: { cli: "user-all" },
      ruleSource: "user",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: { cli: "default-all" },
    },
  );
  assert.deepEqual(
    resolveUsageTarget({ ...input, defaultMappings: defaultsOnlyAll }),
    {
      target: { cli: "default-all" },
      ruleSource: "default",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: { cli: "default-all" },
    },
  );
  assert.deepEqual(
    resolveUsageTarget({ ...input, defaultMappings: undefined }),
    {
      target: { cli: "pi" },
      ruleSource: "own",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: { cli: "pi" },
    },
  );
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      supportsOwnUsage: false,
      defaultMappings: undefined,
    }),
    {
      target: null,
      ruleSource: "none",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: null,
    },
  );

  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      model: "",
      userMappings: [userModel, userProvider, userAll],
    }),
    {
      target: { cli: "user-all" },
      ruleSource: "user",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: { cli: "default-all" },
    },
  );
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      model: "",
      userMappings: [userModel, userProvider],
    }),
    {
      target: { cli: "default-all" },
      ruleSource: "default",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: { cli: "default-all" },
    },
  );
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      model: "plain",
      userMappings: [userProvider, userAll],
    }),
    {
      target: { cli: "user-all" },
      ruleSource: "user",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: { cli: "default-all" },
    },
  );

  const blockedDefaults: UsageMappingRule[] = [
    { kind: "all", name: "", target: { cli: "default-all" } },
    { kind: "provider", name: "openai", target: null },
  ];
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      defaultMappings: blockedDefaults,
      userMappings: undefined,
    }),
    {
      target: null,
      ruleSource: "default",
      matchedKind: "provider",
      matchedName: "openai",
      defaultTarget: null,
    },
  );
  assert.deepEqual(
    resolveUsageTarget({
      ...input,
      userMappings: [{ kind: "model", name: model, target: null }],
    }),
    {
      target: null,
      ruleSource: "user",
      matchedKind: "model",
      matchedName: model,
      defaultTarget: { cli: "default-model" },
    },
  );
});

test("適用済みの枠は同じCLIとクロスCLIでモデルに合う枠だけを選び、名前付き枠とモデルパターンの誤一致を防ぐ", () => {
  const claudeWindows: CliUsage["windows"] = [
    { remaining: 80, minutes: 300 },
    {
      remaining: 60,
      minutes: 10080,
      name: "Fable",
      modelPatterns: ["fable", "claude-fable-*"],
    },
    {
      remaining: 50,
      minutes: 300,
      name: "Gemini",
      modelPatterns: ["gemini-*"],
    },
    {
      remaining: 70,
      minutes: 10080,
      name: "Group",
      modelPatterns: ["claude-*"],
    },
    { remaining: 20, minutes: 10080, name: "DisplayOnly" },
  ];
  const opencodeWindows: CliUsage["windows"] = [
    {
      remaining: 60,
      minutes: 43200,
      name: "OpenCode Go",
      modelPatterns: ["opencode-go/*"],
    },
    {
      remaining: 40,
      minutes: 300,
      name: "OpenCode Go",
      modelPatterns: ["opencode-go/*"],
    },
    {
      remaining: 50,
      minutes: 10080,
      name: "OpenCode Go",
      modelPatterns: ["opencode-go/*"],
    },
  ];
  const usages = new Map<string, CliUsage>([
    ["claude", { windows: claudeWindows }],
    ["opencode", { windows: opencodeWindows }],
  ]);
  const strip = (window: CliUsage["windows"][number]) => {
    const { modelPatterns: _modelPatterns, ...rest } = window;
    return rest;
  };

  assert.deepEqual(
    resolveUsageWindows({
      cli: "claude",
      model: "claude-fable-5",
      target: null,
      usages,
    }),
    [],
  );
  assert.deepEqual(
    resolveUsageWindows({
      cli: "claude",
      model: "claude-fable-5",
      target: { cli: "missing" },
      usages,
    }),
    [],
  );
  const sameCli = resolveUsageWindows({
    cli: "claude",
    model: "claude-fable-5",
    target: { cli: "claude" },
    usages,
  });
  assert.deepEqual(sameCli, [
    claudeWindows[0],
    claudeWindows[1],
    claudeWindows[3],
  ]);
  assert.equal(sameCli[1], claudeWindows[1]);
  assert.deepEqual(
    resolveUsageWindows({
      cli: "claude",
      model: "sonnet",
      target: { cli: "claude" },
      usages,
    }),
    [claudeWindows[0]],
  );
  assert.deepEqual(
    resolveUsageWindows({
      cli: "claude",
      model: "",
      target: { cli: "claude" },
      usages,
    }),
    [claudeWindows[0]],
  );

  const named = resolveUsageWindows({
    cli: "pi",
    model: "anything",
    target: { cli: "claude", windowName: "Fable" },
    usages,
  });
  assert.deepEqual(named, [strip(claudeWindows[1]!)]);
  assert.equal("modelPatterns" in named[0]!, false);
  const opencodeNamed = resolveUsageWindows({
    cli: "pi",
    model: "anything",
    target: { cli: "opencode", windowName: "OpenCode Go" },
    usages,
  });
  assert.deepEqual(opencodeNamed, [
    strip(opencodeWindows[1]!),
    strip(opencodeWindows[2]!),
    strip(opencodeWindows[0]!),
  ]);
  assert.ok(opencodeNamed.every((window) => !("modelPatterns" in window)));

  const crossCli = resolveUsageWindows({
    cli: "pi",
    model: "anthropic/claude-fable-4-5#high",
    target: { cli: "claude" },
    usages,
  });
  assert.deepEqual(crossCli, [
    strip(claudeWindows[0]!),
    strip(claudeWindows[1]!),
    strip(claudeWindows[3]!),
  ]);
  assert.ok(crossCli.every((window) => !("modelPatterns" in window)));

  for (const [cli, model] of [
    ["pi", "opencode/foo"],
    ["opencode", "opencode/foo"],
  ] as const)
    assert.deepEqual(
      resolveUsageWindows({
        cli,
        model,
        target: { cli: "opencode" },
        usages,
      }),
      [],
    );
  const opencodeGo = resolveUsageWindows({
    cli: "pi",
    model: "opencode-go/foo",
    target: { cli: "opencode" },
    usages,
  });
  assert.deepEqual(opencodeGo, [
    strip(opencodeWindows[1]!),
    strip(opencodeWindows[2]!),
    strip(opencodeWindows[0]!),
  ]);
  assert.ok(opencodeGo.every((window) => !("modelPatterns" in window)));
});

test("モデルごとの利用枠は参照先と取得状態と適用済みの枠をまとめて解決する", () => {
  const claudeWindows: CliUsage["windows"] = [
    { remaining: 80, minutes: 300 },
    {
      remaining: 40,
      minutes: 10080,
      name: "Fable",
      modelPatterns: ["claude-fable-*"],
    },
  ];
  const usages = new Map<string, CliUsage>([
    ["claude", { windows: claudeWindows }],
  ]);
  const sources = new Map<string, CliUsageSourceInfo>([
    ["claude", { cli: "claude", name: "Claude" }],
    ["pending", { cli: "pending", name: "Pending", pending: true }],
    ["missing", { cli: "missing", name: "Missing", missing: true }],
    ["both", { cli: "both", name: "Both", missing: true, pending: true }],
  ]);
  assert.deepEqual(
    resolveModelUsage({
      cli: "pi",
      model: "",
      supportsOwnUsage: false,
      usages,
      usageSources: sources,
    }),
    {
      target: null,
      ruleSource: "none",
      matchedKind: "all",
      matchedName: "",
      defaultTarget: null,
      status: "none",
      windows: [],
    },
  );

  const defaultMappings: UsageMappingRule[] = [
    { kind: "provider", name: "anthropic", target: { cli: "claude" } },
  ];
  assert.deepEqual(
    resolveModelUsage({
      cli: "pi",
      model: "anthropic/claude-fable-4-5#high",
      supportsOwnUsage: false,
      defaultMappings,
      usages,
      usageSources: sources,
    }),
    {
      target: { cli: "claude" },
      ruleSource: "default",
      matchedKind: "provider",
      matchedName: "anthropic",
      defaultTarget: { cli: "claude" },
      source: { cli: "claude", name: "Claude" },
      status: "available",
      windows: [
        { remaining: 80, minutes: 300 },
        { remaining: 40, minutes: 10080, name: "Fable" },
      ],
    },
  );

  const statusCase = (targetCli: string) =>
    resolveModelUsage({
      cli: "pi",
      model: "claude-fable-4-5",
      supportsOwnUsage: false,
      userMappings: [{ kind: "all", name: "", target: { cli: targetCli } }],
      usages,
      usageSources: sources,
    });
  assert.deepEqual(statusCase("missing"), {
    target: { cli: "missing" },
    ruleSource: "user",
    matchedKind: "all",
    matchedName: "",
    defaultTarget: null,
    source: { cli: "missing", name: "Missing", missing: true },
    status: "missing",
    windows: [],
  });
  assert.deepEqual(statusCase("pending"), {
    target: { cli: "pending" },
    ruleSource: "user",
    matchedKind: "all",
    matchedName: "",
    defaultTarget: null,
    source: { cli: "pending", name: "Pending", pending: true },
    status: "pending",
    windows: [],
  });
  assert.equal(statusCase("both").status, "missing");
  assert.deepEqual(statusCase("other"), {
    target: { cli: "other" },
    ruleSource: "user",
    matchedKind: "all",
    matchedName: "",
    defaultTarget: null,
    status: "unavailable",
    windows: [],
  });

  const missingClaude = new Map<string, CliUsageSourceInfo>([
    ["claude", { cli: "claude", name: "Claude", missing: true }],
  ]);
  const available = resolveModelUsage({
    cli: "claude",
    model: "claude-fable-5",
    supportsOwnUsage: true,
    usages,
    usageSources: missingClaude,
  });
  assert.equal(available.status, "available");
  assert.deepEqual(available.windows, [claudeWindows[0], claudeWindows[1]]);
  assert.deepEqual(available.source, {
    cli: "claude",
    name: "Claude",
    missing: true,
  });
});

test("解決済みの枠の下限判定は選択枠を優先し、未選択なら残量最小の枠を返す", () => {
  const windows: CliUsage["windows"] = [
    { remaining: 40, minutes: 300 },
    { remaining: 10, minutes: 10080, name: "Fable" },
    { remaining: 45, minutes: 43200 },
  ];
  assert.deepEqual(belowResolvedUsageMinimum("", windows), { below: false });
  assert.deepEqual(belowResolvedUsageMinimum("50", []), { below: false });
  assert.deepEqual(belowResolvedUsageMinimum("50", windows), {
    below: true,
    window: { minutes: 10080, name: "Fable" },
  });
  assert.deepEqual(belowResolvedUsageMinimum("5", windows), { below: false });
  assert.deepEqual(belowResolvedUsageMinimum("abc", windows), { below: false });
  const selected = { minutes: 300 };
  assert.deepEqual(belowResolvedUsageMinimum("50", windows, selected), {
    below: true,
    window: selected,
  });
  assert.deepEqual(belowResolvedUsageMinimum("30", windows, selected), {
    below: false,
  });
  assert.deepEqual(
    belowResolvedUsageMinimum("50", windows, { minutes: 1440 }),
    {
      below: true,
      window: { minutes: 10080, name: "Fable" },
    },
  );
  assert.deepEqual(
    belowResolvedUsageMinimum("50", [
      { remaining: 20, minutes: 300 },
      { remaining: 30, minutes: 10080 },
    ]),
    { below: true, window: { minutes: 300 } },
  );
  assert.deepEqual(
    belowResolvedUsageMinimum("20", windows, {
      minutes: 10080,
      name: "Fable",
    }),
    { below: true, window: { minutes: 10080, name: "Fable" } },
  );
});

test("解決済みの枠の消費ペース超過を判定し、超過した枠の一覧を返す", () => {
  const minute = 60_000;
  const now = 1_800_000_000_000;
  const paceWindow = (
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
  const fiveHourOver = paceWindow(300, 9, 240);
  const weekWithin = paceWindow(10080, 90, 1008);
  assert.deepEqual(overResolvedUsagePace(undefined, [fiveHourOver]), {
    over: false,
    windows: [],
  });
  assert.deepEqual(overResolvedUsagePace("", [fiveHourOver]), {
    over: false,
    windows: [],
  });
  assert.deepEqual(overResolvedUsagePace("10", []), {
    over: false,
    windows: [],
  });
  assert.deepEqual(overResolvedUsagePace("abc", [fiveHourOver]), {
    over: false,
    windows: [],
  });
  assert.deepEqual(
    overResolvedUsagePace("10", [fiveHourOver, weekWithin], undefined, now),
    { over: false, windows: [] },
  );
  assert.deepEqual(
    overResolvedUsagePace("10", [fiveHourOver], undefined, now),
    { over: true, windows: [{ minutes: 300 }] },
  );

  const weekNamed = paceWindow(10080, 90, 1008, "Weekly");
  const monthOver = paceWindow(43200, 70, 4320, "Monthly");
  const dailyOver = paceWindow(1440, 10, 1000, "Daily");
  const usage = [weekNamed, monthOver];
  assert.deepEqual(
    overResolvedUsagePace(
      "10",
      usage,
      [{ minutes: 10080, name: "Weekly" }],
      now,
    ),
    { over: false, windows: [] },
  );
  assert.deepEqual(
    overResolvedUsagePace(
      "10",
      usage,
      [{ minutes: 43200, name: "Monthly" }],
      now,
    ),
    { over: true, windows: [{ minutes: 43200, name: "Monthly" }] },
  );
  assert.deepEqual(
    overResolvedUsagePace(
      "10",
      usage,
      [
        { minutes: 10080, name: "Weekly" },
        { minutes: 43200, name: "Monthly" },
      ],
      now,
    ),
    { over: true, windows: [{ minutes: 43200, name: "Monthly" }] },
  );
  assert.deepEqual(
    overResolvedUsagePace("10", usage, [{ minutes: 1440 }], now),
    { over: true, windows: [{ minutes: 43200, name: "Monthly" }] },
  );
  assert.deepEqual(
    overResolvedUsagePace(
      "10",
      [weekNamed, monthOver, dailyOver],
      undefined,
      now,
    ),
    {
      over: true,
      windows: [
        { minutes: 43200, name: "Monthly" },
        { minutes: 1440, name: "Daily" },
      ],
    },
  );
  assert.deepEqual(
    overResolvedUsagePace(
      "0",
      [{ remaining: 1, minutes: 10080 }],
      undefined,
      now,
    ),
    { over: false, windows: [] },
  );
  assert.deepEqual(
    overResolvedUsagePace(
      "0",
      [{ ...paceWindow(10080, 1, 1008), resetsAt: now - minute }],
      undefined,
      now,
    ),
    { over: false, windows: [] },
  );
});
