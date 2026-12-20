import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalTerminalName,
  disambiguateWorktreeLabels,
  duplicateTerminalNumbers,
  terminalClosePreview,
  withTerminalNumber,
  type NumberedCloseItem,
  type NumberedTerminal,
} from "./terminal-disambiguation.ts";

const started = Date.UTC(2026, 0, 1, 10, 10, 10);
function terminal(
  id: string,
  displayNumber?: number,
  fields: Partial<NumberedTerminal> = {},
): NumberedTerminal {
  return {
    id,
    displayNumber,
    createdAt: started,
    title: "Bash",
    shell: "bash",
    cwd: "/repo",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    ...fields,
  };
}

test("開始時刻・状態や種類が違っても同じ表示名を絞り込み前に区別する", () => {
  const cli = { id: "codex", name: "Codex" };
  const terminals = [
    terminal("shell", 1, { state: "running" }),
    terminal("solo", 2, { cli, title: " | Bash ", state: "exited" }),
    terminal("parent", 3, {
      cli,
      title: "Codex",
      teamConversation: "plan",
      teamGoal: " Bash ",
      createdAt: started + 12_000,
      cliStatus: { state: "active", since: started },
    }),
    terminal("command", 4, {
      title: "build",
      createdAt: started + 120_000,
      runCommand: {
        commandId: "cmd",
        command: "bash",
        name: "Bash",
        state: "running",
      },
    }),
  ];
  const numbers = duplicateTerminalNumbers(terminals);
  assert.deepEqual(
    numbers,
    new Map([
      ["shell", 1],
      ["solo", 2],
      ["parent", 3],
      ["command", 4],
    ]),
  );
  const visible = terminals.filter(
    (item) => item.cliStatus?.state === "active",
  );
  assert.deepEqual(
    visible.map(({ id }) => numbers.get(id)),
    [3],
  );
});

test("作成したworktreeごとに判定し、移動後の作業ディレクトリ・子・前の親を含めない", () => {
  const moved = terminal("moved", 7, {
    worktreePath: "C:\\Repo\\",
    cwd: "/repo",
  });
  const original = terminal("other", 12, { cwd: "c:/repo" });
  const numbers = duplicateTerminalNumbers(
    [
      moved,
      original,
      terminal("separate", 1),
      terminal("child", 2, { teamChild: "task" }),
      terminal("known-child", 3),
      terminal("old", 4, {
        teamConversation: "previous",
        teamPreviousParent: true,
      }),
    ],
    { childTerminalIds: new Set(["known-child"]) },
  );
  assert.deepEqual(
    numbers,
    new Map([
      ["moved", 7],
      ["other", 12],
    ]),
  );
});

test("チームの目標、CLIの題名、チーム名、CLI名、シェル名の順で表示名を決める", () => {
  const parent = terminal("parent", 3, {
    teamConversation: "plan",
    teamName: " Review ",
    teamGoal: " Ship ",
    cli: { id: "codex", name: "Codex" },
    title: " | Fix links ",
  });
  const shellLabel = (id: string) => (id === "bash" ? "Bash" : id);
  const title = (fields: Partial<NumberedTerminal>) =>
    canonicalTerminalName({ ...parent, ...fields }, shellLabel);
  assert.equal(title({}), "Ship");
  assert.equal(title({ teamGoal: "  " }), "Fix links");
  assert.equal(title({ teamGoal: "", title: "Codex" }), "Review");
  assert.equal(title({ teamGoal: "", title: "bash" }), "Review");
  assert.equal(title({ teamGoal: "", title: "", teamName: "" }), "Codex");
  assert.equal(
    title({ teamGoal: "", title: "", teamName: "", cli: undefined }),
    "Bash",
  );
  assert.equal(title({ teamConversation: undefined, title: "bash" }), "bash");
  assert.equal(title({ teamConversation: undefined, title: " | " }), "Codex");
  assert.equal(
    title({ teamConversation: undefined, title: "", cli: undefined }),
    "Bash",
  );
});

