import assert from "node:assert/strict";
import { test } from "node:test";
import type { CliUsage } from "@iori/protocol";
import { boardUsage } from "./queries.ts";
import type { TeamChild } from "./records.ts";

function child(
  id: string,
  candidate?: TeamChild["candidate"],
  waitingReasons?: TeamChild["waitingReasons"],
): TeamChild {
  return {
    id,
    task: `task-${id}`,
    conversation: "conversation",
    title: id,
    roleId: "worker",
    difficulty: "medium",
    candidate,
    waitingReasons,
    worktree: "none",
    requestFile: "",
    reportFiles: [],
    questionFiles: [],
    state: "waiting",
    createdAt: 1,
  };
}

test("Boardは子が参照・待機する利用枠だけをCLIの定義順に重複なく返す", () => {
  const usage = new Map<string, CliUsage>([
    ["grok", { windows: [{ remaining: 40, minutes: 300 }] }],
    ["cursor", { windows: [{ remaining: 30, minutes: 300 }] }],
    ["codex", { windows: [{ remaining: 60, minutes: 300 }] }],
    ["opencode", { windows: [{ remaining: 70, minutes: 300 }] }],
    ["claude", { windows: [{ remaining: 80, minutes: 300 }] }],
  ]);
  const definitions = [
    { id: "claude", name: "Claude Code" },
    { id: "codex", name: "Codex" },
    { id: "opencode", name: "OpenCode" },
    { id: "grok", name: "Grok Build" },
    { id: "cursor", name: "Cursor" },
  ];
  const children = [
    child("from-pi", { id: "a", cli: "pi", model: "opencode-go/model" }),
    child("from-omp", { id: "b", cli: "omp", model: "xai-oauth/model" }),
    child("from-claude", { id: "c", cli: "claude" }),
    child("waiting", undefined, [
      {
        reason: "usage",
        cli: "pi",
        usageCli: "codex",
        minimum: "50",
      },
    ]),
    child("duplicate", { id: "d", cli: "pi", model: "opencode-go/other" }),
    child("removed", { id: "e", cli: "pi", model: "unknown/model" }),
  ];
  const resolveTarget = (cli: string, model: string) => {
    if (cli === "pi" && model.startsWith("opencode-go/")) return "opencode";
    if (cli === "omp" && model.startsWith("xai-oauth/")) return "grok";
    if (cli === "claude") return "claude";
    return undefined;
  };
  assert.deepEqual(boardUsage(children, usage, resolveTarget, definitions), [
    { cli: "claude", name: "Claude Code", usage: usage.get("claude")! },
    { cli: "codex", name: "Codex", usage: usage.get("codex")! },
    { cli: "opencode", name: "OpenCode", usage: usage.get("opencode")! },
    { cli: "grok", name: "Grok Build", usage: usage.get("grok")! },
  ]);
});
