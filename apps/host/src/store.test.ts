import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { HostStore, type StoredTerminal } from "./store.ts";

function terminal(
  id: string,
  worktreePath: string | undefined,
  createdAt: number,
): StoredTerminal {
  return {
    id,
    shell: "sh",
    cwd: "/current",
    worktreePath,
    title: "Terminal",
    state: "running",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    imageSequence: 0,
    snapshot: null,
    createdAt,
  };
}

test("Terminalの表示番号は末尾のスラッシュを無視してworktreeごとに割り当てる", (t) => {
  const store = new HostStore(":memory:");
  t.after(() => store.close());
  store.putTerminal(terminal("a", "/project", 1));
  store.putTerminal(terminal("b", "/project/", 2));
  store.putTerminal(terminal("other", "/other", 3));
  assert.deepEqual(
    store.listTerminals().map(({ id, displayNumber }) => [id, displayNumber]),
    [
      ["a", 1],
      ["b", 2],
      ["other", 1],
    ],
  );
});

test("既存のTerminalは子と前の親を除いて作成順に番号を付け、再起動後も番号を保つ", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-terminal-numbers-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "host.sqlite");
  const original = new HostStore(path);
  try {
    original.putTerminal(terminal("b", "/current/", 3));
    original.putTerminal(terminal("a", undefined, 3));
    original.putTerminal(terminal("parent", "/current", 2));
    original.putTerminal(terminal("worker", "/current", 1));
    original.putTerminal(terminal("previous", "/current", 1));
    original.putTeamConversation({
      id: "conversation",
      terminalId: "parent",
      previousParentTerminalId: "previous",
      teamId: "team",
      teamVersion: 1,
      cwd: "/current",
      parent: {
        id: "candidate",
        cli: "claude",
        model: "",
        tools: [],
        minimum: "",
      },
      instructionFile: "instruction",
    });
    original.putTeamChild({
      id: "child",
      terminalId: "worker",
      conversation: "conversation",
      task: "task",
      title: "Work",
      roleId: "role",
      difficulty: "medium",
      worktree: "parent",
      requestFile: "request",
      reportFiles: [],
      questionFiles: [],
      state: "running",
      createdAt: 1,
    });
  } finally {
    original.close();
  }
  // Reopen a database from before Terminal display numbers were stored.
  using database = new DatabaseSync(path);
  database.exec(
    "DROP TABLE terminal_display_numbers; DROP TABLE worktree_terminal_sequences",
  );
  const updated = new HostStore(path);
  try {
    assert.deepEqual(
      updated
        .listTerminals()
        .map(({ id, displayNumber }) => [id, displayNumber]),
      [
        ["previous", undefined],
        ["worker", undefined],
        ["parent", 1],
        ["a", 2],
        ["b", 3],
      ],
    );
    updated.removeTerminal("parent");
    updated.removeTerminal("b");
  } finally {
    updated.close();
  }
  const reopened = new HostStore(path);
  try {
    assert.equal(reopened.terminal("a")?.displayNumber, 2);
    reopened.putTerminal(terminal("new", "/current", 4));
    assert.equal(reopened.terminal("new")?.displayNumber, 4);
    reopened.removeTerminal("a");
    reopened.removeTerminal("new");
    reopened.putTerminal(terminal("reset", "/current", 5));
    assert.equal(reopened.terminal("reset")?.displayNumber, 1);
  } finally {
    reopened.close();
  }
});

test("操作結果は期限を過ぎると再送に使われない", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-operation-expiration-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "host.sqlite");
  const store = new HostStore(path);
  const clientPublicKey = "a".repeat(64);
  const fresh = { clientPublicKey, operationId: randomUUID() };
  const expired = { clientPublicKey, operationId: randomUUID() };
  const result = { value: "saved" };
  const past = Date.now() - 25 * 60 * 60 * 1000;
  using database = new DatabaseSync(path);
  try {
    store.saveTerminalOperationResult(expired, result);
    store.saveTerminalOperationResult(fresh, result);
    database
      .prepare(
        "UPDATE operation_results SET created_at = ? WHERE operation_id = ?",
      )
      .run(past, expired.operationId);
    assert.equal(store.terminalOperationResult(expired), undefined);
    assert.deepEqual(store.terminalOperationResult(fresh), result);
  } finally {
    store.close();
  }

  const reopened = new HostStore(path);
  try {
    assert.equal(reopened.terminalOperationResult(expired), undefined);
    assert.deepEqual(reopened.terminalOperationResult(fresh), result);
  } finally {
    reopened.close();
  }
});

