import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import test from "node:test";
import { join } from "node:path";
import { writeFakeCli } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import { registerResponseCli } from "../../verification/host/response-definition.mjs";

async function setup(client, dataRoot) {
  const parentCli = await registerScriptedCli(client, dataRoot, {
    noReady: true,
  });
  const workerCli = await registerResponseCli(client, dataRoot);
  const candidate = (id, cli) => ({
    id,
    cli,
    model: "",
    tools: [],
    minimum: "",
  });
  const definition = {
    name: "Candidates",
    description: "",
    instruction: "",
    parent: candidate("parent", parentCli),
    roles: [
      {
        id: "worker",
        name: "Worker",
        when: "",
        limit: "1",
        reuse: false,
        split: false,
        instruction: "",
        request: "",
        report: "",
        candidates: {
          high: [],
          low: [],
          medium: [candidate("missing", "absent-notification-cli")],
        },
      },
    ],
  };
  const team = await client.request("teams.create", { definition });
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
  await parent.output("NO_READY_SCREEN");
  await parent.output("INITIAL_REQUEST_RECEIVED:");
  return {
    parent,
    events,
    teamId: team.saved.id,
    definition: team.saved,
    worker: candidate("worker", workerCli),
  };
}

const notice =
  "No available candidate for this delegation. Edit the team, then run iori tasks.";

const delegate = (parent, id, title, extra = []) =>
  actorCommand(parent, id, [
    "delegate",
    "--role",
    "Worker",
    "--difficulty",
    "low",
    "--title",
    title,
    "--worktree",
    "parent",
    "--body",
    "AUTO_INTERRUPT",
    ...extra,
  ]);

async function startFirst(client, context) {
  const first = await delegate(context.parent, "first", "First");
  assert.equal(first.data.waiting, "candidates");
  await actorCommand(context.parent, "initial-barrier", ["tasks"]);
  const output = await context.parent.output("ACTOR_RESULT:initial-barrier:");
  assert.doesNotMatch(output, /No available candidate for this delegation/u);
  const active = structuredClone(context.definition);
  active.roles[0].candidates.medium = [context.worker];
  await client.request("teams.save", {
    teamId: context.teamId,
    definition: active,
  });
  const started = await context.events.waitFor(
    (event) =>
      event.type === "teams.child.updated" &&
      event.child.id === first.data.child &&
      event.child.terminalId,
  );
  const child = await client.terminal(started.child.terminalId);
  await child.output("RESPONSE_ACTIVE");
  return first;
}

test("--skip-candidate は既に割り当てた候補を飛ばし直前の子の記録を変えない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("2つの候補を追加する");
    const context = await setup(client, dataRoot);
    const firstCandidate = {
      ...context.worker,
      id: "worker-1",
      model: "model-a",
    };
    const secondCandidate = {
      ...context.worker,
      id: "worker-2",
      model: "model-b",
    };
    const active = structuredClone(context.definition);
    active.roles[0].candidates.medium = [firstCandidate, secondCandidate];
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: active,
    });
    const assigned = async (childId) => {
      const records = await client.request("teams.records", {});
      return records.tasks
        .flatMap((task) => task.agents)
        .find((agent) => agent.id === childId)?.candidate?.id;
    };
    const childRecord = async (childId) => {
      const result = await client.request("teams.children", {});
      return result.children.find((entry) => entry.id === childId);
    };
    const start = async (childId) => {
      const started = await context.events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === childId &&
          event.child.terminalId,
      );
      await (
        await client.terminal(started.child.terminalId)
      ).output("RESPONSE_ACTIVE");
    };
    const stop = async (id, childId) => {
      await actorCommand(context.parent, id, ["stop", childId]);
      assert.equal((await childRecord(childId)).state, "stopped");
    };
    const continuation = (id, task, extra = []) =>
      actorCommand(context.parent, id, [
        "delegate",
        "--role",
        "Worker",
        "--difficulty",
        "low",
        "--title",
        "Continued",
        "--worktree",
        "parent",
        "--body",
        "AUTO_INTERRUPT",
        "--continue",
        task,
        ...extra,
      ]);

    stage("通常の --continue は停止した子の候補を再選する");
    const normalFirst = await delegate(
      context.parent,
      "normal-first",
      "Normal first",
    );
    assert.equal(normalFirst.data.waiting, undefined);
    await start(normalFirst.data.child);
    assert.equal(await assigned(normalFirst.data.child), "worker-1");
    await stop("normal-stop", normalFirst.data.child);
    const normalNext = await continuation("normal-next", normalFirst.data.task);
    assert.equal(normalNext.data.waiting, undefined);
    await start(normalNext.data.child);
    assert.equal(await assigned(normalNext.data.child), "worker-1");
    await stop("normal-stop-2", normalNext.data.child);

    stage("--skip-candidate は停止した子の候補を飛ばして次の候補を割り当てる");
    const skipFirst = await delegate(
      context.parent,
      "skip-first",
      "Skip first",
    );
    assert.equal(skipFirst.data.waiting, undefined);
    await start(skipFirst.data.child);
    assert.equal(await assigned(skipFirst.data.child), "worker-1");
    await stop("skip-stop", skipFirst.data.child);
    const skipNext = await continuation("skip-next", skipFirst.data.task, [
      "--skip-candidate",
    ]);
    assert.equal(skipNext.data.waiting, undefined);
    await start(skipNext.data.child);
    assert.equal(await assigned(skipNext.data.child), "worker-2");
    const previous = await childRecord(skipFirst.data.child);
    assert.equal(previous.state, "stopped");
    assert.equal(previous.decision, undefined);

    stage("全候補が割り当て済みなら --skip-candidate は候補待ちになる");
    await stop("skip-stop-2", skipNext.data.child);
    const exhausted = await continuation(
      "skip-exhausted",
      skipFirst.data.task,
      ["--skip-candidate"],
    );
    assert.equal(exhausted.data.waiting, "candidates");
  }));

