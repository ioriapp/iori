import assert from "node:assert/strict";
import test from "node:test";
import { isTeamCommand, parseCommand, teamInputKeys } from "./commands.ts";

test("screen・interrupt・input をチームコマンドとして解釈し不正な組合せを拒む", () => {
  for (const name of ["screen", "interrupt", "input"]) {
    assert.equal(isTeamCommand(name), true);
  }
  assert.deepEqual(parseCommand(["screen", "child-1"]), {
    kind: "screen",
    child: "child-1",
  });
  assert.deepEqual(parseCommand(["interrupt", "child-1"]), {
    kind: "interrupt",
    child: "child-1",
  });
  assert.deepEqual(parseCommand(["input", "child-1", "--text", "hello"]), {
    kind: "input",
    child: "child-1",
    text: "hello",
    enter: false,
  });
  assert.deepEqual(
    parseCommand(["input", "child-1", "--text", "yes", "--enter"]),
    {
      kind: "input",
      child: "child-1",
      text: "yes",
      enter: true,
    },
  );
  for (const key of teamInputKeys) {
    assert.deepEqual(parseCommand(["input", "child-1", "--key", key]), {
      kind: "input",
      child: "child-1",
      key,
    });
  }

  for (const invalid of [
    ["screen"],
    ["interrupt", "child-1", "extra"],
    ["input"],
    ["input", "child-1"],
    ["input", "child-1", "--text", ""],
    ["input", "child-1", "--text", "hi", "--key", "enter"],
    ["input", "child-1", "--key", "enter", "--enter"],
    ["input", "child-1", "--key", "space"],
  ]) {
    assert.throws(() => parseCommand(invalid));
  }
});

test("delegate の候補スキップを解釈し --continue 無しでは拒む", () => {
  const base = [
    "delegate",
    "--role",
    "Worker",
    "--difficulty",
    "low",
    "--title",
    "Title",
    "--worktree",
    "parent",
    "--body",
    "Body",
    "--continue",
    "task-1",
  ];
  assert.deepEqual(parseCommand([...base, "--skip-candidate"]), {
    kind: "delegate",
    role: "Worker",
    difficulty: "low",
    title: "Title",
    body: "Body",
    worktree: "parent",
    continuation: "task-1",
    skipCandidate: true,
  });
  const withoutSkip = parseCommand(base);
  assert.equal(withoutSkip.kind, "delegate");
  if (withoutSkip.kind !== "delegate") throw new Error("delegate expected");
  assert.equal(withoutSkip.skipCandidate, undefined);
  assert.throws(
    () => parseCommand([...base.slice(0, -2), "--skip-candidate"]),
    { message: "--skip-candidate requires --continue." },
  );
});
