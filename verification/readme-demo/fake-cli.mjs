import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { ioriCommand } from "../host/environment.mjs";
import { hook } from "../host/send-hook.mjs";

const run = promisify(execFile);
const cli =
  process.env.IORI_README_CLI ||
  (basename(process.argv[1] || "").includes("codex") ? "codex" : "claude");

if (cli === "pi") {
  if (process.argv.includes("--list-models"))
    console.log("openai-codex gpt-6-luna 128K 32K yes");
  else if (process.argv.includes("--help"))
    console.log("--thinking off, minimal, low, medium, high");
  else console.log("0.70.0");
  process.exit(0);
}

if (process.argv.includes("--version") || process.argv.includes("-v")) {
  console.log(cli === "codex" ? "codex-cli 0.162.0" : "2.1.317 (Claude Code)");
  process.exit(0);
}

if (process.argv.includes("--help")) {
  console.log(`${cli} fake cli for README screenshots`);
  process.exit(0);
}

if (process.argv.includes("/usage")) {
  console.log(
    JSON.stringify({
      usage_report: {
        rate_limits: {
          limits: [
            { kind: "session", percent: 22 },
            { kind: "weekly_all", percent: 41 },
          ],
        },
      },
    }),
  );
  process.exit(0);
}

if (process.argv.includes("--print")) {
  console.log(
    JSON.stringify({
      type: "control_response",
      response: {
        request_id: "iori-models",
        subtype: "success",
        response: {
          models: [
            {
              value: "sonnet",
              displayName: "Sonnet",
              supportedEffortLevels: ["low", "medium", "high"],
              supportsFastMode: true,
            },
          ],
        },
      },
    }),
  );
  process.exit(0);
}

if (process.argv.includes("app-server")) {
  const rl = createInterface({ input: process.stdin });
  for await (const line of rl) {
    try {
      const msg = JSON.parse(line);
      if (typeof msg.id === "number") {
        const result =
          msg.method === "account/rateLimits/read"
            ? {
                rateLimits: {
                  primary: { usedPercent: 35, windowDurationMins: 300 },
                  secondary: { usedPercent: 16, windowDurationMins: 10080 },
                },
              }
            : msg.method === "model/list"
              ? {
                  data: [
                    {
                      model: "gpt-6-luna",
                      supportedReasoningEfforts: [{ reasoningEffort: "low" }],
                      serviceTiers: [{ id: "priority", name: "Fast" }],
                    },
                  ],
                }
              : { data: [] };
        process.stdout.write(JSON.stringify({ id: msg.id, result }) + "\n");
      }
    } catch {
      // ignore non-json
    }
  }
  process.exit(0);
}

const ackDir = process.env.IORI_README_ACK_DIR;
const sessionDir = process.env.IORI_README_SESSION_DIR;
const theme = process.env.IORI_README_THEME === "light" ? "light" : "dark";

if (process.stdin.isTTY) process.stdin.setRawMode(true);

const sessionId = randomUUID();
const transcriptPath = sessionDir
  ? join(sessionDir, `${cli}-${sessionId}.jsonl`)
  : undefined;

if (transcriptPath) {
  await mkdir(sessionDir, { recursive: true });
  await writeFile(transcriptPath, "");
}

const basePayload = {
  session_id: sessionId,
  cwd: process.cwd(),
  source: "startup",
  ...(transcriptPath ? { transcript_path: transcriptPath } : {}),
};

const palette =
  theme === "light"
    ? {
        reset: "\x1b[0m",
        bold: "\x1b[1m",
        dim: "\x1b[38;2;107;114;128m",
        text: "\x1b[38;2;24;24;27m",
        blue: "\x1b[38;2;29;78;216m",
        green: "\x1b[38;2;21;128;61m",
        rule: "\x1b[38;2;203;213;225m",
        promptBg: "\x1b[48;2;241;245;249m\x1b[38;2;15;23;42m",
        mascot: "\x1b[38;2;194;65;12m",
      }
    : {
        reset: "\x1b[0m",
        bold: "\x1b[1m",
        dim: "\x1b[38;2;148;163;184m",
        text: "\x1b[38;2;241;245;249m",
        blue: "\x1b[38;2;125;177;255m",
        green: "\x1b[38;2;134;239;172m",
        rule: "\x1b[38;2;71;85;105m",
        promptBg: "\x1b[48;2;45;49;57m\x1b[38;2;241;245;249m",
        mascot: "\x1b[38;2;217;119;87m",
      };

