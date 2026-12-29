import { translator } from "../i18n.ts";
import { MAX_FRAME_BYTES, MAX_READ_BYTES } from "@iori/protocol";
import { connection } from "../connection.ts";
import { joinHostPath } from "../reading/local-file-manager.ts";
import { native } from "../native.ts";
import { randomUuid } from "../random-uuid.ts";
import {
  createReadingTransport,
  ReadConnectionLost,
  ReadError,
  type HostConnections,
  type ReadingTransport,
} from "../reading/transport.ts";
import { chooseFileSave, saveFile, startWebDownload } from "./save-file.ts";
import {
  onWebSessionProblem,
  uploadWebChunk,
  webSessionProblem,
} from "../web-session.ts";

const CHUNK_BYTES = Math.floor(MAX_FRAME_BYTES / 2 / 3) * 3;
let sharedSessionId: Promise<string> | undefined;
/**
 * The Client process's upload session, shared by all its windows. A window
 * that cannot read it keeps one of its own for as long as it runs.
 */
const uploadSessionId = () =>
  (sharedSessionId ??= native
    .initial()
    .then((state) => state.uploadSessionId ?? randomUuid())
    .catch(() => randomUuid()));
type FileTransfer = {
  id: string;
  host: string;
  root: string;
  path: string;
  size?: number;
  written: number;
  controller: AbortController;
};
type ZipTransfer = FileTransfer & {
  kind: "zip";
  phase:
    | "choosing"
    | "creating"
    | "downloading"
    | "reconnecting"
    | "saving"
    | "saved";
  excluded: number;
};
export type Transfer = (FileTransfer & { kind: "put" | "save" }) | ZipTransfer;
type Failure = {
  folder?: string;
  retryable?: boolean;
  host: string;
  root: string;
  path: string;
  message: string;
  kind: Transfer["kind"];
  errorPath?: string;
};
export const failureFolder = (failure: Failure) =>
  failure.folder ?? failure.path.split("/").slice(0, -1).join("/");
export type Confirmation = {
  id: string;
  hostLabel: string;
  destination: string;
  names: string[];
  locale: string;
  answer: (replace?: ReadonlySet<string>) => void;
};
type Snapshot = {
  transfers: Transfer[];
  failures: Failure[];
  confirmation?: Confirmation;
};

const sameZip = (
  item: Transfer | Failure,
  host: string,
  root: string,
  path: string,
) =>
  item.kind === "zip" &&
  item.host === host &&
  item.root === root &&
  item.path === path;

export function putErrorCopy(error: unknown, locale: string) {
  const t = translator(locale);
  const code = error instanceof ReadError ? error.code : "";
  if (code === "path_outside_root")
    return t("This path is outside the open folder.");
  if (code === "put_exists" || code === "already_exists")
    return t("An item with this name already exists.");
  if (code === "no_space") return t("Not enough free space on the Host.");
  if (code === "path_not_found") return t("path_not_found");
  if (code === "not_registered") return t("not_registered");
  if (code === "put_not_a_file")
    return t("A folder or link with the same name already exists.");
  if (code === "permission_denied")
    return t("You do not have permission to write to this folder.");
  if (error instanceof DOMException && error.name === "NotAllowedError")
    return t("Permission to read this was denied.");
  return t("Could not upload the file.");
}

export function zipName(root: string, path: string) {
  const name = (path || root)
    .replace(/[\\/]+$/u, "")
    .split(/[\\/]/u)
    .at(-1);
  return `${name && !/^[a-z]:$/iu.test(name) ? name : "root"}.zip`;
}

function zipErrorCopy(
  error: unknown,
  locale: string,
  phase: ZipTransfer["phase"],
  innerPath = false,
) {
  const t = translator(locale);
  if (error instanceof ReadError) {
    switch (error.code) {
      case "no_space":
        return t("Not enough free space on the Host.");
      case "permission_denied":
        return t("Permission to read this was denied.");
      case "path_not_found":
        return innerPath
          ? t("Could not create the ZIP file.")
          : t("path_not_found");
      case "not_registered":
        return t("not_registered");
      case "zip_not_found":
        return t("The ZIP file is no longer available on the Host.");
      case "not_a_directory":
        return t("This path is not a folder.");
      case "path_outside_root":
        return t("This path is outside the open folder.");
    }
    return phase === "downloading"
      ? t(
          native.isProductWeb
            ? "Could not start the ZIP file download."
            : "Could not download the ZIP file.",
        )
      : t("Could not create the ZIP file.");
  }
  if (native.isProductWeb) return t("Could not start the ZIP file download.");
  return saveErrorCopy(error, locale) ?? t("Could not save the ZIP file.");
}

