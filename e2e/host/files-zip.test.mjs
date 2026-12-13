import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  readFile,
  readdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import test from "node:test";
import { crc32, inflateRawSync } from "node:zlib";
import { loadNativeAddon } from "../../apps/host/src/native.ts";
import { connectClient } from "../../verification/host/client.mjs";
import { linkGit } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";

// Read the directory and inflate the small test archives independently of the Host writer.
function unzip(bytes) {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  let offset = bytes.readUInt32LE(end + 16);
  const entries = new Map();
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    const method = bytes.readUInt16LE(offset + 10);
    const length = bytes.readUInt16LE(offset + 28);
    const name = bytes.toString("utf8", offset + 46, offset + 46 + length);
    const local = bytes.readUInt32LE(offset + 42);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    const start =
      local +
      30 +
      bytes.readUInt16LE(local + 26) +
      bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + bytes.readUInt32LE(offset + 20));
    const value = method === 8 ? inflateRawSync(data) : data;
    assert.equal(value.length, bytes.readUInt32LE(offset + 24));
    assert.equal(crc32(value), bytes.readUInt32LE(offset + 16));
    entries.set(name, value.toString());
    offset +=
      46 +
      length +
      bytes.readUInt16LE(offset + 30) +
      bytes.readUInt16LE(offset + 32);
  }
  return Object.fromEntries(entries);
}

async function begin(client, root, path = "", sessionId = randomUUID()) {
  const id = { sessionId, archiveId: randomUUID() };
  const result = await client.request("files.zip.begin", { ...id, root, path });
  assert.deepEqual(result, {
    archiveId: id.archiveId,
    name: basename(path || root),
  });
  return id;
}

async function completed(client, id) {
  for (;;) {
    const status = await client.request("files.zip.status", id);
    if (status.state !== "creating") return status;
  }
}

function chunk(client, id, offset, maxBytes = 256) {
  return client.request("files.zip.chunk", { ...id, offset, maxBytes });
}

async function download(client, id, first = Buffer.alloc(0)) {
  const status = await completed(client, id);
  assert.equal(status.state, "ready");
  const parts = [first];
  let offset = first.length;
  for (;;) {
    const part = await chunk(client, id, offset);
    const bytes = Buffer.from(part.data, "base64");
    assert.ok(bytes.length > 0 && bytes.length <= 256);
    parts.push(bytes);
    offset += bytes.length;
    assert.equal(part.size, status.size);
    assert.equal(part.nextOffset, offset);
    assert.equal(part.eof, offset === status.size);
    if (part.eof) break;
  }
  await client.request("files.zip.finish", id);
  return { status, entries: unzip(Buffer.concat(parts)) };
}

const pending = (dataRoot) =>
  readdir(join(dataRoot, "iori-host", "zip-downloads"));

test("Root と下位フォルダーの ZIP に日本語名・空の項目・Git の無視対象を含め、転送後に削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = join(dataRoot, "work");
    const folder = join(root, "reports.v2");
    await mkdir(join(folder, "empty"), { recursive: true });
    await mkdir(join(folder, "sub"));
    await linkGit(join(dataRoot, "bin"));
    execFileSync("git", ["init", "-q", root]);
    await writeFile(join(folder, ".gitignore"), "*.log\n");
    await writeFile(join(folder, "debug.log"), "untracked");
    await writeFile(join(folder, "sub", "概要.txt"), "本文\n");
    await writeFile(join(folder, "zero"), "");
    const expected = {
      "reports.v2/": "",
      "reports.v2/empty/": "",
      "reports.v2/sub/": "",
      "reports.v2/sub/概要.txt": "本文\n",
      "reports.v2/.gitignore": "*.log\n",
      "reports.v2/debug.log": "untracked",
      "reports.v2/zero": "",
    };
    const id = await begin(client, root, "reports.v2");
    const { entries, status } = await download(client, id);
    assert.equal(status.processedFiles, 4);
    assert.deepEqual(entries, expected);
    assert.deepEqual(
      (await download(client, await begin(client, root))).entries,
      {
        "work/": "",
        ...Object.fromEntries(
          Object.entries(expected).map(([path, text]) => [
            "work/" + path,
            text,
          ]),
        ),
      },
    );
    assert.deepEqual(
      (await download(client, await begin(client, root, "reports.v2/empty")))
        .entries,
      { "empty/": "" },
    );
    assert.deepEqual(await pending(dataRoot), []);
  }));

test("ZIP は開始時の Root 相対の除外設定でフォルダーを 1 件と数え、既定の除外も解除できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = join(dataRoot, "work");
    const folder = join(root, "reports");
    await mkdir(join(folder, ".git"), { recursive: true });
    await writeFile(join(folder, ".git", "HEAD"), "head");
    await writeFile(join(folder, ".DS_Store"), "");
    await writeFile(join(folder, "local.txt"), "local");
    const set = (exclude) =>
      client.request("workspace.files.set", { path: root, exclude });
    await set({ "reports/local.txt": true });
    const id = await begin(client, root, "reports");
    await set({ "**/.git": false });
    const first = await download(client, id);
    assert.equal(first.status.skippedExcluded, 3);
    assert.deepEqual(first.entries, { "reports/": "" });
    const next = await download(client, await begin(client, root, "reports"));
    assert.equal(next.status.skippedExcluded, 1);
    assert.deepEqual(next.entries, {
      "reports/": "",
      "reports/.git/": "",
      "reports/.git/HEAD": "head",
      "reports/local.txt": "local",
    });
  }));

