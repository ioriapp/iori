import assert from "node:assert/strict";
import { test } from "node:test";
import { isGrokBuildUnifiedVersion, matchesGrokCommand } from "./version.ts";

test("Grok Build 2.x and later and unified versions identify aliases", async () => {
  for (const version of [
    "grok 2.0.1",
    "Grok 2",
    "grok 3.0.0",
    "grok 20.0.1",
    "grok 1.9.0 [unified]",
    "notice\n  Grok 2.1.0",
  ]) {
    assert.equal(isGrokBuildUnifiedVersion(version), true, version);
    for (const command of [
      "cursor-agent",
      "agent",
      "/usr/bin/agent",
      "C:\\Tools\\cursor-agent.exe",
    ])
      assert.equal(
        await matchesGrokCommand(command, async () => version),
        true,
        command,
      );
  }
});

test("Explicit commands accept old or unavailable versions; shared aliases do not", async () => {
  for (const version of [
    "grok 1.8.0",
    "grok 1.9.0",
    "2026.12.04-3564be9",
    "cursor-agent 2.0.1",
    undefined,
  ]) {
    assert.equal(isGrokBuildUnifiedVersion(version), false);
    for (const command of [
      "grok",
      "/usr/bin/grok",
      "C:\\Program Files\\GROK.EXE",
      "grok.cmd",
      "grok.bat",
      "other-grok",
      "/opt/custom/grok-wrapper",
      "node '/opt/custom/grok-wrapper.mjs'",
    ])
      assert.equal(
        await matchesGrokCommand(command, async () => {
          assert.fail("explicit commands do not require a version probe");
        }),
        true,
        command,
      );
    for (const command of [
      "agent",
      "cursor-agent",
      "C:\\Tools\\CURSOR-AGENT.CMD",
    ])
      assert.equal(
        await matchesGrokCommand(command, async () => version),
        false,
        command,
      );
  }
});
