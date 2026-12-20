import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { BoardAgent, CliUsageSourceInfo } from "@iori/protocol";
import { translator } from "../i18n.ts";
import {
  buildUsageSourceOptions,
  encodeUsageSourceValue,
  popoverDefaultUsageTarget,
  popoverUsageScope,
  upsertUsageMapping,
  usageTargetLabel,
} from "./usage-source-options.ts";

Object.assign(globalThis, { window: { crypto } });
registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier === "#native-platform"
        ? new URL("../native-platform-tauri.ts", import.meta.url).href
        : specifier,
      context,
    );
  },
  load(url, context, next) {
    if (url.endsWith(".tsx")) {
      const filePath = fileURLToPath(url);
      const source = readFileSync(filePath, "utf8");
      const { outputText } = ts.transpileModule(source, {
        fileName: filePath,
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    }
    return next(url, context);
  },
});
const { updateCliList } = await import("../cli-list.ts");
const { waitingDescription } = await import("./board/board-state.tsx");

const sources: CliUsageSourceInfo[] = [
  { cli: "codex", name: "Codex" },
  {
    cli: "opencode",
    name: "OpenCode",
    namedGroupsOnly: true,
    namedGroups: ["OpenCode Go"],
  },
  {
    cli: "claude",
    name: "Claude Code",
    namedGroupsOnly: true,
    namedGroups: ["Fable"],
  },
  {
    cli: "custom-empty",
    name: "Custom",
    namedGroupsOnly: true,
    namedGroups: [],
  },
  { cli: "legacy", name: "Legacy CLI", missing: true },
];

test("参照先の表示名と選択肢が仕様どおりに作られる", () => {
  const ja = translator("ja");
  assert.equal(usageTargetLabel(null, sources, ja), "なし");
  assert.equal(usageTargetLabel({ cli: "codex" }, sources, ja), "Codex");
  assert.equal(
    usageTargetLabel(
      { cli: "opencode", windowName: "OpenCode Go" },
      sources,
      ja,
    ),
    "OpenCode Go",
  );
  assert.equal(
    usageTargetLabel({ cli: "claude", windowName: "Fable" }, sources, ja),
    "Claude Code · Fable",
  );
  assert.equal(usageTargetLabel({ cli: "unknown" }, sources, ja), "unknown");

  const options = buildUsageSourceOptions({
    defaultTarget: { cli: "codex" },
    currentTarget: { cli: "legacy" },
    usageSources: sources,
    t: ja,
  });
  assert.deepEqual(
    options.map((option) => option.label),
    [
      "自動（Codex）",
      "Codex",
      "OpenCode Go",
      "Claude Code · Fable",
      "Custom",
      "Legacy CLI（このHostに見つかりません）",
      "なし",
    ],
  );
  assert.equal(options[0]!.value, "auto");
  assert.equal(options.at(-1)!.value, "none");

  const unselectedMissing = buildUsageSourceOptions({
    defaultTarget: null,
    currentTarget: { cli: "deleted-cli" },
    usageSources: sources,
    t: ja,
  });
  assert.deepEqual(
    unselectedMissing.map((option) => option.label),
    [
      "Codex",
      "OpenCode Go",
      "Claude Code · Fable",
      "Custom",
      "deleted-cli",
      "なし",
    ],
  );
  assert.equal(
    unselectedMissing[4]!.value,
    encodeUsageSourceValue({ cli: "deleted-cli" }),
  );
});

test("ポップオーバーの編集スコープと上書き更新が正しく動く", () => {
  assert.deepEqual(popoverUsageScope("openai-codex/gpt-5", []), {
    kind: "provider",
    name: "openai-codex",
  });
  assert.deepEqual(
    popoverUsageScope("openai-codex/gpt-5", [
      { kind: "model", name: "openai-codex/gpt-5", target: { cli: "codex" } },
    ]),
    { kind: "model", name: "openai-codex/gpt-5" },
  );
  assert.deepEqual(popoverUsageScope("solo-model", []), {
    kind: "model",
    name: "solo-model",
  });
  assert.deepEqual(popoverUsageScope("", []), { kind: "all", name: "" });

  const initial = [
    { kind: "provider" as const, name: "openai-codex", target: null },
  ];
  assert.deepEqual(
    upsertUsageMapping(initial, "provider", "OPENAI-CODEX", { cli: "codex" }),
    [{ kind: "provider", name: "OPENAI-CODEX", target: { cli: "codex" } }],
  );
  assert.deepEqual(
    upsertUsageMapping(initial, "provider", "openai-codex", "auto"),
    [],
  );
});

