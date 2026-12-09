import assert from "node:assert/strict";
import { test } from "node:test";
import { modelCommand } from "../models.ts";
import { antigravityProbeEnvironment } from "./models.ts";

test("Antigravity disables automatic updates for probes only on Windows", () => {
  assert.deepEqual(antigravityProbeEnvironment("win32"), {
    AGY_CLI_DISABLE_AUTO_UPDATE: "true",
  });
  assert.equal(antigravityProbeEnvironment("linux"), undefined);
  assert.equal(antigravityProbeEnvironment("darwin"), undefined);
});

test("modelCommand passes the supplied environment to its shell", async () => {
  const windows = process.platform === "win32";
  const output = await modelCommand(
    windows
      ? { id: "cmd", label: "Command Prompt", executable: "cmd.exe", args: [] }
      : { id: "bash", label: "Bash", executable: "/bin/bash", args: [] },
    windows
      ? "echo %IORI_TEST_MODEL_ENV%"
      : 'printf "%s" "$IORI_TEST_MODEL_ENV"',
    new AbortController().signal,
    { IORI_TEST_MODEL_ENV: "probe-test" },
  );
  assert.equal(output.trim(), "probe-test");
});
