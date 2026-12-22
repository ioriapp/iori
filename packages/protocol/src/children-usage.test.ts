import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ProtocolValidationError,
  eventSchema,
  limitKey,
  limitTarget,
  parseRequest,
  parseResponse,
  parseTeamSettings,
} from "./index.ts";
import { parseCliUsage } from "./cli.ts";
const child = {
  id: "child",
  createdAt: 1,
  conversation: "conversation",
  parentTerminalId: "parent",
  parentCwd: "/repo",
  teamId: "team",
  role: "Worker",
  title: "Inspect",
  state: "stopped",
  cli: { id: "codex", name: "Codex" },
};
test("child snapshots and deltas discard malformed children without losing readable siblings", () => {
  const bad = [
    { ...child, state: "invented" },
    { ...child, parentCwd: 12 },
    { ...child, stoppedBy: "invented" },
    { ...child, elapsedMs: NaN },
    { ...child, notified: "yes" },
    { ...child, createdWorktree: "yes" },
  ];
  const value = { children: [child, ...bad] };
  assert.deepEqual(
    parseResponse("teams.children", { ok: true, result: value }),
    { ok: true, result: { children: [child] } },
  );
  assert.deepEqual(eventSchema.parse({ type: "teams.children", ...value }), {
    type: "teams.children",
    children: [child],
  });
  assert.deepEqual(eventSchema.parse({ type: "teams.child.updated", child }), {
    type: "teams.child.updated",
    child,
  });
  for (const malformed of bad)
    assert.throws(() =>
      eventSchema.parse({ type: "teams.child.updated", child: malformed }),
    );
  assert.throws(() =>
    parseResponse("teams.children", { ok: true, result: { children: {} } }),
  );
});
test("child summaries preserve whether iori created the worktree", () => {
  const children = [
    { ...child, id: "new", cwd: "/repo-new", createdWorktree: true },
    { ...child, id: "existing", cwd: "/repo-existing", createdWorktree: false },
  ];
  assert.deepEqual(
    parseResponse("teams.children", { ok: true, result: { children } }),
    { ok: true, result: { children } },
  );
});
test("Client checks the shape and numeric ranges of usage windows received from the Host", () => {
  const valid = { remaining: 25, minutes: 300, resetsAt: 1800000000000 };
  const bad = [
    null,
    { remaining: -1, minutes: 300 },
    { remaining: 101, minutes: 300 },
    { remaining: NaN, minutes: 300 },
    { remaining: 30, minutes: 0 },
    { remaining: 30, minutes: Infinity },
    { ...valid, resetsAt: "later" },
    { ...valid, resetsAt: Infinity },
  ];
  assert.deepEqual(parseCliUsage({ windows: [valid, ...bad] }), {
    windows: [valid],
  });
  assert.deepEqual(parseCliUsage({ windows: [valid], observedAt: 123 }), {
    windows: [valid],
    observedAt: 123,
  });
  for (const value of [
    {},
    null,
    { windows: [] },
    { windows: bad },
    { windows: "all" },
  ]) {
    assert.equal(parseCliUsage(value), undefined);
    assert.deepEqual(
      eventSchema.parse({ type: "cli.usage", cliId: "codex", usage: value }),
      { type: "cli.usage", cliId: "codex" },
    );
    const parsed = parseResponse("cli.list", {
      ok: true,
      result: { clis: [{ id: "codex", name: "Codex", usage: value }] },
    });
    assert.deepEqual(parsed, {
      ok: true,
      result: { clis: [{ id: "codex", name: "Codex", hidden: false }] },
    });
  }
  assert.deepEqual(
    eventSchema.parse({
      type: "cli.usage",
      cliId: "codex",
      usage: { windows: [valid] },
    }),
    { type: "cli.usage", cliId: "codex", usage: { windows: [valid] } },
  );
  assert.deepEqual(eventSchema.parse({ type: "cli.usage", cliId: "codex" }), {
    type: "cli.usage",
    cliId: "codex",
  });
  assert.throws(() => eventSchema.parse({ type: "cli.usage", cliId: 12 }));
});
test("CLI usage preserves credits even without usage windows", () => {
  for (const credits of [
    {
      unit: "currency",
      currency: "USD",
      used: 0,
      limit: 10,
      resetsAt: 1800000000000,
    },
    { unit: "credits", remaining: 64190 },
    { unit: "currency", currency: "USD", unlimited: true, used: 1.25 },
    { unit: "credits", available: true },
  ]) {
    assert.deepEqual(parseCliUsage({ windows: [], credits }), {
      windows: [],
      credits,
    });
    assert.deepEqual(parseCliUsage({ credits, observedAt: 123 }), {
      windows: [],
      credits,
      observedAt: 123,
    });
  }
});

