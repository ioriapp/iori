import { constants } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  opendir,
  realpath,
  rm,
  type FileHandle,
} from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { Reader, ZipWriter } from "@zip.js/zip.js/lib/zip-core-native.js";
import {
  isValidFolderName,
  type FilesTransferMethod,
  type FilesTransferParams,
  type FilesTransferResults,
  type ProtocolErrorCode,
} from "@iori/protocol";
import type { FilesExcludeMatcher } from "./files-exclude.ts";
import { fileUploadTemporaries } from "./files-upload-temporaries.ts";
import { isWithin } from "./path-boundary.ts";
import { errorCode } from "./reading-failure.ts";
import type { HostStore } from "./store.ts";
import { readAt } from "./text-lines.ts";
import { workspaceFilesMatcher } from "./workspace-files.ts";

type ZipMethod = Extract<FilesTransferMethod, `files.zip.${string}`>;
type ZipRequest = {
  [M in ZipMethod]: { method: M; params: FilesTransferParams[M] };
}[ZipMethod];
type Begin = FilesTransferParams["files.zip.begin"];
type Status = FilesTransferResults["files.zip.status"];

export function isZipMethod(method: string): method is ZipMethod {
  return method.startsWith("files.zip.");
}

class ZipFailure extends Error {
  readonly code: ProtocolErrorCode;
  constructor(code: ProtocolErrorCode) {
    super(code);
    this.code = code;
  }
}

export function zipError(error: unknown): ProtocolErrorCode {
  if (error instanceof ZipFailure) return error.code;
  switch (errorCode(error)) {
    case "ENOENT":
    case "ENOTDIR":
      return "path_not_found";
    case "EACCES":
    case "EPERM":
      return "permission_denied";
    case "ENOSPC":
    case "EDQUOT":
      return "no_space";
    default:
      return "zip_failed";
  }
}

function safePath(path: string) {
  const parts = path.split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /^[a-z]:/iu.test(part) ||
        part.includes("\\") ||
        part.includes("\0") ||
        (process.platform === "win32" && !isValidFolderName(part, true)),
    )
  )
    throw new ZipFailure("path_outside_root");
  return parts;
}

async function selectFolder({ root, path }: Begin) {
  if (!isAbsolute(root)) throw new ZipFailure("path_outside_root");
  const parts = path ? safePath(path) : [];
  const selected = resolve(root);
  if (!(await lstat(selected)).isDirectory())
    throw new ZipFailure("not_a_directory");
  const canonical = await realpath(selected);
  let folder = canonical;
  for (const part of parts) {
    folder = join(folder, part);
    if (!(await lstat(folder)).isDirectory())
      throw new ZipFailure("not_a_directory");
  }
  const target = await realpath(folder);
  if (!isWithin(canonical, target) || relative(folder, target))
    throw new ZipFailure("path_outside_root");
  const name = basename(target) || "root";
  safePath(name);
  return { root: canonical, target, name, path };
}

type Folder = Awaited<ReturnType<typeof selectFolder>>;
type Output = { path: string; file?: FileHandle };

async function remove(output: Output) {
  if (!output.file) return;
  await output.file.close();
  await rm(output.path, { force: true });
  output.file = undefined;
}

async function addFile(
  zip: ZipWriter<unknown>,
  absolute: string,
  name: string,
) {
  const before = await lstat(absolute, { bigint: true });
  if (!before.isFile()) throw new ZipFailure("not_a_file");
  const file = await open(
    absolute,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat({ bigint: true });
    if (
      !info.isFile() ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      relative(absolute, await realpath(absolute))
    )
      throw new ZipFailure("zip_failed");
    // Read the extent at open time. Appends can continue, but early EOF
    // means we cannot archive the original contents.
    const reader = new Reader(file);
    reader.size = Number(info.size);
    reader.readUint8Array = async (offset, length) => {
      const bytes = await readAt(file, offset, length);
      if (length && !bytes.length) throw new ZipFailure("zip_failed");
      return bytes;
    };
    await zip.add(name, reader, { lastModDate: info.mtime });
    const after = await lstat(absolute, { bigint: true });
    if (!after.isFile() || after.dev !== info.dev || after.ino !== info.ino)
      throw new ZipFailure("zip_failed");
  } finally {
    await file.close();
  }
}

