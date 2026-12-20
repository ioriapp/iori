import {
  actorCommand,
  registerScriptedCli,
} from "../../verification/host/scripted-definition.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runHostTest } from "../../verification/host/process.mjs";
import {
  registerAutomationCli,
  delivered,
  launchedRun,
} from "../../verification/host/automation-definition.mjs";

async function setup(client, dataRoot, enabled = true) {
  const cli = await registerAutomationCli(client, dataRoot);
  const definition = {
    name: "Webhook",
    instruction: "Handle the received data.",
    cwd: dataRoot,
    target: {
      kind: "cli",
      candidate: { id: "webhook-cli", cli, model: "", tools: [], minimum: "" },
    },
    schedule: { kind: "manual" },
    webhook: { scope: "local" },
    missed: "skip",
    enabled,
  };
  const { automation } = await client.request("automation.save", {
    definition,
  });
  const { webhook } = await client.request("automation.list");
  assert.ok(webhook && !webhook.error);
  return {
    automation,
    definition,
    url: `http://127.0.0.1:${webhook.port}/hooks/${automation.id}`,
  };
}

const post = (url, token, body = '{"message":"hello"}') =>
  fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Cookie: "private-cookie",
      "Proxy-Authorization": "private-proxy",
      "Content-Type": "application/json",
    },
    body,
  });

test("WebhookはBearer tokenを確認し、秘密を除いた受信内容を履歴に残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("Webhook付きの自動化を登録する");
    const { automation, url } = await setup(client, dataRoot);
    stage("誤ったtokenを拒否し履歴を増やさない");
    assert.equal((await post(url, "wrong-token")).status, 401);
    assert.deepEqual(
      (await client.request("automation.history", { id: automation.id })).runs,
      [],
    );
    stage("正しいtokenの受信を履歴で読む");
    const response = await post(
      `${url}?tag=one&tag=two`,
      automation.webhookToken,
    );
    assert.equal(response.status, 202);
    const result = await response.json();
    assert.equal(result.status, "started");
    const { received } = await client.request("automation.received", {
      id: result.run,
    });
    assert.equal(received.body, '{"message":"hello"}');
    assert.deepEqual(received.query.tag, ["one", "two"]);
    assert.equal(received.headers.authorization, undefined);
    assert.equal(received.headers.cookie, undefined);
    assert.equal(received.headers["proxy-authorization"], undefined);
    assert.ok(!JSON.stringify(received).includes(automation.webhookToken));
  }));

test("Webhookで起動したCLIに本文が届き、認証tokenは渡らない", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("Webhook付きの自動化を登録する");
    const { automation, url } = await setup(client, dataRoot);
    stage("正しいtokenで本文を送る");
    const response = await post(url, automation.webhookToken);
    assert.equal(response.status, 202);
    const result = await response.json();
    assert.equal(result.status, "started");
    const run = await launchedRun(
      client,
      automation.id,
      (item) => item.id === result.run,
    );
    assert.ok(run?.terminalId, run?.launchError);
    stage("CLIのPTYで受信本文を読む");
    const terminal = await client.terminal(run.terminalId);
    const body = await delivered(terminal);
    assert.ok(body.includes("hello"));
    assert.ok(!body.includes(automation.webhookToken));
    assert.ok(!body.includes("private-cookie"));
    assert.ok(!body.includes("private-proxy"));
  }));

test("Webhookのtoken再生成で古いtokenを拒否する", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    stage("Webhook付きの自動化を登録する");
    const { automation, url } = await setup(client, dataRoot, false);
    const { automation: updated } = await client.request(
      "automation.regenerateToken",
      { id: automation.id },
    );
    stage("古いtokenを拒否し新しいtokenを受理する");
    assert.equal((await post(url, automation.webhookToken)).status, 401);
    assert.equal((await post(url, updated.webhookToken)).status, 202);
  }));

