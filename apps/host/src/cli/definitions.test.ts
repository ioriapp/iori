import { readDefinition } from "./definition-file.ts";
import { cliDefinition } from "./definition-builder.ts";
import { formatShellCommand } from "./shell-command.ts";
import { buildCliLaunch } from "./cli-launch.ts";
import { startupArgumentWords } from "./team-startup-arguments.ts";
import { portContext, worktreeContextText } from "./worktree-context.ts";
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import {
  cliDefinitions,
  bundledDefinition,
  definitionInfo,
  saveUserDefinition,
  removeUserDefinition,
  type TeamLaunch,
  type CliDefinition,
} from "./definitions.ts";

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
  ["muse-code", []],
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
    "Worktree ports: 21560-21569 (IORI_PORT=21560). Use this range for dev/test servers and share user-facing pages as http://localhost:<port>/ (not file://).";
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
  assert.doesNotMatch(legacy.command, /Worktree ports/u);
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
          "\nWhen a Web Preview tab is shared with you, use `iori preview --help`.",
      );
    }
  }
});

const customCli = { id: "custom", name: "Custom", command: "custom" };

function customDefinition(fields: object) {
  const file = { ...customCli, ...fields };
  const result = readDefinition(file, file.id);
  assert.ok("definition" in result);
  return cliDefinition(result.definition, JSON.stringify(file), "user", "");
}

function modelCatalog(definition: CliDefinition, output?: object) {
  const shell =
    process.platform === "win32"
      ? { id: "cmd", label: "cmd", executable: "cmd.exe", args: [] }
      : { id: "bash", label: "Bash", executable: "/bin/bash", args: [] };
  const command = output
    ? formatShellCommand(
        process.execPath,
        ["-e", "console.log(process.argv[1])", JSON.stringify(output)],
        shell,
      )
    : definition.command;
  return definition.modelCatalog!(shell, command, new AbortController().signal);
}

test("速度ごとの引数をテンプレートより優先し、定義順で一度だけ渡す", async () => {
  const definition = customDefinition({
    launch: {
      serviceTier: ["--speed", "{serviceTier}", "speed={serviceTier:json}"],
      model: ["--model", "{model}"],
      serviceTiers: {
        auto: [],
        flex: ["--flex"],
        priority: {
          args: ["--tier={serviceTier}"],
          name: "Fast",
          description: "Low latency",
        },
      },
    },
    models: {
      candidates: [
        {
          name: "custom",
          serviceTiers: [
            "flex",
            { id: "auto" },
            { id: "priority", name: "Quick", description: "Faster" },
          ],
        },
        { name: "slow", serviceTiers: [] },
      ],
    },
  });
  assert.deepEqual(await modelCatalog(definition), {
    models: [
      {
        name: "custom",
        efforts: [],
        serviceTiers: [
          { id: "flex", name: "flex" },
          { id: "auto", name: "auto" },
          { id: "priority", name: "Quick", description: "Faster" },
        ],
      },
      { name: "slow", efforts: [], serviceTiers: [] },
    ],
    serviceTiers: [
      { id: "auto", name: "auto" },
      { id: "flex", name: "flex" },
      { id: "priority", name: "Fast", description: "Low latency" },
    ],
    permissions: [],
  });
  const args = (tier?: string) => {
    const launch = team(definition.id);
    launch.candidate.model = "custom";
    launch.candidate.serviceTier = tier;
    return definition.teamArguments!(launch);
  };
  for (const tier of [undefined, "", "auto"])
    assert.deepEqual(args(tier), ["--model", "custom"]);
  assert.deepEqual(args("flex"), ["--flex", "--model", "custom"]);
  assert.deepEqual(args("priority"), ["--tier=priority", "--model", "custom"]);
  const tier = 'a"b\\c';
  assert.deepEqual(args(tier), [
    "--speed",
    tier,
    "speed=" + JSON.stringify(tier),
    "--model",
    "custom",
  ]);
});

