import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { HostStore } from "../store.ts";

test("壊れた利用枠の設定を読み込んだときは空として扱う", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-usage-mappings-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "host.sqlite");
  new HostStore(path).close();
  const database = new DatabaseSync(path);
  try {
    database
      .prepare("INSERT INTO terminal_settings(key, value) VALUES (?, ?)")
      .run("cliUsageMappings:broken", "{not json");
  } finally {
    database.close();
  }
  const broken = new HostStore(path);
  try {
    assert.deepEqual(broken.cliUsageMappings("broken"), []);
  } finally {
    broken.close();
  }
});
