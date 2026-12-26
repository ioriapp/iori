import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test as base } from "../fixtures/test.ts";

export const test = base.extend<{ claudeConfigDir: string }>({
  claudeConfigDir: async ({}, use) => {
    await using config = await mkdtempDisposable(
      join(tmpdir(), "iori-ui-claude-"),
    );
    await use(config.path);
  },
  hostEnvironment: async ({ claudeConfigDir }, use) => {
    await use({
      CLAUDE_CONFIG_DIR: claudeConfigDir,
      OPENCODE_DB: join(claudeConfigDir, "opencode.db"),
    });
  },
});

export async function writeSession(
  config: string,
  cwd: string,
  sessionId: string,
  title: string,
) {
  const project = join(config, "projects", cwd.replace(/[^a-zA-Z0-9-]/gu, "-"));
  await mkdir(project, { recursive: true });
  const record = {
    type: "user",
    sessionId,
    cwd,
    message: { role: "user", content: title },
  };
  await writeFile(
    join(project, sessionId + ".jsonl"),
    JSON.stringify(record) + "\n",
  );
}

export async function installCli(
  folder: string,
  command: string,
  version: string,
) {
  await writeFile(
    join(dirname(folder), "bin", command),
    `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.includes("--version")) {
  console.log(${JSON.stringify(version)});
} else if (process.stdin.isTTY && !args.includes("-p")) {
  console.log(args.join(" "));
  process.stdin.resume();
}
`,
    { mode: 0o755 },
  );
}
