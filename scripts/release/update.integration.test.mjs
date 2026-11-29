import assert from "node:assert/strict";
import test from "node:test";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import {
  cp,
  symlink,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import {
  encodeFrame,
  decodeFrame,
  FrameDecoder,
} from "../../packages/protocol/src/framing.ts";
import { tmpdir } from "node:os";
const run = promisify(execFile);

// E2E cannot deterministically lose service-manager access during rollback.
// Substitute systemctl to inject the stop outcome and observe start requests;
// the updater, Linux adapter, extraction, moves, copies and result writes are real.
test(
  "Host rollback preserves data when stop is denied",
  { skip: process.platform !== "linux" },
  async () => {
    const root = await mkdtemp(join(tmpdir(), "iori-update-"));
    try {
      const bundle = join(root, "bundle"),
        work = join(root, "work"),
        storage = join(root, "storage");
      for (const directory of [
        bundle,
        work,
        storage,
        join(root, "new"),
        join(root, "bin"),
      ])
        await mkdir(directory);
      await writeFile(join(bundle, "version"), "old");
      await writeFile(join(root, "new/version"), "new");
      for (const file of ["host.sqlite", "host.sqlite-wal", "host.sqlite-shm"])
        await writeFile(join(storage, file), `before:${file}`);
      const archive = join(work, "host.tar.gz");
      await run("tar", ["-czf", archive, "-C", join(root, "new"), "."]);
      await writeFile(
        join(root, "bin/systemctl"),
        `#!${process.execPath}
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
const root=${JSON.stringify(root)};
const state=join(root,'calls.json');
const calls=existsSync(state)?JSON.parse(readFileSync(state,'utf8')):[];
const operation=process.argv[3];calls.push(operation);writeFileSync(state,JSON.stringify(calls));
if(operation==='stop'&&calls.filter(x=>x==='stop').length===2)process.exit(1);
if(operation==='start'){
  if(readFileSync(join(root,'bundle/version'),'utf8')==='new'){
    for(const file of ['host.sqlite','host.sqlite-wal','host.sqlite-shm'])writeFileSync(join(root,'storage',file),'live:'+file);
    process.exit(1);
  }
  writeFileSync(join(root,'old-started'),'yes');
}
`,
        { mode: 0o700 },
      );
      const statusFile = join(root, "result.json");
      const request = join(work, "request.json");
      await writeFile(
        request,
        JSON.stringify({
          bundle,
          storage,
          archive,
          unit: "iori-update-test.service",
          statusFile,
          status: {
            operationId: "rollback",
            kind: "update",
            phase: "installing",
          },
        }),
      );
      // retain() writes only inside this isolated storage.
      await mkdir(join(storage, "maintenance"));
      await run(
        process.execPath,
        [resolve("scripts/release/update.mjs"), request],
        {
          env: {
            ...process.env,
            PATH: join(root, "bin") + ":" + process.env.PATH,
            XDG_RUNTIME_DIR: join(root, "runtime"),
          },
        },
      );
      assert.equal(await readFile(join(bundle, "version"), "utf8"), "old");
      assert.equal(await readFile(join(root, "old-started"), "utf8"), "yes");
      for (const file of ["host.sqlite", "host.sqlite-wal", "host.sqlite-shm"])
        assert.equal(
          await readFile(join(storage, file), "utf8"),
          `live:${file}`,
        );
      const status = JSON.parse(await readFile(statusFile, "utf8"));
      assert.equal(status.reason, "restore-data");
      assert.equal(status.restored, false);
      assert.equal(status.stage, "stop");
      assert.equal(await readFile(join(work, "failed/version"), "utf8"), "new");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test(
  "macOS detached update waits for the old PID and the new Host response, then retains the backup",
  { skip: process.platform !== "linux" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-macos-update-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const bundle = join(root, "bundle"),
      work = join(root, "work"),
      storage = join(root, "storage");
    const bin = join(root, "bin"),
      next = join(root, "new");
    for (const path of [
      bundle,
      work,
      join(storage, "maintenance"),
      bin,
      join(next, "node_modules/@iori"),
    ])
      await mkdir(path, { recursive: true });
    await symlink(
      resolve("packages/protocol"),
      join(next, "node_modules/@iori/protocol"),
    );
    await writeFile(join(bundle, "version"), "old");
    await writeFile(join(next, "version"), "new");
    const archive = join(work, "macos.tar.gz");
    await run("tar", ["-czf", archive, "-C", next, "."]);
    for (const file of ["update.mjs", "update-macos.mjs", "move-bundle.mjs"])
      await cp(resolve("scripts/release", file), join(work, file));
    await symlink(process.execPath, join(work, "node"));

    const database = join(storage, "host.sqlite");
    const oldHost = spawn(
      process.execPath,
      [
        "-e",
        `
    process.on("SIGTERM", () => setTimeout(() => {
      require("node:fs").writeFileSync(process.argv[1], "final state");
      process.exit(0);
    }, 250));
    process.on("message", () => {});
    process.send("ready");
  `,
        database,
      ],
      { stdio: ["ignore", "ignore", "ignore", "ipc"] },
    );
    t.after(() => {
      if (oldHost.exitCode === null) oldHost.kill("SIGKILL");
    });
    await once(oldHost, "message");
    const control = join(storage, "control.json");
    const statusFile = join(storage, "maintenance/result.json");
    let received;
    const server = createServer((socket) => {
      const decoder = new FrameDecoder();
      socket.on("data", (data) => {
        for (const frame of decoder.push(data)) {
          received = decodeFrame(frame);
          socket.end(
            encodeFrame({ ok: true, result: { instanceId: "new-host" } }),
          );
        }
      });
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const port = server.address().port;
    await writeFile(control, JSON.stringify({ port, token: "old" }));
    const unit = "io.github.ioriapp.iori.host";
    const target = `gui/${process.getuid()}/${unit}`;
    await writeFile(
      join(bin, "launchctl"),
      `#!/bin/sh
case "$1/$2" in
 "print/${target}") printf 'pid = %s\\n' "${oldHost.pid}";;
 "bootout/${target}") kill -TERM "${oldHost.pid}";;
 "bootstrap/gui/${process.getuid()}") [ "$3" = "$HOME/Library/LaunchAgents/${unit}.plist" ] || exit 1
  printf '%s' '{"port":${port},"token":"new"}' > "$HOME/storage/control.json";;
 *) exit 2;;
esac
`,
      { mode: 0o700 },
    );
    const request = {
      storage,
      bundle,
      archive,
      unit,
      statusFile,
      status: { phase: "installing" },
    };
    await writeFile(join(work, "request.json"), JSON.stringify(request));
    const platform = join(root, "platform.mjs");
    await writeFile(
      platform,
      'Object.defineProperty(process, "platform", {value: "darwin"});',
    );
    await run(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
    import { launchUpdate } from "./scripts/release/update-macos.mjs";
    process.stdin.resume(); // The running Host normally owns the event loop.
    const { exited } = await launchUpdate({}, process.argv[1]);
    process.exitCode = await exited;
    process.stdin.destroy();
  `,
        work,
      ],
      {
        env: {
          ...process.env,
          HOME: root,
          PATH: bin + ":" + process.env.PATH,
          NODE_OPTIONS: "--import=" + platform,
        },
      },
    );
    assert.equal(
      JSON.parse(await readFile(statusFile, "utf8")).phase,
      "succeeded",
    );
    assert.equal(received.method, "host.info");
    assert.equal(received.token, "new");
    assert.equal(await readFile(join(bundle, "version"), "utf8"), "new");
    assert.equal(await readFile(join(work, "previous/version"), "utf8"), "old");
    assert.equal(
      await readFile(join(work, "database/host.sqlite"), "utf8"),
      "final state",
    );
    assert.equal(
      await readFile(join(storage, "maintenance/previous-update.txt"), "utf8"),
      work,
    );
  },
);
