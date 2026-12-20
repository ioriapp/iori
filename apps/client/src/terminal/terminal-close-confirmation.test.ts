import assert from "node:assert/strict";
import test from "node:test";
import {
  closeConfirmation,
  closeParams,
} from "./terminal-close-confirmation.ts";

test("親を閉じる確認中に増えた子とコマンドは、再確認したときだけ終了対象に含める", () => {
  const terminalId = "parent";
  const first = {
    terminalId,
    isTeamParent: true,
    confirmationRequired: true,
    workingChildren: [{ id: "a", name: "Worker", state: "running" as const }],
  };
  const preview = closeConfirmation(first);
  assert.ok(preview);
  assert.deepEqual(closeParams(terminalId, preview), {
    terminalId,
    confirm: true,
    confirmedIds: ["a"],
  });
  const updated = {
    ...first,
    command: "codex",
    workingChildren: [
      ...first.workingChildren,
      { id: "b", name: "Reviewer", state: "approval" as const },
    ],
  };
  const next = closeConfirmation(updated, preview);
  assert.ok(next);
  assert.equal(next.revision, 1);
  assert.equal(next.command, updated.command);
  assert.deepEqual(next.workingChildren, updated.workingChildren);
  assert.deepEqual(closeParams(terminalId, next), {
    terminalId,
    confirm: true,
    confirmedIds: ["parent", "a", "b"],
  });
  assert.equal(closeConfirmation({ terminalId }, next), undefined);
});
