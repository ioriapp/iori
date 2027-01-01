import { spawn, type ChildProcess } from "node:child_process";
import addon, { type HiddenProcessOptions } from "@iori/host-iroh-native";
import { mkdtemp, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Readable } from "node:stream";
import { homedir, tmpdir } from "node:os";
import { MAX_FRAME_BYTES } from "@iori/protocol";
import { ByteLimitError } from "../resource-limits.ts";
import { isWindowsHost, type ShellDefinition } from "../terminal/platform.ts";
import { readWindowsLoginEnvironment } from "./windows-login-environment.ts";
import { shellDialect } from "./shell-quoting.ts";

type ShellExchange = {
  start: (send: (line: string) => void, end: () => void) => void;
  data?: (chunk: string) => void;
};

/** Profiles and aliases are evaluated by the user's own shell. No deadline
 * declares a slow profile or version probe to have failed. */
export function runInShell(
  shell: ShellDefinition,
  script: string,
  signal?: AbortSignal,
  exchange?: ShellExchange,
  completeOutput = false,
  environment?: Record<string, string>,
  cwd?: string,
): Promise<{ output: string; stderr: string; code: number | null }> {
  return runInShellEnvironment(
    shell,
    script,
    { ...process.env, ...environment },
    signal,
    exchange,
    completeOutput,
    cwd,
  );
}
/** The variables that a login shell needs to start. A definition's script does
 * not receive the Host's other variables: no keys, Forge tokens or team
 * secrets (docs/design/cli-definitions.md「環境変数」). */
const loginVariables = [
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "PATH",
  "TERM",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LANGUAGE",
  "TZ",
  "SystemRoot",
  "SystemDrive",
  "ComSpec",
  "PATHEXT",
  "WINDIR",
  "USERNAME",
  "USERDOMAIN",
  "COMPUTERNAME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "COMMONPROGRAMFILES",
  "NUMBER_OF_PROCESSORS",
  "OS",
  "PROCESSOR_ARCHITECTURE",
];
export function loginEnvironment(): Record<string, string> {
  const kept = new Set(loginVariables.map((name) => name.toUpperCase()));
  const names = new Set<string>();
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    const key = name.toUpperCase();
    if (value === undefined || names.has(key)) continue;
    if (!kept.has(key) && !key.startsWith("LC_")) continue;
    names.add(key);
    environment[name] = value;
  }
  return environment;
}
/** Run a definition's script (or command) in the user's login shell, with the
 * login environment and the input written to stdin before it is closed. */
export async function runInLoginShell(
  shell: ShellDefinition,
  script: string,
  input: string,
  signal?: AbortSignal,
): Promise<{ output: string; stderr: string; code: number | null }> {
  return runInShellEnvironment(
    shell,
    script,
    isWindowsHost()
      ? await readWindowsLoginEnvironment(loginEnvironment())
      : loginEnvironment(),
    signal,
    {
      start: (send, end) => {
        send(input.endsWith("\n") ? input.slice(0, -1) : input);
        end();
      },
    },
    true,
  );
}
/** Complete stdout on POSIX goes to a regular file: Node CLIs that call
 * process.exit right after a large write finish file writes synchronously,
 * while pipe buffers can be dropped. The file is unlinked while open, so a
 * killed Host leaves nothing in the temporary directory. */
