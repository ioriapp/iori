import assert from "node:assert/strict";
import { test } from "node:test";
import {
  commandStatus,
  statusPresentation,
  cliSessionStatus,
} from "./session-status.ts";

test("a stopped command is neutral, a command exiting with 129 is a failure", () => {
  const command = {
    commandId: "build",
    command: "make",
    name: "Build",
    state: "exited",
  } as const;
  assert.equal(
    statusPresentation[commandStatus({ ...command, state: "running" })].dot,
    "active",
  );
  assert.equal(statusPresentation[commandStatus(command)].dot, "stopped");
  assert.equal(
    statusPresentation[commandStatus({ ...command, exitCode: 0 })].dot,
    "done",
  );
  assert.equal(
    statusPresentation[commandStatus({ ...command, exitCode: 129 })].dot,
    "failed",
  );
});
test("CLI failure, unread completion, stopped and stalled states have distinct labels and indicators", () => {
  assert.equal(
    statusPresentation[
      cliSessionStatus({ state: "done", since: 1, outcome: "failure" })
    ].dot,
    "failed",
  );
  assert.equal(
    statusPresentation[cliSessionStatus({ state: "done", since: 1 })].dot,
    "unread",
  );
  assert.equal(
    statusPresentation[cliSessionStatus({ state: "done", since: 1 })].wordKey,
    "Unread",
  );
  assert.equal(
    statusPresentation[cliSessionStatus({ state: "stopped", since: 1 })]
      .wordKey,
    "Stopped",
  );
  assert.equal(
    statusPresentation[
      cliSessionStatus({ state: "active", since: 1, stalledSince: 2 })
    ].dot,
    "waiting",
  );
});
