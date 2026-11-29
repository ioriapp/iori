import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

function plans(t, macos) {
  const temp = mkdtempSync(path.join(tmpdir(), "iori-device-plan-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const config = path.join(temp, "verification.json");
  writeFileSync(
    config,
    JSON.stringify({
      linux: { host: "linux-test" },
      windows: { host: "windows-test" },
      ...(macos ? { macos: { host: "macos-test" } } : {}),
    }),
  );
  const result = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { devicePlan } from ${JSON.stringify(new URL("./locks.mjs", import.meta.url).href)};
    const entries = ["verification/connection/run.mjs", "verification/clean-cache.mjs"];
    if (${macos}) entries.push("scripts/release/macos.mjs");
    console.log(JSON.stringify(Object.fromEntries(entries.map(entry => [entry, devicePlan(entry)]))));
    `,
    ],
    {
      cwd: path.resolve(import.meta.dirname, "../.."),
      encoding: "utf8",
      env: { ...process.env, IORI_VERIFICATION_LOCAL: config },
    },
  );
  return JSON.parse(result);
}

const legacyPlans = {
  "verification/connection/run.mjs": [
    { device: "android", shared: false },
    { device: "linux-test", shared: true },
    { device: "windows-test", shared: false },
  ],
  "verification/clean-cache.mjs": [
    { device: "android", shared: false },
    { device: "linux-test", shared: false },
    { device: "windows-test", shared: false },
  ],
};

test("existing verification entries work without macOS configuration", (t) => {
  assert.deepEqual(plans(t, false), legacyPlans);
});

test("macOS release exclusively locks its own machine without changing other plans", (t) => {
  assert.deepEqual(plans(t, true), {
    ...legacyPlans,
    "scripts/release/macos.mjs": [{ device: "macos-test", shared: false }],
  });
});
