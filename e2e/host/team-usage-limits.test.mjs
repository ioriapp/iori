import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { limitKey } from "../../packages/protocol/src/index.ts";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";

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

async function registerUsageCli(
  client,
  dataRoot,
  id,
  name,
  script,
  fields = {},
) {
  await registerScriptedCli(client, dataRoot, { id, resumable: true });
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

const pooledUsage = fixedUsage([
  {
    name: "Claude and GPT models",
    modelPatterns: ["*claude*opus*5*5*", "*claude*sonnet*5*5*"],
    modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
    remaining: 80,
    minutes: 10080,
  },
  {
    name: "Gemini Models",
    modelPatterns: ["*gemini*4*neon*"],
    modelLabels: ["Gemini 4 Neon"],
    remaining: 90,
    minutes: 10080,
  },
]);

const expectedPools = [
  {
    name: "Claude and GPT models",
    modelPatterns: ["*claude*opus*5*5*", "*claude*sonnet*5*5*"],
    modelLabels: ["Claude Opus 5.5", "Claude Sonnet 5.5"],
  },
  {
    name: "Gemini Models",
    modelPatterns: ["*gemini*4*neon*"],
    modelLabels: ["Gemini 4 Neon"],
  },
];

const candidate = (id, cli, model, minimum = "") => ({
  id,
  cli,
  model,
  minimum,
  tools: [],
});

async function startTeam(
  client,
  dataRoot,
  { parentCli, parentModel = "", limits = {}, roles },
) {
  const team = await client.request("teams.create", {
    definition: {
      name: "Usage limits",
      description: "",
      instruction: "",
      parent: candidate("parent", parentCli, parentModel),
      roles: Object.entries(roles).map(([name, options]) => ({
        id: `${name.toLowerCase()}-role`,
        name,
        when: "",
        limit: options.limit ?? "",
        reuse: false,
        split: false,
        instruction: "",
        request: "",
        report: "",
        candidates: {
          high: [],
          low: [],
          medium: options.candidates,
        },
      })),
    },
  });
  await client.request("teams.settings", {
    defaultTeam: team.saved.id,
    limits,
  });
  const { terminal } = await client.request("team.launch", {
    teamId: team.saved.id,
    cwd: dataRoot,
  });
  const parent = await client.terminal(terminal.id);
  await parent.output("ACTOR_READY");
  return { parent, terminalId: terminal.id, team: team.saved };
}

const delegate = (parent, id, role) =>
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
    "Do the work.",
  ]);

async function childStarted(client, events, childId) {
  const started = await events.waitFor(
    (event) =>
      event.type === "teams.child.updated" &&
      event.child.id === childId &&
      event.child.terminalId,
  );
  const child = await client.terminal(started.child.terminalId);
  await child.output("ACTOR_READY");
  return started.child;
}

const usageRead = (cliId) => (event) =>
  event.type === "cli.usage" && event.cliId === cliId && event.usage;

async function boardChild(client, dataRoot, childId) {
  const board = await client.request("teams.board", { cwd: dataRoot });
  return board.agents.find((agent) => agent.id === childId);
}

const childStopped = (childId) => (event) =>
  event.type === "teams.child.updated" &&
  event.child.id === childId &&
  event.child.state === "stopped";