async function create(
  folder: Folder,
  matcher: FilesExcludeMatcher,
  directory: string,
  output: Output,
  status: Status,
  signal: AbortSignal,
) {
  let errorPath: string | undefined;
  try {
    signal.throwIfAborted();
    output.file = await open(output.path, "wx+", 0o600);
    const file = output.file;
    const zip = new ZipWriter(
      new WritableStream<Uint8Array>({
        write(bytes) {
          signal.throwIfAborted();
          return file.writeFile(bytes);
        },
      }),
      { signal, useWebWorkers: false },
    );
    async function addDirectory(absolute: string, path: string, name: string) {
      signal.throwIfAborted();
      errorPath = path;
      const info = await lstat(absolute, { bigint: true });
      if (!info.isDirectory() || relative(absolute, await realpath(absolute)))
        throw new ZipFailure("not_a_directory");
      await zip.add(name + "/", undefined, {
        directory: true,
        lastModDate: info.mtime,
      });
      if (path === folder.path && matcher.isExcludedPath(path)) {
        status.skippedExcluded++;
        return;
      }
      for await (const child of await opendir(absolute)) {
        signal.throwIfAborted();
        const full = join(absolute, child.name);
        if (full === directory || fileUploadTemporaries.has(full)) continue;
        const childPath = path ? path + "/" + child.name : child.name;
        if (matcher.isExcludedPath(childPath)) {
          status.skippedExcluded++;
          continue;
        }
        if (child.isSymbolicLink()) {
          status.skippedSymlinks++;
          continue;
        }
        if (!child.isDirectory() && !child.isFile()) continue;
        errorPath = childPath;
        const childName =
          name + "/" + safePath(child.name.replaceAll("\\", "/")).join("/");
        if (child.isDirectory()) await addDirectory(full, childPath, childName);
        else {
          await addFile(zip, full, childName);
          status.processedFiles++;
        }
        errorPath = path;
      }
      // An open directory can still be iterated after it has been removed.
      const after = await lstat(absolute, { bigint: true });
      if (
        !after.isDirectory() ||
        after.dev !== info.dev ||
        after.ino !== info.ino
      )
        throw new ZipFailure("zip_failed");
    }
    await addDirectory(folder.target, folder.path, folder.name);
    errorPath = undefined;
    await zip.close();
    status.size = (await file.stat()).size;
    status.state = "ready";
  } catch (error) {
    await remove(output).catch(() => undefined);
    status.error = zipError(error);
    status.errorPath = errorPath;
    status.state = "failed";
  }
}

type Archive = {
  name: string;
  output: Output;
  status: Status;
  done: Promise<void>;
};

type Job = {
  owner: string;
  sessionId: string;
  controller: AbortController;
  started: Promise<Archive>;
  removing?: Promise<void>;
};

async function prepareDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory()) throw new ZipFailure("zip_failed");
  if (process.platform !== "win32" && (info.mode & 0o777) !== 0o700)
    await chmod(directory, 0o700);
  return realpath(directory);
}

async function recover(directory: string) {
  const folder = await prepareDirectory(directory);
  for await (const entry of await opendir(folder)) {
    if (entry.isFile() && /^\.iori-zip-[a-f0-9-]{36}\.zip$/iu.test(entry.name))
      await rm(join(folder, entry.name), { force: true }).catch(
        () => undefined,
      );
  }
}

/** A job survives reconnects. Reserve the ID before validation so a concurrent
 * cancel or session change can also retire a begin that has not replied yet. */
