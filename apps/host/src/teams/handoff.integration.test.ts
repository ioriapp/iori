import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  watch,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { teamMethods, type Candidate, type Event } from "@iori/protocol";
import type { HostServices } from "../handlers/context.ts";
import { HostStore } from "../store.ts";
import { closeAllTerminals, closeTerminal } from "../terminal/close-all.ts";
import { stopTerminalDaemon } from "../terminal/daemon/launch.ts";
import { TerminalManager } from "../terminal/manager.ts";
import { TeamManager } from "./manager.ts";

const context = () => ({ clientPublicKey: "test", operationId: randomUUID() });

// The version probe holds the new CLI between preparing the handoff and
// starting its PTY. Both the old and new sessions use the real daemon.
test(
  "親の交代中に届いた報告と質問を新しい親へ届け、子と会話の開始日時を保つ",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-handoff-"));
    const events: Event[] = [];
    const exited = Promise.withResolvers<void>();
    const cancelled = Promise.withResolvers<void>();
    const publish = (event: Event) => {
      events.push(event);
      if (
        event.type === "terminal.updated" &&
        event.terminal.cliResumeReason === "exit"
      )
        exited.resolve();
      if (
        event.type === "teams.child.updated" &&
        event.child.stoppedBy === "parent_exit"
      )
        cancelled.resolve();
    };
    const store = new HostStore(join(root, "host.sqlite"));
    let terminals = await TerminalManager.create(store, publish, root);
    let teams = await TeamManager.create(store, terminals, root, publish);
    t.after(async () => {
      await writeFile(join(root, "release"), "");
      await teams.close();
      await terminals.close();
      await stopTerminalDaemon(root);
      store.close();
      await rm(root, { recursive: true, force: true });
    });
    const actor = join(root, "actor");
    await writeFile(
      actor,
      `#!${process.execPath}
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, appendFileSync, readFileSync } from 'node:fs';
import { watch } from 'node:fs/promises';
import { dirname } from 'node:path';
const root = dirname(process.argv[1]);
if (process.argv.includes('--version')) {
  const changes = watch(root);
  appendFileSync(root + '/probe', 'starting');
  if (!existsSync(root + '/release'))
    for await (const event of changes) if (event.filename === 'release') break;
  console.log('1.0.0');
  process.exit();
}
process.stdin.setRawMode(true);
const input = createInterface({input: process.stdin, terminal: false});
process.stdout.write('parent screen\\r\\n\\x1b[?2004h');
for await (const line of input) {
  const text = line.replaceAll('\\x1b[200~','').replaceAll('\\x1b[201~','');
  if (text === 'exit') process.exit();
  if (text.includes('handoff.md')) {
    const cli = process.env.IORI_COMMAND_BIN + '/iori';
    const plan = execFileSync(cli, ['plan', 'show', '--json'], {encoding: 'utf8'});
    appendFileSync(root + '/plan', plan);
    const file = text.match(/Then read (.+?handoff\\.md) and follow/)[1];
    appendFileSync(root + '/transfers', readFileSync(file));
  }
  appendFileSync(root + '/messages', text + '\\n');
}
`,
      { mode: 0o700 },
    );
    const read = async (name: string, value: string) => {
      const changes = watch(root);
      try {
        for (;;) {
          const text = await readFile(join(root, name), "utf8").catch(() => "");
          if (text.includes(value)) return text;
          await changes.next();
        }
      } finally {
        await changes.return?.();
      }
    };
    const added = await terminals.saveSimpleCliDefinition(context(), {
      name: "Original",
      command: actor,
      modelArgument: "",
    });
    assert.ok(added.ok && "cliId" in added.result);
    const parent: Candidate = {
      id: "parent",
      cli: added.result.cliId,
      model: "original",
      tools: [],
      minimum: "",
    };
    const created = store.teamOperation(context(), "teams.create", {
      definition: {
        name: "Handoff",
        description: "",
        instruction: "Parent rules",
        parent,
        roles: [
          {
            id: "worker",
            name: "Worker",
            when: "work",
            limit: "1",
            reuse: true,
            split: false,
            instruction: "",
            request: "",
            report: "",
            candidates: {
              high: [],
              medium: [{ ...parent, id: "child" }],
              low: [],
            },
          },
        ],
      },
    });
    assert.ok(created.ok);
    const teamId = created.result.saved.id;
    const launch = await teams.launch(context(), teamId, root);
    assert.ok(launch.ok);
    const old = launch.result.terminal;
    assert.equal(old.displayNumber, 1);
    assert.ok(
      events.some(
        (event) =>
          event.type === "terminal.created" &&
          event.terminal.id === old.id &&
          event.terminal.displayNumber === 1,
      ),
    );
    assert.deepEqual(old.teamParentCandidate, created.result.saved.parent);
    const conversation = old.teamConversation!;
    const target = { conversationId: conversation, expectedTerminalId: old.id };
    const ended: { commandSessionId: string; reason: string }[] = [];
    terminals.onCliCommandSessionEnded = (info) => ended.push(info);
    const command = terminals.onTeamCommand!;
    const goal = "Fix the token refresh bug";
    await command(
      { conversation },
      { kind: "plan", action: "goal", body: goal, request: false },
    );
    for (const title of ["Working", "Queued"]) {
      await command(
        { conversation },
        {
          kind: "delegate",
          role: "Worker",
          difficulty: "medium",
          title,
          worktree: "parent",
          body: "Private request",
        },
      );
    }
    await read("messages", "parent.md");
    await read("messages", "delegation-");
    const worker = store.teamChildren().find((c) => c.title === "Working")!;
    assert.equal(worker.state, "running");
    assert.equal(
      terminals.summary(worker.terminalId!)?.displayNumber,
      undefined,
    );
    const invalid = { ok: false, error: { code: "invalid_request" } };
    const conflict = { ok: false, error: { code: "file_conflict" } };
    // This candidate is registered but its executable is gone. Launch must
    // roll back the new files and route after the instructions were prepared.
    const missing = await terminals.saveSimpleCliDefinition(context(), {
      name: "Unavailable",
      command: join(root, "missing-cli"),
      modelArgument: "",
    });
    assert.ok(missing.ok && "cliId" in missing.result);
    const before = store.teamConversation(conversation)!;
    const files = join(root, "team-files", conversation);
    const originalFiles = await readdir(files);
    assert.deepEqual(
      await teams.handoff(context(), {
        ...target,
        candidate: { ...parent, cli: missing.result.cliId },
      }),
      invalid,
    );
    assert.deepEqual(store.teamConversation(conversation), before);
    assert.deepEqual(await readdir(files), originalFiles);
    assert.equal(terminals.isCliRunning(old.id), true);
    assert.equal((await command({ conversation }, { kind: "tasks" })).ok, true);

    const next = await terminals.saveCliDefinition(
      context(),
      JSON.stringify({
        schema: 1,
        id: "replacement",
        name: "Replacement",
        command: actor,
        version: { args: ["--version"] },
        launch: { initialPrompt: { mode: "paste" } },
      }),
    );
    assert.ok(next.ok && "cliId" in next.result);
    const candidate = { ...parent, cli: next.result.cliId, model: "temporary" };
    const operation = context();
    const params = {
      ...target,
      candidate,
      note: "Pick up here\npassword reset フローを直す",
    };
    const pending = teams.handoff(operation, params);
    assert.deepEqual(await teams.handoff(context(), target), conflict);
    await read("probe", "starting");
    assert.equal(
      await terminals.sendCliInput(old.id, { sequence: "exit\r" }),
      true,
    );
    await exited.promise;
    const caller = { conversation, child: worker.id };
    const [agent] = terminals.listShareableAgents(root);
    assert.equal(agent?.terminalId, worker.terminalId);
    assert.deepEqual(
      terminals.resolveCommandSession(agent!.commandSessionId)?.caller,
      caller,
    );
    await command(caller, { kind: "ask", body: "First question" });
    await command(
      caller,
      { kind: "report", body: "Latest report" },
      agent!.commandSessionId,
    );
    assert.deepEqual(ended.at(-1), {
      terminalId: worker.terminalId,
      commandSessionId: agent!.commandSessionId,
      reason: "reported",
    });
    await writeFile(join(root, "release"), "");
    const response = await pending;
    assert.ok(response.ok);
    const { terminal } = response.result;
    assert.equal(terminal.displayNumber, old.displayNumber);
    assert.equal(terminal.teamConversationStartedAt, old.createdAt);
    assert.equal(terminal.previousParentTerminalId, old.id);
    assert.equal(response.result.previousScreenAvailable, true);
    assert.deepEqual(terminal.teamParentCandidate, candidate);
    assert.deepEqual(store.readTeam(teamId)?.saved, created.result.saved);
    const replay = await teams.handoff(operation, params);
    assert.ok(replay.ok);
    assert.deepEqual(
      teamMethods["team.handoff"].parse(replay.result),
      teamMethods["team.handoff"].parse(response.result),
    );
    assert.deepEqual(await teams.handoff(context(), target), conflict);
    await assert.rejects(command({ conversation }, { kind: "tasks" }));
    assert.equal(terminals.isCliRunning(old.id), false);
    assert.equal(terminals.isCliRunning(worker.terminalId!), true);
    assert.equal(terminals.summary(old.id), undefined);
    const list = terminals.list();
    assert.ok(
      list.ok && !list.result.terminals.some((row) => row.id === old.id),
    );
    assert.match(
      store.getFinalScreen(old.id)!.snapshot.snapshotAnsi,
      /parent screen/u,
    );
    assert.deepEqual(await terminals.resumeCli(context(), old.id), invalid);
    assert.equal(await terminals.sendCliInput(old.id, { text: "no" }), false);
    assert.equal(
      (await teams.board(root)).conversations[0]?.createdAt,
      old.createdAt,
    );
    assert.equal(teams.boards().boards[0]?.createdAt, old.createdAt);
    const switched = events.findIndex(
      (e) => e.type === "team.handedOff" && e.terminal.id === terminal.id,
    );
    assert.ok(switched >= 0);
    assert.ok(
      events.findIndex(
        (e) => e.type === "terminal.closed" && e.terminalId === old.id,
      ) > switched,
    );
    const children = events.findLast((e) => e.type === "teams.children");
    assert.deepEqual(
      children?.children.map((c) => [c.parentTerminalId, c.state]),
      [
        [terminal.id, "reported"],
        [terminal.id, "waiting"],
      ],
    );
    await read("plan", goal);
    const messages = await read("messages", "reported");
    assert.equal(messages.match(/asked a question/gu)?.length, 1);
    assert.equal(messages.match(/reported/gu)?.length, 1);
    const handoff = await read("transfers", "Pick up here");
    for (const text of [goal, "Working", "Queued", params.note])
      assert.ok(handoff.includes(text), text);
    assert.doesNotMatch(
      handoff,
      /Private request|First question|Latest report/u,
    );

    await teams.close();
    await terminals.close();
    terminals = await TerminalManager.create(store, publish, root);
    teams = await TeamManager.create(store, terminals, root, publish);
    assert.equal(terminals.summary(old.id), undefined);
    assert.equal(
      terminals.summary(terminal.id)?.displayNumber,
      old.displayNumber,
    );
    assert.deepEqual(
      terminals.summary(terminal.id)?.teamParentCandidate,
      candidate,
    );
    store.setTerminalCli(terminal.id, {
      ...store.terminalCli(terminal.id)!,
      session: { id: "previous-session" },
    });
    const previousAgent = terminals
      .listShareableAgents(root)
      .find((a) => a.terminalId === terminal.id)!;
    assert.deepEqual(
      terminals.resolveCommandSession(previousAgent.commandSessionId)?.caller,
      {
        conversation,
        parentRouteId: store.teamConversation(conversation)!.parentRouteId,
      },
    );
    terminals.onCliCommandSessionEnded = (info) => ended.push(info);
    const again = await teams.handoff(context(), {
      conversationId: conversation,
      expectedTerminalId: terminal.id,
    });
    assert.ok(again.ok);
    assert.equal(
      terminals.resolveCommandSession(previousAgent.commandSessionId),
      undefined,
    );
    assert.deepEqual(ended.at(-1), {
      terminalId: terminal.id,
      commandSessionId: previousAgent.commandSessionId,
      reason: "replaced",
    });
    assert.equal(terminals.isCliRunning(terminal.id), false);
    assert.deepEqual(
      again.result.terminal.teamParentCandidate,
      created.result.saved.parent,
    );
    assert.equal(again.result.terminal.previousParentTerminalId, terminal.id);
    assert.equal(store.terminal(old.id), undefined);
    assert.equal(store.hasFinalScreen(old.id), false);
    assert.equal(store.hasFinalScreen(terminal.id), true);
    assert.equal(
      store.getFinalScreenMeta(terminal.id)?.cliSessionId,
      undefined,
    );
    const second = await read("transfers", "reports:");
    const reported = store.teamChildren().find((c) => c.id === worker.id)!;
    assert.equal(store.teamConversation(conversation)?.closedAt, undefined);
    for (const file of [reported.reportFiles[0]!, reported.questionFiles[0]!]) {
      assert.ok(!second.includes(file));
      assert.ok(
        second.includes(store.messageReference(reported.task, file)!.eventId),
      );
    }
    const active = again.result.terminal.id;
    assert.equal(
      await terminals.sendCliInput(active, { sequence: "exit\r" }),
      true,
    );
    await cancelled.promise;
    const fromExit = await teams.handoff(context(), {
      conversationId: conversation,
      expectedTerminalId: active,
    });
    assert.ok(fromExit.ok);
    assert.equal(
      store.teamChildren().find((c) => c.title === "Queued")?.stoppedBy,
      "parent_exit",
    );
    assert.equal(
      fromExit.result.terminal.teamConversationStartedAt,
      old.createdAt,
    );
    const latest = fromExit.result.terminal.id;
    assert.equal(fromExit.result.terminal.displayNumber, old.displayNumber);
    const currentSession = () =>
      terminals.listShareableAgents(root).find((a) => a.terminalId === latest)
        ?.commandSessionId;
    const previousSession = currentSession();
    assert.ok(previousSession);
    await terminals.stopTeamTerminal(latest);
    assert.equal(terminals.resolveCommandSession(previousSession), undefined);
    assert.ok((await terminals.resumeCli(context(), latest)).ok);
    assert.deepEqual(ended.at(-1), {
      terminalId: latest,
      commandSessionId: previousSession,
      reason: "resumed",
    });
    assert.ok(currentSession());
    assert.notEqual(currentSession(), previousSession);
    assert.equal(terminals.resolveCommandSession(previousSession), undefined);
    const extra = await terminals.createTerminal(context(), root);
    assert.ok(extra.ok);
    assert.equal(extra.result.terminal.displayNumber, 2);
    const host = {
      root,
      store,
      terminalManager: terminals,
      teamManager: teams,
    } as HostServices;
    const prompt = await closeTerminal(host, context(), {
      terminalId: latest,
      confirm: true,
      confirmedIds: [],
    });
    assert.ok(
      prompt.ok &&
        prompt.result.confirmationRequired &&
        prompt.result.isTeamParent,
    );
    assert.deepEqual(
      prompt.result.workingChildren?.map((c) => c.id),
      [worker.id],
    );
    assert.ok(terminals.isCliRunning(worker.terminalId!));
    const preview = await closeAllTerminals(host, context(), {
      paths: [root],
      confirmedIds: [],
      preview: true,
    });
    assert.ok(preview.ok);
    assert.deepEqual(
      Object.fromEntries(
        preview.result.items!.map((i) => [i.id, i.displayNumber]),
      ),
      { [latest]: old.displayNumber, [extra.result.terminal.id]: 2 },
    );
    const closed = await closeAllTerminals(host, context(), {
      paths: [root],
      confirmedIds: [worker.id, latest, extra.result.terminal.id],
      preview: false,
    });
    assert.ok(closed.ok);
    assert.ok(store.teamConversation(conversation)?.closedAt);
    assert.equal(store.terminal(active), undefined);
    assert.equal(store.terminal(latest), undefined);
    assert.equal(store.terminal(worker.terminalId!), undefined);
    assert.equal(
      store.getFinalScreenMeta(worker.terminalId!)?.cliName,
      "Original",
    );
    assert.equal(
      store.teamChildren().find((c) => c.id === worker.id)?.stoppedBy,
      "user",
    );
    assert.equal(
      store.teamChildren().find((c) => c.title === "Queued")?.stoppedBy,
      "parent_exit",
    );
    assert.equal(store.hasFinalScreen(active), false);
    assert.equal(
      (await teams.taskHistory(worker.task)).childScreenArchived,
      true,
    );
  },
);