test("モデル一覧の JSON から有効な速度候補を読み、対象プロバイダーの未指定モデルだけ補完する", async () => {
  const definition = customDefinition({
    launch: {
      serviceTiers: { auto: ["--auto"] },
      serviceTierProviders: ["openai"],
    },
    models: {
      list: {
        args: [],
        format: "json",
        items: "$[*]",
        name: "id",
        serviceTiers: "tiers",
      },
    },
  });
  const catalog = await modelCatalog(definition, [
    {
      id: "openai/first",
      tiers: [
        "priority",
        null,
        "",
        { id: " " },
        { id: 1 },
        { id: "flex", name: " ", description: 3 },
        { id: "default", name: "Standard", description: "Normal" },
      ],
    },
    { id: "openai/second", tiers: [] },
    { id: "openai/vendor/third" },
    { id: "openai" },
  ]);
  assert.deepEqual(catalog.models, [
    {
      name: "openai/first",
      efforts: [],
      serviceTiers: [
        { id: "priority", name: "priority" },
        { id: "flex", name: "flex" },
        { id: "default", name: "Standard", description: "Normal" },
      ],
    },
    { name: "openai/second", efforts: [], serviceTiers: [] },
    {
      name: "openai/vendor/third",
      efforts: [],
      serviceTiers: [{ id: "auto", name: "auto" }],
    },
    { name: "openai", efforts: [] },
  ]);
  assert.equal(catalog.serviceTiers, undefined);
});

test("速度の定義の形式が不正な場合は該当する項目を返す", () => {
  const check = (fields: object, field: string, type?: string) => {
    assert.deepEqual(
      readDefinition({ ...customCli, ...fields }, customCli.id),
      {
        reason: type
          ? { kind: "type", field, type }
          : { kind: "missing", field },
      },
    );
  };
  check({ launch: { serviceTier: "fast" } }, "launch.serviceTier", "strings");
  check({ launch: { serviceTiers: [] } }, "launch.serviceTiers", "object");
  check({ launch: { serviceTiers: { " ": [] } } }, "launch.serviceTiers");
  check(
    { launch: { serviceTiers: { fast: [false] } } },
    "launch.serviceTiers.fast",
    "strings",
  );
  check(
    { launch: { serviceTiers: { fast: {} } } },
    "launch.serviceTiers.fast.args",
  );
  check(
    { launch: { serviceTiers: { fast: { args: [], name: " " } } } },
    "launch.serviceTiers.fast.name",
  );
  check(
    { launch: { serviceTierProviders: ["openai", " "] } },
    "launch.serviceTierProviders[1]",
  );
  check(
    { models: { candidates: [{ name: "m", serviceTiers: [{}] }] } },
    "models.candidates[0].serviceTiers[0].id",
  );
  check(
    {
      models: {
        list: {
          args: [],
          format: "json",
          items: "$[*]",
          name: "id",
          serviceTiers: 1,
        },
      },
    },
    "models.list.serviceTiers",
    "string",
  );
});

test("Codex は以前の上書き定義に同梱の速度引数を引き継ぎ、空配列による無効化を尊重する", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-codex-"));
  t.after(async () => {
    await removeUserDefinition(root, "codex");
    await rm(root, { recursive: true, force: true });
  });
  const file = JSON.parse(definitionInfo(bundledDefinition("codex")!)!.text);
  assert.deepEqual(file.launch.serviceTier, [
    "-c",
    "service_tier={serviceTier:json}",
  ]);
  const member = team("codex");
  member.candidate.serviceTier = "priority";
  const overrides = async () => {
    await saveUserDefinition(root, "codex", JSON.stringify(file));
    const definition = cliDefinitions.find((cli) => cli.id === "codex")!;
    assert.equal(definitionInfo(definition)?.source, "override");
    return definition.teamArguments!(member).filter((arg) =>
      arg.startsWith("service_tier="),
    );
  };
  delete file.launch.serviceTier;
  assert.deepEqual(await overrides(), ['service_tier="priority"']);
  file.launch.serviceTiers = { flex: ["-c", 'service_tier="flex"'] };
  assert.deepEqual(await overrides(), ['service_tier="priority"']);
  file.launch.serviceTier = [];
  assert.deepEqual(await overrides(), []);
});

