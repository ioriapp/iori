import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  watch,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  decodeFrame,
  type Event,
  type Candidate,
  type TeamParamsByMethod,
  type ResultByMethod,
  type Response,
} from "@iori/protocol";
import type {
  HostServices,
  MethodRequest,
  RequestContext,
} from "../handlers/context.ts";
import { handleTeams } from "../handlers/teams.ts";
import { HostStore } from "../store.ts";
import { stopTerminalDaemon } from "../terminal/daemon/launch.ts";
import { TerminalManager } from "../terminal/manager.ts";
import { TeamManager } from "./manager.ts";
import { LocalTeamCommand } from "./local-command.ts";

const context = () => ({ clientPublicKey: "test", operationId: randomUUID() });

test(
  "後任に未配送の指示と直近の回答を一度だけ届け、5世代の原文と添付は同じタスク内で参照できる",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-task-messages-"));
    const store = new HostStore(join(root, "host.sqlite"));
    const events: Event[] = [];
    const publish = (event: Event) => events.push(event);
    const terminals = await TerminalManager.create(store, publish, root);
    const teams = await TeamManager.create(store, terminals, root, publish);
    const command = terminals.onTeamCommand!;
    const receiver = new LocalTeamCommand((caller, message) =>
      command(caller, message),
    );
    await mkdir(join(root, "mailbox"));
    await receiver.listen(join(root, "mailbox"));
    t.after(async () => {
      await receiver.close();
      await teams.close();
      await terminals.close();
      await stopTerminalDaemon(root);
      store.close();
      await rm(root, { recursive: true, force: true });
    });
    const actor = join(root, "actor.mjs");
    await writeFile(
      actor,
      `import {createInterface} from "node:readline";
 import {appendFileSync,readFileSync} from "node:fs";
 process.stdin.setRawMode(true);
 const input=createInterface({input:process.stdin,terminal:false});
 process.stdout.write("\\x1b[?2004h");
 for await(const line of input) {
 const path=line.match(/Then open the file (.+?delegation-.+?) with your file-reading tool/u)?.[1];
 if(path) appendFileSync("prompts",JSON.stringify([line,readFileSync(path,"utf8")])+"\\n");
 }`,
    );
    const nextPrompt = async (index: number) => {
      const changes = watch(root);
      try {
        for (;;) {
          const line = (
            await readFile(join(root, "prompts"), "utf8").catch(() => "")
          ).split("\n")[index];
          if (line) return JSON.parse(line) as [string, string];
          await changes.next();
        }
      } finally {
        await changes.return?.();
      }
    };
    const added = await terminals.saveSimpleCliDefinition(context(), {
      name: "Agent",
      command: `'${process.execPath}' '${actor}'`,
      modelArgument: "",
    });
    assert.ok(added.ok && "cliId" in added.result);
    const parent: Candidate = {
      id: "parent",
      cli: added.result.cliId,
      model: "",
      tools: [],
      minimum: "",
    };
    const team = store.teamOperation(context(), "teams.create", {
      definition: {
        name: "Messages",
        description: "",
        instruction: "",
        parent,
        roles: [
          {
            id: "worker",
            name: "Worker",
            when: "work",
            limit: "1",
            reuse: false,
            split: false,
            instruction: "",
            request: "",
            report: "",
            candidates: {
              high: [],
              medium: [{ ...parent, id: "worker" }],
              low: [],
            },
          },
        ],
      },
    });
    assert.ok(team.ok);
    const launch = await teams.launch(context(), team.result.saved.id, root);
    assert.ok(launch.ok);
    const conversation = launch.result.terminal.teamConversation!;
    const cli = async (child?: string) => {
      const route = await receiver.register({ conversation, child });
      return async (...args: string[]) => {
        const { stdout } = await promisify(execFile)(
          join(route.env.IORI_COMMAND_BIN!, "iori"),
          [...args, "--json"],
          { cwd: root, env: { ...process.env, ...route.env } },
        );
        return JSON.parse(stdout).data;
      };
    };
    const run = await cli();
    await writeFile(join(root, "log.txt"), "first\n記録\nlast");
    const attach = ["--attach", "log.txt", "--attach-title", "log"];
    const delegate = (title: string, ...args: string[]) =>
      run(
        "delegate",
        "--title",
        title,
        "--worktree",
        "parent",
        "--role",
        "Worker",
        "--difficulty",
        "medium",
        "--body",
        title,
        ...attach,
        ...args,
      );
    const image = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    await writeFile(join(root, "sample.png"), image);
    const first = await delegate("initial", "--attach", "sample.png");
    await nextPrompt(0);
    const other = await delegate("other");
    await run(
      "send",
      other.child,
      "--kind",
      "answer",
      "--body",
      "queued answer",
    );
    const worker = await cli(first.child);
    await worker("ask", "--body", "which? ", ...attach);
    await run(
      "send",
      first.child,
      "--kind",
      "answer",
      "--body",
      "first answer",
      ...attach,
    );
    await worker("report", "--body", "old report", ...attach);
    const next = await run(
      "send",
      first.child,
      "--kind",
      "revise",
      "--body",
      "fix it",
    );
    const [, queued] = await nextPrompt(1);
    assert.equal(queued.split("queued answer").length, 2);
    await run("stop", other.child);
    const [, revision] = await nextPrompt(2);
    assert.equal(revision.split("first answer").length, 2);
    assert.equal(revision.split("fix it").length, 2);
    assert.match(revision, /which\?/u);
    assert.equal(
      store.teamTasks().find((task) => task.id === first.task)?.revisions
        .length,
      1,
    );
    const sizes: number[] = [];
    let current = next;
    for (let i = 0; i < 5; i++) {
      const prior = await cli(current.child);
      await prior("report", "--body", "message-body".repeat(100));
      current = await delegate("step " + i, "--continue", first.task);
      const [prompt, text] = await nextPrompt(i + 3);
      assert.ok(text.includes("step " + i));
      assert.equal(text.split("message-body").length, 101);
      sizes.push(
        Buffer.byteLength(prompt) +
          Buffer.byteLength(text.replace(/\d+ messages, \d+ attachments/u, "")),
      );
    }
    assert.equal(new Set(sizes).size, 1);
    const child = await cli(current.child);
    const host = {
      store,
      teamManager: teams,
      events: { publish },
    } as unknown as HostServices;
    async function rpc<
      M extends Extract<
        keyof TeamParamsByMethod,
        `teams.task.${string}` | `teams.storage.${string}`
      >,
    >(method: M, params: TeamParamsByMethod[M]) {
      let response: Response<ResultByMethod[M]> | undefined;
      const stream = {
        async write(bytes: Buffer) {
          response = decodeFrame(bytes.subarray(4)) as Response<
            ResultByMethod[M]
          >;
        },
        async finish() {},
      };
      await handleTeams(
        host,
        { operation: context(), stream } as unknown as RequestContext,
        { method, params } as MethodRequest<M>,
      );
      assert.ok(response);
      return response;
    }
    const taskId = first.task;
    const page = await rpc("teams.task.events", { taskId });
    assert.ok(page.ok);
    assert.equal(page.result.participants.length, 7);
    const messages = page.result.events.slice(0, 4);
    assert.deepEqual(
      messages.map((m) => m.kind),
      ["delegated", "question", "answer", "report"],
    );
    assert.equal(messages[2]?.replyToEventId, messages[1]?.eventId);
    for (const event of messages) {
      const attachmentId = event.attachments[0]!.attachmentId;
      const target = { taskId, eventId: event.eventId, attachmentId };
      const content = await rpc("teams.task.content", target);
      assert.ok(content.ok);
      assert.equal(content.result.text, "first\n記録\nlast");
      const search = await rpc("teams.task.search", {
        ...target,
        query: "記録",
      });
      assert.ok(search.ok);
      assert.equal(search.result.matches[0]?.line, 2);
      assert.equal(
        (await child("read", "--attachment", attachmentId, "--lines", "2"))
          .text,
        "記録",
      );
    }
    assert.equal(
      (await child("read", "--message", messages[3]!.eventId)).text,
      "old report",
    );
    const imageId = messages[0]!.attachments.find(
      (a) => a.name === "sample.png",
    )!.attachmentId;
    await t.test(
      "--attachで添付したPNGをタスクの履歴から取得できる",
      async () => {
        const result = await rpc("teams.task.imageRead", {
          taskId,
          eventId: messages[0]!.eventId,
          attachmentId: imageId,
          offset: 0,
          length: image.length,
        });
        assert.ok(result.ok);
        assert.equal(result.result.status, "ok");
        assert.deepEqual(
          Buffer.from(result.result.bytesBase64!, "base64"),
          image,
        );
      },
    );
    await t.test(
      "親と後任が各セッションの配送先から同じバイナリ添付を読める",
      async () => {
        const id = imageId;
        const fromChild = await child("read", "--attachment", id);
        const fromParent = await run("read", first.child, "--attachment", id);
        for (const file of [fromChild, fromParent]) {
          assert.equal(file.name, "sample.png");
          assert.equal(file.byteLength, image.length);
          assert.equal(file.mimeType, "image/png");
          assert.ok(file.path.startsWith(join(root, "team-deliveries") + "/"));
          assert.deepEqual(await readFile(file.path), image);
        }
        assert.notEqual(dirname(fromChild.path), dirname(fromParent.path));
        const plain = await command(
          { conversation },
          {
            kind: "read",
            mode: "attachment",
            child: first.child,
            attachmentId: id,
            jsonRequested: false,
          },
        );
        for (const value of [
          fromParent.path,
          fromParent.name,
          fromParent.mimeType,
          image.length + " bytes",
        ])
          assert.ok(plain.text.includes(value));
      },
    );
    const foreign = store.queryTaskEvents(other.task).events[0]!;
    await assert.rejects(child("read", other.child));
    await assert.rejects(child("read", "--message", foreign.eventId));
    await assert.rejects(
      child("read", "--attachment", foreign.attachments[0]!.attachmentId),
    );
    const latest = await run("read", first.child, "--latest");
    assert.equal(latest.latest.eventId, messages[3]!.eventId);
    assert.deepEqual(latest.unansweredQuestions, []);
    assert.deepEqual((await run("read", first.child)).reports, ["old report"]);
    const listed = await child(
      "read",
      "--list",
      "--instructions",
      "--before",
      messages[3]!.eventId,
    );
    assert.deepEqual(
      listed.events.map((e: { kind: string }) => e.kind),
      ["answer", "delegated"],
    );
    assert.equal(
      (await child("read", "--after", messages[2]!.eventId)).events[0].eventId,
      messages[3]!.eventId,
    );
    const plain = await command(
      { conversation },
      {
        kind: "read",
        child: first.child,
        mode: "default",
        jsonRequested: false,
      },
    );
    assert.ok(
      plain.text.includes("old report") && plain.text.includes("--attachment"),
    );
    const legacy = await command(
      { conversation },
      { kind: "read", child: first.child, mode: "default" },
    );
    assert.deepEqual(legacy.data, await run("read", first.child, "--all"));
    await t.test(
      "未回答の質問が複数あれば回答先を指定し、残り1件は自動で対応させる",
      async () => {
        const q1 = await child("ask", "--body", "Q1");
        const q2 = await child("ask", "--body", "Q2");
        const answer = (...args: string[]) =>
          run(
            "send",
            current.child,
            "--kind",
            "answer",
            "--body",
            "ok",
            ...args,
          );
        await assert.rejects(answer(), (error: unknown) => {
          assert.ok(error instanceof Error && "stdout" in error);
          const { text } = JSON.parse(String(error.stdout));
          assert.ok(
            text.includes(q1.eventId) &&
              text.includes(q2.eventId) &&
              text.includes("--reply-to"),
          );
          return true;
        });
        const a1 = await answer("--reply-to", q1.eventId);
        const a2 = await answer();
        const events = store.queryTaskEvents(taskId).events;
        assert.equal(
          events.find((e) => e.eventId === a1.eventId)?.replyToEventId,
          q1.eventId,
        );
        assert.equal(
          events.find((e) => e.eventId === a2.eventId)?.replyToEventId,
          q2.eventId,
        );
      },
    );
    await t.test(
      "待機中に停止した子の初回依頼と追加依頼は後任に一度だけ届く",
      async () => {
        const waiting = await delegate("waiting-original");
        await run(
          "send",
          waiting.child,
          "--kind",
          "request",
          "--body",
          "waiting-update",
        );
        await run("stop", waiting.child);
        await delegate("replacement", "--continue", waiting.task);
        await run("stop", current.child);
        const [, text] = await nextPrompt(8);
        for (const body of [
          "waiting-original",
          "waiting-update",
          "replacement",
        ])
          assert.equal(text.split(body).length, 2);
      },
    );
    const archive = await teams.launch(context(), team.result.saved.id, root);
    assert.ok(archive.ok);
    const terminal = archive.result.terminal;
    const archived = terminal.teamConversation!;
    await command(
      { conversation: archived },
      {
        kind: "delegate",
        role: "Worker",
        title: "busy",
        body: "work",
        difficulty: "medium",
        worktree: "parent",
      },
    );
    const queuedTask = await command(
      { conversation: archived },
      {
        kind: "delegate",
        role: "Worker",
        title: "archived",
        body: "old",
        difficulty: "medium",
        worktree: "parent",
      },
    );
    const past = queuedTask.data as {
      child: string;
      task: string;
      eventId: string;
    };
    await assert.rejects(run("read", past.child));
    assert.ok(await teams.closeParent(archived, terminal.id, () => true));
    assert.equal(
      store.queryTaskEvents(past.task).events[0]?.deliveryStatus,
      "cancelled",
    );
    const closed = store.teamConversation(archived)!;
    assert.ok(closed.closedAt);
    const clock = t.mock.method(
      Date,
      "now",
      () => closed.closedAt! + 31 * 86400000,
    );
    const info = await rpc("teams.storage.info", {});
    assert.ok(info.ok && info.result.totalFiles > 0);
    const retention = await rpc("teams.storage.retention.preview", {
      retentionDays: null,
    });
    assert.ok(retention.ok);
    const setting = await rpc("teams.storage.retention.set", {
      retentionDays: null,
      expectedGeneration: retention.result.generation,
    });
    assert.ok(setting.ok);
    const stale = await rpc("teams.storage.delete", {
      expectedGeneration: "stale",
    });
    assert.ok(!stale.ok && stale.error.code === "file_conflict");
    const preview = await rpc("teams.storage.delete.preview", {
      olderThanDays: 30,
    });
    assert.ok(preview.ok);
    const deleted = await rpc("teams.storage.delete", {
      olderThanDays: 30,
      expectedGeneration: preview.result.generation,
    });
    assert.ok(deleted.ok && deleted.result.deletedTasks === 2);
    const removed = store.queryTaskEvents(past.task);
    assert.equal(removed.events[0]?.contentStatus, "deleted");
    assert.ok(
      events.some(
        (e) =>
          e.type === "teams.task.events.changed" &&
          e.taskId === past.task &&
          e.conversationId === archived &&
          e.revision === removed.revision,
      ),
    );
    assert.equal(
      events.filter((e) => e.type === "teams.storage.changed").length,
      2,
    );
    clock.mock.restore();
    const group = await teams.stopWorktrees([root]);
    try {
      await group.forgetWorktree(root);
    } finally {
      group.release();
    }
    assert.equal(store.teamConversation(conversation)?.closedAt, undefined);
  },
);
