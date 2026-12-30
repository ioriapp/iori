import assert from "node:assert/strict";
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { HostStore } from "../store.ts";
import { retentionStart } from "./storage-cleanup.ts";

const day = 86400000;
const now = 1000 * day;
async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "iori-cleanup-"));
  const path = join(root, "host.sqlite");
  const location = join(root, "team-files");
  const store = new HostStore(path);
  const db = new DatabaseSync(path);
  t.after(async () => {
    db.close();
    store.close();
    await rm(root, { recursive: true, force: true });
  });
  const event = {
    conversationId: "parent",
    taskId: "task",
    childId: "child",
    kind: "revise",
    sender: "orchestrator",
  } as const;
  store.putTeamConversation({
    id: "parent",
    terminalId: "terminal",
    teamId: "team",
    teamVersion: 1,
    cwd: root,
    instructionFile: join(location, "parent", "parent.md"),
    parent: { cli: "cli", id: "cli", model: "", minimum: "", tools: [] },
  });
  store.putTeamTask({
    id: "task",
    conversation: "parent",
    difficulty: "medium",
    roleId: "role",
    questions: 0,
    revisions: [],
  });
  store.putTeamChild({
    id: "child",
    task: "task",
    conversation: "parent",
    title: "Task",
    difficulty: "medium",
    roleId: "role",
    worktree: "parent",
    state: "stopped",
    createdAt: 1,
    questionFiles: [],
    reportFiles: [],
    requestFile: "",
  });
  const send = () =>
    store.createEventWithFiles({
      ...event,
      files: [
        { role: "message", data: "revise" },
        { role: "attachment", name: "log", data: "123" },
      ],
    });
  return { store, db, event, root, location, path, send };
}

test("保持期間は明示閉鎖と移行猶予の遅い方から数え、閉鎖不明は残す", () => {
  assert.equal(retentionStart(null, 10), undefined);
  assert.equal(retentionStart(1, null), 1);
  assert.equal(retentionStart(1, 10), 10);
  assert.equal(retentionStart(20, 10), 20);
});

test("旧差し戻しと共有参照を1回だけ数え、移行猶予後も明示した手動削除だけを許す", async (t) => {
  const { store, location } = await fixture(t);
  const dir = join(location, "child");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "revise-old.md");
  await writeFile(file, "old");
  const child = store.teamChildren()[0]!;
  store.putTeamChild({
    ...child,
    messageFiles: [file],
    inputs: [{ at: 3, body: "input" }],
    reason: "reason",
    decision: "reject",
    decidedAt: 4,
  });
  store.putTeamTask({
    ...store.teamTasks()[0]!,
    revisions: [{ child: "child", file, at: 2 }],
  });
  store.putTeamChild({
    ...child,
    id: "second",
    quotedReports: [file],
    state: "waiting",
  });
  store.markConversationClosed("parent", 1, "closed");
  await store.migrateLegacyRecords(now);
  assert.equal(store.teamConversation("parent")!.migrationGraceStartAt, now);
  const late = now + 90 * day;
  assert.equal(
    (await store.deleteStorage({ includeLegacyRevisions: true }, late))
      .deletedBytes,
    0,
  );
  store.putTeamChild({
    ...store.teamChildren().find((c) => c.id === "second")!,
    state: "finished",
  });
  assert.equal(
    (await store.deleteStorage({ includeLegacyRevisions: true }, late - 1))
      .deletedBytes,
    0,
  );
  assert.equal((await store.cleanupStorage(late)).deletedBytes, 0);
  const info = await store.getStorageInfo(late);
  assert.equal(info.totalFiles, 1);
  assert.equal(info.totalBytes, 3);
  assert.equal(info.legacyRevisionsMessages, 1);
  assert.equal(info.legacyRevisionsBytes, 3);
  assert.equal(info.reclaimableBytes, 0);
  const preview = await store.previewStorageDelete(
    { includeLegacyRevisions: true },
    late,
  );
  assert.equal(preview.affectedMessages, 1);
  assert.equal(
    (
      await store.deleteStorage(
        {
          includeLegacyRevisions: true,
          expectedGeneration: preview.generation,
        },
        late,
      )
    ).deletedBytes,
    3,
  );
  const page = store.queryTaskEvents("task");
  assert.equal(
    page.events.find((e) => e.kind === "revise")?.contentStatus,
    "deleted",
  );
  assert.equal(page.events.find((e) => e.kind === "input")?.preview, "input");
  assert.equal(page.participants[0]?.reason, "reason");
});

