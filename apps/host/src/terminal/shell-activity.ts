import { fork, execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, win32 } from "node:path";
import { platform } from "node:os";
import { promisify } from "node:util";
import { macosForeground } from "./linux-foreground.ts";

export type ShellActivity = { busy: boolean; command?: string; unknown?: true };
const unknownActivity: ShellActivity = { busy: false, unknown: true };
const require = createRequire(import.meta.url);
const execFileAsync = promisify(execFile);

export function parseMacosCommand(
  stdout: string,
  foreground: number,
): string | undefined {
  for (const line of stdout.split("\n")) {
    const match = /^(\d+)[ \t]+(.+)$/u.exec(line.trim());
    if (match && Number(match[1]) === foreground)
      return basename(match[2].trim()) || undefined;
  }
  return undefined;
}

async function macosActivity(
  pid: number,
  name: boolean,
): Promise<ShellActivity> {
  const activity = await macosForeground(pid);
  if (!activity?.busy) return { busy: false };
  if (!name || !activity.tty) return { busy: true };
  try {
    // Query only process metadata: command lines may contain secrets.
    const { stdout } = await execFileAsync(
      "/bin/ps",
      ["-o", "pgid=,comm=", "-t", activity.tty],
      { timeout: 3000 },
    );
    const command = parseMacosCommand(stdout, activity.foreground);
    return command ? { busy: true, command } : { busy: true };
  } catch {
    return { busy: true };
  }
}

async function linuxActivity(
  pid: number,
  name: boolean,
): Promise<ShellActivity> {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    if (close < 0) return { busy: false };
    const fields = stat
      .slice(close + 1)
      .trim()
      .split(/\s+/u);
    const group = Number(fields[2]);
    const foreground = Number(fields[5]);
    const busy =
      Number.isInteger(group) &&
      Number.isInteger(foreground) &&
      foreground !== group;
    if (!busy || !name) return { busy };
    let processName: string | undefined;
    try {
      processName = (
        await readFile(`/proc/${foreground}/cmdline`, "utf8")
      ).split("\0")[0];
    } catch {
      /* Fall back to comm below. */
    }
    if (!processName) {
      try {
        processName = (
          await readFile(`/proc/${foreground}/comm`, "utf8")
        ).trim();
      } catch {
        /* The process may already have exited. */
      }
    }
    const command = processName && basename(processName.split(/\s/u)[0]);
    return command ? { busy, command } : { busy };
  } catch {
    return { busy: false };
  }
}

export function windowsConsoleIds(
  pid: number,
  agent: number | undefined,
  message: unknown,
): number[] | undefined {
  if (typeof message !== "object" || message === null) return undefined;
  const list = (message as { consoleProcessList?: unknown }).consoleProcessList;
  if (
    !Array.isArray(list) ||
    list.some((id) => !Number.isSafeInteger(id) || id <= 0)
  )
    return undefined;
  const ids = new Set<number>(list);
  // node-pty returns [pid] if attaching failed. A successful observation
  // includes the agent itself as it joined the same console.
  if (agent === undefined || !ids.delete(pid) || !ids.delete(agent))
    return undefined;
  return [...ids];
}

type WindowsProcess = {
  ProcessId: number;
  ParentProcessId: number;
  Name: string;
  ExecutablePath?: string | null;
};

function gitBashLauncherCandidate(executable: string) {
  return (
    /^(?:bash|sh)\.exe$/iu.test(win32.basename(executable)) &&
    !/(?:^|[\\/])usr[\\/]bin[\\/]/iu.test(executable)
  );
}

export function needsWindowsProcesses(
  ids: number[],
  name: boolean,
  shellExecutable?: string,
): boolean {
  return (
    ids.length > 0 &&
    (name ||
      (ids.length === 1 && gitBashLauncherCandidate(shellExecutable ?? "")))
  );
}

export function windowsProcessActivity(
  pid: number,
  ids: number[] | undefined,
  processes?: WindowsProcess[],
  name = true,
): ShellActivity {
  if (!ids) return unknownActivity;
  if (!ids.length) return { busy: false };
  // At most one direct child can be the Git Bash launcher's real shell.
  if (!name && ids.length > 1) return { busy: true };
  const parent = processes?.find((p) => p.ProcessId === pid);
  const children = processes?.filter((p) => ids.includes(p.ProcessId));
  if (!parent || !children || children.length !== ids.length)
    // Keep the close confirmation for an observed extra process even if
    // metadata lookup cannot distinguish it from a Git Bash shell.
    return { busy: true, unknown: true };
  const shell =
    parent.ExecutablePath &&
    gitBashLauncherCandidate(parent.ExecutablePath) &&
    /\\bin\\[^\\]+$/iu.test(parent.ExecutablePath)
      ? children.find(
          (p) =>
            p.ParentProcessId === pid &&
            /\\usr\\bin\\(?:bash|sh)\.exe$/iu.test(p.ExecutablePath ?? ""),
        )
      : undefined;
  if (shell && ids.length === 1) return { busy: false };
  if (!name) return { busy: true };
  const selected =
    children.find((p) => p.ParentProcessId === (shell?.ProcessId ?? pid)) ??
    children.find((p) => p !== shell);
  const command =
    selected && win32.basename(selected.Name).replace(/\.exe$/iu, "");
  return command ? { busy: true, command } : { busy: true };
}

async function windowsProcesses(
  ids: number[],
): Promise<WindowsProcess[] | undefined> {
  try {
    // Query only process metadata: command lines may contain secrets.
    const filter = ids.map((id) => `ProcessId=${id}`).join(" OR ");
    const script = `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath | ConvertTo-Json -Compress`;
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 3000 },
    );
    const parsed: unknown = JSON.parse(stdout);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    if (
      rows.every(
        (p) =>
          Number.isSafeInteger(p?.ProcessId) &&
          Number.isSafeInteger(p.ParentProcessId) &&
          typeof p.Name === "string" &&
          p.Name,
      )
    )
      return rows;
    return undefined;
  } catch {
    return undefined;
  }
}

async function windowsActivity(
  pid: number,
  name: boolean,
  shellExecutable?: string,
): Promise<ShellActivity> {
  let child: ReturnType<typeof fork>;
  try {
    const agentPath =
      require.resolve("node-pty/lib/conpty_console_list_agent.js");
    child = fork(agentPath, [String(pid)], {
      silent: true,
      windowsHide: true,
    });
  } catch {
    return unknownActivity;
  }
  const message = await new Promise<unknown>((resolve) => {
    const onFailure = () => resolve(undefined);
    child.once("message", resolve);
    child.once("error", onFailure);
    child.once("exit", onFailure);
    child.once("disconnect", onFailure);
  });
  const ids = windowsConsoleIds(pid, child.pid, message);
  if (!ids) return unknownActivity;
  if (!needsWindowsProcesses(ids, name, shellExecutable))
    return { busy: ids.length > 0 };
  const processes = await windowsProcesses([pid, ...ids]);
  return windowsProcessActivity(pid, ids, processes, name);
}

export async function shellActivity(
  pid: number,
  options: { name?: boolean; shellExecutable?: string } = {},
): Promise<ShellActivity> {
  if (platform() === "linux") return linuxActivity(pid, options.name !== false);
  if (platform() === "darwin")
    return macosActivity(pid, options.name !== false);
  if (platform() === "win32")
    return windowsActivity(
      pid,
      options.name !== false,
      options.shellExecutable,
    );
  return { busy: false };
}
