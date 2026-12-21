import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ZipWriter,
  Uint8ArrayWriter,
  TextReader,
} from "@zip.js/zip.js/lib/zip-core-native.js";
import { installRuntime } from "./installer.ts";
test("managed browser rejects SHA-256 mismatch and ZIP traversal, cleans up after cancellation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-preview-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const writer = new ZipWriter(new Uint8ArrayWriter(), {
    useWebWorkers: false,
  });
  await writer.add("../outside", new TextReader("invalid"));
  const bytes = Buffer.from(await writer.close());
  const manifest = {
    version: "1",
    url: "https://example.org/download.zip",
    executable: "browser",
    bytes: bytes.length,
    extractedBytes: 7,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const controller = new AbortController();
  const download = async () => new Response(bytes);
  await assert.rejects(
    installRuntime(
      root,
      { ...manifest, sha256: "wrong" },
      controller.signal,
      () => {},
      download,
    ),
    /Invalid browser archive/u,
  );
  await assert.rejects(
    installRuntime(root, manifest, controller.signal, () => {}, download),
    /Unsafe filename|Invalid ZIP entry/u,
  );
  await assert.rejects(
    installRuntime(
      root,
      manifest,
      controller.signal,
      (p) => {
        if (p.downloadedBytes) controller.abort();
      },
      download,
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(await readdir(join(root, "runtime")), []);
});
