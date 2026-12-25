import assert from "node:assert/strict";
import test from "node:test";
import type { Automation } from "./automations.ts";
import { parseTeamParams } from "./team-methods.ts";
import {
  applyModelReplacementToTeam,
  buildModelReplacementPlan,
  buildReplaceModelRequest,
  evaluateTeamSelection,
  extractUsedModels,
  permissionValueKey,
  replaceCandidateModel,
} from "./team-model-replace.ts";
import {
  limitKey,
  type Candidate,
  type Team,
  type TeamDefinition,
} from "./teams.ts";

const source = { cli: "original", model: "retired" };
const target = { cli: "original", model: "current" };
const options = { source, target, targetSupportsUsage: true };
const candidate = (id: string, fields: Partial<Candidate> = {}): Candidate => ({
  id,
  ...source,
  tools: [],
  minimum: "",
  ...fields,
});
const definition = (medium: Candidate[]): TeamDefinition => ({
  name: "Development",
  description: "",
  instruction: "",
  parent: candidate("parent", { cliName: "Original CLI" }),
  roles: [
    {
      id: "worker",
      name: "Worker",
      when: "",
      limit: "",
      reuse: false,
      split: false,
      instruction: "",
      request: "",
      report: "",
      candidates: { high: [], medium, low: [] },
    },
  ],
});
const automation: Automation = {
  id: "nightly",
  name: "Nightly",
  instruction: "Run tests",
  cwd: "/project",
  target: { kind: "cli", candidate: candidate("run") },
  enabled: true,
  missed: "skip",
  schedule: { kind: "daily", time: "06:00" },
};
const limits = { [limitKey(source.cli, "model", source.model)]: "2" };

test("一覧から削除されたモデルと既定を含め、チーム数・箇所数と非表示の内訳、自動化、モデル別上限を集計する", () => {
  const saved: Team = {
    ...definition([candidate("first"), candidate("default", { model: "" })]),
    id: "one",
    version: 1,
    updated: "2026-01-01",
  };
  const hidden = {
    ...saved,
    id: "two",
    parent: candidate("empty", { cli: "", model: "" }),
  };
  const entries = extractUsedModels({
    teams: [{ saved }, { saved: hidden, hidden: true }],
    automations: [
      automation,
      { ...automation, id: "team", target: { kind: "team", teamId: saved.id } },
      {
        ...automation,
        id: "other",
        target: { kind: "cli", candidate: candidate("task", { cli: "beta" }) },
      },
    ],
    limits: {
      ...limits,
      [limitKey("alpha", "model", "only-limit")]: "4",
      [limitKey(source.cli, "provider", "provider")]: "3",
      [limitKey(source.cli, "model", "another")]: "5",
    },
    cliOrder: [source.cli],
  });
  assert.deepEqual(
    entries.map(({ cli, model }) => [cli, model]),
    [
      [source.cli, ""],
      [source.cli, source.model],
      [source.cli, "another"],
      ["alpha", "only-limit"],
      ["beta", source.model],
    ],
  );
  assert.deepEqual(entries[1], {
    ...source,
    cliName: "Original CLI",
    teamCount: 2,
    teamMatchCount: 3,
    hiddenTeamCount: 1,
    hiddenTeamMatchCount: 1,
    automationCount: 1,
    limitValue: "2",
  });
  assert.equal(entries[0].teamMatchCount, 2);
  assert.equal(entries[3].limitValue, "4");
  assert.equal(entries[4].automationCount, 1);
});

const named = { name: "Retired models", minutes: 300 };
const weekly = { minutes: 10080 };
const configured = candidate("configured", {
  cliName: "Original CLI",
  effort: "high",
  serviceTier: "priority",
  permission: "ask",
  sandbox: "workspace",
  tools: ["write", "read"],
  minimum: "20",
  minimumWindow: named,
  paceMargin: "10",
  paceWindows: [named, weekly],
});
const targetCatalog = {
  models: [
    {
      name: target.model,
      efforts: ["high"],
      serviceTiers: [{ id: "priority", name: "Fast" }],
    },
  ],
  permissions: [],
};

