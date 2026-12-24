import assert from "node:assert/strict";
import test from "node:test";
import { parsePreviewCommand } from "./preview-commands.ts";

test("preview preserves resolved fill text and rejects unknown actions, keys and extra arguments", () => {
  const body = "a\nb --help";
  assert.deepEqual(
    parsePreviewCommand(["preview", "fill", "e7", "--body", body]),
    { kind: "fill", ref: "e7", body },
  );
  for (const input of [
    "eval x",
    "navigate https://example.org",
    "click 2 3",
    "press e1 F5",
    "press e1 constructor",
    "fill e1 --body",
    "screenshot /tmp/path",
    "scroll left",
    "viewport 390",
    "reload now",
  ])
    assert.equal(
      parsePreviewCommand(["preview", ...input.split(" ")]),
      undefined,
    );
});
