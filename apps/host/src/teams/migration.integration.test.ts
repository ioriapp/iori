import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { parseTerminalFinalScreenResult } from "@iori/protocol";
import type { HostServices } from "../handlers/context.ts";
import { finalScreen } from "../handlers/terminal.ts";
import { HostStore } from "../store.ts";
import { terminalScreen } from "../store/final-screens.ts";
import { closeTerminal } from "../terminal/close-all.ts";
import { HeadlessEmulator } from "../terminal/daemon/headless-emulator.ts";
import { stopTerminalDaemon } from "../terminal/daemon/launch.ts";
import { TerminalManager } from "../terminal/manager.ts";
import { WorktreeRemover } from "../worktree-removal.ts";
import { TeamManager } from "./manager.ts";
import { migrateFinalScreens } from "./migration.ts";
import type { TeamChild } from "./records.ts";

const operation = () => ({
  clientPublicKey: "test",
  operationId: randomUUID(),
});

async function fixture(t: TestContext) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "iori-archive-")));
  const path = join(root, "host.sqlite");
  const store = new HostStore(path);
  const db = new DatabaseSync(path);
  let terminalManager: TerminalManager | undefined;
  let teamManager: TeamManager | undefined;
  t.after(async () => {
    await teamManager?.close();
    await terminalManager?.close();
    if (terminalManager) await stopTerminalDaemon(root);
    db.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const emulator = new HeadlessEmulator({ cols: 30, rows: 2 });
  await emulator.write("first\r\nsecond\r\nthird\r\nlast");
  const { scrollbackLines: _lines, ...snapshot } = emulator.getSnapshot();
  emulator.dispose();
  const file = join(root, "team-files", "child", "revise.md");
  await mkdir(join(root, "team-files", "child"), { recursive: true });
  await writeFile(file, "Please revise");
  function terminal(id: string, cwd = root) {
    store.putTerminal({
      id,
      cwd,
      shell: "sh",
      title: id,
      state: "error",
      exitCode: 1,
      cols: 30,
      rows: 2,
      lastDesktopSize: { cols: 30, rows: 2 },
      snapshot,
      createdAt: 1,
      imageSequence: 0,
    });
    store.setTerminalCli(id, {
      cli: { id: "cli", name: "Original" },
      command: "cli",
      session: { id: "session-" + id },
    });
  }
  function conversation(id: string, cwd = root) {
    store.putTeamConversation({
      id,
      terminalId: id,
      teamId: "team",
      teamVersion: 1,
      cwd,
      parent: { id: "parent", cli: "cli", tools: [], model: "", minimum: "" },
      instructionFile: file,
    });
  }
  function child(
    id: string,
    conversation: string,
    state: TeamChild["state"],
    cwd = root,
  ) {
    store.putTeamTask({
      id,
      currentChild: id,
      conversation,
      roleId: "role",
      difficulty: "medium",
      revisions: [{ child: id, at: 2, file }],
      questions: 0,
    });
    store.putTeamChild({
      id,
      task: id,
      terminalId: id,
      conversation,
      roleId: "role",
      difficulty: "medium",
      candidate: { id: "candidate", cli: "cli" },
      title: id,
      createdAt: 1,
      reportFiles: [],
      questionFiles: [],
      requestFile: file,
      state,
      cwd,
      worktree: "parent",
      ...(state === "stopped" ? { stoppedBy: "parent" as const } : {}),
    });
    terminal(id, cwd);
  }
  async function start() {
    terminalManager = await TerminalManager.create(store, () => {}, root);
    teamManager = await TeamManager.create(store, terminalManager, root);
    return { root, store, terminalManager, teamManager } as HostServices;
  }
  return { root, store, db, terminal, conversation, child, start, file };
}

test("最後の画面を更新・取得・削除でき、読み取りは保存画面と未移行の終了画面の履歴を制限する", async (t) => {
  const { store, terminal } = await fixture(t);
  terminal("saved");
  const fallback = await finalScreen(store, { terminalId: "saved" });
  assert.ok(fallback.ok);
  const entry = terminalScreen(store, "saved")!;
  store.putFinalScreen(entry);
  store.removeTerminal("saved");
  assert.deepEqual(await finalScreen(store, { terminalId: "saved" }), fallback);
  store.putFinalScreen({ ...entry, title: "Updated" });
  const { snapshot: _snapshot, ...metadata } = entry;
  assert.deepEqual(store.getFinalScreenMeta("saved"), {
    ...metadata,
    title: "Updated",
  });
  assert.ok(store.hasFinalScreenCliSession("cli", "session-saved"));
  assert.deepEqual(store.listFinalScreenCliSessions(), [
    { cliId: "cli", sessionId: "session-saved" },
  ]);
  const clipped = await finalScreen(store, {
    terminalId: "saved",
    snapshotMaxLines: 1,
  });
  assert.ok(clipped.ok);
  const result = parseTerminalFinalScreenResult(clipped.result);
  assert.equal(result.title, "Updated");
  assert.equal(result.truncated, true);
  assert.match(result.snapshotAnsi, /last/u);
  assert.doesNotMatch(result.snapshotAnsi, /first/u);
  assert.deepEqual(
    await finalScreen(store, { terminalId: "saved", snapshotMaxBytes: 1 }),
    { ok: false, error: { code: "read_failed" } },
  );
  store.deleteFinalScreen("saved");
  assert.deepEqual(await finalScreen(store, { terminalId: "saved" }), {
    ok: false,
    error: { code: "invalid_request" },
  });
});

test("親の有無を問わず完了子と直前親、親のない非稼働の子だけを移し、再起動時に残った資源を回収する", async (t) => {
  const { root, store, terminal, conversation, child } = await fixture(t);
  conversation("present");
  terminal("present");
  conversation("missing");
  conversation("daemon");
  store.putTeamConversation({
    ...store.teamConversation("present")!,
    previousParentTerminalId: "old",
  });
  terminal("old");
  child("done", "present", "finished");
  child("orphan", "missing", "finished");
  child("stopped", "missing", "stopped");
  child("reported", "missing", "reported");
  child("failed", "missing", "failed");
  child("running", "missing", "running");
  child("alive", "missing", "reported");
  child("active-parent", "daemon", "failed");
  child("resumable", "present", "stopped");
  child("pending", "missing", "finished");
  store.setTerminalCli("pending", {
    ...store.terminalCli("pending")!,
    resumePending: true,
  });
  child("empty", "missing", "finished");
  store.putTerminal({ ...store.terminal("empty")!, snapshot: null });
  child("duplicate", "missing", "finished");
  store.putTeamChild({
    ...store.teamChildren().find((c) => c.id === "duplicate")!,
    id: "duplicate-ref",
  });
  const removed: string[] = [];
  const run = () =>
    migrateFinalScreens(
      store,
      root,
      [
        { id: "alive", live: true },
        { id: "reported", live: false },
        { id: "daemon", live: false },
      ],
      async (id) => {
        removed.push(id);
      },
    );
  await run();
  assert.deepEqual(store.listFinalScreenIds().sort(), [
    "done",
    "failed",
    "old",
    "orphan",
    "reported",
    "stopped",
  ]);
  assert.deepEqual(removed.sort(), store.listFinalScreenIds().sort());
  removed.length = 0;
  assert.equal(store.getFinalScreenMeta("old")?.cliSessionId, undefined);
  assert.equal(
    store.getFinalScreenMeta("orphan")?.cliSessionId,
    "session-orphan",
  );
  assert.equal(
    store.teamChildren().find((c) => c.id === "done")?.candidate?.cliName,
    "Original",
  );
  assert.equal(store.terminalSummary("done"), undefined);
  for (const id of [
    "present",
    "running",
    "alive",
    "active-parent",
    "resumable",
    "pending",
    "empty",
    "duplicate",
  ])
    assert.ok(store.terminalSummary(id), id);
  const directory = join(root, "terminal-images", "done");
  await mkdir(directory, { recursive: true });
  await run();
  assert.deepEqual(removed, ["reported"]);
  await assert.rejects(stat(directory), { code: "ENOENT" });
  const backups = (await readdir(root)).filter((f) =>
    f.startsWith("host.sqlite.backup-pre-final-screens"),
  );
  assert.equal(backups.length, 1);
  const path = join(root, backups[0]!);
  if (process.platform !== "win32")
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    assert.ok(copy.prepare("SELECT id FROM terminals WHERE id = 'done'").get());
  } finally {
    copy.close();
  }
});