test("同じCLIでは互換性のある指定と一覧未取得時の設定を保持し、非対応の指定だけを解除する", () => {
  const preserved = { next: { ...configured, ...target }, notes: [] };
  for (const catalog of [
    targetCatalog,
    { models: [], permissions: [] },
    undefined,
  ])
    assert.deepEqual(
      replaceCandidateModel(configured, { ...options, targetCatalog: catalog }),
      preserved,
    );
  const { next, notes } = replaceCandidateModel(configured, {
    ...options,
    targetCatalog: {
      models: [{ name: target.model, efforts: ["low"] }],
      permissions: [],
    },
    targetUsage: {
      windows: [
        { ...named, remaining: 20, modelPatterns: ["retired*"] },
        { ...weekly, remaining: 50 },
      ],
    },
  });
  const { effort, serviceTier, minimumWindow: _window, ...rest } = configured;
  assert.deepEqual(next, { ...rest, ...target, paceWindows: [weekly] });
  assert.deepEqual(notes, [
    { kind: "effort-cleared", from: effort },
    { kind: "speed-cleared", from: serviceTier },
    { kind: "usage-windows-reset" },
  ]);
  for (const model of ["", "not-listed"]) {
    const change = replaceCandidateModel(configured, {
      ...options,
      target: { ...target, model },
      targetCatalog: model ? targetCatalog : undefined,
    });
    assert.deepEqual(change.next, { ...rest, model, minimumWindow: named });
  }
});

test("別のCLIでは許可を組み合わせごとに変え、対応する場合だけ残量の下限と消費ペースの許容幅を保持する", () => {
  const other = { cli: "other", model: target.model };
  const from = {
    permission: "ask",
    sandbox: "workspace",
    tools: ["write", "read"],
  };
  const to = { permission: "plan", tools: [] };
  const key = permissionValueKey({ ...from, tools: ["read", "write"] });
  const mapped = replaceCandidateModel(configured, {
    ...options,
    target: other,
    targetCatalog,
    permissionMap: { [key]: to },
  });
  assert.deepEqual(mapped.next, {
    id: configured.id,
    ...other,
    effort: "high",
    serviceTier: "priority",
    ...to,
    minimum: "20",
    paceMargin: "10",
  });
  assert.deepEqual(mapped.notes, [
    { kind: "permission-changed", from, to },
    { kind: "usage-windows-reset" },
  ]);
  const cleared = replaceCandidateModel(configured, {
    target: other,
    targetSupportsUsage: false,
  });
  assert.deepEqual(cleared.next, candidate(configured.id, other));
  assert.ok(cleared.notes.some((note) => note.kind === "usage-cleared"));
});

test("別のCLIへの置換で保存済みの候補と下書きで異なる許可をそれぞれ選べる", () => {
  const saved = candidate("shared", { permission: "ask", tools: ["read"] });
  const edited = { ...saved, permission: "allow" };
  const draft = definition([edited]);
  const input = {
    ...options,
    target: { cli: "other", model: "current" },
    teams: [
      {
        id: "dev",
        definition: draft,
        savedDefinition: definition([saved]),
        version: 3,
      },
    ],
  };
  const { distinctPermissions } = buildModelReplacementPlan(input);
  assert.deepEqual(
    new Map(distinctPermissions.map(({ key, count }) => [key, count])),
    new Map([
      [permissionValueKey(draft.parent), 1],
      [permissionValueKey(edited), 1],
      [permissionValueKey(saved), 1],
    ]),
  );
  const plan = buildModelReplacementPlan({
    ...input,
    permissionMap: {
      [permissionValueKey(saved)]: { permission: "plan", tools: [] },
      [permissionValueKey(edited)]: { permission: "edit", tools: [] },
    },
  });
  const selected = new Set(plan.defaultSelectedIds);
  const request = buildReplaceModelRequest(plan, selected);
  assert.equal(
    request?.teams[0].definition.roles[0].candidates.medium[0].permission,
    "plan",
  );
  const applied = applyModelReplacementToTeam(draft, plan.teams[0], selected);
  assert.equal(
    applied.definition.roles[0].candidates.medium[0].permission,
    "edit",
  );
});

