import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

function fixture(t) {
  const temp = mkdtempSync(path.join(tmpdir(), "iori-macos-hook-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const config = path.join(temp, "verification.json");
  const hookPath = path.join(temp, "before build.sh");
  const marker = path.join(temp, "marker");
  function run(macos) {
    writeFileSync(config, JSON.stringify({ macos }));
    const result = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { runMacosBeforeBuildHook } from ${JSON.stringify(new URL("./macos.mjs", import.meta.url).href)};
        console.log(JSON.stringify(await runMacosBeforeBuildHook()));`,
      ],
      {
        cwd: temp,
        encoding: "utf8",
        env: { ...process.env, IORI_VERIFICATION_LOCAL: config },
      },
    );
    assert.ifError(result.error);
    return result;
  }
  return { config, hookPath, marker, run };
}

function value(result) {
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim().split("\n").at(-1));
}

test("unconfigured macOS hook is skipped", (t) => {
  const { run } = fixture(t);
  assert.deepEqual(value(run({})), { ran: false, reason: "not-configured" });
});

test("missing macOS hook is skipped", (t) => {
  const { hookPath, run } = fixture(t);
  assert.deepEqual(value(run({ beforeBuildHook: hookPath })), {
    ran: false,
    reason: "missing",
    path: hookPath,
  });
});

test("configured macOS hook is executed", (t) => {
  const { hookPath, marker, run } = fixture(t);
  writeFileSync(hookPath, "#!/bin/sh\nprintf 'ran' > marker\n", {
    mode: 0o700,
  });
  assert.deepEqual(value(run({ beforeBuildHook: hookPath })), {
    ran: true,
    path: hookPath,
  });
  assert.equal(readFileSync(marker, "utf8"), "ran");
});

test("nonzero macOS hook exit fails", (t) => {
  const { hookPath, run } = fixture(t);
  writeFileSync(hookPath, "#!/bin/sh\nexit 7\n", { mode: 0o700 });
  const result = run({ beforeBuildHook: hookPath });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exit 7/);
});

test("non-string macOS hook configuration fails", (t) => {
  const { config, run } = fixture(t);
  const result = run({ beforeBuildHook: 123 });
  assert.notEqual(result.status, 0);
  assert.ok(
    result.stderr.includes(
      `${config} の macos.beforeBuildHook は文字列で設定してください`,
    ),
  );
});
