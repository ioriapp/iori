import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const posix = { skip: process.platform === "win32" };

async function fixture(t, deleteData) {
  const root = await mkdtemp(join(tmpdir(), "iori-uninstall-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const backup = join(root, "backup");
  const request = {
    hostKey: "test",
    status: { kind: "uninstall", phase: "removing", completed: [], deleteData },
    statusFile: join(root, "status.json"),
    receipt: join(root, "receipt.json"),
    bundle: join(root, "bundle"),
    storage: join(root, "storage"),
    backups: [backup],
  };
  // Generate the script with an isolated home, including the CLI link it removes.
  const env = { HOME: root, PATH: `${root}:/usr/bin:/bin` };
  async function generate(source) {
    return run(
      process.execPath,
      ["--input-type=module", "-e", source, JSON.stringify(request)],
      { env },
    );
  }
  async function windowsScript() {
    await writeFile(join(root, "powershell.exe"), "#!/bin/sh\nexit 0\n", {
      mode: 0o700,
    });
    await generate(`
      import { launchRemoval } from "./scripts/release/uninstall-windows.mjs";
      await launchRemoval(JSON.parse(process.argv[1]));
    `);
    return readFile(request.receipt + ".ps1", "utf8");
  }
  async function uninstall(blockedFolder, blockedFile = "") {
    await writeFile(
      join(root, "rm"),
      `#!/bin/sh
for path do
  case "$path" in
    "$blockedFile"|"$blockedFolder") exit 1 ;;
    -*|"$HOME"/*) ;;
    *) exit 2 ;;
  esac
done
exec /bin/rm "$@"
`,
      { mode: 0o700 },
    );
    const { stdout } = await generate(`
      import { removalScript } from "./scripts/release/uninstall-posix.mjs";
      process.stdout.write(removalScript(JSON.parse(process.argv[1]), ":", ":"));
    `);
    await assert.rejects(
      run("/bin/sh", ["-c", stdout], {
        env: { ...env, blockedFile, blockedFolder },
      }),
      { code: 1 },
    );
    return JSON.parse(await readFile(request.receipt, "utf8")).status;
  }
  return { backup, request, windowsScript, uninstall };
}

test(
  "保存データを残すときはバックアップ内で削除できなかった項目だけを案内する",
  posix,
  async (t) => {
    const { backup, uninstall } = await fixture(t, false);
    const database = join(backup, "database");
    const file = join(backup, '.old "host"\\archive');
    const folder = join(backup, "previous 'host'\n");
    await mkdir(database, { recursive: true });
    await writeFile(join(database, "host.sqlite"), "saved");
    await mkdir(folder);
    await writeFile(file, "locked");
    await writeFile(join(backup, "request.json"), "removable");

    const status = await uninstall(folder, file);
    assert.equal(status.phase, "failed");
    assert.equal(status.stage, "program");
    assert.deepEqual(status.failedPaths.sort(), [file, folder].sort());
    assert.equal(
      await readFile(join(database, "host.sqlite"), "utf8"),
      "saved",
    );
    assert.deepEqual(
      (await readdir(backup)).map((name) => join(backup, name)).sort(),
      [database, file, folder].sort(),
    );
  },
);

test(
  "Windows で保存データを残すときは一覧を取得できなくてもバックアップ全体の削除を案内しない",
  posix,
  async (t) => {
    const { backup, windowsScript } = await fixture(t, false);
    const script = await windowsScript();
    const cleanup = script.slice(
      script.indexOf(backup),
      script.indexOf("  Complete-RemovalStage"),
    );
    assert.match(
      cleanup,
      /Remove-Paths @\(Get-ChildItem .*\$_\.Name -ne 'database'.*FullName\)/u,
    );
    assert.doesNotMatch(cleanup, /Record-RemovalFailure \$(?!null\b)/u);
  },
);

test(
  "保存データも削除するときはバックアップごと削除し、失敗したフォルダーを data で記録する",
  posix,
  async (t) => {
    const { backup, request, uninstall, windowsScript } = await fixture(
      t,
      true,
    );
    const other = join(backup, "..", "other-backup");
    request.backups.push(other);
    for (const path of request.backups) {
      await mkdir(join(path, "database"), { recursive: true });
      await writeFile(join(path, "database/host.sqlite"), "saved");
    }
    const status = await uninstall(backup);
    assert.equal(status.phase, "failed");
    assert.equal(status.stage, "data");
    assert.deepEqual(status.failedPaths, [backup]);
    assert.equal(existsSync(other), false);

    const [program, data] = (await windowsScript()).split("$stage='data'");
    assert.ok(!program.includes(backup));
    assert.ok(
      data.includes(
        `Remove-Paths @('${request.storage}','${backup}','${other}')`,
      ),
    );
  },
);
