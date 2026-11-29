import assert from "node:assert/strict";
import test from "node:test";
import { parseMacosForeground } from "./linux-foreground.ts";
import { parseMacosCommand } from "./shell-activity.ts";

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