test("CLI usage discards invalid credit fields without losing usable data", () => {
  const window = { remaining: 25, minutes: 300 };
  for (const credits of [
    null,
    [],
    { unit: "unknown", available: true },
    { unit: "currency", available: true },
    { unit: "currency", currency: "usd", available: true },
    { unit: "currency", currency: "US", available: true },
    { unit: "currency", currency: "USDD", available: true },
    { unit: "credits", remaining: -1 },
    { unit: "credits", remaining: Infinity },
    { unit: "credits", used: -1, limit: 10 },
    { unit: "credits", used: 1, limit: 0 },
    { unit: "credits", used: 1, limit: -1 },
    { unit: "credits", used: 1 },
    { unit: "credits", limit: 10 },
    { unit: "credits", unlimited: false, available: "true" },
  ]) {
    assert.equal(parseCliUsage({ credits }), undefined);
    assert.deepEqual(parseCliUsage({ windows: [window], credits }), {
      windows: [window],
    });
  }
  assert.deepEqual(
    parseCliUsage({
      credits: {
        unit: "credits",
        currency: "USD",
        remaining: 0,
        used: -1,
        limit: 10,
        unlimited: false,
        available: "true",
        resetsAt: Infinity,
        extra: "ignored",
      },
      extra: "ignored",
    }),
    { windows: [], credits: { unit: "credits", remaining: 0 } },
  );
  assert.deepEqual(
    parseCliUsage({ credits: { unit: "credits", available: true, used: 1 } }),
    { windows: [], credits: { unit: "credits", available: true } },
  );
  assert.deepEqual(
    parseCliUsage({ credits: { unit: "credits", unlimited: true, limit: 10 } }),
    { windows: [], credits: { unit: "credits", unlimited: true } },
  );
  assert.equal(
    parseCliUsage({
      windows: "all",
      credits: { unit: "credits", remaining: 1 },
    }),
    undefined,
  );
});

test("CLI usage preserves saved rate limit resets even without usage windows", () => {
  for (const bankedResets of [
    { availableCount: 1 },
    { availableCount: 3, nextExpiresAt: 1800000000000 },
  ]) {
    assert.deepEqual(parseCliUsage({ windows: [], bankedResets }), {
      windows: [],
      bankedResets,
    });
    assert.deepEqual(parseCliUsage({ bankedResets }), {
      windows: [],
      bankedResets,
    });
  }
  const usage = {
    windows: [],
    observedAt: 123,
    credits: { unit: "credits", remaining: 64190 },
    bankedResets: { availableCount: 2, nextExpiresAt: 1800000000000 },
  };
  assert.deepEqual(
    eventSchema.parse({ type: "cli.usage", cliId: "codex", usage }),
    { type: "cli.usage", cliId: "codex", usage },
  );
  assert.deepEqual(
    parseResponse("cli.list", {
      ok: true,
      result: { clis: [{ id: "codex", name: "Codex", usage }] },
    }),
    {
      ok: true,
      result: {
        clis: [{ id: "codex", name: "Codex", hidden: false, usage }],
      },
    },
  );
});