test("ZIP は内外とリンク切れのシンボリックリンクを除き、リンクを経由する指定も拒否する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = join(dataRoot, "work");
    await mkdir(join(root, "dir", "nested"), { recursive: true });
    await symlink("dir", join(root, "inside"), "dir");
    await symlink("..", join(root, "outside"), "dir");
    await symlink("missing", join(root, "broken"), "file");
    const { entries, status } = await download(
      client,
      await begin(client, root),
    );
    assert.equal(status.skippedSymlinks, 3);
    assert.deepEqual(entries, {
      "work/": "",
      "work/dir/": "",
      "work/dir/nested/": "",
    });
    for (const path of ["inside", "outside", "broken", "inside/nested"])
      await assert.rejects(
        begin(client, root, path),
        /\((not_a_directory|path_outside_root)\)/u,
      );
  }));

test("ZIP から進行中のアップロードだけを除き、同じ接頭辞のファイルは残す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = join(dataRoot, "work");
    await mkdir(root);
    await writeFile(join(root, ".iori-put-local"), "mine");
    const sessionId = randomUUID();
    const uploadId = randomUUID();
    await client.request("files.put.session", { sessionId });
    await client.request("files.put.begin", {
      sessionId,
      uploadId,
      root,
      path: "pending",
      replace: false,
    });
    const { entries } = await download(
      client,
      await begin(client, root, "", sessionId),
    );
    assert.deepEqual(entries, { "work/": "", "work/.iori-put-local": "mine" });
    await client.request("files.put.cancel", { sessionId, uploadId });
  }));

test("ZIP 作成で Root 外のパス・存在しないパス・通常ファイルを区別して拒否する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = join(dataRoot, "work");
    await mkdir(root);
    await writeFile(join(root, "file"), "");
    for (const path of [
      "..",
      "../home",
      "/home",
      "C:/home",
      "a/../b",
      "..\\home",
    ])
      await assert.rejects(begin(client, root, path), /\(path_outside_root\)/u);
    await assert.rejects(begin(client, root, "missing"), /\(path_not_found\)/u);
    await assert.rejects(begin(client, root, "file"), /\(not_a_directory\)/u);
  }));

test(
  "読めないファイルがあれば ZIP を削除し、失敗理由と相対パスを返す",
  { skip: process.platform === "win32" },
  (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const root = join(dataRoot, "work");
      const file = join(root, "sub", "private");
      await mkdir(join(root, "sub"), { recursive: true });
      await writeFile(file, "private");
      await chmod(file, 0);
      try {
        if (
          await readFile(file).then(
            () => true,
            () => false,
          )
        )
          return t.skip("この権限では読み取りが許可される");
        const id = await begin(client, root, "sub");
        const status = await completed(client, id);
        assert.equal(status.state, "failed");
        assert.equal(status.error, "permission_denied");
        assert.equal(status.errorPath, "sub/private");
        assert.deepEqual(await pending(dataRoot), []);
        await client.request("files.zip.finish", id);
      } finally {
        await chmod(file, 0o600);
      }
    }),
);

test("ZIP をキャンセルした後は状態もデータも取得できない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const root = join(dataRoot, "work");
    await mkdir(root);
    await writeFile(join(root, "data"), Buffer.alloc(1024 * 1024));
    const id = await begin(client, root);
    await client.request("files.zip.cancel", id);
    await client.request("files.zip.cancel", id);
    assert.deepEqual(await pending(dataRoot), []);
    await assert.rejects(
      client.request("files.zip.status", id),
      /\(zip_not_found\)/u,
    );
    await assert.rejects(chunk(client, id, 0), /\(zip_not_found\)/u);
  }));

test("別の登録端末からは ZIP の取得もキャンセルもできず、作成した端末で再接続後に再開できる", (t) =>
  runHostTest(t, async ({ client: other, dataRoot }) => {
    const root = join(dataRoot, "work");
    await mkdir(root);
    await writeFile(join(root, "note"), "日本語");
    const { secretKey } = loadNativeAddon().generateIdentity();
    let client = await connectClient(dataRoot, secretKey);
    try {
      const id = await begin(client, root);
      assert.equal((await completed(client, id)).state, "ready");
      await assert.rejects(
        other.request("files.zip.status", id),
        /\(zip_not_found\)/u,
      );
      await assert.rejects(chunk(other, id, 0), /\(zip_not_found\)/u);
      await assert.rejects(
        other.request("files.zip.cancel", id),
        /\(zip_not_found\)/u,
      );
      const first = await chunk(client, id, 0, 64);
      assert.equal(first.eof, false);
      const second = await chunk(client, id, first.nextOffset);
      await client.close();
      client = await connectClient(dataRoot, secretKey);
      await client.request("files.put.session", { sessionId: id.sessionId });
      assert.deepEqual(await chunk(client, id, first.nextOffset), second);
      const { entries } = await download(
        client,
        id,
        Buffer.from(first.data, "base64"),
      );
      assert.deepEqual(entries, { "work/": "", "work/note": "日本語" });
    } finally {
      secretKey.fill(0);
      await client.close();
    }
  }));