test("無関係な既存の外部キー違反があっても、壊れた控えを作り直して画面を移行する", async (t) => {
  const { root, store, db, conversation, child } = await fixture(t);
  conversation("missing");
  child("one", "missing", "finished");
  db.exec(`PRAGMA foreign_keys = OFF;
    INSERT INTO automation_issue_start VALUES ('missing', 1);
    PRAGMA foreign_keys = ON`);
  const path = join(root, "host.sqlite.backup-pre-final-screens");
  await writeFile(path, "broken");
  await migrateFinalScreens(store, root, [], async () => {});
  assert.ok(store.hasFinalScreen("one"));
  const copy = new DatabaseSync(path, { readOnly: true });
  try {
    assert.ok(copy.prepare("SELECT id FROM terminals WHERE id = 'one'").get());
  } finally {
    copy.close();
  }
});

test("移行後の照合に失敗すると全件を戻し、再試行でも最初の控えだけを保つ", async (t) => {
  const { root, store, db, conversation, child } = await fixture(t);
  conversation("missing");
  child("one", "missing", "finished");
  child("two", "missing", "stopped");
  db.exec(`CREATE TRIGGER lose_screen AFTER INSERT ON team_final_screens
    WHEN NEW.terminal_id='two' BEGIN UPDATE team_final_screens SET snapshot_json='' WHERE terminal_id='two'; END`);
  const retry = () =>
    assert.rejects(
      migrateFinalScreens(store, root, [{ id: "one", live: false }], async () =>
        assert.fail(),
      ),
      /verification failed/u,
    );
  await retry();
  assert.deepEqual(store.listFinalScreenIds(), []);
  assert.equal(store.listTerminals().length, 2);
  assert.equal(store.teamChildren()[0]?.candidate?.cliName, undefined);
  child("later", "missing", "finished");
  await retry();
  const backups = (await readdir(root)).filter((f) =>
    f.startsWith("host.sqlite.backup-pre-final-screens"),
  );
  assert.deepEqual(backups, ["host.sqlite.backup-pre-final-screens"]);
  const copy = new DatabaseSync(join(root, backups[0]!), { readOnly: true });
  try {
    assert.equal(
      copy.prepare("SELECT id FROM terminals WHERE id = 'later'").get(),
      undefined,
    );
  } finally {
    copy.close();
  }
});

