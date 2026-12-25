import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { teamOfficialNotice } from "@iori/protocol";
import { buildCliLaunch } from "../cli-launch.ts";
import { cliDefinitions, type TeamLaunch } from "../definitions.ts";
import { TeamNotifyBroker } from "../team-notify-broker.ts";
import { hooks } from "./hooks.ts";

const claude = cliDefinitions.find((cli) => cli.id === "claude")!;
const shell = { id: "bash", label: "Bash", executable: "/bin/bash", args: [] };
const parent: TeamLaunch = {
  isParent: true,
  notifyHookCommand: "notify",
  candidate: { id: "parent", cli: "claude", model: "", tools: [], minimum: "" },
  instructionFile: "",
  trustWorkspace: false,
  commandDirectory: "",
  teamFilesDirectory: "/team",
  instructions: "",
};

test("Claude Code 2.1.83 以上でのみファイル変更による通知を使う", () => {
  for (const version of [undefined, "unknown", "2.1.82"])
    assert.equal(claude.officialTeamNotify!(version), undefined);
  for (const version of ["2.1.83", "2.1.358 (Claude Code)"])
    assert.equal(claude.officialTeamNotify!(version), "claude-file-changed");
});

test("親の起動時だけ既存のフック・権限と速度設定に通知用フックを追加する", () => {
  const existing = { hooks: [{ type: "command", command: "user" }] };
  const inline = {
    fastMode: false,
    permissions: { additionalDirectories: ["/user"] },
    hooks: { Stop: [existing], FileChanged: [existing] },
  };
  for (const isParent of [true, false]) {
    const args = claude.teamArguments!({
      ...parent,
      isParent,
      candidate: { ...parent.candidate, serviceTier: "fast" },
      startupArguments: `--settings '${JSON.stringify(inline)}'`,
      startupShell: shell,
    });
    const notify = {
      hooks: [
        { type: "command", command: "notify", asyncRewake: true, timeout: 30 },
      ],
    };
    assert.deepEqual(JSON.parse(args[args.indexOf("--settings") + 1]!), {
      fastMode: true,
      permissions: { additionalDirectories: ["/user", "/team"] },
      hooks: {
        Stop: [existing],
        FileChanged: isParent ? [existing, notify] : [existing],
      },
    });
  }
});

test("設定ファイルを残す起動やフック未準備の起動では監視を登録しない", async () => {
  const launch = (team: TeamLaunch, args: string, ready = true) =>
    buildCliLaunch(claude, "claude", shell, args, "2.1.358", ready, team);
  const file = "--settings=my.json";
  const fallback = await launch(parent, file);
  assert.equal(fallback.officialNotifyMode, undefined);
  assert.ok(fallback.command.includes(file));
  assert.ok(!fallback.command.includes("FileChanged"));
  const disabled = await launch(parent, "", false);
  assert.equal(disabled.officialNotifyMode, undefined);
  assert.ok(!disabled.command.includes("FileChanged"));
  const fast = await launch(
    {
      ...parent,
      candidate: { ...parent.candidate, serviceTier: "fast" },
    },
    file,
  );
  assert.equal(fast.officialNotifyMode, "claude-file-changed");
  assert.ok(fast.command.includes("FileChanged"));
  assert.ok(!fast.command.includes(file));
});

async function hook(env: NodeJS.ProcessEnv, payload: object, event = "-") {
  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, "../hook-script.mjs"), event, "-", "claude"],
    { env: { ...hooks.env, ...env } },
  );
  const closed = once(child, "close");
  child.stdin.end(JSON.stringify(payload));
  const [[code], stdout, stderr] = await Promise.all([
    closed,
    text(child.stdout),
    text(child.stderr),
  ]);
  return { code, stdout, stderr };
}