test("未判定・新しい差し戻し・添付は90日後に整理し、親の指示・不明ファイル・履歴と削除理由を残す", async (t) => {
  const { store, db, send, location } = await fixture(t);
  const { eventId } = await send();
  await mkdir(join(location, "parent"));
  const parent = store.teamConversation("parent")!;
  await writeFile(parent.instructionFile, "1234");
  await writeFile(join(location, "child", "other"), "5");
  assert.equal((await store.cleanupStorage(now)).deletedBytes, 0);
  store.markConversationClosed("parent", now - 90 * day, "explicit");
  store.putTeamConversation(parent);
  assert.equal((await store.cleanupStorage(now - 1)).deletedBytes, 0);
  const info = await store.getStorageInfo(now);
  assert.equal(info.retentionDays, 90);
  assert.equal(info.totalBytes, 14);
  assert.equal(info.totalFiles, 4);
  assert.equal(info.excludedBytes, 5);
  assert.equal(info.excludedFiles, 2);
  assert.equal(info.reclaimableBytes, 9);
  assert.equal(info.reclaimableTasks, 1);
  assert.equal(info.reclaimableAttachments, 1);
  const result = await store.cleanupStorage(now);
  assert.equal(result.deletedBytes, 9);
  assert.equal(result.deletedMessages, 1);
  assert.equal(result.deletedAttachments, 1);
  const page = store.queryTaskEvents("task");
  assert.equal(page.events[0]?.preview, "");
  assert.equal(page.events[0]?.attachments[0]?.contentStatus, "deleted");
  assert.equal(
    (await store.readTaskContent("task", { eventId })).status,
    "deleted",
  );
  assert.equal(
    (await store.searchTaskContent("task", { eventId, query: "revise" })).total,
    0,
  );
  assert.equal(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM team_event_files WHERE preview='' AND deleted_at=? AND deleted_reason='automatic'",
      )
      .get(now)!.n,
    2,
  );
  assert.equal((await store.getStorageInfo(now)).totalBytes, 5);
  assert.equal(await readFile(parent.instructionFile, "utf8"), "1234");
});

test("保留中・再開可能・実行中の原本と、削除直前に保護されたファイルを残す", async (t) => {
  const { store, event } = await fixture(t);
  const { eventId } = await store.createEventWithFiles({
    ...event,
    deliveryStatus: "pending",
    files: [{ role: "message", data: "pending" }],
  });
  store.markConversationClosed("parent", 0, "closed");
  assert.equal((await store.deleteStorage({}, now)).deletedBytes, 0);
  store.updateEventDelivery(eventId, "delivered");
  const child = store.teamChildren()[0]!;
  for (const props of [
    { state: "waiting" as const },
    { state: "running" as const },
    { resumeFile: "resume" },
    { parentNoticePending: true },
  ]) {
    store.putTeamChild({ ...child, ...props });
    assert.equal((await store.cleanupStorage(now)).deletedBytes, 0);
  }
  store.putTeamChild(child);
  let checked = false;
  store.setStorageProtection(() => {
    const previous = checked;
    checked = true;
    return previous;
  });
  const result = await store.deleteStorage({}, now);
  assert.equal(result.deletedBytes, 0);
  assert.equal(result.skippedCount, 1);
  let reading: ReturnType<typeof store.readTaskContent> | undefined;
  store.setStorageProtection(() => {
    reading ??= store.readTaskContent("task", { eventId });
    return false;
  });
  assert.equal((await store.cleanupStorage(now)).skippedCount, 1);
  assert.equal((await reading)?.text, "pending");
});

test("削除対象と保持期間の競合を検出し、自動削除しない場合も指定した期間の手動削除ができる", async (t) => {
  const { store, send } = await fixture(t);
  store.markConversationClosed("parent", now - 30 * day, "closed");
  await send();
  const old = await store.previewStorageRetention({ retentionDays: 30 }, now);
  await send();
  await assert.rejects(
    store.setStorageRetention(
      {
        retentionDays: 30,
        applyImmediately: true,
        expectedGeneration: old.generation,
      },
      now,
    ),
    { code: "file_conflict" },
  );
  assert.equal((await store.getStorageInfo(now)).retentionDays, 90);
  const preview = await store.previewStorageDelete({ olderThanDays: 30 }, now);
  const beforeDisable = await store.getStorageInfo(now);
  await store.setStorageRetention(
    { retentionDays: null, expectedGeneration: beforeDisable.generation },
    now,
  );
  assert.equal((await store.getStorageInfo(now)).retentionDays, null);
  await assert.rejects(
    store.setStorageRetention(
      { retentionDays: 90, expectedGeneration: beforeDisable.generation },
      now,
    ),
    { code: "file_conflict" },
  );
  await assert.rejects(
    store.deleteStorage(
      { olderThanDays: 30, expectedGeneration: preview.generation },
      now,
    ),
    { code: "file_conflict" },
  );
  assert.equal((await store.cleanupStorage(now + 100 * day)).deletedBytes, 0);
  assert.equal((await store.deleteStorage({}, now)).deletedBytes, 0);
  assert.equal(
    (await store.deleteStorage({ olderThanDays: 30 }, now)).deletedBytes,
    18,
  );
  await send();
  const next = await store.previewStorageRetention({ retentionDays: 30 }, now);
  assert.equal(
    (
      await store.setStorageRetention(
        {
          retentionDays: 30,
          applyImmediately: true,
          expectedGeneration: next.generation,
        },
        now,
      )
    ).deleteResult?.deletedBytes,
    9,
  );
  const afterShorten = await store.getStorageInfo(now);
  await store.setStorageRetention(
    { retentionDays: 90, expectedGeneration: afterShorten.generation },
    now,
  );
  assert.equal((await store.getStorageInfo(now)).retentionDays, 90);
  // Shortening retention must reject info.generation and require preview.generation.
  const beforeShorten = await store.getStorageInfo(now);
  await assert.rejects(
    store.setStorageRetention(
      { retentionDays: 30, expectedGeneration: beforeShorten.generation },
      now,
    ),
    { code: "file_conflict" },
  );
});

