import assert from "node:assert/strict";
import { test } from "node:test";
import { loadModels, parseV2Models } from "./models.ts";

// OpenCode v2.3.0, `opencode api model.list` の応答（variants あり）。
const listed = JSON.stringify({
  data: [
    {
      id: "deepseek-v4.1-flash",
      providerID: "opencode-go",
      variants: [{ id: "low" }, { id: "high" }],
    },
  ],
});
// バックグラウンドサービスの起動直後に返る空のスナップショット。
const empty = JSON.stringify({ data: [] });

function scriptedRun(outputs: string[]) {
  const commands: string[] = [];
  return {
    commands,
    run: async (command: string) => {
      commands.push(command);
      const output = outputs.shift();
      if (output === undefined)
        throw new Error(`unexpected command: ${command}`);
      return output;
    },
  };
}

const noWait = async () => {};

test("v2 は --standalone を付けずにモデル一覧を取得し、空の応答を再度問い合わせる", async () => {
  const { commands, run } = scriptedRun(["2.3.0", empty, listed]);
  let waits = 0;
  const { models } = await loadModels(
    "opencode",
    run,
    async () => {
      waits += 1;
    },
    new AbortController().signal,
  );
  assert.deepEqual(commands, [
    "opencode --version",
    "opencode api model.list",
    "opencode api model.list",
  ]);
  assert.equal(waits, 1);
  assert.deepEqual(models, [
    { name: "opencode-go/deepseek-v4.1-flash", efforts: ["low", "high"] },
  ]);
});

test("v2 で空の応答が続く時は opencode models の一覧へ切り替える", async () => {
  const commands: string[] = [];
  const { models } = await loadModels(
    "opencode",
    async (command) => {
      commands.push(command);
      if (command === "opencode --version") return "2.3.0";
      if (command === "opencode api model.list") return empty;
      return "opencode-go/a\nopencode-go/b\n";
    },
    noWait,
    new AbortController().signal,
  );
  const attempts = commands.filter(
    (command) => command === "opencode api model.list",
  ).length;
  assert.ok(attempts >= 2 && attempts <= 5, String(attempts));
  assert.equal(commands.at(-1), "opencode models");
  assert.deepEqual(models, [
    { name: "opencode-go/a", efforts: [] },
    { name: "opencode-go/b", efforts: [] },
  ]);
});

test("待機中に中断されたら再問い合わせも切り替えもせずに止める", async () => {
  const controller = new AbortController();
  const { commands, run } = scriptedRun(["2.3.0", empty, listed]);
  await assert.rejects(
    loadModels(
      "opencode",
      run,
      async () => {
        controller.abort();
      },
      controller.signal,
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(commands, ["opencode --version", "opencode api model.list"]);
});

test("v2 でない版は opencode models をそのまま読む", async () => {
  const { commands, run } = scriptedRun(["1.4.2", "opencode/a\n"]);
  const { models } = await loadModels(
    "opencode",
    run,
    noWait,
    new AbortController().signal,
  );
  assert.deepEqual(commands, ["opencode --version", "opencode models"]);
  assert.deepEqual(models, [{ name: "opencode/a", efforts: [] }]);
});

test("parseV2Models は providerID/id と variants[].id を変換し、無い項目も安全に扱う", () => {
  assert.deepEqual(parseV2Models(listed), [
    { name: "opencode-go/deepseek-v4.1-flash", efforts: ["low", "high"] },
  ]);
  assert.deepEqual(
    parseV2Models(
      JSON.stringify({
        data: [{ id: "m", providerID: "p", variants: [{ id: "only" }] }],
      }),
    ),
    [{ name: "p/m", efforts: ["only"] }],
  );
  // variants が省略されたモデルは effort 無しとして読む。
  assert.deepEqual(
    parseV2Models(JSON.stringify({ data: [{ id: "m", providerID: "p" }] })),
    [{ name: "p/m", efforts: [] }],
  );
  // data が配列でない応答はモデル 0 件として読む。
  assert.deepEqual(parseV2Models(JSON.stringify({ data: {} })), []);
  assert.deepEqual(parseV2Models(JSON.stringify({})), []);
  assert.deepEqual(parseV2Models(JSON.stringify(null)), []);
});
