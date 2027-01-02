import { buildCliLaunch } from "./cli-launch.ts";
import { startupArgumentWords } from "./team-startup-arguments.ts";
import type { TeamLaunch } from "./definitions.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  rm,
  mkdir,
  symlink,
  lstat,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { hookInstallContext, removeCliHooks } from "./hook-install.ts";
import { hooks as antigravity } from "./antigravity/hooks.ts";
import { hooks as cursor } from "./cursor/hooks.ts";
import { hooks as claude } from "./claude/hooks.ts";
import { cliDefinitions } from "./definitions.ts";

test("Muse の背景の subagent の hook は iori へ届かず、主の hook は届く", async () => {
  const received: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      received.push(JSON.parse(body).hook_event_name);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const environment = cliDefinitions
      .find((definition) => definition.id === "muse-code")
      ?.launchEnvironment?.();
    assert.ok(environment?.IORI_CLI_HOOK_ADAPTER);
    for (const [event, session, thread] of [
      ["Stop", "main", "main"],
      ["PreToolUse", "main", "background"],
      ["PostToolUse", "main", "background"],
      ["UserPromptSubmit", "main", "main"],
      ["StopFailure", undefined, "main"],
      ["SessionEnd", "main", undefined],
    ]) {
      const child = spawn(
        process.execPath,
        [fileURLToPath(new URL("./hook-script.mjs", import.meta.url))],
        {
          env: {
            ...process.env,
            ...environment,
            IORI_CLI_HOOK_URL: `http://127.0.0.1:${address.port}/`,
            MUSE_SESSION_ID: session,
            MUSE_THREAD_ID: thread,
          },
          stdio: ["pipe", "ignore", "ignore"],
        },
      );
      const closed = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      child.stdin.end(JSON.stringify({ hook_event_name: event }));
      assert.equal(await closed, 0);
    }
    assert.deepEqual(received, [
      "Stop",
      "UserPromptSubmit",
      "StopFailure",
      "SessionEnd",
    ]);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

// These CLIs are absent from the E2E environment. Exercise their real installed
// commands outside iori, with stdin deliberately left open: replies are required
// before any environment check or payload read. POSIX then drains a large
// payload to EOF, while Windows is allowed to exit without consuming stdin.
test("ioriの外のhookで応答欠落・大きい入力のEPIPE・撤去後の設定残存がない", async () => {
  const home = await mkdtemp(join(tmpdir(), "iori-hook-contract-"));
  const original = process.env.HOME;
  process.env.HOME = home;
  try {
    const shell = {
      id: "bash",
      label: "Bash",
      executable: "/bin/bash",
      args: [],
    };
    const agyContext = await hookInstallContext(shell, "antigravity");
    const cursorContext = await hookInstallContext(shell, "cursor");
    await antigravity.install(agyContext);
    await cursor.install(cursorContext);
    const agy = JSON.parse(
      await readFile(join(home, ".gemini/config/hooks.json"), "utf8"),
    )["iori-status"];
    const cur = JSON.parse(
      await readFile(join(home, ".cursor/hooks.json"), "utf8"),
    ).hooks;
    assert.equal(agy.PreToolUse, undefined);
    for (const [command, expected] of [
      [agy.PostToolUse[0].hooks[0].command, {}],
      [agy.Stop[0].command, { decision: "" }],
      [agy.PostInvocation[0].command, {}],
      [cur.beforeSubmitPrompt[0].command, { continue: true }],
      [cur.sessionStart[0].command, {}],
      [cur.stop[0].command, {}],
    ]) {
      const child = spawn("/bin/sh", ["-c", command], {
        env: { ...process.env, IORI_CLI_HOOK_URL: "" },
        stdio: ["pipe", "pipe", "ignore"],
      });
      let output = "";
      const closed = new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
      const reply = new Promise<void>((resolve) => {
        child.stdout.on("data", (chunk) => {
          output += chunk;
          if (output.includes("\n")) resolve();
        });
      });
      const drained = new Promise<void>((resolve, reject) => {
        child.stdin.once("error", reject);
        void reply.then(() => {
          if (process.platform === "win32") resolve();
          else
            child.stdin.end(
              JSON.stringify({ tool_response: "x".repeat(900_000) }),
              resolve,
            );
        });
      });
      await drained;
      const code = await closed;
      assert.equal(code, 0);
      assert.deepEqual(JSON.parse(output), expected);
      child.stdin.destroy();
    }
    await antigravity.remove(agyContext);
    await cursor.remove(cursorContext);
    for (const path of [".gemini/config/hooks.json", ".cursor/hooks.json"])
      await assert.rejects(readFile(join(home, path)), { code: "ENOENT" });
  } finally {
    if (original === undefined) delete process.env.HOME;
    else process.env.HOME = original;
    await rm(home, { recursive: true, force: true });
  }
});

test("Antigravity の hook 更新で古い iori の PreToolUse を削除し、ユーザーの hook を保持する", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "iori-antigravity-update-"));
  const homeKey = process.platform === "win32" ? "USERPROFILE" : "HOME";
  const original = process.env[homeKey];
  process.env[homeKey] = home;
  t.after(async () => {
    if (original === undefined) delete process.env[homeKey];
    else process.env[homeKey] = original;
    await rm(home, { recursive: true, force: true });
  });
  const ctx = await hookInstallContext(
    { id: "bash", label: "Bash", executable: "/bin/bash", args: [] },
    "antigravity",
  );
  const directory = join(home, ".gemini", "config");
  const path = join(directory, "hooks.json");
  const preToolUse = (command: string) => ({
    PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command }] }],
  });
  const custom = preToolUse("my-command");
  await mkdir(directory, { recursive: true });
  await writeFile(
    path,
    JSON.stringify({
      "iori-status": preToolUse(
        ctx.commandForEvent("PreToolUse", { decision: "ask" }),
      ),
      "my-custom-hook": custom,
    }),
  );

  await antigravity.install(ctx);
  const updated = JSON.parse(await readFile(path, "utf8"));
  assert.equal(updated["iori-status"].PreToolUse, undefined);
  assert.deepEqual(updated["my-custom-hook"], custom);
});

