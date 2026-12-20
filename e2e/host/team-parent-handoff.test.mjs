import assert from "node:assert/strict";
import { once } from "node:events";
import { access } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import test from "node:test";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";

async function launchParent(client, dataRoot) {
  const cli = await registerScriptedCli(client, dataRoot, {
    resumable: true,
    capturePrompts: true,
    observeEnvironment: process.platform === "win32",
  });
  const candidate = { id: "parent", cli, model: "", tools: [], minimum: "" };
  const { saved } = await client.request("teams.create", {
    definition: {
      name: "Handoff",
      description: "",
      instruction: "",
      parent: candidate,
      roles: [
        {
          id: "worker",
          name: "Worker",
          when: "",
          limit: "1",
          reuse: true,
          split: false,
          instruction: "",
          request: "",
          report: "",
          candidates: {
            high: [],
            medium: [{ ...candidate, id: "worker-cli" }],
            low: [],
          },
        },
      ],
    },
  });
  const { terminal } = await client.request("team.launch", {
    teamId: saved.id,
    cwd: dataRoot,
  });
  const parent = await client.terminal(terminal.id);
  await parent.output("ACTOR_INSTRUCTIONS:");
  const handoff = (expectedTerminalId, replacement) =>
    client.request("team.handoff", {
      conversationId: terminal.teamConversation,
      expectedTerminalId,
      candidate: replacement,
    });
  return { parent, terminal, handoff, saved };
}

async function checkDefaultHandoff(client, terminal, handoff, expected) {
  const candidate = await client.request("teams.handoffCandidate", {
    conversationId: terminal.teamConversation,
  });
  assert.deepEqual(candidate, expected);
  const next = await handoff(terminal.id);
  assert.equal(next.terminal.cli.id, candidate.cli);
  assert.deepEqual(next.terminal.teamParentCandidate, candidate);
}

test("親のCLIを一時変更した後の引き継ぎは、保存済みの親の設定を提示して起動する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { terminal, handoff, saved } = await launchParent(client, dataRoot);
    const cli = await registerScriptedCli(client, dataRoot, {
      id: "temporary",
    });
    const temporary = await handoff(terminal.id, {
      ...saved.parent,
      cli,
      model: "temporary-model",
    });
    assert.equal(temporary.terminal.cli.id, cli);
    await checkDefaultHandoff(
      client,
      temporary.terminal,
      handoff,
      saved.parent,
    );
  }));

test("会話開始後に親のCLIを変更して保存すると、引き継ぎは変更後の設定を提示して起動する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { terminal, handoff, saved } = await launchParent(client, dataRoot);
    const cli = await registerScriptedCli(client, dataRoot, { id: "updated" });
    const updated = await client.request("teams.save", {
      teamId: saved.id,
      baseVersion: saved.version,
      definition: {
        ...saved,
        parent: {
          ...saved.parent,
          cli,
          model: "updated-model",
          effort: "high",
          serviceTier: "fast",
          permission: "plan",
          sandbox: "read-only",
          tools: ["search"],
        },
      },
    });
    await checkDefaultHandoff(client, terminal, handoff, updated.saved.parent);
  }));

// Leave the old parent's real iori command waiting for stdin. Its credentials
// stay inside the process, and it cannot send the request until the handoff.
async function pendingCommand(t, parent, dataRoot) {
  if (process.platform === "win32") {
    // Windows stops the entire PTY job and removes its private iori.exe.
    const path = /ACTOR_TEAM_FILES_DIRECTORY:([^\r\n]+)\r?\n/u;
    const directory = (await parent.output(path)).match(path)[1];
    const executable = join(directory, "iori.exe");
    await access(executable);
    return () => assert.rejects(access(executable), { code: "ENOENT" });
  }
  const stdinSocket = join(dataRoot, "parent.sock");
  const server = createServer();
  server.listen(stdinSocket);
  t.after(() => server.close());
  await once(server, "listening");
  const connection = once(server, "connection", { signal: t.signal });
  await parent.input(
    JSON.stringify({
      id: "stale",
      command: ["plan", "goal", "--body", "-"],
      stdinSocket,
    }) + "\r",
  );
  const [socket] = await connection;
  t.after(() => socket.destroy());
  await parent.output("ACTOR_STDIN:stale");
  return async () => {
    socket.end("Replace the plan");
    assert.match(await text(socket), /session has ended/u);
  };
}

