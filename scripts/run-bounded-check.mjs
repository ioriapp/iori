import {
  registerCleanup,
  recoverStaleVerificationRuns,
} from "../verification/lifecycle.mjs";
import { writeMemoryEvidence } from "../verification/process-memory.mjs";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  devicePlan,
  alreadyLocked,
  withDeviceLocks,
} from "../verification/native/locks.mjs";

const USER_BUS_UNAVAILABLE = 3;
const USAGE_ERROR = 2;

// The parallel browser suites start several Playwright workers and Hosts at
// once. Scale their default limit with the machine while keeping ordinary
// checks at the fixed 4G bound.
const PARALLEL_BROWSER_SUITE =
  /(?:^|\/)(?:@playwright\/test|playwright)(?:\/|$)|verification\/(?:web|client)\/run\.mjs$|scripts\/(?:ci\.sh|release\/acceptance\.mjs)$/;

export function defaultMemoryMax(commandArgs, totalMemoryBytes = totalmem()) {
  if (!commandArgs.some((arg) => PARALLEL_BROWSER_SUITE.test(arg))) return "4G";
  return `${Math.min(12, Math.max(4, Math.floor(totalMemoryBytes / (3 * 1024 ** 3))))}G`;
}

export function buildBoundedArgv(
  commandArgs,
  memoryOnly = false,
  memoryMax = "4G",
) {
  return [
    "systemd-run",
    "--user",
    "--scope",
    "-q",
    "-p",
    `MemoryMax=${memoryMax}`,
    "-p",
    "MemorySwapMax=0",
    ...(memoryOnly ? [] : ["timeout", "900"]),
    ...commandArgs,
  ];
}

// A `node --test` run without its own limit would wait for a stuck test until
// the whole 15-minute bound ends. Give each test the usual 60 seconds.
export function withDefaultTestTimeout(commandArgs) {
  if (
    commandArgs[1] !== "--test" ||
    commandArgs.some((arg) => arg.startsWith("--test-timeout"))
  )
    return commandArgs;
  return [
    commandArgs[0],
    "--test",
    "--test-timeout=60000",
    ...commandArgs.slice(2),
  ];
}

export function classifyResult(result) {
  if (result.error)
    return {
      kind: "launch-error",
      code: 1,
      error: result.error.code ?? "unknown",
    };
  if (result.status === 124) return { kind: "timeout", code: 124 };
  if (result.status === 0) return { kind: "success", code: 0 };
  return { kind: "failure", code: result.status };
}

function hasUserBus() {
  const result = spawnSync(
    "systemctl",
    ["--user", "show", "--property=Version", "--value"],
    {
      stdio: "ignore",
      encoding: "utf8",
    },
  );
  return !result.error && result.status === 0;
}

// The nearest finite cgroup v2 memory.max of this process or its ancestors.
// A worker started inside a capped scope is already bounded; a nested scope
// would need the user bus, which sandboxes such as Codex cannot reach.
export function inheritedMemoryLimit(
  cgroupFile = "/proc/self/cgroup",
  root = "/sys/fs/cgroup",
) {
  let path;
  try {
    const line = readFileSync(cgroupFile, "utf8")
      .split("\n")
      .find((value) => value.startsWith("0::"));
    if (!line) return undefined;
    path = join(root, line.slice(3));
  } catch {
    return undefined;
  }
  for (;;) {
    if (!(path === root || path.startsWith(`${root}/`))) break;
    try {
      const value = readFileSync(join(path, "memory.max"), "utf8").trim();
      if (/^\d+$/.test(value)) return Number(value);
    } catch {
      // Not readable at this level; keep looking upward.
    }
    if (path === root) break;
    path = dirname(path);
  }
  return undefined;
}

// The fallback shutdown in daemon-process imports launch.ts, which needs the
// installed workspace link AND the built addon. Leave ownership intact until
// both exist. Check again after the command, which may itself build the addon.
async function recoverIfBuilt() {
  const require = createRequire(
    new URL("../apps/host/package.json", import.meta.url),
  );
  try {
    require.resolve("@iori/terminal-native/iori_terminal_native.node");
  } catch (error) {
    if (error.code === "MODULE_NOT_FOUND") return;
    throw error;
  }
  await recoverStaleVerificationRuns();
}

function execute(command, args, unit) {
  // Checks are not interactive. Run them in their own session without the
  // caller's terminal: `timeout` puts the check in a background group, where
  // an interactive shell that the Host starts would be stopped by the
  // terminal (SIGTTOU) and never reach the time limit.
  const child = spawn(command, args, {
    stdio: ["ignore", "inherit", "inherit"],
    detached: process.platform !== "win32",
  });
  const completion = new Promise((resolve) => {
    child.once("error", (error) => resolve({ error }));
    child.once("close", (status, signal) => resolve({ status, signal }));
  });
  const close = registerCleanup(async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGTERM");
    if (unit) {
      const running = () =>
        ["active", "activating", "deactivating"].includes(
          spawnSync(
            "systemctl",
            ["--user", "show", unit, "--property=ActiveState", "--value"],
            { encoding: "utf8" },
          ).stdout?.trim(),
        );
      if (running()) {
        const stopped = spawnSync("systemctl", ["--user", "stop", unit], {
          stdio: "inherit",
        });
        // A scope whose processes already exited can disappear between the
        // read and the stop. Only a scope that is still running is a failure.
        if ((stopped.error || stopped.status !== 0) && running())
          throw stopped.error ?? new Error(`Failed to stop ${unit}`);
      }
    }
    // Stop the scope before waiting: systemd's stop timeout bounds descendants
    // which ignore SIGTERM, including the command awaited by systemd-run.
    await completion;
    await recoverIfBuilt();
  });
  return { completion, close };
}

