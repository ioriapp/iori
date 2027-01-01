import assert from "node:assert/strict";
import { parseReadRequest } from "./reading.ts";
import test from "node:test";
import {
  ProtocolValidationError,
  FrameDecoder,
  FrameError,
  MAX_FRAME_BYTES,
  decodeFrame,
  encodeFrame,
  eventSchema,
  inviteFromText,
  inviteToText,
  inviteToCode,
  parseRequest,
  parseResponse,
} from "./index.ts";

const invite = {
  version: 1 as const,
  hostKey: "1".repeat(64),
  addresses: ["192.0.2.8:49171", "[2001:db8::8]:49171"],
  secret: "A".repeat(43),
  expiresAt: 1_800_000_000_000,
  hostName: "dev-host",
};

test("招待を詰めてURLと大小文字のコードから復元する", () => {
  const longInvite = {
    ...invite,
    relayUrl: "https://aps1-1.relay.n0.iroh.link./",
    addresses: [
      "172.17.0.1:49171",
      "198.51.100.7:49171",
      "[2001:db8::8]:49171",
    ],
    hostName: "開発用ホスト",
  };
  const text = inviteToText(longInvite);
  const code = inviteToCode(longInvite);
  assert.deepEqual(inviteFromText(text), longInvite);
  assert.deepEqual(inviteFromText(`  ${code.toLowerCase()}  `), longInvite);
  assert.deepEqual(
    inviteFromText(`  iori://pair/${code.toLowerCase()}  `),
    longInvite,
  );
});

test("4-byte big-endian枠を分割入力と連結入力から読む", () => {
  const first = encodeFrame({
    type: "device.revoked",
    publicKey: invite.hostKey,
  });
  const second = encodeFrame({ type: "host.addresses", addresses: [] });
  const decoder = new FrameDecoder();
  const prefix = decoder.push(first.slice(0, 3));
  const rest = decoder.push(first.slice(3));
  const joined = decoder.push(second);

  assert.equal(prefix.length, 0);
  assert.equal(
    eventSchema.parse(decodeFrame(rest[0]!))?.type,
    "device.revoked",
  );
  assert.deepEqual(decodeFrame(joined[0]!), {
    type: "host.addresses",
    addresses: [],
  });
  decoder.finish();
});

// E2Eで受信断片が分かれる位置を指定できないため、本物のdecoderで確かめる。
test("任意の位置で分かれて届いても複数の枠を取り違えない", () => {
  const frames = [
    encodeFrame({ type: "small" }),
    encodeFrame("b".repeat(4094)),
    encodeFrame("n".repeat(MAX_FRAME_BYTES - 3)),
    encodeFrame("m".repeat(MAX_FRAME_BYTES - 2)),
  ];
  const length = frames.reduce((total, frame) => total + frame.byteLength, 0);
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const frame of frames) {
    joined.set(frame, offset);
    offset += frame.byteLength;
  }

  let seed = 0x184;
  const nextChunkLength = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return 1 + ((seed >>> 0) % 16_384);
  };
  const decoder = new FrameDecoder();
  const decoded: Uint8Array[] = [];
  offset = 0;
  while (offset < joined.byteLength) {
    const end = Math.min(offset + nextChunkLength(), joined.byteLength);
    decoded.push(...decoder.push(joined.subarray(offset, end)));
    offset = end;
  }

  assert.deepEqual(
    decoded,
    frames.map((frame) => frame.subarray(4)),
  );
  decoder.finish();
});

test("途中で切れた枠と上限超過の枠を拒否する", () => {
  const truncated = new FrameDecoder();
  truncated.push(Uint8Array.of(0, 0, 0, 2, 0x7b));
  assert.throws(() => truncated.finish(), FrameError);

  const oversized = new FrameDecoder();
  assert.throws(() => oversized.push(Uint8Array.of(0, 0x40, 0, 1)), FrameError);
});

test("フォルダーの作成は1階層の有効な名前だけを受け付ける", () => {
  const request = (name: string) => ({
    kind: "request",
    operationId: "create-folder",
    method: "folders.create",
    params: { parentPath: "/projects", name },
  });
  for (const name of ["新しい プロジェクト", "x".repeat(255)]) {
    assert.deepEqual(parseRequest(request(name)), request(name));
  }
  for (const name of [
    "",
    "   ",
    ".",
    "..",
    "a/b",
    "a\\b",
    "a\0b",
    "a\u0085b",
    "x".repeat(256),
  ]) {
    assert.throws(() => parseRequest(request(name)), ProtocolValidationError);
  }
});

