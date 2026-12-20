import { createServer } from "node:net";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { type DatabaseSync } from "node:sqlite";
import { startGit, finishGit } from "./git-process.ts";
import { parseGitWorktrees } from "./worktree-list.ts";
import { ReadingFailure } from "./reading-failure.ts";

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
    .filter((item) => {
      const rel = relative(item.path, path);
      return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
    })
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
      if (fallback === undefined)
        throw new Error("No worktree port block available");
      return assign(fallback);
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
    ensureWorktreePort,
    releaseWorktreePort,
    worktreeEnvironment,
  };
}