test("親を閉じる途中で子の停止に失敗しても全端末が残り、再確認後にまとめて保存する", async (t) => {
  const { store, db, terminal, conversation, child, start } = await fixture(t);
  conversation("parent");
  terminal("parent");
  child("first", "parent", "reported");
  child("second", "parent", "question");
  const host = await start();
  const close = () =>
    closeTerminal(host, operation(), {
      terminalId: "parent",
      confirm: true,
      confirmedIds: ["second"],
    });
  db.exec(`CREATE TRIGGER fail_stop BEFORE INSERT ON team_children WHEN NEW.id='second'
    AND json_extract(NEW.value_json,'$.state')='stopped' BEGIN SELECT RAISE(ABORT,'stop failed'); END`);
  assert.equal((await close()).ok, false);
  assert.equal(store.listTerminals().length, 3);
  assert.equal(
    store.teamChildren().find((c) => c.id === "first")?.state,
    "stopped",
  );
  assert.deepEqual(store.listFinalScreenIds(), []);
  db.exec("DROP TRIGGER fail_stop");
  assert.ok((await close()).ok);
  assert.equal(store.listTerminals().length, 0);
  assert.deepEqual(store.listFinalScreenIds().sort(), ["first", "second"]);
  assert.ok(
    store.teamChildren().every((c) => c.stoppedBy === "user" && !c.decision),
  );
});

