import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyOscTitle,
  cliTitle,
  conversationTitle,
  isGenericTitle,
  textTitle,
  userPromptFromHook,
} from "./title.ts";

test("CLI titles omit leading Unicode other symbols and their whitespace", () => {
  for (const [title, expected] of [
    ["◐ 題名", "題名"],
    ["◑ 題名", "題名"],
    ["✳ Claude Code", "Claude Code"],
    ["⠋ 題名", "題名"],
    ["⠙ 題名", "題名"],
    ["◐✳　⠹ 題名", "題名"],
    ["✳題名", "題名"],
    ["  ◑　題名 ◐  ", "題名 ◐"],
    ["✳ (題名)", "(題名)"],
  ]) {
    for (const windows of [false, true]) {
      assert.equal(cliTitle(title, "CLI", windows), expected, title);
    }
  }
});

test("CLI titles preserve leading letters, numbers, brackets and punctuation", () => {
  for (const title of [
    "題名 ◐",
    "Claude Code ✳",
    "123 題名",
    "(題名)",
    "[題名]",
    "「題名」",
    '"題名"',
    "'題名'",
    "#85 題名",
    "- 題名",
    "/root/project",
    "~/projects/iori",
    "$ npm run dev",
    "+ 題名",
    "^ 題名",
  ]) {
    for (const windows of [false, true]) {
      assert.equal(cliTitle(title, "CLI", windows), title);
    }
  }
});

test("empty or symbol-only CLI titles use the CLI name", () => {
  for (const title of ["", "  ", "◐", "✳ ", "⠋　◑ ✳", "\u0000◐\u007f"]) {
    for (const windows of [false, true]) {
      assert.equal(cliTitle(title, "CLI", windows), "CLI", title);
    }
  }
});

test("prompt titles use the first meaningful line and stay within 120 graphemes", () => {
  assert.equal(textTitle("# Fix login flow\nDetails"), "Fix login flow");
  assert.equal(
    textTitle("\n \n\t##   Second   line \u0007\nnext"),
    "Second line",
  );
  assert.equal(textTitle("  \n\t\u0000 "), undefined);
  assert.equal(textTitle("### "), undefined);
  const graphemeLength = (value: string) =>
    [
      ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
        value,
      ),
    ].length;
  for (const unit of ["👨‍👩‍👧‍👦", "e\u0301", "a"]) {
    const shortened = textTitle(unit.repeat(130));
    assert.ok(shortened, unit);
    assert.ok(graphemeLength(shortened) <= 120, unit);
    assert.equal(shortened.isWellFormed(), true, unit);
    assert.ok(shortened.endsWith("…"), unit);
  }
});

test("meaningful OSC titles win while generic CLI names never erase a conversation title", () => {
  const context = {
    fallback: "Pi",
    genericNames: ["Pi", "pi", "Bash"],
    windows: false,
  };
  for (const generic of [
    "Pi",
    "pi",
    "  pi  ",
    "Pi\u0000",
    "Bash",
    "  ",
    "\u0000\u001b",
  ]) {
    assert.equal(applyOscTitle("Fix login", generic, context), "Fix login");
    assert.equal(applyOscTitle("Pi", generic, context), "Pi");
  }
  assert.equal(applyOscTitle("Fix login", "✳ Pi", context), "Fix login");
  for (const windows of [false, true])
    assert.equal(
      applyOscTitle("Fix login", "C:\\Windows\\System32\\cmd.exe", {
        ...context,
        windows,
      }),
      "Fix login",
    );
  assert.equal(
    applyOscTitle("Fix login", "Deploy release", context),
    "Deploy release",
  );
  assert.equal(
    applyOscTitle("Deploy release", "Deploy release", context),
    "Deploy release",
  );
  assert.equal(
    isGenericTitle(" CLAUDE CODE ", ["Claude Code", "claude", "Bash"]),
    true,
  );
  assert.equal(isGenericTitle("Fix login", ["Claude Code", "claude"]), false);
});

test("prompt titles only fill a CLI-name placeholder and keep the fallback for empty input", () => {
  const context = {
    fallback: "Pi",
    genericNames: ["Pi", "pi", "Bash"],
  };
  assert.equal(conversationTitle("Pi", "  \n", context), "Pi");
  assert.equal(
    conversationTitle("Pi", "# Fix login\nmore", context),
    "Fix login",
  );
  assert.equal(
    conversationTitle("Fix login", "Other request", context),
    "Fix login",
  );
  assert.equal(conversationTitle("Pi", "pi", context), "Pi");
  assert.equal(conversationTitle("", "Fix login", context), "Fix login");
  assert.equal(conversationTitle("", undefined, context), "Pi");
});