// A browser scenario cannot exercise a user's dotfile symlink or deletion of
// config.toml during uninstall. Use the real installers and removal tool.
test("Codexの信頼解除でユーザーの設定とコメントを保ち、設定が無くても撤去を続ける", async () => {
  const home = await mkdtemp(join(tmpdir(), "iori-hook-files-"));
  const names = [
    "HOME",
    "CODEX_HOME",
    "CLAUDE_CONFIG_DIR",
    "PI_CODING_AGENT_DIR",
  ];
  const original = names.map((name) => process.env[name]);
  for (const name of names) delete process.env[name];
  process.env.HOME = home;
  try {
    const shell = {
      id: "bash",
      label: "Bash",
      executable: "/bin/bash",
      args: [],
    };
    const ctx = await hookInstallContext(shell, "claude");
    const cursorContext = await hookInstallContext(shell, "cursor");
    const path = join(home, ".claude/settings.json");
    const target = join(home, "dotfiles/claude-settings.json");
    await mkdir(join(home, ".claude"));
    await mkdir(join(home, "dotfiles"));
    await writeFile(target, JSON.stringify({ theme: "dark" }));
    await symlink(target, path);
    await claude.install(ctx);
    assert.equal((await lstat(path)).isSymbolicLink(), true);
    const installed = await stat(target);
    await claude.install(ctx);
    assert.equal((await stat(target)).mtimeMs, installed.mtimeMs);
    await cursor.install(cursorContext);
    const codex = join(home, ".codex");
    await mkdir(codex);
    const key = join(codex, "hooks.json") + ":Stop:0";
    const onlyTrustKey = join(codex, "hooks.json") + ":Stop:1";
    await writeFile(
      join(codex, "iori-hook-trust.json"),
      JSON.stringify([
        { key, hash: "iori-hash" },
        { key: onlyTrustKey, hash: "iori-other-hash" },
      ]),
    );
    const user =
      '# user comment\n[hooks.state."user-hook"]\ntrusted_hash = "user-hash"\n';
    const header = `[hooks.state.${JSON.stringify(key)}]\n`;
    const settings =
      'enabled = false # keep false\ntrusted_content_hash = "user-content#hash"\n';
    await writeFile(
      join(codex, "config.toml"),
      user +
        header +
        '# retain this comment\ntrusted_hash = "iori-hash" # and this comment\n\n' +
        settings +
        `[hooks.state.${JSON.stringify(onlyTrustKey)}]\ntrusted_hash = "iori-other-hash"\n`,
    );
    await removeCliHooks(shell, home);
    assert.equal((await lstat(path)).isSymbolicLink(), true);
    assert.deepEqual(JSON.parse(await readFile(target, "utf8")), {
      theme: "dark",
    });
    assert.equal(
      await readFile(join(codex, "config.toml"), "utf8"),
      user +
        header +
        "# retain this comment\n# and this comment\n\n" +
        settings,
    );
    await assert.rejects(readFile(join(home, ".cursor/hooks.json")), {
      code: "ENOENT",
    });
    await cursor.install(cursorContext);
    await writeFile(
      join(codex, "iori-hook-trust.json"),
      JSON.stringify([{ key, hash: "iori-hash" }]),
    );
    await rm(join(codex, "config.toml"));
    await removeCliHooks(shell, home);
    await assert.rejects(readFile(join(codex, "iori-hook-trust.json")), {
      code: "ENOENT",
    });
    await assert.rejects(readFile(join(home, ".cursor/hooks.json")), {
      code: "ENOENT",
    });
  } finally {
    names.forEach((name, index) => {
      if (original[index] === undefined) delete process.env[name];
      else process.env[name] = original[index];
    });
    await rm(home, { recursive: true, force: true });
  }
});

