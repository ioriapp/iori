import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { runHostTest } from "../../verification/host/process.mjs";
import { connectClient } from "../../verification/host/client.mjs";
import { registerScriptedCli } from "../../verification/host/scripted-definition.mjs";

test("テンプレートから選んだ親でチームを作る", (t) =>
  runHostTest(t, async ({ client }) => {
    const parent = {
      id: "selected-parent",
      cli: "codex",
      model: "gpt-6.1-sol",
      effort: "high",
      permission: "full-auto",
      sandbox: "workspace-write",
      tools: ["search"],
      minimum: "50",
    };
    const created = await client.request("teams.create", {
      template: "development",
      language: "ja",
      parent,
    });
    assert.notEqual(created.saved.parent.id, parent.id);
    const savedParent = { ...created.saved.parent };
    delete savedParent.cliName;
    assert.deepEqual(savedParent, {
      ...parent,
      id: created.saved.parent.id,
      minimum: "",
    });
  }));

test("履歴を省いて編集・復元したチームの履歴とメモを新旧のClientで読める", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    stage("チームの指示を編集し、応答と再送用の保存から履歴を省く");
    const created = await client.request("teams.create", {
      template: "development",
      language: "ja",
      includeHistory: false,
    });
    const light = { teamId: created.saved.id, includeHistory: false };
    const definition = structuredClone(created.saved);
    definition.roles[0].limit = "3";
    definition.instruction = "Updated instructions";
    const saved = await client.request("teams.save", { ...light, definition });
    assert.equal(saved.saved.roles[0].limit, "3");
    const memo = await client.request("teams.memo", {
      ...light,
      version: saved.saved.version,
      memo: "上限を調整",
    });
    assert.equal(memo.updatedHistory.memo, "上限を調整");
    const restored = await client.request("teams.restore", {
      ...light,
      version: created.saved.version,
    });
    const db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"), {
      readOnly: true,
    });
    try {
      const results = db
        .prepare(
          "SELECT result_json FROM operation_results WHERE json_extract(result_json, '$.saved.id') = ? ORDER BY rowid",
        )
        .all(light.teamId);
      assert.deepEqual(
        results.map(({ result_json }) => JSON.parse(result_json)),
        [created, saved, memo, restored],
      );
      for (const result of [created, saved, memo, restored])
        assert.ok(!("history" in result));
    } finally {
      db.close();
    }
    stage("再起動後も復元と変更履歴を読める");
    const restarted = await restart();
    const list = await restarted.request("teams.list", {
      includeHistory: false,
    });
    const team = list.teams.find((item) => item.saved.id === light.teamId);
    assert.ok(!("history" in team));
    assert.equal(team.saved.version, restored.saved.version);
    assert.equal(team.saved.instruction, created.saved.instruction);
    const versions = await restarted.request("teams.versions.list", {
      teamId: light.teamId,
    });
    assert.deepEqual(
      versions.entries.map((entry) => entry.version),
      [3, 2, 1],
    );
    assert.ok(versions.entries.every((entry) => !("team" in entry)));
    assert.equal(versions.entries[1].memo, "上限を調整");
    const detail = await restarted.request("teams.version.read", {
      teamId: light.teamId,
      version: 2,
    });
    assert.deepEqual(detail.entry.team, saved.saved);
    const read = await restarted.request("teams.read", {
      teamId: created.saved.id,
    });
    assert.equal(read.saved.roles[0].limit, created.saved.roles[0].limit);
    assert.equal(
      read.history.find((entry) => entry.team.version === saved.saved.version)
        ?.memo,
      "上限を調整",
    );
    assert.equal(
      read.history.find((entry) => entry.team.version === read.saved.version)
        ?.restoredFrom,
      created.saved.version,
    );
  }));