test("omp は OpenAI のモデルだけに 7 種の速度を提示し、選択時だけ起動引数を渡す", async () => {
  const omp = bundledDefinition("omp")!;
  const selectors = [
    "openai-codex/gpt",
    "openai/gpt",
    "anthropic/sonnet",
    "opencode-go/glm",
  ];
  const catalog = await modelCatalog(omp, {
    models: selectors.map((selector) => ({ selector })),
  });
  const serviceTiers = [
    "none",
    "auto",
    "default",
    "flex",
    "scale",
    "priority",
    "ultrafast",
  ].map((id) => ({ id, name: id }));
  assert.equal(catalog.serviceTiers, undefined);
  assert.deepEqual(
    catalog.models,
    selectors.map((name, index) => ({
      name,
      efforts: [],
      ...(index < 2 ? { serviceTiers } : {}),
    })),
  );
  const member = team("omp");
  member.candidate.model = "openai/gpt";
  for (const tier of ["priority", "none", undefined]) {
    member.candidate.serviceTier = tier;
    const args = omp.teamArguments!(member);
    assert.deepEqual(args.slice(0, args.indexOf("--append-system-prompt")), [
      "--model",
      "openai/gpt",
      ...(tier ? ["--service-tier", tier] : []),
    ]);
  }
});

test("CLI 設定は定義順で引数を補い、一覧には選択肢の情報だけを返す", async () => {
  const definition = customDefinition({
    launch: {
      options: {
        webSearch: {
          label: "Web search",
          values: {
            disabled: {
              args: ["--no-search"],
              label: "Disabled",
              description: "Disable web search",
            },
            live: ["--search={model}"],
          },
        },
        extra: { values: { on: { args: ["--extra"] } } },
      },
      model: ["--model", "{model}"],
    },
  });
  assert.deepEqual((await modelCatalog(definition)).options, [
    {
      key: "webSearch",
      label: "Web search",
      values: [
        {
          id: "disabled",
          label: "Disabled",
          description: "Disable web search",
        },
        { id: "live", label: "live" },
      ],
    },
    { key: "extra", label: "extra", values: [{ id: "on", label: "on" }] },
  ]);
  const member = team("custom");
  member.candidate.model = "example";
  member.candidate.options = { extra: "on", webSearch: "live" };
  assert.deepEqual(definition.teamArguments!(member), [
    "--search=example",
    "--extra",
    "--model",
    "example",
  ]);
});

test("CLI 設定は __proto__ や constructor を継承した項目と区別する", () => {
  const definition = customDefinition({
    launch: {
      options: {
        ["__proto__"]: { values: { constructor: ["--first"] } },
        constructor: { values: { ["__proto__"]: ["--second"] } },
        extra: { values: { on: ["--extra"] } },
      },
    },
  });
  const member = team("custom");
  member.candidate.options = {
    ["__proto__"]: "constructor",
    constructor: "__proto__",
  };
  Object.setPrototypeOf(member.candidate.options, { extra: "on" });
  assert.deepEqual(definition.teamArguments!(member), ["--first", "--second"]);
  for (const extra of ["__proto__", "constructor"]) {
    member.candidate.options = { extra };
    assert.deepEqual(definition.teamArguments!(member), []);
  }
});

test("CLI 設定の定義が不正な場合は該当する項目を返す", () => {
  const check = (options: unknown, field: string, type?: string) => {
    assert.deepEqual(
      readDefinition({ ...customCli, launch: { options } }, customCli.id),
      {
        reason: type
          ? { kind: "type", field, type }
          : { kind: "missing", field },
      },
    );
  };
  check([], "launch.options", "object");
  check({ " ": { values: {} } }, "launch.options");
  check({ x: [] }, "launch.options.x", "object");
  check({ x: { label: " ", values: {} } }, "launch.options.x.label");
  check({ x: {} }, "launch.options.x.values");
  check({ x: { values: [] } }, "launch.options.x.values", "object");
  check({ x: { values: { " ": [] } } }, "launch.options.x.values");
  const choice = (y: unknown, suffix: string, type?: string) =>
    check({ x: { values: { y } } }, "launch.options.x.values.y" + suffix, type);
  choice([false], "", "strings");
  choice({}, ".args");
  choice({ args: "bad" }, ".args", "strings");
  choice({ args: [], label: 1 }, ".label", "string");
  choice({ args: [], description: " " }, ".description");
});

