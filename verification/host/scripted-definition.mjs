import { watch } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { quoteShellWord } from "./environment.mjs";

/** Register via the public definition API, never by replacing Host adapters. */
export async function registerScriptedCli(
  client,
  dataRoot,
  {
    id: requestedId,
    name: requestedName,
    noReady = false,
    resumable = false,
    observeEnvironment = false,
    waiting = false,
    capturePrompts = false,
    promptArgument = false,
  } = {},
) {
  const id = requestedId ?? (noReady ? "scripted-no-ready" : "scripted-parent");
  const command = [
    process.execPath,
    fileURLToPath(new URL("./scripted-cli.mjs", import.meta.url)),
    ...(noReady ? ["--no-ready"] : []),
    ...(capturePrompts ? ["--capture-prompts"] : []),
    ...(observeEnvironment ? ["--observe-environment"] : []),
  ]
    .map(quoteShellWord)
    .join(" ");
  const result = await client.request("cli.definition.save", {
    definition: JSON.stringify({
      schema: 1,
      id,
      name: requestedName ?? id,
      command: { shell: command },
      // Without an instruction file argument, as Antigravity CLI and
      // OpenCode V1 take their first instruction.
      ...(resumable || promptArgument
        ? {
            launch: promptArgument
              ? {
                  initialPrompt: {
                    mode: "argument",
                    args: ["--prompt", "{prompt}"],
                  },
                }
              : { instructionFile: ["--instruction", "{instructionFile}"] },
            resume: { args: ["--resume", "{sessionId}"] },
          }
        : {}),
      ...(!noReady
        ? {
            hooks: {
              format: "claude-settings",
              file: join(dataRoot, "scripted-settings.json"),
              sessionId: "session_id",
              rules: [
                { event: "SessionStart", state: "idle" },
                { event: "UserPromptSubmit", state: "active" },
                ...(waiting
                  ? [
                      {
                        event: "PermissionRequest",
                        state: "waiting",
                        attention: "approval",
                        tool: "tool_name",
                      },
                    ]
                  : []),
                { event: "Stop", state: "done" },
              ],
            },
          }
        : {}),
    }),
  });
  if (!result.cliId) throw new Error("台本CLIの定義を登録できません");
  return result.cliId;
}

async function readFakeAck(directory, id) {
  const path = join(directory, `${id}.json`);
  return new Promise((resolve, reject) => {
    const watcher = watch(directory, { persistent: false }, (_event, name) => {
      if (name?.toString() !== `${id}.json`) return;
      void readFile(path, "utf8")
        .then((text) => JSON.parse(text))
        .then((result) => {
          watcher.close();
          void unlink(path).catch(() => {});
          resolve(result);
        })
        .catch((error) => {
          if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) {
            watcher.close();
            reject(error);
          }
        });
    });
    watcher.once("error", reject);
    void readFile(path, "utf8")
      .then((text) => JSON.parse(text))
      .then((result) => {
        watcher.close();
        void unlink(path).catch(() => {});
        resolve(result);
      })
      .catch((error) => {
        if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) {
          watcher.close();
          reject(error);
        }
      });
  });
}

export async function actorCommand(terminal, id, command) {
  const ack = terminal.ackDirectory
    ? readFakeAck(terminal.ackDirectory, id)
    : undefined;
  await terminal.input(JSON.stringify({ id, command }) + "\r");
  let result;
  if (ack) result = await ack;
  else {
    const prefix = `ACTOR_RESULT:${id}:`;
    const { output } = await terminal.waitFor(({ output }) => {
      const start = output.indexOf(prefix);
      return start !== -1 && output.indexOf("\n", start) !== -1;
    });
    const start = output.indexOf(prefix) + prefix.length;
    result = JSON.parse(output.slice(start, output.indexOf("\n", start)));
  }
  if (!result.ok) throw new Error(`iori ${command[0]} failed`);
  return result;
}

export async function actorHook(terminal, id, event, payload = {}) {
  if (!terminal.ackDirectory) throw new Error("台本CLIのack先がありません");
  const ack = readFakeAck(terminal.ackDirectory, id);
  await terminal.input(JSON.stringify({ id, hook: event, payload }) + "\r");
  const result = await ack;
  if (!result.ok) throw new Error(`${event} hook failed`);
  return result;
}