test("Webhookは作業中の受信を飛ばして履歴に理由だけを残す", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { automation, url } = await setup(client, dataRoot);
    const first = await (await post(url, automation.webhookToken)).json();
    const run = await launchedRun(
      client,
      automation.id,
      (run) => run.id === first.run,
    );
    await delivered(await client.terminal(run.terminalId));
    stage("作業中の受信は新しいCLIを起動しない");
    const skipped = await (
      await post(url, automation.webhookToken, "second delivery")
    ).json();
    assert.equal(skipped.status, "skipped");
    assert.equal(skipped.reason, "busy");
    const saved = (
      await client.request("automation.history", { id: automation.id })
    ).runs.find((run) => run.id === skipped.run);
    assert.equal(saved.terminalId, undefined);
    assert.equal(saved.reason, "busy");
    assert.equal(saved.receivedOmitted, true);
    await assert.rejects(
      client.request("automation.received", { id: skipped.run }),
      /invalid_request/u,
    );
    const files = await readdir(
      join(dataRoot, "iori-host", "automation-files", automation.id),
    );
    assert.deepEqual(
      files.filter((file) => file.endsWith(".received.json")),
      [first.run + ".received.json"],
    );
  }));

test("バックグラウンド処理が終わるまでWebhookの次の実行を飛ばす", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const script = fileURLToPath(
      new URL("../../verification/host/automation-cli.mjs", import.meta.url),
    );
    await writeFile(
      join(dataRoot, "bin", "claude"),
      `#!/bin/sh\nexec '${process.execPath}' '${script}' "$@"\n`,
      { mode: 0o755 },
    );
    const { automation, url, definition } = await setup(client, dataRoot);
    await client.request("automation.save", {
      id: automation.id,
      definition: {
        ...definition,
        target: {
          kind: "cli",
          candidate: {
            id: "claude",
            cli: "claude",
            model: "",
            tools: [],
            minimum: "",
          },
        },
      },
    });
    const first = await (await post(url, automation.webhookToken)).json();
    const run = await launchedRun(
      client,
      automation.id,
      (item) => item.id === first.run,
    );
    const terminal = await client.terminal(run.terminalId);
    await delivered(terminal);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await terminal.input(
      JSON.stringify({
        hook: "Stop",
        id: "background",
        payload: {
          background_tasks: [{ status: "running", command: "build" }],
        },
      }) + "\r",
    );
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === run.terminalId &&
        event.terminal.cliStatus?.state === "done" &&
        event.terminal.cliStatus.backgroundTasks?.length === 1,
    );
    const skipped = await (await post(url, automation.webhookToken)).json();
    assert.equal(skipped.status, "skipped");
    assert.equal(skipped.reason, "busy");
    await terminal.input(
      JSON.stringify({
        hook: "Stop",
        id: "finished",
        payload: { background_tasks: [] },
      }) + "\r",
    );
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === run.terminalId &&
        event.terminal.cliStatus?.state === "done" &&
        !event.terminal.cliStatus.backgroundTasks?.length,
    );
    const next = await (await post(url, automation.webhookToken)).json();
    assert.equal(next.status, "started");
  }));

test("後の手動実行が完了しても前の会話が作業中ならWebhookを飛ばす", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, url } = await setup(client, dataRoot);
    const first = await (await post(url, automation.webhookToken)).json();
    const firstRun = await launchedRun(
      client,
      automation.id,
      (item) => item.id === first.run,
    );
    await delivered(await client.terminal(firstRun.terminalId));
    const { run: manual } = await client.request("automation.run", {
      id: automation.id,
    });
    const terminal = await client.terminal(manual.terminalId);
    await delivered(terminal);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await terminal.input(JSON.stringify({ hook: "Stop", id: "done" }) + "\r");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === manual.terminalId &&
        event.terminal.cliStatus?.state === "done",
    );
    const next = await (await post(url, automation.webhookToken)).json();
    assert.equal(next.status, "skipped");
    assert.equal(next.reason, "busy");
  }));

