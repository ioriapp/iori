import assert from "node:assert/strict";
import { test } from "node:test";
import { applyTerminalMetadata } from "./terminal-metadata.ts";

const titleEvent = (title: string) => [
  { kind: "osc" as const, number: 2, data: title },
];

test("plain terminals return to the shell name on an empty OSC title", () => {
  const record = { cwd: "/work/my-repo", title: "vim foo" };
  applyTerminalMetadata(record, titleEvent(""), "Bash");
  assert.equal(record.title, "Bash");
  applyTerminalMetadata(record, titleEvent("Run tests"), "Bash");
  assert.equal(record.title, "Run tests");
  applyTerminalMetadata(record, titleEvent("  "), "Bash");
  assert.equal(record.title, "Bash");
});

test("CLI terminals keep a concrete title across generic, folder, shell and launch OSC titles", () => {
  const options = {
    cli: { id: "pi", name: "Pi" },
    shellLabel: "Bash",
    command: "node '/opt/cli/pi.mjs'",
    windows: false,
  };
  const record = { cwd: "/work/my-repo", title: "Implement feature" };
  for (const title of [
    "",
    "Pi",
    "pi",
    "Bash",
    "my-repo",
    "/work/my-repo",
    "~/my-repo",
    "π - my-repo",
    "π - /work/my-repo",
    "Pi: my-repo",
    "user@host: ~/my-repo",
    "node '/opt/cli/pi.mjs'",
    "/opt/cli/pi.mjs",
    "C:\\Windows\\System32\\cmd.exe",
  ]) {
    applyTerminalMetadata(record, titleEvent(title), "Pi", options);
    assert.equal(record.title, "Implement feature", title);
  }
  applyTerminalMetadata(record, titleEvent("π - Fix login bug"), "Pi", options);
  assert.equal(record.title, "π - Fix login bug");
});

test("CLI terminals use the CLI name when the current title is generic", () => {
  const record = { cwd: "/work/my-repo", title: "Pi" };
  applyTerminalMetadata(record, titleEvent("π - my-repo"), "Pi", {
    cli: { id: "pi", name: "Pi" },
    shellLabel: "Bash",
    windows: false,
  });
  assert.equal(record.title, "Pi");
  applyTerminalMetadata(record, titleEvent("Deploy release"), "Pi", {
    cli: { id: "pi", name: "Pi" },
    shellLabel: "Bash",
    windows: false,
  });
  assert.equal(record.title, "Deploy release");
});
