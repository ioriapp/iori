import assert from "node:assert/strict";
import test from "node:test";
import {
  BROWSER_PREVIEW_JPEG_HEADER_BYTES,
  BROWSER_PREVIEW_MAX_FRAME_BYTES,
  type BrowserPreviewErrorSummary,
  type BrowserPreviewShareSummary,
  type BrowserPreviewStatus,
  FrameError,
  ProtocolValidationError,
  decodeBrowserPreviewJpegFrame,
  encodeBrowserPreviewJpegFrame,
  eventSchema,
  normalizeBrowserPreviewUrl,
  parseBrowserPreviewClientMessage,
  parseBrowserPreviewServerMessage,
  parseBrowserPreviewStatus,
  parseRequest,
  parseResult,
} from "./index.ts";
import { parseHostInfo } from "./host-values.ts";

test("ポート番号とローカルのアドレスを HTTP の URL に補完する", () => {
  assert.deepEqual(normalizeBrowserPreviewUrl("5173"), {
    ok: true,
    url: "http://localhost:5173/",
    origin: "http://localhost:5173",
    hostname: "localhost",
    port: 5173,
    isLoopback: true,
  });
  for (const [input, expected] of [
    [
      "localhost:5173/path?test=1#here",
      "http://localhost:5173/path?test=1#here",
    ],
    ["127.0.0.1:3000", "http://127.0.0.1:3000/"],
    ["[::1]:3000", "http://[::1]:3000/"],
    ["0.0.0.0:5173", "http://127.0.0.1:5173/"],
    ["http://0.0.0.0:80", "http://127.0.0.1/"],
  ] as const) {
    const result = normalizeBrowserPreviewUrl(input);
    assert.ok(result.ok, input);
    assert.equal(result.url, expected);
    assert.equal(result.isLoopback, true);
    assert.equal(result.origin, new URL(expected).origin);
  }
});

test("接続先と既定ポートを判定し、ローカルに似た別のホストを区別する", () => {
  for (const [input, port, isLoopback] of [
    ["1", 1, true],
    ["65535", 65535, true],
    ["http://localhost", 80, true],
    ["https://[::1]/", 443, true],
    ["https://localhost.example.org", 443, false],
    ["http://127.0.0.1.example.org:3000", 3000, false],
  ] as const) {
    const result = normalizeBrowserPreviewUrl(input);
    assert.ok(result.ok, input);
    assert.equal(result.port, port);
    assert.equal(result.isLoopback, isLoopback);
  }
});

test("HTTP・HTTPS 以外のスキーム、資格情報、不正なポートと URL を拒否する", () => {
  for (const [reason, inputs] of Object.entries({
    forbidden_scheme: [
      "file:///etc/hosts",
      "chrome://settings",
      "chrome-extension://id/",
      "javascript:alert(1)",
      "data:text/plain,test",
      "ftp://localhost",
    ],
    credentials_not_allowed: [
      "http://user@localhost",
      "https://:pass@example.org",
    ],
    invalid_port: [
      "0",
      "65536",
      "localhost:abc",
      "http://localhost:0",
      "https://[::1]:65536",
    ],
    invalid_url: ["", "http://", "not a url", "http://[::1"],
  })) {
    for (const input of inputs) {
      assert.deepEqual(
        normalizeBrowserPreviewUrl(input),
        { ok: false, reason },
        input,
      );
    }
  }
});

const image = {
  frameId: 0x12345678,
  width: 640,
  height: 480,
  deviceScaleFactor: 1.25,
  jpegBytes: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9),
};

test("JPEG のヘッダーをビッグエンディアンで書き、バッファーの途中からも復元する", () => {
  const encoded = encodeBrowserPreviewJpegFrame(image);
  assert.deepEqual(
    encoded,
    Uint8Array.of(
      0x12,
      0x34,
      0x56,
      0x78,
      0x02,
      0x80,
      0x01,
      0xe0,
      0,
      125,
      ...image.jpegBytes,
    ),
  );
  const buffer = new Uint8Array(encoded.length + 5);
  buffer.set(encoded, 5);
  assert.deepEqual(decodeBrowserPreviewJpegFrame(buffer.subarray(5)), image);
});

