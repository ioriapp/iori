import assert from "node:assert/strict";
import { test } from "node:test";
import {
  encodeFrame,
  MAX_FRAME_BYTES,
  type AutomationRun,
} from "@iori/protocol";
import { historyPage } from "./history.ts";

test("同時刻のIssueの履歴も応答全体が4 MiBに収まるところで区切る", () => {
  const title = 'あ"'.repeat(Math.floor(MAX_FRAME_BYTES / 10));
  const runs: AutomationRun[] = [1, 2].map((number) => ({
    id: String(number),
    automationId: "a",
    trigger: "issue",
    scheduledAt: 1,
    issue: { number, title, url: "https://example.org/issues/" + number },
  }));
  const page = historyPage(runs, 50);
  encodeFrame({ ok: true, result: page });
  assert.equal(page.runs.length, 1);
  assert.equal(page.runs[0]?.issue?.number, 1);
  assert.equal(page.before, "1");
});
