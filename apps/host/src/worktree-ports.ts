import { createServer } from "node:net";
import { lstat, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { type DatabaseSync } from "node:sqlite";
import { startGit, finishGit } from "./git-process.ts";
import { parseGitWorktrees } from "./worktree-list.ts";
import { ReadingFailure } from "./reading-failure.ts";

function containsPath(root: string, path: string) {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

// Only display reads supply an index. Commands and writes use fresh Git data.
export async function workspacePaths(
  cwd: string,
  display?: import("./store.ts").HostStore["workspaceIndex"],
) {
  const known = display?.known(cwd);
  if (known) return known;
  const path = await realpath(cwd);
  if (!(await stat(path)).isDirectory())
    throw new ReadingFailure("not_a_directory", "Expected a folder");
  let records: ReturnType<typeof parseGitWorktrees> = [];
  const git = startGit(path, ["worktree", "list", "--porcelain", "-z"]);
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of git.child.stdout) chunks.push(chunk);
    await finishGit(git);
    records = parseGitWorktrees(Buffer.concat(chunks).toString()).filter(
      (item) => !item.bare,
    );
  } catch (error) {
    if (
      (git.spawnError as NodeJS.ErrnoException | undefined)?.code !==
        "ENOENT" &&
      !(error instanceof ReadingFailure && error.code === "not_git_repository")
    )
      throw error;
  }
  if (!records.length)
    return { workspacePath: path, worktreePath: path, isGit: false };
  const selected = records
    .filter((item) => containsPath(item.path, path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  return {
    workspacePath: await realpath(records[0]!.path),
    worktreePath: selected ? await realpath(selected.path) : path,
    isGit: true,
  };
}

async function blockAvailable(base: number) {
  const sockets = Array.from({ length: 10 }, () => createServer());
  try {
    const available = await Promise.all(
      sockets.map(
        (server, index) =>
          new Promise<boolean>((resolve) => {
            server.once("error", () => resolve(false));
            server.listen(
              { host: "127.0.0.1", port: base + index, exclusive: true },
              () => resolve(true),
            );
          }),
      ),
    );
    return available.every(Boolean);
  } finally {
    await Promise.all(
      sockets
        .filter((server) => server.listening)
        .map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
    );
  }
}

export function worktreePorts(database: DatabaseSync) {
  const lookup = new Map(
    database
      .prepare("SELECT * FROM worktree_ports")
      .all()
      .map((row) => [
        String(row.worktree_path),
        { root_path: String(row.root_path), base_port: Number(row.base_port) },
      ]),
  );
  const insert = database.prepare(
    "INSERT INTO worktree_ports(worktree_path, root_path, base_port) VALUES (?, ?, ?)",
  );
  let pending = Promise.resolve();
  function assignedPort(path: string) {
    const row = lookup.get(path);
    return row ? Number(row.base_port) : undefined;
  }
  async function missing(path: string) {
    try {
      await lstat(path);
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT";
    }
  }
  function unused(path: string, root: string) {
    // Check after the filesystem read, immediately before changing the reservation.
    if (
      lookup.get(path)?.root_path !== root ||
      database
        .prepare("SELECT 1 FROM sidebar_targets WHERE workspace_path = ?")
        .get(path)
    )
      return false;
    const terminals = database.prepare(`SELECT cwd, path FROM terminals
      LEFT JOIN terminal_worktrees ON terminal_id = terminals.id
      WHERE state = 'running' OR restart_pending = 1`);
    for (const terminal of terminals.iterate()) {
      for (const directory of [terminal.cwd, terminal.path]) {
        if (typeof directory !== "string") continue;
        if (containsPath(path, directory)) return false;
      }
    }
    return true;
  }
  function ensureWorktreePort(path: string, root = path): Promise<number> {
    const assigned = lookup.get(path);
    if (assigned) {
      if (assigned.root_path !== root) {
        database
          .prepare(
            "UPDATE worktree_ports SET root_path=? WHERE worktree_path=?",
          )
          .run(root, path);
        assigned.root_path = root;
      }
      return Promise.resolve(Number(assigned.base_port));
    }
    const assign = (base: number) => {
      insert.run(path, root, base);
      lookup.set(path, { base_port: base, root_path: root });
      return base;
    };
    const allocation = pending.then(async () => {
      const existing = assignedPort(path);
      if (existing !== undefined) return existing;
      const used = new Set([...lookup.values()].map((row) => row.base_port));
      let fallback: number | undefined;
      for (let base = 10000; base <= 59990; base += 10) {
        if (used.has(base)) continue;
        fallback ??= base;
        if (await blockAvailable(base)) {
          return assign(base);
        }
      }
      if (fallback !== undefined) return assign(fallback);

      // Only inspect old roots on exhaustion. Linked worktrees require Git
      // confirmation and are handled when listing their repository.
      const roots = database
        .prepare(
          `SELECT worktree_path, base_port FROM worktree_ports
        WHERE worktree_path = root_path
          AND worktree_path NOT IN (SELECT workspace_path FROM sidebar_targets)
        ORDER BY rowid`,
        )
        .all();
      for (const row of roots) {
        const previous = String(row.worktree_path);
        const base = Number(row.base_port);
        if (!(await missing(previous)) || !(await blockAvailable(base)))
          continue;
        // The folder or one of its terminals could have returned during the probe.
        if (!(await missing(previous)) || !unused(previous, previous)) continue;
        database
          .prepare(
            "UPDATE worktree_ports SET worktree_path = ?, root_path = ? WHERE worktree_path = ?",
          )
          .run(path, root, previous);
        lookup.delete(previous);
        lookup.set(path, { base_port: base, root_path: root });
        return base;
      }
      throw new Error("No worktree port block available");
    });
    pending = allocation.then(
      () => {},
      () => {},
    );
    return allocation;
  }
  function releaseWorktreePort(path: string) {
    database
      .prepare("DELETE FROM worktree_ports WHERE worktree_path = ?")
      .run(path);
    lookup.delete(path);
  }
  async function worktreeEnvironment(path: string, rootPath?: string) {
    const workspace = rootPath
      ? undefined
      : await workspacePaths(path).catch((error: unknown) => {
          // A shell must still open when Git cannot read the working copy.
          if (!(error instanceof ReadingFailure)) throw error;
          return undefined;
        });
    const worktreePath = workspace?.worktreePath ?? path;
    const workspacePath =
      rootPath ??
      (workspace?.isGit
        ? workspace.workspacePath
        : (lookup.get(worktreePath)?.root_path ?? worktreePath));
    return {
      IORI_PORT: String(await ensureWorktreePort(worktreePath, workspacePath)),
      IORI_WORKTREE_PATH: worktreePath,
      IORI_ROOT_PATH: workspacePath,
    };
  }
  return {
    allocatedWorktrees(root: string) {
      return database
        .prepare(
          "SELECT worktree_path FROM worktree_ports WHERE root_path=? AND worktree_path<>root_path",
        )
        .all(root)
        .map((row) => String(row.worktree_path));
    },
    assignedPort,
    async releaseMissingWorktreePort(path: string, root: string) {
      if ((await missing(path)) && unused(path, root))
        releaseWorktreePort(path);
    },
    ensureWorktreePort,
    releaseWorktreePort,
    worktreeEnvironment,
  };
}