const bash = { id: "bash", label: "Bash", executable: "/bin/bash", args: [] };
const argv = (command: string) =>
  startupArgumentWords(command, bash)!.map(({ value }) => value);

test("Codex の Web 検索は 4 種類を指定でき、指定時のみ --search と既存の web_search を置き換える", async () => {
  const codex = bundledDefinition("codex")!;
  const member = team("codex");
  const saved =
    "--search -c web_search=live --config=web_search=cached -c tui.theme=dark";
  for (const mode of ["disabled", "cached", "indexed", "live", undefined]) {
    member.candidate.options = mode ? { webSearch: mode } : undefined;
    const launch = await buildCliLaunch(
      codex,
      "codex",
      bash,
      saved,
      undefined,
      false,
      member,
    );
    const args = argv(launch.command);
    assert.deepEqual(
      args.filter((arg) => arg === "--search" || arg.includes("web_search=")),
      mode
        ? [`web_search="${mode}"`]
        : ["--search", "web_search=live", "--config=web_search=cached"],
    );
    assert.ok(args.includes("tui.theme=dark"));
  }
});

test("Grok Build の Web 検索・サブエージェントと Pi の MCP の無効化は起動引数に一度だけ指定する", async () => {
  for (const [id, options, flags] of [
    [
      "grok",
      { subagents: "disabled", webSearch: "disabled" },
      ["--disable-web-search", "--no-subagents"],
    ],
    ["pi", { mcp: "disabled" }, ["--no-mcp"]],
  ] as const) {
    const definition = bundledDefinition(id)!;
    const member = team(id);
    member.candidate.options = options;
    const launch = await buildCliLaunch(
      definition,
      id,
      bash,
      flags.join(" "),
      undefined,
      false,
      member,
    );
    assert.deepEqual(
      argv(launch.command).filter((arg) => flags.some((flag) => flag === arg)),
      flags,
    );
    assert.deepEqual(
      definition.teamArguments!(member).slice(0, flags.length),
      flags,
    );
  }
});

test("OpenCode V2 だけが Web 検索の設定を返し、モデルや指示がなくても既存の設定に反映する", async () => {
  const definition = bundledDefinition("opencode")!;
  const saved = process.env.OPENCODE_CONFIG_CONTENT;
  try {
    const existing = {
      model: "existing",
      websearch: true,
      theme: "dark",
      instructions: ["mine.md"],
    };
    process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify(existing);
    for (const version of ["1.4.2", "2.3.0"]) {
      const shell =
        process.platform === "win32"
          ? { id: "cmd", label: "cmd", executable: "cmd.exe", args: [] }
          : bash;
      const command = formatShellCommand(
        process.execPath,
        [
          "-e",
          "console.log(process.argv.includes('--version') ? process.argv[1] : process.argv[2])",
          version,
          JSON.stringify({ data: [{ id: "m", providerID: "p" }] }),
        ],
        shell,
      );
      const catalog = await definition.modelCatalog!(
        shell,
        command,
        new AbortController().signal,
      );
      const v2 = version.startsWith("2.");
      assert.deepEqual(
        catalog.options,
        v2
          ? [
              {
                key: "webSearch",
                label: "Web search",
                values: [{ id: "disabled", label: "Disabled" }],
              },
            ]
          : undefined,
      );
      const member = { ...team("opencode"), version };
      member.candidate.options = { webSearch: "disabled" };
      const env = definition.launchEnvironment!({
        ...member,
        instructionFile: "",
      });
      if (v2)
        assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT!), {
          ...existing,
          websearch: false,
        });
      else assert.deepEqual(env, {});
      member.candidate.model = "provider/model";
      const config = JSON.parse(
        definition.launchEnvironment!(member).OPENCODE_CONFIG_CONTENT!,
      );
      assert.deepEqual(config, {
        ...existing,
        instructions: ["mine.md", member.instructionFile],
        ...(v2 ? { model: "provider/model", websearch: false } : {}),
      });
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCODE_CONFIG_CONTENT;
    else process.env.OPENCODE_CONFIG_CONTENT = saved;
  }
});

