import assert from "node:assert/strict";
import { watch } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { connectClient } from "../../verification/host/client.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import { registerResponseCli } from "../../verification/host/response-definition.mjs";

async function responseTurn(child, turn) {
  const output = await child.output(`RESPONSE_TURN_DONE:${turn}`);
  for (const match of output.matchAll(/RESPONSE_COMMAND:([^\r\n]+)/gu)) {
    const result = JSON.parse(match[1]);
    assert.equal(result.ok, true, JSON.stringify(result));
  }
  return output;
}

async function launchChild(
  client,
  dataRoot,
  body = "Do the work.",
  { muse = false, tokensScript, waiting = false } = {},
) {
  const parentCli = await registerScriptedCli(client, dataRoot, {
    noReady: !waiting,
    waiting,
  });
  const cli =
    muse || tokensScript
      ? await registerScriptedCli(client, dataRoot, {
          id: tokensScript ? "scripted-tokens" : "muse-code",
          resumable: true,
          observeEnvironment: true,
        })
      : await registerResponseCli(client, dataRoot);
  if (tokensScript) {
    const definition = JSON.parse(
      await readFile(
        join(dataRoot, "iori-host", "cli-definitions", cli, "definition.json"),
        "utf8",
      ),
    );
    const uploadId = crypto.randomUUID();
    await client.request("cli.definition.file.write", {
      uploadId,
      first: true,
      data: Buffer.from(tokensScript).toString("base64"),
    });
    const saved = await client.request("cli.definition.save", {
      definition: JSON.stringify({
        ...definition,
        tokens: { script: "tokens.mjs" },
      }),
      files: [{ name: "tokens.mjs", uploadId }],
    });
    assert.equal(saved.cliId, cli, JSON.stringify(saved));
  }
  const candidate = { id: "candidate", cli, model: "", tools: [], minimum: "" };
  const team = await client.request("teams.create", {
    definition: {
      name: "Messages",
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
          split: false,
          instruction: "",
          request: "",
          report: "",
          candidates: { high: [], medium: [candidate], low: [] },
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
  await parent.output(waiting ? "ACTOR_READY" : "NO_READY_SCREEN");
  await parent.output(waiting ? "ACTOR_PROMPT:" : "INITIAL_REQUEST_RECEIVED:");
  const delegated = await actorCommand(parent, "delegate", [
    "delegate",
    "--role",
    "Worker",
    "--difficulty",
    "low",
    "--title",
    "Messages",
    "--worktree",
    "parent",
    "--body",
    body,
  ]);
  const childId = delegated.data.child;
  const started = await events.waitFor(
    (event) =>
      event.type === "teams.child.updated" &&
      event.child.id === childId &&
      event.child.terminalId,
  );
  const child = await client.terminal(started.child.terminalId);
  if (muse || tokensScript) await child.output("ACTOR_READY");
  else {
    await child.output("RESPONSE_READY");
    await responseTurn(child, 1);
  }
  return {
    parent,
    child,
    childId,
    events,
    delegated,
    parentId: terminal.id,
    terminalId: started.child.terminalId,
  };
}

test("子の再開でもCLI定義の起動時の環境変数を渡す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { parent, child, childId, terminalId, events } = await launchChild(
      client,
      dataRoot,
      "Do the work.",
      { muse: true },
    );
    assert.match(
      await child.output("ACTOR_LAUNCH_ENV:"),
      /ACTOR_LAUNCH_ENV:present/u,
    );
    stage("子を停止して同じ会話を再開する");
    await actorCommand(parent, "stop", ["stop", childId]);
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === childId &&
        event.child.state === "stopped",
    );
    await actorCommand(parent, "resume", [
      "send",
      childId,
      "--kind",
      "request",
      "--body",
      "Continue after stopping.",
    ]);
    const { output } = await client.terminalUntil(
      terminalId,
      ({ output }) => (output.match(/ACTOR_LAUNCH_ENV:/gu) ?? []).length >= 2,
    );
    assert.equal(
      [...output.matchAll(/ACTOR_LAUNCH_ENV:(present|missing)/gu)].at(-1)?.[1],
      "present",
    );
  }));

test("子の報告が親に通知され、親が本文を読める", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親から子へ委譲し、子が報告する");
    const { parent, childId, events } = await launchChild(
      client,
      dataRoot,
      "AUTO_REPORT_COMPLETED",
    );
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === childId &&
        event.child.state === "reported",
    );
    await parent.output("reported");
    stage("親が報告の本文を読む");
    const result = await actorCommand(parent, "read", ["read", childId]);
    assert.match(JSON.stringify(result), /Completed the work\./u);
  }));