test("Terminalの最後の画面は取得範囲を検証し、復元用の情報を保つ", () => {
  const request = (options: object) =>
    parseRequest({
      kind: "request",
      operationId: "screen",
      method: "terminal.finalScreen",
      params: { terminalId: "child", ...options },
    });
  for (const options of [{}, { snapshotMaxLines: 50, snapshotMaxBytes: 1024 }])
    assert.deepEqual(request(options).params, {
      terminalId: "child",
      ...options,
    });
  for (const invalid of [
    { terminalId: "" },
    { snapshotMaxLines: 0 },
    { snapshotMaxBytes: 1.5 },
  ])
    assert.throws(() => request(invalid), ProtocolValidationError);

  const screen = {
    terminalId: "child",
    title: "Worker",
    cliId: "codex",
    cliName: "Codex",
    cols: 80,
    rows: 24,
    snapshotAnsi: "done",
    scrollbackAnsi: "start\r\n",
    oscLinks: [{ row: 0, startCol: 0, endCol: 4, uri: "https://example.org" }],
    frameRestoreAnsi: "\x1b[H",
    rehydrateSequences: "",
    modes: {
      bracketedPaste: true,
      mouseTracking: false,
      mouseTrackingMode: "none",
      sgrMouseMode: false,
      sgrMousePixelsMode: false,
      applicationCursor: false,
      alternateScreen: false,
      kittyKeyboardFlags: 0,
    },
    pendingEscapeTailAnsi: "\x1b[",
    truncated: true,
    windowsPty: { backend: "conpty", buildNumber: 22621 },
  };
  const response = (fields: object) =>
    parseResponse("terminal.finalScreen", {
      ok: true,
      result: { ...screen, ...fields },
    });
  assert.deepEqual(response({ oscLinks: [...screen.oscLinks, null] }), {
    ok: true,
    result: screen,
  });
  for (const invalid of [{ rows: 0 }, { snapshotAnsi: null }, { modes: null }])
    assert.throws(() => response(invalid), ProtocolValidationError);
});

test("親のTerminalを閉じるときは確認済みIDと作業中の子を検証する", () => {
  const request = (confirmedIds: string[]) => ({
    kind: "request",
    operationId: "close",
    method: "terminal.close",
    params: { terminalId: "parent", confirm: true, confirmedIds },
  });
  for (const ids of [[], ["child"], Array(512).fill("child")])
    assert.deepEqual(parseRequest(request(ids)), request(ids));
  for (const ids of [[""], Array(513).fill("child")])
    assert.throws(() => parseRequest(request(ids)), ProtocolValidationError);
  const child = {
    id: "child",
    name: "Worker",
    state: "approval",
    command: "git",
  };
  const preview = {
    terminalId: "parent",
    confirmationRequired: true,
    isTeamParent: true,
    workingChildren: [child],
  };
  const response = (result: object) =>
    parseResponse("terminal.close", { ok: true, result });
  for (const result of [preview, { terminalId: "parent" }])
    assert.deepEqual(response(result), { ok: true, result });
  assert.throws(
    () =>
      response({ ...preview, workingChildren: [{ ...child, state: "idle" }] }),
    ProtocolValidationError,
  );
});

test("Terminalをまとめて閉じる要求は対象パスと確認済みIDを検証する", () => {
  const request = (paths: unknown, confirmedIds?: unknown) => ({
    kind: "request",
    operationId: "close-all",
    method: "terminal.closeAll",
    params: { paths, ...(confirmedIds === undefined ? {} : { confirmedIds }) },
  });
  for (const value of [
    request(["/workspace"]),
    request(Array(256).fill("/workspace"), Array(512).fill("child")),
  ]) {
    assert.deepEqual(parseRequest(value), value);
  }
  for (const value of [
    request([]),
    request(["relative"]),
    request(Array(257).fill("/workspace")),
    request(["/workspace"], [""]),
    request(["/workspace"], Array(513).fill("child")),
  ]) {
    assert.throws(() => parseRequest(value), ProtocolValidationError);
  }
});