test("新しい親はPlanと実行中・上限待ちの子を引き継ぎ、子の報告を受け取る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { parent, terminal, handoff } = await launchParent(client, dataRoot);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    stage("Planを登録し、実行中と上限待ちの子を用意する");
    await actorCommand(parent, "goal", [
      "plan",
      "goal",
      "--body",
      "Prepare release",
    ]);
    const delegate = async (title) =>
      (
        await actorCommand(parent, title, [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          title,
          "--worktree",
          "parent",
          "--body",
          "Check the files.",
        ])
      ).data;
    const running = await delegate("Package");
    const { child } = await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === running.child &&
        event.child.state === "running",
    );
    const worker = await client.terminal(child.terminalId);
    await worker.output("ACTOR_PROMPT:");
    const waiting = await delegate("Publish");
    assert.equal(waiting.waiting, "capacity");

    stage("引き継ぎ後に前の親のコマンドは拒否される");
    const checkRevoked = await pendingCommand(t, parent, dataRoot);
    const next = await handoff(terminal.id);
    await checkRevoked();
    const changed = await events.waitFor(
      (event) => event.type === "team.handedOff",
    );
    assert.equal(changed.conversationId, terminal.teamConversation);
    assert.equal(changed.previousTerminalId, terminal.id);
    assert.equal(changed.terminal.id, next.terminal.id);
    assert.notEqual(changed.terminal.id, terminal.id);

    stage("新しい親から同じPlanと子を確認する");
    const current = await client.terminal(next.terminal.id);
    await current.output("ACTOR_PROMPT:");
    const plan = await actorCommand(current, "plan", ["plan", "show"]);
    assert.equal(plan.data.goal, "Prepare release");
    const { data } = await actorCommand(current, "tasks", ["tasks"]);
    const working = data.children.find((item) => item.child === running.child);
    const queued = data.children.find((item) => item.child === waiting.child);
    assert.equal(working.state, "running");
    assert.equal(working.terminal, child.terminalId);
    assert.equal(queued.state, "waiting");
    assert.equal(queued.waiting, "capacity");

    stage("実行中だった子の報告を新しい親へ知らせる");
    await actorCommand(worker, "report", [
      "report",
      "--body",
      "Package verified.",
    ]);
    await current.output(/ACTOR_INPUT:.*Package.*reported\./u);
  }));

test("親を2回引き継ぐと直前の画面だけを閲覧でき、入力と再開はできない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { terminal, handoff } = await launchParent(client, dataRoot);
    const { terminal: second } = await handoff(terminal.id);
    assert.equal(second.previousParentTerminalId, terminal.id);
    const parent = await client.terminal(second.id);
    await parent.output("ACTOR_PROMPT:");
    await actorCommand(parent, "second-session", ["tasks"]);

    stage("2回目の引き継ぎで最初の画面を削除する");
    const { terminal: current } = await handoff(second.id);
    assert.equal(current.previousParentTerminalId, second.id);
    const { terminals } = await client.request("terminal.list");
    assert.ok(!terminals.some((item) => item.id === terminal.id));
    assert.ok(!terminals.some((item) => item.id === second.id));
    await assert.rejects(
      client.request("terminal.finalScreen", { terminalId: terminal.id }),
      /invalid_request/u,
    );
    stage("直前の画面は閲覧専用で入力と再開を受け付けない");
    const screen = await client.request("terminal.finalScreen", {
      terminalId: second.id,
    });
    assert.match(
      screen.scrollbackAnsi + screen.snapshotAnsi,
      /ACTOR_RESULT:second-session:/u,
    );
    await assert.rejects(client.terminal(second.id));
    await assert.rejects(
      client.request("cli.resume", { terminalId: second.id }),
      /invalid_request/u,
    );
  }));

test("引き継ぎの競合やCLIの起動失敗があっても現在の親で作業を続けられる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { parent, terminal, handoff } = await launchParent(client, dataRoot);
    stage("別の親を指定した要求を拒否する");
    await assert.rejects(handoff("other-parent"), /file_conflict/u);
    await actorCommand(parent, "after-conflict", ["tasks"]);
    stage("登録済みのCLIの絶対パスが存在しない場合も現在の親を保つ");
    const { cliId } = await client.request("cli.definition.simple", {
      simple: {
        name: "Missing CLI",
        command: join(dataRoot, "missing-cli"),
        modelArgument: "",
      },
    });
    assert.ok(cliId);
    await assert.rejects(
      handoff(terminal.id, { ...terminal.teamParentCandidate, cli: cliId }),
      /invalid_request/u,
    );
    await actorCommand(parent, "after-failure", ["tasks"]);
    const { terminals } = await client.request("terminal.list");
    assert.deepEqual(
      terminals.map((item) => item.id),
      [terminal.id],
    );
  }));