test("チームの hook は起動時と再開時に指示を返し、すべてのイベントを Host に届ける", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "iori-instructions-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "instructions.md");
  const content = "チームの指示\nsecond line";
  await writeFile(file, content);
  const events: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    events.push(JSON.parse(body).hook_event_name);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/`;
  const expectedEvents: string[] = [];
  for (const [id, event, expected, once] of [
    ["kiro", "SessionStart", content],
    [
      "vtcode",
      "session_start",
      {
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: content,
        },
      },
    ],
    ["kimi-code", "UserPromptSubmit", { message: content }, true],
    ["hermes", "pre_llm_call", { context: content }, true],
    [
      "muse-code",
      "SessionStart",
      {
        hookSpecificOutput: {
          hookEventName: "SessionStart",
          additionalContext: content,
        },
      },
    ],
  ] as const) {
    const launch = {
      candidate: { cli: id, id: "parent", model: "", tools: [], minimum: "" },
      trustWorkspace: false,
      instructions: content,
      instructionFile: file,
      commandDirectory: dir,
      teamFilesDirectory: dir,
    };
    const definition = cliDefinitions.find((cli) => cli.id === id)!;
    const call = async (
      environment: Record<string, string>,
      name: string,
      registeredId = id as string,
      hookUrl = url,
      instructionFile = environment.IORI_CLI_HOOK_INSTRUCTION_FILE,
      payload = {},
    ) => {
      const reply = "-";
      if (hookUrl) expectedEvents.push(name);
      const result = promisify(execFile)(
        process.execPath,
        [
          fileURLToPath(new URL("./hook-script.mjs", import.meta.url)),
          id === "kiro" ? "-" : name,
          reply,
          registeredId,
        ],
        {
          env: {
            ...environment,
            IORI_CLI_HOOK_URL: hookUrl,
            IORI_CLI_HOOK_INSTRUCTION_FILE: instructionFile,
          },
        },
      );
      result.child.stdin!.end(
        JSON.stringify({ hook_event_name: name, ...payload }),
      );
      return (await result).stdout;
    };
    for (const resume of [false, true]) {
      const env = definition.launchEnvironment!({ ...launch, resume });
      assert.equal(env.IORI_CLI_HOOK_INSTRUCTION_FILE, file, id);
      assert.equal(
        await call(env, event),
        (typeof expected === "string" ? expected : JSON.stringify(expected)) +
          "\n",
        id,
      );
      if (once) {
        assert.equal(await call(env, event), "", id);
        const compact = id === "kimi-code" ? "PostCompact" : "post_compaction";
        assert.equal(await call(env, compact, "another"), "", id);
        assert.equal(await call(env, event), "", id);
        assert.equal(await call(env, compact), "", id);
        assert.equal(
          await call(env, event),
          JSON.stringify(expected) + "\n",
          id,
        );
        assert.equal(await call(env, event), "", id);
      }
      if (id === "muse-code") {
        assert.equal(
          await call(env, event, id, url, file, { source: "compact" }),
          JSON.stringify(expected) + "\n",
        );
      }
    }
  }
  assert.deepEqual(events, expectedEvents);
});

test("Amp は最初の agent.start だけに非表示のチームの指示を返す", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "iori-amp-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "instructions.md");
  await writeFile(file, "Team context");
  const definition = cliDefinitions.find((cli) => cli.id === "amp")!;
  const launch = await buildCliLaunch(
    definition,
    "amp",
    { id: "bash", label: "Bash", executable: "/bin/bash", args: [] },
    "",
    undefined,
    true,
    {
      candidate: {
        cli: "amp",
        id: "parent",
        model: "",
        tools: [],
        minimum: "",
      },
      trustWorkspace: false,
      instructions: "Team context",
      instructionFile: file,
      commandDirectory: dir,
      teamFilesDirectory: dir,
    },
    {
      worktreeEnvironment: {
        IORI_PORT: "16500",
        IORI_WORKTREE_PATH: dir,
        IORI_ROOT_PATH: dir,
      },
    },
  );
  const output = execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import bridge from ${JSON.stringify(new URL("./amp/iori-bridge.js", import.meta.url).href)};
    const callbacks = new Map();
    bridge({on: (name, callback) => callbacks.set(name,callback)});
    const start = callbacks.get("agent.start");
    console.log(JSON.stringify([await start({}),await start({})]));
  `,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        ...launch.env,
        IORI_CLI_HOOK_URL: "http://127.0.0.1:1/",
      },
    },
  );
  assert.deepEqual(JSON.parse(output), [
    {
      message: {
        content:
          "Team context\n\nThis worktree is allocated ports 16500-16509 via the IORI_PORT environment variable (IORI_PORT=16500). When starting development servers or test services, prefer ports in this range. When sharing a web page or mockup for the user to inspect, serve it on a port in this range and share the http://localhost:<port>/ URL instead of a file:// path.",
        display: false,
      },
    },
    null,
  ]);
});

