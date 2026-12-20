import assert from "node:assert/strict";
import test from "node:test";
import { limitKey } from "../../packages/protocol/src/index.ts";
import { automationDefinition } from "../../verification/host/automation-definition.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import { registerResponseCli } from "../../verification/host/response-definition.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";

const from = { cli: "claude", model: "sonnet" };
const to = { cli: "codex", model: "gpt-5" };
const sourceKey = limitKey(from.cli, "model", from.model);
const targetKey = limitKey(to.cli, "model", to.model);
const limitCopy = { ...to, limit: "2" };
const candidate = (id, model) => ({ id, ...model, tools: [], minimum: "" });

async function createTeam(client, name, parent, worker) {
  const { saved } = await client.request("teams.create", {
    definition: {
      name,
      description: "",
      instruction: "",
      parent: candidate("parent", parent),
      roles: [
        {
          id: "worker",
          name: "Worker",
          when: "",
          limit: "",
          reuse: false,
          split: false,
          instruction: "",
          request: "",
          report: "",
          candidates: {
            high: [],
            low: [],
            medium: [candidate("child", worker)],
          },
        },
      ],
    },
  });
  return saved;
}

function replaceTeam(team, target, replaceParent = true) {
  const definition = structuredClone(team);
  if (replaceParent) definition.parent = candidate(team.parent.id, target);
  const list = definition.roles[0].candidates.medium;
  list[0] = candidate(list[0].id, target);
  return {
    teamId: team.id,
    definition,
    baseVersion: team.version,
    replacedCount: replaceParent ? 2 : 1,
  };
}

async function prepare(client, dataRoot) {
  const first = await createTeam(client, "First", from, from);
  const second = await createTeam(client, "Second", from, from);
  await client.request("teams.hidden.set", { teamId: second.id, hidden: true });
  await client.request("teams.settings", {
    defaultTeam: first.id,
    limits: { [sourceKey]: "2" },
  });
  const { automation } = await client.request("automation.save", {
    definition: automationDefinition(from.cli, dataRoot, {
      target: { kind: "cli", candidate: candidate("run", from) },
      webhook: { scope: "local" },
      enabled: false,
    }),
  });
  return {
    first,
    second,
    automation,
    params: {
      from,
      to,
      limitCopy,
      teams: [replaceTeam(first, to), replaceTeam(second, to)],
      automations: [
        {
          id: automation.id,
          expectedCli: from.cli,
          expectedModel: from.model,
          candidate: candidate("run", to),
        },
      ],
    },
  };
}

test("非表示を含むチームと自動化のモデルを一括置換し、上限をコピーしてチームを履歴から復元できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { first, second, automation, params } = await prepare(
      client,
      dataRoot,
    );
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("置換と自動化の変更通知");
    const result = await client.request("teams.model.replace", {
      ...params,
      includeHistory: false,
    });
    assert.ok(!("conflicts" in result));
    await events.waitFor((event) => event.type === "automation.changed");
    const { teams, cliNames, limits, defaultTeam } =
      await client.request("teams.list");
    assert.equal(defaultTeam, first.id);
    assert.deepEqual(limits, { [sourceKey]: "2", [targetKey]: "2" });
    assert.deepEqual(result.settings, { defaultTeam, limits });
    assert.equal(result.teams.length, 2);
    assert.ok(result.teams.every((record) => !("history" in record)));
    for (const original of [first, second]) {
      const record = teams.find((item) => item.saved.id === original.id);
      const { saved, history } = record;
      assert.equal(record.hidden, original.id === second.id);
      assert.equal(saved.version, original.version + 1);
      assert.equal(saved.parent.model, to.model);
      assert.equal(saved.parent.cli, to.cli);
      assert.equal(saved.roles[0].candidates.medium[0].model, to.model);
      const entry = history.find((item) => item.team.version === saved.version);
      assert.deepEqual(entry.replacedModel, {
        from: { ...from, cliName: cliNames[from.cli] },
        to: { ...to, cliName: cliNames[to.cli] },
        count: 2,
      });
      assert.ok(entry.changes.some((item) => item.item === "Candidates"));
      assert.deepEqual(
        result.teams.find((item) => item.saved.id === saved.id).saved,
        saved,
      );
    }
    const updated = (await client.request("automation.list")).automations[0];
    assert.deepEqual(updated.target.candidate, {
      ...candidate("run", to),
      cliName: cliNames[to.cli],
    });
    assert.deepEqual(result.automations[0].target, updated.target);
    assert.equal(result.automations[0].webhookToken, undefined);
    assert.ok(
      automation.webhookToken &&
        updated.webhookToken === automation.webhookToken,
    );
    assert.equal(updated.instruction, automation.instruction);
    stage("元のチームのバージョンを復元する");
    const restored = await client.request("teams.restore", {
      teamId: first.id,
      version: first.version,
    });
    assert.deepEqual(restored.saved.parent, first.parent);
    assert.deepEqual(restored.saved.roles, first.roles);
  }));

