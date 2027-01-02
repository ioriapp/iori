import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Candidate, CliUsage } from "@iori/protocol";
import { HostStore } from "../store.ts";
import type { TerminalManager } from "../terminal/manager.ts";
import { boardUsage, TeamQueries } from "./queries.ts";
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
    ["antigravity", { windows: [{ remaining: 30, minutes: 300 }] }],
    ["codex", { windows: [{ remaining: 60, minutes: 300 }] }],
    ["opencode", { windows: [{ remaining: 70, minutes: 300 }] }],
    ["claude", { windows: [{ remaining: 80, minutes: 300 }] }],
  ]);
  const definitions = [
    { id: "claude", name: "Claude Code" },
    { id: "codex", name: "Codex" },
    { id: "opencode", name: "OpenCode" },
    { id: "grok", name: "Grok Build" },
    { id: "antigravity", name: "Antigravity" },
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

test("同梱から外れた CLI を使う保存済みのチーム・自動化・記録を Host の再起動後も読み込む", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-removed-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "host.sqlite");
  const candidate: Candidate = {
    id: "candidate",
    cli: "cursor",
    model: "",
    tools: [],
    minimum: "",
  };
  const previous = new HostStore(path);
  const created = previous.teamOperation(
    { clientPublicKey: "client", operationId: "create" },
    "teams.create",
    {
      definition: {
        name: "Team",
        description: "",
        instruction: "",
        parent: candidate,
        roles: [
          {
            id: "worker",
            name: "Worker",
            when: "",
            limit: "",
            reuse: true,
            split: false,
            instruction: "",
            request: "",
            report: "",
            candidates: { high: [], medium: [candidate], low: [] },
          },
        ],
      },
    },
  );
  assert.ok(created.ok);
  const { id: teamId } = created.result.saved;
  previous.putTeamConversation({
    id: "conversation",
    terminalId: "terminal",
    teamId,
    teamVersion: 1,
    cwd: root,
    instructionFile: join(root, "parent.md"),
    parent: candidate,
  });
  previous.putTeamTask({
    id: "task-saved",
    conversation: "conversation",
    difficulty: "medium",
    roleId: "worker",
    questions: 0,
    revisions: [],
  });
  previous.putTeamChild({ ...child("saved", candidate), state: "finished" });
  previous.putAutomation({
    id: "automation",
    version: 1,
    name: "Automation",
    instruction: "Run",
    cwd: root,
    target: { kind: "cli", candidate },
    schedule: { kind: "manual" },
    missed: "latest",
    enabled: true,
  });
  previous.close();

  const store = new HostStore(path);
  t.after(() => store.close());
  const saved = store.readTeamCurrent(teamId)!.saved;
  assert.equal(saved.parent.cli, "cursor");
  assert.equal(saved.roles[0]!.candidates.medium[0]!.cli, "cursor");
  assert.deepEqual(store.automations()[0]!.target, { kind: "cli", candidate });
  const children = new Map(store.teamChildren().map((item) => [item.id, item]));
  const queries = new TeamQueries({
    store,
    terminals: { summary: () => undefined } as unknown as TerminalManager,
    conversations: new Map(
      store.teamConversations().map((item) => [item.id, item]),
    ),
    children,
    tasks: new Map(store.teamTasks().map((item) => [item.id, item])),
    conversationChildren: new Map(),
    workStarted: new Map(),
    replyState: (item) => item.state,
  });
  const { tasks } = queries.records({});
  assert.deepEqual(
    tasks.map((task) => task.agents.map((agent) => agent.candidate?.cli)),
    [["cursor"]],
  );
  assert.equal(
    queries.childSummary(children.get("saved")!, new Map()).title,
    "saved",
  );
});
