import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { CliUsagePool } from "@iori/protocol";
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

test("利用枠グループのキャッシュは名前・パターン・モデル名だけを保存し、壊れた項目を除外する", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-usage-groups-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "host.sqlite");
  const store = new HostStore(path);
  const groups: CliUsagePool[] = [
    {
      name: "Claude and GPT models",
      modelPatterns: ["*claude*opus*5*5*", "*claude*sonnet*5*5*"],
      modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
    },
    { name: "Gemini Models", modelPatterns: ["*gemini*4*neon*"] },
  ];
  try {
    store.setCliUsageGroups("antigravity", groups);
    assert.deepEqual(store.cliUsageGroups("antigravity"), groups);
    store.setCliUsageGroups("antigravity", [
      {
        ...groups[0]!,
        remaining: 50,
        resetsAt: 123,
      } as CliUsagePool,
      { name: "", modelPatterns: ["*x*"] },
      { name: "No patterns", modelPatterns: [] },
    ]);
    assert.deepEqual(store.cliUsageGroups("antigravity"), [groups[0]]);
  } finally {
    store.close();
  }
  const database = new DatabaseSync(path);
  try {
    const row = database
      .prepare("SELECT value FROM terminal_settings WHERE key = ?")
      .get("cliUsageGroups:antigravity") as { value: string };
    assert.deepEqual(JSON.parse(row.value), [groups[0]]);
    assert.equal(row.value.includes("remaining"), false);
    assert.equal(row.value.includes("resetsAt"), false);
    database
      .prepare(
        "INSERT INTO terminal_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(
        "cliUsageGroups:broken",
        JSON.stringify([
          groups[1],
          { name: "bad patterns", modelPatterns: [1] },
          { name: 3, modelPatterns: ["x"] },
        ]),
      );
    database
      .prepare(
        "INSERT INTO terminal_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run("cliUsageGroups:invalid", "{not json");
  } finally {
    database.close();
  }
  const reopened = new HostStore(path);
  try {
    assert.deepEqual(reopened.cliUsageGroups("broken"), [groups[1]]);
    assert.deepEqual(reopened.cliUsageGroups("invalid"), []);
  } finally {
    reopened.close();
  }
});