test("51件以上の整理中に手動削除や自動削除停止が重なっても直列に安全完了する", async (t) => {
  const { store, send } = await fixture(t);
  store.markConversationClosed("parent", 0, "closed");
  for (let i = 0; i < 60; i++) await send();
  const [auto, manual] = await Promise.all([
    store.cleanupStorage(now),
    store.deleteStorage({}, now),
  ]);
  assert.equal(auto.failedCount, 0);
  assert.equal(manual.failedCount, 0);
  assert.equal(auto.deletedMessages + manual.deletedMessages, 60);
  assert.equal(auto.deletedAttachments + manual.deletedAttachments, 60);

  for (let i = 0; i < 60; i++) await send();
  const cleanup = store.cleanupStorage(now);
  const disable = store.setStorageRetention({ retentionDays: null }, now);
  await Promise.all([cleanup, disable]);
  assert.equal((await store.getStorageInfo(now)).retentionDays, null);
  await send();
  const after = await store.getStorageInfo(now);
  assert.equal(after.totalFiles, 2);
});

test("1ファイルの失敗後に残りを整理し、再試行と unlink 後に中断した削除の再起動復旧ができる", async (t) => {
  const { store, db, path, send } = await fixture(t);
  const { eventId } = await send();
  store.markConversationClosed("parent", 0, "closed");
  db.exec(`CREATE TRIGGER fail_one BEFORE UPDATE ON team_event_files WHEN NEW.role='message' AND NEW.content_status='deleting'
 BEGIN SELECT RAISE(ABORT,'busy'); END;`);
  const result = await store.deleteStorage({}, now);
  assert.equal(result.failedCount, 1);
  assert.equal(result.deletedAttachments, 1);
  assert.equal(
    (await store.readTaskContent("task", { eventId })).text,
    "revise",
  );
  db.exec(`DROP TRIGGER fail_one; CREATE TRIGGER interrupt BEFORE UPDATE ON team_event_files WHEN NEW.content_status='deleted'
 BEGIN SELECT RAISE(ABORT,'interrupted'); END;`);
  assert.equal((await store.deleteStorage({}, now)).failedCount, 1);
  db.exec("DROP TRIGGER interrupt");
  const reopened = new HostStore(path);
  try {
    await reopened.resumeStorageJobs(now);
    assert.equal(
      (await reopened.readTaskContent("task", { eventId })).status,
      "deleted",
    );
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM team_storage_jobs").get()!.n,
      0,
    );
  } finally {
    reopened.close();
  }
});

test("リンクに置き換えた原本とハードリンクは残し、他の原本は集計して整理する", async (t) => {
  const { store, location, root, send } = await fixture(t);
  const { files } = await send();
  await send();
  store.markConversationClosed("parent", 0, "closed");
  const path = join(location, files[1]!.storage_rel_path!);
  const outside = join(root, "other");
  await writeFile(outside, "outside");
  await rm(path);
  await symlink(outside, path);
  const hard = join(location, files[0]!.storage_rel_path!);
  await link(hard, join(root, "alias"));
  const info = await store.getStorageInfo(now);
  assert.equal(info.reclaimableBytes, 9);
  assert.equal(info.excludedBytes, 6);
  assert.equal(
    (await store.deleteStorage({ expectedGeneration: info.generation }, now))
      .deletedBytes,
    9,
  );
  await send();
  assert.equal((await store.cleanupStorage(now)).deletedBytes, 9);
  assert.ok((await lstat(path)).isSymbolicLink());
  assert.equal(await readFile(outside, "utf8"), "outside");
  assert.equal((await stat(hard)).nlink, 2);
  assert.equal(await readFile(hard, "utf8"), "revise");
});