test("各 CLI の hook は割り当てたポートを毎回返し、チームの指示は起動・再開ごとに一度だけ返す", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "iori-port-hooks-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const role = "Team instructions";
  const file = join(dir, "role.md");
  await writeFile(file, role);
  const text =
    "This worktree is allocated ports 12340-12349 via the IORI_PORT environment variable (IORI_PORT=12340). When starting development servers or test services, prefer ports in this range. When sharing a web page or mockup for the user to inspect, serve it on a port in this range and share the http://localhost:<port>/ URL instead of a file:// path.";
  const shell = {
    id: "bash",
    label: "Bash",
    executable: "/bin/bash",
    args: [],
  };
  for (const [id, event, read] of [
    [
      "claude",
      "SessionStart",
      (s: string) => JSON.parse(s).hookSpecificOutput.additionalContext,
    ],
    [
      "codex",
      "SessionStart",
      (s: string) => JSON.parse(s).hookSpecificOutput.additionalContext,
    ],
    [
      "antigravity",
      "SessionStart",
      (s: string) => JSON.parse(s).injectSteps[0].systemMessage.systemMessage,
    ],
    ["cursor", "sessionStart", (s: string) => JSON.parse(s).additional_context],
    ["kiro", "SessionStart", (s: string) => s.trimEnd()],
    [
      "vtcode",
      "session_start",
      (s: string) => JSON.parse(s).hookSpecificOutput.additionalContext,
    ],
    [
      "vibe",
      "session_start",
      (s: string) => JSON.parse(s).hook_specific_output.additional_context,
    ],
    ["hermes", "pre_llm_call", (s: string) => JSON.parse(s).context],
    ["kimi-code", "UserPromptSubmit", (s: string) => JSON.parse(s).message],
    ...["muse-code", "qoder", "codebuddy", "grok"].map(
      (id) =>
        [
          id,
          "SessionStart",
          (s: string) => JSON.parse(s).hookSpecificOutput.additionalContext,
        ] as const,
    ),
  ] as const) {
    const definition = cliDefinitions.find((cli) => cli.id === id)!;
    const user = ["qoder", "codebuddy"].includes(id)
      ? '--append-system-prompt "my rules"'
      : id === "grok"
        ? '--rules "user rules"'
        : id === "claude"
          ? "--append-system-prompt-file user.md"
          : id === "codex"
            ? "-c developer_instructions=mine"
            : "";
    const launch = (team?: TeamLaunch) =>
      buildCliLaunch(definition, id, shell, user, "0.156.0", true, team, {
        worktreeEnvironment: {
          IORI_PORT: "12340",
          IORI_WORKTREE_PATH: dir,
          IORI_ROOT_PATH: dir,
        },
      });
    const run = async (
      env: Record<string, string> | undefined,
      url = "http://127.0.0.1:1/",
    ) => {
      const result = promisify(execFile)(
        process.execPath,
        [
          fileURLToPath(new URL("./hook-script.mjs", import.meta.url)),
          "-",
          "-",
          id,
        ],
        {
          env: { ...env, IORI_CLI_HOOK_URL: url },
        },
      );
      result.child.stdin!.end(JSON.stringify({ hook_event_name: event }));
      return (await result).stdout;
    };
    const single = await launch();
    assert.equal(single.initialInput, undefined, id);
    assert.equal(read(await run(single.env)), text, id);
    assert.equal(await run(single.env, ""), "", id);
    assert.doesNotMatch(single.command, /allocated ports|Read .*instructions/u);
    if (
      [
        "claude",
        "codex",
        "grok",
        "hermes",
        "kimi-code",
        "qoder",
        "codebuddy",
      ].includes(id)
    ) {
      const team = {
        candidate: { id: "child", cli: id, model: "", tools: [], minimum: "" },
        instructionFile: file,
        instructions: role,
        commandDirectory: dir,
        teamFilesDirectory: dir,
        trustWorkspace: false,
      };
      if (id === "codex") {
        const launched = await launch(team);
        for (const result of [
          launched,
          await launch({ ...team, resume: true }),
          await buildCliLaunch(
            definition,
            id,
            shell,
            user,
            "0.156.0",
            false,
            team,
          ),
        ]) {
          const words = startupArgumentWords(result.command, shell)!.map(
            (word) => word.value,
          );
          assert.ok(
            words.includes(`developer_instructions=${JSON.stringify(role)}`),
          );
          assert.equal(result.env?.IORI_CLI_HOOK_INSTRUCTION_FILE, undefined);
        }
        assert.equal(read(await run(launched.env)), text, id);
        continue;
      }
      for (const resume of [false, true]) {
        const result = await launch({ ...team, resume });
        if (user) assert.ok(result.command.includes(user), id);
        assert.equal(result.initialInput, undefined, id);
        assert.equal(read(await run(result.env)), role + "\n\n" + text, id);
        assert.equal(read(await run(result.env)), text, id);
        if (id === "claude") {
          const hook = fileURLToPath(
            new URL("./hook-script.mjs", import.meta.url),
          );
          const compact = promisify(execFile)(
            process.execPath,
            [hook, "SessionStart", "-", id],
            {
              env: { ...result.env, IORI_CLI_HOOK_URL: "http://127.0.0.1:1/" },
            },
          );
          compact.child.stdin!.end(JSON.stringify({ source: "compact" }));
          assert.equal(read((await compact).stdout), role + "\n\n" + text);
          assert.equal(read(await run(result.env)), text);
        }
      }
    }
  }
});