test("委譲は未着手の計画を作業中にし、親が更新しない時だけ知らせで促す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, child } = await launchChild(
      client,
      dataRoot,
      "Do the work.",
      { muse: true },
    );
    await actorCommand(parent, "add-plan", [
      "plan",
      "add",
      "--title",
      "Implement",
    ]);
    await actorCommand(child, "ask-first", ["ask", "--body", "First question"]);
    const first = await parent.output(
      'INITIAL_REQUEST_RECEIVED:[iori] Worker "Messages" asked a question.',
    );
    assert.doesNotMatch(first, /Plan last updated|No plan yet/u);

    const before = (await actorCommand(parent, "plan-before", ["plan", "show"]))
      .data;
    await actorCommand(parent, "delegate-plan", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Planned",
      "--worktree",
      "parent",
      "--plan",
      "1",
      "--body",
      "Work",
    ]);
    const running = (
      await actorCommand(parent, "plan-running", ["plan", "show"])
    ).data;
    assert.equal(running.tasks[0].state, "in_progress");
    assert.equal(running.activity.length, before.activity.length + 1);
    const { at, ...activity } = running.activity.at(-1);
    assert.equal(typeof at, "number");
    assert.deepEqual(activity, {
      kind: "update",
      request: false,
      by: "host",
      task: 1,
      state: "in_progress",
    });

    await actorCommand(child, "report-second", ["report", "--body", "Report"]);
    const second = await parent.output(
      "if task states, order or checkpoints changed, update them with iori plan.",
    );
    assert.match(
      second,
      /reported\. Run iori tasks and iori read to check\. Plan last updated \d+m ago; if task states, order or checkpoints changed, update them with iori plan\./u,
    );

    await actorCommand(parent, "plan-done", [
      "plan",
      "update",
      "1",
      "--state",
      "done",
    ]);
    const done = (
      await actorCommand(parent, "plan-done-show", ["plan", "show"])
    ).data;
    await actorCommand(parent, "delegate-done", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Done",
      "--worktree",
      "parent",
      "--plan",
      "1",
      "--body",
      "Work",
    ]);
    assert.deepEqual(
      (await actorCommand(parent, "plan-after-done", ["plan", "show"])).data,
      done,
    );
    await actorCommand(child, "ask-third", ["ask", "--body", "Third question"]);
    const { output } = await parent.waitFor(
      ({ output }) =>
        (
          output.match(
            /INITIAL_REQUEST_RECEIVED:\[iori\] Worker "Messages" asked a question\./gu,
          ) ?? []
        ).length === 2,
    );
    const notices = [
      ...output.matchAll(/INITIAL_REQUEST_RECEIVED:(\[iori\][^\r\n]*)/gu),
    ].map((match) => match[1]);
    assert.doesNotMatch(notices.at(-1), /Plan last updated|No plan yet/u);
  }));

test("計画がない会話では2回目の子の知らせで計画の作成を促す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, child } = await launchChild(
      client,
      dataRoot,
      "Do the work.",
      { muse: true },
    );
    await actorCommand(child, "ask-first", ["ask", "--body", "Question"]);
    const first = await parent.output(
      'INITIAL_REQUEST_RECEIVED:[iori] Worker "Messages" asked a question.',
    );
    assert.doesNotMatch(first, /No plan yet/u);
    await actorCommand(child, "report-second", ["report", "--body", "Report"]);
    const second = await parent.output(
      "No plan yet; write the goal and tasks with iori plan.",
    );
    assert.match(
      second,
      /reported\. Run iori tasks and iori read to check\. No plan yet; write the goal and tasks with iori plan\./u,
    );
  }));

test("子の質問を親が読み、回答を子へ届ける", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親から子へ委譲し、子が質問する");
    const { parent, child, childId, events } = await launchChild(
      client,
      dataRoot,
      "AUTO_ASK",
    );
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === childId &&
        event.child.state === "question",
    );
    await parent.output("asked a question");
    const result = await actorCommand(parent, "read", ["read", childId]);
    assert.match(JSON.stringify(result), /May I finish\?/u);
    stage("親の回答が子に届く");
    await actorCommand(parent, "answer", [
      "send",
      childId,
      "--kind",
      "answer",
      "--body",
      "Yes, finish.",
    ]);
    const output = await responseTurn(child, 2);
    const bodies = [...output.matchAll(/RESPONSE_BODY:([^\r\n]+)/gu)];
    assert.equal(JSON.parse(bodies.at(-1)[1]), "Yes, finish.");
  }));

