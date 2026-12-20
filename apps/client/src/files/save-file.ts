import { MAX_READ_BYTES } from "@iori/protocol";
import { native } from "../native.ts";
import type { ReadingTransport } from "../reading/transport.ts";
import { prepareWebDownload } from "../web-session.ts";

/** The browser owns the transfer and its final status once it follows this link. */
export async function startWebDownload(
  source: Parameters<typeof prepareWebDownload>[0],
  signal: AbortSignal,
) {
  const { id, filename } = await prepareWebDownload(source, signal);
  signal.throwIfAborted();
  const link = document.createElement("a");
  link.href = `/api/downloads/${encodeURIComponent(id)}`;
  link.download = filename;
  link.click();
}

export async function chooseFileSave(name: string) {
  const id = await native.fileSaveBegin(name);
  if (id === null) return null;
  return {
    write: (data: string) => native.fileSaveWrite(id, data),
    finish: () => native.fileSaveFinish(id),
    cancel: () => native.fileSaveCancel(id),
  };
}

/** OS selection precedes transfer; only one finite read range is held at once. */
export async function saveFile(
  transport: ReadingTransport,
  root: string,
  path: string,
  signal: AbortSignal,
  progress: (size: number, written: number) => void,
  recover: <T>(task: () => Promise<T>) => Promise<T>,
) {
  const save = await chooseFileSave(path.split("/").at(-1) ?? path);
  if (!save) return;
  try {
    let offset = 0;
    let source: { revision: string; sizeBytes: number } | undefined;
    for (;;) {
      signal.throwIfAborted();
      const page = await recover(() =>
        transport.request(
          "files.read",
          { root, path, offset, length: MAX_READ_BYTES },
          signal,
        ),
      );
      const { revision, sizeBytes } = page;
      source ??= { revision, sizeBytes };
      // eslint-disable-next-line iori/no-stored-value-rejection -- External file contents can change between reads.
      if (revision !== source.revision || sizeBytes !== source.sizeBytes)
        throw new Error("File changed during download");
      progress(page.sizeBytes, offset);
      signal.throwIfAborted();
      await save.write(page.bytesBase64);
      progress(page.sizeBytes, page.nextOffset);
      if (page.eof) break;
      offset = page.nextOffset;
    }
    signal.throwIfAborted();
    await save.finish();
  } catch (cause) {
    await save.cancel().catch(() => undefined);
    throw cause;
  }
}