test("既定チームを隠すと既定が解除され、戻しても解除されたまま", (t) =>
  runHostTest(t, async ({ client, restart, stage }) => {
    stage("チームを既定にして隠す");
    const team = await client.request("teams.create", {
      template: "development",
      language: "ja",
    });
    await client.request("teams.settings", {
      defaultTeam: team.saved.id,
      limits: {},
    });
    await client.request("teams.hidden.set", {
      teamId: team.saved.id,
      hidden: true,
    });
    let list = await client.request("teams.list");
    assert.equal(list.defaultTeam, "");
    assert.equal(
      list.teams.find((item) => item.saved.id === team.saved.id).hidden,
      true,
    );
    await client.request("teams.hidden.set", {
      teamId: team.saved.id,
      hidden: false,
    });
    stage("再起動しても既定は解除されたままで版は増えない");
    const restarted = await restart();
    list = await restarted.request("teams.list");
    assert.equal(list.defaultTeam, "");
    assert.equal(
      list.teams.find((item) => item.saved.id === team.saved.id).saved.version,
      team.saved.version,
    );
    assert.equal(
      list.teams.find((item) => item.saved.id === team.saved.id).hidden,
      false,
    );
  }));

test("チーム一覧は開ける会話の数をチームごとに返す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const cli = await registerScriptedCli(client, dataRoot);
    const createTeam = async (name) =>
      (
        await client.request("teams.create", {
          definition: {
            name,
            description: "",
            instruction: "",
            parent: { id: "parent", cli, model: "", tools: [], minimum: "" },
            roles: [],
          },
        })
      ).saved.id;
    const firstTeam = await createTeam("First");
    const secondTeam = await createTeam("Second");
    const unusedTeam = await createTeam("Unused");
    const launchTeam = (teamId) =>
      client.request("team.launch", { teamId, cwd: dataRoot });
    const counts = async () => {
      const { teams } = await client.request("teams.list");
      return Object.fromEntries(
        teams.map(({ saved, conversationCount }) => [
          saved.id,
          conversationCount,
        ]),
      );
    };

    stage("同じフォルダーでチームごとに会話を開始する");
    const { terminal } = await launchTeam(firstTeam);
    await launchTeam(firstTeam);
    await launchTeam(secondTeam);
    await client.request("cli.launch", { cliId: cli, cwd: dataRoot });
    assert.deepEqual(await counts(), {
      [firstTeam]: 2,
      [secondTeam]: 1,
      [unusedTeam]: 0,
    });

    stage("閉じた会話は件数から除かれる");
    await client.request("terminal.close", {
      terminalId: terminal.id,
      confirm: true,
    });
    assert.deepEqual(await counts(), {
      [firstTeam]: 1,
      [secondTeam]: 1,
      [unusedTeam]: 0,
    });
  }));

test("CLIとモデルの上限設定をHost再起動後も保持する", (t) =>
  runHostTest(t, async ({ client, restart, stage }) => {
    stage("CLIとモデルの上限を保存する");
    const limits = {
      '["pi","cli",""]': "1",
      '["pi","model","openai/gpt-6-luna"]': "2",
    };
    await client.request("teams.settings", {
      defaultTeam: "",
      limits,
    });
    stage("Host再起動後に上限を読める");
    const restarted = await restart();
    const list = await restarted.request("teams.list");
    assert.deepEqual(list.limits, limits);
  }));

test("隠したCLIを候補に残してチームを保存し、変更点を履歴に記録する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("候補にCLIを持つチームを作ってそのCLIを隠す");
    const cliId = await registerScriptedCli(client, dataRoot);
    const team = await client.request("teams.create", {
      template: "development",
      language: "ja",
    });
    const definition = structuredClone(team.saved);
    const role = definition.roles[0];
    role.candidates.low = [
      {
        id: "candidate-hidden",
        cli: cliId,
        model: "sonnet",
        tools: [],
        minimum: "",
      },
    ];
    const withCandidate = await client.request("teams.save", {
      teamId: team.saved.id,
      definition,
    });
    await client.request("cli.hidden.set", { cliId, hidden: true });
    stage("上限だけを変更して保存し、候補と履歴を読む");
    const edited = structuredClone(withCandidate.saved);
    edited.roles[0].limit = "3";
    const saved = await client.request("teams.save", {
      teamId: team.saved.id,
      definition: edited,
    });
    await client.request("cli.hidden.set", { cliId, hidden: false });
    const read = await client.request("teams.read", { teamId: team.saved.id });
    assert.equal(read.saved.roles[0].candidates.low[0].cli, cliId);
    assert.equal(read.saved.version, saved.saved.version);
    assert.deepEqual(
      read.history.find((entry) => entry.team.version === saved.saved.version)
        .changes,
      [{ item: "Concurrency limit", name: role.name, action: "changed" }],
    );
  }));