test("置換で重複した候補だけを優先順に従って削除し、選択を変えてもプレビューと適用結果が一致する", () => {
  const original = definition([
    configured,
    { ...configured, id: "current", ...target, tools: ["read", "write"] },
    { ...configured, id: "later" },
    { ...configured, id: "different", paceMargin: "11" },
    candidate("unchanged-1", { model: "untouched" }),
    candidate("unchanged-2", { model: "untouched" }),
  ]);
  const plan = buildModelReplacementPlan({
    ...options,
    teams: [{ id: "dev", definition: original, version: 3 }],
  });
  const group = plan.teams[0];
  const selected = new Set(plan.defaultSelectedIds);
  const later = group.items.find((item) => item.candidateId === "later")!;
  assert.equal(later.duplicateOf, "dev:worker:medium:configured");
  assert.deepEqual(later.notes, [{ kind: "duplicate-removed" }]);
  const preview = evaluateTeamSelection(group, selected);
  assert.deepEqual(
    preview.removedDuplicates.map((row) => row.candidateId),
    ["current", "later"],
  );
  const result = applyModelReplacementToTeam(original, group, selected);
  assert.equal(result.removedDuplicateCount, 2);
  assert.equal(result.replacedCount, 4);
  assert.deepEqual(
    result.definition.roles[0].candidates.medium.map((row) => row.id),
    ["configured", "different", "unchanged-1", "unchanged-2"],
  );
  const partial = new Set([later.id]);
  const changed = evaluateTeamSelection(group, partial);
  assert.deepEqual(
    changed.removedDuplicates.map((row) => [row.candidateId, row.duplicateOf]),
    [["later", "dev:worker:medium:current"]],
  );
  assert.deepEqual(
    changed.definition,
    applyModelReplacementToTeam(original, group, partial).definition,
  );
  assert.deepEqual(
    evaluateTeamSelection(group, new Set()).definition,
    original,
  );
  assert.deepEqual(configured.tools, ["write", "read"]);
});

test("編集中のチームと難易度で分けない役割の高・低を含め、非表示だけを既定の選択から除いて選択分だけ要求を作る", () => {
  const team = definition([]);
  team.roles[0].candidates.high.push(candidate("first"));
  team.roles[0].candidates.low.push(candidate("last"));
  const plan = buildModelReplacementPlan({
    ...options,
    automations: [{ ...automation, version: 4 }],
    limits,
    dirtyTeamIds: new Set(["editing"]),
    teams: [
      { id: "hidden", definition: team, version: 1, hidden: true },
      { id: "dev", definition: team, version: 3 },
      { id: "editing", definition: team, version: 5 },
    ],
  });
  const [dev, , hidden] = plan.teams;
  assert.deepEqual(
    dev.items.filter((item) => item.splitOff).map((item) => item.difficulty),
    ["high", "low"],
  );
  assert.equal(hidden.hidden, true);
  assert.equal(plan.automations[0].baseVersion, 4);
  assert.deepEqual(plan.defaultSelectedIds, [
    "dev:parent",
    "dev:worker:high:first",
    "dev:worker:low:last",
    "editing:parent",
    "editing:worker:high:first",
    "editing:worker:low:last",
    "automation:nightly",
    "limit-copy",
  ]);
  assert.deepEqual(plan.distinctPermissions, [
    { key: permissionValueKey(team.parent), value: { tools: [] }, count: 10 },
  ]);
  const payload = buildReplaceModelRequest(
    plan,
    new Set([
      "dev:worker:low:last",
      "editing:parent",
      "hidden:parent",
      "automation:nightly",
      "limit-copy",
    ]),
  );
  const changed = structuredClone(team);
  changed.roles[0].candidates.low[0].model = target.model;
  assert.deepEqual(payload, {
    from: source,
    to: target,
    teams: [
      { teamId: "dev", baseVersion: 3, definition: changed, replacedCount: 1 },
      {
        teamId: "editing",
        baseVersion: 5,
        definition: { ...team, parent: { ...team.parent, ...target } },
        replacedCount: 1,
      },
      {
        teamId: "hidden",
        baseVersion: 1,
        definition: { ...team, parent: { ...team.parent, ...target } },
        replacedCount: 1,
      },
    ],
    automations: [
      {
        id: automation.id,
        expectedCli: source.cli,
        expectedModel: source.model,
        expectedVersion: 4,
        candidate: candidate("run", target),
      },
    ],
    limitCopy: { ...target, limit: "2" },
  });
  assert.deepEqual(parseTeamParams("teams.model.replace", payload), payload);
  assert.deepEqual(
    buildReplaceModelRequest(plan, new Set(["dev:worker:low:last"])),
    { from: source, to: target, teams: [payload.teams[0]] },
  );
});

