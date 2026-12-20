import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import { registerResponseCli } from "../../verification/host/response-definition.mjs";

// Add fields to a definition the Host already saved, as the definition editor
// does.
async function saveDefinition(client, dataRoot, cliId, fields) {
  const folder = join(dataRoot, "iori-host", "cli-definitions", cliId);
  const definition = JSON.parse(
    await readFile(join(folder, "definition.json"), "utf8"),
  );
  await client.request("cli.definition.save", {
    cliId,
    definition: JSON.stringify({ ...definition, ...fields }),
  });
}

async function registerUsageSource(
  client,
  dataRoot,
  id,
  name,
  script,
  fields = {},
) {
  await registerScriptedCli(client, dataRoot, { id });
  await writeFile(
    join(dataRoot, "iori-host", "cli-definitions", id, "usage.mjs"),
    script,
  );
  await saveDefinition(client, dataRoot, id, {
    name,
    usage: { script: "usage.mjs" },
    ...fields,
  });
}

const fixedUsage = (windows) =>
  `console.log(${JSON.stringify(JSON.stringify({ windows }))});\n`;

// A CLI that runs the children. It has no usage of its own, so only the
// mappings decide which CLI's usage its models use.
async function registerConsumer(client, dataRoot, usageMappings) {
  const cli = await registerResponseCli(client, dataRoot);
  await saveDefinition(client, dataRoot, cli, { usageMappings });
  return cli;
}

// Answers the readings of a usage script. They are held until the first
// `answer`, so the Host's first reading stays unfinished.
async function usageProvider(t) {
  const held = [];
  let body;
  let requests = 0;
  let wake;
  const server = createServer((_request, response) => {
    requests++;
    if (body === undefined) held.push(response);
    else response.end(body);
    wake?.();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    get requests() {
      return requests;
    },
    async requested(count) {
      while (requests < count)
        await new Promise((resolve) => {
          wake = resolve;
        });
    },
    answer(remaining) {
      body = JSON.stringify({ windows: [{ remaining, minutes: 300 }] });
      for (const response of held.splice(0)) response.end(body);
    },
  };
}

const candidate = (id, cli, model, minimum = "50") => ({
  id,
  cli,
  model,
  minimum,
  tools: [],
});

async function startTeam(client, dataRoot, roles) {
  const parentCli = await registerScriptedCli(client, dataRoot, {
    resumable: true,
  });
  const team = await client.request("teams.create", {
    definition: {
      name: "Usage mappings",
      description: "",
      instruction: "",
      parent: candidate("parent", parentCli, "", ""),
      roles: Object.entries(roles).map(([name, candidates]) => ({
        id: `${name}-role`,
        name,
        when: "",
        limit: "",
        reuse: false,
        split: false,
        instruction: "",
        request: "",
        report: "",
        candidates: { high: [], low: [], medium: candidates },
      })),
    },
  });
  await client.request("teams.settings", {
    defaultTeam: team.saved.id,
    limits: {},
  });
  const { terminal } = await client.request("team.launch", {
    teamId: team.saved.id,
    cwd: dataRoot,
  });
  const parent = await client.terminal(terminal.id);
  await parent.output("ACTOR_READY");
  return { parent, terminalId: terminal.id, team: team.saved };
}

const delegate = (parent, id, role = "Worker") =>
  actorCommand(parent, id, [
    "delegate",
    "--role",
    role,
    "--difficulty",
    "low",
    "--title",
    id,
    "--worktree",
    "parent",
    "--body",
    "AUTO_INTERRUPT",
  ]);

async function childStarted(client, events, childId) {
  const started = await events.waitFor(
    (event) =>
      event.type === "teams.child.updated" &&
      event.child.id === childId &&
      event.child.terminalId,
  );
  const child = await client.terminal(started.child.terminalId);
  await child.output("RESPONSE_ACTIVE");
  return child;
}

const usageRead = (cliId) => (event) =>
  event.type === "cli.usage" && event.cliId === cliId && event.usage;

async function boardChild(client, dataRoot, childId) {
  const board = await client.request("teams.board", { cwd: dataRoot });
  return { board, child: board.agents.find((agent) => agent.id === childId) };
}

const waitingReason = (usageCli, usageCliName, usageWindow) => ({
  cli: "response-cli",
  cliName: "Response CLI",
  reason: "usage",
  minimum: "50",
  usageCli,
  usageCliName,
  ...(usageWindow ? { usageWindow } : {}),
});

test("usageMappings の取得元が下限未満なら取得元を待機理由と Board に出し、参照先を「なし」にすると割り当てる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("取得元2つと、それらを参照する CLI を登録する");
    await registerUsageSource(
      client,
      dataRoot,
      "go-source",
      "Go Source",
      fixedUsage([
        { remaining: 90, minutes: 300 },
        { remaining: 10, minutes: 300, name: "OpenCode Go" },
      ]),
    );
    await registerUsageSource(
      client,
      dataRoot,
      "codex-source",
      "Codex Source",
      fixedUsage([
        { remaining: 80, minutes: 300 },
        { remaining: 20, minutes: 10080 },
      ]),
    );
    const worker = await registerConsumer(client, dataRoot, [
      {
        kind: "provider",
        name: "opencode-go",
        target: { cli: "go-source", windowName: "OpenCode Go" },
      },
      {
        kind: "provider",
        name: "openai-codex",
        target: { cli: "codex-source" },
      },
    ]);
    const { parent, team } = await startTeam(client, dataRoot, {
      Worker: [
        candidate("go", worker, "opencode-go/model-a"),
        candidate("go-again", worker, "opencode-go/model-b"),
        candidate("codex", worker, "openai-codex/model-c"),
      ],
    });
    await client.request("cli.list", {});
    await events.waitFor(usageRead("go-source"));
    await events.waitFor(usageRead("codex-source"));

    stage("取得元の残量が下限未満なので委譲を待たせる");
    const result = await delegate(parent, "depleted");
    assert.equal(result.data.waiting, "candidates");
    const { board, child } = await boardChild(
      client,
      dataRoot,
      result.data.child,
    );
    const go = waitingReason("go-source", "Go Source", {
      minutes: 300,
      name: "OpenCode Go",
    });
    assert.deepEqual(child.waitingReasons, [
      go,
      go,
      waitingReason("codex-source", "Codex Source", { minutes: 10080 }),
    ]);
    assert.deepEqual(board.usage.map(({ cli, name }) => [cli, name]).sort(), [
      ["codex-source", "Codex Source"],
      ["go-source", "Go Source"],
    ]);

    stage("参照先を「なし」にすると待っていた委譲を割り当てる");
    const mappings = [{ kind: "provider", name: "opencode-go", target: null }];
    await client.request("cli.usage.mappings.set", {
      cliId: worker,
      mappings,
    });
    const changed = await events.waitFor(
      (event) => event.type === "cli.usage.mappings.changed",
    );
    assert.equal(changed.cliId, worker);
    assert.deepEqual(changed.mappings, mappings);
    await childStarted(client, events, result.data.child);
    const records = await client.request("teams.records", {});
    assert.equal(
      records.tasks
        .flatMap((task) => task.agents)
        .find((agent) => agent.id === result.data.child).candidate.id,
      team.roles[0].candidates.medium[0].id,
    );
  }));