test("CLIの終了後に届いたWebhookは新しい会話を起動する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, url } = await setup(client, dataRoot);
    const first = await (await post(url, automation.webhookToken)).json();
    const run = await launchedRun(
      client,
      automation.id,
      (item) => item.id === first.run,
    );
    const terminal = await client.terminal(run.terminalId);
    await delivered(terminal);
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    await terminal.input(JSON.stringify({ exit: true }) + "\r");
    await events.waitFor(
      (event) =>
        event.type === "terminal.updated" &&
        event.terminal.id === run.terminalId &&
        !event.terminal.cli,
    );
    const response = await post(url, automation.webhookToken);
    assert.equal(response.status, 202);
    const next = await response.json();
    assert.equal(next.status, "started");
    const nextRun = await launchedRun(
      client,
      automation.id,
      (item) => item.id === next.run,
    );
    assert.notEqual(nextRun.terminalId, run.terminalId);
  }));

test("WebhookはPOSTとBearer認証、UTF-8の本文の上限を確認する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, url } = await setup(client, dataRoot, false);
    const authorization = `Bearer ${automation.webhookToken}`;
    assert.equal((await fetch(url)).status, 405);
    assert.equal(
      (
        await fetch(`${url}?token=${automation.webhookToken}`, {
          method: "POST",
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await fetch(url, {
          method: "POST",
          headers: { Authorization: authorization },
          body: Buffer.from([0xff]),
        })
      ).status,
      415,
    );
    assert.equal(
      (
        await fetch(url, {
          method: "POST",
          headers: { Authorization: authorization },
          body: "x".repeat(1024 * 1024 + 1),
        })
      ).status,
      413,
    );
    assert.deepEqual(
      (await client.request("automation.history", { id: automation.id })).runs,
      [],
    );
    assert.equal(
      (
        await fetch(url, {
          method: "POST",
          headers: { Authorization: `bearer ${automation.webhookToken}` },
          body: "",
        })
      ).status,
      202,
    );
  }));

test("Webhookの設定とtokenは無効化とHost再起動の後も保持する", (t) =>
  runHostTest(t, async ({ client, dataRoot, restart }) => {
    const { automation, definition, url } = await setup(
      client,
      dataRoot,
      false,
    );
    await client.request("automation.save", {
      id: automation.id,
      definition: { ...definition, webhook: undefined },
    });
    await assert.rejects(post(url, automation.webhookToken), /fetch failed/u);
    const restored = await client.request("automation.save", {
      id: automation.id,
      definition,
    });
    assert.equal(
      restored.automation.webhookToken === automation.webhookToken,
      true,
    );
    client = await restart();
    const { webhook } = await client.request("automation.list");
    const response = await post(
      `http://127.0.0.1:${webhook.port}/hooks/${automation.id}`,
      automation.webhookToken,
    );
    assert.equal(response.status, 202);
    assert.equal((await response.json()).reason, "disabled");
  }));

test("Webhookの自動化を削除すると受信本文も削除する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, url } = await setup(client, dataRoot);
    const { run } = await (await post(url, automation.webhookToken)).json();
    const started = await launchedRun(
      client,
      automation.id,
      (item) => item.id === run,
    );
    const terminal = await client.terminal(started.terminalId);
    assert.ok((await delivered(terminal)).includes("hello"));
    const directory = join(
      dataRoot,
      "iori-host",
      "automation-files",
      automation.id,
    );
    assert.ok((await readdir(directory)).some((file) => file.endsWith(".md")));
    assert.equal(
      (await client.request("automation.received", { id: run })).received.body,
      '{"message":"hello"}',
    );
    await client.request("automation.delete", { id: automation.id });
    await assert.rejects(
      client.request("automation.received", { id: run }),
      /Host request failed/u,
    );
    assert.equal((await client.request("automation.list")).webhook, undefined);
    const files = await readdir(directory);
    assert.equal(
      files.some((file) => file.endsWith(".received.json")),
      false,
    );
    assert.equal(
      files.some((file) => file.endsWith(".md")),
      false,
    );
  }));