test("Terminalをまとめて閉じる要求はプレビューと選択したIDを検証する", () => {
  const request = (options: { preview?: unknown; terminalIds?: unknown }) => ({
    kind: "request",
    operationId: "close-all",
    method: "terminal.closeAll",
    params: { paths: ["/workspace"], ...options },
  });
  for (const value of [
    request({ preview: true }),
    request({ preview: false, terminalIds: ["shell"] }),
    request({ terminalIds: Array(512).fill("shell") }),
  ]) {
    assert.deepEqual(parseRequest(value), value);
  }
  for (const value of [
    request({ preview: "true" }),
    request({ terminalIds: [] }),
    request({ terminalIds: [""] }),
    request({ terminalIds: Array(513).fill("shell") }),
  ]) {
    assert.throws(() => parseRequest(value), ProtocolValidationError);
  }
});

test("Terminalを作成したときとまとめて閉じるときの応答は表示番号の有無を保つ", () => {
  for (const fields of [{}, { displayNumber: 3 }]) {
    const terminal = {
      id: "shell",
      createdAt: 1,
      shell: "sh",
      cwd: "/workspace",
      title: "sh",
      state: "running",
      cols: 80,
      rows: 24,
      lastDesktopSize: { cols: 80, rows: 24 },
      ...fields,
    };
    const created = { ok: true, result: { terminal } };
    assert.deepEqual(parseResponse("terminal.create", created), created);
    const preview = {
      ok: true,
      result: {
        closedIds: [],
        failedIds: [],
        totalCount: 1,
        items: [
          {
            id: "shell",
            name: "sh",
            worktreePath: "/workspace",
            createdAt: 1,
            ...fields,
          },
        ],
      },
    };
    assert.deepEqual(parseResponse("terminal.closeAll", preview), preview);
  }
});

test("Terminalの応答とイベントはlastUserInputAtの有無と非負整数値を保つ", () => {
  const baseTerminal = {
    id: "shell",
    createdAt: 1,
    shell: "sh",
    cwd: "/workspace",
    title: "sh",
    state: "running",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
  };
  const withTimestamp = { ...baseTerminal, lastUserInputAt: 1234 };
  const listResult = (terminals: unknown[]) => ({
    ok: true,
    result: {
      terminals,
      shells: [],
      defaultShell: "sh",
      homeDirectory: "/home/user",
    },
  });
  assert.deepEqual(
    parseResponse("terminal.list", listResult([baseTerminal, withTimestamp])),
    listResult([baseTerminal, withTimestamp]),
  );
  assert.deepEqual(
    eventSchema.parse({ type: "terminal.updated", terminal: withTimestamp }),
    { type: "terminal.updated", terminal: withTimestamp },
  );
  for (const invalid of [-1, 1.5, "1234", null]) {
    assert.deepEqual(
      parseResponse("terminal.create", {
        ok: true,
        result: { terminal: { ...baseTerminal, lastUserInputAt: invalid } },
      }),
      { ok: true, result: { terminal: baseTerminal } },
    );
  }
});

test("Terminalをまとめて閉じる応答は作業中の項目と終了結果を検証する", () => {
  const response = (result: unknown) =>
    parseResponse("terminal.closeAll", { ok: true, result });
  const closed = { closedIds: ["shell"], failedIds: ["team"], totalCount: 2 };
  const item = { id: "shell", name: "", state: "running", command: "git" };
  const preview = {
    closedIds: [],
    failedIds: [],
    totalCount: 2,
    confirmationRequired: true,
    working: [item, { id: "child", name: "CLI", state: "question" }],
  };
  assert.deepEqual(response(preview), { ok: true, result: preview });
  assert.deepEqual(response({ ...closed, confirmationRequired: false }), {
    ok: true,
    result: closed,
  });
  for (const invalid of [
    { closedIds: [""] },
    { failedIds: "team" },
    { totalCount: -1 },
    { confirmationRequired: "true" },
    { working: null },
    ...[{ id: "" }, { name: null }, { state: "idle" }, { command: "" }].map(
      (fields) => ({ working: [{ ...item, ...fields }] }),
    ),
  ]) {
    assert.throws(
      () => response({ ...closed, ...invalid }),
      ProtocolValidationError,
    );
  }
});