test("チーム候補の優先順を保存し再起動後も保持する", (t) =>
  runHostTest(t, async ({ client, restart, stage }) => {
    stage("候補の優先順を設定する");
    const team = await client.request("teams.create", {
      template: "development",
      language: "ja",
    });
    const edited = structuredClone(team.saved);
    edited.roles[0].candidates.low = [
      { id: "first", cli: "claude", model: "sonnet", tools: [], minimum: "" },
      {
        id: "second",
        cli: "codex",
        model: "gpt-6.1-sol",
        tools: [],
        minimum: "",
      },
    ];
    await client.request("teams.save", {
      teamId: team.saved.id,
      definition: edited,
    });
    stage("再起動後の候補の順を読む");
    const restarted = await restart();
    const saved = await restarted.request("teams.read", {
      teamId: team.saved.id,
    });
    assert.deepEqual(
      saved.saved.roles[0].candidates.low.map(({ cli, model }) => ({
        cli,
        model,
      })),
      [
        { cli: "claude", model: "sonnet" },
        { cli: "codex", model: "gpt-6.1-sol" },
      ],
    );
  }));

test("別の端末の保存との競合を検出し、上書きの履歴を編集元との差で残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const other = await connectClient(dataRoot);
    try {
      const created = await client.request("teams.create", {
        template: "development",
        language: "ja",
      });
      const teamId = created.saved.id;
      const first = await client.request("teams.read", { teamId });
      const second = await other.request("teams.read", { teamId });
      const theirs = { ...first.saved, name: "別端末の名前" };
      const mine = { ...second.saved, description: "自分の説明" };
      stage("別端末が保存した後、古い編集を保存しようとする");
      const saved = await client.request("teams.save", {
        teamId,
        definition: theirs,
        baseVersion: first.saved.version,
      });
      const conflict = await other.request("teams.save", {
        teamId,
        definition: mine,
        baseVersion: second.saved.version,
      });
      assert.deepEqual(conflict, { conflict: "changed", current: saved });
      assert.deepEqual(await other.request("teams.read", { teamId }), saved);
      stage("上書き前にさらに保存されると再び競合する");
      const later = await client.request("teams.save", {
        teamId,
        definition: { ...theirs, instruction: "更新" },
        baseVersion: saved.saved.version,
      });
      const again = await other.request("teams.save", {
        teamId,
        definition: mine,
        baseVersion: conflict.current.saved.version,
        editedFrom: second.saved.version,
      });
      assert.deepEqual(again, { conflict: "changed", current: later });
      stage("現在のバージョンで再送すると編集元との差を履歴に残す");
      const overwritten = await other.request("teams.save", {
        teamId,
        definition: mine,
        baseVersion: again.current.saved.version,
        editedFrom: second.saved.version,
      });
      assert.equal(overwritten.saved.description, "自分の説明");
      const entry = overwritten.history.find(
        (item) => item.team.version === overwritten.saved.version,
      );
      assert.equal(entry.overwrote, later.saved.version);
      assert.deepEqual(entry.changes, [
        { item: "Description", action: "changed" },
      ]);
      stage(
        "存在しない編集元は直前との差として記録し、不正なバージョンは拒否する",
      );
      const fallback = await client.request("teams.save", {
        teamId,
        definition: theirs,
        baseVersion: overwritten.saved.version,
        editedFrom: 999,
      });
      const fallbackEntry = fallback.history.find(
        (item) => item.team.version === fallback.saved.version,
      );
      assert.equal(fallbackEntry.overwrote, overwritten.saved.version);
      assert.deepEqual(fallbackEntry.changes, [
        { item: "Name", action: "changed" },
        { item: "Description", action: "changed" },
      ]);
      for (const field of ["baseVersion", "editedFrom"]) {
        await assert.rejects(
          client.request("teams.save", {
            teamId,
            definition: mine,
            [field]: 0,
          }),
          /invalid_request/,
        );
      }
      stage("古いClientは従来どおり保存できる");
      const legacy = await client.request("teams.save", {
        teamId,
        definition: theirs,
      });
      assert.equal(legacy.saved.name, "別端末の名前");
      await client.request("teams.delete", { teamId });
      assert.deepEqual(
        await other.request("teams.save", {
          teamId,
          definition: mine,
          baseVersion: legacy.saved.version,
        }),
        { conflict: "deleted" },
      );
      await assert.rejects(
        client.request("teams.save", { teamId, definition: mine }),
        /invalid_request/,
      );
    } finally {
      await other.close();
    }
  }));

