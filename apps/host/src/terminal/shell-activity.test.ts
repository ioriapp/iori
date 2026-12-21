import assert from "node:assert/strict";
import test from "node:test";
import { parseMacosForeground } from "./linux-foreground.ts";
import {
  needsWindowsProcesses,
  parseMacosCommand,
  windowsConsoleIds,
  windowsProcessActivity,
} from "./shell-activity.ts";

const bash = {
  ProcessId: 12,
  ParentProcessId: 1,
  Name: "bash.exe",
  ExecutablePath: "C:\\Program Files\\Git\\bin\\bash.exe",
};
const shell = {
  ProcessId: 34,
  ParentProcessId: 12,
  Name: "bash.exe",
  ExecutablePath: "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
};
const consoleIds = (...ids: number[]) =>
  windowsConsoleIds(12, 56, { consoleProcessList: [12, 56, ...ids] });

test("Git Bashの起動プログラムと直下のシェルだけなら再開できる", () => {
  assert.deepEqual(windowsProcessActivity(12, consoleIds(34), [shell, bash]), {
    busy: false,
  });
});

test("Git Bashのシェルから入れ子でbashを起動中は再開しない", () => {
  const parent = { ...bash, ExecutablePath: shell.ExecutablePath };
  assert.deepEqual(
    windowsProcessActivity(12, consoleIds(34), [shell, parent], false),
    { busy: true },
  );
});

test("Git Bashのシェルでコマンドを実行中は再開しない", () => {
  const command = { ProcessId: 78, ParentProcessId: 34, Name: "node.exe" };
  assert.deepEqual(
    windowsProcessActivity(12, consoleIds(34, 78), [shell, bash, command]),
    { busy: true, command: "node" },
  );
});

test("PowerShellやcmdが単独ならプロセス名を取得せずに再開できる", () => {
  assert.deepEqual(windowsProcessActivity(12, consoleIds()), { busy: false });
});

test("名前が不要ならGit Bashの起動プログラムの候補で子が1件の時だけCIMで調べる", () => {
  for (const executable of [
    "powershell.exe",
    "pwsh.exe",
    "cmd.exe",
    shell.ExecutablePath,
  ]) {
    assert.equal(needsWindowsProcesses([34], false, executable), false);
  }
  assert.equal(needsWindowsProcesses([34], false, bash.ExecutablePath), true);
  assert.equal(needsWindowsProcesses([34], false, "bash.exe"), true);
  assert.equal(
    needsWindowsProcesses([34, 78], false, bash.ExecutablePath),
    false,
  );
});

test("Windowsでコンソールやシェルの情報を取得できない時は未観測とする", () => {
  for (const ids of [
    windowsConsoleIds(12, 56, undefined),
    windowsConsoleIds(12, 56, { consoleProcessList: [12] }),
    windowsConsoleIds(12, 56, { consoleProcessList: [12, 56, "34"] }),
    consoleIds(34),
  ]) {
    assert.equal(windowsProcessActivity(12, ids).unknown, true);
  }
});

test("macOSのシェルと前面のプロセスグループが異なる", () => {
  assert.deepEqual(parseMacosForeground("  42   105 ttys001\n"), {
    busy: true,
    foreground: 105,
    tty: "ttys001",
  });
});

test("macOSのシェルが前面を占有している", () => {
  assert.deepEqual(parseMacosForeground("42 42 ttys001\n"), {
    busy: false,
    foreground: 42,
    tty: "ttys001",
  });
});

test("macOSの制御端末が不明でも有効なグループは取得する", () => {
  for (const tty of ["??", "-"]) {
    assert.deepEqual(parseMacosForeground(`42 105 ${tty}\n`), {
      busy: true,
      foreground: 105,
    });
  }
});

test("macOSの前面グループの実行ファイル名だけを返す", () => {
  assert.equal(
    parseMacosCommand("105 /usr/local/bin/my tool\n", 105),
    "my tool",
  );
  assert.equal(
    parseMacosCommand("42 /bin/zsh\n 105 /usr/bin/less\n 105 /bin/cat\n", 105),
    "less",
  );
});

test("macOSのプロセス情報が不正または取得不能なら未観測とする", () => {
  for (const output of [
    "",
    "42",
    "42 -1 ??",
    "0 105 ttys001",
    "42 1e2 ttys001",
    "42 105 ttys001\n43 106 ttys002",
  ]) {
    assert.equal(parseMacosForeground(output), undefined);
  }
  for (const output of ["", "42 /bin/zsh", "105", "not-a-group /bin/cat"]) {
    assert.equal(parseMacosCommand(output, 105), undefined);
  }
});
