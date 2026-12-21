import assert from "node:assert/strict";
import test from "node:test";
import {
  BROWSER_PREVIEW_JPEG_HEADER_BYTES,
  BROWSER_PREVIEW_MAX_FRAME_BYTES,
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