test("folder names, shell prompts and launch commands are generic titles", () => {
  const names = ["Pi", "pi", "Bash", "Codex", "codex"];
  const context = {
    cwd: "/work/my-repo",
    command: "node '/opt/cli/silent-cli.mjs' --flag",
  };
  for (const generic of [
    "my-repo",
    "MY-REPO",
    "/work/my-repo",
    "~/my-repo",
    "π - my-repo",
    "π - /work/my-repo",
    "π - ~/my-repo",
    "Pi - my-repo",
    "pi: my-repo",
    "Codex: /work/my-repo",
    "user@host: ~/dir",
    "user@host:/work/my-repo",
    "me@host.example: ~",
    "node '/opt/cli/silent-cli.mjs' --flag",
    "node /opt/cli/silent-cli.mjs --flag",
    "/opt/cli/silent-cli.mjs",
    "silent-cli.mjs",
    "C:\\Windows\\System32\\cmd.exe",
  ]) {
    assert.equal(isGenericTitle(generic, names, context), true, generic);
  }
  for (const omp of ["π > my-repo", "π ⠙ my-repo", "π ! my-repo"]) {
    assert.equal(isGenericTitle(omp, names, context), true, omp);
  }
  assert.equal(
    isGenericTitle("iori-e877ba973-head-7...", names, {
      cwd: "/work/iori-e877ba973-head-7784ff87",
    }),
    true,
  );
  for (const preexec of [
    "grok '--rules' 'This worktree belongs to iori'",
    "grok ~/my-repo",
    "C:\\Tools\\grok.exe --rules test",
  ]) {
    assert.equal(
      isGenericTitle(preexec, ["Grok", "grok"], {
        cwd: "/work/my-repo",
        command: preexec.startsWith("C:") ? "C:\\Tools\\grok.exe" : "grok",
        windows: preexec.startsWith("C:"),
      }),
      true,
      preexec,
    );
  }
  assert.equal(
    isGenericTitle("grok auth bug fix", ["Grok", "grok"], {
      cwd: "/work/my-repo",
      command: "grok",
    }),
    false,
  );
  for (const concrete of [
    "Fix login bug",
    "π - Fix login bug",
    "π > Fix login bug",
    "Pi - Fix login bug",
    "Codex: Fix login bug",
    "user@host: Fix login bug",
    "my-repo fixes",
    "/other/other-repo",
  ]) {
    assert.equal(isGenericTitle(concrete, names, context), false, concrete);
  }
});

test("Pi and Codex default OSC titles never erase or block conversation titles", () => {
  const context = {
    fallback: "Pi",
    genericNames: ["Pi", "pi", "Bash", "Codex", "codex"],
    cwd: "/work/my-repo",
    command: "pi",
    windows: false,
  };
  for (const generic of [
    "my-repo",
    "π - my-repo",
    "π - /work/my-repo",
    "π - ~/my-repo",
    "Codex: my-repo",
    "user@host: ~/my-repo",
  ]) {
    assert.equal(
      applyOscTitle("Implement feature", generic, context),
      "Implement feature",
      generic,
    );
    assert.equal(applyOscTitle("Pi", generic, context), "Pi", generic);
  }
  assert.equal(
    applyOscTitle("π - my-repo", "Fix login bug", context),
    "Fix login bug",
  );
  assert.equal(
    applyOscTitle("Implement feature", "π - Fix login bug", context),
    "π - Fix login bug",
  );
  assert.equal(
    applyOscTitle("Implement feature", "Codex: my-repo", context),
    "Implement feature",
  );
});

test("prompt titles replace folder-name, shell-prompt and launch-command titles", () => {
  const context = {
    fallback: "Pi",
    genericNames: ["Pi", "pi", "Bash"],
    cwd: "/work/my-repo",
    command: "node '/opt/pi.mjs'",
  };
  for (const current of [
    "π - my-repo",
    "my-repo",
    "/work/my-repo",
    "user@host: ~/my-repo",
    "node '/opt/pi.mjs'",
  ]) {
    assert.equal(
      conversationTitle(current, "Fix login bug", context),
      "Fix login bug",
      current,
    );
  }
  assert.equal(
    conversationTitle("Implement feature", "Other request", context),
    "Implement feature",
  );
});

test("user prompt hook payloads are read only from prompt events", () => {
  assert.equal(
    userPromptFromHook({
      hook_event_name: "UserPromptSubmit",
      prompt: "Fix login\nmore",
    }),
    "Fix login\nmore",
  );
  for (const [payload, expected] of [
    [
      { hook_event_name: "UserPromptSubmit", user_prompt: "Grok request" },
      "Grok request",
    ],
    [
      { hookEventName: "user_prompt_submit", text: "VtCode request" },
      "VtCode request",
    ],
    [
      { hook_event_name: "UserPromptSubmit", message: "Kimi request" },
      "Kimi request",
    ],
    [
      { hook_event_name: "before_agent_start", prompt: "Pi request" },
      "Pi request",
    ],
    [
      { hook_event_name: "user_prompt_submit", prompt: { text: "Nested" } },
      "Nested",
    ],
  ] as const)
    assert.equal(userPromptFromHook(payload), expected);
  assert.equal(
    userPromptFromHook({ hook_event_name: "PreToolUse", prompt: "ignored" }),
    undefined,
  );
  assert.equal(
    userPromptFromHook({ hook_event_name: "UserPromptSubmit" }),
    undefined,
  );
});

test("CLI title normalization retains control cleanup and Windows shell fallback", () => {
  assert.equal(cliTitle("\u0000 ◐ 題名\u009f ", "CLI", false), "題名");
  for (const title of [
    "cmd.exe",
    "C:\\Windows\\System32\\cmd.exe",
    '"C:\\Program Files\\PowerShell\\7\\pwsh.exe"',
    "✳ powershell.exe",
    "bash.exe",
  ]) {
    assert.equal(cliTitle(title, "CLI", true), "CLI", title);
  }
  assert.equal(cliTitle("cmd.exe", "CLI", false), "cmd.exe");
  assert.equal(cliTitle("cmd.exe 題名", "CLI", true), "cmd.exe 題名");
});
