import { test } from "node:test";
import assert from "node:assert/strict";
import { availableViews } from "./available-views.ts";

test("PR / CI is available before the first PR, Issues only after Forge detection", () => {
  assert.deepEqual(availableViews(false, true, false, [], []), ["files"]);
  assert.deepEqual(availableViews(true, false, false, [], []), [
    "files",
    "git",
    "ci",
  ]);
  assert.deepEqual(availableViews(true, true, true, [], []), [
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