test("旧スキーマの操作結果を削除して起動し、操作結果を保存できる", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-operation-migration-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "host.sqlite");
  const clientPublicKey = "a".repeat(64);
  using database = new DatabaseSync(path);
  database.exec(`CREATE TABLE operation_results (
    client_public_key TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY (client_public_key, operation_id)
  )`);
  database
    .prepare("INSERT INTO operation_results VALUES (?, ?, ?)")
    .run(
      clientPublicKey,
      randomUUID(),
      JSON.stringify({ invite: { secret: "old-test-secret" } }),
    );

  const store = new HostStore(path);
  try {
    assert.deepEqual(
      database.prepare("SELECT result_json FROM operation_results").all(),
      [],
    );
    const context = { clientPublicKey, operationId: randomUUID() };
    const result = { value: "saved" };
    store.saveTerminalOperationResult(context, result);
    assert.deepEqual(store.terminalOperationResult(context), result);
  } finally {
    store.close();
  }
});

test("途中で失敗したトランザクションはチームとほかの設定の両方を戻す", () => {
  const store = new HostStore(":memory:");
  const context = { clientPublicKey: "device", operationId: randomUUID() };
  try {
    store.saveListeningPort(4000);
    assert.throws(
      () =>
        store.transaction(() => {
          const result = store.teamOperation(context, "teams.create", {
            template: "minimal",
          });
          assert.ok(result.ok);
          store.saveListeningPort(5000);
          throw new Error("abort changes");
        }),
      /abort changes/u,
    );
    assert.equal(store.listeningPort(), 4000);
    assert.deepEqual(store.listTeams().teams, []);
    assert.equal(store.replayOperation(context), undefined);

    store.transaction(() => {
      store.saveListeningPort(6000);
      assert.throws(
        () =>
          store.transaction(() => {
            store.saveListeningPort(7000);
            throw new Error("abort nested changes");
          }),
        /abort nested changes/u,
      );
    });
    assert.equal(store.listeningPort(), 6000);
  } finally {
    store.close();
  }
});

test("チーム一覧の定義・履歴・非表示設定は個別の読み取りと一致し、現在の会話を数える", () => {
  const store = new HostStore(":memory:");
  const context = () => ({
    clientPublicKey: "device",
    operationId: randomUUID(),
  });
  try {
    const create = (name: string) => {
      const result = store.teamOperation(context(), "teams.create", {
        template: "minimal",
        name,
      });
      assert.ok(result.ok);
      return result.result.saved;
    };
    const z = create("Z");
    const a = create("A");
    assert.ok(
      store.teamOperation(context(), "teams.save", {
        teamId: z.id,
        definition: { ...z, description: "updated" },
      }).ok,
    );
    assert.ok(
      store.teamOperation(context(), "teams.hidden.set", {
        teamId: a.id,
        hidden: true,
      }).ok,
    );
    const terminalId = randomUUID();
    store.putTerminal({
      id: terminalId,
      shell: "sh",
      cwd: "/",
      title: "team",
      state: "running",
      cols: 80,
      rows: 24,
      lastDesktopSize: { cols: 80, rows: 24 },
      restartPending: false,
      imageSequence: 0,
      snapshot: null,
      createdAt: 1,
    });
    for (const id of [terminalId, randomUUID()]) {
      store.putTeamConversation({
        id: randomUUID(),
        terminalId: id,
        teamId: z.id,
        teamVersion: z.version,
        cwd: "/",
        parent: z.parent,
        instructionFile: "request.md",
      });
    }
    assert.deepEqual(store.listTeams().teams, [
      { ...store.readTeam(a.id), conversationCount: 0 },
      { ...store.readTeam(z.id), conversationCount: 1 },
    ]);
  } finally {
    store.close();
  }
});

