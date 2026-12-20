import assert from "node:assert/strict";
import test from "node:test";
import type { TeamHistory, TeamHistorySummary } from "@iori/protocol";
import { candidate, role } from "./team-data.ts";
import { historySummary } from "./team-history.ts";

const english = (text: string) => text;
const change = {
  item: "Instructions",
  name: "Parent",
  action: "changed",
} as const;
const summary: TeamHistorySummary = {
  version: 2,
  updated: "2026-01-02T00:00:00Z",
  summary: "",
  changes: [change],
  parentInstructionChanged: false,
};

test("history summaries distinguish a role called Parent from the orchestrator without loading definitions", () => {
  assert.equal(
    historySummary(summary, english),
    "Changed Parent’s Instructions",
  );
  const both = {
    ...summary,
    changes: [change, change],
    parentInstructionChanged: true,
    overwrote: 1,
  };
  assert.equal(
    historySummary(both, english),
    "Overwrote version 1 · Changed Orchestrator’s Instructions · Changed Parent’s Instructions",
  );
});

test("history with definitions compares instructions only when the Host omitted the flag", () => {
  const previous: TeamHistory = {
    team: {
      id: "review",
      name: "Review",
      version: 1,
      updated: "2026-01-01T00:00:00Z",
      description: "",
      instruction: "Review changes",
      parent: candidate("codex", ""),
      roles: [role("Parent", "", "")],
    },
    summary: "Created",
  };
  const current: TeamHistory = {
    team: {
      ...previous.team,
      version: summary.version,
      updated: summary.updated,
      instruction: "Review tests",
    },
    changes: [change],
    summary: "",
  };
  assert.equal(
    historySummary(current, english, previous),
    "Changed Orchestrator’s Instructions",
  );
  assert.equal(
    historySummary(
      { ...current, parentInstructionChanged: false },
      english,
      previous,
    ),
    "Changed Parent’s Instructions",
  );
});
