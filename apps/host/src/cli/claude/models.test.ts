import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeModel } from "./models.ts";

test("Claude offers Standard and Fast only on models that support fast mode", () => {
  const model = {
    value: "opus",
    displayName: "Opus",
    supportedEffortLevels: ["high"],
  };
  const expected = { name: "opus", label: "Opus", efforts: ["high"] };
  assert.deepEqual(claudeModel({ ...model, supportsFastMode: true }), {
    ...expected,
    serviceTiers: [
      { id: "default", name: "Standard" },
      { id: "fast", name: "Fast" },
    ],
  });
  assert.deepEqual(
    claudeModel({ ...model, supportsFastMode: false }),
    expected,
  );
  assert.deepEqual(claudeModel(model), expected);
});
