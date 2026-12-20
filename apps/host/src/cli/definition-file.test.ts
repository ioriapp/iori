import assert from "node:assert/strict";
import { test } from "node:test";
import { readDefinition } from "./definition-file.ts";

test("初回入力の準備条件は paste と既知の値だけを受け付ける", () => {
  const read = (initialPrompt: unknown) =>
    readDefinition(
      {
        id: "example",
        name: "Example",
        command: "example",
        launch: { initialPrompt },
      },
      "example",
    );
  const valid = read({ mode: "paste", readyWhen: "osc7501-idle" });
  assert.ok("definition" in valid);
  assert.deepEqual(valid.definition.launch.initialPrompt, {
    mode: "paste",
    readyWhen: "osc7501-idle",
  });
  assert.deepEqual(read({ mode: "paste", readyWhen: "unknown" }), {
    reason: {
      kind: "values",
      field: "launch.initialPrompt.readyWhen",
      values: ["osc7501-idle"],
    },
  });
  assert.deepEqual(
    read({ mode: "argument", args: ["{prompt}"], readyWhen: "osc7501-idle" }),
    {
      reason: {
        kind: "values",
        field: "launch.initialPrompt.mode",
        values: ["paste"],
      },
    },
  );
});

test("指示を返す hook のイベントと出力形式を読み、誤った形式を知らせる", () => {
  const read = (instruction: unknown, plugin = false) =>
    readDefinition(
      {
        id: "example",
        name: "Example",
        command: "example",
        hooks: plugin
          ? {
              format: "plugin-file",
              install: { copy: "plugin.js", to: "~/plugins" },
              instruction,
            }
          : {
              format: "claude-settings",
              file: "~/settings.json",
              rules: [{ event: "SessionStart", state: "idle" }],
              instruction,
            },
      },
      "example",
    );
  const instruction = { event: "SessionStart", format: "stdout", once: true };
  const file = read(instruction);
  assert.ok("definition" in file);
  assert.deepEqual(file.definition.hooks?.instruction, instruction);
  const plugin = read(true, true);
  assert.ok("definition" in plugin);
  assert.equal(plugin.definition.hooks?.instruction, true);
  for (const [result, field] of [
    [read({ ...instruction, format: "invalid" }), "hooks.instruction.format"],
    [read({ ...instruction, once: "true" }), "hooks.instruction.once"],
    [read({ ...instruction, event: "" }), "hooks.instruction.event"],
    [read("yes", true), "hooks.instruction"],
  ] as const) {
    assert.ok("reason" in result && "field" in result.reason);
    assert.equal(result.reason.field, field);
  }
});

test("利用枠の対応規則と枠群の設定を読み取る", () => {
  const read = readDefinition(
    {
      id: "example",
      name: "Example",
      command: "example",
      usageMappings: [
        { kind: "all", name: "", target: null },
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "opencode", windowName: "OpenCode Go" },
        },
        { kind: "model", name: "example-model", target: { cli: "codex" } },
      ],
      usageGroups: ["OpenCode Go", "Fable"],
      usageNamedGroupsOnly: true,
    },
    "example",
  );
  assert.ok("definition" in read);
  assert.deepEqual(read.definition.usageMappings, [
    { kind: "all", name: "", target: null },
    {
      kind: "provider",
      name: "opencode-go",
      target: { cli: "opencode", windowName: "OpenCode Go" },
    },
    { kind: "model", name: "example-model", target: { cli: "codex" } },
  ]);
  assert.deepEqual(read.definition.usageGroups, ["OpenCode Go", "Fable"]);
  assert.equal(read.definition.usageNamedGroupsOnly, true);

  const namedGroupsOff = readDefinition(
    {
      id: "example",
      name: "Example",
      command: "example",
      usageNamedGroupsOnly: false,
    },
    "example",
  );
  assert.ok("definition" in namedGroupsOff);
  assert.equal(namedGroupsOff.definition.usageNamedGroupsOnly, undefined);

  const unavailable = readDefinition(
    {
      id: "example",
      name: "Example",
      command: "example",
      usage: { unavailable: true },
      usageMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "opencode" },
        },
      ],
    },
    "example",
  );
  assert.ok("definition" in unavailable);
  assert.deepEqual(unavailable.definition.usageMappings, [
    {
      kind: "provider",
      name: "opencode-go",
      target: { cli: "opencode" },
    },
  ]);
});

test("利用枠の対応規則と枠群の誤った形は理由を返す", () => {
  const base = {
    id: "example",
    name: "Example",
    command: "example",
  };
  const rule = {
    kind: "provider",
    name: "opencode-go",
    target: { cli: "opencode" },
  };
  const cases: [
    Record<string, unknown>,
    "type" | "missing" | "values" | "id",
    string | undefined,
  ][] = [
    [{ usageMappings: "x" }, "type", "usageMappings"],
    [{ usageMappings: [null] }, "type", "usageMappings[0]"],
    [
      { usageMappings: [{ ...rule, kind: "cli" }] },
      "values",
      "usageMappings[0].kind",
    ],
    [
      { usageMappings: [{ ...rule, kind: "all", name: "x" }] },
      "values",
      "usageMappings[0].name",
    ],
    [
      { usageMappings: [{ ...rule, name: "" }] },
      "missing",
      "usageMappings[0].name",
    ],
    [
      { usageMappings: [{ ...rule, name: 3 }] },
      "type",
      "usageMappings[0].name",
    ],
    [
      { usageMappings: [{ kind: "provider", name: "x" }] },
      "missing",
      "usageMappings[0].target",
    ],
    [
      { usageMappings: [{ ...rule, target: { cli: "OpenCode" } }] },
      "id",
      undefined,
    ],
    [
      { usageMappings: [{ ...rule, target: { cli: "example" } }] },
      "values",
      "usageMappings[0].target.cli",
    ],
    [
      {
        usageMappings: [
          { ...rule, target: { cli: "opencode", windowName: "" } },
        ],
      },
      "missing",
      "usageMappings[0].target.windowName",
    ],
    [
      {
        usageMappings: [
          { ...rule, target: { cli: "opencode", windowName: 3 } },
        ],
      },
      "type",
      "usageMappings[0].target.windowName",
    ],
    [{ usageGroups: "x" }, "type", "usageGroups"],
    [{ usageGroups: [""] }, "missing", "usageGroups[0]"],
    [{ usageGroups: [3] }, "type", "usageGroups[0]"],
    [{ usageNamedGroupsOnly: "true" }, "type", "usageNamedGroupsOnly"],
  ];
  for (const [fields, kind, field] of cases) {
    const result = readDefinition({ ...base, ...fields }, "example");
    assert.ok("reason" in result);
    assert.equal(result.reason.kind, kind);
    if (field !== undefined) {
      assert.ok("field" in result.reason);
      assert.equal(result.reason.field, field);
    }
  }
});