test("Claude Code のチーム起動・単独の自動化・再開で禁止ツールの引用を保ち、Web 検索を無効にしたときだけ WebSearch を追加する", async () => {
  const claude = bundledDefinition("claude")!;
  const catalog = await modelCatalog(claude, {
    type: "control_response",
    response: {
      request_id: "iori-models",
      subtype: "success",
      response: { models: [{ value: "opus", displayName: "Opus" }] },
    },
  });
  assert.deepEqual(catalog.options, [
    {
      key: "webSearch",
      label: "Web search",
      values: [{ id: "disabled", label: "Disabled" }],
    },
  ]);
  const member = { ...team("claude"), initial };
  member.candidate.options = { webSearch: "disabled" };
  assert.deepEqual(claude.teamArguments!(member).slice(-4), [
    "--disallowedTools",
    "WebSearch",
    "--",
    initial,
  ]);
  const tools = '--disallowedTools "Read($HOME/.ssh/**)"';
  const saved = tools + " --add-dir /user";
  for (const disabled of [true, false]) {
    member.candidate.options = disabled ? { webSearch: "disabled" } : undefined;
    for (const mode of ["team", "resume", "automation"]) {
      const automation = mode === "automation";
      const launch = await buildCliLaunch(
        claude,
        "claude",
        bash,
        saved,
        undefined,
        false,
        automation ? undefined : { ...member, resume: mode === "resume" },
        automation ? { execution: member } : undefined,
      );
      for (const command of automation
        ? [launch.command, launch.storedCommand!]
        : [launch.command]) {
        const args = argv(command);
        assert.ok(command.includes(automation ? saved : tools), command);
        assert.deepEqual(
          args.filter((_, i) => args[i - 1] === "--disallowedTools"),
          disabled
            ? ["Read($HOME/.ssh/**)", "WebSearch"]
            : ["Read($HOME/.ssh/**)"],
        );
      }
    }
  }
});

test("チームのルールファイルと CLI ごとの配信は起動・再開で維持される", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "iori-team-rules-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const mailbox = join(directory, "mailbox");
  await mkdir(mailbox);
  const shell = {
    id: "bash",
    label: "Bash",
    executable: "/bin/bash",
    args: [],
  };
  const frontmatter = "---\ntrigger: always_on\n---\n";
  const long = "first line\r\n" + "日本語😀".repeat(5_000) + "\nlast line\n";
  for (const id of ["antigravity", "vibe"]) {
    const delivery = join(directory, id);
    await mkdir(delivery);
    const member = {
      ...team(id),
      teamFilesDirectory: delivery,
      commandMailboxDirectory: mailbox,
      instructionFile: join(delivery, "parent.md"),
      trustWorkspace: true,
    };
    const options = {
      cwd: directory,
      worktreeEnvironment: {
        IORI_PORT: "10480",
        IORI_WORKTREE_PATH: directory,
        IORI_ROOT_PATH: directory,
      },
    };
    const definition = cliDefinitions.find((cli) => cli.id === id)!;
    const launch = (resume: boolean, instructions: string) =>
      buildCliLaunch(
        definition,
        definition.command,
        shell,
        "",
        undefined,
        true,
        {
          ...member,
          resume,
          instructions,
          initial: resume ? undefined : "Read handoff.md.",
        },
        {
          ...options,
          arguments: resume
            ? definition.resumeArguments!({ id: "previous" })
            : [],
        },
      );
    for (const resume of [false, true]) {
      const launched = await launch(
        resume,
        id === "antigravity" && !resume ? long : member.instructions,
      );
      const words = startupArgumentWords(launched.command, shell)!.map(
        ({ value }) => value,
      );
      assert.deepEqual(
        words.filter((_, index) => words[index - 1] === "--add-dir"),
        [mailbox, delivery],
      );
      assert.equal(words.includes("previous"), resume);
      assert.equal(words.includes("Read handoff.md."), !resume);
      assert.ok(!words.includes(member.instructionFile));
      assert.equal(launched.env?.IORI_CLI_HOOK_ENV_CONTEXT, undefined);
      assert.equal(launched.env?.IORI_CLI_HOOK_INSTRUCTION_FILE, undefined);
      const root = join(delivery, "AGENTS.md");
      const rules = await readFile(root, "utf8");
      const port = /IORI_PORT=10480/u;
      if (process.platform !== "win32")
        assert.equal((await stat(root)).mode & 0o777, 0o600);
      if (id === "antigravity") {
        assert.deepEqual(JSON.parse(words[words.indexOf("--settings") + 1]!), {
          trustedWorkspaces: [directory, mailbox, delivery],
        });
        const folder = join(delivery, ".agents", "rules");
        const segments = await readdir(folder);
        if (!resume) {
          assert.equal(rules, "first line\r\n");
          assert.ok(segments.length > 1);
          const parts = await Promise.all(
            segments.map(async (name) => {
              const path = join(folder, name);
              const text = await readFile(path, "utf8");
              assert.ok(text.startsWith(frontmatter));
              assert.ok(Buffer.byteLength(text) <= 23_500);
              if (process.platform !== "win32")
                assert.equal((await stat(path)).mode & 0o777, 0o600);
              return text.slice(frontmatter.length);
            }),
          );
          const combined = rules + parts.join("");
          assert.equal(combined.slice(0, long.length), long);
          assert.match(combined, port);
          continue;
        }
        assert.deepEqual(segments, []);
      }
      assert.ok(rules.startsWith(member.instructions));
      assert.match(rules, port);
    }
  }
});