test("worktree 削除の失敗時は他の会話の子を再開でき、成功後も両会話の履歴と画面が残る", async (t) => {
  const { root, store, terminal, conversation, child, start, file } =
    await fixture(t);
  const main = join(root, "main"),
    path = join(root, "work");
  await mkdir(main);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=iori test",
        "-c",
        "user.email=test@example.invalid",
        ...args,
      ],
      { cwd: main },
    );
  git("init");
  git("commit", "--allow-empty", "-m", "initial");
  git("worktree", "add", "-b", "work", path);
  conversation("inside", path);
  terminal("inside", path);
  conversation("outside", main);
  terminal("outside", main);
  child("local", "inside", "stopped", path);
  child("other", "outside", "reported", path);
  const host = await start();
  const remover = new WorktreeRemover(
    store,
    () => host.terminalManager,
    () => host.teamManager,
    () => () => {},
    () => {},
  );
  const remove = async () => {
    const preview = await remover.preview(path, false);
    return remover.remove(operation(), {
      previewId: preview.id,
      paths: [path],
      branches: [],
    });
  };
  git("worktree", "lock", path);
  assert.equal((await remove()).outcomes[0]?.removed, false);
  assert.ok(store.terminalSummary("inside") && store.terminalSummary("other"));
  assert.equal(
    store.teamChildren().find((c) => c.id === "other")?.state,
    "stopped",
  );
  assert.equal(store.hasFinalScreen("other"), false);
  git("worktree", "unlock", path);
  assert.equal((await remove()).outcomes[0]?.removed, true);
  assert.deepEqual(
    store.listTerminals().map((t) => t.id),
    ["outside"],
  );
  assert.deepEqual(store.listFinalScreenIds().sort(), ["local", "other"]);
  assert.equal(host.teamManager.records({}).tasks.length, 2);
  assert.equal(host.teamManager.boards().boards.length, 1);
  assert.ok(store.teamChildren().every((c) => c.worktreeRemoved));
  assert.equal(
    store.teamChildren().find((c) => c.id === "local")?.stoppedBy,
    "parent",
  );
  const history = await host.teamManager.taskHistory("local");
  assert.equal(history.childTerminalId, "local");
  assert.equal(history.childScreenArchived, true);
  assert.equal(
    history.events.find((e) => e.kind === "Revise")?.body,
    await readFile(file, "utf8"),
  );
});

test("旧履歴は差し戻しの重複と作業場所の削除指示を除き、欠落・時刻不明・引用を保って一度だけ移す", async (t) => {
  const { root, store, db, conversation, child, file } = await fixture(t);
  conversation("parent");
  child("child", "parent", "finished");
  const original = store.teamChildren()[0]!;
  const directory = join(root, "team-files", "child");
  async function write(name: string, text = name) {
    const path = join(directory, name);
    await writeFile(path, text);
    return path;
  }
  const report = await write("report-a.md", "report");
  const requestFile = await write(
    "request.md",
    "combined\n\nParent revise:\noriginal",
  );
  const answer = await write("answer-a.md");
  const question = await write("ask-a.md");
  store.putTeamChild({
    ...original,
    requestFile,
    inputs: [{ at: 3, body: "direct" }],
    messageFiles: [
      file,
      answer,
      await write("discard-test.md"),
      await write("unknown.md"),
    ],
    reportFiles: [report],
    questionFiles: [question, join(directory, "missing.md")],
    questionedAt: 42,
  });
  await mkdir(join(root, "team-files", "next"));
  const next = join(root, "team-files", "next", "request.md");
  await writeFile(next, "handoff");
  store.putTeamChild({
    ...original,
    id: "next",
    createdAt: 4,
    terminalId: undefined,
    requestFile: next,
    quotedReports: [report],
    decision: "reject",
    reason: "reason",
    decidedAt: 5,
  });
  const children = store.teamChildren();
  await store.migrateLegacyRecords(10);
  const page = store.queryTaskEvents("child");
  assert.deepEqual(
    page.events.map((e) => [e.kind, e.at]),
    [
      ["delegated", 1],
      ["revise", 2],
      ["input", 3],
      ["handoff", 4],
      ["decision", 5],
    ],
  );
  assert.deepEqual(
    page.undatedEvents.map((e) => e.kind),
    ["answer", "request", "question", "question", "report"],
  );
  assert.ok(
    page.undatedEvents.every(
      (e) => e.at === undefined && e.replyToEventId === undefined,
    ),
  );
  assert.equal(page.undatedEvents[3]?.contentStatus, "missing");
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM team_task_events WHERE is_legacy_revision=1",
      )
      .get()!.n,
    1,
  );
  const contents = await Promise.all(
    page.events.map((e) =>
      store.readTaskContent("child", { eventId: e.eventId }),
    ),
  );
  assert.deepEqual(
    contents.map((e) => e.text),
    [
      "combined\n\nParent revise:\noriginal",
      "Please revise",
      "direct",
      "handoff",
      "reason",
    ],
  );
  assert.equal(
    (
      await store.readTaskContent("child", {
        eventId: page.events[3]!.eventId,
        section: "quoted",
      })
    ).text,
    "report",
  );
  await store.migrateLegacyRecords(999);
  assert.deepEqual(store.queryTaskEvents("child"), page);
  assert.deepEqual(store.teamChildren(), children);
  assert.equal(store.teamConversation("parent")!.closedAt, undefined);
  assert.equal(
    (
      await store.previewStorageDelete(
        { includeLegacyRevisions: true },
        Date.now(),
      )
    ).affectedTasks,
    0,
  );
});
