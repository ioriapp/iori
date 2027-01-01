import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";

async function launchTeam(
  client,
  dataRoot,
  { tokensScript, split = true, cliName } = {},
) {
  const parentCli = await registerScriptedCli(client, dataRoot);
  const childCli = await registerScriptedCli(client, dataRoot, {
    id: tokensScript ? "scripted-tokens" : "scripted-child",
    resumable: true,
  });
  if (tokensScript || cliName) {
    const definition = JSON.parse(
      await readFile(
        join(
          dataRoot,
          "iori-host",
          "cli-definitions",
          childCli,
          "definition.json",
        ),
        "utf8",
      ),
    );
    const files = [];
    if (tokensScript) {
      const uploadId = randomUUID();
      await client.request("cli.definition.file.write", {
        uploadId,
        first: true,
        data: Buffer.from(tokensScript).toString("base64"),
      });
      files.push({ name: "tokens.mjs", uploadId });
    }
    const saved = await client.request("cli.definition.save", {
      definition: JSON.stringify({
        ...definition,
        ...(cliName ? { name: cliName } : {}),
        ...(tokensScript ? { tokens: { script: "tokens.mjs" } } : {}),
      }),
      files,
    });
    assert.equal(saved.cliId, childCli, JSON.stringify(saved));
  }
  const candidate = {
    id: "worker-candidate",
    cli: childCli,
    model: "",
    tools: [],
    minimum: "",
  };
  const team = await client.request("teams.create", {
    definition: {
      name: "Plan progress",
      description: "",
      instruction: "",
      parent: { ...candidate, id: "parent", cli: parentCli },
      roles: [
        {
          id: "worker",
          name: "Worker",
          when: "",
          limit: "",
          reuse: true,
          split,
          instruction: "",
          request: "",
          report: "",
          candidates: split
            ? { high: [], medium: [], low: [candidate] }
            : { high: [], medium: [candidate], low: [] },
        },
      ],
    },
  });
  await client.request("teams.settings", {
    defaultTeam: team.saved.id,
    limits: {},
  });
  const events = await client.events();
  await events.waitFor((event) => event.type === "snapshot");
  const { terminal } = await client.request("team.launch", {
    teamId: team.saved.id,
    cwd: dataRoot,
  });
  const parent = await client.terminal(terminal.id);
  await parent.output("ACTOR_READY");
  await parent.output("ACTOR_PROMPT:");
  return { parent, parentId: terminal.id, events };
}

test("planの追加・更新と委譲開始で親のteamPlanをterminal.updatedで即時配信する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { parent, parentId, events } = await launchTeam(client, dataRoot);
    const initial = (await client.request("terminal.list")).terminals.find(
      (item) => item.id === parentId,
    );
    assert.equal(initial?.teamPlan, undefined);

    stage("plan addで未完了の件数を配信する");
    let start = events.values.length;
    await actorCommand(parent, "add-1", [
      "plan",
      "add",
      "--title",
      "First task",
    ]);
    const added = await events.waitFor(
      (event, index) =>
        index >= start &&
        event.type === "terminal.updated" &&
        event.terminal.id === parentId &&
        event.terminal.teamPlan?.total === 1,
    );
    assert.deepEqual(added.terminal.teamPlan, { completed: 0, total: 1 });

    stage("plan updateで完了数を配信する");
    start = events.values.length;
    await actorCommand(parent, "update-1", [
      "plan",
      "update",
      "1",
      "--state",
      "done",
    ]);
    const completed = await events.waitFor(
      (event, index) =>
        index >= start &&
        event.type === "terminal.updated" &&
        event.terminal.id === parentId &&
        event.terminal.teamPlan?.completed === 1,
    );
    assert.deepEqual(completed.terminal.teamPlan, { completed: 1, total: 1 });

    stage("delegate --planで開始した作業中のタスク名を配信する");
    await actorCommand(parent, "add-2", [
      "plan",
      "add",
      "--title",
      "Second task",
    ]);
    start = events.values.length;
    await actorCommand(parent, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Run second",
      "--worktree",
      "parent",
      "--body",
      "Do the second task.",
      "--plan",
      "2",
    ]);
    const active = await events.waitFor(
      (event, index) =>
        index >= start &&
        event.type === "terminal.updated" &&
        event.terminal.id === parentId &&
        event.terminal.teamPlan?.activeTask === "Second task",
    );
    assert.deepEqual(active.terminal.teamPlan, {
      completed: 1,
      total: 2,
      activeTask: "Second task",
    });
    const listed = (await client.request("terminal.list")).terminals.find(
      (item) => item.id === parentId,
    );
    assert.deepEqual(listed?.teamPlan, {
      completed: 1,
      total: 2,
      activeTask: "Second task",
    });
  }));

test("teams.task.eventsでタスクの難易度と子のトークン量を返す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { parent, events } = await launchTeam(client, dataRoot, {
      cliName: "OpenCode Display",
      tokensScript: `
let input = "";
for await (const chunk of process.stdin) input += chunk;
JSON.parse(input);
console.log(JSON.stringify({ input: 27, output: 9 }));
`,
    });
    const delegated = await actorCommand(parent, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Measured task",
      "--worktree",
      "parent",
      "--body",
      "Do the work.",
    ]);
    const childId = delegated.data.child;
    const started = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === childId &&
        event.child.terminalId,
    );
    const child = await client.terminal(started.child.terminalId);
    await child.output("ACTOR_READY");
    stage(
      "子の報告時にトークン量とCLI正式表示名を返し、作業中はworkMsを返さない",
    );
    await actorCommand(child, "report", [
      "report",
      "--body",
      "Completed the work.",
    ]);
    const page = await client.request("teams.task.events", {
      taskId: delegated.data.task,
    });
    assert.equal(page.task.difficulty, "low");
    assert.equal(page.participants.length, 1);
    assert.deepEqual(page.participants[0].tokens, { input: 27, output: 9 });
    assert.equal(page.participants[0].cli?.name, "OpenCode Display");
    assert.equal(page.participants[0].candidate?.cliName, "OpenCode Display");
    assert.equal(page.participants[0].workMs, undefined);
    const reportEvent = page.events.find((e) => e.kind === "report");
    assert.equal(reportEvent?.candidate?.cliName, "OpenCode Display");
    for (const event of page.events) {
      if (event.candidate)
        assert.equal(event.candidate.cliName, "OpenCode Display");
    }

    stage("終了後はworkMsを返す");
    await actorCommand(parent, "finish", [
      "finish",
      childId,
      "--decision",
      "accept",
      "--reason",
      "Done",
      "--worktree",
      "keep",
    ]);
    const finished = await client.request("teams.task.events", {
      taskId: delegated.data.task,
    });
    assert.equal(typeof finished.participants[0].workMs, "number");
  }));

test("teams.task.eventsは難易度で候補を分けない役割でdifficultyを返さない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, events } = await launchTeam(client, dataRoot, {
      split: false,
      cliName: "Custom Display CLI",
    });
    const delegated = await actorCommand(parent, "delegate", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "No split task",
      "--worktree",
      "parent",
      "--body",
      "Do the work.",
    ]);
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === delegated.data.child &&
        event.child.terminalId,
    );
    const page = await client.request("teams.task.events", {
      taskId: delegated.data.task,
    });
    assert.equal(page.task.difficulty, undefined);
    assert.equal(page.participants[0].cli?.name, "Custom Display CLI");
    assert.equal(page.participants[0].candidate?.cliName, "Custom Display CLI");
  }));
