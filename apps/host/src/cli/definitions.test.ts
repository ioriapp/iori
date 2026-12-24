import { buildCliLaunch } from "./cli-launch.ts";
import { startupArgumentWords } from "./team-startup-arguments.ts";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { cliDefinitions, type TeamLaunch } from "./definitions.ts";

function team(cli: string): TeamLaunch {
  return {
    candidate: { id: "parent", cli, model: "", tools: [], minimum: "" },
    instructionFile: "/team/instructions.md",
    teamFilesDirectory: "/team",
    trustWorkspace: false,
    instructions: "Team instructions",
    commandDirectory: "/bin",
  };
}

const read = "Read /team/instructions.md and follow its instructions.";
const initial = "Review changes";

test("Claude Automation retains speed and user settings on launch and resume", async () => {
  const definition = cliDefinitions.find((entry) => entry.id === "claude")!;
  const shell = {
    id: "bash",
    label: "Bash",
    executable: "/bin/bash",
    args: [],
  };
  const member = team("claude");
  member.candidate.serviceTier = "fast";
  const launch = await buildCliLaunch(
    definition,
    "claude",
    shell,
    `--add-dir /user --settings '{"fastMode":false,"permissions":{"deny":["Edit"]}}'`,
    undefined,
    false,
    undefined,
    { execution: member },
  );
  for (const [command, directories] of [
    [launch.command, ["/team"]],
    [launch.storedCommand!, undefined],
  ] as const) {
    const args = startupArgumentWords(command, shell)!.map(
      (word) => word.value,
    );
    assert.deepEqual(
      args.filter((_, i) => args[i - 1] === "--add-dir"),
      ["/user"],
    );
    assert.deepEqual(
      args
        .filter((_, i) => args[i - 1] === "--settings")
        .map((arg) => JSON.parse(arg)),
      [
        {
          fastMode: true,
          permissions: {
            deny: ["Edit"],
            ...(directories && { additionalDirectories: directories }),
          },
        },
      ],
    );
  }
});

for (const [id, promptArgs, fileOption] of [
  ["antigravity", ["-i"]],
  ["opencode", ["--prompt"]],
  ["codebuddy", [], "--append-system-prompt"],
  ["qoder", ["-i"], "--append-system-prompt"],
  ["grok", [], "--rules"],
  ["kiro", []],
  ["vtcode"],
  ["kimi-code"],
  ["amp"],
  ["hermes", ["chat", "-q"]],
  ["vibe", ["--"]],
] as const) {
  test(`${id} は最初の依頼がなければ入力を待ち、依頼があればその本文だけを渡す`, () => {
    const definition = cliDefinitions.find((cli) => cli.id === id)!;
    const launch = team(id);
    const base = definition.teamArguments!({ ...launch, instructionFile: "" });
    const args =
      id === "grok"
        ? ["--rules", read, "--add-dir", "/team"]
        : fileOption
          ? [...base, fileOption, read]
          : base;
    if (id === "grok") assert.deepEqual(base, ["--add-dir", "/team"]);
    assert.deepEqual(definition.teamArguments!(launch), args);
    assert.equal(definition.teamInput?.(launch), undefined);
    const requested = { ...launch, initial };
    assert.deepEqual(
      definition.teamArguments!(requested),
      promptArgs ? [...args, ...promptArgs, initial] : args,
    );
    assert.equal(
      definition.teamInput?.(requested),
      promptArgs ? undefined : initial,
    );
  });
}

test("Cursor と Muse Code は最初の依頼でチームの指示ファイルを読み、再開時は入力を待つ", () => {
  for (const id of ["cursor", "muse-code"]) {
    const definition = cliDefinitions.find((cli) => cli.id === id)!;
    const launch = team(id);
    assert.ok(definition.teamArguments!(launch).includes(read));
    assert.ok(
      definition.teamArguments!({ ...launch, initial }).includes(
        read + " Then review changes",
      ),
    );
    const resumed = { ...launch, resume: true };
    assert.deepEqual(
      definition.teamArguments!(resumed),
      definition.teamArguments!({ ...launch, instructionFile: "" }),
    );
    assert.equal(definition.teamInput?.(resumed), undefined);
  }
});

test("OpenCode は依頼なしで会話を再開してもチームの指示を設定から読み、入力を待つ", () => {
  const definition = cliDefinitions.find((cli) => cli.id === "opencode")!;
  for (const version of ["1.2.3", "2.0.0"]) {
    const launch = { ...team("opencode"), version, resume: true };
    const env = definition.launchEnvironment!(launch);
    const config = JSON.parse(env.OPENCODE_CONFIG_CONTENT ?? "{}");
    assert.ok(config.instructions?.includes(launch.instructionFile), version);
    assert.deepEqual(definition.teamArguments!(launch), []);
    assert.equal(definition.teamInput?.(launch), undefined);
  }
});