test("同じ候補の速度を変更して再委譲すると、子は各回の速度で起動し記録される", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    await writeFakeCli(
      join(dataRoot, "bin"),
      "codex",
      `const args = process.argv.slice(2);
if (args.includes("--version")) console.log("codex-cli 0.162.1");
else if (process.stdin.isTTY && !args.includes("app-server")) {
  const overrides = args.filter((arg, i) => args[i - 1] === "-c" && arg.startsWith("service_tier="));
  console.log("CODEX_SPEED:" + JSON.stringify(overrides));
  process.stdin.resume();
}`,
    );
    const context = await setup(client, dataRoot);
    await client.request("cli.arguments.set", {
      cliId: "codex",
      arguments: "-c service_tier=default",
    });
    const saveSpeed = async (serviceTier) => {
      const definition = structuredClone(context.definition);
      definition.roles[0].candidates.medium = [
        { ...context.worker, cli: "codex", model: "gpt-5", serviceTier },
      ];
      await client.request("teams.save", {
        teamId: context.teamId,
        definition,
      });
      const { saved } = await client.request("teams.read", {
        teamId: context.teamId,
      });
      assert.equal(
        saved.roles[0].candidates.medium[0].serviceTier,
        serviceTier,
      );
    };
    const checkLaunch = async ({ child, waiting }, speed) => {
      assert.equal(waiting, undefined);
      const started = await context.events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === child &&
          event.child.terminalId,
      );
      const terminal = await client.terminal(started.child.terminalId);
      const line = /CODEX_SPEED:(\[[^\r\n]*\])\r?\n/u;
      const output = await terminal.output(line);
      assert.deepEqual(JSON.parse(output.match(line)[1]), [
        `service_tier="${speed}"`,
      ]);
    };

    stage("Fast で起動し、共通の起動時の引数より候補の設定を優先する");
    await saveSpeed("priority");
    const first = await delegate(context.parent, "first", "First");
    await checkLaunch(first.data, "priority");
    await actorCommand(context.parent, "stop", ["stop", first.data.child]);

    stage("同じ候補を Standard に変えて同じタスクに割り当てる");
    await saveSpeed("default");
    const next = await delegate(context.parent, "continue", "Continue", [
      "--continue",
      first.data.task,
      "--skip-candidate",
    ]);
    await checkLaunch(next.data, "default");
    const records = await client.request("teams.records", {});
    const task = records.tasks.find((item) => item.id === first.data.task);
    for (const [child, speed] of [
      [first.data.child, "priority"],
      [next.data.child, "default"],
    ]) {
      const candidate = task.agents.find(
        (agent) => agent.id === child,
      )?.candidate;
      assert.equal(candidate?.id, context.worker.id);
      assert.equal(candidate.serviceTier, speed);
    }
  }));

