import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type {
  Event as HostEvent,
  TaskEventsData,
  TaskMessageEvent,
} from "@iori/protocol";
import { translator } from "../i18n.ts";
import type { HistoryRequest } from "./history/history-state.ts";

// The shared byte decoder uses the Client's reading transport.
Object.assign(globalThis, { window: { crypto } });
registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "#native-platform"
        ? new URL("../native-platform-tauri.ts", import.meta.url).href
        : specifier,
      context,
    );
  },
});
const {
  agentName,
  isInteractiveChildTerminal,
  isPreviewableImage,
  loadHistory,
  pendingLabel,
  readAttachmentImage,
  readThrough,
  hasMore,
  shouldRefreshTaskHistory,
} = await import("./history/history-state.ts");

const target = {
  host: "workstation",
  taskId: "readme",
  childId: "first",
  title: "README",
  language: "ja",
};
const signal = new AbortController().signal;

test("タスクの履歴は対象のメッセージや子の状態の変更と子のTerminalの終了で更新する", () => {
  const refresh = (event: HostEvent | undefined) =>
    shouldRefreshTaskHistory(event, target.taskId);
  const changed = {
    type: "teams.task.events.changed",
    taskId: target.taskId,
    conversationId: "conversation",
    revision: 2,
  } as const;
  assert.equal(refresh(undefined), false);
  assert.equal(
    refresh({
      type: "snapshot",
      host: { publicKey: "host", hostName: target.host, addresses: [] },
      devices: [],
      currentDevicePublicKey: "device",
    }),
    true,
  );
  assert.equal(refresh(changed), true);
  assert.equal(refresh({ ...changed, taskId: "other" }), false);
  const child = {
    id: target.childId,
    createdAt: 1,
    conversation: changed.conversationId,
    parentTerminalId: "parent",
    parentCwd: "/repo",
    teamId: "team",
    title: target.title,
    state: "stopped",
  } as const;
  assert.equal(refresh({ type: "teams.child.updated", child }), true);
  assert.equal(refresh({ type: "teams.children", children: [child] }), true);
  assert.equal(
    refresh({ type: "teams.children.removed", ids: [child.id] }),
    true,
  );
  const terminal = {
    id: "terminal",
    createdAt: 1,
    shell: "sh",
    cwd: child.parentCwd,
    title: child.title,
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
    state: "exited",
  } as const;
  assert.equal(refresh({ type: "terminal.updated", terminal }), false);
  const childTerminal = { ...terminal, teamChild: child.id };
  assert.equal(
    refresh({ type: "terminal.updated", terminal: childTerminal }),
    true,
  );
  assert.equal(
    refresh({
      type: "terminal.updated",
      terminal: { ...childTerminal, state: "running" },
    }),
    false,
  );
});

test("画像の添付はMIMEタイプで判定し、記録されていない場合は拡張子を使う", () => {
  for (const [name, mimeType] of [
    ["image.PNG", "image/png"],
    ["image.jpg", "image/jpeg"],
    ["image.webp", "image/webp"],
    ["image.gif", "image/gif"],
    ["image.svg", "image/svg+xml"],
  ] as const) {
    assert.equal(isPreviewableImage({ name: "image", mimeType }), true);
    assert.equal(isPreviewableImage({ name }), true);
  }
  for (const name of ["data.bin", "report.pdf", "changes.md"])
    assert.equal(isPreviewableImage({ name }), false);
});

const imageTarget = {
  taskId: "readme",
  eventId: "report",
  attachmentId: "image",
};

test("添付画像の続きをHostが返した位置から読み、元のバイト列と種類を保つ", async () => {
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const offsets: number[] = [];
  const request = (async (method, params) => {
    assert.equal(method, "teams.task.imageRead");
    assert.ok("offset" in params);
    const { offset } = params;
    offsets.push(offset);
    assert.deepEqual(params, { ...imageTarget, offset, length: 1_048_576 });
    const nextOffset = offset === 0 ? 4 : bytes.length;
    return {
      ok: true,
      result: {
        status: "ok",
        mimeType: "image/png",
        byteLength: bytes.length,
        bytesBase64: bytes.toString("base64", offset, nextOffset),
        nextOffset,
        eof: nextOffset === bytes.length,
      },
    };
  }) as HistoryRequest;
  const result = await readAttachmentImage(request, imageTarget, signal);
  assert.deepEqual(offsets, [0, 4]);
  assert.equal(result.status, "ok");
  assert.equal(result.blob.type, "image/png");
  assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), bytes);
});

