import { randomUUID } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  compareVersions,
  type UpdateChannel,
  type WebUiStatus,
} from "@iori/protocol";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import { ReleaseFailure, type ReleaseSource } from "../maintenance/release.ts";
import {
  WebUiFailure,
  webError,
  exists,
  manage,
  run,
  type WebPaths,
} from "./service.ts";

export async function installMetadata(paths: WebPaths) {
  const { metadata, unitName, serviceKind, bin } = paths;
  const executablePath = await realpath(bin);
  if (await exists(metadata)) {
    const saved = JSON.parse(await readFile(metadata, "utf8"));
    if (
      saved.schemaVersion !== 1 ||
      saved.unitName !== unitName ||
      saved.serviceKind !== serviceKind ||
      saved.executablePath !== executablePath ||
      !saved.installId
    )
      throw new WebUiFailure("external_management");
    return;
  }
  await writeFileAtomic(
    metadata,
    JSON.stringify({
      schemaVersion: 1,
      installId: randomUUID(),
      serviceKind,
      unitName,
      executablePath,
    }),
  );
}

export async function verifiedArchive(
  paths: WebPaths,
  source: ReleaseSource,
  version: string,
  apply: (work: string, archive: string) => Promise<void>,
  manifestHash?: string,
) {
  const release = await source.manifest(version, "web", manifestHash);
  await mkdir(paths.directory, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(paths.directory, ".update-"));
  let keep = false;
  try {
    const archive = await source.download(release, work, () => {});
    await apply(work, archive);
  } catch (error) {
    keep = error instanceof WebUiFailure && error.restored === false;
    throw error;
  } finally {
    if (!keep) await rm(work, { recursive: true, force: true });
  }
}

export async function extract(paths: WebPaths, work: string, archive: string) {
  const name = basename(paths.bin);
  const tar =
    process.platform === "win32"
      ? join(process.env.SystemRoot!, "System32/tar.exe")
      : "/usr/bin/tar";
  const env =
    process.platform === "win32"
      ? { SystemRoot: process.env.SystemRoot }
      : { PATH: "/usr/bin:/bin" };
  if ((await run(tar, ["-tf", archive], undefined, env)) !== name)
    throw new ReleaseFailure("verification");
  await run(tar, ["-xf", archive, "-C", work, "--", name], undefined, env);
  const file = join(work, name);
  if (!(await exists(file))) throw new ReleaseFailure("verification");
  if (process.platform !== "win32") await chmod(file, 0o755);
  return file;
}

async function selfUpdate(
  paths: WebPaths,
  version: string,
  channel: UpdateChannel,
) {
  const state = await manage(paths, "updates_status").catch((error) => {
    if (error instanceof WebUiFailure && error.code === "invalid_request")
      return null;
    throw error;
  });
  if (state === null) return false;
  if (state.installMode !== "service" || !state.canSelfUpdate)
    throw new WebUiFailure("external_management");
  if (state.channel !== channel)
    await manage(paths, "updates_channel", { channel });
  let result = await manage(paths, "updates_apply", { version });
  const id = result.operationId;
  if (typeof id !== "string" || !id) throw new WebUiFailure("update_failed");
  while (
    ["downloading", "checking", "installing", "restarting"].includes(
      result.phase,
    )
  ) {
    await setTimeout(200);
    result = await manage(paths, "updates_status").catch((error) => {
      // On Windows a running manage-json may be refused while the image is replaced.
      if (["EBUSY", "ENOENT", "ETXTBSY"].includes(error.code)) return result;
      throw error;
    });
    // Another browser can start a check and clear the completed operation.
    if (result.operationId !== id) {
      if (result.version === version) return true;
      throw new WebUiFailure("update_failed");
    }
  }
  if (result.phase !== "succeeded") {
    const saved = await readFile(join(paths.data, "updates.json"), "utf8")
      .then(JSON.parse)
      .catch(() => undefined);
    const recovery = saved?.operationId === id ? saved.recovery : undefined;
    throw new WebUiFailure(
      webError(result.error),
      recovery === "restored"
        ? true
        : recovery === "rollback_failed"
          ? false
          : undefined,
    );
  }
  return true;
}

export function confirmVersion(
  status: WebUiStatus,
  expected: string,
  running: boolean,
) {
  // Check the live process after replacing the executable, including after a rollback.
  if (
    status.controlError ||
    status.running !== running ||
    status.version !== expected
  )
    throw new WebUiFailure("wrong_version");
}
interface Lifecycle {
  status(): Promise<WebUiStatus>;
  start(): Promise<WebUiStatus>;
  stop(): Promise<void>;
}
export async function applyUpdate(
  paths: WebPaths,
  work: string,
  archive: string,
  version: string,
  channel: UpdateChannel,
  lifecycle: Lifecycle,
) {
  const before = await lifecycle.status();
  if (!before.installed || !before.version || before.controlError)
    throw new WebUiFailure("control");
  if (compareVersions(version, before.version) <= 0) return;
  await installMetadata(paths);
  if (await selfUpdate(paths, version, channel)) {
    const now = await lifecycle.status();
    confirmVersion(now, version, before.running);
    return;
  }
  // Only an older CLI that does not know the update protocol uses this path.
  const staged = await extract(paths, work, archive);
  const backup = join(work, "previous");
  await copyFile(paths.bin, backup);
  if (before.running) await lifecycle.stop();
  let starting = false;
  try {
    await rename(staged, paths.bin);
    await writeFileAtomic(paths.version, version);
    starting = before.running;
    const now = await (starting ? lifecycle.start() : lifecycle.status());
    confirmVersion(now, version, before.running);
  } catch (error) {
    let restored = false;
    try {
      if (starting) await lifecycle.stop();
      await rename(backup, paths.bin);
      await writeFileAtomic(paths.version, before.version);
      const current = await (before.running
        ? lifecycle.start()
        : lifecycle.status());
      confirmVersion(current, before.version, before.running);
      restored = true;
    } catch {
      restored = false;
    }
    throw new WebUiFailure(
      error instanceof WebUiFailure ? error.code : "replace",
      restored,
    );
  }
  await manage(paths, "updates_channel", { channel }).catch(() => {});
}