test("OpenCode のチームでは既存の設定と指示を残し、V2 のモデルと新しい指示を同時に渡す", () => {
  const definition = cliDefinitions.find((cli) => cli.id === "opencode")!;
  const saved = process.env.OPENCODE_CONFIG_CONTENT;
  try {
    for (const existing of [
      undefined,
      '{"theme":"dark","instructions":["existing.md"]}',
      "{invalid",
    ]) {
      if (existing === undefined) delete process.env.OPENCODE_CONFIG_CONTENT;
      else process.env.OPENCODE_CONFIG_CONTENT = existing;
      for (const version of ["1.2.3", "2.0.0"]) {
        const launch = team("opencode");
        launch.candidate.model = "provider/model";
        launch.candidate.effort = "high";
        const env = {
          ...definition.launchEnvironment!({ ...launch, version }),
          ...definition.teamEnvironment!(launch),
        };
        assert.equal(env.IORI_TEAM_FILES_DIRECTORY, "/team");
        assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT!), {
          ...(existing?.includes("theme")
            ? {
                theme: "dark",
                instructions: ["existing.md", launch.instructionFile],
              }
            : { instructions: [launch.instructionFile] }),
          ...(version === "2.0.0" ? { model: "provider/model#high" } : {}),
        });
      }
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCODE_CONFIG_CONTENT;
    else process.env.OPENCODE_CONFIG_CONTENT = saved;
  }
});

test("追加の起動引数と設定はユーザーの指示とチームの指示を保持する", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "iori-context-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = process.env.OPENCODE_CONFIG_CONTENT;
  process.env.OPENCODE_CONFIG_CONTENT =
    '{/* user config */ "instructions":["mine.md"], "theme":"dark",}';
  t.after(() => {
    if (config === undefined) delete process.env.OPENCODE_CONFIG_CONTENT;
    else process.env.OPENCODE_CONFIG_CONTENT = config;
  });
  const text =
    "This worktree is allocated ports 21560-21569 via the IORI_PORT environment variable (IORI_PORT=21560). When starting development servers or test services, prefer ports in this range. When sharing a web page or mockup for the user to inspect, serve it on a port in this range and share the http://localhost:<port>/ URL instead of a file:// path.";
  const shell = {
    id: "bash",
    label: "Bash",
    executable: "/bin/bash",
    args: [],
  };
  const file = join(directory, "iori-worktree-ports.md");
  const worktreeEnvironment = {
    IORI_PORT: "21560",
    IORI_WORKTREE_PATH: directory,
    IORI_ROOT_PATH: directory,
  };
  const options = { contextDirectory: directory, worktreeEnvironment };
  const legacy = await buildCliLaunch(
    cliDefinitions.find((cli) => cli.id === "codex")!,
    "codex",
    shell,
    "-c developer_instructions=mine",
    "0.155.0",
    true,
    undefined,
    options,
  );
  assert.equal(legacy.env?.IORI_PORT, worktreeEnvironment.IORI_PORT);
  assert.equal(legacy.env?.IORI_CLI_HOOK_ENV_CONTEXT, undefined);
  assert.match(legacy.command, /developer_instructions=mine/u);
  assert.doesNotMatch(legacy.command, /allocated ports/u);
  for (const id of ["opencode", "grok"]) {
    const definition = cliDefinitions.find((cli) => cli.id === id)!;
    const member = {
      ...team(id),
      teamFilesDirectory: directory,
      initial: "Review my change",
    };
    for (const execution of [undefined, member]) {
      const result = await buildCliLaunch(
        definition,
        id,
        shell,
        "",
        "2.4.4",
        true,
        execution,
        options,
      );
      const words = startupArgumentWords(result.command, shell)!.map(
        (word) => word.value,
      );
      if (id === "opencode") {
        assert.deepEqual(JSON.parse(result.env!.OPENCODE_CONFIG_CONTENT!), {
          instructions: [
            "mine.md",
            ...(execution ? [member.instructionFile] : []),
            file,
          ],
          theme: "dark",
        });
        assert.equal(await readFile(file, "utf8"), text);
      } else {
        assert.equal(words.filter((word) => word === "--rules").length, 1);
        assert.equal(
          words[words.indexOf("--rules") + 1],
          (execution ? read + " " : "") + text,
        );
      }
      if (execution)
        assert.ok(
          words.includes(member.initial) ||
            result.initialInput === member.initial,
          id,
        );
      else assert.equal(result.initialInput, undefined);
    }
    if (id === "grok") {
      const launch = await buildCliLaunch(
        definition,
        id,
        shell,
        '-- "Review my changes"',
        "2.4.4",
        true,
        undefined,
        options,
      );
      const words = startupArgumentWords(launch.command, shell)!.map(
        (word) => word.value,
      );
      assert.deepEqual(words.slice(words.indexOf("--")), [
        "--",
        "Review my changes",
      ]);
      assert.equal(launch.env!.IORI_CLI_HOOK_ENV_CONTEXT, text);
      const ready = await buildCliLaunch(
        definition,
        id,
        shell,
        '-- "Review my changes"',
        "2.4.4",
        true,
        undefined,
        { ...options, browserPreviewReady: true },
      );
      assert.equal(
        ready.env!.IORI_CLI_HOOK_ENV_CONTEXT,
        text +
          "\nWhen the user explicitly shares a Web Preview tab with you, use `iori preview --help` to inspect or interact with it.",
      );
    }
  }
});
