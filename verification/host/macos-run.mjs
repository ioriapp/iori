import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { lockEntry } from "../native/locks.mjs";
import { runMacosHost } from "../native/macos-host.mjs";

await lockEntry(import.meta.url);

// Browser installation requires a desktop. The maintenance fixture uses
// systemd, and the PATH refresh test edits the Windows registry.
const excluded = new Set([
  "browser-preview.test.mjs",
  "maintenance.test.mjs",
  "cli-path-refresh.test.mjs",
]);
const tests = (await readdir(import.meta.dirname + "/../../e2e/host"))
  .filter((name) => name.endsWith(".test.mjs") && !excluded.has(name))
  .map((name) => "e2e/host/" + name);
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7);
const targets =
  only === undefined
    ? tests
    : only.split(",").map((item) => {
        const name = item.trim();
        const match = tests.find(
          (file) =>
            file === name ||
            file === `e2e/host/${name}` ||
            file === `e2e/host/${name}.test.mjs`,
        );
        if (!match) throw new Error(`macOS の対象試験が見つかりません ${name}`);
        return match;
      });
const evidence = resolve(
  process.env.IORI_VERIFICATION_EVIDENCE_ROOT ??
    ".local/evidence/macos-host-e2e",
  `run-${Date.now()}-${process.pid}`,
);
await runMacosHost(evidence, { targets }, async ({ run, quote }) => {
  await run(
    `exec node --test --test-timeout=60000 --test-reporter=tap ${targets.map(quote).join(" ")}`,
    "test.tap",
    "test-stderr.log",
  );
});
