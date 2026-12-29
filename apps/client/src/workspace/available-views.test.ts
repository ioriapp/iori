import { test } from "node:test";
import assert from "node:assert/strict";
import { availableViews } from "./available-views.ts";

test("PR / CI and Issues are available in every Git workspace before Forge detection", () => {
  assert.deepEqual(availableViews(false, false, [], []), ["files"]);
  assert.deepEqual(availableViews(true, false, [], []), [
    "files",
    "git",
    "ci",
    "issues",
  ]);
  assert.deepEqual(availableViews(true, true, [], []), [
    "preview",
    "files",
    "git",
    "ci",
    "issues",
  ]);
});
test("existing views remain available while the Host is unavailable", () => {
  assert.deepEqual(
    availableViews(
      false,
      false,
      [],
      [
        { kind: "ci" },
        { kind: "issues" },
        { kind: "board" },
        { kind: "preview" },
      ],
    ),
    ["preview", "files", "ci", "issues", "board"],
  );
});
