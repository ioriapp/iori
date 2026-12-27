import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { command, root } from "../../scripts/release/common.mjs";
import { local as verificationLocal } from "./local.mjs";
import { runMacosBeforeBuildHook } from "./macos.mjs";
import { gate } from "./remote.mjs";
import { createSourceArchive } from "./source.mjs";

const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

export async function runMacosHost(evidence, summary, verify, preflight) {
  const { host, home, user } = verificationLocal.macos;
  gate({ devices: [host], requireFreePorts: false });
  const started = Date.now();
  const directory = `${home}/.local/iori-${randomBytes(8).toString("hex")}`;
  const remote = join(directory, "source");
  const ssh = (script, options) =>
    command(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        host,
        `set -eu
test "$(uname -s)" = Darwin
test "$(id -un)" = ${quote(user)}
test "$HOME" = ${quote(home)}
${script}`,
      ],
      options,
    );
  const run = async (script, stdout, stderr = stdout) => {
    const out = await open(join(evidence, stdout), "w");
    let err;
    try {
      if (stderr !== stdout) err = await open(join(evidence, stderr), "w");
      await ssh(
        `cd ${quote(directory)}
export TMPDIR="$PWD/tmp"
cd source
${script}`,
        { stdio: ["ignore", out.fd, err?.fd ?? out.fd] },
      );
    } finally {
      await Promise.all([out.close(), err?.close()]);
    }
  };
  const upload = (file, name) =>
    command("scp", ["-B", file, `${host}:${remote}/${name}`]);
  const download = (name) =>
    command("scp", ["-B", `${host}:${remote}/${name}`, evidence]);
  await mkdir(evidence, { recursive: true });
  console.log(`macOS Host 検証記録 ${evidence}`);
  const local = await mkdtemp(join(tmpdir(), "iori-macos-"));
  let created = false;
  summary.passed = false;
  try {
    await ssh(`mkdir -m 700 ${quote(directory)}`);
    created = true;
    // Git hooks created by the tests use CommonJS. A temporary directory
    // inside the source tree inherits its package.json ("type": "module").
    await ssh(`cd ${quote(directory)} && mkdir source tmp`);
    await preflight?.(run);
    const archive = join(local, "source.tar");
    await createSourceArchive(root, archive);
    await upload(archive, "source.tar");
    await runMacosBeforeBuildHook();
    await run(
      `tar -mxf source.tar
rm source.tar
node --input-type=module -e 'import { refreshSourceMtimes } from "./verification/native/source.mjs"; await refreshSourceMtimes(".")'
export CARGO_TARGET_DIR="$HOME/.local/iori-cache/cargo-target"
pnpm install --frozen-lockfile --store-dir "$HOME/Library/pnpm/store"
node verification/native/node-pty.mjs
pnpm --filter @iori/host build:native`,
      "build.log",
    );
    const ready = Date.now();
    summary.prepareMs = ready - started;
    try {
      await verify({ run, download, quote });
      summary.passed = true;
    } finally {
      summary.testMs = Date.now() - ready;
    }
  } finally {
    try {
      if (created) {
        try {
          // Do not log other processes, their arguments or their environments.
          await run(
            `cd ..
exec node --input-type=module -e '
import {execFileSync} from "node:child_process";
const rows = execFileSync("ps", ["-ww","-U",String(process.getuid()),"-o","pid=,command="], {encoding:"utf8"});
const pids = rows.split("\\n").filter(line=>line.includes(process.cwd()+"/")).map(line=>line.trim().split(" ")[0]);
console.log(JSON.stringify({remainingPids:pids}));
if (pids.length) process.exitCode = 1;
'`,
            "processes.log",
          );
        } finally {
          await ssh(`rm -rf -- ${quote(directory)}
test ! -e ${quote(directory)}`);
          summary.removed = true;
        }
      }
    } catch (error) {
      summary.passed = false;
      throw error;
    } finally {
      await rm(local, { recursive: true, force: true });
      summary.totalMs = Date.now() - started;
      await writeFile(
        join(evidence, "summary.json"),
        JSON.stringify(summary, null, 2) + "\n",
      );
      console.log(JSON.stringify(summary));
    }
  }
}