test("起動引数は空の消去を許し、長すぎる値と制御文字を拒否する", () => {
  const request = (argumentsValue: unknown) => ({
    kind: "request",
    operationId: "startup-arguments",
    method: "cli.arguments.set",
    params: { cliId: "codex", arguments: argumentsValue },
  });
  for (const value of ["", '--model "gpt-6-luna"', "x".repeat(4096)]) {
    const parsed = parseRequest(request(value));
    assert.equal(parsed.method, "cli.arguments.set");
    if (parsed.method === "cli.arguments.set")
      assert.equal(parsed.params.arguments, value);
  }
  for (const value of [
    "x".repeat(4097),
    "--model\nother",
    "\t",
    "\0",
    "\u007f",
    1,
    null,
  ])
    assert.throws(() => parseRequest(request(value)));
});

test("Relayだけの招待はURLを復元しトークンを含めない", () => {
  const relayInvite = {
    ...invite,
    addresses: [],
    relayUrl: "https://relay.example.com/",
  };
  const withExtraneousToken = {
    ...relayInvite,
    token: "not-an-invitation-secret",
  };
  const text = inviteToText(withExtraneousToken);
  assert.deepEqual(inviteFromText(text), relayInvite);
});

test("外部からのRelay設定は不正なURLとトークンを拒否する", () => {
  const request = (relay: unknown) => ({
    kind: "request",
    operationId: "relay-settings",
    method: "host.relay.set",
    params: { relay },
  });
  for (const url of [
    "ftp://relay.example.com/",
    "https://user@relay.example.com/",
    "https://user:password@relay.example.com/",
    "https://",
  ])
    assert.throws(() => parseRequest(request({ url })));
  for (const token of [
    "",
    "with space",
    "with\ttab",
    "with\nnewline",
    "\0",
    "\u007f",
  ])
    assert.throws(() =>
      parseRequest(request({ url: "https://relay.example.com/", token })),
    );
});

test("Host情報は既定名と任意名を検証し、どちらもない旧Hostも受け付ける", () => {
  const host = {
    publicKey: invite.hostKey,
    hostName: invite.hostName,
    addresses: invite.addresses,
  };
  const parse = (result: unknown) =>
    parseResponse("host.info", { ok: true, result });
  for (const result of [
    host,
    { ...host, defaultHostName: host.hostName },
    { ...host, defaultHostName: "Mac", customHostName: host.hostName },
  ])
    assert.deepEqual(parse(result), { ok: true, result });
  for (const field of ["defaultHostName", "customHostName"]) {
    assert.throws(
      () => parse({ ...host, [field]: " " }),
      ProtocolValidationError,
    );
  }
});

test("Host名は63文字まで設定でき、省略とnullで解除できる", () => {
  const parse = (params: unknown) =>
    parseRequest({
      kind: "request",
      operationId: "rename",
      method: "host.name.set",
      params,
    }).params;
  const name = "👩‍💻".repeat(21);
  assert.deepEqual(parse({ name: ` ${name} ` }), { name });
  assert.deepEqual(parse({}), {});
  assert.deepEqual(parse({ name: null }), {});
  for (const invalid of [
    "",
    "　",
    "\u200b",
    name + "a",
    "a\0b",
    "a\n",
    "a\u202eb",
    1,
  ]) {
    assert.throws(() => parse({ name: invalid }), ProtocolValidationError);
  }
});

test("Host名の変更応答とイベントは表示名と既定名が必須で任意名を省略できる", () => {
  const parse = (result: unknown) =>
    parseResponse("host.name.set", { ok: true, result });
  const defaults = { hostName: "Mac", defaultHostName: "Mac" };
  for (const result of [
    defaults,
    { ...defaults, hostName: "開発用", customHostName: "開発用" },
  ]) {
    assert.deepEqual(parse(result), { ok: true, result });
    const event = { type: "host.name", ...result };
    assert.deepEqual(eventSchema.parse(event), event);
  }
  for (const invalid of [
    { hostName: "Mac" },
    { ...defaults, hostName: "" },
    { ...defaults, defaultHostName: "a".repeat(64) },
    { ...defaults, customHostName: null },
  ]) {
    assert.throws(
      () => eventSchema.parse({ type: "host.name", ...invalid }),
      ProtocolValidationError,
    );
  }
});