export class FileZips {
  readonly #jobs = new Map<string, Job>();
  readonly #directory: string;
  readonly #store: HostStore;
  readonly #ready: Promise<void>;
  #closed = false;

  constructor(storageRoot: string, store: HostStore) {
    this.#directory = join(storageRoot, "zip-downloads");
    this.#store = store;
    this.#ready = recover(this.#directory).catch(() => undefined);
  }

  async #begin(
    owner: string,
    params: Begin,
    signal: AbortSignal,
  ): Promise<Archive> {
    await this.session(owner, params.sessionId);
    await this.#ready;
    const folder = await selectFolder(params);
    const directory = await prepareDirectory(this.#directory);
    if (isWithin(directory, folder.target))
      throw new ZipFailure("path_outside_root");
    const matcher = await workspaceFilesMatcher(this.#store, folder.root);
    if (signal.aborted) throw new ZipFailure("zip_not_found");
    const output = {
      path: join(directory, ".iori-zip-" + params.archiveId + ".zip"),
    };
    const status: Status = {
      state: "creating",
      processedFiles: 0,
      skippedExcluded: 0,
      skippedSymlinks: 0,
    };
    const done = create(folder, matcher, directory, output, status, signal);
    return { name: folder.name, output, status, done };
  }

  #discard(id: string, job: Job) {
    job.controller.abort();
    return (job.removing ??= (async () => {
      const archive = await job.started.catch(() => undefined);
      if (!archive) return;
      await archive.done;
      try {
        await remove(archive.output);
      } finally {
        this.#jobs.delete(id);
      }
    })());
  }

  async session(owner: string, sessionId: string) {
    const cleanup = [];
    for (const [id, job] of this.#jobs)
      if (job.owner === owner && job.sessionId !== sessionId)
        cleanup.push(this.#discard(id, job));
    await Promise.all(cleanup);
  }

  async request(
    owner: string,
    request: ZipRequest,
  ): Promise<FilesTransferResults[ZipMethod]> {
    const { archiveId, sessionId } = request.params;
    let job = this.#jobs.get(archiveId);
    if (job && (job.owner !== owner || job.sessionId !== sessionId))
      throw new ZipFailure("zip_not_found");
    if (
      request.method === "files.zip.cancel" ||
      request.method === "files.zip.finish"
    ) {
      if (job) await this.#discard(archiveId, job);
      return {};
    }
    if (this.#closed || job?.removing) throw new ZipFailure("zip_not_found");
    if (!job && request.method === "files.zip.begin") {
      const controller = new AbortController();
      const started = this.#begin(
        owner,
        request.params,
        controller.signal,
      ).catch((error) => {
        this.#jobs.delete(archiveId);
        throw error;
      });
      job = { owner, sessionId, controller, started };
      this.#jobs.set(archiveId, job);
    }
    if (!job) throw new ZipFailure("zip_not_found");
    const { name, output, status } = await job.started;
    if (request.method === "files.zip.begin") return { archiveId, name };
    if (request.method === "files.zip.status") return { ...status };
    const { size } = status;
    if (status.state !== "ready" || size === undefined || !output.file)
      throw new ZipFailure(status.error ?? "zip_failed");
    const { offset, maxBytes } = request.params;
    if (offset > size) throw new ZipFailure("invalid_request");
    const bytes = await readAt(
      output.file,
      offset,
      Math.min(size - offset, maxBytes),
    );
    if (!bytes.length && offset < size) throw new ZipFailure("zip_failed");
    const nextOffset = offset + bytes.length;
    return {
      data: bytes.toString("base64"),
      nextOffset,
      eof: nextOffset === size,
      size,
    };
  }

  async close() {
    this.#closed = true;
    await Promise.allSettled([
      this.#ready,
      ...Array.from(this.#jobs, ([id, job]) => this.#discard(id, job)),
    ]);
  }
}
