import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { HostStore } from "../store.ts";
import { TerminalManager } from "../terminal/manager.ts";
import { stopTerminalDaemon } from "../terminal/daemon/launch.ts";
import { TeamManager } from "./manager.ts";

// A saved conversation with completed children is a normal Board after a Host
// restart. Count actual SELECTs, without replacing the returned SQLite rows.
test("board, children, list and records read saved identities without repeatedly scanning children or loading screens", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-team-board-"));
  const store = new HostStore(join(root, "host.sqlite"));
  let terminals: TerminalManager | undefined;
  let teams: TeamManager | undefined;
  t.after(async () => {
    await teams?.close();
    await terminals?.close();
    await stopTerminalDaemon(root);
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const context = { clientPublicKey: "test", operationId: randomUUID() };
  const created = store.teamOperation(context, "teams.create", {
    template: "minimal",
    name: "Board",
  });
  assert.ok(created.ok);
  const team = created.result.saved;
  const instructions = join(root, "instructions.md");
  const session = join(root, "session.jsonl");
  await writeFile(instructions, "Team instructions");
  await writeFile(
    session,
    JSON.stringify({
      type: "event_msg",
      payload: {
        type: "token_count",
        info: { total_token_usage: { input_tokens: 10, output_tokens: 2 } },
      },
    }) + "\n",
  );
  const conversation = {
    id: "conversation",
    terminalId: "parent",
    teamId: team.id,
    teamVersion: team.version,
    cwd: root,
    parent: team.parent,
    instructionFile: instructions,
  };
  store.putTeamConversation(conversation);
  const savedTerminal = (id: string, resumePending: boolean) => {
    store.putTerminal({
      id,
      shell: "sh",
      cwd: root,
      title: id,
      state: "error",
      exitCode: 1,
      cols: 80,
      rows: 24,
      lastDesktopSize: { cols: 80, rows: 24 },
      restartPending: false,
      imageSequence: 0,
      snapshot: null,
      createdAt: 1,
    });
    store.setTerminalCli(id, {
      cli: { id: "codex", name: "Codex", icon: { light: "codex.svg" } },
      command: "codex",
      session: { id, file: session },
      resumePending,
    });
  };
  savedTerminal("parent", true);
  for (const id of ["first", "second", "third", "deleted"]) {
    if (id !== "deleted") savedTerminal(id, false);
    store.putTeamTask({
      id,
      conversation: conversation.id,
      roleId: "role",
      difficulty: "medium",
      revisions: [],
      questions: 0,
    });
    store.putTeamChild({
      id,
      terminalId: id,
      task: id,
      conversation: conversation.id,
      title: id,
      roleId: "role",
      difficulty: "medium",
      worktree: "none",
      requestFile: instructions,
      reportFiles: [],
      questionFiles: [],
      createdAt: 1,
      state: "finished",
    });
  }
  terminals = await TerminalManager.create(store, () => {}, root);
  teams = await TeamManager.create(store, terminals, root);
  const stats = { children: 0, screens: 0 };
  const prepare = DatabaseSync.prototype.prepare;
  const observed = t.mock.method(
    DatabaseSync.prototype,
    "prepare",
    function (this: DatabaseSync, sql: string) {
      if (/SELECT\s+value_json\s+FROM\s+team_children\s*$/iu.test(sql))
        stats.children++;
      if (
        /SELECT\s+(?:\*|[^;]*\bsnapshot_json\b)[^;]*\sFROM\s+terminals\b/iu.test(
          sql,
        )
      )
        stats.screens++;
      return prepare.call(this, sql);
    },
  );
  try {
    const board = await teams.board(root);
    assert.deepEqual(
      board.agents
        .map(({ id, terminalId, state }) => ({
          id,
          terminalId,
          state,
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      ["deleted", "first", "second", "third"].map((id) => ({
        id,
        terminalId: id,
        state: "finished",
      })),
    );
    const boards = teams.boards().boards;
    assert.equal(boards.length, 1);
    assert.equal(boards[0]?.conversation, conversation.id);
    assert.deepEqual(
      boards[0]?.children.map((child) => child.state),
      Array(4).fill("finished"),
    );
    assert.deepEqual(
      teams
        .listChildren()
        .children.map((child) => child.id)
        .sort(),
      ["deleted", "first", "second", "third"],
    );
    const visible = terminals.publicList();
    assert.ok(visible.ok);
    assert.deepEqual(
      visible.result.terminals.map((row) => row.id),
      ["parent"],
    );
    const list = terminals.list();
    assert.ok(list.ok);
    const summaries = list.result.terminals;
    assert.deepEqual(
      summaries
        .filter((row) => row.teamChild)
        .map((row) => row.teamChild)
        .sort(),
      ["first", "second", "third"],
    );
    const parent = summaries.find((row) => row.id === "parent");
    assert.equal(parent?.teamConversation, conversation.id);
    assert.equal(parent?.teamName, team.name);
    assert.equal(parent?.cliResumePending, true);
    assert.deepEqual(
      teams.records({}).tasks.map((task) => task.parentTerminalId),
      Array(4).fill("parent"),
    );
    assert.deepEqual(await terminals.sessionTokens("first"), {
      input: 10,
      output: 2,
    });
    assert.ok(stats.children <= 1, "children should be scanned at most once");
    assert.equal(
      stats.screens,
      0,
      "metadata queries must not read snapshot_json",
    );
  } finally {
    observed.mock.restore();
  }
});
