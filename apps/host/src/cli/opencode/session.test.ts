import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { code } from "./definition.ts";
import { splitOpenCodeModel, parseCreatedSession } from "./session.ts";
import { quoteShell } from "../shell-command.ts";

test("モデル名の最初のスラッシュでプロバイダーとモデルIDを分ける", () => {
  assert.deepEqual(splitOpenCodeModel("opencode-go/deepseek-v4.1-flash"), {
    providerID: "opencode-go",
    id: "deepseek-v4.1-flash",
  });
  assert.deepEqual(splitOpenCodeModel("openrouter/anthropic/claude-sonnet-4"), {
    providerID: "openrouter",
    id: "anthropic/claude-sonnet-4",
  });
  for (const input of [
    "",
    "model",
    "/model",
    "provider/",
    " /model",
    "provider/ ",
  ])
    assert.equal(splitOpenCodeModel(input), undefined);
});

test("作成したセッションの有効なIDだけを受け取る", () => {
  assert.deepEqual(parseCreatedSession('{"data":{"id":"ses_test_max"}}'), {
    id: "ses_test_max",
  });
  for (const input of [
    "{",
    "null",
    "{}",
    ...[
      "",
      " ",
      "ses\nnext",
      "ses\rnext",
      "ses\0next",
      "ses next",
      "ses\u007f",
      123,
    ].map((id) => JSON.stringify({ data: { id } })),
  ])
    assert.equal(parseCreatedSession(input), undefined);
});

test(
  "V2の新規セッションはモデルとEffortを指定した時だけ事前作成する",
  { skip: process.platform === "win32" },
  async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), "iori-opencode-session-"));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    const script = join(cwd, "opencode.mjs");
    const log = join(cwd, "calls");
    await writeFile(
      script,
      `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, process.argv.at(-1) + "\\n");
if (process.env.SESSION_TEST_MODE === "exit") {
  console.log('{"data":{"id":"ses_test_max"}}');
  process.exit(1);
}
console.log(process.env.SESSION_TEST_MODE === "invalid" ? "invalid" : '{"data":{"id":"ses_test_max"}}');
`,
    );
    const shell = {
      id: "bash",
      label: "Bash",
      executable: "/bin/bash",
      args: [],
    };
    const context = {
      shell,
      command: [process.execPath, script]
        .map((word) => quoteShell(word, shell))
        .join(" "),
      commandLine: true as const,
      cwd,
      version: "2.4.4",
      candidate: {
        id: "candidate",
        cli: "opencode",
        model: "opencode-go/deepseek-v4.1-flash",
        effort: "max",
        tools: [],
        minimum: "",
      },
      savedArguments: "",
    };
    const prepare = code.prepareSession!;
    const defaults = { ...context.candidate, model: "", effort: undefined };
    for (const overrides of [
      { version: "1.4.2" },
      { candidate: defaults },
      { candidate: { ...context.candidate, effort: undefined } },
      { candidate: { ...context.candidate, model: "" } },
      { candidate: { ...context.candidate, model: "invalid" } },
      { savedArguments: "--session=ses_existing" },
      { savedArguments: "-s ses_existing" },
    ]) {
      assert.equal(await prepare({ ...context, ...overrides }), undefined);
    }
    await assert.rejects(readFile(log), { code: "ENOENT" });
    assert.deepEqual(await prepare(context), { id: "ses_test_max" });
    for (const mode of ["exit", "invalid"])
      assert.equal(
        await prepare({ ...context, env: { SESSION_TEST_MODE: mode } }),
        undefined,
      );
    assert.equal(
      await prepare({ ...context, cwd: join(cwd, "missing") }),
      undefined,
    );
    const data = JSON.stringify({
      model: {
        providerID: "opencode-go",
        id: "deepseek-v4.1-flash",
        variant: "max",
      },
    });
    assert.equal(await readFile(log, "utf8"), `${data}\n${data}\n${data}\n`);
  },
);