test("トークン量のスクリプトが終了しなくても子の質問と報告が親へ届く", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const release = join(dataRoot, "tokens-release");
    const unblock = () => writeFile(release, "done");
    const onAbort = () => void unblock().catch(() => {});
    t.signal.addEventListener("abort", onAbort, { once: true });
    let watcher;
    const started = new Promise((resolve) => {
      watcher = watch(dataRoot, (_event, name) => {
        if (name === "tokens-started") resolve();
      });
    });
    try {
      stage("トークン量のスクリプトを持つCLIへ委譲する");
      const { parent, child, childId, events } = await launchChild(
        client,
        dataRoot,
        "Do the work.",
        {
          tokensScript: `
import { existsSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
let input = "";
for await (const chunk of process.stdin) input += chunk;
const { cwd } = JSON.parse(input);
await new Promise(resolve => {
  const watcher = watch(cwd, () => {
    if (existsSync(join(cwd, "tokens-release"))) {
      watcher.close();
      resolve();
    }
  });
  writeFileSync(join(cwd, "tokens-started"), "started");
  if (existsSync(join(cwd, "tokens-release"))) {
    watcher.close();
    resolve();
  }
});
console.log(JSON.stringify({ input: 27, output: 9 }));
`,
        },
      );
      stage("計測が終了しない間も質問の応答と親への通知が届く");
      const asked = actorCommand(child, "ask", [
        "ask",
        "--body",
        "May I finish?",
      ]);
      await started;
      await asked;
      await parent.output("asked a question");
      stage("同じ子の報告も応答し、親が本文を読める");
      await actorCommand(child, "report", [
        "report",
        "--body",
        "Completed the work.",
      ]);
      await parent.output("reported");
      await events.waitFor(
        (event) =>
          event.type === "teams.child.updated" &&
          event.child.id === childId &&
          event.child.state === "reported",
      );
      const children = await client.request("teams.children", {});
      assert.equal(
        children.children.find((entry) => entry.id === childId).state,
        "reported",
      );
      const result = await actorCommand(parent, "read", ["read", childId]);
      assert.deepEqual(result.data.questions, ["May I finish?"]);
      assert.deepEqual(result.data.reports, ["Completed the work."]);
    } finally {
      await unblock();
      watcher.close();
      t.signal.removeEventListener("abort", onAbort);
    }
  }));

test("受け入れた子の依頼、差し戻しと報告を次の子に引き継ぐ", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親から子へ委譲し、子の報告を差し戻す");
    const { parent, child, childId, events, delegated } = await launchChild(
      client,
      dataRoot,
      "Do the work. AUTO_REPORT_FIRST",
    );
    await parent.output("reported");
    await actorCommand(parent, "revise", [
      "send",
      childId,
      "--kind",
      "revise",
      "--body",
      "Check the result again. AUTO_REPORT_AGAIN",
    ]);
    await responseTurn(child, 2);
    await actorCommand(parent, "finish", [
      "finish",
      childId,
      "--decision",
      "accept",
      "--reason",
      "Verified",
      "--worktree",
      "keep",
    ]);
    stage("次の子への依頼に前の経緯が入る");
    const continued = await actorCommand(parent, "continue", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Continue",
      "--worktree",
      "parent",
      "--continue",
      delegated.data.task,
      "--body",
      "Continue the work.",
    ]);
    const nextId = continued.data.child;
    const started = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === nextId &&
        event.child.terminalId,
    );
    const next = await client.terminal(started.child.terminalId);
    const nextOutput = await responseTurn(next, 1);
    const request = JSON.parse(nextOutput.match(/RESPONSE_BODY:(.+)\r?\n/u)[1]);
    for (const text of ["Continue the work.", "Verified", "iori read --list"])
      assert.ok(request.includes(text), text);
    assert.ok(!request.includes("Do the work."), "O(1) handoff omits old body");
    const listed = await actorCommand(next, "list", ["read", "--list"]);
    const texts = [];
    for (const entry of listed.data.events) {
      if (["delegated", "revise", "report"].includes(entry.kind)) {
        const res = await actorCommand(next, `msg-${entry.seq}`, [
          "read",
          "--message",
          entry.eventId,
        ]);
        texts.push(res.data.text);
      }
    }
    const joined = texts.join("\n");
    for (const text of [
      "Do the work.",
      "Check the result again.",
      "Checked again.",
    ])
      assert.ok(joined.includes(text), text);
  }));

test("報告も質問もなく応答を終えた子を親に知らせ、待ち理由を返す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親から子へ委譲し、子が報告せずに応答を終える");
    const { parent, childId } = await launchChild(client, dataRoot);
    const notice = "is idle without a report or question";
    await parent.output(notice);
    const tasks = await actorCommand(parent, "tasks", ["tasks"]);
    const output = await parent.output("ACTOR_RESULT:tasks:");
    assert.equal(output.split(notice).length - 1, 1);
    const entry = tasks.data.children.find((item) => item.child === childId);
    assert.equal(entry.waiting, "report");
    assert.deepEqual(entry.waitingReasons, [{ reason: "no_report" }]);
  }));

