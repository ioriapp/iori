import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseGrokModels, readCachedModelEfforts } from "./models.ts";

// crates/codegen/xai-grok-pager/src/models.rs の出力形式。
const sampleOutput = `You are not authenticated.

Default model: grok-4.6

Available models:
  * grok-4.6 (default)
  - grok-4.5
`;

test("grok models の Available models からモデル名を取り出す", () => {
  assert.deepEqual(parseGrokModels(sampleOutput), [
    { name: "grok-4.6", efforts: [] },
    { name: "grok-4.5", efforts: [] },
  ]);
});

test("Available models: が無い出力は候補 0 件になる", () => {
  assert.deepEqual(parseGrokModels("You are not authenticated.\n"), []);
  assert.deepEqual(parseGrokModels(""), []);
});

test("Grok Build 2.x lists the authenticated user's models", () => {
  assert.deepEqual(
    parseGrokModels(
      "You are logged in with Example\n\nDefault model: grok-4.7\n\nAvailable models:\n  * grok-4.7 (default)\n",
    ),
    [{ name: "grok-4.7", efforts: [] }],
  );
});

test("Cached reasoning effort candidates keep their order and ignore other parameters", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "iori-grok-models-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const cache = join(home, "models_cache.json");
  await writeFile(
    cache,
    JSON.stringify({
      models: {
        example: {
          name: "grok-4.7",
          parameterDefinitions: [
            {
              id: "other",
              parameterType: {
                enumParameter: { values: [{ value: "ignore" }] },
              },
            },
            {
              id: "reasoning_effort",
              parameterType: {
                enumParameter: {
                  values: [
                    { value: "low" },
                    { value: "high" },
                    { value: "low" },
                    { value: "" },
                    { value: 2 },
                  ],
                },
              },
            },
          ],
        },
        old: { name: "grok-4.6", parameterDefinitions: [] },
      },
    }),
  );
  const efforts = await readCachedModelEfforts(cache);
  assert.deepEqual(efforts.get("grok-4.7"), ["low", "high"]);
  assert.deepEqual(efforts.get("grok-4.6") ?? [], []);
  await writeFile(cache, "{invalid");
  assert.deepEqual(await readCachedModelEfforts(cache), new Map());
  await rm(cache);
  assert.deepEqual(await readCachedModelEfforts(cache), new Map());
});