test("保存済みと下書きの設定を別々に引き継ぎ、重複をそれぞれの優先順で削除する", () => {
  const original = candidate("shared", {
    permission: "ask",
    tools: ["read"],
    effort: "high",
    minimum: "20",
  });
  const duplicate = { ...original, id: "current", ...target };
  const deleted = candidate("deleted");
  const saved = definition([original, duplicate, deleted]);
  const edited = {
    ...original,
    permission: "plan",
    tools: ["write"],
    effort: "low",
    minimum: "10",
  };
  const added = candidate("added");
  const draft = {
    ...definition([edited, duplicate, added]),
    name: "Edited",
    instruction: "Draft only",
  };
  const plan = buildModelReplacementPlan({
    ...options,
    teams: [
      { id: "dev", definition: draft, savedDefinition: saved, version: 7 },
    ],
  });
  const [group] = plan.teams;
  assert.equal(group.teamName, draft.name);
  assert.deepEqual(plan.defaultSelectedIds, [
    "dev:parent",
    "dev:worker:medium:shared",
    "dev:worker:medium:added",
  ]);
  const selected = new Set(plan.defaultSelectedIds);
  const expectedSaved = definition([{ ...original, ...target }, deleted]);
  expectedSaved.parent.model = target.model;
  assert.deepEqual(buildReplaceModelRequest(plan, selected)?.teams, [
    {
      teamId: "dev",
      baseVersion: 7,
      definition: expectedSaved,
      replacedCount: 2,
    },
  ]);
  const expectedDraft = structuredClone(draft);
  expectedDraft.parent.model = target.model;
  expectedDraft.roles[0].candidates.medium = [
    { ...edited, ...target },
    duplicate,
    { ...added, ...target },
  ];
  assert.deepEqual(applyModelReplacementToTeam(draft, group, selected), {
    definition: expectedDraft,
    replacedCount: 3,
    removedDuplicateCount: 0,
  });
  const addedOnly = new Set(["dev:worker:medium:added"]);
  assert.equal(buildReplaceModelRequest(plan, addedOnly), undefined);
  assert.deepEqual(
    applyModelReplacementToTeam(draft, group, addedOnly).definition.roles[0]
      .candidates.medium,
    [edited, duplicate, { ...added, ...target }],
  );
});

test("保存済みのCLI・モデルや候補の難易度が下書きと異なる場合は下書きだけを置換する", () => {
  const saved = definition([
    candidate("changed", { model: "other" }),
    candidate("moved"),
  ]);
  saved.parent.cli = "another";
  const draft = definition([candidate("changed")]);
  draft.roles[0].candidates.high.push(candidate("moved"));
  const plan = buildModelReplacementPlan({
    ...options,
    teams: [
      { id: "dev", definition: draft, savedDefinition: saved, version: 2 },
    ],
  });
  const selected = new Set(plan.defaultSelectedIds);
  assert.equal(buildReplaceModelRequest(plan, selected), undefined);
  const result = applyModelReplacementToTeam(draft, plan.teams[0], selected);
  assert.equal(result.replacedCount, 3);
  assert.equal(result.definition.parent.model, target.model);
  assert.equal(
    result.definition.roles[0].candidates.medium[0].model,
    target.model,
  );
  assert.equal(
    result.definition.roles[0].candidates.high[0].model,
    target.model,
  );
});

