import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileZips } from "./files-zip.ts";
import { HostStore } from "./store.ts";

test("Host の起動時に残った ZIP を回収し、セッション変更と終了で対象の ZIP だけを破棄する", async () => {
  const base = await mkdtemp(join(tmpdir(), "iori-zip-"));
  const directory = join(base, "zip-downloads");
  const root = join(base, "work");
  await mkdir(directory);
  await mkdir(root);
  await writeFile(join(root, "data"), "data");
  await writeFile(
    join(directory, ".iori-zip-" + randomUUID() + ".zip"),
    "interrupted",
  );
  await writeFile(join(directory, "other.zip"), "unrelated");
  const store = new HostStore(":memory:");
  const zips = new FileZips(base, store);
  async function begin(owner: string, sessionId: string) {
    const id = { sessionId, archiveId: randomUUID() };
    await zips.request(owner, {
      method: "files.zip.begin",
      params: { ...id, root, path: "" },
    });
    return id;
  }
  try {
    const first = await begin("pc", "first");
    const phone = await begin("phone", "first");
    await assert.rejects(
      zips.request("pc", {
        method: "files.zip.cancel",
        params: { ...first, sessionId: "other" },
      }),
      { code: "zip_not_found" },
    );
    const next = await begin("pc", "next");
    await assert.rejects(
      zips.request("pc", { method: "files.zip.status", params: first }),
      { code: "zip_not_found" },
    );
    await zips.session("pc", "last");
    await assert.rejects(
      zips.request("pc", { method: "files.zip.status", params: next }),
      { code: "zip_not_found" },
    );
    const remaining = await zips.request("phone", {
      method: "files.zip.status",
      params: phone,
    });
    assert.ok("state" in remaining && remaining.state !== "failed");
    assert.deepEqual((await readdir(directory)).sort(), [
      ".iori-zip-" + phone.archiveId + ".zip",
      "other.zip",
    ]);
    await zips.close();
    assert.deepEqual(await readdir(directory), ["other.zip"]);
  } finally {
    await zips.close();
    store.close();
    await rm(base, { recursive: true, force: true });
  }
});