test("saved team terminal identities follow replacement, clearing and removal", () => {
  const store = new HostStore(":memory:");
  try {
    const conversation = {
      id: "conversation",
      terminalId: "parent",
      teamId: "team",
      teamVersion: 1,
      cwd: "/project",
      parent: {
        id: "candidate",
        cli: "claude",
        model: "",
        tools: [],
        minimum: "",
      },
      instructionFile: "instruction",
    };
    const child = {
      id: "child",
      task: "task",
      conversation: conversation.id,
      title: "Work",
      roleId: "role",
      difficulty: "medium" as const,
      worktree: "none",
      requestFile: "request",
      reportFiles: [],
      questionFiles: [],
      state: "finished" as const,
      createdAt: 1,
    };
    store.putTeamChild({ ...child, terminalId: "first" });
    store.putTeamConversation(conversation);
    assert.deepEqual(store.teamChildIdentityByTerminal("first"), {
      child: child.id,
      conversation: conversation.id,
    });
    assert.deepEqual(store.teamConversationByTerminal("parent"), conversation);
    assert.deepEqual(store.teamConversation(conversation.id), conversation);
    assert.throws(
      () =>
        store.transaction(() => {
          store.putTeamChild({ ...child, terminalId: "rolled-back" });
          store.putTeamConversation({
            ...conversation,
            terminalId: "rolled-back",
          });
          assert.equal(
            store.teamChildIdentityByTerminal("rolled-back")?.child,
            child.id,
          );
          assert.equal(
            store.teamConversationByTerminal("rolled-back")?.id,
            conversation.id,
          );
          throw new Error("rollback");
        }),
      /rollback/u,
    );
    assert.equal(store.teamChildIdentityByTerminal("rolled-back"), undefined);
    assert.equal(store.teamChildIdentityByTerminal("first")?.child, child.id);
    assert.equal(store.teamConversationByTerminal("rolled-back"), undefined);
    assert.deepEqual(store.teamConversationByTerminal("parent"), conversation);
    store.putTeamChild({ ...child, terminalId: "second" });
    assert.equal(store.teamChildIdentityByTerminal("first"), undefined);
    assert.equal(store.teamChildIdentityByTerminal("second")?.child, child.id);
    store.putTeamChild(child);
    assert.equal(store.teamChildIdentityByTerminal("second"), undefined);
    store.putTeamChild({ ...child, terminalId: "third" });
    store.removeTeamChild(child.id);
    assert.equal(store.teamChildIdentityByTerminal("third"), undefined);
    store.putTeamConversation({ ...conversation, terminalId: "new-parent" });
    assert.equal(store.teamConversationByTerminal("parent"), undefined);
    assert.equal(
      store.teamConversation(conversation.id)?.terminalId,
      "new-parent",
    );
    assert.equal(
      store.teamConversationByTerminal("new-parent")?.id,
      conversation.id,
    );
    store.removeTeamConversation(conversation.id);
    assert.equal(store.teamConversationByTerminal("new-parent"), undefined);
    assert.equal(store.teamConversation(conversation.id), undefined);
  } finally {
    store.close();
  }
});

test("a checkpoint recovers the latest terminal metadata and screen without recreating a removed terminal", () => {
  const store = new HostStore(":memory:");
  try {
    const terminal = {
      id: "terminal",
      shell: "sh",
      cwd: "/",
      title: "Terminal",
      state: "running" as const,
      cols: 80,
      rows: 24,
      lastDesktopSize: { cols: 80, rows: 24 },
      restartPending: false,
      imageSequence: 0,
      snapshot: null,
      createdAt: 1,
    };
    store.putTerminal(terminal);
    store.setTerminalImageSequence(terminal.id, 2);
    const snapshot = {
      snapshotAnsi: "saved",
      scrollbackAnsi: "",
      rehydrateSequences: "",
      modes: {
        bracketedPaste: false,
        mouseTracking: false,
        mouseTrackingMode: "none" as const,
        sgrMouseMode: false,
        sgrMousePixelsMode: false,
        applicationCursor: false,
        alternateScreen: false,
        kittyKeyboardFlags: 0,
      },
      cols: 101,
      rows: 31,
    };
    // A summary write may have failed, leaving the new metadata only in memory.
    const checkpoint = {
      ...terminal,
      shell: "bash",
      cwd: "/project",
      title: "New title",
      state: "exited" as const,
      cols: 101,
      rows: 31,
      lastDesktopSize: { cols: 101, rows: 31 },
      exitCode: 23,
      restartPending: true,
      snapshot,
    };
    store.putTerminalCheckpoint(checkpoint);
    assert.deepEqual(store.terminal(terminal.id), {
      ...checkpoint,
      displayNumber: 1,
      imageSequence: 2,
    });
    store.removeTerminal(terminal.id);
    store.putTerminalCheckpoint(checkpoint);
    assert.equal(store.terminal(terminal.id), undefined);
  } finally {
    store.close();
  }
});
