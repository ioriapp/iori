import assert from "node:assert/strict";
import { test } from "node:test";
import { createViewSaves } from "./view-saves.ts";

test("reconnect saves the latest failed positions per file, including a pending scroll", async () => {
  let offline = true;
  const writes: [string, number][] = [];
  const saves = createViewSaves<number>(async (key, position) => {
    if (offline) throw new Error("offline");
    writes.push([key, position]);
  });
  await saves.save("a", 30);
  await saves.save("a", 80);
  await saves.save("b", 40);
  assert.ok(saves.failed("a") && saves.failed("b"));
  saves.stage("a", 120);
  saves.stage("c", 15);
  offline = false;
  await Promise.all([saves.retryFailed(), saves.retryFailed()]);
  await saves.flush("a");
  assert.deepEqual(writes, [
    ["a", 120],
    ["b", 40],
  ]);
  assert.equal(saves.failed("a"), false);
  assert.equal(saves.failed("b"), false);
  assert.equal(saves.pending("c"), 15);
  await saves.retryFailed();
  assert.equal(writes.length, 2);
});

test("a superseded workspace save cannot report failure or replace the newer layout", async () => {
  let startWrite!: () => void;
  let rejectWrite!: (error: Error) => void;
  const started = new Promise<void>((resolve) => {
    startWrite = resolve;
  });
  const first = new Promise<void>((_, reject) => {
    rejectWrite = reject;
  });
  const writes: string[] = [];
  const saves = createViewSaves<string>(async (_scope, layout) => {
    writes.push(layout);
    if (layout === "first") {
      startWrite();
      await first;
    }
  });
  const failures: boolean[] = [];
  saves.subscribe(() => failures.push(saves.failed("scope")));
  const old = saves.save("scope", "first");
  await started;
  void saves.save("scope", "intermediate");
  const current = saves.save("scope", "latest");
  rejectWrite(new Error("disconnected"));
  await Promise.all([old, current]);
  await saves.retryFailed();
  assert.deepEqual(writes, ["first", "latest"]);
  assert.equal(failures.includes(true), false);
  assert.equal(saves.pending("scope"), undefined);
});