test("親の追加依頼ごとに未報告の応答を一度知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("子が最初の依頼を報告せずに終える");
    const { parent, child, childId } = await launchChild(client, dataRoot);
    const notice = "is idle without a report or question";
    await parent.output(notice);
    stage("親から追加依頼を送り、次の応答を待つ");
    await actorCommand(parent, "send-again", [
      "send",
      childId,
      "--kind",
      "request",
      "--body",
      "Check once more.",
    ]);
    await child.output("RESPONSE_TURN_DONE:2");
    const { output } = await parent.waitFor(
      ({ output }) => output.split(notice).length - 1 >= 2,
    );
    assert.equal(output.split(notice).length - 1, 2);
    const tasks = await actorCommand(parent, "after-send", ["tasks"]);
    const afterTasks = await parent.output("ACTOR_RESULT:after-send:");
    assert.equal(afterTasks.split(notice).length - 1, 2);
    assert.equal(
      tasks.data.children.find((entry) => entry.child === childId).waiting,
      "report",
    );
  }));

test("利用者が子へ直接入力した応答では未報告の知らせを増やさない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親が最初の未報告の知らせを受け取る");
    const { parent, child, childId } = await launchChild(client, dataRoot);
    const notice = "is idle without a report or question";
    await parent.output(notice);
    stage("利用者が子に直接入力し、その応答を終える");
    await child.input("Direct user request.\r");
    await child.output("RESPONSE_TURN_DONE:2");
    stage("親の次の依頼への報告までに追加の未報告通知がない");
    await actorCommand(parent, "request-report", [
      "send",
      childId,
      "--kind",
      "request",
      "--body",
      "AUTO_REPORT_COMPLETED",
    ]);
    await responseTurn(child, 3);
    const output = await parent.output("reported");
    assert.equal(output.split(notice).length - 1, 1);
  }));

test("子を停止しても親は操作でき、sendで同じ会話を再開し未報告を知らせる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("子の最初の応答を待つ");
    const { parent, child, childId, terminalId, events } = await launchChild(
      client,
      dataRoot,
    );
    const initial = await child.output(/RESPONSE_SESSION:[^\r\n]+\r?\n/u);
    const session = initial.match(/RESPONSE_SESSION:([^\r\n]+)/u)[1];
    const notice = "is idle without a report or question";
    await parent.output(notice);
    stage("子を停止し、親から操作する");
    await actorCommand(parent, "stop", ["stop", childId]);
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === childId &&
        event.child.state === "stopped",
    );
    await actorCommand(parent, "parent-alive", ["tasks"]);
    stage("親から同じ子に追加依頼を送る");
    await actorCommand(parent, "resume", [
      "send",
      childId,
      "--kind",
      "request",
      "--body",
      "Continue after stopping.",
    ]);
    const { output } = await client.terminalUntil(terminalId, ({ output }) => {
      const start = output.indexOf("RESPONSE_READY:resume");
      return (
        start !== -1 && output.slice(start).includes("RESPONSE_TURN_DONE:1")
      );
    });
    assert.ok(
      output
        .slice(output.indexOf("RESPONSE_READY:resume"))
        .includes(`RESPONSE_SESSION:${session}`),
    );
    const result = await parent.waitFor(
      ({ output }) => output.split(notice).length - 1 >= 2,
    );
    assert.equal(result.output.split(notice).length - 1, 2);
    const tasks = await actorCommand(parent, "resumed-tasks", ["tasks"]);
    const entry = tasks.data.children.find((item) => item.child === childId);
    assert.equal(entry.waiting, "report");
    assert.deepEqual(entry.waitingReasons, [{ reason: "no_report" }]);
  }));

