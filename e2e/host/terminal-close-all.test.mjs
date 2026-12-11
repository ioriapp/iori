import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { linkGit } from "../../verification/host/environment.mjs";
import { registerLifecycleCli } from "../../verification/host/lifecycle-definition.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";

async function createShell(client, cwd) {
  const { terminal } = await client.request("terminal.create", { cwd });
  return terminal.id;
}

async function startCommand(client, id) {
  const pty = await client.terminal(id);
  await pty.input(
    `node -e "console.log('COMMAND_' + 'READY'); process.stdin.resume()"\r`,
  );
  await pty.output("COMMAND_READY");
}

async function terminalIds(client) {
  const { terminals } = await client.request("terminal.list");
  return terminals.map(({ id }) => id).sort();
}

test("指定したフォルダーの入力待ちTerminalだけを確認なしで閉じる", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const folder = join(dataRoot, "project");
    const sibling = join(dataRoot, "project-sibling");
    await mkdir(folder);
    await mkdir(sibling);
    const kept = await createShell(client, sibling);
    const targets = [
      await createShell(client, folder),
      await createShell(client, folder),
    ];

    stage("指定したフォルダーだけを閉じる");
    const result = await client.request("terminal.closeAll", {
      paths: [folder],
    });
    assert.equal(result.confirmationRequired, undefined);
    assert.deepEqual(result.closedIds.sort(), targets.sort());
    assert.deepEqual(result.failedIds, []);
    assert.deepEqual(await terminalIds(client), [kept]);
  }));

async function launchTeam(client, root, cwd) {
  const cli = await registerScriptedCli(client, root);
  const worker = await registerLifecycleCli(client, root, "report-later");
  const candidate = {
    id: "worker-cli",
    cli: worker,
    model: "",
    tools: [],
    minimum: "",
  };
  const { saved } = await client.request("teams.create", {
    definition: {
      name: "Close all team",
      description: "",
      instruction: "",
      parent: { ...candidate, id: "parent", cli },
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
          candidates: { high: [], medium: [candidate], low: [] },
        },
      ],
    },
  });
  const events = await client.events();
  await events.waitFor((event) => event.type === "snapshot");
  const { terminal } = await client.request("team.launch", {
    teamId: saved.id,
    cwd,
  });
  const parent = await client.terminal(terminal.id);
  await parent.output("ACTOR_PROMPT:");
  const delegated = await actorCommand(parent, "delegate", [
    "delegate",
    "--role",
    "Worker",
    "--difficulty",
    "medium",
    "--title",
    "Worker task",
    "--worktree",
    "new",
    "--body",
    "Work on the task.",
  ]);
  const { child } = await events.waitFor(
    (event) =>
      event.type === "teams.child.updated" &&
      event.child.id === delegated.data.child &&
      event.child.state === "running" &&
      event.child.terminalId,
  );
  await (await client.terminal(child.terminalId)).output("LIFECYCLE_WORKING");
  await parent.input(
    JSON.stringify({ id: "working", hook: "UserPromptSubmit" }) + "\r",
  );
  await events.waitFor(
    (event) =>
      event.type === "terminal.updated" &&
      event.terminal.id === terminal.id &&
      event.terminal.cliStatus?.state === "active",
  );
  return { parentId: terminal.id, child, events };
}

test("確認後にコマンドが始まった場合は閉じずに再確認し、確定後も子のworktreeを残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("親と子を別のworktreeで起動する");
    const repo = join(dataRoot, "repository");
    await mkdir(repo);
    await linkGit(join(dataRoot, "bin"));
    const git = (...args) =>
      execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-b", "main");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@localhost",
      "commit",
      "--allow-empty",
      "-m",
      "Initial commit",
    );
    const { parentId, child, events } = await launchTeam(
      client,
      dataRoot,
      repo,
    );
    assert.ok(child.cwd && child.cwd !== repo);
    const first = await createShell(client, repo);
    const next = await createShell(client, repo);
    await startCommand(client, first);

    const targets = [first, next, parentId].sort();
    const close = (confirmedIds) =>
      client.request("terminal.closeAll", { paths: [repo], confirmedIds });
    async function assertPreview(result, expectedWorking) {
      assert.equal(result.confirmationRequired, true);
      assert.equal(result.totalCount, targets.length);
      assert.deepEqual(result.closedIds, []);
      const ids = result.working.map(({ id, state }) => {
        assert.equal(state, "running");
        return id;
      });
      assert.deepEqual(ids.sort(), expectedWorking.sort());
      assert.deepEqual(
        await terminalIds(client),
        [...targets, child.terminalId].sort(),
      );
      const { children } = await client.request("teams.children");
      assert.equal(
        children.find(({ id }) => id === child.id)?.state,
        "running",
      );
      return ids;
    }

    stage("確認を求めた時点では何も閉じない");
    const initial = await assertPreview(await close(), [
      first,
      parentId,
      child.id,
    ]);
    stage("確認していない作業が始まったら一覧を更新する");
    await startCommand(client, next);
    const updated = await assertPreview(await close(initial), [
      ...initial,
      next,
    ]);

    stage("最新の確認で対象を閉じ、子を停止してworktreeを残す");
    const closed = await close(updated);
    assert.deepEqual(closed.closedIds.sort(), targets);
    assert.deepEqual(closed.failedIds, []);
    const remaining = await terminalIds(client);
    for (const id of targets) assert.ok(!remaining.includes(id));
    await events.waitFor(
      (event) =>
        event.type === "teams.child.updated" &&
        event.child.id === child.id &&
        event.child.state === "stopped",
    );
    assert.ok((await stat(child.cwd)).isDirectory());
  }));