test("CLI usage discards invalid saved resets without losing usable data", () => {
  const window = { remaining: 25, minutes: 300 };
  const credits = { unit: "credits", remaining: 1 };
  for (const bankedResets of [
    null,
    [],
    {},
    { availableCount: 0 },
    { availableCount: -1 },
    { availableCount: 1.5 },
    { availableCount: "1" },
    { availableCount: Infinity },
    { availableCount: NaN },
    { availableCount: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    assert.equal(parseCliUsage({ bankedResets }), undefined);
    assert.deepEqual(
      parseCliUsage({ windows: [window], credits, bankedResets }),
      { windows: [window], credits },
    );
  }
  assert.deepEqual(
    parseCliUsage({
      credits: { unit: "currency" },
      bankedResets: {
        availableCount: 2,
        nextExpiresAt: Infinity,
        extra: "ignored",
      },
    }),
    { windows: [], bankedResets: { availableCount: 2 } },
  );
  assert.equal(
    parseCliUsage({ windows: null, bankedResets: { availableCount: 1 } }),
    undefined,
  );
});

test("CLI usage windows preserve non-empty model labels", () => {
  const window = {
    name: "Claude and GPT models",
    modelPatterns: ["*claude*opus*5*5*"],
    modelLabels: ["Claude Opus 5.5", "", "Claude Sonnet 5.5"],
    remaining: 50,
    minutes: 300,
  };
  assert.deepEqual(parseCliUsage({ windows: [window] }), {
    windows: [
      {
        name: "Claude and GPT models",
        modelPatterns: ["*claude*opus*5*5*"],
        modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
        remaining: 50,
        minutes: 300,
      },
    ],
  });
  assert.deepEqual(
    parseCliUsage({
      windows: [
        { remaining: 50, minutes: 300, name: "Group", modelLabels: [] },
      ],
    }),
    { windows: [{ name: "Group", remaining: 50, minutes: 300 }] },
  );
  assert.deepEqual(
    parseCliUsage({
      windows: [
        {
          remaining: 50,
          minutes: 300,
          name: "Group",
          modelLabels: ["ok", 3],
        },
        { remaining: 50, minutes: 300 },
      ],
    }),
    { windows: [{ remaining: 50, minutes: 300 }] },
  );
});

test("同時実行の上限は利用枠の名前あり・名前なしスコープを受け付け、範囲外の組み合わせを拒否する", () => {
  const limits = {
    [limitKey("antigravity", "usage", "Claude and GPT models")]: "1",
    [limitKey("codex", "usage", "")]: "2",
    [limitKey("claude", "cli")]: "4",
    [limitKey("pi", "provider", "openai")]: "1",
    [limitKey("pi", "model", "openai/luna")]: "2",
  };
  assert.deepEqual(parseTeamSettings({ defaultTeam: "", limits }), {
    defaultTeam: "",
    limits,
  });
  assert.deepEqual(limitTarget(limitKey("codex", "usage", "")), {
    cli: "codex",
    kind: "usage",
    name: "",
  });
  const patch = {
    patch: {
      limits: {
        [limitKey("antigravity", "usage", "Claude and GPT models")]: "1",
        [limitKey("codex", "usage", "")]: null,
      },
    },
  };
  assert.deepEqual(
    parseRequest({
      kind: "request",
      operationId: "settings",
      method: "teams.settings",
      params: patch,
    }),
    {
      kind: "request",
      operationId: "settings",
      method: "teams.settings",
      params: patch,
    },
  );
  for (const key of [
    limitKey("claude", "cli", "named"),
    limitKey("pi", "provider", ""),
    limitKey("pi", "model", ""),
  ]) {
    assert.throws(
      () => parseTeamSettings({ defaultTeam: "", limits: { [key]: "1" } }),
      ProtocolValidationError,
      key,
    );
    assert.throws(
      () =>
        parseRequest({
          kind: "request",
          operationId: "settings",
          method: "teams.settings",
          params: { patch: { limits: { [key]: "1" } } },
        }),
      ProtocolValidationError,
      key,
    );
  }
});

test("child summaries preserve valid capacity reasons and discard malformed ones", () => {
  const reasons = [
    {
      scope: "usage",
      cli: "antigravity",
      name: "Claude and GPT models",
      used: 1,
      limit: "1",
    },
    { scope: "role", name: "Worker", used: 2, limit: "2" },
  ];
  const withReasons = {
    ...child,
    state: "waiting",
    waiting: "capacity",
    capacityReasons: [
      ...reasons,
      { scope: "invented", used: 1, limit: "1" },
      { scope: "cli", cli: "pi", used: -1, limit: "1" },
      { scope: "cli", cli: "pi", used: 1.5, limit: "1" },
      { scope: "cli", cli: "pi", used: Number.POSITIVE_INFINITY, limit: "1" },
      { scope: "cli", cli: "pi", used: 1, limit: "" },
      { scope: "cli", cli: 3, used: 1, limit: "1" },
      null,
    ],
  };
  const expected = {
    ...child,
    state: "waiting",
    waiting: "capacity",
    capacityReasons: reasons,
  };
  assert.deepEqual(
    parseResponse("teams.children", {
      ok: true,
      result: { children: [withReasons] },
    }),
    { ok: true, result: { children: [expected] } },
  );
  assert.deepEqual(
    eventSchema.parse({ type: "teams.child.updated", child: withReasons }),
    { type: "teams.child.updated", child: expected },
  );
  assert.deepEqual(
    parseResponse("teams.children", {
      ok: true,
      result: {
        children: [{ ...child, capacityReasons: [{ scope: "role" }] }],
      },
    }),
    { ok: true, result: { children: [{ ...child, capacityReasons: [] }] } },
  );
});