test("停止した子の再開には元の候補と現在の役割の同時実行上限を使う", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot);
    context.definition.roles[0].reuse = true;
    const first = await startFirst(client, context);
    await actorCommand(context.parent, "stop", ["stop", first.data.child]);
    const second = await delegate(context.parent, "second", "Second");
    await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === second.data.child &&
        event.child.state === "running",
    );
    stage("上限を 2 に増やし、候補を入れ替えてから最初の子を再開する");
    context.definition.roles[0].limit = "2";
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: context.definition,
    });
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    const resumed = await actorCommand(context.parent, "resume", [
      "send",
      first.data.child,
      "--kind",
      "request",
      "--body",
      "Continue.",
    ]);
    assert.notEqual(resumed.data.state, "waiting");
    assert.equal(resumed.data.waiting, undefined);
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === first.data.child &&
        event.child.state === "running",
    );
  }));

test("上限待ちが候補なしに変わると親へ知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("最初の候補なしを返答し、候補を追加して子を起動する");
    const context = await setup(client, dataRoot);
    await startFirst(client, context);
    stage("上限待ちを作り、使える候補をなくす");
    const second = await delegate(context.parent, "second", "Second");
    assert.equal(second.data.waiting, "capacity");
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: context.definition,
    });
    await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === second.data.child &&
        event.child.waiting === "candidates",
    );
    await context.parent.output(notice);
    await actorCommand(context.parent, "later-barrier", ["tasks"]);
    const output = await context.parent.output("ACTOR_RESULT:later-barrier:");
    assert.equal(output.split(notice).length - 1, 1);
  }));

test("再利用しない子を作り直して候補なしになれば親へ知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("候補を追加して最初の子を起動する");
    const context = await setup(client, dataRoot);
    const first = await startFirst(client, context);
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: context.definition,
    });
    stage("再利用しない子へ依頼を送り、作り直した子の候補なしを受け取る");
    await actorCommand(context.parent, "replace", [
      "send",
      first.data.child,
      "--kind",
      "request",
      "--body",
      "Check again.",
    ]);
    await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id !== first.data.child &&
        event.child.waiting === "candidates",
    );
    await context.parent.output(notice);
    await actorCommand(context.parent, "barrier", ["tasks"]);
    const output = await context.parent.output("ACTOR_RESULT:barrier:");
    assert.equal(output.split(notice).length - 1, 1);
  }));

test("HostとTerminalデーモンの再起動で未起動の委譲は再起動による停止になる", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    stage("使える候補がない子を委譲する");
    const context = await setup(client, dataRoot);
    const waiting = await delegate(context.parent, "waiting", "Waiting");
    assert.equal(waiting.data.waiting, "candidates");
    stage("検証専用のTerminalデーモンとHostを再起動する");
    const { stopTerminalDaemon } =
      await import("../../verification/terminal/daemon-process.mjs");
    const { join } = await import("node:path");
    const reconnected = await restart({
      whileStopped: () => stopTerminalDaemon(join(dataRoot, "iori-host")),
    });
    stage("保存された子の停止理由を取得する");
    const result = await reconnected.request("teams.children", {});
    const child = result.children.find(
      (entry) => entry.id === waiting.data.child,
    );
    assert.equal(child.state, "stopped");
    assert.equal(child.stoppedBy, "host_restart");
  }));

test("OpenCode 2の候補のEffortを子の起動設定へ渡す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("台本のOpenCode 2と候補を用意する");
    await writeFakeCli(
      join(dataRoot, "bin"),
      "opencode",
      'if (process.argv.includes("--version")) console.log("opencode v2.2.6"); else { console.log("OPENCODE_CONFIG:" + process.env.OPENCODE_CONFIG_CONTENT); process.stdin.resume(); }\n',
    );
    const context = await setup(client, dataRoot);
    const active = structuredClone(context.definition);
    active.roles[0].instruction = "Review the change.";
    active.roles[0].candidates.medium = [
      {
        ...context.worker,
        cli: "opencode",
        model: "openai/gpt-5.2",
        effort: "low",
      },
    ];
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: active,
    });
    stage("委譲した子に指定したモデルとEffortが届く");
    const result = await delegate(context.parent, "opencode", "OpenCode");
    const started = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === result.data.child &&
        event.child.terminalId,
    );
    const child = await client.terminal(started.child.terminalId);
    const { output } = await child.waitFor(({ output }) =>
      /OPENCODE_CONFIG:(\{[^\r\n]+\})/u.test(output),
    );
    const config = JSON.parse(
      output.match(/OPENCODE_CONFIG:(\{[^\r\n]+\})/u)[1],
    );
    assert.equal(config.model, "openai/gpt-5.2#low");
    assert.equal(config.instructions.length, 2);
    const instructions = await Promise.all(
      config.instructions.map((file) => readFile(file, "utf8")),
    );
    assert.ok(
      instructions.some((text) => text.includes(active.roles[0].instruction)),
    );
    const { folder } = await client.request("folders.open", { path: dataRoot });
    assert.ok(
      instructions.some((text) =>
        text.includes(`allocated ports ${folder.port}-${folder.port + 9} via`),
      ),
    );
  }));

