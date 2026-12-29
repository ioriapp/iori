import assert from "node:assert/strict";
import test from "node:test";
import type { RecordsData } from "@iori/protocol";
import {
  groupPoints,
  recordsLayout,
  recordsResult,
  reconcileSelection,
} from "./comparison.ts";

test("the comparison uses the space left after both sidebars", () => {
  assert.equal(recordsLayout(1920 - 594), "split");
  assert.equal(recordsLayout(1024), "split");
  assert.equal(recordsLayout(1023), "table");
  assert.equal(recordsLayout(1280 - 594), "table");
  assert.equal(recordsLayout(1000 - 594), "cards");
  assert.equal(recordsLayout(390), "cards");
});

test("overlapping circles share a picker even when a later point bridges two groups", () => {
  const positions = [
    { x: 30, y: 90 },
    { x: 62, y: 90 },
    { x: 30, y: 130 },
    { x: 46, y: 89 },
    { x: 30, y: 90 },
  ];
  assert.deepEqual(
    groupPoints(
      [0, 1, 2, 3, 4],
      (i) => positions[i]!,
      () => 10,
    ),
    [[0, 1, 3, 4], [2]],
  );
});

test("failed refreshes retain only results matching the active filters", () => {
  const data: RecordsData = {
    teams: [{ id: "team", name: "Development", versions: [1] }],
    roleNames: ["Worker"],
    tasks: [
      {
        id: "task",
        conversation: "session",
        title: "Review",
        teamId: "team",
        team: "Development",
        version: 1,
        difficulty: "medium",
        createdAt: 1,
        revisions: 0,
        agents: [
          {
            id: "worker",
            candidate: { cli: "codex" },
            createdAt: 1,
            revisions: 0,
          },
        ],
      },
    ],
  };
  const all = recordsResult("all", undefined, data);
  const refresh = recordsResult("all", all, "failed");
  assert.equal(refresh.failed, true);
  assert.equal(refresh.data, data);
  const high = recordsResult("high", refresh);
  assert.equal(high.data, undefined);
  assert.equal(high.failed, false);
  const failure = recordsResult("high", high, "failed");
  assert.equal(failure.failed, true);
  assert.equal(failure.data, undefined);
  assert.equal(failure.teams, data.teams);
  assert.equal(recordsResult("all", failure).data, undefined);
});

test("empty results clear task and candidate selection, narrowing never opens details", () => {
  const chosen = { key: "b", expanded: "task", detailOpen: true };
  const wide = reconcileSelection(chosen, ["a", "b"], true);
  assert.deepEqual(wide, { ...chosen, detailOpen: false });
  assert.deepEqual(reconcileSelection(wide, ["b", "a"], false), wide);
  const empty = reconcileSelection(chosen, [], false);
  assert.equal(empty, undefined);
  assert.equal(reconcileSelection(empty, ["a", "b"], false), undefined);
  const first = reconcileSelection(empty, ["a", "b"], true);
  assert.deepEqual(first, { key: "a", detailOpen: false });
  assert.equal(reconcileSelection(first, ["b", "a"], true), first);
});