test("一括置換前の自動化の下書きを保存してもモデルが元に戻らない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, params } = await prepare(client, dataRoot);
    const { id } = automation;
    const baseVersion = automation.version ?? 1;
    params.automations[0].expectedVersion = baseVersion;
    const replaced = await client.request("teams.model.replace", params);
    const result = await client.request("automation.save", {
      id,
      baseVersion,
      definition: { ...automation, instruction: "Run tests" },
    });
    const [saved] = (await client.request("automation.list")).automations;
    assert.equal(saved.target.candidate.model, to.model);
    assert.equal(saved.instruction, automation.instruction);
    assert.equal(automation.version, 1);
    assert.equal(replaced.automations[0].version, 2);
    assert.equal(saved.version, 2);
    assert.equal(result.conflict, "changed");
    assert.deepEqual(result.current, saved);

    const retry = await client.request("automation.save", {
      id,
      baseVersion,
      definition: saved,
    });
    assert.deepEqual(retry.automation, saved);
  }));

test("プレビュー後に自動化の許可ツールを変更したら一括置換でチーム・自動化・上限を上書きしない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { first, second, automation, params } = await prepare(
      client,
      dataRoot,
    );
    const { id, target } = automation;
    params.automations[0].expectedVersion = automation.version ?? 1;
    const { automation: edited } = await client.request("automation.save", {
      id,
      baseVersion: automation.version,
      definition: {
        ...automation,
        target: {
          ...target,
          candidate: { ...target.candidate, tools: ["Read"] },
        },
      },
    });
    const result = await client.request("teams.model.replace", params);
    const [saved] = (await client.request("automation.list")).automations;
    assert.deepEqual(saved.target.candidate.tools, ["Read"]);
    assert.equal(edited.version, 2);
    assert.deepEqual(saved, edited);
    assert.deepEqual(result, {
      conflicts: [
        { kind: "automation", automationId: id, conflict: "changed" },
      ],
    });
    for (const team of [first, second])
      assert.deepEqual(
        (await client.request("teams.read", { teamId: team.id })).saved,
        team,
      );
    assert.deepEqual((await client.request("teams.list")).limits, {
      [sourceKey]: "2",
    });
  }));

test("プレビューの後で設定された置換先の上限を上書きしない", (t) =>
  runHostTest(t, async ({ client }) => {
    const limits = { [sourceKey]: "2", [targetKey]: "7" };
    await client.request("teams.settings", { defaultTeam: "", limits });
    const result = await client.request("teams.model.replace", {
      from,
      to,
      teams: [],
      limitCopy,
    });
    assert.deepEqual(result, { teams: [], automations: [] });
    assert.deepEqual((await client.request("teams.list")).limits, limits);
  }));

test("チームのバージョンか自動化のモデルが変わっていれば、どのチーム・自動化・上限も保存しない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { first, second, automation, params } = await prepare(
      client,
      dataRoot,
    );
    const unchanged = async (expectedModel) => {
      assert.deepEqual(
        (await client.request("teams.read", { teamId: first.id })).saved,
        first,
      );
      assert.deepEqual((await client.request("teams.list")).limits, {
        [sourceKey]: "2",
      });
      const { automations } = await client.request("automation.list");
      assert.equal(automations[0].target.candidate.model, expectedModel);
    };
    stage("一方のチームが先に保存された");
    const current = await client.request("teams.save", {
      teamId: second.id,
      baseVersion: second.version,
      definition: { ...second, name: "Edited" },
    });
    assert.deepEqual(await client.request("teams.model.replace", params), {
      conflicts: [
        { kind: "team", teamId: second.id, conflict: "changed", current },
      ],
    });
    await unchanged(from.model);
    stage("チームの再読み込み後に自動化のモデルが変更された");
    params.teams[1] = replaceTeam(current.saved, to);
    await client.request("automation.save", {
      id: automation.id,
      definition: {
        ...automation,
        target: {
          kind: "cli",
          candidate: candidate("run", { ...from, model: "" }),
        },
      },
    });
    assert.deepEqual(await client.request("teams.model.replace", params), {
      conflicts: [
        {
          kind: "automation",
          automationId: automation.id,
          conflict: "changed",
        },
      ],
    });
    await unchanged("");
    assert.deepEqual(
      await client.request("teams.read", { teamId: second.id }),
      current,
    );
  }));

test("使える候補がなく待機している委譲はモデルの置換後に自動で開始する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const cli = await registerScriptedCli(client, dataRoot, { noReady: true });
    const available = {
      cli: await registerResponseCli(client, dataRoot),
      model: "",
    };
    const missing = { cli: "missing-worker", model: "" };
    const team = await createTeam(
      client,
      "Waiting",
      { cli, model: "" },
      missing,
    );
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const { terminal } = await client.request("team.launch", {
      teamId: team.id,
      cwd: dataRoot,
    });
    const parent = await client.terminal(terminal.id);
    await parent.output("INITIAL_REQUEST_RECEIVED:");
    const { data } = await actorCommand(parent, "first", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "medium",
      "--title",
      "Waiting",
      "--worktree",
      "parent",
      "--body",
      "AUTO_INTERRUPT",
    ]);
    assert.equal(data.waiting, "candidates");
    stage("新しい候補で待機中の子が起動する");
    const result = await client.request("teams.model.replace", {
      from: missing,
      to: available,
      teams: [replaceTeam(team, available, false)],
    });
    assert.ok(!("conflicts" in result));
    const { child } = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === data.child &&
        event.child.terminalId,
    );
    await (await client.terminal(child.terminalId)).output("RESPONSE_ACTIVE");
  }));