test("候補が空なら親のCLIとモデルで子を起動し記録する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    await writeFakeCli(
      join(dataRoot, "bin"),
      "opencode",
      'if (process.argv.includes("--version")) console.log("opencode v2.2.6"); else { console.log("OPENCODE_CONFIG:" + process.env.OPENCODE_CONFIG_CONTENT); process.stdin.resume(); }\n',
    );
    const context = await setup(client, dataRoot);
    const definition = structuredClone(context.definition);
    definition.parent = {
      ...definition.parent,
      cli: "opencode",
      model: "openai/gpt-5.2",
      effort: "low",
      minimum: "100",
    };
    definition.roles[0].candidates.medium = [];
    await client.request("teams.save", { teamId: context.teamId, definition });
    stage("候補が空の役割へ委譲する");
    const result = await delegate(context.parent, "inherit", "Inherited");
    assert.notEqual(result.data.waiting, "candidates");
    const started = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === result.data.child &&
        event.child.terminalId,
    );
    const child = await client.terminal(started.child.terminalId);
    const { output } = await child.waitFor(({ output }) =>
      /OPENCODE_CONFIG:(\{[^\r\n]+\})/u.test(output),
    );
    const config = JSON.parse(
      output.match(/OPENCODE_CONFIG:(\{[^\r\n]+\})/u)[1],
    );
    assert.equal(config.model, "openai/gpt-5.2#low");
    const records = await client.request("teams.records", {});
    const agent = records.tasks
      .flatMap((task) => task.agents)
      .find((entry) => entry.id === result.data.child);
    assert.equal(agent.candidate.cli, "opencode");
    assert.equal(agent.candidate.model, "openai/gpt-5.2");
  }));

test("候補と親が未設定なら待機して親へ一度知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const context = await setup(client, dataRoot);
    await startFirst(client, context);
    const second = await delegate(context.parent, "empty-parent", "Waiting");
    assert.equal(second.data.waiting, "capacity");
    const definition = structuredClone(context.definition);
    definition.parent.cli = "";
    definition.roles[0].candidates.medium = [];
    await client.request("teams.save", { teamId: context.teamId, definition });
    await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === second.data.child &&
        event.child.waiting === "candidates",
    );
    const tasks = await actorCommand(context.parent, "empty-tasks", ["tasks"]);
    assert.deepEqual(
      tasks.data.children.find((entry) => entry.child === second.data.child)
        .waitingReasons,
      [{ reason: "no_candidates" }],
    );
    await context.parent.output(notice);
    await actorCommand(context.parent, "empty-barrier", ["tasks"]);
    const output = await context.parent.output("ACTOR_RESULT:empty-barrier:");
    assert.equal(output.split(notice).length - 1, 1);
  }));

test("7dを選んだ候補は7dの残量で割り当てる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot);
    const cliId = context.worker.cli;
    const folder = join(dataRoot, "iori-host", "cli-definitions", cliId);
    const definition = JSON.parse(
      await readFile(join(folder, "definition.json"), "utf8"),
    );
    const usageFile = join(folder, "usage.json");
    const writeUsage = (shortRemaining, longRemaining) =>
      writeFile(
        usageFile,
        JSON.stringify({
          windows: [
            { minutes: 300, remaining: shortRemaining },
            { minutes: 10080, remaining: longRemaining },
          ],
        }),
      );
    await writeUsage(20, 80);
    await writeFile(
      join(folder, "usage.mjs"),
      'import { readFile } from "node:fs/promises";\nconsole.log(await readFile(new URL("./usage.json", import.meta.url), "utf8"));\n',
    );
    await client.request("cli.definition.save", {
      cliId,
      definition: JSON.stringify({
        ...definition,
        usage: { script: "usage.mjs" },
      }),
    });
    const active = structuredClone(context.definition);
    active.roles[0].limit = "";
    active.roles[0].candidates.medium = [
      { ...context.worker, minimum: "50", minimumWindow: { minutes: 10080 } },
    ];
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: active,
    });

    const waitFor7d = (remaining) =>
      context.events.waitFor(
        (event) =>
          event.type === "cli.usage" &&
          event.cliId === cliId &&
          event.usage?.windows.some(
            (window) =>
              window.minutes === 10080 && window.remaining === remaining,
          ),
      );
    stage("5hが下限未満でも7dが下限以上なら子を起動する");
    await client.request("cli.list", {});
    await waitFor7d(80);
    const first = await delegate(context.parent, "available-7d", "Available");
    assert.equal(first.data.waiting, undefined);
    const started = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === first.data.child &&
        event.child.terminalId,
    );
    await (
      await client.terminal(started.child.terminalId)
    ).output("RESPONSE_ACTIVE");

    stage("5hが下限以上でも7dが下限未満なら委譲を待機させる");
    await writeUsage(80, 20);
    await client.request("cli.usage.refresh", { cliId });
    await waitFor7d(20);
    const second = await delegate(context.parent, "depleted-7d", "Depleted");
    assert.equal(second.data.waiting, "candidates");
  }));