test("Webhookのportが使えなくても設定を保ち、一覧を開き直すと受信へ戻る", (t) =>
  runHostTest(t, async ({ client, dataRoot, stage }) => {
    const { automation, definition, url } = await setup(
      client,
      dataRoot,
      false,
    );
    await client.request("automation.save", {
      id: automation.id,
      definition: { ...definition, webhook: undefined },
    });
    const blocker = createServer();
    await new Promise((resolve, reject) =>
      blocker
        .once("error", reject)
        .listen(Number(new URL(url).port), "127.0.0.1", resolve),
    );
    t.after(() => new Promise((resolve) => blocker.close(resolve)));
    await client.request("automation.save", { id: automation.id, definition });
    assert.equal(
      (await client.request("automation.list")).webhook.error,
      "port",
    );
    stage("portを空けて一覧から待受を再試行する");
    await new Promise((resolve) => blocker.close(resolve));
    const events = await client.events();
    await events.waitFor((event) => event.type === "snapshot");
    for (;;) {
      const seen = events.values.length;
      const { webhook } = await client.request("automation.list");
      if (!webhook.error) break;
      await events.waitFor(() => events.values.length > seen);
    }
    assert.equal((await post(url, automation.webhookToken)).status, 202);
  }));

test("Webhookの受信元をこのマシンだけに替えるとLAN側からは接続できない", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, definition, url } = await setup(
      client,
      dataRoot,
      false,
    );
    const address = Object.values(networkInterfaces())
      .flat()
      .find((value) => value.family === "IPv4" && !value.internal)?.address;
    assert.ok(address, "Linuxの検証HostのLANアドレスを使う");
    const lanUrl = new URL(url);
    lanUrl.hostname = address;
    await client.request("automation.save", {
      id: automation.id,
      definition: { ...definition, webhook: { scope: "lan" } },
    });
    assert.equal(
      (await post(lanUrl.href, automation.webhookToken)).status,
      202,
    );
    await client.request("automation.save", { id: automation.id, definition });
    const { automation: lan } = await client.request("automation.save", {
      definition: { ...definition, name: "LAN", webhook: { scope: "lan" } },
    });
    assert.equal(
      (await post(lanUrl.href, automation.webhookToken)).status,
      403,
    );
    await client.request("automation.delete", { id: lan.id });
    await assert.rejects(
      post(lanUrl.href, automation.webhookToken),
      /fetch failed/u,
    );
    assert.equal((await post(url, automation.webhookToken)).status, 202);
  }));

