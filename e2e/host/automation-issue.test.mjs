import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { registerScriptedCli } from "../../verification/host/scripted-definition.mjs";
import { linkGit } from "../../verification/host/environment.mjs";
import { runHostTest } from "../../verification/host/process.mjs";
import { forgeFixture } from "../../verification/host/forge-fixture.mjs";
import {
  automationDefinition,
  delivered,
  launchedRun,
  plainOutput,
  registerAutomationCli,
} from "../../verification/host/automation-definition.mjs";

async function setup(t, client, dataRoot) {
  const forge = await forgeFixture(t, dataRoot);
  await client.request("forge.token.set", {
    origin: forge.origin,
    token: forge.token,
  });
  const cli = await registerAutomationCli(client, dataRoot);
  const definition = automationDefinition(cli, forge.repository, {
    issue: { label: "agent-ready" },
  });
  const { automation } = await client.request("automation.save", {
    definition,
  });
  return { forge, automation };
}

async function waitAutomation(client, id, predicate) {
  const events = await client.events();
  await events.waitFor((event) => event.type === "snapshot");
  for (;;) {
    const seen = events.values.length;
    const automation = (
      await client.request("automation.list")
    ).automations.find((item) => item.id === id);
    if (predicate(automation)) return automation;
    await events.waitFor(() => events.values.length > seen);
  }
}

test("他の人が付けたIssueのlabelでは自動化を始めない", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const { forge, automation } = await setup(t, client, dataRoot);
    const at = Date.now();
    forge.state.marks = [
      { number: 1, login: "someone-else", at },
      { number: 2, login: "owner", at: at + 1 },
    ];
    stage("古い他の人のlabelを飛ばして自分のIssueだけを始める");
    client = await restart();
    const run = await launchedRun(client, automation.id);
    assert.equal(run.issue.number, 2);
    assert.equal(
      (await client.request("automation.history", { id: automation.id })).runs
        .length,
      1,
    );
  }));

test("Issueから親CLIが未設定のチームを実行すると設定の案内を残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { forge, automation } = await setup(t, client, dataRoot);
    const team = await client.request("teams.create", {
      template: "development",
      language: "ja",
    });
    await client.request("teams.settings", {
      defaultTeam: team.saved.id,
      limits: {},
    });
    await client.request("automation.save", {
      id: automation.id,
      definition: {
        ...automation,
        target: { kind: "team", teamId: team.saved.id },
      },
    });
    forge.state.marks = [{ number: 1, login: "owner", at: Date.now() }];
    client = await restart();
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    for (;;) {
      const seen = events.values.length;
      const { runs } = await client.request("automation.history", {
        id: automation.id,
      });
      if (runs[0]?.launchError) {
        assert.equal(
          runs[0].launchError,
          "This team has no orchestrator CLI. Edit the team and choose one.",
        );
        assert.equal(runs[0].terminalId, undefined);
        break;
      }
      await events.waitFor(() => events.values.length > seen);
    }
  }));

test("自分のIssueのlabelからworktreeで指示を渡し、前の作業が終わってから次を始める", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stage }) => {
    const { forge, automation } = await setup(t, client, dataRoot);
    const at = Date.now();
    forge.state.marks = [
      { number: 1, login: "owner", at },
      { number: 2, login: "owner", at: at + 1 },
    ];
    stage("Host起動時に古いlabelから順に作業を始める");
    client = await restart();
    const first = await launchedRun(
      client,
      automation.id,
      (run) => run.issue?.number === 1,
    );
    let terminal = await client.terminal(first.terminalId);
    const body = await delivered(terminal);
    assert.match(body, /Work on issue #1\./u);
    assert.match(body, /iori issue show 1/u);
    assert.match(body, /iori pr create --issue 1/u);
    assert.equal(body.includes("Issue body"), false);
    assert.equal(body.includes(forge.token), false);
    const running = (await client.request("terminal.list")).terminals.find(
      (item) => item.id === first.terminalId,
    );
    assert.equal(running.cwd, join(dataRoot, "repository-1-issue-1"));
    assert.equal(
      (await client.request("automation.history", { id: automation.id })).runs
        .length,
      1,
    );
    stage("作業中の次の見回りは、Forgeが復帰しても次のIssueを始めない");
    forge.state.unreachable = true;
    client = await restart();
    await waitAutomation(
      client,
      automation.id,
      (item) => item.issueError?.reason === "unreachable",
    );
    forge.state.unreachable = false;
    await waitAutomation(client, automation.id, (item) => !item.issueError);
    assert.equal(
      (await client.request("automation.history", { id: automation.id })).runs
        .length,
      1,
    );
    terminal = await client.terminal(first.terminalId);
    stage("前のCLIの終了hookを受けて、次の見回りで次のIssueを始める");
    await terminal.input(JSON.stringify({ id: "done", hook: "Stop" }) + "\r");
    await terminal.output("ACTOR_HOOK:done");
    const completed = (await client.request("terminal.list")).terminals.find(
      (item) => item.id === first.terminalId,
    ).cliStatus.since;
    client = await restart();
    const second = await launchedRun(
      client,
      automation.id,
      (run) => run.issue?.number === 2,
    );
    assert.ok(second.startedAt >= completed);
    assert.equal(
      (await client.request("automation.history", { id: automation.id })).runs
        .length,
      2,
    );
  }));

test("remoteの無いフォルダーでIssueからの実行を有効にして保存すると再起動なしでno-remoteになる", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    await linkGit(join(dataRoot, "bin"));
    const repo = join(dataRoot, "local-repo");
    await mkdir(repo);
    execFileSync("git", ["-C", repo, "init", "-b", "main"], { stdio: "pipe" });
    const cli = await registerAutomationCli(client, dataRoot);
    const { automation } = await client.request("automation.save", {
      definition: automationDefinition(cli, repo, {
        issue: { label: "agent-ready" },
      }),
    });
    const updated = await waitAutomation(
      client,
      automation.id,
      (item) => item?.issueError === "no-remote",
    );
    assert.equal(updated.issueError, "no-remote");
  }));