async function main(commandArgs, memoryOnly = false, memoryMax = "4G") {
  if (commandArgs.length === 0) {
    process.stderr.write(
      "使い方: node scripts/run-bounded-check.mjs [--memory-only] [--memory-max=4G] <command> [args...]\n",
    );
    return USAGE_ERROR;
  }

  await recoverIfBuilt();
  const inherited = inheritedMemoryLimit();
  const userBus = hasUserBus();
  if (inherited !== undefined && !userBus) {
    const running = execute(
      memoryOnly ? commandArgs[0] : "timeout",
      memoryOnly ? commandArgs.slice(1) : ["900", ...commandArgs],
    );
    try {
      return classifyResult(await running.completion).code ?? 1;
    } finally {
      await running.close();
    }
  }

  if (!userBus) {
    process.stderr.write(
      "systemd user busに接続できません。同じコマンドを実行環境の権限付き実行(require_escalated等)で再実行し、メモリ/時間制限を維持してください。\n",
    );
    return USER_BUS_UNAVAILABLE;
  }

  const unit = `iori-check-${process.pid}-${Date.now()}.scope`;
  const argv = buildBoundedArgv(commandArgs, memoryOnly, memoryMax).slice(1);
  argv.splice(argv.indexOf("--scope") + 1, 0, `--unit=${unit}`);
  const running = execute("systemd-run", argv, unit);
  const result = await running.completion;
  if (result.status !== 0) {
    const state = spawnSync(
      "systemctl",
      [
        "--user",
        "show",
        unit,
        "--property=Result",
        "--property=MemoryPeak",
        "--property=MemoryMax",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    if (state.stdout?.includes("Result=oom-kill")) {
      const limit = state.stdout.match(/^MemoryMax=(\d+)$/m)?.[1];
      if (process.env.IORI_MEMORY_EVIDENCE_PATH)
        writeMemoryEvidence(
          join(
            dirname(process.env.IORI_MEMORY_EVIDENCE_PATH),
            "memory-oom.json",
          ),
          {
            source: "systemd",
            unit,
            result: "oom-kill",
            peakBytes: Number(state.stdout.match(/^MemoryPeak=(\d+)$/m)?.[1]),
            limitBytes: Number(limit),
          },
        );
      process.stderr.write(
        `メモリ上限で停止しました（OOM kill、上限 ${limit ?? "取得できません"} bytes、最大 ${state.stdout.match(/^MemoryPeak=(\d+)$/m)?.[1] ?? "取得できません"} bytes）。\n`,
      );
    }
  }
  await running.close();
  return classifyResult(result).code ?? 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  // pnpm on this kind of machine may start scripts with an older Node (Volta's
  // pnpm picks Node 22). Stop before a long run instead of failing inside it.
  const expectedNode = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", ".node-version"),
    "utf8",
  ).trim();
  if (process.versions.node.split(".")[0] !== expectedNode.split(".")[0]) {
    process.stderr.write(
      `Node ${expectedNode} で起動してください（今は ${process.version}、${process.execPath}）。pnpm を通さず、Node ${expectedNode} の node で直接起動します。例: node scripts/run-bounded-check.mjs node node_modules/@playwright/test/cli.js test --config=e2e/ui/playwright.config.ts\n`,
    );
    process.exit(USAGE_ERROR);
  }
  const memoryOnly = process.argv[2] === "--memory-only";
  const commandArgs = process.argv.slice(memoryOnly ? 3 : 2);
  const memoryMax = commandArgs[0]?.startsWith("--memory-max=")
    ? commandArgs.shift().slice("--memory-max=".length)
    : defaultMemoryMax(commandArgs);
  // Run a `node` command with this checked Node, not whichever node PATH finds.
  if (commandArgs[0] === "node") commandArgs[0] = process.execPath;
  commandArgs.splice(
    0,
    commandArgs.length,
    ...withDefaultTestTimeout(commandArgs),
  );
  const plan =
    commandArgs[1] && devicePlan(commandArgs[1], commandArgs.slice(2));
  // Wait outside the existing observation limit: a busy device is not a failure.
  process.exitCode =
    plan && !alreadyLocked(plan)
      ? await withDeviceLocks(plan, process.execPath, [
          fileURLToPath(import.meta.url),
          ...(memoryOnly ? ["--memory-only"] : []),
          ...(memoryMax === "4G" ? [] : [`--memory-max=${memoryMax}`]),
          ...commandArgs,
        ])
      : await main(commandArgs, memoryOnly, memoryMax);
}
