import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { platform } from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function parseMacosForeground(stdout: string) {
  const match = /^(\d+)[ \t]+(\d+)[ \t]+(\S+)$/u.exec(stdout.trim());
  if (!match) return undefined;
  const group = Number(match[1]);
  const foreground = Number(match[2]);
  if (
    !Number.isSafeInteger(group) ||
    group <= 0 ||
    !Number.isSafeInteger(foreground) ||
    foreground <= 0
  )
    return undefined;
  const tty = match[3];
  return {
    busy: group !== foreground,
    foreground,
    ...(tty !== "??" && tty !== "-" ? { tty } : {}),
  };
}

export async function macosForeground(pid: number) {
  try {
    const { stdout } = await execFileAsync(
      "/bin/ps",
      ["-o", "pgid=,tpgid=,tty=", "-p", String(pid)],
      { timeout: 3000 },
    );
    return parseMacosForeground(stdout);
  } catch {
    return undefined;
  }
}

/** Undefined means no observation; it does not mean the CLI exited. */
export async function shellOwnsForeground(
  pid: number,
): Promise<boolean | undefined> {
  if (platform() === "darwin") {
    const activity = await macosForeground(pid);
    return activity && !activity.busy;
  }
  if (platform() !== "linux") return undefined;
  try {
    const line = await readFile(`/proc/${pid}/stat`, "utf8");
    const fields = line
      .slice(line.lastIndexOf(")") + 1)
      .trim()
      .split(/\s+/u);
    const group = Number(fields[2]);
    const foreground = Number(fields[5]);
    return group > 0 && foreground > 0 ? group === foreground : undefined;
  } catch {
    return undefined;
  }
}