test("同じ利用枠ではCLIが変わっても下限とペースを保ち、対象枠にある選択だけ残す", () => {
  const opencodeWindow = { minutes: 10080, name: "OpenCode Go" };
  const before = candidate("worker", {
    cli: "opencode",
    model: "opencode-go/a",
    minimum: "20",
    minimumWindow: opencodeWindow,
    paceMargin: "10",
    paceWindows: [opencodeWindow, weekly],
  });
  const targetModel = { cli: "pi", model: "opencode-go/b" };
  const same = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: false,
    sourceUsageTarget: { cli: "opencode" },
    targetUsageTarget: { cli: "opencode" },
    sourceUsageLabel: "OpenCode",
    targetUsageLabel: "OpenCode",
    targetUsageWindows: [
      { ...opencodeWindow, remaining: 40 },
      { ...weekly, remaining: 50 },
    ],
  });
  assert.deepEqual(same.next, { ...before, ...targetModel });
  assert.deepEqual(same.notes, []);

  const trimmed = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "opencode" },
    targetUsageTarget: { cli: "opencode" },
    targetUsageWindows: [{ ...weekly, remaining: 50 }],
  });
  const { minimumWindow: _minimumWindow, ...withoutMinimumWindow } = before;
  assert.deepEqual(trimmed.next, {
    ...withoutMinimumWindow,
    ...targetModel,
    paceWindows: [weekly],
  });
  assert.deepEqual(trimmed.notes, [{ kind: "usage-windows-reset" }]);

  const filtered = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "opencode" },
    targetUsageTarget: { cli: "opencode" },
    targetUsageWindows: [{ ...opencodeWindow, remaining: 40 }],
  });
  assert.deepEqual(filtered.next, {
    ...before,
    ...targetModel,
    paceWindows: [opencodeWindow],
  });
  assert.deepEqual(filtered.notes, [{ kind: "usage-windows-reset" }]);

  const unfetched = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: false,
    sourceUsageTarget: { cli: "opencode" },
    targetUsageTarget: { cli: "opencode" },
    targetUsageWindows: [],
  });
  assert.deepEqual(unfetched.next, { ...before, ...targetModel });
  assert.deepEqual(unfetched.notes, []);
});

test("参照先が無い置換では利用枠設定を解除し、設定がなければ注記しない", () => {
  const cleared = replaceCandidateModel(configured, {
    ...options,
    targetUsageTarget: null,
  });
  const {
    minimum: _minimum,
    minimumWindow: _minimumWindow,
    paceMargin: _paceMargin,
    paceWindows: _paceWindows,
    ...rest
  } = configured;
  assert.deepEqual(cleared.next, { ...rest, ...target, minimum: "" });
  assert.deepEqual(cleared.notes, [{ kind: "usage-cleared" }]);

  const plain = candidate("plain");
  const untouched = replaceCandidateModel(plain, {
    ...options,
    targetUsageTarget: null,
  });
  assert.deepEqual(untouched.next, { ...plain, ...target });
  assert.deepEqual(untouched.notes, []);
});