test("名前付き利用枠グループの上限は委譲された子だけを数え、空きのある候補へ回し、空くと待機した子を開始する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const cli = "antigravity-like";
    const pool = "Claude and GPT models";
    stage(
      "利用枠グループを持つ CLI を登録し、Claude と GPT の利用枠を 1 に保存する",
    );
    await registerUsageCli(
      client,
      dataRoot,
      cli,
      "Antigravity CLI",
      pooledUsage,
      { usageNamedGroupsOnly: true },
    );
    await client.request("cli.list", {});
    await events.waitFor(usageRead(cli));

    const claudeHigh = candidate("claude-high", cli, "claude-opus-5-5-high");
    const claudeMedium = candidate(
      "claude-medium",
      cli,
      "claude-opus-5-5-medium",
    );
    const claudeLow = candidate("claude-low", cli, "claude-opus-5-5-low");
    const gemini = candidate("gemini", cli, "gemini-4-neon-high");
    const { parent } = await startTeam(client, dataRoot, {
      parentCli: cli,
      parentModel: "claude-opus-5-5-high",
      limits: { [limitKey(cli, "usage", pool)]: "1" },
      roles: {
        Fallback: {
          candidates: [claudeHigh, claudeMedium, claudeLow, gemini],
        },
        Blocked: {
          candidates: [
            candidate("blocked-claude-high", cli, "claude-opus-5-5-high"),
            candidate("blocked-claude-medium", cli, "claude-opus-5-5-medium"),
            candidate("blocked-claude-low", cli, "claude-opus-5-5-low"),
          ],
        },
      },
    });

    stage(
      "親が同じ Claude のモデルで動いていても子を割り当て、2件目を空きのある Gemini へ回す",
    );
    const fallbackFirst = await delegate(parent, "fallback-1", "Fallback");
    assert.equal(fallbackFirst.data.waiting, undefined);
    assert.equal(
      (await childStarted(client, events, fallbackFirst.data.child)).model,
      "claude-opus-5-5-high",
    );
    const fallbackSecond = await delegate(parent, "fallback-2", "Fallback");
    assert.equal(fallbackSecond.data.waiting, undefined);
    assert.equal(
      (await childStarted(client, events, fallbackSecond.data.child)).model,
      "gemini-4-neon-high",
    );

    for (const [id, childId] of [
      ["stop-fallback-1", fallbackFirst.data.child],
      ["stop-fallback-2", fallbackSecond.data.child],
    ]) {
      await actorCommand(parent, id, ["stop", childId]);
      await events.waitFor(childStopped(childId));
    }

    stage(
      "空きのある候補が無い役割では利用枠の上限を理由に待機し、1件目を終えると2件目を開始する",
    );
    const blockedFirst = await delegate(parent, "blocked-1", "Blocked");
    assert.equal(blockedFirst.data.waiting, undefined);
    assert.equal(
      (await childStarted(client, events, blockedFirst.data.child)).model,
      "claude-opus-5-5-high",
    );
    const blockedSecond = await delegate(parent, "blocked-2", "Blocked");
    assert.equal(blockedSecond.data.waiting, "capacity");
    const waiting = await boardChild(
      client,
      dataRoot,
      blockedSecond.data.child,
    );
    assert.equal(waiting.state, "waiting");
    assert.equal(waiting.waiting, "capacity");
    assert.deepEqual(waiting.capacityReasons, [
      {
        scope: "usage",
        cli,
        cliName: "Antigravity CLI",
        name: pool,
        used: 1,
        limit: "1",
      },
    ]);

    await actorCommand(parent, "stop-blocked-1", [
      "stop",
      blockedFirst.data.child,
    ]);
    assert.equal(
      (await childStarted(client, events, blockedSecond.data.child)).model,
      "claude-opus-5-5-high",
    );
    const started = await boardChild(
      client,
      dataRoot,
      blockedSecond.data.child,
    );
    assert.equal(started.waiting, undefined);
    assert.equal(started.capacityReasons, undefined);
  }));

test("Host 再起動後は利用枠の取得に失敗してもキャッシュした名前付き枠を返し、同時実行上限を維持する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const cli = "antigravity-like";
    const pool = "Claude and GPT models";
    stage(
      "名前付き利用枠を取得した後、利用枠スクリプトを失敗させるように変えて Host を再起動する",
    );
    await registerUsageCli(
      client,
      dataRoot,
      cli,
      "Antigravity CLI",
      pooledUsage,
      { usageNamedGroupsOnly: true },
    );
    await client.request("cli.list", {});
    await events.waitFor(usageRead(cli));
    const parentCli = await registerScriptedCli(client, dataRoot, {
      id: "parent-cli",
      resumable: true,
    });
    const { terminalId } = await startTeam(client, dataRoot, {
      parentCli,
      limits: { [limitKey(cli, "usage", pool)]: "1" },
      roles: {
        Worker: {
          candidates: [
            candidate("claude-high", cli, "claude-opus-5-5-high"),
            candidate("claude-medium", cli, "claude-opus-5-5-medium"),
          ],
        },
      },
    });
    await writeFile(
      join(dataRoot, "iori-host", "cli-definitions", cli, "usage.mjs"),
      "process.exit(1);\n",
    );

    client = await restart();
    const restoredEvents = await client.events();
    await restoredEvents.waitFor((event) => event.type === "snapshot");
    const parent = await client.terminal(terminalId);
    stage(
      "取得に失敗した後も cli.list の usageSources はキャッシュした枠を返す",
    );
    let listed = await client.request("cli.list", {});
    let source = listed.usageSources?.find((entry) => entry.cli === cli);
    if (source?.pending) {
      await restoredEvents.waitFor(
        (event) =>
          event.type === "cli.usage" &&
          event.cliId === cli &&
          event.pending === false,
      );
      listed = await client.request("cli.list", {});
      source = listed.usageSources?.find((entry) => entry.cli === cli);
    }
    assert.equal(source?.pending, undefined);
    assert.equal(
      listed.clis.find((entry) => entry.id === cli)?.usage,
      undefined,
    );
    assert.deepEqual(source?.usagePools, expectedPools);

    stage("再起動後もキャッシュした枠の上限を理由に2件目を待機させる");
    const first = await delegate(parent, "after-restart-1", "Worker");
    assert.equal(first.data.waiting, undefined);
    await childStarted(client, restoredEvents, first.data.child);
    const second = await delegate(parent, "after-restart-2", "Worker");
    assert.equal(second.data.waiting, "capacity");
    const waiting = await boardChild(client, dataRoot, second.data.child);
    assert.equal(waiting.waiting, "capacity");
    assert.deepEqual(waiting.capacityReasons, [
      {
        scope: "usage",
        cli,
        cliName: "Antigravity CLI",
        name: pool,
        used: 1,
        limit: "1",
      },
    ]);
  }));

