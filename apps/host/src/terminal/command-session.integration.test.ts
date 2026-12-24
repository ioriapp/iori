import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HostStore } from "../store.ts";
import { TerminalManager } from "./manager.ts";
import { stopTerminalDaemon } from "./daemon/launch.ts";

test(
  "作成後コマンドには認証情報を渡さず、起動した CLI の preview --help にだけ認証済みの ID を渡す",
  { skip: process.platform === "win32" },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), "iori-command-session-"));
    const store = new HostStore(join(root, "host.sqlite"));
    const terminals = await TerminalManager.create(store, () => {}, root);
    t.after(async () => {
      await terminals.close();
      await stopTerminalDaemon(root);
      store.close();
      await rm(root, { recursive: true, force: true });
    });
    const context = () => ({
      clientPublicKey: "test",
      operationId: randomUUID(),
    });
    const actor = join(root, "actor");
    await writeFile(
      actor,
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo 1.0.0; exit; fi
iori preview --help
read -r line
`,
      { mode: 0o700 },
    );
    const definition = await terminals.saveSimpleCliDefinition(context(), {
      name: "Preview actor",
      command: actor,
      modelArgument: "",
    });
    assert.ok(definition.ok && "cliId" in definition.result);
    const cliId = definition.result.cliId;
    const failed = Promise.withResolvers<number>();
    terminals.onSetupFailed = (_, code) => failed.resolve(code);
    const called = Promise.withResolvers<{
      caller: unknown;
      argv: string[];
      commandSessionId: string;
    }>();
    terminals.onPreviewCommand = async (caller, argv, commandSessionId) => {
      called.resolve({ caller, argv, commandSessionId });
      return { ok: true, text: "preview help" };
    };
    await terminals.activateTeamEvents();
    const launch = await terminals.createTerminal(
      context(),
      root,
      undefined,
      cliId,
      undefined,
      {
        command:
          'test -z "$IORI_COMMAND_AUTH$IORI_COMMAND_SESSION$IORI_COMMAND_DIRECTORY$IORI_CLI_HOOK_URL" && exit 23; exit 1',
        rootPath: root,
      },
    );
    assert.ok(launch.ok);
    const terminalId = launch.result.terminal.id;
    assert.deepEqual(terminals.listShareableAgents(root), []);
    assert.equal(await failed.promise, 23);
    assert.equal(
      store.terminalCli(terminalId)?.runtime?.commandSession,
      undefined,
    );
    assert.ok((await terminals.resolveSetup(context(), terminalId, "skip")).ok);
    const { caller, argv, commandSessionId } = await called.promise;
    assert.deepEqual(argv, ["preview", "--help"]);
    assert.deepEqual(caller, { terminal: terminalId });
    assert.ok(commandSessionId);
    assert.deepEqual(terminals.listShareableAgents(root), [
      {
        terminalId,
        commandSessionId,
        worktreePath: root,
        cliId,
        cliName: "Preview actor",
      },
    ]);
    assert.deepEqual(terminals.listShareableAgents(join(root, "other")), []);
    assert.deepEqual(terminals.resolveCommandSession(commandSessionId), {
      terminalId,
      worktreePath: root,
      caller: { terminal: terminalId },
    });
    const ended: string[] = [];
    terminals.onCliCommandSessionEnded = (info) =>
      ended.push(info.commandSessionId);
    assert.ok((await terminals.closeTerminal(context(), terminalId, true)).ok);
    assert.deepEqual(ended, [commandSessionId]);
    assert.equal(terminals.resolveCommandSession(commandSessionId), undefined);
  },
);