test("Webhookで受けた秘密を含むヘッダーは値だけを[redacted]にして渡す", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, url } = await setup(client, dataRoot);
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${automation.webhookToken}`,
        "X-Gitlab-Token": "gitlab-secret-value",
        "X-Hub-Signature-256": "sha256=hub-signature-value",
        "X-GitHub-Event": "push",
        "Content-Type": "application/json",
      },
      body: '{"event":"push"}',
    });
    assert.equal(response.status, 202);
    const result = await response.json();
    assert.equal(result.status, "started");
    const run = await launchedRun(
      client,
      automation.id,
      (item) => item.id === result.run,
    );
    assert.ok(run?.terminalId, run?.launchError);
    const instruction = await delivered(await client.terminal(run.terminalId));
    assert.ok(!instruction.includes("gitlab-secret-value"));
    assert.ok(!instruction.includes("hub-signature-value"));
    assert.ok(instruction.includes('"x-gitlab-token":"[redacted]"'));
    assert.ok(instruction.includes('"x-hub-signature-256":"[redacted]"'));
    assert.ok(instruction.includes('"x-github-event":"push"'));
    const { received } = await client.request("automation.received", {
      id: result.run,
    });
    assert.equal(received.headers["x-gitlab-token"], "[redacted]");
    assert.equal(received.headers["x-hub-signature-256"], "[redacted]");
    assert.equal(received.headers["x-github-event"], "push");
  }));

for (const handoff of [false, true])
  test(`Webhookは${handoff ? "引き継ぎ後の親" : "親が完了しても子"}の作業中に二重起動しない`, (t) =>
    runHostTest(t, async ({ client, dataRoot }) => {
      const { automation, url, definition } = await setup(client, dataRoot);
      const cli = await registerScriptedCli(client, dataRoot, {
        resumable: true,
      });
      const candidate = {
        id: "worker-cli",
        cli,
        model: "",
        tools: [],
        minimum: "",
      };
      const { saved } = await client.request("teams.create", {
        definition: {
          name: "Workers",
          description: "",
          instruction: "",
          parent: { ...candidate, id: "parent" },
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
      await client.request("automation.save", {
        id: automation.id,
        definition: {
          ...definition,
          target: { kind: "team", teamId: saved.id },
        },
      });
      const { run } = await client.request("automation.run", {
        id: automation.id,
      });
      const parent = await client.terminal(run.terminalId);
      await parent.output("ACTOR_PROMPT:");
      if (handoff) {
        const conversationId = (
          await client.request("terminal.list")
        ).terminals.find(
          (value) => value.id === run.terminalId,
        ).teamConversation;
        assert.equal(run.conversationId, conversationId);
        let expectedTerminalId = run.terminalId;
        let next;
        // A second handoff retires even the original parent's saved screen.
        for (let generation = 0; generation < 2; generation++) {
          const { terminal } = await client.request("team.handoff", {
            conversationId,
            expectedTerminalId,
          });
          expectedTerminalId = terminal.id;
          next = await client.terminal(terminal.id);
          await next.output("ACTOR_PROMPT:");
        }
        const { runs } = await client.request("automation.history", {
          id: automation.id,
        });
        assert.equal(runs[0].terminalId, expectedTerminalId);
        await next.input(
          JSON.stringify({ id: "start", hook: "UserPromptSubmit" }) + "\r",
        );
        await next.output("ACTOR_HOOK:start");
      } else {
        await actorCommand(parent, "delegate", [
          "delegate",
          "--role",
          "Worker",
          "--difficulty",
          "medium",
          "--title",
          "Work",
          "--worktree",
          "parent",
          "--body",
          "Work.",
        ]);
        await parent.input(JSON.stringify({ id: "stop", hook: "Stop" }) + "\r");
        await parent.output("ACTOR_HOOK:stop");
      }
      const skipped = await (await post(url, automation.webhookToken)).json();
      assert.equal(skipped.reason, "busy");
    }));

test("スキップしたWebhookは本文を保存せず履歴を新しい順にページで取得する", (t) =>
  runHostTest(t, async ({ client, dataRoot }) => {
    const { automation, url } = await setup(client, dataRoot, false);
    const { id, webhookToken } = automation;
    const ids = [];
    for (let index = 0; index < 3; index++)
      ids.unshift(
        (await (await post(url, webhookToken, "x".repeat(1024 * 1024))).json())
          .run,
      );
    const page = await client.request("automation.history", { id, limit: 2 });
    assert.deepEqual(
      page.runs.map((run) => run.id),
      ids.slice(0, 2),
    );
    assert.equal(page.before, ids[1]);
    const last = await client.request("automation.history", {
      id,
      before: page.before,
      limit: 2,
    });
    assert.deepEqual(
      last.runs.map((run) => run.id),
      ids.slice(2),
    );
    assert.equal(last.before, undefined);
    const files = await readdir(
      join(dataRoot, "iori-host", "automation-files", id),
    ).catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    assert.deepEqual(files, []);
  }));
