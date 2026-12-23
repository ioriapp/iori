import { strict as assert } from "node:assert";
import test from "node:test";
import {
  normalizeInstallerSshDestination,
  validateSshDestination,
} from "./ssh-destination.ts";

test("SSH aliases, users and ports retain their spelling and recommend an alias for IPv6 or a nonstandard port", () => {
  for (const [value, recommendAlias] of [
    ["build-1_dev.local", false],
    ["user@host", false],
    ["user@host:22", false],
    ["host:1", true],
    ["user@host:65535", true],
    ["[::1]", true],
    ["dev@[2001:db8::2]:22", true],
  ] as const) {
    assert.deepEqual(validateSshDestination(` ${value} `), {
      ok: true,
      value,
      recommendAlias,
    });
  }
  assert.equal(validateSshDestination("  "), "empty");
});

test("SSH rejects passwords, options, control characters, malformed addresses and command syntax", () => {
  assert.equal(validateSshDestination("dev:password@host"), "password");
  for (const raw of [
    "-host",
    "-dev@host",
    "dev@-host",
    "dev@host:0",
    "host:65536",
    "dev@host:",
    "dev@host:abc",
    "user@host@host",
    "host+suffix",
    "a b",
    "a\nb",
    "a\0b",
    "a/b",
    "a\\b",
    "a;b",
    "$(hostname)",
    "ssh://dev@host",
    "::1",
    "[1234]",
    "dev@[:::]:22",
  ])
    assert.equal(validateSshDestination(raw), "invalid", raw);
});

test("only installer destinations that preserve the SSH address are suggested", () => {
  assert.equal(
    normalizeInstallerSshDestination("ssh://me@host:2222"),
    "me@host:2222",
  );
  assert.equal(normalizeInstallerSshDestination("alias"), "alias");
  for (const raw of [
    undefined,
    "ssh://dev:password@host",
    "name:password@host",
    "ssh://host:0",
    "ssh://host/path",
    "ssh://host?port=22",
    "ssh://host%20name",
  ]) {
    assert.equal(normalizeInstallerSshDestination(raw), undefined);
  }
});
