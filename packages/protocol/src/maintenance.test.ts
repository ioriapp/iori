import assert from "node:assert/strict";
import test from "node:test";
import {
  hostUpdateChannel,
  parseMaintenanceParams,
  parseReleaseChannels,
  parseResult,
  ProtocolValidationError,
} from "./index.ts";

test("Hostのチャネルと同居WebUIの状態は省略可能で、設定と取得で同じ値を扱う", () => {
  const host = { publicKey: "a".repeat(64), hostName: "PC", addresses: [] };
  assert.deepEqual(parseResult("host.info", host), host);
  assert.equal(hostUpdateChannel(parseResult("host.info", host)), "stable");
  const set = "host.update.channel.set";
  const coLocatedWebUi = {
    installed: true,
    running: false,
    version: "1.0.0",
    publicUrl: "https://pc.example/",
  };
  for (const channel of ["stable", "prerelease"]) {
    const info = { ...host, updateChannel: channel, coLocatedWebUi };
    assert.deepEqual(parseResult("host.info", info), info);
    assert.equal(hostUpdateChannel(parseResult("host.info", info)), channel);
    assert.deepEqual(parseMaintenanceParams(set, { channel }), { channel });
    assert.deepEqual(parseResult(set, { channel }), { channel });
  }
  for (const parse of [
    () => parseMaintenanceParams(set, { channel: "latest" }),
    () => parseResult(set, { channel: false }),
    () => parseResult("host.info", { ...host, updateChannel: "other" }),
    () =>
      parseResult("host.info", {
        ...host,
        coLocatedWebUi: { ...coLocatedWebUi, publicUrl: "file:///tmp" },
      }),
  ])
    assert.throws(parse, ProtocolValidationError);
});

test("更新の準備・実行・結果の再取得で同居WebUIの対象と計画を維持する", () => {
  const version = "1.2.3";
  const confirmation = {
    canContinue: true,
    hasOpenTerminals: false,
    targets: [],
  };
  for (const method of ["host.update.prepare", "host.update"] as const) {
    const params =
      method === "host.update" ? { version, ...confirmation } : { version };
    assert.deepEqual(parseMaintenanceParams(method, params), params);
    const both = { ...params, includeCoLocatedWebUi: true };
    assert.deepEqual(parseMaintenanceParams(method, both), both);
    assert.throws(
      () =>
        parseMaintenanceParams(method, { ...params, includeCoLocatedWebUi: 1 }),
      ProtocolValidationError,
    );
  }
  const plan = {
    ...confirmation,
    version,
    coLocatedWebUi: { version: "1.2.2", targetVersion: version, running: true },
  };
  assert.deepEqual(parseResult("host.update.prepare", plan), plan);
  const status = {
    operationId: "update",
    kind: "update",
    phase: "downloading",
    plan,
  };
  assert.deepEqual(parseResult("host.maintenance.status", { status }), {
    status,
  });
  assert.throws(
    () =>
      parseResult("host.update.prepare", {
        ...plan,
        coLocatedWebUi: { targetVersion: "latest" },
      }),
    ProtocolValidationError,
  );
});

test("Hostの更新後に同居WebUIの失敗と復元の成否を取得できる", () => {
  for (const webUiRestored of [true, false]) {
    const status = {
      operationId: "update",
      kind: "update",
      phase: "succeeded",
      webUiError: "start",
      webUiRestored,
      completed: ["host"],
    };
    assert.deepEqual(parseResult("host.maintenance.status", { status }), {
      status,
    });
    for (const invalid of [{ webUiError: true }, { webUiRestored: "false" }])
      assert.throws(
        () => parseResult("host.update", { ...status, ...invalid }),
        ProtocolValidationError,
      );
  }
});

test("署名対象のチャネル一覧は世代・日時・各リリースと互換性の情報を検証する", () => {
  const stable = {
    version: "1.0.1",
    manifestSha256: "f".repeat(64),
    notesUrl: "https://example.org/v1.0.1",
    dockerVersion: "1.0.0",
  };
  const channels = {
    schemaVersion: 1,
    generation: 2,
    publishedAt: "2026-12-31T01:00:00Z",
    stable,
  };
  const full = {
    ...channels,
    prerelease: { version: "1.0.2-rc.1" },
    minClientVersion: "1.0.0",
    minHostVersion: "0.1.9",
  };
  for (const input of [channels, full])
    assert.deepEqual(parseReleaseChannels(input), input);
  for (const invalid of [
    { schemaVersion: 2 },
    { generation: -1 },
    { generation: 1.2 },
    { generation: Number.MAX_SAFE_INTEGER + 1 },
    { publishedAt: "2025-02-29T00:00:00Z" },
    { publishedAt: "today" },
    { stable: undefined },
    { stable: { ...stable, manifestSha256: "bad" } },
    { stable: { ...stable, notesUrl: "javascript:alert(1)" } },
    { prerelease: { version: "latest" } },
    { minClientVersion: "*" },
  ])
    assert.throws(
      () => parseReleaseChannels({ ...channels, ...invalid }),
      ProtocolValidationError,
    );
});