test("OSCで題名が変わると重複を再判定し、題名中の番号も固定番号も保持する", () => {
  const first = terminal("first", 8, { title: "Review #2" });
  const second = terminal("second", 2, { title: "Review #2" });
  const renamed = { ...second, title: "Test" };
  assert.equal(duplicateTerminalNumbers([first, renamed]).size, 0);
  const numbers = duplicateTerminalNumbers([first, second]);
  assert.equal(
    withTerminalNumber(second.title, numbers.get(second.id)),
    "Review #2 #2",
  );
  assert.equal(numbers.get(first.id), 8);
  assert.equal(
    duplicateTerminalNumbers([
      first,
      renamed,
      terminal("third", 9, { title: "Test" }),
    ]).get(second.id),
    2,
  );
});

test("番号を返さないHostでは同じworktreeで個別に閉じられる全件の作成順を使う", () => {
  const numbers = duplicateTerminalNumbers(
    [
      terminal("b"),
      terminal("c", undefined, { createdAt: started - 1, title: "Zsh" }),
      terminal("a"),
      terminal("0", undefined, { cwd: "/other" }),
      terminal("1", undefined, { teamChild: "task" }),
      terminal("2", undefined, { teamPreviousParent: true }),
      terminal("3"),
    ],
    { childTerminalIds: new Set(["3"]) },
  );
  assert.deepEqual(
    numbers,
    new Map([
      ["a", 2],
      ["b", 3],
    ]),
  );
});

test("一括終了では一覧と確認対象をIDで照合し、再確認で新たに重複する選択解除済みの行にも番号を表示する", () => {
  const item = (
    id: string,
    name: string,
    displayNumber?: number,
  ): NumberedCloseItem => ({
    id,
    name,
    displayNumber,
    worktreePath: "/repo",
    createdAt: started,
  });
  const list = {
    terminals: [
      terminal("a", 6, { title: "" }),
      terminal("b", 7, { title: "Test" }),
      terminal("c", 8, { title: "Deploy" }),
      terminal("d", 9),
    ],
    shells: [{ id: "bash", label: "Bash" }],
    defaultShell: "bash",
    homeDirectory: "/home",
  };
  const preview = terminalClosePreview(
    [
      item("a", "bash"),
      item("b", "Test"),
      item("c", "Deploy"),
      item("e", "Zsh", 10),
    ],
    list,
    new Set(),
  );
  assert.equal(preview.items[0].name, "Bash");
  assert.equal(preview.displayNumbers.get("a"), 6);
  assert.equal(preview.displayNumbers.has("b"), false);
  assert.equal(preview.displayNumbers.has("c"), false);
  preview.selectedIds.delete("c");
  const revised = terminalClosePreview(
    [item("a", "Changed"), item("b", "Deploy"), item("e", "Deploy", 10)],
    list,
    new Set(),
    preview,
  );
  assert.deepEqual(revised.selectedIds, new Set(["a", "b", "e"]));
  assert.deepEqual(
    revised.items.map(({ id }) => revised.displayNumbers.get(id)),
    [6, 7, 10, 8],
  );
});

test("重複するworktree名だけに、区別できる範囲で親フォルダーを含める", () => {
  const labels = disambiguateWorktreeLabels(
    [
      { path: "/repo", branch: "main" },
      { path: "/repo-preview" },
      { path: "/a/feature", branch: "fix" },
      { path: "/b/feature", branch: "fix" },
      { path: "/other", branch: "fix" },
      { path: "D:\\Repo\\One", branch: "release" },
      { path: "D:\\Repo\\Two", branch: "release" },
    ],
    "/repo",
  );
  assert.deepEqual(labels, {
    "/repo": "main",
    "/repo-preview": "preview",
    "/a/feature": "fix · a/feature",
    "/b/feature": "fix · b/feature",
    "/other": "fix · other",
    "d:/repo/one": "release · One",
    "d:/repo/two": "release · Two",
  });
});