test("enabled を保存していない状態や enabled: false の保存データでもチームを起動できる", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    stage("teams.settings を保存していない Host でチームを起動する");
    const cliId = await registerScriptedCli(client, dataRoot);
    const created = await client.request("teams.create", {
      template: "development",
      language: "ja",
      parent: {
        id: "parent",
        cli: cliId,
        model: "",
        tools: [],
        minimum: "",
      },
    });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const firstLaunch = await client.request("team.launch", {
      teamId: created.saved.id,
      cwd: dataRoot,
    });
    const firstTerminal = await client.terminal(firstLaunch.terminal.id);
    await firstTerminal.output("ACTOR_READY");

    stage(
      "前のバージョンの enabled: false を含む team_settings を読み捨てて起動できる",
    );
    const limits = { '["pi","cli",""]': "2" };
    const db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
    try {
      db.prepare(
        "INSERT OR REPLACE INTO team_settings(singleton, value_json) VALUES (1, ?)",
      ).run(
        JSON.stringify({
          enabled: false,
          defaultTeam: created.saved.id,
          limits,
        }),
      );
    } finally {
      db.close();
    }
    const restarted = await restart();
    const list = await restarted.request("teams.list");
    assert.equal("enabled" in list, false);
    assert.equal(list.defaultTeam, created.saved.id);
    assert.deepEqual(list.limits, limits);
    const restartedEvents = await restarted.events();
    await restartedEvents.waitFor((event) => event.type === "snapshot");
    const secondLaunch = await restarted.request("team.launch", {
      teamId: created.saved.id,
      cwd: dataRoot,
    });
    const secondTerminal = await restarted.terminal(secondLaunch.terminal.id);
    await secondTerminal.output("ACTOR_READY");
  }));

test("別端末の既定チームと他のCLIの上限を保って個別に更新・解除できる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const other = await connectClient(dataRoot);
    try {
      const { saved } = await client.request("teams.create", {
        template: "development",
        language: "ja",
      });
      const pi = '["pi","cli",""]';
      const codex = '["codex","cli",""]';
      await client.request("teams.settings", {
        defaultTeam: saved.id,
        limits: { [pi]: "2" },
      });
      assert.deepEqual(
        await other.request("teams.settings", {
          patch: { limits: { [codex]: "3" } },
        }),
        { defaultTeam: saved.id, limits: { [pi]: "2", [codex]: "3" } },
      );
      await client.request("teams.settings", { patch: { defaultTeam: "" } });
      await other.request("teams.settings", {
        patch: { limits: { [pi]: null } },
      });
      const list = await client.request("teams.list");
      assert.equal(list.defaultTeam, "");
      assert.deepEqual(list.limits, { [codex]: "3" });
    } finally {
      await other.close();
    }
  }));

test("同名のチームは区別でき、同じチームの役割名は重複できない", (t) =>
  runHostTest(t, async ({ client }) => {
    const create = () =>
      client.request("teams.create", {
        template: "development",
        language: "en",
      });
    const { saved } = await create();
    const other = await create();
    assert.notEqual(other.saved.name, saved.name);
    saved.roles[1].name = saved.roles[0].name;
    await assert.rejects(
      client.request("teams.save", { teamId: saved.id, definition: saved }),
    );
  }));