test("iori --jsonの成功と失敗を重複のないJSONで読める", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("チームの親を起動する");
    const cli = await registerResponseCli(client, dataRoot);
    const team = await client.request("teams.create", {
      definition: {
        name: "JSON",
        description: "",
        instruction: "",
        parent: { id: "parent", cli, model: "", tools: [], minimum: "" },
        roles: [],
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
    await parent.output("RESPONSE_TURN_DONE:1");
    stage("成功と失敗の応答を読む");
    const success = await actorCommand(parent, "json-success", ["tasks"]);
    assert.deepEqual(Object.keys(success).sort(), ["data", "ok"]);
    const successOutput = await parent.output("ACTOR_RESULT:json-success:");
    const successLine = successOutput
      .split("ACTOR_RESULT:json-success:")[1]
      .split("\n")[0];
    assert.equal((successLine.match(/"data"\s*:/gu) ?? []).length, 1);
    await parent.input(
      JSON.stringify({
        id: "json-failure",
        command: ["read", "00000000-0000-0000-0000-000000000000"],
      }) + "\r",
    );
    const prefix = "ACTOR_RESULT:json-failure:";
    const { output } = await parent.waitFor(({ output }) => {
      const start = output.indexOf(prefix);
      return start !== -1 && output.indexOf("\n", start) !== -1;
    });
    const start = output.indexOf(prefix) + prefix.length;
    const failure = JSON.parse(
      output.slice(start, output.indexOf("\n", start)),
    );
    assert.deepEqual(Object.keys(failure).sort(), ["ok", "text"]);
    assert.equal(failure.ok, false);
    assert.equal(typeof failure.text, "string");
  }));

test("複数の子の未報告通知がそれぞれの子に届く", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("最初の子の未報告通知を受け取る");
    const { parent, childId, events } = await launchChild(client, dataRoot);
    await parent.output(
      '[iori] Worker "Messages" is idle without a report or question',
    );
    stage("別の子を委譲し、その子の通知を受け取る");
    const second = await actorCommand(parent, "second", [
      "delegate",
      "--role",
      "Worker",
      "--difficulty",
      "low",
      "--title",
      "Second",
      "--worktree",
      "parent",
      "--body",
      "Do the second task.",
    ]);
    const secondId = second.data.child;
    const started = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === secondId &&
        event.child.terminalId,
    );
    const secondChild = await client.terminal(started.child.terminalId);
    await secondChild.output("RESPONSE_TURN_DONE:1");
    const output = await parent.output(
      '[iori] Worker "Second" is idle without a report or question',
    );
    assert.equal(
      output.split(
        '[iori] Worker "Messages" is idle without a report or question',
      ).length - 1,
      1,
    );
    assert.equal(
      output.split(
        '[iori] Worker "Second" is idle without a report or question',
      ).length - 1,
      1,
    );
    const tasks = await actorCommand(parent, "both-tasks", ["tasks"]);
    for (const id of [childId, secondId])
      assert.equal(
        tasks.data.children.find((entry) => entry.child === id).waiting,
        "report",
      );
  }));

test("利用者が子の応答を中断した時は未報告の知らせを増やさない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親が最初の未報告通知を受け取る");
    const { parent, child, childId } = await launchChild(client, dataRoot);
    const notice = "is idle without a report or question";
    await parent.output(notice);
    stage("親の次の依頼への応答を利用者が中断する");
    await actorCommand(parent, "interrupt-request", [
      "send",
      childId,
      "--kind",
      "request",
      "--body",
      "AUTO_INTERRUPT",
    ]);
    await child.output("RESPONSE_ACTIVE");
    // Separate Esc from the line terminator consumed by the scripted CLI.
    await child.input("\x1b");
    await child.input("\r");
    await child.output("RESPONSE_TURN_DONE:2");
    stage("親が次の報告を受け取るまで追加の未報告通知がない");
    await actorCommand(parent, "after-interrupt", [
      "send",
      childId,
      "--kind",
      "request",
      "--body",
      "AUTO_REPORT_COMPLETED",
    ]);
    await responseTurn(child, 3);
    const output = await parent.output("reported");
    assert.equal(output.split(notice).length - 1, 1);
  }));

test("即時委譲の応答は起動開始を示す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親から子へ委譲し応答を読む");
    const { delegated } = await launchChild(client, dataRoot);
    assert.ok(["starting", "running"].includes(delegated.data.state));
  }));

async function notificationTeam(client, dataRoot, edit = false, approval) {
  const context = await launchChild(client, dataRoot, "Do the work.", {
    muse: true,
    waiting: !!approval,
  });
  const { parent, child, parentId } = context;
  if (edit) {
    await parent.input(JSON.stringify({ id: "edit", edit, approval }) + "\r");
    await parent.output("EDITOR_READY");
  }
  return {
    ...context,
    report: () =>
      actorCommand(child, "report", ["report", "--body", "Completed"]),
    ask: () => actorCommand(child, "ask", ["ask", "--body", "How?"]),
    pending: async (id = parentId) =>
      (await client.request("terminal.list", {})).terminals.find(
        (t) => t.id === id,
      )?.pendingNotifications,
    send: (terminalId = parentId) =>
      client.request("terminal.notifications.send", { terminalId }),
  };
}

test("複数の質問に 1 で続けて回答した後も子の報告が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, pending } = await notificationTeam(
      client,
      dataRoot,
      true,
      "question",
    );
    await parent.output("QUESTIONS_OPEN");
    await parent.input("1");
    await parent.input("1");
    await parent.input("1");
    await parent.output("QUESTIONS_DONE");
    await report();
    assert.equal(await pending(), undefined);
    await parent.output(/SUBMITTED:\[iori\].+reported/u);
  }));