async function watchHost(t: TestContext) {
  const received: unknown[] = [];
  const server = createServer(async (request, response) => {
    received.push(JSON.parse(await text(request)));
    response.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    received,
    env: {
      IORI_CLI_HOOK_URL: `http://127.0.0.1:${address.port}/`,
      IORI_CLI_NOTIFY_WATCH_PATH: "/team.wake",
    },
  };
}

test("SessionStart は追加の指示の有無にかかわらず監視パスを返し、Host に登録を伝える", async (t) => {
  const { received, env } = await watchHost(t);
  const payload = { hook_event_name: "SessionStart", session_id: "active" };
  for (const additionalContext of [undefined, "context"]) {
    const result = await hook(
      {
        ...env,
        IORI_CLI_HOOK_ENV_CONTEXT: additionalContext,
        IORI_CLI_HOOK_ENV_CLI: "claude",
        IORI_CLI_HOOK_ENV_EVENT: "SessionStart",
        IORI_CLI_HOOK_ENV_FORMAT: "additional-context",
      },
      payload,
    );
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.stdout), {
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        watchPaths: ["/team.wake"],
        ...(additionalContext && { additionalContext }),
      },
    });
    assert.deepEqual(received.shift(), {
      ...payload,
      iori_cli: "claude",
      iori_notify_watch_registered: true,
    });
  }
});

test("sdk-cli の SessionStart は起動方法を Host に伝え、監視を登録しない", async (t) => {
  const { received, env } = await watchHost(t);
  const payload = {
    hook_event_name: "SessionStart",
    session_id: "nested",
    source: "resume",
  };
  const result = await hook(
    { ...env, CLAUDE_CODE_ENTRYPOINT: "sdk-cli" },
    payload,
  );
  assert.deepEqual(received, [
    { ...payload, iori_cli: "claude", iori_cli_entrypoint: "sdk-cli" },
  ]);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "");
});

test("FileChanged は現役セッションと監視パスが一致し通知があるときだけ固定文と終了コード 2 を返す", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-claude-notify-"));
  const broker = new TeamNotifyBroker(root);
  t.after(async () => {
    await broker.close();
    await rm(root, { recursive: true, force: true });
  });
  await broker.start();
  const batches = [
    {
      batchId: "batch",
      count: 2,
      hasHealthCheck: false,
      text: teamOfficialNotice(2),
    },
  ];
  const { file, wake } = broker.register("parent", {
    cli: "claude",
    commandSession: "command",
    mode: "claude-file-changed",
    serial: async (action) => action(),
    valid: () => true,
    connected: () => {},
    disconnected: () => {},
    sessionId: () => "active",
    take: () => batches.shift(),
    ack: () => {},
  });
  const env = { IORI_CLI_NOTIFY_FILE: file, IORI_CLI_NOTIFY_WATCH_PATH: wake };
  const payload = {
    session_id: "active",
    file_path:
      process.platform === "win32"
        ? wake!.toUpperCase().replaceAll("\\", "/")
        : wake!.replace("/parent.wake", "/./parent.wake"),
    hook_event_name: "FileChanged",
  };
  const silent = { code: 0, stdout: "", stderr: "" };
  assert.deepEqual(
    await hook(env, { ...payload, file_path: wake + ".other" }),
    silent,
  );
  assert.deepEqual(await hook(env, { ...payload, session_id: "old" }), silent);
  assert.deepEqual(await hook(env, payload, "FileChanged"), {
    code: 2,
    stdout: "",
    stderr: teamOfficialNotice(2) + "\n",
  });
  assert.deepEqual(await hook(env, payload), silent);
});

test("通知から応答した Stop でも完了と応答・実行中のタスクを伝える", () => {
  assert.deepEqual(
    hooks.normalize({
      hook_event_name: "Stop",
      stop_hook_active: true,
      last_assistant_message: "done",
      background_tasks: [{ status: "running", command: "build" }],
    }),
    {
      state: "done",
      response: "done",
      backgroundTasks: [{ command: "build" }],
    },
  );
});