test("JPEG のヘッダーを含めて 1 MiB まで扱い、空や途中で切れたペイロードを拒否する", () => {
  const max =
    BROWSER_PREVIEW_MAX_FRAME_BYTES - BROWSER_PREVIEW_JPEG_HEADER_BYTES;
  const jpegBytes = new Uint8Array(max + 1);
  const largest = {
    frameId: 0xffff_ffff,
    width: 65535,
    height: 65535,
    deviceScaleFactor: 655.35,
    jpegBytes: jpegBytes.subarray(0, max),
  };
  const encoded = encodeBrowserPreviewJpegFrame(largest);
  assert.equal(encoded.byteLength, 1_048_576);
  assert.deepEqual(decodeBrowserPreviewJpegFrame(encoded), largest);
  for (const bytes of [new Uint8Array(), jpegBytes]) {
    assert.throws(
      () => encodeBrowserPreviewJpegFrame({ ...image, jpegBytes: bytes }),
      FrameError,
    );
  }
  const oversized = new Uint8Array(1_048_577);
  oversized.set(encoded);
  for (const payload of [
    encoded.subarray(0, 0),
    encoded.subarray(0, 9),
    encoded.subarray(0, 10),
    oversized,
  ]) {
    assert.throws(() => decodeBrowserPreviewJpegFrame(payload), FrameError);
  }
});

test("JPEG の連番、寸法、倍率がヘッダーの範囲を超える場合に拒否する", () => {
  for (const fields of [
    { frameId: -1 },
    { frameId: 0x1_0000_0000 },
    { frameId: 1.5 },
    { width: 0 },
    { height: 65536 },
    { width: 1.5 },
    { deviceScaleFactor: 0 },
    { deviceScaleFactor: 655.36 },
    { deviceScaleFactor: NaN },
  ]) {
    assert.throws(
      () => encodeBrowserPreviewJpegFrame({ ...image, ...fields }),
      FrameError,
    );
  }
  for (const offset of [4, 6, 8]) {
    const payload = encodeBrowserPreviewJpegFrame(image);
    payload.fill(0, offset, offset + 2);
    assert.throws(() => decodeBrowserPreviewJpegFrame(payload), FrameError);
  }
});

const status: BrowserPreviewStatus = {
  state: "installing",
  platform: "linux-x64",
  source: "managed",
  installProgress: {
    stage: "downloading",
    downloadedBytes: 0,
    totalBytes: 1200,
    canCancel: true,
  },
  detectedBrowsers: [
    {
      id: "chromium",
      name: "Chromium",
      path: "/usr/bin/chromium",
      managedByOs: true,
    },
  ],
  allowNoSandbox: false,
  activeSessions: [],
  maxSessions: 2,
};

test("Web プレビューの状態は未知の項目を読み捨て、必須項目の形と範囲を検証する", () => {
  assert.deepEqual(
    parseBrowserPreviewStatus({
      ...status,
      extra: true,
      installProgress: { ...status.installProgress, extra: true },
    }),
    status,
  );
  assert.equal(
    parseBrowserPreviewStatus({ ...status, diagnostics: { kind: "future" } })
      ?.state,
    "installing",
  );
  for (const fields of [
    { state: "other" },
    { platform: "unknown" },
    { detectedBrowsers: [{}] },
    { allowNoSandbox: "true" },
    { activeSessions: [{ sessionId: "s" }] },
    { maxSessions: -1 },
  ]) {
    assert.equal(parseBrowserPreviewStatus({ ...status, ...fields }), null);
  }
});

const share: BrowserPreviewShareSummary = {
  shareId: "share",
  displaySessionId: "display",
  worktreePath: "/repo",
  origin: "http://localhost:5173",
  terminalId: "terminal",
  agentLabel: "Agent",
  permission: "control",
  status: "acting",
  lastAction: "click",
  expiresAt: 60_000,
  includesPriorErrors: false,
};

test("旧 Host の状態を読み取り、不正な共有項目だけを無視する", () => {
  assert.deepEqual(parseBrowserPreviewStatus(status), status);
  const parsed = parseBrowserPreviewStatus({
    ...status,
    defaultAgentPermission: "other",
    activeShares: [{ ...share, terminalId: "" }],
  });
  assert.equal(parsed?.state, status.state);
  assert.equal(parsed?.defaultAgentPermission, undefined);
  assert.equal(parsed?.activeShares, undefined);
});

