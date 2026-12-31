import { existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { moveBundle } from "./move-bundle.mjs";

const main = "host.sqlite";
const sidecars = ["host.sqlite-wal", "host.sqlite-shm"];

if (import.meta.main && process.argv.includes("--bootstrap")) {
  const child = spawn(
    process.execPath,
    process.argv.slice(1).filter((arg) => arg !== "--bootstrap"),
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      cwd: dirname(process.argv[2]),
    },
  );
  child.once("error", () => {
    process.exitCode = 1;
  });
  child.once("exit", (code) => {
    process.exitCode = code ?? 1;
  });
} else if (import.meta.main) {
  const request = JSON.parse(await readFile(process.argv[2], "utf8"));
  const { adapter } = await import(
    process.platform === "win32"
      ? "./update-windows.mjs"
      : process.platform === "darwin"
        ? "./update-macos.mjs"
        : "./update-linux.mjs"
  );
  const os = await adapter(request);
  if (process.argv.includes("--cleanup")) {
    try {
      await os.cleanup();
    } finally {
      await retain(request);
    }
  } else {
    try {
      await update(request, os, dirname(process.argv[2]));
    } finally {
      // Linux records the retained folder from ExecStopPost, after its final use.
      if (process.platform !== "linux") await retain(request);
    }
  }
}

async function retain(request) {
  // Linux runs this in a separate process, even if the updater was interrupted.
  // Only completed updates and recoveries may enter the next cleanup list.
  const work = dirname(process.argv[2]);
  if (!existsSync(join(work, "cleanup-ready"))) return;
  await writeFile(
    join(request.storage, "maintenance/previous-update.txt"),
    work,
    { mode: 0o600 },
  );
}

async function backupDatabase(storage, database) {
  await mkdir(database, { recursive: true, mode: 0o700 });
  const sizes = new Map();
  for (const name of [main, ...sidecars]) {
    const source = join(storage, name);
    const info = await stat(source).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!info) continue;
    await copyFile(source, join(database, name));
    sizes.set(name, info.size);
  }
  return sizes;
}

async function restoreDatabase(storage, database, sizes) {
  const temporary = await mkdtemp(join(storage, ".restore-"));
  const moved = [];
  try {
    for (const [name, size] of sizes) {
      const target = join(temporary, name);
      await copyFile(join(database, name), target);
      if ((await stat(target)).size !== size)
        throw new Error("Incomplete SQLite backup");
    }
    // SQLite would create a missing database and accept an empty one.
    if (!sizes.get(main)) throw new Error("Missing SQLite backup");
    const staged = join(temporary, main);
    const copy = new DatabaseSync(staged);
    try {
      // Fold all committed WAL frames into one file for the final rename.
      if (
        copy.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy ||
        copy.prepare("PRAGMA integrity_check").get().integrity_check !== "ok"
      )
        throw new Error("Invalid SQLite backup");
    } finally {
      copy.close();
    }

    // Keep the live main file in place until the atomic replacement succeeds.
    for (const name of sidecars) {
      try {
        await rename(join(storage, name), join(temporary, "old-" + name));
        moved.push(name);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    await rename(staged, join(storage, main));
    moved.length = 0;
  } catch (error) {
    for (const name of moved)
      await rename(join(temporary, "old-" + name), join(storage, name));
    moved.length = 0;
    throw error;
  } finally {
    // Preserve displaced files if putting them back also failed.
    if (!moved.length)
      await rm(temporary, { recursive: true, force: true }).catch(() => {});
  }
}

export async function update(request, os, work) {
  const staged = join(work, "host"),
    previous = join(work, "previous"),
    database = join(work, "database");
  let sizes;
  let backedUp = false,
    installed = false,
    stopRequested = false,
    ready = false;
  let stage = "extract";
  async function status(patch) {
    const value = { ...request.status, ...patch };
    const temporary = request.statusFile + ".tmp";
    await writeFile(temporary, JSON.stringify(value), { mode: 0o600 });
    await rename(temporary, request.statusFile);
  }
  try {
    await os.extract(request.archive, staged);
    stage = "prepare";
    await os.prepare();
    stage = "stop";
    stopRequested = true;
    await os.stop();
    stage = "backup";
    sizes = await backupDatabase(request.storage, database);
    stage = "replace";
    await moveBundle(request.bundle, previous);
    backedUp = true;
    await moveBundle(staged, request.bundle);
    installed = true;
    stage = "start";
    await os.start();
    ready = true;
    await status({
      phase: "succeeded",
      completed: Array.from(
        new Set([...(request.status.completed ?? []), "host"]),
      ),
    });
  } catch (error) {
    // A ready Host stays running even if its result could not be persisted.
    if (ready) throw error;
    const failure = {
      stage,
      osError: String(error.code ?? error.signal ?? "unknown"),
    };
    let restoreFailure;
    async function attempt(step, action) {
      try {
        await action();
        return true;
      } catch (error) {
        restoreFailure ??= {
          stage: step,
          osError: String(error.code ?? error.signal ?? "unknown"),
        };
        return false;
      }
    }
    if (backedUp) {
      const stopped = await attempt("stop", () => os.stop());
      if (installed)
        await attempt("replace", () =>
          moveBundle(request.bundle, join(work, "failed")).catch((error) => {
            // An absent new bundle is already out of the old bundle's way.
            if (error.code !== "ENOENT") throw error;
          }),
        );
      await attempt("replace", () => moveBundle(previous, request.bundle));
      // When stop was denied, SQLite is untouched and start is still requested.
      const dataRestored =
        stopped &&
        (await attempt("restore", () =>
          restoreDatabase(request.storage, database, sizes),
        ));
      const outcome = () => ({
        phase: "failed",
        reason: !dataRestored
          ? "restore-data"
          : restoreFailure
            ? "restore"
            : "startup",
        restored: !restoreFailure,
        ...(restoreFailure ?? failure),
      });
      // A status-write failure must not prevent bringing the old Host back.
      if (!stopped || dataRestored) {
        await attempt("restore", () => status(outcome()));
        await attempt("start", () => os.start());
      }
      await status(outcome());
    } else {
      try {
        await status({ phase: "failed", reason: "install", ...failure });
      } finally {
        if (stopRequested && !(await attempt("start", () => os.start())))
          await status({
            phase: "failed",
            reason: "restore",
            restored: false,
            ...restoreFailure,
          });
      }
    }
    if (restoreFailure) return;
  } finally {
    await os.cleanup();
  }
  await writeFile(join(work, "cleanup-ready"), "");
}