test("消費ペースを超えた候補を後回しにし、全候補が超えても優先順で割り当てる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot);
    const cliId = context.worker.cli;
    const folder = join(dataRoot, "iori-host", "cli-definitions", cliId);
    const definition = JSON.parse(
      await readFile(join(folder, "definition.json"), "utf8"),
    );
    const now = Date.now();
    await writeFile(
      join(folder, "usage.json"),
      JSON.stringify({
        windows: [
          { minutes: 300, remaining: 0, resetsAt: now + 60 * 60_000 },
          {
            minutes: 10080,
            remaining: 30,
            resetsAt: now + 5040 * 60_000,
            name: "pace-a",
            modelPatterns: ["model-a*"],
          },
          {
            minutes: 10080,
            remaining: 80,
            resetsAt: now + 5040 * 60_000,
            name: "pace-b",
            modelPatterns: ["model-b*"],
          },
        ],
      }),
    );
    await writeFile(
      join(folder, "usage.mjs"),
      'import { readFile } from "node:fs/promises";\nconsole.log(await readFile(new URL("./usage.json", import.meta.url), "utf8"));\n',
    );
    await client.request("cli.definition.save", {
      cliId,
      definition: JSON.stringify({
        ...definition,
        usage: { script: "usage.mjs" },
      }),
    });
    const candidate = (id, model, paceWindows) => ({
      ...context.worker,
      id,
      model,
      paceMargin: "10",
      paceWindows,
    });
    const active = structuredClone(context.definition);
    active.roles[0].limit = "";
    active.roles[0].candidates.medium = [
      candidate("paced", "model-a", [{ minutes: 10080, name: "pace-a" }]),
      candidate("roomy", "model-b", [{ minutes: 10080, name: "pace-b" }]),
    ];
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: active,
    });
    const assigned = async (childId) => {
      const records = await client.request("teams.records", {});
      return records.tasks
        .flatMap((task) => task.agents)
        .find((agent) => agent.id === childId)?.candidate?.id;
    };

    stage("7dでペースを超えた候補より余裕のある候補を割り当てる");
    await client.request("cli.list", {});
    await context.events.waitFor(
      (event) =>
        event.type === "cli.usage" &&
        event.cliId === cliId &&
        event.usage?.windows.some(
          (window) => window.name === "pace-a" && window.remaining === 30,
        ),
    );
    const first = await delegate(context.parent, "paced", "Paced");
    assert.equal(first.data.waiting, undefined);
    const started = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === first.data.child &&
        event.child.terminalId,
    );
    await (
      await client.terminal(started.child.terminalId)
    ).output("RESPONSE_ACTIVE");
    assert.equal(await assigned(first.data.child), "roomy");

    stage("全候補がペース超過なら待たずに優先順1番目を割り当てる");
    const allOver = structuredClone(active);
    allOver.roles[0].candidates.medium[1].paceWindows = [{ minutes: 300 }];
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: allOver,
    });
    const second = await delegate(context.parent, "all-over", "All over");
    assert.equal(second.data.waiting, undefined);
    const restarted = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === second.data.child &&
        event.child.terminalId,
    );
    await (
      await client.terminal(restarted.child.terminalId)
    ).output("RESPONSE_ACTIVE");
    assert.equal(await assigned(second.data.child), "paced");
  }));

