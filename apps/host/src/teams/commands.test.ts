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

test("read selects a single history view and validates ranges and caller IDs", () => {
  for (const [args, expected] of [
    [[], { mode: "default" }],
    [["--latest"], { mode: "latest" }],
    [["--all"], { mode: "all" }],
    [["--list"], { mode: "list" }],
    [
      ["--list", "--before", "m", "--instructions"],
      { mode: "list", before: "m", instructionsOnly: true },
    ],
    [["--after", "m"], { mode: "after", after: "m" }],
    [
      ["--message", "m", "--lines", "20-70"],
      { mode: "message", messageId: "m", lines: { start: 20, end: 70 } },
    ],
    [
      ["--attachment", "a", "--lines", "20"],
      { mode: "attachment", attachmentId: "a", lines: { start: 20, end: 20 } },
    ],
  ] as const) {
    assert.deepEqual(parseCommand(["read", "worker", ...args]), {
      kind: "read",
      child: "worker",
      ...expected,
    });
    assert.deepEqual(parseCommand(["read", ...args], { child: "worker" }), {
      kind: "read",
      ...expected,
    });
  }
  for (const args of [
    [],
    [""],
    ["worker", "other"],
    ["worker", "--all", "--list"],
    ["worker", "--latest", "--after", "m"],
    ["worker", "--before", "m"],
    ["worker", "--instructions"],
    ["worker", "--lines", "1"],
    ["worker", "--message", "--latest"],
    ["worker", "--attachment", ""],
    ["worker", "--list", "--before", "--instructions"],
  ])
    assert.throws(() => parseCommand(["read", ...args]));
  assert.throws(
    () => parseCommand(["read", "other"], { child: "worker" }),
    /own task/u,
  );
  for (const range of [
    "0",
    "2-1",
    "-1",
    "1-",
    "1-2-3",
    "1.5",
    "1-9007199254740992",
  ]) {
    assert.throws(
      () =>
        parseCommand(["read", "worker", "--message", "m", "--lines", range]),
      /--lines/u,
    );
  }
});

test("send accepts a question ID only for answers", () => {
  const args = ["send", "child", "--body", "yes", "--reply-to", "q", "--kind"];
  assert.deepEqual(parseCommand([...args, "answer"]), {
    kind: "send",
    child: "child",
    type: "answer",
    replyTo: "q",
    body: "yes",
  });
  for (const kind of ["request", "revise"])
    assert.throws(() => parseCommand([...args, kind]), /--reply-to/u);
});