test("有効なAutomationのラベル変更前に付いていたラベルは拾わない", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { forge, automation } = await setup(t, client, dataRoot);
    await client.request("automation.save", {
      id: automation.id,
      definition: { ...automation, issue: { label: "other" } },
    });
    const at = Date.now();
    client = await restart({
      whileStopped: () => {
        const db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
        try {
          db.prepare(
            "UPDATE automation_issue_start SET started_at = ? WHERE automation_id = ?",
          ).run(at - 3000, automation.id);
        } finally {
          db.close();
        }
      },
    });
    forge.state.marks = [
      { number: 1, login: "owner", at: at - 2000 },
      { number: 2, login: "owner", at: Date.now() + 1000 },
    ];
    await client.request("automation.save", {
      id: automation.id,
      definition: automation,
    });
    assert.equal((await launchedRun(client, automation.id)).issue.number, 2);
  }));

async function failedSetup(t, client, dataRoot, restart, team = false) {
  const { forge, automation } = await setup(t, client, dataRoot);
  if (team) {
    const cli = await registerScriptedCli(client, dataRoot, {
      resumable: true,
      capturePrompts: true,
    });
    const { saved } = await client.request("teams.create", {
      definition: {
        name: "Issue",
        description: "",
        instruction: "Original instructions.",
        parent: { id: "parent", cli, model: "", minimum: "", tools: [] },
        roles: [],
      },
    });
    await client.request("automation.save", {
      id: automation.id,
      definition: { ...automation, target: { kind: "team", teamId: saved.id } },
    });
  }
  await client.request("repository.git.set", {
    path: forge.repository,
    setupCommand: "if [ ! -f .attempt ]; then printf x > .attempt; exit 23; fi",
  });
  forge.state.marks = [{ number: 1, login: "owner", at: Date.now() }];
  client = await restart();
  const events = await client.events();
  await events.waitFor((event) => event.type === "snapshot");
  const run = await launchedRun(client, automation.id);
  const terminal = (await client.request("terminal.list")).terminals.find(
    (value) => value.id === run.terminalId,
  );
  if (terminal.setup?.state !== "failed")
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === run.terminalId &&
        event.terminal.setup?.state === "failed",
    );
  return { automation, run, client };
}

test("Issueの準備に失敗したタブを残してもWebhookが起動し、履歴に失敗が残る", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { automation, client: current } = await failedSetup(
      t,
      client,
      dataRoot,
      restart,
    );
    const { automation: updated } = await current.request("automation.save", {
      id: automation.id,
      definition: { ...automation, webhook: { scope: "local" } },
    });
    const { webhook } = await current.request("automation.list");
    const response = await fetch(
      `http://127.0.0.1:${webhook.port}/hooks/${automation.id}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${updated.webhookToken}` },
      },
    );
    assert.equal((await response.json()).status, "started");
    const { runs } = await current.request("automation.history", {
      id: automation.id,
    });
    assert.equal(
      runs.find((run) => run.trigger === "issue").setupFailure.exitCode,
      23,
    );
  }));

for (const action of ["retry", "skip"])
  test(`Issueの準備失敗後にデーモンを再起動しても${action}で指示が届く`, (t) =>
    runHostTest(t, async ({ client, dataRoot, restart, stop, start }) => {
      const { run, automation } = await failedSetup(
        t,
        client,
        dataRoot,
        restart,
      );
      await stop({ stopDaemon: true });
      if (action === "skip") {
        // Existing installations saved only the delivery path in the launch command.
        const db = new DatabaseSync(join(dataRoot, "iori-host", "host.sqlite"));
        try {
          db.prepare(
            "UPDATE terminal_setups SET value_json=json_remove(value_json, '$.automation') WHERE terminal_id = ?",
          ).run(run.terminalId);
        } finally {
          db.close();
        }
      }
      client = await start();
      await client.request("terminal.setup", {
        terminalId: run.terminalId,
        action,
      });
      const terminal = await client.terminal(run.terminalId);
      const screen = await terminal.waitFor(
        ({ output }) =>
          output.includes("AUTOMATION_READY") || output.includes("ENOENT"),
      );
      assert.doesNotMatch(screen.output, /ENOENT/u);
      const body = await delivered(terminal);
      assert.ok(body.includes(automation.instruction));
      assert.ok(body.includes("Work on issue #1."));
    }));

test("Issueの準備失敗後にデーモンを再起動しても親にチームとIssue両方の指示が届く", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart, stop, start }) => {
    const { run } = await failedSetup(t, client, dataRoot, restart, true);
    await stop({ stopDaemon: true });
    client = await start();
    await client.request("terminal.setup", {
      terminalId: run.terminalId,
      action: "skip",
    });
    const terminal = await client.terminal(run.terminalId);
    const output = await terminal.output("ACTOR_PROMPT:");
    const text = plainOutput(output);
    assert.equal(text.split("ACTOR_INSTRUCTIONS:").length - 1, 1);
    assert.match(text, /ACTOR_INSTRUCTIONS:.*Original instructions\./u);
    assert.equal(text.split("ACTOR_INPUT:").length - 1, 1);
    const request =
      /ACTOR_INPUT:"Read (\S+) and follow its instructions\."/u.exec(text);
    assert.ok(request);
    assert.match(await readFile(request[1], "utf8"), /Work on issue #1\./u);
  }));