test("ポップオーバーの自動解決先はユーザーの全体規則と既定規則の優先順を反映する", () => {
  const ja = translator("ja");
  const allCodex = [
    { kind: "all" as const, name: "", target: { cli: "codex" } },
  ];
  const resolvedAll = popoverDefaultUsageTarget({
    cli: "pi",
    kind: "provider",
    name: "anthropic",
    supportsOwnUsage: true,
    userMappings: allCodex,
  });
  assert.deepEqual(resolvedAll, { cli: "codex" });
  const options = buildUsageSourceOptions({
    defaultTarget: resolvedAll,
    currentTarget: resolvedAll,
    usageSources: sources,
    t: ja,
  });
  assert.equal(options[0]!.label, "自動（Codex）");

  assert.equal(
    popoverDefaultUsageTarget({
      cli: "pi",
      kind: "provider",
      name: "anthropic",
      supportsOwnUsage: true,
      userMappings: [{ kind: "all", name: "", target: null }],
    }),
    null,
  );

  assert.deepEqual(
    popoverDefaultUsageTarget({
      cli: "pi",
      kind: "provider",
      name: "opencode-go",
      supportsOwnUsage: false,
      defaultMappings: [
        {
          kind: "provider",
          name: "opencode-go",
          target: { cli: "opencode", windowName: "OpenCode Go" },
        },
      ],
      userMappings: allCodex,
    }),
    { cli: "opencode", windowName: "OpenCode Go" },
  );

  assert.deepEqual(
    popoverDefaultUsageTarget({
      cli: "pi",
      kind: "model",
      name: "solo-model",
      supportsOwnUsage: true,
      userMappings: allCodex,
    }),
    { cli: "codex" },
  );

  assert.deepEqual(
    popoverDefaultUsageTarget({
      cli: "pi",
      kind: "provider",
      name: "anthropic",
      supportsOwnUsage: true,
      userMappings: [
        ...allCodex,
        {
          kind: "provider",
          name: "anthropic",
          target: { cli: "opencode", windowName: "OpenCode Go" },
        },
      ],
    }),
    { cli: "codex" },
  );

  assert.deepEqual(
    popoverDefaultUsageTarget({
      cli: "pi",
      kind: "model",
      name: "anthropic/claude-1",
      supportsOwnUsage: true,
      userMappings: [
        ...allCodex,
        {
          kind: "provider",
          name: "anthropic",
          target: { cli: "opencode", windowName: "OpenCode Go" },
        },
        {
          kind: "model",
          name: "anthropic/claude-1",
          target: { cli: "claude", windowName: "Fable" },
        },
      ],
    }),
    { cli: "opencode", windowName: "OpenCode Go" },
  );

  assert.deepEqual(
    popoverDefaultUsageTarget({
      cli: "pi",
      kind: "all",
      name: "",
      supportsOwnUsage: true,
      userMappings: allCodex,
    }),
    { cli: "pi" },
  );
});

test("cli.usage の pending と cli.usage.mappings.changed を遅延スナップショット後も反映する", () => {
  const usage = { windows: [{ minutes: 300, remaining: 80 }] };
  const mappings = [
    { kind: "provider" as const, name: "openai-codex", target: null },
  ];
  let state = updateCliList(
    { hostKey: "host", list: { clis: [] }, error: false },
    "host",
    { type: "reading" },
  );
  state = updateCliList(state, "host", {
    type: "changed",
    event: { type: "cli.usage", cliId: "codex", pending: true },
  });
  state = updateCliList(state, "host", {
    type: "changed",
    event: { type: "cli.usage.mappings.changed", cliId: "pi", mappings },
  });
  let received = updateCliList(state, "host", {
    type: "received",
    list: {
      clis: [
        { id: "codex", name: "Codex", hidden: false, usage },
        { id: "pi", name: "Pi", hidden: false },
      ],
      usageSources: [{ cli: "codex", name: "Codex", pending: false }],
    },
  });
  assert.equal(received.list.usageSources?.[0]?.pending, true);
  assert.deepEqual(received.list.clis[0]?.usage, usage);
  assert.deepEqual(received.list.clis[1]?.usageMappings, mappings);

  received = updateCliList(received, "host", {
    type: "changed",
    event: { type: "cli.usage", cliId: "codex", usage },
  });
  assert.equal(received.list.usageSources?.[0]?.pending, false);
});

test("Board の待機理由は表示名と対象利用枠を正しく出す", () => {
  const baseAgent = {
    state: "waiting",
  } as BoardAgent;
  assert.equal(
    waitingDescription(
      {
        ...baseAgent,
        waitingReasons: [
          {
            reason: "usage",
            cli: "pi",
            cliName: "Pi",
            usageCli: "codex",
            usageCliName: "Codex",
            usageWindow: { minutes: 300 },
            minimum: "20",
          },
          {
            reason: "usage",
            cli: "opencode",
            cliName: "OpenCode",
            usageCli: "opencode",
            usageWindow: { minutes: 10080, name: "OpenCode Go" },
            minimum: "10",
          },
          {
            reason: "usage",
            cli: "codex",
            usageWindow: { minutes: 300 },
            minimum: "15",
          },
        ],
      },
      "ja",
      { codex: "Codex" },
    ),
    "Pi: Codex 5hの残量が下限20%未満 · OpenCode: OpenCode Go 7dの残量が下限10%未満 · Codex: 5hの残量が下限15%未満",
  );
  assert.equal(
    waitingDescription(
      {
        ...baseAgent,
        waitingReasons: [
          {
            reason: "usage",
            cli: "claude",
            cliName: "Claude Code",
            usageWindow: { minutes: 10080, name: "Fable" },
            minimum: "30",
          },
        ],
      },
      "en",
    ),
    "Claude Code: Fable 7d below 30% minimum",
  );
});