test("非表示の取得元でも最初の読み取りを待って下限を判定し、子が応答を終えると取得元の利用枠を再取得する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const provider = await usageProvider(t);
    await registerUsageSource(
      client,
      dataRoot,
      "go-source",
      "Go Source",
      `console.log(await (await fetch(${JSON.stringify(provider.url)})).text());\n`,
    );
    const worker = await registerConsumer(client, dataRoot, [
      { kind: "provider", name: "opencode-go", target: { cli: "go-source" } },
    ]);
    const { terminalId } = await startTeam(client, dataRoot, {
      Worker: [candidate("go", worker, "opencode-go/model-a")],
    });
    await client.request("cli.hidden.set", {
      cliId: "go-source",
      hidden: true,
    });
    client = await restart();
    const parent = await client.terminal(terminalId);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await client.request("cli.list", {});

    stage("非表示の取得元の最初の読み取りが終わるまで待たせる");
    const first = await delegate(parent, "pending");
    assert.equal(first.data.waiting, "candidates");
    assert.deepEqual(
      (await boardChild(client, dataRoot, first.data.child)).child
        .waitingReasons,
      [waitingReason("go-source", "Go Source")],
    );

    stage("読み取った残量が下限未満なら取得元の枠で待たせる");
    provider.answer(10);
    await events.waitFor(usageRead("go-source"));
    const second = await delegate(parent, "below");
    assert.equal(second.data.waiting, "candidates");
    assert.deepEqual(
      (await boardChild(client, dataRoot, second.data.child)).child
        .waitingReasons,
      [waitingReason("go-source", "Go Source", { minutes: 300 })],
    );

    stage("残量が下限以上になると待っていた委譲を割り当てる");
    provider.answer(80);
    await client.request("cli.usage.refresh", { cliId: "go-source" });
    const child = await childStarted(client, events, first.data.child);

    stage("子が応答を終えると取得元の利用枠を再取得する");
    const before = provider.requests;
    await child.input("finish\r");
    await provider.requested(before + 1);
  }));

test("取得元が Host に無いか利用枠を読めない時は下限を理由に待たせない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("Host に無い取得元と、利用枠の読み取りに失敗する取得元を登録する");
    await registerUsageSource(
      client,
      dataRoot,
      "absent-source",
      "Absent Source",
      "",
      { command: "iori-e2e-absent-cli" },
    );
    await registerUsageSource(
      client,
      dataRoot,
      "broken-source",
      "Broken Source",
      "process.exit(1);\n",
    );
    const worker = await registerConsumer(client, dataRoot, [
      { kind: "provider", name: "absent", target: { cli: "absent-source" } },
      { kind: "provider", name: "broken", target: { cli: "broken-source" } },
    ]);
    const { parent } = await startTeam(client, dataRoot, {
      Absent: [candidate("absent", worker, "absent/model-a")],
      Broken: [candidate("broken", worker, "broken/model-a")],
    });
    await client.request("cli.list", {});
    await events.waitFor(
      (event) =>
        event.type === "cli.usage" &&
        event.cliId === "broken-source" &&
        event.pending === false,
    );
    for (const role of ["Absent", "Broken"]) {
      stage(`${role} の取得元の枠が取れなくても割り当てる`);
      const result = await delegate(parent, role.toLowerCase(), role);
      assert.equal(result.data.waiting, undefined);
      await childStarted(client, events, result.data.child);
    }
  }));
