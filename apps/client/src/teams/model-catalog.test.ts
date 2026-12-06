import assert from "node:assert/strict";
import { test } from "node:test";
import { modelOrder } from "./model-catalog.ts";

test("modelOrder sorts by CLI definition order, Default first, availableModels order, then unlisted models", () => {
  const availableModels = {
    claude: ["sonnet", "opus", "haiku"],
    codex: ["gpt-5.4"],
    opencode: [
      "openai/gpt-5",
      "anthropic/claude-sonnet-4",
      "anthropic/claude-haiku-4",
    ],
    "no-list": [],
  };
  const items = [
    { cli: "codex", model: "gpt-5.4" },
    { cli: "opencode", model: "anthropic/claude-haiku-4" },
    { cli: "claude", model: "legacy-claude" },
    { cli: "opencode", model: "openai/gpt-5" },
    { cli: "claude", model: "haiku" },
    { cli: "claude", model: "" },
    { cli: "no-list", model: "custom-model" },
    { cli: "no-list", model: "" },
    { cli: "claude", model: "sonnet" },
    { cli: "opencode", model: "anthropic/claude-sonnet-4" },
    { cli: "opencode", model: "removed/model" },
  ];

  const sorted = [...items].sort(
    modelOrder(
      ["claude", "codex", "opencode", "no-list"],
      "en",
      availableModels,
    ),
  );

  assert.deepEqual(sorted, [
    { cli: "claude", model: "" },
    { cli: "claude", model: "sonnet" },
    { cli: "claude", model: "haiku" },
    { cli: "claude", model: "legacy-claude" },
    { cli: "codex", model: "gpt-5.4" },
    { cli: "opencode", model: "openai/gpt-5" },
    { cli: "opencode", model: "anthropic/claude-sonnet-4" },
    { cli: "opencode", model: "anthropic/claude-haiku-4" },
    { cli: "opencode", model: "removed/model" },
    { cli: "no-list", model: "" },
    { cli: "no-list", model: "custom-model" },
  ]);
});