test("承認に 1 で回答した後も子の報告が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, pending } = await notificationTeam(
      client,
      dataRoot,
      true,
      "before",
    );
    await parent.output("APPROVAL_OPEN");
    await parent.input("1");
    await parent.output("APPROVED");
    await report();
    assert.equal(await pending(), undefined);
    await parent.output(/SUBMITTED:\[iori\].+reported/u);
  }));

for (const [answer, beforeApproval] of [
  ["1", false],
  ["p", false],
  ["1", true],
])
  test(`${answer} で承認後のツール実行中に下書きを${beforeApproval ? "送信すると完了後に報告が届く" : "書くと完了後も報告を保留する"}`, (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { parent, report, pending } = await notificationTeam(
        client,
        dataRoot,
        true,
        beforeApproval ? "draft" : "tool",
      );
      if (beforeApproval) await parent.input("draft");
      await parent.output("APPROVAL_OPEN");
      await parent.input(answer);
      await parent.output("APPROVED");
      if (beforeApproval) {
        await parent.input("\r");
        await parent.output("SUBMITTED:draft");
      } else {
        await parent.input("draft");
        await parent.output(/APPROVED\r?\ndraft/u);
      }
      await report();
      assert.equal((await pending())?.canSendNow, false);
      await writeFile(join(dataRoot, "tool-done"), "");
      await parent.output("TOOL_DONE");
      if (!beforeApproval) {
        assert.equal((await pending())?.items.length, 1);
        await parent.input("\r");
      }
      const output = await parent.output(/SUBMITTED:\[iori\].+reported/u);
      assert.match(
        output,
        /SUBMITTED:draft\r?\n.*SUBMITTED:\[iori\].+reported/su,
      );
      assert.equal(await pending(), undefined);
    }));

test("/model のメニューを Esc で閉じると子の報告が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, pending } = await notificationTeam(
      client,
      dataRoot,
      true,
    );
    await parent.input("/model");
    await parent.input("\r");
    await parent.output("Select model");
    await parent.input("\x1b");
    await parent.output("Select model\r\x1b[2K");
    await report();
    await parent.output(/SUBMITTED:\[iori\].+reported/u);
    assert.equal(await pending(), undefined);
  }));

test("候補メニューで入力行が上下しても /mo を全消去すると子の報告が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, child, pending } = await notificationTeam(
      client,
      dataRoot,
      "completion",
    );
    await parent.output("Working 1s\r\n────\r\n> ");
    await parent.input("/mo");
    await parent.output("> /mo\x1b7\r\n/model");
    await parent.input("\x7f");
    await parent.output("> /m\x1b7\r\n/model");
    await child.submit(
      JSON.stringify({
        id: "report",
        command: ["report", "--body", "Completed"],
      }),
      "report",
    );
    await child.output("ACTOR_RESULT:report:");
    assert.equal((await pending())?.items.length, 1);
    await parent.input("\x7f\x7f");
    await parent.output("Working 2s\r\n────\r\n> ");
    await parent.output(/SUBMITTED:\[iori\].+reported/u);
    assert.equal(await pending(), undefined);
  }));

test("空欄で Esc と Ctrl+T を押した後も子の報告が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, pending } = await notificationTeam(
      client,
      dataRoot,
      true,
    );
    await parent.input("\x1b");
    await parent.input("\x14");
    await parent.output("\x1b\x14");
    await report();
    await parent.output(/SUBMITTED:.*\[iori\].+reported/u);
    assert.equal(await pending(), undefined);
  }));

for (const [name, key] of [
  ["1", "1"],
  ["Esc", "\x1b"],
])
  test(`通知本文の入力中に開いた承認に ${name} で回答すると通知を送信する`, (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { parent, report } = await notificationTeam(
        client,
        dataRoot,
        true,
        "during",
      );
      await report();
      assert.doesNotMatch(await parent.output("APPROVAL_OPEN"), /SUBMITTED:/u);
      await parent.input(key);
      await parent.output(/APPROVAL_OPEN.*SUBMITTED:\[iori\].+reported/su);
    }));

test("承認解除後に通知を手動で送信すると空の Enter を追加しない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, ask, report } = await notificationTeam(
      client,
      dataRoot,
      true,
      "during",
    );
    await ask();
    await parent.output("APPROVAL_OPEN");
    // Keep the automatic Enter on hold after the approval closes.
    await parent.composition(true);
    await parent.input("1");
    await parent.output("APPROVED");
    await parent.input("\r");
    await parent.output(/SUBMITTED:\[iori\].+asked a question/u);
    await parent.composition(false);
    await report();
    const output = await parent.output(/SUBMITTED:\[iori\].+reported/u);
    assert.doesNotMatch(output, /SUBMITTED:\r?\n/u);
  }));

