import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { ZipReader, BlobReader } from "@zip.js/zip.js/lib/zip-core-native.js";
import { isValidFolderName, type BrowserPreviewStatus } from "@iori/protocol";
import type { Manifest } from "./manifest.ts";

type Progress = NonNullable<BrowserPreviewStatus["installProgress"]>;
export type Fetcher = (
  url: string,
  options: { signal: AbortSignal; redirect: "error" },
) => Promise<Response>;

async function extract(
  zip: string,
  dir: string,
  limit: number,
  signal: AbortSignal,
) {
  const reader = new ZipReader(new BlobReader(await openAsBlob(zip)), {
    useWebWorkers: false,
  });
  let remaining = limit;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      signal.throwIfAborted();
      const parts = entry.filename.replace(/\/$/u, "").split("/");
      if (
        entry.symlink ||
        entry.externalFileAttributes >>> 28 === 10 ||
        parts.some(
          (p) =>
            !p ||
            p === "." ||
            p === ".." ||
            /[\\:\0]/u.test(p) ||
            (process.platform === "win32" && !isValidFolderName(p, true)),
        ) ||
        entry.uncompressedSize > remaining
      )
        throw new Error("Invalid ZIP entry");
      const path = join(dir, ...parts);
      await mkdir(entry.directory ? path : dirname(path), {
        recursive: true,
        mode: 0o700,
      });
      if (entry.directory) continue;
      const file = await open(path, "wx", entry.executable ? 0o700 : 0o600);
      try {
        await entry.getData(
          new WritableStream<Uint8Array>({
            async write(chunk) {
              remaining -= chunk.byteLength;
              if (remaining < 0) throw new Error("Invalid ZIP size");
              await file.writeFile(chunk);
            },
          }),
          { signal, checkSignature: true },
        );
      } finally {
        await file.close();
      }
    }
  } finally {
    await reader.close();
  }
}

export async function installRuntime(
  root: string,
  manifest: Manifest,
  signal: AbortSignal,
  progress: (value: Progress) => void,
  fetcher: Fetcher = fetch,
) {
  const runtime = join(root, "runtime");
  const target = join(runtime, manifest.version);
  const executable = join(target, manifest.executable);
  if ((await stat(executable).catch(() => undefined))?.isFile())
    return executable;
  await mkdir(runtime, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(join(runtime, ".install-"));
  const zip = join(temporary, "download.zip");
  const dir = join(temporary, "bundle");
  try {
    const totalBytes = manifest.bytes;
    let downloadedBytes = 0;
    const update = (stage: Progress["stage"]) =>
      progress({ stage, totalBytes, downloadedBytes, canCancel: true });
    update("downloading");
    const response = await fetcher(manifest.url, { signal, redirect: "error" });
    if (!response.ok || !response.body) throw new Error("Download failed");
    const file = await open(zip, "wx", 0o600);
    const hash = createHash("sha256");
    try {
      for await (const chunk of response.body) {
        signal.throwIfAborted();
        downloadedBytes += chunk.byteLength;
        if (downloadedBytes > totalBytes) {
          update("verifying");
          throw new Error("Invalid download size");
        }
        hash.update(chunk);
        await file.writeFile(chunk);
        update("downloading");
      }
    } finally {
      await file.close();
    }
    signal.throwIfAborted();
    update("verifying");
    if (
      downloadedBytes !== totalBytes ||
      hash.digest("hex") !== manifest.sha256
    )
      throw new Error("Invalid browser archive");
    update("extracting");
    await extract(zip, dir, manifest.extractedBytes, signal);
    if (!(await stat(join(dir, manifest.executable))).isFile())
      throw new Error("Missing browser executable");
    if (process.platform !== "win32")
      await chmod(join(dir, manifest.executable), 0o700);
    signal.throwIfAborted();
    await rename(dir, target);
    return executable;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
