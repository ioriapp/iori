import assert from "node:assert/strict";
import test from "node:test";
import { limitKey, type CliSummary } from "@iori/protocol";
import { translator } from "../i18n.ts";
import {
  formatCapacityReasons,
  visibleUsageLimitPools,
} from "./usage-limits.ts";

const codex: CliSummary = { id: "codex", name: "Codex", hidden: false };
const codexSource = {
  cli: "codex",
  name: "Codex",
  usagePools: [{ name: "" }],
};
const piDefaultToCodex: CliSummary = {
  id: "pi",
  name: "Pi",
  hidden: false,
  defaultUsageMappings: [
    { kind: "provider", name: "openai-codex", target: { cli: "codex" } },
  ],
};

test("visibleUsageLimitPools は表示中かつ導入済みCLIの実効的な名前なし参照だけで名前なし枠行を出す", () => {
  const showsUnnamed = (clis: readonly CliSummary[]) =>
    visibleUsageLimitPools({
      cli: "codex",
      clis,
      source: codexSource,
      limits: {},
    }).some((row) => row.name === "");

  assert.equal(showsUnnamed([codex, piDefaultToCodex]), true);
  // 自己参照は無視
  assert.equal(
    showsUnnamed([
      {
        ...codex,
        defaultUsageMappings: [
          { kind: "all", name: "", target: { cli: "codex" } },
        ],
      },
    ]),
    false,
  );
  // 未導入または非表示のCLIは無視
  assert.equal(
    showsUnnamed([codex, { ...piDefaultToCodex, missing: true }]),
    false,
  );
  assert.equal(
    showsUnnamed([codex, { ...piDefaultToCodex, hidden: true }]),
    false,
  );
  // ユーザー設定で同一 (kind, name) を大文字小文字違いで上書きした場合は上書き側を優先
  assert.equal(
    showsUnnamed([
      codex,
      {
        ...piDefaultToCodex,
        usageMappings: [
          { kind: "provider", name: "OPENAI-CODEX", target: null },
        ],
      },
    ]),
    false,
  );
  assert.equal(
    showsUnnamed([
      codex,
      {
        ...piDefaultToCodex,
        usageMappings: [
          {
            kind: "provider",
            name: "openai-codex",
            target: { cli: "codex", windowName: "Team" },
          },
        ],
      },
    ]),
    false,
  );
  assert.equal(
    showsUnnamed([
      codex,
      {
        ...piDefaultToCodex,
        usageMappings: [
          {
            kind: "provider",
            name: "openai-codex",
            target: { cli: "opencode", windowName: "OpenCode Go" },
          },
        ],
      },
    ]),
    false,
  );
  // ユーザー設定で名前なし参照を追加した場合は true
  assert.equal(
    showsUnnamed([
      codex,
      {
        id: "pi",
        name: "Pi",
        hidden: false,
        usageMappings: [{ kind: "all", name: "", target: { cli: "codex" } }],
      },
    ]),
    true,
  );
});

test("visibleUsageLimitPools は古いHostで空を返し、名前なし・名前付き・見つからない枠を規定順で返す", () => {
  // 古い Host（usagePools 未返却）は空配列
  assert.deepEqual(
    visibleUsageLimitPools({
      cli: "codex",
      clis: [codex, piDefaultToCodex],
      source: { cli: "codex", name: "Codex" },
      limits: { [limitKey("codex", "usage", "")]: "2" },
    }),
    [],
  );

  // 外部参照なし・値なしの名前なし枠は出さない
  assert.deepEqual(
    visibleUsageLimitPools({
      cli: "codex",
      clis: [codex],
      source: { cli: "codex", name: "Codex", usagePools: [{ name: "" }] },
      limits: {},
    }),
    [],
  );

  // 外部参照ありなら名前なし枠に共有CLI名付きで含める
  assert.deepEqual(
    visibleUsageLimitPools({
      cli: "codex",
      clis: [codex, piDefaultToCodex],
      source: { cli: "codex", name: "Codex", usagePools: [{ name: "" }] },
      limits: {},
    }),
    [
      {
        key: limitKey("codex", "usage", ""),
        name: "",
        missing: false,
        modelLabels: ["Codex", "Pi"],
      },
    ],
  );

  // 編集中（editingEmpty）でも名前なし枠と見つからない枠を含める
  const unnamedKey = limitKey("codex", "usage", "");
  const missingKey = limitKey("codex", "usage", "Legacy Pool");
  assert.deepEqual(
    visibleUsageLimitPools({
      cli: "codex",
      clis: [codex],
      source: {
        cli: "codex",
        name: "Codex",
        usagePools: [
          { name: "" },
          { name: "Beta", modelLabels: ["Model B"] },
          { name: "Alpha", modelLabels: ["Model A1", "Model A2"] },
          { name: "Beta", modelLabels: ["Duplicate"] },
        ],
      },
      limits: {
        [unnamedKey]: "",
        [limitKey("codex", "usage", "Alpha")]: "1",
        [missingKey]: "3",
        [limitKey("codex", "usage", "Empty Missing")]: "",
        [limitKey("other", "usage", "Other Missing")]: "2",
        [limitKey("codex", "provider", "openai")]: "1",
      },
      editingEmpty: unnamedKey,
    }),
    [
      { key: unnamedKey, name: "", missing: false },
      {
        key: limitKey("codex", "usage", "Beta"),
        name: "Beta",
        missing: false,
        modelLabels: ["Model B"],
      },
      {
        key: limitKey("codex", "usage", "Alpha"),
        name: "Alpha",
        missing: false,
        modelLabels: ["Model A1", "Model A2"],
      },
      { key: missingKey, name: "Legacy Pool", missing: true },
    ],
  );
});

test("formatCapacityReasons は全スコープを整形して重複除去し連結する", () => {
  const ja = translator("ja");
  const en = translator("en");
  const cliName = (id: string) => (id === "codex" ? "Codex" : id);
  const reasons = [
    { scope: "role" as const, name: "Reviewer", used: 2, limit: "2" },
    { scope: "cli" as const, cli: "codex", used: 3, limit: "3" },
    {
      scope: "cli" as const,
      cli: "codex",
      cliName: "Codex",
      used: 3,
      limit: "3",
    },
    { scope: "usage" as const, cli: "codex", used: 1, limit: "1" },
    {
      scope: "usage" as const,
      cli: "antigravity",
      cliName: "Antigravity CLI",
      name: "Claude and GPT models",
      used: 1,
      limit: "1",
    },
    { scope: "provider" as const, name: "openai", used: 4, limit: "4" },
    { scope: "model" as const, name: "gpt-5", used: 2, limit: "2" },
  ];
  assert.equal(
    formatCapacityReasons(reasons, ja, cliName),
    "同時実行の上限: Reviewer 2/2 · 同時実行の上限: Codex 3/3 · 同時実行の上限: Codexの利用枠 1/1 · 同時実行の上限: Claude and GPT models 1/1 · 同時実行の上限: openai 4/4 · 同時実行の上限: gpt-5 2/2",
  );
  assert.equal(
    formatCapacityReasons(reasons, en, cliName),
    "Concurrency limit: Reviewer 2/2 · Concurrency limit: Codex 3/3 · Concurrency limit: Usage for Codex 1/1 · Concurrency limit: Claude and GPT models 1/1 · Concurrency limit: openai 4/4 · Concurrency limit: gpt-5 2/2",
  );
});