test("チームのシステムプロンプトを渡す CLI は再開時に同じ指示を受け取る", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "iori-team-resume-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const shell = {
    id: "bash",
    label: "Bash",
    executable: "/bin/bash",
    args: [],
  };
  const session = {
    id: "last-session",
    file: join(directory, "session.jsonl"),
  };
  for (const [id, version] of [
    ["claude", "2.1.83"],
    ["codex", "0.156.0"],
    ["pi", "0.79.0"],
    ["omp", "1.0.0"],
    ["opencode", "1.2.3"],
    ["opencode", "2.0.0"],
    ["grok", "2.4.4"],
    ["qoder", "1.0.0"],
    ["codebuddy", "1.0.0"],
  ] as const) {
    const definition = cliDefinitions.find((cli) => cli.id === id)!;
    const instructionFile = join(directory, "role.md");
    const member = {
      ...team(id),
      teamFilesDirectory: directory,
      instructionFile,
    };
    const resumeArguments = definition.resumeArguments!(session)!;
    assert.ok(resumeArguments.length > 0, id);
    const launched = await buildCliLaunch(
      definition,
      definition.command,
      shell,
      "",
      version,
      true,
      { ...member, resume: true },
      {
        arguments: resumeArguments,
        worktreeEnvironment: {
          IORI_PORT: "10480",
          IORI_WORKTREE_PATH: directory,
          IORI_ROOT_PATH: directory,
        },
      },
    );
    const words = startupArgumentWords(launched.command, shell)!.map(
      ({ value }) => value,
    );
    assert.deepEqual(words.slice(-resumeArguments.length), resumeArguments, id);
    assert.equal(launched.initialInput, undefined, id);
    switch (id) {
      case "codex":
        assert.ok(
          words.includes(
            "developer_instructions=" + JSON.stringify(member.instructions),
          ),
        );
        break;
      case "opencode":
        assert.equal(launched.env?.IORI_TEAM_FILES_DIRECTORY, directory);
        assert.ok(
          JSON.parse(
            launched.env!.OPENCODE_CONFIG_CONTENT!,
          ).instructions.includes(instructionFile),
        );
        break;
      default:
        assert.ok(
          words.some((word) => word.includes(instructionFile)),
          id,
        );
    }
  }
});

const request = "Read /delivery/request.md and follow its instructions.";

