import { spawn } from "node:child_process";
import addon from "@iori/host-iroh-native";
import { ptyEnvironment } from "./terminal/platform.ts";
import type { HostStore } from "./store.ts";
import { discoverShells, resolveShell } from "./terminal/shells.ts";
import { shellDialect } from "./cli/shell-quoting.ts";
import type { WorktreeRemovalOutcome } from "@iori/protocol";

type Failure = NonNullable<WorktreeRemovalOutcome["removeCommandFailed"]>;
export class RemoveCommandError extends Error {
  readonly failure: Failure;
  constructor(failure: Failure) {
    super(
      `Worktree removal command failed${failure.exitCode !== undefined ? ` (exit ${failure.exitCode})` : ""}.`,
    );
    this.failure = failure;
  }
}

const active = new Set<string>();
export async function runWorktreeRemoveCommand(
  store: HostStore,
  path: string,
  root: string,
  command: string,
) {
  if (active.has(path))
    throw new RemoveCommandError({
      output: "Worktree removal command is already running.",
    });
  active.add(path);
  let tail = Buffer.alloc(0);
  function append(chunk: Buffer) {
    const limit = 65536;
    tail = Buffer.concat([
      tail.subarray(Math.max(0, tail.length + chunk.length - limit)),
      chunk.subarray(-limit),
    ]);
  }
  try {
    const discovered = await discoverShells();
    const shell = resolveShell(
      discovered.shells,
      store.defaultTerminalShell() ?? discovered.preferred,
    );
    if (!shell) throw new Error("Default Terminal shell is unavailable.");
    const dialect = shellDialect(shell);
    const args =
      dialect === "powershell"
        ? [
            "-NoLogo",
            "-NonInteractive",
            "-Command",
            `$global:LASTEXITCODE=0\n${command}\nif (-not $?) { if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; exit 1 }`,
          ]
        : dialect === "cmd"
          ? ["/s", "/c", `"${command}"`]
          : ["-l", "-i", "-c", command];
    const env = ptyEnvironment({
      ...process.env,
      IORI_COMMAND_AUTH: "",
      IORI_COMMAND_SESSION: "",
      IORI_COMMAND_DIRECTORY: "",
      IORI_TEAM_FILES_DIRECTORY: "",
      ...(await store.worktreeEnvironment(path, root)),
    });
    let code;
    if (process.platform === "win32") {
      const child = addon.HiddenProcess.spawn({
        executable: shell.executable,
        args,
        cwd: path,
        env: Object.entries(env).flatMap(([key, value]) =>
          value === undefined ? [] : [key + "=" + value],
        ),
        stdin: false,
        stderr: true,
        verbatimArguments: dialect === "cmd",
      });
      const drain = async (read: () => Promise<Buffer | null>) => {
        for (let chunk; (chunk = await read()) !== null;) append(chunk);
      };
      [code] = await Promise.all([
        child.wait(),
        drain(() => child.readStdout()),
        drain(() => child.readStderr()),
      ]);
    } else {
      const child = spawn(shell.executable, args, {
        cwd: path,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.on("data", append);
      child.stderr.on("data", append);
      code = await new Promise<number | null>((resolve, reject) => {
        child.once("error", reject);
        child.once("close", resolve);
      });
    }
    if (code !== 0)
      throw new RemoveCommandError({
        ...(code === null ? {} : { exitCode: code }),
        output: tail.toString(),
      });
    return { exitCode: code, output: tail.toString() };
  } catch (error) {
    if (error instanceof RemoveCommandError) throw error;
    throw new RemoveCommandError({
      output: error instanceof Error ? error.message : String(error),
    });
  } finally {
    active.delete(path);
  }
}