async function createOutputCapture() {
  const directory = await mkdtemp(join(tmpdir(), "iori-shell-output-"));
  try {
    return await open(join(directory, "stdout"), "wx+", 0o600);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
}
async function runInShellEnvironment(
  shell: ShellDefinition,
  script: string,
  environment: Record<string, string | undefined>,
  signal?: AbortSignal,
  exchange?: ShellExchange,
  completeOutput = false,
  cwd?: string,
): Promise<{ output: string; stderr: string; code: number | null }> {
  const dialect = shellDialect(shell);
  // POSIX interactive shell warnings stay on fd 2; only the CLI's stderr
  // reaches fd 3. Windows shells keep native stderr on its original pipe.
  if (completeOutput && dialect === "posix")
    script =
      shell.id === "fish"
        ? `begin\n${script}\nend 2>&3`
        : `{ ${script}\n} 2>&3`;
  const args =
    dialect === "powershell"
      ? ["-NoLogo", "-NonInteractive", "-Command", script]
      : dialect === "cmd"
        ? ["/s", "/c", `"${script}"`]
        : ["-l", "-i", "-c", script];
  if (isWindowsHost()) {
    // Git Bash normally receives a fourth descriptor for CLI diagnostics.
    // Set it up in bash before entering the interactive login shell.
    const nativeArgs =
      completeOutput && shell.id === "git-bash"
        ? [
            "-p",
            "-c",
            'exec "$BASH" -l -i -c "$1" 3>&2 2>/dev/null',
            "bash",
            script,
          ]
        : args;
    // Node keeps the lexicographically first spelling of each Windows variable.
    const names = new Set<string>();
    const env = Object.keys(environment)
      .sort()
      .flatMap((name) => {
        const key = name.toUpperCase();
        if (names.has(key)) return [];
        names.add(key);
        const value = environment[name];
        return value === undefined ? [] : [`${name}=${value}`];
      });
    return runHiddenShell(
      {
        executable: shell.executable,
        args: nativeArgs,
        env,
        cwd: cwd ?? homedir(),
        stdin: Boolean(exchange),
        stderr: completeOutput,
        verbatimArguments: dialect === "cmd",
      },
      signal,
      exchange,
    );
  }
  signal?.throwIfAborted();
  const capture =
    completeOutput && !exchange?.data ? await createOutputCapture() : undefined;
  return new Promise((resolve, reject) => {
    let settled = false;
    let sizeTimer: ReturnType<typeof setInterval> | undefined;
    let captureClosed = false;
    let child: ChildProcess | undefined;
    function killChild(sig: NodeJS.Signals = "SIGTERM") {
      if (capture && child?.pid) {
        try {
          process.kill(-child.pid, sig);
        } catch {}
      }
      try {
        child?.kill(sig);
      } catch {}
    }
    async function cleanup() {
      if (sizeTimer) {
        clearInterval(sizeTimer);
        sizeTimer = undefined;
      }
      if (!capture) return;
      signal?.removeEventListener("abort", abort);
      if (captureClosed) return;
      captureClosed = true;
      await capture.close().catch(() => undefined);
    }
    function abort() {
      if (!capture) return;
      killChild("SIGKILL");
      fail(
        signal?.reason instanceof Error
          ? signal.reason
          : new DOMException("The operation was aborted", "AbortError"),
      );
    }
    function fail(error: Error) {
      if (settled) return;
      settled = true;
      void cleanup();
      reject(error);
    }
    try {
      signal?.throwIfAborted();
      child = spawn(shell.executable, args, {
        env: environment,
        cwd: cwd ?? homedir(),
        windowsHide: true,
        detached: Boolean(capture),
        stdio:
          completeOutput && dialect === "posix"
            ? [
                exchange ? "pipe" : "ignore",
                capture ? capture.fd : "pipe",
                "ignore",
                "pipe",
              ]
            : [
                exchange ? "pipe" : "ignore",
                capture ? capture.fd : "pipe",
                completeOutput ? "pipe" : "ignore",
              ],
        ...(dialect === "cmd" ? { windowsVerbatimArguments: true } : {}),
        ...(signal && !capture ? { signal } : {}),
      });
    } catch (error) {
      void cleanup();
      fail(error as Error);
      return;
    }
    if (signal && capture) {
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
    }
    let output = "";
    let outputBytes = 0;
    let stderr = "";
    const errors = dialect === "posix" ? child.stdio[3] : child.stderr;
    if (errors instanceof Readable) {
      errors.setEncoding("utf8");
      errors.on("data", (data: string) => {
        stderr += data.slice(0, 65_536 - stderr.length);
      });
    }
    const stdout = child.stdout;
    if (stdout) {
      stdout.setEncoding("utf8");
      stdout.on("data", (data: string) => {
        if (settled) return;
        if (completeOutput) {
          outputBytes += Buffer.byteLength(data);
          if (outputBytes > MAX_FRAME_BYTES) {
            fail(new ByteLimitError(MAX_FRAME_BYTES));
            killChild();
            stdout.destroy();
            if (errors instanceof Readable) errors.destroy();
            child!.stdin?.destroy();
            return;
          }
          output += data;
        } else if (!exchange) output = (output + data).slice(-65_536);
        if (exchange?.data) {
          try {
            exchange.data(data);
          } catch (error) {
            child!.stdin?.end();
            fail(error as Error);
          }
        }
      });
    }
    if (capture) {
      sizeTimer = setInterval(() => {
        if (settled) return;
        void capture.stat().then(
          (info) => {
            if (settled || info.size <= MAX_FRAME_BYTES) return;
            killChild("SIGKILL");
            fail(new ByteLimitError(MAX_FRAME_BYTES));
          },
          () => undefined,
        );
      }, 100);
      sizeTimer.unref?.();
    }
    child.stdin?.on("error", fail);
    try {
      exchange?.start(
        (line) => child!.stdin?.write(line + "\n"),
        () => child!.stdin?.end(),
      );
    } catch (error) {
      fail(error as Error);
    }
    child.once("error", fail);
    child.once("close", (code) => {
      if (settled) return;
      if (!capture) {
        settled = true;
        resolve({ output, stderr, code });
        return;
      }
      void (async () => {
        try {
          const info = await capture.stat();
          if (info.size > MAX_FRAME_BYTES) {
            fail(new ByteLimitError(MAX_FRAME_BYTES));
            return;
          }
          if (settled) return;
          const buffer = Buffer.alloc(info.size);
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesRead } = await capture.read(
              buffer,
              offset,
              buffer.length - offset,
              offset,
            );
            if (bytesRead === 0) break;
            offset += bytesRead;
          }
          if (settled) return;
          const text = buffer.subarray(0, offset).toString("utf8");
          settled = true;
          await cleanup();
          resolve({ output: text, stderr, code });
        } catch (error) {
          fail(error as Error);
        }
      })();
    });
  });
}

