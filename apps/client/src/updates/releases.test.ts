import { test } from "node:test";
import assert from "node:assert/strict";
import {
  effectiveHostChannel,
  hostRelease,
  latestRelease,
} from "./releases.ts";
const stable = { version: "0.1.205" };
const prerelease = { version: "0.1.206" };
const channels = { stable, prerelease };
test("開発版を受け取る場合でも公開版のほうが新しければ公開版を選ぶ", () => {
  assert.equal(latestRelease(channels, "stable"), stable);
  assert.equal(latestRelease(channels, "prerelease"), prerelease);
  assert.equal(
    latestRelease({ stable: prerelease, prerelease: stable }, "prerelease"),
    prerelease,
  );
  assert.equal(latestRelease({ stable }, "prerelease"), stable);
  assert.equal(latestRelease({ prerelease }, "stable"), undefined);
});
test("同居する WebUI だけが古い場合、Host のバージョンを下げずに WebUI を更新する", () => {
  const host = {
    publicKey: "key",
    hostName: "builder",
    addresses: [],
    version: "0.1.206",
    coLocatedWebUi: { installed: true, running: true, version: "0.1.204" },
  };
  assert.deepEqual(hostRelease(host, channels), {
    channel: "stable",
    latest: stable,
    updateHost: false,
    updateWeb: true,
    available: true,
  });
  assert.equal(hostRelease(host).available, false);
  assert.equal(
    hostRelease({ ...host, coLocatedWebUi: undefined }, channels).available,
    false,
  );
});
test("チャネル未対応の旧Hostで安定バージョンより新しいバージョンが動いていれば自動で開発バージョンを追随する", () => {
  const next = {
    stable: { version: "0.1.198" },
    prerelease: { version: "0.1.208" },
  };
  const legacyPre = {
    publicKey: "k1",
    hostName: "build-host",
    addresses: [],
    version: "0.1.206",
  };
  assert.equal(effectiveHostChannel(legacyPre, next), "prerelease");
  assert.deepEqual(hostRelease(legacyPre, next), {
    channel: "prerelease",
    latest: next.prerelease,
    updateHost: true,
    updateWeb: false,
    available: true,
  });
  const legacyStable = { ...legacyPre, version: "0.1.198" };
  assert.equal(effectiveHostChannel(legacyStable, next), "stable");
  assert.equal(
    effectiveHostChannel(legacyStable, next, "prerelease"),
    "prerelease",
  );
  assert.equal(
    hostRelease(legacyStable, next, "prerelease").latest?.version,
    "0.1.208",
  );
  // A newer Host that explicitly saved stable keeps stable even if version > stable.
  const modernStable = {
    ...legacyPre,
    updateChannel: "stable" as const,
    coLocatedWebUi: { installed: false, running: false },
  };
  assert.equal(
    effectiveHostChannel(modernStable, next, "prerelease"),
    "stable",
  );
});