test("ユーザー定義 CLI の速度候補を取得し、子の起動時に共通の速度指定を置き換える", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot);
    const priority = [{ id: "priority", name: "priority" }];
    for (const model of ["", "openai-codex/gpt"]) {
      stage(model ? "プロバイダーを限定した CLI" : "モデル一覧のない CLI");
      const cliId = model ? "provider-speed" : "global-speed";
      await writeFakeCli(
        join(dataRoot, "bin"),
        cliId,
        'console.log("SPEED_ARGS:" + JSON.stringify(process.argv.slice(2))); process.stdin.resume();',
      );
      await client.request("cli.definition.save", {
        definition: JSON.stringify({
          schema: 1,
          id: cliId,
          name: cliId,
          command: cliId,
          models: model
            ? { candidates: [model, "anthropic/sonnet"] }
            : undefined,
          launch: {
            model: ["--model", "{model}"],
            serviceTiers: { priority: ["--service-tier", "priority"] },
            serviceTierProviders: model ? ["openai-codex"] : undefined,
            managedArguments: [{ names: ["--service-tier"] }],
          },
        }),
      });
      const catalog = await client.request("cli.models", { cliId });
      assert.deepEqual(
        catalog,
        model
          ? {
              models: [
                { name: model, efforts: [], serviceTiers: priority },
                { name: "anthropic/sonnet", efforts: [] },
              ],
              permissions: [],
            }
          : { models: [], permissions: [], serviceTiers: priority },
      );
      await client.request("cli.arguments.set", {
        cliId,
        arguments: "--service-tier=flex --service-tier auto",
      });
      context.definition.roles[0].candidates.medium = [
        { ...context.worker, cli: cliId, model, serviceTier: "priority" },
      ];
      await client.request("teams.save", {
        teamId: context.teamId,
        definition: context.definition,
      });
      const { data } = await delegate(context.parent, cliId, cliId);
      const started = await context.events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === data.child &&
          event.child.terminalId,
      );
      const child = await client.terminal(started.child.terminalId);
      const line = /SPEED_ARGS:(\[[^\r\n]*\])\r?\n/u;
      const output = await child.output(line);
      assert.deepEqual(JSON.parse(output.match(line)[1]), [
        ...(model ? ["--model", model] : []),
        "--service-tier",
        "priority",
      ]);
      await actorCommand(context.parent, "stop-" + cliId, ["stop", data.child]);
    }
  }));

test("ユーザー定義 CLI の設定を取得し、子の起動引数の重複を除いて記録に残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const context = await setup(client, dataRoot);
    const cliId = "custom-search";
    await writeFakeCli(
      join(dataRoot, "bin"),
      cliId,
      'console.log("SEARCH_ARGS:" + JSON.stringify(process.argv.slice(2))); process.stdin.resume();',
    );
    stage("CLI の定義から検索の選択肢を取得する");
    await client.request("cli.definition.save", {
      definition: JSON.stringify({
        schema: 1,
        id: cliId,
        name: cliId,
        command: cliId,
        launch: {
          options: {
            webSearch: {
              label: "Web search",
              values: {
                disabled: { label: "Disabled", args: ["--search", "off"] },
              },
            },
          },
          managedArguments: [{ names: ["--search"] }],
        },
      }),
    });
    const { options } = await client.request("cli.models", { cliId });
    assert.deepEqual(options, [
      {
        key: "webSearch",
        label: "Web search",
        values: [{ id: "disabled", label: "Disabled" }],
      },
    ]);
    await client.request("cli.arguments.set", {
      cliId,
      arguments: "--search=live --search cached",
    });
    const selection = { [options[0].key]: options[0].values[0].id };
    context.definition.roles[0].candidates.medium = [
      { ...context.worker, cli: cliId, options: selection },
    ];
    await client.request("teams.save", {
      teamId: context.teamId,
      definition: context.definition,
    });
    stage("指定した検索の設定で起動し、割り当て時の値を記録する");
    const { data } = await delegate(context.parent, cliId, cliId);
    const started = await context.events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === data.child &&
        event.child.terminalId,
    );
    const child = await client.terminal(started.child.terminalId);
    const line = /SEARCH_ARGS:(\[[^\r\n]*\])\r?\n/u;
    const output = await child.output(line);
    assert.deepEqual(JSON.parse(output.match(line)[1]), ["--search", "off"]);
    const records = await client.request("teams.records", {});
    const task = records.tasks.find((item) => item.id === data.task);
    assert.deepEqual(
      task.agents.find((agent) => agent.id === data.child).candidate.options,
      selection,
    );
  }));