/** Counts each text in everything that one launch hands to the CLI. */
async function launchedTexts(
  definition: CliDefinition,
  savedArguments: string,
  version: string | undefined,
  member: TeamLaunch,
) {
  const launched = await buildCliLaunch(
    definition,
    definition.command,
    bash,
    savedArguments,
    version,
    true,
    member,
    {
      cwd: member.teamFilesDirectory,
      worktreeEnvironment: {
        IORI_PORT: "10480",
        IORI_WORKTREE_PATH: member.teamFilesDirectory,
        IORI_ROOT_PATH: member.teamFilesDirectory,
      },
    },
  );
  const words = argv(launched.command);
  const config = JSON.parse(launched.env?.OPENCODE_CONFIG_CONTENT ?? "{}");
  // A file counts only when the launch makes the CLI read it.
  const files = [
    ...words
      .filter((_, index) => words[index - 1] === "--add-dir")
      .map((directory) => join(directory, "AGENTS.md")),
    ...(config.instructions ?? []),
  ];
  const texts = [
    ...words,
    launched.initialInput ?? "",
    ...Object.values(launched.env ?? {}),
    ...(await Promise.all(
      files.map((file) => readFile(file, "utf8").catch(() => "")),
    )),
  ];
  return (...values: string[]) =>
    texts.reduce(
      (total, text) =>
        total +
        values.reduce((sum, value) => sum + text.split(value).length - 1, 0),
      0,
    );
}

test("全登録 CLI のチーム起動・再開で、役割指示とポート案内をそれぞれ 1 経路だけで渡す", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "iori-single-delivery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const config = process.env.OPENCODE_CONFIG_CONTENT;
  delete process.env.OPENCODE_CONFIG_CONTENT;
  t.after(() => {
    if (config !== undefined) process.env.OPENCODE_CONFIG_CONTENT = config;
  });
  let cases = 0;
  for (const definition of cliDefinitions) {
    const option = definitionInfo(definition)!.file.launch.instructionFile?.[0];
    const roleNames =
      typeof definition.worktreeContext === "object" &&
      typeof definition.worktreeContext.role === "object"
        ? definition.worktreeContext.role.names
        : [];
    const conflicts = [
      ...new Set([
        ...(definition.id === "codex"
          ? ["-c developer_instructions=custom"]
          : []),
        ...(option ? [`${option} custom.md`] : []),
        ...roleNames.map((name) => `${name} custom.md`),
        ...(definition.worktreeContext === "rules" ? ["-- prompt"] : []),
      ]),
    ];
    for (const version of definition.id === "opencode"
      ? ["1.2.3", "2.4.4"]
      : ["2.4.4"])
      for (const savedArguments of ["", ...conflicts])
        for (const resume of [false, true])
          for (const initial of [undefined, request]) {
            const label = JSON.stringify({
              cli: definition.id,
              version,
              savedArguments,
              resume,
              initial,
            });
            const directory = join(root, String(cases++));
            await mkdir(directory);
            const member = {
              ...team(definition.id),
              teamFilesDirectory: directory,
              resume,
              initial,
            };
            const count = await launchedTexts(
              definition,
              savedArguments,
              version,
              member,
            );
            assert.equal(
              count(member.instructionFile, member.instructions),
              1,
              `role: ${label}`,
            );
            const ports = count("IORI_PORT=10480");
            if (definition.worktreeContext || definition.teamRules)
              assert.equal(ports, 1, `ports: ${label}`);
            else assert.ok(ports <= 1, `ports: ${label}`);
            assert.equal(count(request), initial ? 1 : 0, `request: ${label}`);
          }
  }
  t.diagnostic(`${cliDefinitions.length} CLIs, ${cases} launches`);
});

test("配信経路を持たないユーザー定義 CLI は新規起動の最初の入力で役割指示を一度だけ読み、再開では読まない", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "iori-user-delivery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const launch of [
    {},
    { initialPrompt: { mode: "argument", args: ["--prompt", "{prompt}"] } },
  ]) {
    const definition = customDefinition({ launch });
    for (const resume of [false, true])
      for (const initial of [undefined, request]) {
        const count = await launchedTexts(definition, "", undefined, {
          ...team(definition.id),
          teamFilesDirectory: directory,
          resume,
          initial,
        });
        const label = JSON.stringify({ launch, resume, initial });
        assert.equal(count(read), resume ? 0 : 1, label);
        assert.equal(count("/delivery/request.md"), initial ? 1 : 0, label);
      }
  }
});

test("ポートと Web Preview の案内は上限のバイト数に収まる", () => {
  assert.ok(Buffer.byteLength(portContext(10200)) <= 180);
  assert.ok(Buffer.byteLength(worktreeContextText(10200, true)) <= 260);
});
