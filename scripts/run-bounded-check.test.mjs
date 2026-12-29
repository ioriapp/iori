import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test(
  "依存の導入前と Terminal デーモンのビルド前は残った検証の回収を保留する",
  {
    skip: process.platform !== "linux",
  },
  (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "iori-bounded-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const runner = "scripts/run-bounded-check.mjs";
    for (const file of [
      ".node-version",
      runner,
      "verification/native/locks.mjs",
      "verification/native/local.mjs",
      "verification/lifecycle.mjs",
      "verification/process-memory.mjs",
      "verification/terminal/daemon-process.mjs",
      "apps/host/src/terminal/daemon/launch.ts",
      "apps/host/src/terminal/daemon/channel.ts",
      "apps/host/src/terminal/daemon/protocol.ts",
    ])
      cpSync(join(import.meta.dirname, "..", file), join(cwd, file));

    const stale = join(cwd, "iori-host-e2e-stale");
    const root = join(stale, "iori-host");
    const owner = JSON.stringify({ pid: 0, daemonRoots: [root] });
    mkdirSync(join(root, "terminal-daemon"), { recursive: true });
    writeFileSync(join(stale, "verification-owner.json"), owner);
    writeFileSync(join(root, "terminal-daemon/connection.json"), '{"pid":0}');

    // Even on regression, only expose our fixture to the stale-run scan.
    writeFileSync(
      join(cwd, "isolate.mjs"),
      `
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    const read = fs.readdir;
    fs.readdir = (path, options) => path === process.env.TMPDIR ? read(path, options) : [];
    syncBuiltinESMExports();
  `,
    );
    writeFileSync(join(cwd, "systemctl"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });
    writeFileSync(
      join(cwd, "systemd-run"),
      '#!/bin/sh\nwhile [ "$1" != "$NODE" ]; do shift; done\nexec "$@"\n',
      { mode: 0o755 },
    );

    function check(expression = "process.cwd()") {
      const result = execFileSync(
        process.execPath,
        [
          "--import",
          "./isolate.mjs",
          runner,
          "--memory-only",
          "node",
          "-p",
          expression,
        ],
        {
          cwd,
          encoding: "utf8",
          env: {
            ...process.env,
            TMPDIR: cwd,
            NODE: process.execPath,
            PATH: cwd + ":" + process.env.PATH,
          },
        },
      );
      assert.equal(result.trim(), cwd);
    }
    const marker = join(stale, "verification-owner.json");
    check();
    assert.equal(readFileSync(marker, "utf8"), owner);
    const addon = join(cwd, "apps/host/node_modules/@iori/terminal-native");
    const source = join(import.meta.dirname, "../apps/host/terminal-native");
    cpSync(join(source, "index.js"), join(addon, "index.js"));
    check();
    assert.equal(readFileSync(marker, "utf8"), owner);

    // The command creating the addon should recover the same run on exit.
    const binary = "iori_terminal_native.node";
    check(
      `require('node:fs').copyFileSync(${JSON.stringify(join(source, binary))}, ${JSON.stringify(join(addon, binary))}); process.cwd()`,
    );
    assert.equal(existsSync(stale), false);
  },
);
