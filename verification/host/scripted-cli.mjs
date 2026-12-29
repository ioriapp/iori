import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { ioriCommand } from "./environment.mjs";
import { hook } from "./send-hook.mjs";

const run = promisify(execFile);

if (process.argv.includes("--version") || process.argv.includes("--help")) {
  console.log("scripted-cli 1.0.0");
} else {
  process.stdin.setRawMode(true);
  const input = createInterface({ input: process.stdin, terminal: false });
  // readline only queues lines for an iterator that already exists.
  const lines = input[Symbol.asyncIterator]();
  const noReady = process.argv.includes("--no-ready");
  const resumeIndex = process.argv.indexOf("--resume");
  const sessionId =
    resumeIndex === -1 ? randomUUID() : process.argv[resumeIndex + 1];
  const startupId = randomUUID();
  // Claude Code and Codex SessionStart both use session_id/cwd/source.
  // Later steps can supply their CLI-specific fields through step.payload.
  const payload = {
    session_id: sessionId,
    cwd: process.cwd(),
    source: resumeIndex === -1 ? "startup" : "resume",
  };
  if (!noReady) await hook("SessionStart", payload);
  console.log(noReady ? "NO_READY_SCREEN" : "ACTOR_READY");
  console.log(`ACTOR_START:${startupId}`);
  if (process.argv.includes("--observe-environment")) {
    console.log(
      `ACTOR_LAUNCH_ENV:${process.env.IORI_CLI_HOOK_ADAPTER ? "present" : "missing"}`,
    );
    console.log(
      `ACTOR_TEAM_FILES_DIRECTORY:${process.env.IORI_TEAM_FILES_DIRECTORY ?? ""}`,
    );
  }
  console.log(`ACTOR_SHELL_STATE:${process.env.IORI_TEST_SHELL_STATE ?? ""}`);
  const promptIndex = process.argv.indexOf("--prompt");
  console.log(
    `ACTOR_PROMPT_ARGUMENT:${startupId}:${JSON.stringify(promptIndex === -1 ? null : process.argv[promptIndex + 1])}`,
  );
  const instructionIndex = process.argv.indexOf("--instruction");
  if (instructionIndex !== -1)
    console.log(
      `ACTOR_INSTRUCTIONS:${startupId}:${JSON.stringify(await readFile(process.argv[instructionIndex + 1], "utf8"))}`,
    );
  let requests = 0;
  async function handlePrompt(line) {
    if (process.argv.includes("--capture-prompts")) {
      console.log(`ACTOR_INPUT:${JSON.stringify(line)}`);
      const directory = process.env.IORI_TEAM_FILES_DIRECTORY;
      const handoff = directory && join(directory, "handoff.md");
      if (handoff && line.includes(handoff))
        console.log(
          `ACTOR_HANDOFF:${JSON.stringify(await readFile(handoff, "utf8"))}`,
        );
    }
    if (!noReady) {
      // Like a real CLI accepting a prompt: the Host writes the text and the
      // Enter separately, so tests wait for this before typing their own lines.
      console.log(`ACTOR_PROMPT:${startupId}`);
    } else if (line.startsWith("[iori] Parent ")) {
      console.log(`INITIAL_INPUT_COUNT=${requests}`);
    } else {
      requests++;
      console.log(`INITIAL_REQUEST_RECEIVED:${line}`);
    }
  }
  for await (let line of lines) {
    const commandStart = line.indexOf('{"id":');
    if (commandStart > 0) {
      await handlePrompt(line.slice(0, commandStart));
      line = line.slice(commandStart);
    }
    if (line.startsWith("{")) {
      const step = JSON.parse(line);
      if (step.edit) {
        let draft = "";
        let menuOpen = false;
        let approval = step.approval;
        let questions = 0;
        async function requestApproval() {
          approval = "open";
          await hook("PermissionRequest", { ...payload, tool_name: "Bash" });
          console.log("APPROVAL_OPEN");
        }
        process.stdin.on("data", async (chunk) => {
          const data = chunk.toString().replace(/\u001b\[\d+;\d+:3u/gu, "");
          if (step.edit === "spinner" && data === "\x1b[Z") return;
          if (step.edit === "redraw") {
            if (data === "\x7f" && !draft) {
              process.stdout.write("\x1b[?25l");
              return;
            }
            // A focus report redraws the prompt without another key press.
            if (data === "\x1b[I") {
              process.stdout.write("\r\x1b[2K\x1b[?25h" + draft);
              return;
            }
          }
          if (questions && /^1+$/u.test(data)) {
            questions -= data.length;
            if (!questions) {
              await hook("Stop", payload);
              console.log("QUESTIONS_DONE");
            }
            return;
          }
          if (menuOpen && data === "\x1b") {
            menuOpen = false;
            process.stdout.write("\r\x1b[2K");
            return;
          }
          if (approval === "open" && ["1", "p", "\x1b"].includes(data)) {
            approval = undefined;
            if (step.approval === "tool" || step.approval === "draft") {
              // No new hook until the approved tool finishes.
              const watcher = watch(process.cwd(), async (_event, name) => {
                if (name !== "tool-done") return;
                watcher.close();
                await hook("Stop", payload);
                console.log("TOOL_DONE");
              });
            } else await hook("UserPromptSubmit", payload);
            console.log(data === "\x1b" ? "DENIED" : "APPROVED");
            return;
          }
          if (data === "\x1b[A") {
            draft = "previous prompt";
            process.stdout.write(draft);
            return;
          }
          if (
            data === "\x15" ||
            data === "\x1b[117;5u" ||
            data === "\x1b[99;5u"
          ) {
            draft = "";
            process.stdout.write("\r\x1b[2K");
            return;
          }
          // Echo before Enter so a test can type during the Host's redraw wait.
          for (const key of data.replaceAll("\x1b\r", "\n")) {
            if (key === "\r") {
              if (draft === "/model") {
                menuOpen = true;
                process.stdout.write("\r\x1b[2KSelect model");
              } else console.log(`SUBMITTED:${draft}`);
              draft = "";
            } else if (key === "\x7f") {
              draft = draft.slice(0, -1);
              process.stdout.write("\b \b");
            } else {
              draft += key;
              process.stdout.write(key);
            }
            if (step.edit === "completion" && draft.startsWith("/"))
              process.stdout.write(
                "\x1b[2J\x1b[H────\n> " + draft + "\x1b7\n/model\x1b8",
              );
            else if (step.edit === "completion" && key === "\x7f")
              process.stdout.write(
                "\x1b[2J\x1b[Hreply\nmore\nWorking 2s\n────\n> ",
              );
          }
          if (
            (approval === "during" && draft.startsWith("[iori]")) ||
            (approval === "draft" && draft === "draft")
          )
            await requestApproval();
        });
        if (step.edit === "kitty") process.stdout.write("\x1b[>3u");
        if (step.edit === "completion") {
          process.stdout.write(
            "\x1b[2J\x1b[HEDITOR_READY\nWorking 1s\n────\n> ",
          );
        } else if (step.edit === "spinner") {
          console.log("EDITOR_READY\nWorking 0\n────────");
          let tick = 0;
          setInterval(() => {
            process.stdout.write("\x1b7\x1b[2A\rWorking " + ++tick + "\x1b8");
          }, 80).unref();
        } else {
          // Leave a blank line above the multiline editor's first input row.
          console.log(
            step.edit === "multiline" ? "EDITOR_READY\n" : "EDITOR_READY",
          );
        }
        // Keep the raw listener as the only line editor from now on.
        input.close();
        process.stdin.resume();
        if (approval === "question") {
          questions = 3;
          await hook("PreToolUse", {
            ...payload,
            iori: 1,
            state: "waiting",
            attention: { kind: "question", tool: "AskUserQuestion" },
          });
          console.log("QUESTIONS_OPEN");
        } else if (approval === "before" || approval === "tool")
          await requestApproval();
        await once(process.stdin, "end");
      } else if (step.hook) {
        await hook(step.hook, { ...payload, ...step.payload });
        console.log(`ACTOR_HOOK:${step.id}`);
        if (step.repeatOutput) {
          const block = [
            "Reading the project configuration",
            "Checking the current working directory",
            "Resolving the dependencies",
            "Looking for a compatible package",
            "The requested package could not be found",
            "Retrying the same operation",
          ].join("\r\n");
          const timer = setInterval(
            () => process.stdout.write("\r\n" + block),
            40,
          );
          process.stdin.once("data", (chunk) => {
            clearInterval(timer);
            console.log(
              `\r\nACTOR_REPEAT_INPUT:${JSON.stringify(chunk.toString())}`,
            );
          });
        }
      } else if (step.command) {
        // Host-provided PATH/bin and authenticated route, just as real agents use.
        const cli = ioriCommand(process.env.IORI_COMMAND_BIN);
        if (step.stdinSocket) {
          // Keep an iori --body - invocation alive across a PTY exit.
          const socket = createConnection(step.stdinSocket);
          await once(socket, "connect");
          const pending = spawn(cli, step.command, {
            detached: true,
            stdio: [socket, socket, socket],
          });
          await once(pending, "spawn");
          socket.destroy();
          pending.unref();
          console.log(`ACTOR_STDIN:${step.id}`);
          continue;
        }
        const { stdout } = await run(cli, [...step.command, "--json"]).catch(
          (error) => ({
            stdout: error.stdout || JSON.stringify({ ok: false }),
          }),
        );
        console.log(
          `ACTOR_RESULT:${step.id}:${JSON.stringify(JSON.parse(stdout))}`,
        );
      }
    } else {
      await handlePrompt(line);
    }
  }
}