async function readHiddenPipe(
  read: () => Promise<Buffer | null>,
  accept: (text: string) => void,
) {
  const decoder = new StringDecoder("utf8");
  for (;;) {
    const bytes = await read();
    const text = bytes === null ? decoder.end() : decoder.write(bytes);
    if (text) accept(text);
    if (bytes === null) return;
  }
}

async function runHiddenShell(
  options: HiddenProcessOptions,
  signal?: AbortSignal,
  exchange?: ShellExchange,
): Promise<{ output: string; stderr: string; code: number | null }> {
  signal?.throwIfAborted();
  const child = addon.HiddenProcess.spawn(options);
  let output = "";
  let outputBytes = 0;
  let stderr = "";
  let writes = Promise.resolve();
  let active = true;
  const failure = Promise.withResolvers<never>();
  const abort = () => failure.reject(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  const queue = (write: () => Promise<void> | void) => {
    writes = writes.then(() => {
      if (active) return write();
    });
    void writes.catch(failure.reject);
  };
  const stdout = readHiddenPipe(
    () => child.readStdout(),
    (text) => {
      if (!active) return;
      if (options.stderr) {
        outputBytes += Buffer.byteLength(text);
        if (outputBytes > MAX_FRAME_BYTES)
          throw new ByteLimitError(MAX_FRAME_BYTES);
        output += text;
      } else if (!exchange) output = (output + text).slice(-65_536);
      try {
        exchange?.data?.(text);
      } catch (error) {
        child.closeStdin();
        throw error;
      }
    },
  );
  const errors =
    options.stderr &&
    readHiddenPipe(
      () => child.readStderr(),
      (text) => {
        stderr += text.slice(0, 65_536 - stderr.length);
      },
    );
  const done = Promise.all([child.wait(), stdout, errors]).then(
    async ([code]) => {
      await writes;
      return { output, stderr, code };
    },
  );
  try {
    try {
      exchange?.start(
        (line) => queue(() => child.writeStdin(Buffer.from(line + "\n"))),
        () => queue(() => child.closeStdin()),
      );
    } catch (error) {
      failure.reject(error);
    }
    return await Promise.race([done, failure.promise]);
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    active = false;
    signal?.removeEventListener("abort", abort);
    child.closeStdin();
  }
}