for (const [name, key] of [
  ["Ctrl+J", "\n"],
  ["Alt+Enter", "\x1b\r"],
])
  test(`${name} で改行しても最後の Enter まで報告を保留する`, (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { parent, report, pending } = await notificationTeam(
        client,
        dataRoot,
        true,
      );
      await parent.input("line1");
      await parent.input(key);
      await parent.output("line1\r\n");
      await report();
      assert.equal((await pending())?.items.length, 1);
      await parent.input("\r");
      await parent.output(
        /SUBMITTED:line1\r?\n\r?\n.*SUBMITTED:\[iori\].+reported/su,
      );
    }));

test("複数行の下書きの末尾を Backspace で消しても Enter まで報告を保留する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, child, report, pending } = await notificationTeam(
      client,
      dataRoot,
      "multiline",
    );
    await parent.output("EDITOR_READY\r\n\r\n");
    await parent.input("未送信の原稿\n\nX");
    await parent.output("未送信の原稿\r\n\r\nX");
    await report();
    assert.equal((await pending())?.items.length, 1);
    await parent.input("\x7f");
    await parent.output("X\b \b");
    // Let the child finish its turn while the parent redraw settles.
    await child.submit(JSON.stringify({ id: "done", hook: "Stop" }), "done");
    await child.output("ACTOR_HOOK:done");
    assert.equal((await pending())?.items.length, 1);
    await parent.input("\r");
    const output = await parent.output(/SUBMITTED:\[iori\].+reported/u);
    assert.match(
      output,
      /SUBMITTED:未送信の原稿\r?\n\r?\n\r?\n.*SUBMITTED:\[iori\].+reported/su,
    );
    assert.equal(await pending(), undefined);
  }));

test("入力中の親への報告は子の応答を止めず、親の Enter の後に届く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, pending } = await notificationTeam(
      client,
      dataRoot,
      true,
    );
    await parent.input("draft");
    await parent.output("draft");
    await report();
    const state = await pending();
    assert.deepEqual(
      state?.items.map(({ kind, roleName, title }) => ({
        kind,
        roleName,
        title,
      })),
      [{ kind: "report", roleName: "Worker", title: "Messages" }],
    );
    assert.equal(state.canSendNow, true);
    await parent.input("\r");
    const output = await parent.output(/SUBMITTED:\[iori\].+reported/u);
    assert.match(
      output,
      /SUBMITTED:draft\r?\n.*SUBMITTED:\[iori\].+reported/su,
    );
    assert.equal(await pending(), undefined);
  }));

test("kitty の Ctrl+C で全消去してキーを離すと保留していた報告が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, pending } = await notificationTeam(
      client,
      dataRoot,
      "kitty",
    );
    await parent.input("draft");
    await parent.output("EDITOR_READY\r\ndraft");
    await report();
    assert.equal((await pending())?.items.length, 1);
    await parent.input("\x1b[99;5u");
    await parent.output("\x1b[2K");
    await parent.input("\x1b[99;5:3u");
    await parent.output(/SUBMITTED:\[iori\].+reported/u);
    assert.equal(await pending(), undefined);
  }));

for (const edit of ["x → Backspace", "Shift+Tab"])
  test("スピナーの表示中に " + edit + " で空欄に戻ると子の報告が届く", (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { parent, report, pending } = await notificationTeam(
        client,
        dataRoot,
        "spinner",
      );
      if (edit === "Shift+Tab") {
        await parent.input("\x1b[Z");
        await report();
      } else {
        await parent.input("x");
        await report();
        assert.equal((await pending())?.items.length, 1);
        await parent.input("\x7f");
      }
      await parent.output(/SUBMITTED:\[iori\].+reported/u);
      assert.equal(await pending(), undefined);
    }),
  );

for (const draft of ["", "draft"])
  test(`Backspace 後の再描画で${draft ? "下書きがあれば Enter まで通知を保留する" : "空欄に戻ると保留した通知が届く"}`, (t) =>
    runHostTest(t, async ({ client, dataRoot, stage }) => {
      const { parent, child, pending } = await notificationTeam(
        client,
        dataRoot,
        "redraw",
      );
      // Submit through the child's normal paste/Enter sequence while the
      // parent cursor stays hidden through the initial screen comparison.
      const notify = async (id, body) => {
        await child.submit(
          JSON.stringify({ id, command: [id, "--body", body] }),
          id,
        );
        await child.output(`ACTOR_RESULT:${id}:`);
      };
      stage("空欄で Backspace を押し、カーソルが隠れた間に子が質問する");
      await parent.input("\x7f");
      await parent.output("EDITOR_READY\r\n\x1b[?25l");
      await notify("ask", "How?");
      assert.equal((await pending())?.items.length, 1);
      if (draft) {
        await parent.input(draft);
        await parent.output("\x1b[?25ldraft");
      }
      stage("親の入力欄にフォーカスが戻って再描画される");
      await parent.input("\x1b[I");
      await parent.output("\r\x1b[2K\x1b[?25h" + draft);
      if (draft) {
        await notify("report", "Completed");
        assert.equal((await pending())?.items.length, 2);
        await parent.input("\r");
      }
      const output = await parent.output(
        /SUBMITTED:\[iori\].+asked a question/u,
      );
      if (draft) {
        assert.match(output, /SUBMITTED:draft\r?\n/u);
        await parent.output(/SUBMITTED:\[iori\].+reported/u);
      }
      assert.equal(await pending(), undefined);
    }));