// 将来のHostが追加した値を受け取っても、登録情報を失わず接続できる。
test("古いClientは将来のconnectionScopeを省略と同じに扱い接続できる", () => {
  const result = {
    publicKey: invite.hostKey,
    hostName: "dev-host",
    addresses: invite.addresses,
  };
  const parsed = parseResponse("host.info", {
    ok: true,
    result: { ...result, connectionScope: "future-scope" },
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.deepEqual(parsed.result, result);
});

test("チーム一覧で履歴の取得指定と引数の省略を受け付ける", () => {
  const request = {
    kind: "request",
    operationId: "list",
    method: "teams.list",
  };
  assert.deepEqual(parseRequest(request).params, {});
  for (const params of [
    {},
    { includeHistory: false },
    { includeHistory: true },
  ])
    assert.deepEqual(parseRequest({ ...request, params }).params, params);
  assert.throws(
    () => parseRequest({ ...request, params: { includeHistory: "false" } }),
    ProtocolValidationError,
  );
});

test("チームの履歴一覧と詳細で取得範囲とバージョンを検証する", () => {
  const request = (method: string, params: object) =>
    parseRequest({ kind: "request", operationId: "versions", method, params });
  const list = "teams.versions.list";
  const read = "teams.version.read";
  const team = { teamId: "team" };
  for (const params of [team, { ...team, beforeVersion: 3, limit: 200 }])
    assert.deepEqual(request(list, params).params, params);
  for (const invalid of [
    { teamId: "" },
    { beforeVersion: 0 },
    { limit: 0 },
    { limit: 201 },
  ])
    assert.throws(
      () => request(list, { ...team, ...invalid }),
      ProtocolValidationError,
    );
  const version = { ...team, version: 1 };
  assert.deepEqual(request(read, version).params, version);
  for (const invalid of [
    team,
    { ...team, version: 0 },
    { ...team, version: 1.5 },
  ])
    assert.throws(() => request(read, invalid), ProtocolValidationError);
});

test("チームの作成と保存で確認間隔の範囲外を拒否する", () => {
  const definition = {
    name: "Team",
    description: "",
    instruction: "",
    roles: [],
    parent: { id: "primary", cli: "", model: "", tools: [], minimum: "" },
  };
  for (const method of ["teams.create", "teams.save"]) {
    const parse = (intervals: object) =>
      parseRequest({
        kind: "request",
        operationId: "team",
        method,
        params: { teamId: "team", definition: { ...definition, ...intervals } },
      });
    for (const intervals of [
      { checkMinutes: 0 },
      { checkMinutes: 1441 },
      { backgroundWakeMinutes: -1 },
      { backgroundWakeMinutes: 1441 },
      { checkMinutes: 1.5 },
    ])
      assert.throws(() => parse(intervals), ProtocolValidationError);
    for (const intervals of [
      { checkMinutes: 1, backgroundWakeMinutes: 0 },
      { checkMinutes: 1440, backgroundWakeMinutes: 1440 },
    ]) {
      const request = parse(intervals);
      if (request.method !== "teams.save" && request.method !== "teams.create")
        assert.fail();
      assert.deepEqual(request.params.definition, {
        ...definition,
        ...intervals,
      });
    }
  }
});

test("CLI 定義の保存要求から未知の項目を取り除く", () => {
  const file = { name: "icon", uploadId: "a".repeat(36) };
  const request = {
    kind: "request",
    operationId: "save",
    method: "cli.definition.save",
    params: { definition: "{}", files: [file] },
  };
  assert.deepEqual(
    parseRequest({
      ...request,
      extra: true,
      params: {
        ...request.params,
        extra: true,
        files: [{ ...file, extra: true }],
      },
    }),
    request,
  );
});

test("ファイル管理の要求は開いたフォルダー内の相対パスだけを受け付ける", () => {
  const check = (method: string, params: Record<string, unknown>) =>
    parseRequest({
      kind: "request",
      operationId: "manage",
      method,
      params: { root: "/work", ...params },
    });
  for (const method of [
    "files.create",
    "files.rename",
    "files.duplicate",
    "files.delete",
    "files.write",
  ]) {
    const params = (path: string) =>
      method === "files.rename"
        ? { from: "src/old", to: path }
        : method === "files.create"
          ? { path, kind: "file" }
          : {
              path,
              ...(method === "files.write" ? { contentBase64: "" } : {}),
            };
    assert.equal(check(method, params("src/new")).method, method);
    for (const path of [
      "",
      "/test",
      "C:file",
      "\\test",
      "a\\b",
      "./a",
      "a/../b",
      "a//b",
      "a/",
      "a\0b",
    ])
      assert.throws(() => check(method, params(path)), ProtocolValidationError);
  }
  assert.throws(
    () => check("files.rename", { from: "../old", to: "new" }),
    ProtocolValidationError,
  );
  assert.throws(
    () => check("files.create", { path: "new", kind: "symlink" }),
    ProtocolValidationError,
  );
  assert.equal(
    check("files.find", { query: "", start: 0, count: 10 }).method,
    "files.find",
  );
  assert.throws(
    () => check("files.find", { query: "a\0b", start: 0, count: 10 }),
    ProtocolValidationError,
  );
});

test("テキスト保存とワークスペース検索の要求を検査する", () => {
  const parse = (method: string, params: Record<string, unknown>) =>
    parseRequest({
      kind: "request",
      operationId: "edit",
      method,
      params: { root: "/work", ...params },
    });
  const write = {
    path: "file",
    contentBase64: "YQ==",
    expectedRevision: "old",
    force: false,
  };
  assert.equal(parse("files.write", write).method, "files.write");
  assert.throws(
    () => parse("files.write", { ...write, contentBase64: "*bad" }),
    ProtocolValidationError,
  );
  const search = {
    query: "code",
    folder: "src",
    caseSensitive: false,
    regex: true,
    maxResults: 500,
  };
  assert.equal(
    parse("files.searchWorkspace", search).method,
    "files.searchWorkspace",
  );
  for (const invalid of [
    { folder: "../src" },
    { query: "" },
    { maxResults: 0 },
    { maxResults: 501 },
  ])
    assert.throws(
      () => parse("files.searchWorkspace", { ...search, ...invalid }),
      ProtocolValidationError,
    );
});

test("ブランチ比較の要求でブランチ名と構文色分けの範囲を検証する", () => {
  const request = (method: string, params: object) =>
    parseReadRequest({
      kind: "request",
      operationId: "review",
      method,
      params: { root: "/repo", ...params },
    });
  const source = { kind: "branch", base: "origin/topic", path: "sample.ts" };
  request("git.branches", {});
  request("git.branchChanges", { base: source.base, start: 0, count: 20 });
  request("git.diffOpen", { source: { ...source, untracked: true } });
  request("git.diffSyntax", { source, startRow: 0, rowCount: 10 });
  assert.throws(
    () => request("git.diffSyntax", { source, startRow: 0, rowCount: 1025 }),
    ProtocolValidationError,
  );
  for (const base of [
    "-option",
    "main..next",
    "two words",
    "main\n",
    "main~1",
    "main:path",
  ]) {
    assert.throws(
      () => request("git.branchChanges", { base, start: 0, count: 1 }),
      ProtocolValidationError,
    );
    assert.throws(
      () => request("git.diffOpen", { source: { ...source, base } }),
      ProtocolValidationError,
    );
  }
});

test("CIの再実行とキャンセルには数字1〜20桁の実行IDが必要", () => {
  const request = (method: string, run: unknown, params: object = {}) =>
    parseRequest({
      kind: "request",
      operationId: "ci",
      method,
      params: { path: "/repo", run, ...params },
    });
  for (const method of ["forge.ci.rerun", "forge.ci.cancel"]) {
    for (const run of ["1", "12345678901234567890"]) {
      assert.deepEqual(request(method, run).params, { path: "/repo", run });
    }
    for (const run of [undefined, 42, "", "123456789012345678901", "1/cancel"])
      assert.throws(() => request(method, run), ProtocolValidationError);
  }
  for (const failedOnly of [true, false])
    assert.deepEqual(request("forge.ci.rerun", "42", { failedOnly }).params, {
      path: "/repo",
      run: "42",
      failedOnly,
    });
  assert.throws(
    () => request("forge.ci.rerun", "42", { failedOnly: "true" }),
    ProtocolValidationError,
  );
});

test("Gitの書き込みには対象と操作に応じた引数が必要", () => {
  const request = (method: string, args: object = {}) =>
    parseRequest({
      kind: "request",
      operationId: "write",
      method,
      params: { root: "/repo", ...args },
    });
  for (const method of ["git.stage", "git.unstage"]) {
    request(method, { all: true });
    request(method, { paths: ["dir/name"] });
    for (const args of [{}, { all: false }, { paths: [] }])
      assert.throws(() => request(method, args), ProtocolValidationError);
  }
  request("git.discard", { paths: ["file"], untracked: true });
  for (const action of ["stage", "unstage", "discard"])
    request("git.applyHunk", { action, path: "file", hunkIndex: 0 });
  for (const path of ["../x", "/x", "a\\b", "C:x", "a//b", "a/./b", "x\0"]) {
    for (const method of ["git.stage", "git.unstage", "git.discard"])
      assert.throws(
        () => request(method, { paths: [path] }),
        ProtocolValidationError,
      );
    assert.throws(
      () => request("git.applyHunk", { action: "stage", path, hunkIndex: 0 }),
      ProtocolValidationError,
    );
  }
  for (const hunkIndex of [-1, 4096, 1.5])
    assert.throws(
      () =>
        request("git.applyHunk", {
          action: "discard",
          path: "file",
          hunkIndex,
        }),
      ProtocolValidationError,
    );
  request("git.createCommit", { message: "subject\n\nbody", amend: true });
  for (const message of ["", " \t\n", "x\0"])
    assert.throws(
      () => request("git.createCommit", { message }),
      ProtocolValidationError,
    );
  for (const method of ["git.fetch", "git.pull", "git.push"]) request(method);
});

test("PRの詳細と作成に必要な項目を読み込み、無効な入力を拒否する", () => {
  const request = (method: string, params: object) =>
    parseRequest({ kind: "request", operationId: "pr", method, params });
  const params = {
    path: "/repo",
    title: "Fix",
    body: "",
    base: "release",
    draft: false,
    issue: 2,
  };
  assert.deepEqual(
    request("forge.pr", { path: "/repo", redetect: true }).params,
    { path: "/repo", redetect: true },
  );
  assert.deepEqual(request("forge.pr.create", params).params, params);
  for (const invalid of [
    { title: "  " },
    { base: "" },
    { body: "x\0" },
    { issue: 0 },
    { draft: "false" },
  ]) {
    assert.throws(
      () => request("forge.pr.create", { ...params, ...invalid }),
      ProtocolValidationError,
    );
  }
});

test("実行コマンド設定の空の ID、重複 ID、空白の名前とコマンドを拒否する", () => {
  const command = { id: "dev", name: "Develop", command: "make dev" };
  for (const commands of [
    [{ ...command, id: "" }],
    [command, command],
    [{ ...command, name: " \t" }],
    [{ ...command, command: " \n" }],
  ]) {
    assert.throws(
      () =>
        parseRequest({
          kind: "request",
          operationId: "settings",
          method: "workspace.commands.set",
          params: { path: "/project", commands },
        }),
      ProtocolValidationError,
    );
  }
});

test("外部の会話を再開する要求は、有効な ID をそのまま渡し、初回の指示との同時指定を拒否する", () => {
  const request = (params: object) =>
    parseRequest({
      kind: "request",
      operationId: "open",
      method: "cli.launch",
      params: { cliId: "codex", cwd: "/project", ...params },
    });
  const parsed = request({ sessionId: "external" });
  assert.equal(
    parsed.method === "cli.launch" && parsed.params.sessionId,
    "external",
  );
  for (const sessionId of ["", " ", "-flag", "bad\tvalue", "x".repeat(257)]) {
    assert.throws(() => request({ sessionId }), ProtocolValidationError);
  }
  for (const instruction of ["", "start"]) {
    assert.throws(
      () => request({ sessionId: "valid", instruction }),
      ProtocolValidationError,
    );
  }
});

test("初回のsnapshotは従来の形式と一覧付きの形式を読み、読めない項目を除く", () => {
  const snapshot = {
    type: "snapshot",
    host: {
      publicKey: invite.hostKey,
      hostName: invite.hostName,
      addresses: invite.addresses,
    },
    devices: [],
    currentDevicePublicKey: "2".repeat(64),
  };
  assert.deepEqual(eventSchema.parse(snapshot), snapshot);
  for (const instanceId of ["", null, 123])
    assert.deepEqual(eventSchema.parse({ ...snapshot, instanceId }), snapshot);
  const folder = {
    path: "/work",
    workspacePath: "/work",
    kind: "folder",
    openedAt: 1,
    inSidebar: true,
  };
  const terminal = {
    id: "shell",
    createdAt: 1,
    shell: "sh",
    cwd: folder.path,
    title: "sh",
    state: "running",
    cols: 80,
    rows: 24,
    lastDesktopSize: { cols: 80, rows: 24 },
  };
  assert.deepEqual(
    eventSchema.parse({
      ...snapshot,
      instanceId: "abc",
      folders: [folder, {}],
      terminals: [null, terminal],
    }),
    {
      ...snapshot,
      instanceId: "abc",
      folders: [folder],
      terminals: [terminal],
    },
  );
});