const request = { kind: "request", operationId: "op" };

test("既定の共有権限を設定し、共有一覧には表示用のセッション ID だけを残す", () => {
  const method = "browserPreview.setDefaultAgentPermission";
  const input = { ...request, method, params: { permission: "view" } };
  assert.deepEqual(parseRequest(input), input);
  assert.throws(
    () => parseRequest({ ...input, params: { permission: "other" } }),
    ProtocolValidationError,
  );
  const result = {
    ...status,
    defaultAgentPermission: "view",
    activeShares: [share],
  };
  assert.deepEqual(
    parseResult(method, {
      ...result,
      activeShares: [{ ...share, sessionId: "reconnect" }],
    }),
    result,
  );
});

test("共有可否と過去のエラーを読み取り、未確定のオリジンを許容する", () => {
  const method = "browserPreview.shareInfo";
  const input = { ...request, method, params: { sessionId: "session" } };
  assert.deepEqual(parseRequest(input), input);
  assert.throws(
    () => parseRequest({ ...input, params: { sessionId: "" } }),
    ProtocolValidationError,
  );
  const pending = {
    origin: "",
    pageGeneration: 0,
    canShare: false,
    reason: "no_origin",
    priorErrors: [],
  };
  assert.deepEqual(parseResult(method, pending), pending);
  const error: BrowserPreviewErrorSummary = {
    id: 1,
    at: 0,
    kind: "http_error",
    message: "Not Found",
    status: 404,
    method: "GET",
    url: "/missing",
    source: "app.js",
  };
  const info = {
    ...pending,
    origin: share.origin,
    reason: "already_shared",
    priorErrors: [error],
    activeShare: share,
  };
  assert.deepEqual(parseResult(method, info), info);
  for (const fields of [
    { pageGeneration: -1 },
    { reason: "other" },
    { priorErrors: [{ ...error, id: 0 }] },
    { priorErrors: [{ ...error, kind: "other" }] },
  ]) {
    assert.throws(
      () => parseResult(method, { ...info, ...fields }),
      ProtocolValidationError,
    );
  }
  for (const status of [99, 600]) {
    const result = parseResult(method, {
      ...info,
      priorErrors: [{ ...error, status }],
    });
    assert.equal(result.priorErrors[0]?.status, undefined);
    assert.equal(result.priorErrors[0]?.message, error.message);
  }
});

test("共有開始には対象ページと権限、過去のエラーを含めるかの指定を求める", () => {
  const method = "browserPreview.startShare";
  const params = {
    sessionId: "session",
    terminalId: share.terminalId,
    permission: share.permission,
    includePriorErrors: false,
    expectedOrigin: share.origin,
    expectedPageGeneration: 0,
  };
  const input = { ...request, method, params };
  assert.deepEqual(parseRequest(input), input);
  for (const fields of [
    { sessionId: "" },
    { terminalId: "" },
    { permission: "other" },
    { includePriorErrors: undefined },
    { expectedOrigin: "" },
    { expectedPageGeneration: -1 },
  ]) {
    assert.throws(
      () =>
        parseRequest({ ...request, method, params: { ...params, ...fields } }),
      ProtocolValidationError,
    );
  }
  assert.deepEqual(parseResult(method, { share }), { share });
  assert.throws(
    () => parseResult(method, { share: { ...share, permission: "other" } }),
    ProtocolValidationError,
  );
});

test("共有停止には共有 ID と成功の応答を求める", () => {
  const method = "browserPreview.stopShare";
  const input = { ...request, method, params: { shareId: share.shareId } };
  assert.deepEqual(parseRequest(input), input);
  assert.deepEqual(parseResult(method, { ok: true }), { ok: true });
  assert.throws(
    () => parseRequest({ ...input, params: { shareId: "" } }),
    ProtocolValidationError,
  );
  assert.throws(
    () => parseResult(method, { ok: false }),
    ProtocolValidationError,
  );
});