test("↑ で履歴を呼び出すと Enter まで報告を保留する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, pending } = await notificationTeam(
      client,
      dataRoot,
      true,
    );
    await parent.input("\x1b[A");
    await parent.output("previous prompt");
    await report();
    assert.equal((await pending())?.items.length, 1);
    await parent.input("\r");
    await parent.output(
      /SUBMITTED:previous prompt\r?\n.*SUBMITTED:\[iori\].+reported/su,
    );
  }));

for (const disconnect of [false, true])
  test(`IME 変換中の通知は${disconnect ? "切断" : "変換終了"}で再開する`, (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { parent, parentId, report, pending, send } =
        await notificationTeam(client, dataRoot);
      let other = await connectClient(dataRoot);
      try {
        const view = await other.terminal(parentId);
        await view.composition(true);
        await actorCommand(view, "ime", ["tasks"]);
        await report();
        assert.equal((await pending())?.canSendNow, false);
        assert.deepEqual(await send(), { sent: false, remaining: 1 });
        if (disconnect) {
          await other.close();
          other = undefined;
        } else await view.composition(false);
        await parent.output("reported");
        assert.equal(await pending(), undefined);
      } finally {
        await other?.close();
      }
    }));

test("通知本文の描画中のキーは Enter の後に届き、次の通知は保留される", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, ask, report, pending } = await notificationTeam(
      client,
      dataRoot,
      true,
    );
    const first = ask();
    await parent.output("[iori] Worker");
    await parent.input("next");
    await first;
    await report();
    assert.equal((await pending())?.items[0]?.kind, "report");
    await parent.output(
      /SUBMITTED:\[iori\][^\r\n]+asked a question[^\r\n]*\r?\nnext/u,
    );
    await parent.input("\r");
    await parent.output(/SUBMITTED:next\r?\n.*SUBMITTED:\[iori\].+reported/su);
  }));

test("親が iori tasks で確認すると同じ子からの未送信の質問と報告が消える", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, ask, report, pending } = await notificationTeam(
      client,
      dataRoot,
    );
    await parent.composition(true);
    await actorCommand(parent, "ime", ["tasks"]);
    await ask();
    await report();
    assert.deepEqual(
      (await pending())?.items.map((item) => item.kind),
      ["question", "report"],
    );
    await actorCommand(parent, "read-tasks", ["tasks"]);
    assert.equal(await pending(), undefined);
    assert.equal(
      (await actorCommand(parent, "read-again", ["tasks"])).data.children[0]
        .parentNoticePending,
      undefined,
    );
  }));

test("保留した報告を明示的に送信でき、再度の送信は何もしない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { parent, report, send } = await notificationTeam(
      client,
      dataRoot,
      true,
    );
    await parent.input("draft");
    await parent.output("draft");
    await report();
    assert.deepEqual(await send(), { sent: true, remaining: 0 });
    await parent.output(/SUBMITTED:draft\[iori\].+reported/u);
    assert.deepEqual(await send(), { sent: false, remaining: 0 });
  }));

test("CLI 停止で保留した回答が画面から消え、送信操作でも再送しない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { child, parent, childId, terminalId, events, send, pending } =
      await notificationTeam(client, dataRoot);
    await child.composition(true);
    await child.input('{"id":"ime","hook":"SessionStart"}\r');
    await child.output("ACTOR_HOOK:ime");
    await actorCommand(parent, "answer", [
      "send",
      childId,
      "--kind",
      "answer",
      "--body",
      "Go",
    ]);
    assert.equal((await pending(terminalId))?.items[0]?.kind, "answer");
    await actorCommand(parent, "stop", ["stop", childId]);
    await events.waitFor(
      (e) =>
        e.type === "teams.child.updated" &&
        e.child.id === childId &&
        e.child.state === "stopped",
    );
    assert.equal(await pending(terminalId), undefined);
    assert.deepEqual(await send(terminalId), { sent: false, remaining: 0 });
  }));