test("画像読み込みに未対応のHostと、削除済み・見つからない添付を区別する", async () => {
  const legacy = (async () => ({
    ok: false,
    error: { code: "invalid_request", message: "Unsupported request method" },
  })) as HistoryRequest;
  assert.deepEqual(await readAttachmentImage(legacy, imageTarget, signal), {
    status: "unsupported",
  });
  for (const status of ["deleted", "missing"] as const) {
    const request = (async () => ({
      ok: true,
      result: { status },
    })) as HistoryRequest;
    assert.deepEqual(await readAttachmentImage(request, imageTarget, signal), {
      status,
    });
  }
});

test("Boardとタスクの履歴で、子とTerminalの状態から入力できるかを判定する", () => {
  assert.equal(isInteractiveChildTerminal("running", "running"), true);
  assert.equal(isInteractiveChildTerminal("reported", "running"), true);
  assert.equal(isInteractiveChildTerminal("question", "running"), true);
  assert.equal(isInteractiveChildTerminal("failed", "running"), true);
  assert.equal(isInteractiveChildTerminal("failed", "exited"), false);
  assert.equal(isInteractiveChildTerminal("failed", "error"), false);
  assert.equal(isInteractiveChildTerminal("stopped", "running"), false);
  assert.equal(isInteractiveChildTerminal("finished", "running"), false);
  assert.equal(isInteractiveChildTerminal("failed", undefined), true);
});

test("タスクの履歴では担当が1人なら役割名だけを表示し、引き継ぎ後は担当順を付ける", () => {
  const first = {
    childId: "first",
    order: 1,
    roleName: "Worker",
    candidate: { cli: "codex" },
    state: "finished",
    isLiveTerminal: false,
    hasFinalScreen: true,
  } as const;
  const second = {
    ...first,
    childId: "second",
    order: 2,
    candidate: undefined,
  };
  for (const language of ["ja", "en"]) {
    const t = translator(language);
    assert.equal(agentName(first, t), "Worker");
    assert.equal(agentName(first, t, true), "Worker #1");
    assert.equal(agentName(second, t, true), "Worker #2");
  }
});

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

test("報告・質問・判定済みのタスクでは委譲・引き継ぎのキャンセル表示を出さず、未応答のキャンセルでは残す", async () => {
  const t = translator("en");
  const base: TaskMessageEvent = {
    eventId: "delegated",
    seq: 1,
    childId: "first",
    at: 100,
    kind: "delegated",
    sender: "orchestrator",
    preview: "Check",
    contentStatus: "available",
    deliveryStatus: "cancelled",
    attachments: [],
  };
  const run = async (index: TaskEventsData) => {
    const request = (async () => ({
      ok: true,
      result: index,
    })) as HistoryRequest;
    return loadHistory(request, target, signal);
  };

  // Unanswered stopped/cancelled delegation keeps Cancelled.
  const unanswered = await run({
    task: { id: target.taskId, title: target.title, status: "stopped" },
    participants: [],
    events: [base],
    undatedEvents: [],
    hasMore: false,
    revision: 1,
    orchestratorAvailable: false,
  });
  assert.equal(pendingLabel(unanswered.entries[0]!, t), "Cancelled");

  // Report received from the same child hides Cancelled on delegated.
  const reported = await run({
    task: { id: target.taskId, title: target.title, status: "reported" },
    participants: [],
    events: [
      base,
      {
        ...base,
        eventId: "report",
        seq: 2,
        kind: "report",
        sender: "child",
        deliveryStatus: undefined,
      },
    ],
    undatedEvents: [],
    hasMore: false,
    revision: 1,
    orchestratorAvailable: false,
  });
  assert.equal(pendingLabel(reported.entries[0]!, t), undefined);

  // Question received from the same child hides Cancelled on handoff.
  const questioned = await run({
    task: { id: target.taskId, title: target.title, status: "question" },
    participants: [],
    events: [
      { ...base, kind: "handoff" },
      {
        ...base,
        eventId: "question",
        seq: 2,
        kind: "question",
        sender: "child",
        deliveryStatus: undefined,
      },
    ],
    undatedEvents: [],
    hasMore: false,
    revision: 1,
    orchestratorAvailable: false,
  });
  assert.equal(pendingLabel(questioned.entries[0]!, t), undefined);

  // Task with a decision hides Cancelled on delegated/handoff.
  const decided = await run({
    task: {
      id: target.taskId,
      title: target.title,
      status: "finished",
      decision: "accept",
    },
    participants: [],
    events: [base, { ...base, eventId: "handoff", seq: 2, kind: "handoff" }],
    undatedEvents: [],
    hasMore: false,
    revision: 1,
    orchestratorAvailable: false,
  });
  assert.equal(pendingLabel(decided.entries[0]!, t), undefined);
  assert.equal(pendingLabel(decided.entries[1]!, t), undefined);
});
