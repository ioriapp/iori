import assert from "node:assert/strict";
import {
  mkdtemp,
  readdir,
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
import { MAX_TEXT_RANGE_BYTES } from "@iori/protocol";
import { HostStore } from "../store.ts";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "iori-events-"));
  const path = join(root, "host.sqlite");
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
    childId: "first",
    kind: "report",
    sender: "child",
  } as const;
  store.putTeamConversation({
    id: "parent",
    terminalId: "terminal",
    teamId: "team",
    teamVersion: 1,
    cwd: root,
    instructionFile: "",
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
  for (const id of ["second", "first"])
    store.putTeamChild({
      id,
      task: "task",
      conversation: "parent",
      title: "Task",
      difficulty: "medium",
      roleId: "role",
      worktree: "parent",
      state: "finished",
      createdAt: id === "first" ? 1 : 2,
      questionFiles: [],
      reportFiles: [],
      requestFile: "",
    });
  return { store, db, event, root, location: join(root, "team-files") };
}

test("失敗した子のTerminalが残っているとき、タスクの履歴に終了状態を返す", async (t) => {
  const { store, root } = await fixture(t);
  const child = store.teamChildren().find((c) => c.id === "second")!;
  const terminalId = "worker";
  store.putTeamChild({ ...child, terminalId, state: "failed" });
  store.putTerminal({
    id: terminalId,
    teamChild: child.id,
    shell: "sh",
    cwd: root,
    title: child.title,
    state: "error",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    imageSequence: 0,
    snapshot: null,
    createdAt: 2,
  });
  const { participants } = store.queryTaskEvents("task");
  assert.equal(participants[1]?.isLiveTerminal, true);
  assert.equal(participants[1]?.terminalState, "error");
});

test("原本の確定とイベントの登録をまとめ、登録失敗時は原本と集計を戻す", async (t) => {
  const { store, db, event, location } = await fixture(t);
  await assert.rejects(
    store.createEventWithFiles(
      { ...event, files: [{ role: "message", data: "text" }] },
      () => {
        store.putTeamTask({ ...store.teamTasks()[0]!, questions: 123 });
        throw new Error("rollback");
      },
    ),
    /rollback/u,
  );
  assert.equal(store.teamTasks()[0]?.questions, 0);
  assert.deepEqual(await readdir(join(location, "first")), []);
  const [a, b] = await Promise.all(
    ["a", "b"].map((data) =>
      store.createEventWithFiles({
        ...event,
        files: [{ role: "message", data: data + "\nprivate" }],
      }),
    ),
  );
  assert.deepEqual([a.seq, b.seq].sort(), [1, 2]);
  const file = join(location, a.files[0]!.storage_rel_path!);
  assert.equal(await readFile(file, "utf8"), "a\nprivate");
  if (process.platform !== "win32")
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.doesNotMatch(
    JSON.stringify(db.prepare("SELECT * FROM team_event_files").all()),
    /private/u,
  );
  assert.throws(() =>
    db
      .prepare("UPDATE team_event_files SET storage_rel_path=?")
      .run("../other"),
  );
  const page = store.queryTaskEvents("task", { limit: 1, childId: "first" });
  assert.deepEqual(
    page.participants.map((p) => p.childId),
    ["first", "second"],
  );
  assert.equal(page.finalScreenChildId, "first");
  assert.equal(page.hasMore, true);
  assert.equal(page.events[0]?.seq, 2);
  const newest = await store.createEventWithFiles({
    ...event,
    childId: "second",
    parentNoticePending: true,
  });
  const prev = store.queryTaskEvents("task", {
    beforeSeq: page.nextBeforeSeq,
    limit: 1,
  });
  assert.equal(prev.events[0]?.seq, 1);
  assert.equal(prev.hasMore, false);
  assert.equal(prev.finalScreenChildId, "second");
  store.updateParentNoticePending("second", false);
  store.updateEventDelivery(a.eventId, "delivered");
  const data = store.queryTaskEvents("task");
  assert.ok(data.revision > prev.revision);
  assert.equal(data.events.at(-1)?.parentNoticePending, false);
  assert.equal(
    data.events.find((x) => x.eventId === a.eventId)?.deliveryStatus,
    "delivered",
  );
  assert.equal(
    (await store.readTaskContent("task", newest)).status,
    "unrecorded",
  );
});

test("本文・引用・添付の所属と改行・空行・バイナリを区別し、欠落を他の取得に波及させない", async (t) => {
  const { store, event, location } = await fixture(t);
  const { eventId, files } = await store.createEventWithFiles({
    ...event,
    files: [
      { role: "message", data: "opening\r\n例\r\n\n🙂Search\rend" },
      { role: "quoted", data: "source" },
      { role: "attachment", data: new Uint8Array([0xff]), name: "../name.bin" },
      { role: "attachment", data: "", name: "blank" },
    ],
  });
  const row = store.queryTaskEvents("task").events[0]!;
  assert.equal(row.preview, "opening");
  assert.equal(row.lineCount, 5);
  assert.equal(row.hasQuotedSection, true);
  assert.equal(row.attachments[0]?.isText, false);
  const part = await store.readTaskContent("task", {
    eventId,
    startLine: 2,
    endLine: 3,
  });
  assert.equal(part.text, "例\n");
  assert.equal(part.hasMore, true);
  assert.equal(part.quotedMeta?.lineCount, 1);
  assert.equal(
    (await store.readTaskContent("task", { eventId, section: "quoted" })).text,
    "source",
  );
  const result = await store.searchTaskContent("task", {
    eventId,
    query: "seaRCh",
  });
  assert.deepEqual(result.matches, [
    { line: 4, column: 3, length: 6, preview: "🙂Search" },
  ]);
  const attachmentId = row.attachments[0]!.attachmentId;
  assert.equal(
    (await store.readTaskContent("task", { eventId, attachmentId })).status,
    "binary",
  );
  const empty = await store.readTaskContent("task", {
    eventId,
    attachmentId: row.attachments[1]!.attachmentId,
  });
  assert.equal(empty.text, "");
  assert.equal(empty.totalLines, 0);
  const other = await store.createEventWithFiles(event);
  await assert.rejects(store.readTaskContent("other", { eventId }), {
    code: "invalid_request",
  });
  await assert.rejects(
    store.searchTaskContent("task", {
      eventId: other.eventId,
      attachmentId,
      query: "text",
    }),
    { code: "invalid_request" },
  );
  await rm(join(location, files[0]!.storage_rel_path!));
  const contents = await Promise.all([
    store.readTaskContent("task", { eventId }),
    store.readTaskContent("task", { eventId, section: "quoted" }),
  ]);
  assert.deepEqual(
    contents.map((data) => data.status),
    ["missing", "ok"],
  );
});

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

test("PNG添付を分割して読み取ると最後まで原本と一致する", async (t) => {
  const { store, event } = await fixture(t);
  const { eventId, files } = await store.createEventWithFiles({
    ...event,
    files: [{ role: "attachment", name: "photo.PNG", data: png }],
  });
  const target = { eventId, attachmentId: files[0]!.file_id, length: 13 };
  const parts: Buffer[] = [];
  let offset = 0;
  do {
    const chunk = await store.readTaskAttachmentImage(event.taskId, {
      ...target,
      offset,
    });
    assert.equal(chunk.status, "ok");
    assert.equal(chunk.mimeType, "image/png");
    assert.equal(chunk.byteLength, png.length);
    assert.equal(
      chunk.nextOffset,
      Math.min(offset + target.length, png.length),
    );
    offset = chunk.nextOffset;
    assert.equal(chunk.eof, offset === png.length);
    parts.push(Buffer.from(chunk.bytesBase64!, "base64"));
  } while (offset < png.length);
  assert.deepEqual(Buffer.concat(parts), png);
});

test("添付画像の取得では画像以外のデータを返さず、別タスクや本文のIDを拒否する", async (t) => {
  const { store, event } = await fixture(t);
  const { eventId, files } = await store.createEventWithFiles({
    ...event,
    files: [
      { role: "message", name: "body.png", data: png },
      { role: "attachment", name: "photo.png", data: png },
      { role: "attachment", name: "raw.bin", data: Buffer.from([0, 255]) },
      {
        role: "attachment",
        name: "data.json",
        mimeType: "application/json",
        data: Buffer.from("{}"),
      },
    ],
  });
  const target = {
    eventId,
    attachmentId: files[1]!.file_id,
    offset: 0,
    length: 10,
  };
  assert.equal(files[3]!.mime_type, "application/json");
  for (const file of files.slice(2)) {
    const result = await store.readTaskAttachmentImage(event.taskId, {
      ...target,
      attachmentId: file.file_id,
    });
    assert.equal(result.status, "unsupported");
    assert.ok(!("bytesBase64" in result));
  }
  const invalid = {
    code: "invalid_request",
    message: "Unknown event attachment",
  };
  await assert.rejects(store.readTaskAttachmentImage("other", target), invalid);
  await assert.rejects(
    store.readTaskAttachmentImage(event.taskId, {
      ...target,
      attachmentId: files[0]!.file_id,
    }),
    invalid,
  );
});

test("添付画像の原本の欠落と保持期間終了による削除を区別する", async (t) => {
  const { store, event, location } = await fixture(t);
  const { eventId, files } = await store.createEventWithFiles({
    ...event,
    files: [
      { role: "attachment", name: "missing.png", data: png },
      { role: "attachment", name: "expired.png", data: png },
    ],
  });
  const read = (attachmentId: string) =>
    store.readTaskAttachmentImage(event.taskId, {
      eventId,
      attachmentId,
      offset: 0,
      length: 10,
    });
  await rm(join(location, files[0]!.storage_rel_path!));
  assert.deepEqual(await read(files[0]!.file_id), {
    status: "missing",
    mimeType: "image/png",
    byteLength: png.length,
  });
  store.markConversationClosed(event.conversationId, 0, "closed");
  await store.cleanupStorage();
  assert.deepEqual(await read(files[1]!.file_id), {
    status: "deleted",
    byteLength: png.length,
  });
});

test("複数ページの本文を行単位でつなぐと、境界の行も含めて原文と一致する", async (t) => {
  const { store, event } = await fixture(t);
  const text =
    Array.from({ length: 20000 }, (_, i) => i + " " + "記録🙂".repeat(6)).join(
      "\n",
    ) +
    "\n" +
    "x".repeat(MAX_TEXT_RANGE_BYTES) +
    "\n";
  const { eventId } = await store.createEventWithFiles({
    ...event,
    files: [{ role: "message", data: text }],
  });
  const pages: string[] = [];
  let startLine = 1;
  for (;;) {
    const page = await store.readTaskContent("task", { eventId, startLine });
    assert.equal(page.truncated, false);
    assert.ok(page.endLine! >= startLine);
    pages.push(page.text!);
    if (!page.hasMore) break;
    startLine = page.endLine! + 1;
  }
  assert.ok(pages.length > 1);
  assert.ok(Buffer.from(pages.join("\n")).equals(Buffer.from(text)));
});

test("長い1行は文字境界まで返し、検索は未取得範囲・チャンク境界・結果の上限を超えて続く", async (t) => {
  const { store, event } = await fixture(t);
  const text =
    "a".repeat(65534) + "TaRget" + "あ".repeat(MAX_TEXT_RANGE_BYTES) + "Target";
  const { eventId } = await store.createEventWithFiles({
    ...event,
    files: [{ role: "attachment", name: "test.log", data: text }],
  });
  const attachmentId =
    store.queryTaskEvents("task").events[0]!.attachments[0]!.attachmentId;
  const target = { eventId, attachmentId };
  const part = await store.readTaskContent("task", target);
  assert.ok(
    part.truncated && part.hasMore && part.text && text.startsWith(part.text),
  );
  assert.ok(Buffer.byteLength(part.text) <= MAX_TEXT_RANGE_BYTES);
  const result = await store.searchTaskContent("task", {
    ...target,
    query: "target",
  });
  assert.deepEqual(
    result.matches.map((m) => m.column),
    [65535, text.length - 5],
  );
  const many = await store.searchTaskContent("task", {
    ...target,
    query: "あ",
  });
  assert.equal(many.total, MAX_TEXT_RANGE_BYTES);
  assert.ok(many.truncated && many.matches.length < many.total);
});

test("保存先外のキーと親ディレクトリのリンクを拒否する", async (t) => {
  const { store, event, root, location } = await fixture(t);
  const files = [{ role: "message" as const, data: "content" }];
  await assert.rejects(
    store.createEventWithFiles({ ...event, files, childId: "../other" }),
  );
  const { eventId, files: saved } = await store.createEventWithFiles({
    ...event,
    files,
  });
  const dir = join(location, "first");
  await rm(dir, { recursive: true });
  await symlink(root, dir, "junction");
  await writeFile(join(root, saved[0]!.name), "secret");
  await assert.rejects(store.readTaskContent("task", { eventId }), {
    code: "invalid_request",
  });
  await assert.rejects(store.createEventWithFiles({ ...event, files }), {
    code: "invalid_request",
  });
});