function renderApproval() {
  const c = palette;
  const cols = process.stdout.columns - 2;
  const hr = `${c.rule}${"─".repeat(cols)}${c.reset}`;
  const prompt = " ❯ Add a dark mode toggle to settings.";
  const narrow = cols < 52;
  const lines = [
    ` ${c.mascot} ▐▛███▜▌${c.reset}   ${c.bold}${c.text}Claude Code${c.reset} ${c.dim}v2.1.317${c.reset}`,
    ` ${c.mascot}▝▜█████▛▘${c.reset}  ${c.dim}Sonnet 5.5 · Claude Max${c.reset}`,
    ` ${c.mascot}  ▘▘ ▝▝${c.reset}    ${c.dim}~/projects/acme-web${c.reset}`,
    "",
    `${c.promptBg}${prompt.padEnd(cols)}${c.reset}`,
    "",
    `${c.green}●${c.reset}  ${c.bold}${c.text}Update${c.reset}${c.dim}(src/App.jsx)${c.reset}`,
    `${c.green}●${c.reset}  ${c.bold}${c.text}Update${c.reset}${c.dim}(src/style.css)${c.reset}`,
    "",
    `${c.dim}●${c.reset}  ${c.bold}${c.text}Bash${c.reset}${c.dim}(npm run build)${c.reset}`,
    hr,
    ` ${c.bold}${c.blue}Bash command${c.reset}`,
    `   ${c.text}npm run build${c.reset}`,
    `   ${c.dim}Build acme-web${c.reset}`,
    "",
    ` ${c.text}Do you want to proceed?${c.reset}`,
    ` ${c.blue}❯ 1. Yes${c.reset}`,
    `   ${c.text}2. Yes, and don't ask again for${narrow ? "\r\n     " : ""} npm run build${c.reset}`,
    `   ${c.text}3. No${c.reset}`,
    ` ${c.dim}Esc to cancel · Tab to amend${c.reset}`,
  ];
  process.stdout.write("\x1b[?25l\x1b[2J\x1b[H" + lines.join("\r\n"));
}

async function appendTokens(tokens) {
  if (!transcriptPath) return;
  if (cli === "codex") {
    const line = JSON.stringify({
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: tokens.input,
            output_tokens: tokens.output,
            cached_input_tokens: tokens.cacheRead ?? 0,
            reasoning_output_tokens: tokens.reasoning ?? 0,
          },
        },
      },
    });
    await appendFile(transcriptPath, `${line}\n`);
    return;
  }
  const line = JSON.stringify({
    type: "assistant",
    message: {
      id: `msg_${randomUUID()}`,
      usage: {
        input_tokens: tokens.input,
        output_tokens: tokens.output,
        cache_read_input_tokens: tokens.cacheRead ?? 0,
        cache_creation_input_tokens: tokens.cacheWrite ?? 0,
        output_tokens_details: {
          thinking_tokens: tokens.reasoning ?? 0,
        },
      },
    },
  });
  await appendFile(transcriptPath, `${line}\n`);
}

async function ack(id, data = { ok: true }) {
  if (!ackDir || !id) return;
  await mkdir(ackDir, { recursive: true });
  await writeFile(join(ackDir, `${id}.json`), JSON.stringify(data));
}

process.on("SIGHUP", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
process.stdout.write("\x1b[?2004h");
await hook("SessionStart", basePayload);

const input = createInterface({ input: process.stdin, terminal: false });
for await (let line of input) {
  const start = line.indexOf('{"id":');
  if (start === -1) continue;
  line = line.slice(start);
  let step;
  try {
    step = JSON.parse(line);
  } catch {
    continue;
  }
  try {
    if (step.render === "approval") {
      renderApproval();
      await ack(step.id);
    } else if (step.tokens) {
      await appendTokens(step.tokens);
      await ack(step.id);
    } else if (step.hook) {
      const p = hook(step.hook, { ...basePayload, ...step.payload });
      if (step.hook === "PermissionRequest") {
        void p.catch(() => {});
      } else {
        await p;
      }
      await ack(step.id);
    } else if (step.writeFile) {
      await writeFile(
        join(process.cwd(), step.writeFile.path),
        step.writeFile.content,
      );
      await ack(step.id);
    } else if (step.command) {
      const { stdout } = await run(ioriCommand(process.env.IORI_COMMAND_BIN), [
        ...step.command,
        "--json",
      ]);
      await ack(step.id, JSON.parse(stdout));
    }
  } catch (error) {
    await ack(step.id, { ok: false, error: String(error) });
  }
}