test("名前なし利用枠の上限はその枠を参照する別CLIの子と合算し、参照先CLIのCLI上限は別CLIの子を数えない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const source = "usage-a";
    const consumer = "usage-b";
    stage("名前なし利用枠を持つ CLI と、その枠を参照する別 CLI を登録する");
    await registerUsageCli(
      client,
      dataRoot,
      source,
      "Codex",
      fixedUsage([{ remaining: 80, minutes: 300 }]),
    );
    await registerScriptedCli(client, dataRoot, {
      id: consumer,
      resumable: true,
    });
    await saveDefinition(client, dataRoot, consumer, {
      name: "Pi",
      usageMappings: [
        {
          kind: "provider",
          name: "openai-codex",
          target: { cli: source },
        },
      ],
    });
    const parentCli = await registerScriptedCli(client, dataRoot, {
      id: "parent-cli",
      resumable: true,
    });
    await client.request("cli.list", {});
    await events.waitFor(usageRead(source));
    const { parent, team } = await startTeam(client, dataRoot, {
      parentCli,
      limits: { [limitKey(source, "usage", "")]: "2" },
      roles: {
        Codex: { candidates: [candidate("codex", source, "gpt-5.4")] },
        Pi: {
          candidates: [candidate("pi", consumer, "openai-codex/gpt-5.4")],
        },
      },
    });

    stage("参照先CLIの子1件と参照元CLIの子1件が動く状態で3件目を待機させる");
    const piChild = await delegate(parent, "pi-child", "Pi");
    assert.equal(piChild.data.waiting, undefined);
    assert.equal(
      (await childStarted(client, events, piChild.data.child)).model,
      "openai-codex/gpt-5.4",
    );
    const codexChild = await delegate(parent, "codex-child", "Codex");
    assert.equal(codexChild.data.waiting, undefined);
    assert.equal(
      (await childStarted(client, events, codexChild.data.child)).model,
      "gpt-5.4",
    );
    const third = await delegate(parent, "third", "Codex");
    assert.equal(third.data.waiting, "capacity");
    const blocked = await boardChild(client, dataRoot, third.data.child);
    assert.equal(blocked.waiting, "capacity");
    assert.deepEqual(blocked.capacityReasons, [
      {
        scope: "usage",
        cli: source,
        cliName: "Codex",
        name: "",
        used: 2,
        limit: "2",
      },
    ]);

    stage("参照先CLIのCLI上限を1にしても、動いている別CLIの子は数えない");
    await actorCommand(parent, "stop-third", ["stop", third.data.child]);
    await events.waitFor(childStopped(third.data.child));
    await actorCommand(parent, "stop-codex", ["stop", codexChild.data.child]);
    await events.waitFor(childStopped(codexChild.data.child));
    await client.request("teams.settings", {
      defaultTeam: team.id,
      limits: { [limitKey(source, "cli")]: "1" },
    });
    const codexAfter = await delegate(parent, "codex-after", "Codex");
    assert.equal(codexAfter.data.waiting, undefined);
    await childStarted(client, events, codexAfter.data.child);
    const cliBlocked = await delegate(parent, "codex-blocked", "Codex");
    assert.equal(cliBlocked.data.waiting, "capacity");
    const cliWaiting = await boardChild(
      client,
      dataRoot,
      cliBlocked.data.child,
    );
    assert.equal(cliWaiting.waiting, "capacity");
    assert.deepEqual(cliWaiting.capacityReasons, [
      {
        scope: "cli",
        cli: source,
        cliName: "Codex",
        used: 1,
        limit: "1",
      },
    ]);
  }));
