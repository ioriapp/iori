import assert from "node:assert/strict";
import { test } from "node:test";
import { codexModel } from "./models.ts";

test("Codex offers the CLI's distinct service tiers and supplies Standard when needed", () => {
  const model = {
    model: "codex",
    displayName: "Codex",
    supportedReasoningEfforts: [{ reasoningEffort: "high" }],
  };
  const expected = { name: "codex", label: "Codex", efforts: ["high"] };
  const priority = {
    id: "priority",
    name: "Fast",
    description: "Faster responses",
  };
  const standard = { id: "default", name: "Standard" };
  assert.deepEqual(
    codexModel({
      ...model,
      serviceTiers: [
        priority,
        { ...priority, name: "Duplicate" },
        { id: " ", name: "Invalid" },
      ],
    }),
    { ...expected, serviceTiers: [standard, priority] },
  );
  const reportedDefault = { id: "default", name: "Normal" };
  assert.deepEqual(
    codexModel({
      ...model,
      serviceTiers: [
        reportedDefault,
        standard,
        { ...priority, description: 42 },
      ],
    }).serviceTiers,
    [reportedDefault, { id: "priority", name: "Fast" }],
  );
  for (const serviceTiers of [
    undefined,
    [],
    [{ id: "priority", name: " " }, { name: "Fast" }],
  ]) {
    assert.deepEqual(codexModel({ ...model, serviceTiers }), expected);
  }
});