test("異なる利用枠への置換では率を保ち窓選択だけ解除して変更を注記する", () => {
  const before = candidate("worker", {
    cli: "opencode",
    model: "opencode-go/a",
    minimum: "20",
    minimumWindow: named,
    paceMargin: "10",
    paceWindows: [named, weekly],
  });
  const targetModel = { cli: "opencode", model: "opencode-go/b" };
  const changed = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "opencode", windowName: "Fable" },
    targetUsageTarget: { cli: "opencode", windowName: "Other" },
    sourceUsageLabel: "OpenCode › Fable",
    targetUsageLabel: "OpenCode › Other",
  });
  const {
    minimumWindow: _minimumWindow,
    paceWindows: _paceWindows,
    ...rest
  } = before;
  assert.deepEqual(changed.next, { ...rest, ...targetModel });
  assert.deepEqual(changed.notes, [
    {
      kind: "usage-source-changed",
      from: "OpenCode › Fable",
      to: "OpenCode › Other",
      windowsReset: true,
    },
  ]);

  const percentOnly = candidate("percent", {
    cli: "opencode",
    model: "opencode-go/a",
    minimum: "20",
  });
  const changedOnly = replaceCandidateModel(percentOnly, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "claude" },
    targetUsageTarget: { cli: "opencode" },
  });
  assert.deepEqual(changedOnly.next, { ...percentOnly, ...targetModel });
  assert.deepEqual(changedOnly.notes, [
    {
      kind: "usage-source-changed",
      from: "claude",
      to: "opencode",
      windowsReset: false,
    },
  ]);

  const empty = candidate("empty", {
    cli: "opencode",
    model: "opencode-go/a",
  });
  const changedEmpty = replaceCandidateModel(empty, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "claude" },
    targetUsageTarget: { cli: "opencode" },
  });
  assert.deepEqual(changedEmpty.next, { ...empty, ...targetModel });
  assert.deepEqual(changedEmpty.notes, []);

  const fromNone = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: null,
    targetUsageTarget: { cli: "opencode", windowName: "Other" },
    sourceUsageLabel: "なし",
    targetUsageLabel: "OpenCode › Other",
  });
  assert.deepEqual(fromNone.next, { ...rest, ...targetModel });
  assert.deepEqual(fromNone.notes, [
    {
      kind: "usage-source-changed",
      from: "なし",
      to: "OpenCode › Other",
      windowsReset: true,
    },
  ]);
});

test("同じCLIでCLI全体と名前付き枠をまたぐ場合は対象枠にある選択だけ同じ利用枠として保つ", () => {
  const fable = { minutes: 10080, name: "Fable" };
  const sonnet = { minutes: 300, name: "Sonnet" };
  const before = candidate("worker", {
    cli: "claude",
    model: "claude-fable-5",
    minimum: "20",
    minimumWindow: fable,
    paceMargin: "10",
    paceWindows: [fable],
  });
  const targetModel = { cli: "claude", model: "claude-sonnet-5" };
  const kept = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "claude" },
    targetUsageTarget: { cli: "claude", windowName: "Fable" },
    targetUsageWindows: [
      { ...fable, remaining: 60, modelPatterns: ["claude-fable-*"] },
    ],
  });
  assert.deepEqual(kept.next, { ...before, ...targetModel });
  assert.deepEqual(kept.notes, []);

  const changed = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "claude" },
    targetUsageTarget: { cli: "claude", windowName: "Sonnet" },
    targetUsageWindows: [{ ...sonnet, remaining: 60 }],
    sourceUsageLabel: "Claude",
    targetUsageLabel: "Claude › Sonnet",
  });
  const {
    minimumWindow: _minimumWindow,
    paceWindows: _paceWindows,
    ...rest
  } = before;
  assert.deepEqual(changed.next, { ...rest, ...targetModel });
  assert.deepEqual(changed.notes, [
    {
      kind: "usage-source-changed",
      from: "Claude",
      to: "Claude › Sonnet",
      windowsReset: true,
    },
  ]);

  const unfetched = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "claude" },
    targetUsageTarget: { cli: "claude", windowName: "Sonnet" },
  });
  assert.deepEqual(unfetched.next, { ...before, ...targetModel });
  assert.deepEqual(unfetched.notes, []);

  const wide = replaceCandidateModel(before, {
    target: targetModel,
    targetSupportsUsage: true,
    sourceUsageTarget: { cli: "claude", windowName: "Fable" },
    targetUsageTarget: { cli: "claude" },
    targetUsageWindows: [{ ...fable, remaining: 60 }],
  });
  assert.deepEqual(wide.next, { ...before, ...targetModel });
  assert.deepEqual(wide.notes, []);
});