function saveErrorCopy(error: unknown, locale: string) {
  const t = translator(locale);
  if (error instanceof ReadError) {
    switch (error.code) {
      case "no_space":
        return t("Not enough free space on the Host.");
      case "put_exists":
      case "already_exists":
        return t("An item with this name already exists.");
      case "permission_denied":
        return t("Permission to read this was denied.");
      case "path_not_found":
        return t("File not found.");
      case "path_outside_root":
        return t("This path is outside the open folder.");
      case "not_registered":
        return t("not_registered");
    }
  }
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith("save_no_space:"))
    return t("Not enough free space at the destination.");
  if (message.startsWith("cache_no_space:"))
    return t("Not enough free space for temporary files on this device.");
  if (message.startsWith("save_permission_denied:"))
    return t("You do not have permission to save to this location.");
}
async function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () =>
      resolve((reader.result as string).split(",")[1] ?? "");
    reader.readAsDataURL(blob);
  });
}
/** No polling or deadline: reconnection wakes the outstanding transfer. */
async function afterReconnect(
  connections: HostConnections,
  host: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (connections.getSnapshot().connectedHosts.includes(host)) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      stop();
      signal?.removeEventListener("abort", abort);
    };
    const stop = connections.subscribe(() => {
      if (connections.getSnapshot().connectedHosts.includes(host)) {
        cleanup();
        resolve();
      }
    });
    const abort = () => {
      cleanup();
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

/** App lifetime, independent of the workspace frame and its mounted Views. */
class FileTransfers {
  #snapshot: Snapshot = { transfers: [], failures: [] };
  readonly #listeners = new Set<() => void>();
  readonly #sessions = new Map<
    string,
    { connection: string; ready: Promise<unknown> }
  >();
  #confirmationQueue = Promise.resolve();
  #connections: HostConnections = connection;
  getSnapshot = () => this.#snapshot;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  #update(change: Partial<Snapshot> = {}) {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of this.#listeners) listener();
  }
  /** The connections transfers follow. A window that holds only one Host's connection sets its own before `start`. */
  setConnections(connections: HostConnections) {
    this.#connections = connections;
  }
  hasActive() {
    return this.#snapshot.transfers.some(
      (item) => item.kind !== "zip" || item.phase !== "saved",
    );
  }
  isSavingZip = () =>
    this.#snapshot.transfers.some(
      (item) => item.kind === "zip" && item.phase === "saving",
    );
  cancelAll() {
    for (const transfer of this.#snapshot.transfers) this.cancel(transfer);
  }
  #watchWebTransfers() {
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    const update = () => {
      if (this.hasActive())
        window.addEventListener("beforeunload", confirmLeave);
      else window.removeEventListener("beforeunload", confirmLeave);
    };
    update();
    const stop = this.subscribe(update);
    const stopSession = onWebSessionProblem(() => this.cancelAll());
    return () => {
      stopSession();
      stop();
      window.removeEventListener("beforeunload", confirmLeave);
    };
  }
  start() {
    const connections = this.#connections;
    const connected = () => {
      for (const host of connections.getSnapshot().connectedHosts)
        void this.#session(
          host,
          createReadingTransport(host, connections),
        ).catch(() => undefined);
    };
    const stop = connections.subscribe(connected);
    const stopWeb = native.isProductWeb ? this.#watchWebTransfers() : undefined;
    connected();
    return () => {
      stopWeb?.();
      stop();
    };
  }
  #session(host: string, transport: ReadingTransport) {
    const connections = this.#connections;
    const id = connections.connectionIdOf(host);
    if (!id || !connections.getSnapshot().connectedHosts.includes(host))
      return Promise.reject(new ReadConnectionLost());
    const existing = this.#sessions.get(host);
    if (existing?.connection === id) return existing.ready;
    const entry = {
      connection: id,
      ready: uploadSessionId().then((sessionId) =>
        transport.request("files.put.session", { sessionId }),
      ),
    };
    this.#sessions.set(host, entry);
    void entry.ready.catch(() => {
      if (this.#sessions.get(host) === entry) this.#sessions.delete(host);
    });
    return entry.ready;
  }
  async #recover<T>(
    host: string,
    task: () => Promise<T>,
    signal?: AbortSignal,
    {
      disconnected,
      reconnected,
    }: {
      disconnected?: () => void;
      reconnected?: () => Promise<void>;
    } = {},
  ): Promise<T> {
    for (;;) {
      signal?.throwIfAborted();
      try {
        return await task();
      } catch (error) {
        signal?.throwIfAborted();
        if (
          !(error instanceof ReadConnectionLost) ||
          (native.isProductWeb && webSessionProblem())
        )
          throw error;
        disconnected?.();
        await afterReconnect(this.#connections, host, signal);
        if (reconnected) await this.#recover(host, reconnected, signal);
      }
    }
  }
  #remove(transfer: Transfer) {
    if (!this.#snapshot.transfers.includes(transfer)) return;
    this.#update({
      transfers: this.#snapshot.transfers.filter((item) => item !== transfer),
    });
  }
  cancel(transfer: Transfer) {
    if (transfer.kind === "zip" && transfer.phase === "saving") return;
    if (transfer.kind === "zip" && transfer.phase === "saved") {
      this.#remove(transfer);
      return;
    }
    transfer.controller.abort();
    this.#remove(transfer);
  }
  clearFailure(failure: Failure) {
    this.#update({
      failures: this.#snapshot.failures.filter((item) => item !== failure),
    });
  }
  fail(failure: Failure) {
    const duplicate = (item: Failure) => {
      if (
        item.host !== failure.host ||
        item.root !== failure.root ||
        item.kind !== failure.kind
      )
        return false;
      if (item.retryable === false || failure.retryable === false)
        return item.retryable === failure.retryable;
      return item.path === failure.path;
    };
    this.#update({
      failures: [
        ...this.#snapshot.failures.filter((item) => !duplicate(item)),
        failure,
      ],
    });
  }
  #confirm(
    details: Omit<Confirmation, "answer">,
    signal: AbortSignal,
  ): Promise<ReadonlySet<string> | undefined> {
    const queued = this.#confirmationQueue.then(async () => {
      if (signal.aborted) return;
      return new Promise<ReadonlySet<string> | undefined>((resolve) => {
        let answered = false;
        const answer = (replace?: ReadonlySet<string>) => {
          if (answered) return;
          answered = true;
          signal.removeEventListener("abort", aborted);
          this.#update({ confirmation: undefined });
          resolve(replace);
        };
        const aborted = () => answer();
        signal.addEventListener("abort", aborted, { once: true });
        this.#update({ confirmation: { ...details, answer } });
      });
    });
    this.#confirmationQueue = queued.then(() => undefined);
    return queued;
  }
  put(
    transport: ReadingTransport,
    host: string,
    hostLabel: string,
    root: string,
    locale: string,
    files: File[],
    folder: string,
  ) {
    const batch = files.map((file) => ({
      file,
      transfer: {
        id: randomUuid(),
        host,
        root,
        path: [folder, file.name].filter(Boolean).join("/"),
        kind: "put" as const,
        size: file.size,
        written: 0,
        controller: new AbortController(),
      },
    }));
    // Publish synchronously: a second drop is visible even while another is writing.
    this.#update({
      transfers: [
        ...this.#snapshot.transfers,
        ...batch.map((item) => item.transfer),
      ],
    });
    void (async () => {
      const confirmation = new AbortController();
      for (const { transfer } of batch)
        transfer.controller.signal.addEventListener(
          "abort",
          () => {
            if (batch.every((item) => item.transfer.controller.signal.aborted))
              confirmation.abort();
          },
          { once: true },
        );
      const sessionId = await uploadSessionId();
      let replace: ReadonlySet<string> | undefined;
      let inspected: { path: string; exists?: boolean; error?: string }[];
      try {
        await this.#recover(
          host,
          () => this.#session(host, transport),
          confirmation.signal,
        );
        inspected = (
          await this.#recover(
            host,
            () =>
              transport.request("files.put.inspect", {
                sessionId,
                root,
                paths: batch.map((item) => item.transfer.path),
              }),
            confirmation.signal,
          )
        ).files;
        const existing = inspected
          .filter((item) => item.exists)
          .map((item) => item.path);
        if (existing.length) {
          replace = await this.#confirm(
            {
              id: batch[0].transfer.id,
              names: existing.map((path) => path.split("/").at(-1)!),
              hostLabel,
              destination: folder ? joinHostPath(root, folder) : root,
              locale,
            },
            confirmation.signal,
          );
          if (!replace) {
            for (const { transfer } of batch) this.#remove(transfer);
            return;
          }
        }
      } catch (error) {
        for (const { transfer } of batch) {
          if (!transfer.controller.signal.aborted)
            this.fail({
              host,
              root,
              path: transfer.path,
              kind: "put",
              message: putErrorCopy(error, locale),
            });
          this.#remove(transfer);
        }
        return;
      }
      for (const [index, { file, transfer }] of batch.entries()) {
        if (inspected[index].exists && !replace?.has(file.name)) {
          this.#remove(transfer);
          continue;
        }
        const signal = transfer.controller.signal;
        const params = { sessionId, uploadId: transfer.id };
        const recover = <T>(
          task: () => Promise<T>,
          reconnected?: () => Promise<void>,
        ) => this.#recover(host, task, signal, { reconnected });
        try {
          const inspectedFile = inspected[index];
          if (inspectedFile.error) throw new ReadError(inspectedFile.error);
          signal.throwIfAborted();
          await recover(() =>
            transport.request("files.put.begin", {
              ...params,
              root,
              path: transfer.path,
              replace: Boolean(inspectedFile.exists),
            }),
          );
          let uploadConnection: string | undefined;
          const status = async () => {
            await this.#session(host, transport);
            uploadConnection = this.#connections.connectionIdOf(host);
            transfer.written = (
              await transport.request("files.put.status", params)
            ).written;
            this.#update();
          };
          await recover(status);
          while (transfer.written < file.size) {
            await recover(async () => {
              const offset = transfer.written;
              const chunk = file.slice(offset, offset + CHUNK_BYTES);
              if (native.isProductWeb) {
                // A lost response may cover the final chunk. Resume from the
                // Host's offset even if the WebSocket survived the HTTP error.
                if (offset >= file.size) return;
                const connectionId = this.#connections.connectionIdOf(host);
                // A successful HTTP chunk can outlive its WebSocket. Reclaim
                // this upload on the new socket before sending another chunk.
                if (!connectionId || connectionId !== uploadConnection)
                  throw new ReadConnectionLost();
                try {
                  transfer.written = (
                    await uploadWebChunk(transfer.id, offset, chunk, signal)
                  ).written;
                } catch (error) {
                  signal.throwIfAborted();
                  if (
                    connectionId !== this.#connections.connectionIdOf(host) ||
                    !this.#connections
                      .getSnapshot()
                      .connectedHosts.includes(host)
                  )
                    throw new ReadConnectionLost();
                  if (!(error instanceof TypeError)) throw error;
                  await status();
                  if (transfer.written === offset) throw error;
                  return;
                }
                this.#update();
                return;
              }
              const data = await base64(chunk);
              signal.throwIfAborted();
              transfer.written = (
                await transport.request("files.put.chunk", {
                  ...params,
                  offset,
                  data,
                })
              ).written;
              this.#update();
            }, status);
          }
          signal.throwIfAborted();
          await recover(
            () => transport.request("files.put.finish", params),
            status,
          );
        } catch (error) {
          if (!signal.aborted)
            this.fail({
              host,
              root,
              path: transfer.path,
              kind: "put",
              message: putErrorCopy(error, locale),
            });
        } finally {
          this.#remove(transfer);
          await this.#recover(host, async () => {
            await this.#session(host, transport);
            await transport.request("files.put.cancel", params);
          }).catch(() => undefined);
        }
      }
    })();
  }

  isZipping(host: string, root: string, path: string) {
    return this.#snapshot.transfers.some(
      (item) =>
        item.kind === "zip" &&
        item.phase !== "saved" &&
        sameZip(item, host, root, path),
    );
  }

  async zip(
    transport: ReadingTransport,
    host: string,
    root: string,
    locale: string,
    path: string,
  ) {
    if (this.isZipping(host, root, path)) return;
    const transfer: ZipTransfer = {
      id: randomUuid(),
      host,
      root,
      path,
      kind: "zip",
      phase: "choosing",
      written: 0,
      excluded: 0,
      controller: new AbortController(),
    };
    const { signal } = transfer.controller;
    const phase = (value: ZipTransfer["phase"]) => {
      transfer.phase = value;
      this.#update();
    };
    const other = (item: Transfer | Failure) =>
      !sameZip(item, host, root, path);
    this.#update({
      transfers: [...this.#snapshot.transfers.filter(other), transfer],
      failures: this.#snapshot.failures.filter(other),
    });
    let errorPath: string | undefined;
    try {
      const save = native.isProductWeb
        ? undefined
        : await chooseFileSave(zipName(root, path));
      if (save === null) return;
      const params = {
        sessionId: await uploadSessionId(),
        archiveId: transfer.id,
      };
      const release = (method: "files.zip.cancel" | "files.zip.finish") => {
        void this.#recover(host, () => transport.request(method, params)).catch(
          () => undefined,
        );
      };
      const cancel = () => {
        void save?.cancel().catch(() => undefined);
        release("files.zip.cancel");
      };
      if (signal.aborted) return cancel();
      signal.addEventListener("abort", cancel, { once: true });
      phase("creating");
      let started = false;
      await this.#recover(
        host,
        async () => {
          await this.#session(host, transport);
          // A lost begin response may already have started the job. Only query
          // this ID on reconnect, never append a new archive to a partial save.
          if (!started) {
            started = true;
            await transport.request(
              "files.zip.begin",
              { ...params, root, path },
              signal,
            );
          }
          for (;;) {
            const status = await transport.request(
              "files.zip.status",
              params,
              signal,
            );
            if (status.state === "failed") {
              errorPath = status.errorPath;
              throw new ReadError(status.error ?? "zip_failed");
            }
            if (status.state === "ready") {
              transfer.size = status.size;
              transfer.excluded =
                status.skippedExcluded + status.skippedSymlinks;
              phase("downloading");
              break;
            }
            if (transfer.phase !== "creating") phase("creating");
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
          if (!save) return;
          for (;;) {
            const chunk = await transport.request(
              "files.zip.chunk",
              {
                ...params,
                offset: transfer.written,
                maxBytes: MAX_READ_BYTES,
              },
              signal,
            );
            signal.throwIfAborted();
            await save.write(chunk.data);
            transfer.written = chunk.nextOffset;
            this.#update();
            if (chunk.eof) return;
          }
        },
        signal,
        { disconnected: () => phase("reconnecting") },
      );
      signal.throwIfAborted();
      if (!save) {
        await startWebDownload(
          { hostKey: host, archiveId: transfer.id },
          signal,
        );
        // iori-web owns the download and its final status once the browser starts it.
        signal.removeEventListener("abort", cancel);
      } else {
        phase("saving");
        await save.finish();
        signal.removeEventListener("abort", cancel);
        release("files.zip.finish");
      }
      phase("saved");
      setTimeout(() => this.#remove(transfer), 8000);
    } catch (error) {
      if (!signal.aborted) {
        transfer.controller.abort();
        this.fail({
          host,
          root,
          path,
          kind: "zip",
          errorPath,
          message: zipErrorCopy(
            error,
            locale,
            transfer.phase,
            errorPath !== undefined && errorPath !== path,
          ),
        });
      }
    } finally {
      if (transfer.phase !== "saved") this.#remove(transfer);
    }
  }

  save(
    transport: ReadingTransport,
    host: string,
    root: string,
    locale: string,
    path: string,
  ) {
    const transfer: Transfer = {
      id: randomUuid(),
      host,
      root,
      path,
      kind: "save",
      written: 0,
      controller: new AbortController(),
    };
    this.#update({ transfers: [...this.#snapshot.transfers, transfer] });
    const started = native.isProductWeb
      ? startWebDownload(
          { hostKey: host, root, path },
          transfer.controller.signal,
        )
      : saveFile(
          transport,
          root,
          path,
          transfer.controller.signal,
          (size, written) => {
            transfer.size = size;
            transfer.written = written;
            this.#update();
          },
          (task) => this.#recover(host, task, transfer.controller.signal),
        );
    void started
      .catch((error: unknown) => {
        if (!transfer.controller.signal.aborted)
          this.fail({
            host,
            root,
            path,
            kind: "save",
            message:
              saveErrorCopy(error, locale) ??
              translator(locale)("Could not download the file."),
          });
      })
      .finally(() => this.#remove(transfer));
  }
}
export const fileTransfers = new FileTransfers();
