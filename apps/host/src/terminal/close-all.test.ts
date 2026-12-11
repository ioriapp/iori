import assert from "node:assert/strict";
import test from "node:test";
import type { TerminalSummary } from "@iori/protocol";
import { terminalWorkState } from "./close-all.ts";

const shell: TerminalSummary = {
  id: "shell",
  cwd: "/workspace",
  createdAt: 0,
  shell: "sh",
  title: "",
  cols: 80,
  rows: 24,
  lastDesktopSize: { cols: 80, rows: 24 },
  state: "running",
};

test("CLIは実行中・承認待ち・質問待ちを確認し、入力待ちや再開待ちは閉じる", () => {
  const cli: TerminalSummary = {
    ...shell,
    cli: { id: "cli", name: "CLI" },
    cliStatus: { state: "active", since: 0 },
  };
  assert.equal(terminalWorkState(cli), "running");
  for (const kind of ["approval", "question"] as const) {
    assert.equal(
      terminalWorkState({
        ...cli,
        cliStatus: { state: "waiting", attention: { kind }, since: 1 },
      }),
      kind,
    );
  }
  for (const state of ["idle", "done", "stopped"] as const) {
    assert.equal(
      terminalWorkState({ ...cli, cliStatus: { state, since: 2 } }),
      undefined,
    );
  }
  assert.equal(
    terminalWorkState({ ...cli, cliResumePending: true }),
    undefined,
  );
  assert.equal(terminalWorkState({ ...cli, state: "exited" }), undefined);
  assert.equal(
    terminalWorkState({
      ...cli,
      cliResumePending: true,
      setup: { state: "running" },
    }),
    "running",
  );
});

test("実行コマンドはコマンドとTerminalが実行中の場合だけ確認し、通常のシェルはプロセスを調べる", () => {
  const runCommand = {
    commandId: "build",
    name: "Build",
    command: "make",
    state: "running",
  } as const;
  assert.equal(terminalWorkState({ ...shell, runCommand }), "running");
  assert.equal(
    terminalWorkState({
      ...shell,
      runCommand: { ...runCommand, state: "exited" },
    }),
    undefined,
  );
  assert.equal(
    terminalWorkState({ ...shell, runCommand, state: "exited" }),
    undefined,
  );
  assert.equal(terminalWorkState(shell), "check-shell");
  assert.equal(terminalWorkState({ ...shell, state: "exited" }), undefined);
});