test("モデル一覧がなくても既定と任意のモデルには CLI 全体の速度候補を使う", () => {
  const catalog = {
    models: [],
    permissions: [],
    serviceTiers: [{ id: "priority", name: "Fast" }],
  };
  for (const model of ["", "custom"]) {
    const change = replaceCandidateModel(configured, {
      ...options,
      target: { ...target, model },
      targetCatalog: catalog,
    });
    assert.equal(change.next.serviceTier, "priority");
    assert.equal(change.next.effort, model ? "high" : undefined);
  }
  const cleared = replaceCandidateModel(configured, {
    ...options,
    targetCatalog: { ...catalog, serviceTiers: [{ id: "auto", name: "Auto" }] },
  });
  assert.equal(cleared.next.effort, "high");
  assert.equal(cleared.next.serviceTier, undefined);
  assert.deepEqual(cleared.notes, [
    { kind: "speed-cleared", from: "priority" },
  ]);
});

test("モデル固有の速度候補は空配列でも CLI 全体の候補より優先する", () => {
  const before = candidate("worker", { serviceTier: "priority" });
  const catalog = {
    models: [
      { name: "custom", efforts: [] },
      { name: "restricted", efforts: [], serviceTiers: [] },
      {
        name: "other",
        efforts: [],
        serviceTiers: [{ id: "auto", name: "Auto" }],
      },
    ],
    serviceTiers: [{ id: "priority", name: "Fast" }],
    permissions: [],
  };
  const replace = (model: string) =>
    replaceCandidateModel(before, {
      ...options,
      target: { ...target, model },
      targetCatalog: catalog,
    });
  assert.equal(replace("custom").next.serviceTier, "priority");
  for (const model of ["restricted", "other"]) {
    assert.deepEqual(replace(model).notes, [
      { kind: "speed-cleared", from: "priority" },
    ]);
  }
});

test("同じ CLI でのモデル置換は CLI 設定を保持し、設定が違う候補を残す", () => {
  const first = candidate("first", { options: { webSearch: "disabled" } });
  const second = candidate("second", {
    ...target,
    options: { webSearch: "live" },
  });
  const team = definition([first, second]);
  const plan = buildModelReplacementPlan({
    ...options,
    teams: [{ id: "one", version: 1, definition: team }],
  });
  const result = applyModelReplacementToTeam(
    team,
    plan.teams[0]!,
    new Set(plan.defaultSelectedIds),
  );
  assert.deepEqual(result.definition.roles[0]!.candidates.medium, [
    { ...first, ...target },
    second,
  ]);
  assert.deepEqual(
    replaceCandidateModel(first, {
      ...options,
      target: { ...target, model: "" },
    }).next.options,
    first.options,
  );
});

test("別の CLI への置換で設定を解除する親・候補・単独の自動化は注記し、初期選択から外す", () => {
  const fields = { options: { webSearch: "disabled", subagents: "disabled" } };
  const team = definition([candidate("first", fields), candidate("plain")]);
  team.parent = candidate("parent", fields);
  const plan = buildModelReplacementPlan({
    ...options,
    target: { ...target, cli: "other" },
    teams: [{ id: "one", version: 1, definition: team }],
    automations: [
      {
        ...automation,
        target: { kind: "cli", candidate: candidate("run", fields) },
      },
    ],
  });
  const [parent, first, plain] = plan.teams[0]!.items;
  assert.deepEqual(plan.defaultSelectedIds, [plain!.id]);
  for (const item of [parent!, first!, plan.automations[0]!]) {
    assert.equal(item.after.options, undefined);
    assert.deepEqual(item.notes, [
      { kind: "option-cleared", key: "subagents", from: "disabled" },
      { kind: "option-cleared", key: "webSearch", from: "disabled" },
    ]);
  }
});