test("Web プレビューの変更通知で状態を復元し、壊れた状態を拒否する", () => {
  const event = { type: "browserPreview.changed", status };
  assert.deepEqual(eventSchema.parse({ ...event, extra: true }), event);
  assert.throws(
    () => eventSchema.parse({ ...event, status: {} }),
    ProtocolValidationError,
  );
});

test("HostInfo は Web プレビューの可否を真偽値のときだけ取り込む", () => {
  const host = {
    publicKey: "a".repeat(64),
    hostName: "dev",
    addresses: ["192.0.2.8:49171"],
  };
  for (const browserPreviewAvailable of [true, false]) {
    const info = { ...host, browserPreviewAvailable };
    assert.deepEqual(parseHostInfo(info), info);
  }
  assert.deepEqual(
    parseHostInfo({ ...host, browserPreviewAvailable: "true" }),
    host,
  );
  assert.deepEqual(parseHostInfo(host), host);
});

test("Client の操作は対象ページと入力を検証し、セッション終了にはページを求めない", () => {
  const touch = {
    type: "touch",
    pageId: "p",
    action: "start",
    points: [{ id: 1, x: 12.5, y: 20 }],
  };
  assert.deepEqual(
    parseBrowserPreviewClientMessage({ ...touch, extra: true }),
    touch,
  );
  assert.deepEqual(parseBrowserPreviewClientMessage({ type: "closeSession" }), {
    type: "closeSession",
  });
  for (const invalid of [
    { type: "reload" },
    { ...touch, points: [{ id: 1, x: 1 }] },
    { type: "frameAck", pageId: "p", frameId: 0x1_0000_0000 },
    {
      type: "allowOrigin",
      pageId: "p",
      origin: "http://localhost",
      scope: "global",
    },
    { type: "unknown" },
  ])
    assert.equal(parseBrowserPreviewClientMessage(invalid), null);
});

test("ユーザーが操作を引き継ぐページと共有の開始・停止通知を検証する", () => {
  const takeover = { type: "takeover", pageId: "p" };
  assert.deepEqual(parseBrowserPreviewClientMessage(takeover), takeover);
  assert.equal(parseBrowserPreviewClientMessage({ type: "takeover" }), null);
  const event = { type: "share", pageId: "p" };
  for (const message of [
    { ...event, share },
    { ...event, stoppedReason: "user_took_over" },
    { ...event, stoppedReason: "navigation" },
  ]) {
    assert.deepEqual(parseBrowserPreviewServerMessage(message), message);
  }
  for (const invalid of [
    { ...event, share: { ...share, displaySessionId: "" } },
    { ...event, stoppedReason: "other" },
    { ...event, pageId: "" },
  ]) {
    assert.equal(parseBrowserPreviewServerMessage(invalid), null);
  }
});

test("エージェントが変更した表示モードと画面サイズを検証する", () => {
  const event = {
    type: "agentViewport",
    pageId: "p",
    mode: "mobile",
    width: 390,
    height: 844,
    mobile: true,
  };
  assert.deepEqual(parseBrowserPreviewServerMessage(event), event);
  for (const fields of [
    { mode: "other" },
    { width: 0 },
    { height: 1.5 },
    { mobile: "true" },
  ]) {
    assert.equal(
      parseBrowserPreviewServerMessage({ ...event, ...fields }),
      null,
    );
  }
});

test("Host の選択肢とセッション失効を復元し、不正な通知を拒否する", () => {
  const popup = {
    type: "selectPopup",
    pageId: "p",
    selectId: "s",
    options: [{ index: 0, label: "A", disabled: true }],
    selectedIndex: -1,
  };
  assert.deepEqual(
    parseBrowserPreviewServerMessage({ ...popup, extra: true }),
    popup,
  );
  const expired = { type: "expired", reason: "worktree_removed" };
  assert.deepEqual(parseBrowserPreviewServerMessage(expired), expired);
  for (const invalid of [
    { ...popup, options: [{ index: 0 }] },
    { ...expired, reason: "other" },
    {
      type: "blocked",
      pageId: "p",
      kind: "local_port",
      origin: "http://localhost",
      canAllow: "true",
    },
    { type: "unknown" },
  ])
    assert.equal(parseBrowserPreviewServerMessage(invalid), null);
});
