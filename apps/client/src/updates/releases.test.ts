import { test } from "node:test";
import assert from "node:assert/strict";
import { hostRelease, latestRelease } from "./releases.ts";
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
