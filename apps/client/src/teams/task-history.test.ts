import assert from "node:assert/strict";
import test from "node:test";
import type { TaskEventsData, TaskMessageEvent } from "@iori/protocol";
import {
  loadHistory,
  readThrough,
  hasMore,
  type HistoryRequest,
} from "./history/history-state.ts";

const target = {
  host: "workstation",
  taskId: "readme",
  childId: "first",
  title: "README",
  language: "ja",
};
const signal = new AbortController().signal;

test("担当交代後に承認されても、履歴には前任者の不採用と後任者の承認を区別して残す", async () => {
  const first = {
    childId: "first",
    order: 1,
    state: "finished",
    decision: "reject",
    isLiveTerminal: false,
    hasFinalScreen: true,
  } as const;
  const rejected: TaskMessageEvent = {
    eventId: "rejected",
    seq: 1,
    childId: first.childId,
    kind: "decision",
    sender: "orchestrator",
    preview: "変更が不足",
    contentStatus: "available",
    attachments: [],
  };
  const index: TaskEventsData = {
    task: {
      id: target.taskId,
      title: target.title,
      status: "finished",
      decision: "accept",
    },
    participants: [
      first,
      { ...first, childId: "second", order: 2, decision: "accept" },
    ],
    events: [
      rejected,
      {
        ...rejected,
        eventId: "accepted",
        seq: 2,
        childId: "second",
        preview: "確認済み",
      },
    ],
    undatedEvents: [],
    hasMore: false,
    revision: 1,
    orchestratorAvailable: false,
  };
  const request = (async () => ({ ok: true, result: index })) as HistoryRequest;
  const data = await loadHistory(request, target, signal);
  assert.deepEqual(
    data.entries.map((entry) => entry.decision),
    ["reject", "accept"],
  );
});

test("履歴の最初の委譲と質問・回答をページ境界で重複させず、時刻のない記録は末尾に残す", async () => {
  const entry: TaskMessageEvent = {
    eventId: "question",
    seq: 2,
    childId: "first",
    at: 100,
    kind: "question",
    sender: "child",
    preview: "質問",
    contentStatus: "available",
    attachments: [],
  };
  const index: TaskEventsData = {
    task: { id: target.taskId, title: target.title, status: "finished" },
    participants: [],
    events: [
      entry,
      {
        ...entry,
        eventId: "answer",
        seq: 3,
        kind: "answer",
        sender: "orchestrator",
        replyToEventId: "question",
      },
    ],
    undatedEvents: [{ ...entry, eventId: "legacy", seq: 0, at: undefined }],
    hasMore: true,
    nextBeforeSeq: 2,
    revision: 1,
    orchestratorAvailable: false,
  };
  const request = (async (method, params) => {
    assert.equal(method, "teams.task.events");
    assert.equal(params.taskId, target.taskId);
    assert.ok("childId" in params && params.childId === target.childId);
    if (!("beforeSeq" in params)) return { ok: true, result: index };
    assert.equal(params.beforeSeq, 2);
    return {
      ok: true,
      result: {
        ...index,
        events: [{ ...entry, eventId: "first", seq: 1, kind: "delegated" }],
        hasMore: false,
      },
    };
  }) as HistoryRequest;
  const data = await loadHistory(request, target, signal);
  assert.deepEqual(
    data.entries.map((e) => e.eventId),
    ["first", "question", "answer", "legacy"],
  );
});

test("未対応のHostだけ旧履歴を使い、権限エラーや不正な入力で旧本文を要求しない", async () => {
  const calls: string[] = [];
  let failure: { code: string; message?: string } = {
    code: "permission_denied",
  };
  const request = (async (method) => {
    calls.push(method);
    if (method === "teams.task.events") return { ok: false, error: failure };
    return {
      ok: true,
      result: {
        events: [{ child: "first", kind: "Revise", at: 100, body: "修正依頼" }],
        childTerminalId: "saved",
        childScreenArchived: true,
      },
    };
  }) as HistoryRequest;
  await assert.rejects(
    loadHistory(request, target, signal),
    /permission_denied/,
  );
  failure = { code: "invalid_request", message: "invalid taskId" };
  await assert.rejects(loadHistory(request, target, signal), /invalid_request/);
  failure = { code: "invalid_request", message: "Unsupported request method" };
  const data = await loadHistory(request, target, signal);
  assert.deepEqual(calls, [
    "teams.task.events",
    "teams.task.events",
    "teams.task.events",
    "teams.task.history",
  ]);
  assert.equal(data.legacyBodies?.get(data.entries[0]!.eventId), "修正依頼");
  assert.equal(data.participants[0]?.hasFinalScreen, true);
});

test("添付の追加読み込みと全文コピーで空行と改行を維持し、長い最終行を再要求しない", async () => {
  const starts: number[] = [];
  const request = (async (method, params) => {
    assert.equal(method, "teams.task.content");
    assert.ok("startLine" in params && params.startLine);
    assert.equal(params.attachmentId, "notes");
    starts.push(params.startLine);
    const last = params.startLine === 4;
    return {
      ok: true,
      result: {
        status: "ok",
        startLine: params.startLine,
        endLine: last ? 4 : params.startLine === 1 ? 2 : 3,
        totalLines: 4,
        hasMore: true,
        truncated: last,
        text: last ? "省略あり" : params.startLine === 1 ? "確認\n" : "結果",
      },
    };
  }) as HistoryRequest;
  const item = { taskId: "readme", eventId: "report", attachmentId: "notes" };
  const first = await readThrough(request, item, signal);
  const next = await readThrough(request, item, signal, first, 3);
  assert.equal(next.text, "確認\n\n結果");
  assert.equal(hasMore(next), true);
  const end = await readThrough(request, item, signal, next, Infinity);
  assert.equal(end.truncated, true);
  assert.equal(hasMore(end), false);
  assert.deepEqual(starts, [1, 3, 4]);
});
