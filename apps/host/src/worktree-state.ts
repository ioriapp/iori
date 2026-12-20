import { readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { collectGit, finishGit, startGit, stopGit } from "./git-process.ts";
import { inventory } from "./worktree-creation.ts";
import {
  createConcurrencyLimiter,
  mapWithConcurrency,
} from "./resource-limits.ts";

const WORKTREE_GIT_CONCURRENCY = 4;
const runWorktreeGit = createConcurrencyLimiter(WORKTREE_GIT_CONCURRENCY);

export async function worktreeDirectory(path: string): Promise<string> {
  const dotGit = join(path, ".git");
  try {
    const content = await readFile(dotGit, "utf8");
    const match = /^gitdir: (.+)$/mu.exec(content);
    if (match) return resolve(path, match[1]!);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EISDIR") throw error;
  }
  return dotGit;
}
export async function rebasingBranch(
  path: string,
): Promise<string | undefined> {
  try {
    const directory = await worktreeDirectory(path);
    for (const rebase of ["rebase-merge", "rebase-apply"]) {
      const head = await readFile(join(directory, rebase, "head-name"), "utf8")
        .then((value) => value.trim())
        .catch(() => "");
      const match = /^refs\/heads\/(.+)$/u.exec(head);
      if (match) return match[1];
    }
  } catch {
    // No readable rebase information: retain the detached HEAD warning.
  }
  return undefined;
}
export async function recordWorktreeBase(
  path: string,
  base: string,
): Promise<void> {
  try {
    await writeFile(
      join(await worktreeDirectory(path), "iori-base-commit"),
      base + "\n",
    );
  } catch {
    // Worktree creation succeeded; the branch reflog remains the fallback.
  }
}

export async function recordWorktreeCreatedAt(
  path: string,
  at = Date.now(),
): Promise<void> {
  try {
    await writeFile(
      join(await worktreeDirectory(path), "iori-created-at"),
      `${Math.round(at)}\n`,
      { flag: "wx" },
    );
  } catch {
    // Keep any existing date. Git's metadata also works without this file.
  }
}

export async function readWorktreeCreatedAt(
  path: string,
  directory?: string,
): Promise<number | undefined> {
  directory ??= await worktreeDirectory(path).catch(() => undefined);
  if (!directory) return undefined;
  const saved = Number(
    await readFile(join(directory, "iori-created-at"), "utf8").catch(
      () => undefined,
    ),
  );
  if (Number.isFinite(saved) && saved > 0) return Math.round(saved);

  // Some filesystems report ctime as birthtime. Git creates commondir at
  // worktree add, so later changes to the directory must not move the entry.
  const [metadata, common] = await Promise.all([
    stat(directory).catch(() => undefined),
    stat(join(directory, "commondir")).catch(() => undefined),
  ]);
  const birth = metadata?.birthtimeMs ?? 0;
  const linked = common?.mtimeMs ?? 0;
  const createdAt = Math.min(
    birth > 0 ? birth : Infinity,
    linked > 0 ? linked : Infinity,
  );
  return Number.isFinite(createdAt) ? Math.round(createdAt) : undefined;
}

/**
 * Records the commit a team parent accepted when it finished a child. A child
 * worktree still standing on that commit is merged, even when the parent had to
 * change the content to take it in.
 */
export async function recordWorktreeAccepted(
  path: string,
  commit: string,
): Promise<void> {
  try {
    await writeFile(
      join(await worktreeDirectory(path), "iori-accepted-commit"),
      commit + "\n",
    );
  } catch {
    // The accepted commit lives only in this file: without it the child is
    // never taken as merged through the parent's acceptance.
  }
}
export type WorktreeTarget = { name: string; sha: string };
type State = {
  merged?: boolean;
  commits?: number;
  createdCommits?: number;
  target?: string;
};
const cache = new Map<string, { key: string; state: State }>();

/** Repository refs are read once per list; unchanged commits reuse their comparison. */
export async function worktreeStateReader(
  cwd: string,
  records?: { path: string; branch?: string }[],
  extraTargets: readonly WorktreeTarget[] = [],
  onRefs?: (shas: ReadonlyMap<string, string>) => void,
): Promise<
  (path: string, branch?: string, directory?: string) => Promise<State>
> {
  const entries = records ?? (await inventory(cwd));
  const refs = (
    await collectGit(cwd, [
      "for-each-ref",
      "--format=%(refname:short)%09%(objectname)%09%(symref)",
      "refs/heads",
      "refs/remotes",
    ])
  ).stdout
    .toString("utf8")
    .trim()
    .split("\n")
    .map((line) => line.split("\t"));
  const shas = new Map(refs.map(([name, sha]) => [name!, sha!]));
  onRefs?.(shas);
  const defaultBranch = shas.has("origin/main")
    ? "origin/main"
    : refs
        .find(([name]) => name === "origin/HEAD")?.[2]
        ?.replace(/^refs\/remotes\//u, "") ||
      entries[0]?.branch ||
      "HEAD";
  const names = [defaultBranch];
  if (defaultBranch.startsWith("origin/") && shas.has(defaultBranch.slice(7)))
    names.push(defaultBranch.slice(7));
  const allTargets = names
    .filter((name) => shas.has(name))
    .map((name) => ({ name, sha: shas.get(name)! }))
    .concat(extraTargets);
  const common = (
    await collectGit(cwd, [
      "rev-parse",
      "--path-format=absolute",
      "--git-common-dir",
    ])
  ).stdout
    .toString("utf8")
    .trim();
  const trees = new Map<string, Promise<string>>();
  return async (path, branch, directory) => {
    try {
      directory ??= await worktreeDirectory(path);
      const head = branch
        ? shas.get(branch)
        : (await readFile(join(directory, "HEAD"), "utf8")).trim();
      const candidates = allTargets.filter(({ name }) => name !== branch);
      let base: string | undefined;
      const accepted = await readFile(
        join(directory, "iori-accepted-commit"),
        "utf8",
      )
        .then((value) => value.trim())
        .catch(() => undefined);
      try {
        base = (
          await readFile(join(directory, "iori-base-commit"), "utf8")
        ).trim();
      } catch {
        if (branch) {
          const reflog = await readFile(
            join(common, "logs", "refs", "heads", branch),
            "utf8",
          ).catch(() => "");
          base = reflog
            .split("\n")
            .find((line) => line.includes("\tbranch: Created from "))
            ?.split(" ")[1];
        }
      }
      if (!head || candidates.length === 0) return {};
      const key = JSON.stringify([head, base, accepted, branch, candidates]);
      const previous = cache.get(path);
      if (previous?.key === key) return previous.state;
      const targets: WorktreeTarget[] = [];
      for (const candidate of candidates)
        if (!targets.some(({ sha }) => sha === candidate.sha))
          targets.push(candidate);
      const count = async (range: string) =>
        Number(
          (
            await collectGit(path, ["rev-list", "--count", range, "--"])
          ).stdout.toString("utf8"),
        );
      const counts = await Promise.all(
        targets.map(({ sha }) => count(`${sha}..${head}`)),
      );
      const index = counts.indexOf(Math.min(...counts));
      const state: State = {
        merged: false,
        commits: counts[index],
        target: targets[index]!.name,
      };
      if (base && branch) {
        state.createdCommits = await count(`${base}..${head}`);
        if (state.createdCommits > 0) {
          const merges = await collectGit(path, [
            "rev-list",
            "--merges",
            "--parents",
            `${base}..${head}`,
          ]).then((result) =>
            result.stdout.toString("utf8").trim().split("\n").filter(Boolean),
          );
          const hasMerges = !(
            await mapWithConcurrency(
              merges,
              WORKTREE_GIT_CONCURRENCY,
              async (line) => {
                const [sha, ...parents] = line.split(" ");
                if (parents.length !== 2) return false;
                return runWorktreeGit(() => hasEmptyRemergeDiff(path, sha!));
              },
            )
          ).every(Boolean);
          for (const target of targets)
            if (
              await matchesTarget(
                path,
                target.sha,
                head,
                base,
                trees,
                cwd,
                hasMerges,
              )
            ) {
              state.merged = true;
              state.target = target.name;
              break;
            }
          // The parent accepted this child's commits as they stand, and every
          // one of them has a counterpart in the target, even when taking it in
          // changed the content. Accepted but not yet taken in does not count.
          if (!state.merged && !hasMerges && accepted === head)
            for (const target of targets)
              if (await pairsWithTarget(path, base, head, target.sha)) {
                state.merged = true;
                state.target = target.name;
                break;
              }
        }
      }
      cache.set(path, { key, state });
      return state;
    } catch {
      return {};
    }
  };
}

async function hasEmptyRemergeDiff(
  path: string,
  sha: string,
): Promise<boolean> {
  const git = startGit(path, [
    "show",
    "--format=",
    "--remerge-diff",
    "--no-ext-diff",
    "--no-textconv",
    sha,
  ]);
  try {
    for await (const chunk of git.child.stdout)
      if (chunk.length > 0) return false;
    await finishGit(git);
    return true;
  } finally {
    await stopGit(git);
  }
}

/**
 * Whether a worktree's own commits are all in the target: either a trial merge
 * leaves the target unchanged (merge commit, squash merge, rebase), or every
 * commit has an equivalent patch there (`git cherry`), as after a cherry-pick
 * that the target edited again on the same lines.
 */
async function matchesTarget(
  path: string,
  sha: string,
  head: string,
  base: string,
  trees: Map<string, Promise<string>>,
  cwd: string,
  hasMerges: boolean,
): Promise<boolean> {
  const merged = await collectGit(
    path,
    ["merge-tree", "--write-tree", sha, head],
    undefined,
    [0, 1],
  );
  if (merged.code === 0 && !trees.has(sha))
    trees.set(
      sha,
      collectGit(cwd, ["rev-parse", `${sha}^{tree}`]).then((result) =>
        result.stdout.toString("utf8").trim(),
      ),
    );
  if (
    merged.code === 0 &&
    merged.stdout.toString("utf8").trim() === (await trees.get(sha))
  )
    return true;
  if (hasMerges) return false;
  const cherry = await collectGit(path, ["cherry", sha, head, base]);
  const lines = cherry.stdout
    .toString("utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length || !lines.every((line) => line.startsWith("- ")))
    return false;

  // cherry ignores even whitespace inside literals. Limit the full diffs to
  // potential matches on each side, then require whitespace-preserving IDs.
  const reverse = await collectGit(path, ["cherry", head, sha]);
  const candidates = reverse.stdout
    .toString("utf8")
    .split("\n")
    .filter((line) => line.startsWith("- "));
  if (!candidates.length) return false;
  const patchIds = async (matches: string[]) => {
    const commits = matches.map((line) => line.slice(2));
    const diff = await collectGit(
      path,
      [
        "diff-tree",
        "--stdin",
        "--root",
        "--patch",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--full-index",
      ],
      undefined,
      [0],
      Buffer.from(commits.join("\n") + "\n"),
    );
    const result = await collectGit(
      path,
      ["patch-id", "--verbatim"],
      undefined,
      [0],
      diff.stdout,
    );
    return result.stdout
      .toString("utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" ")[0]!);
  };
  const ids = await patchIds(lines);
  if (ids.length !== lines.length) return false;
  const targetIds = new Set(await patchIds(candidates));
  return ids.every((id) => targetIds.has(id));
}
/**
 * Whether every child commit has a distinct target counterpart with the same
 * author name, email, date and subject and at least one changed path in common.
 */
async function pairsWithTarget(
  path: string,
  base: string,
  head: string,
  sha: string,
): Promise<boolean> {
  const readCommits = async (end: string) => {
    const result = await collectGit(path, [
      "log",
      "--no-merges",
      "-z",
      "--format=%H%x00%an%x00%ae%x00%aI%x00%s",
      `${base}..${end}`,
    ]);
    const fields = result.stdout.toString("utf8").split("\0");
    fields.pop();
    const commits: { sha: string; identity: string }[] = [];
    for (let i = 0; i < fields.length; i += 5)
      commits.push({
        sha: fields[i]!,
        identity: JSON.stringify(fields.slice(i + 1, i + 5)),
      });
    return commits;
  };
  const [children, targets] = await Promise.all([
    readCommits(head),
    readCommits(sha),
  ]);
  if (children.length === 0 || children.length > targets.length) return false;
  const paths = new Map<string, Promise<Set<string>>>();
  const changedPaths = (commit: string) => {
    if (!paths.has(commit))
      paths.set(
        commit,
        runWorktreeGit(() =>
          collectGit(path, [
            "diff-tree",
            "--no-commit-id",
            "--no-renames",
            "--name-only",
            "-r",
            "-z",
            commit,
          ]),
        ).then((result) => {
          const names = result.stdout.toString("utf8").split("\0");
          names.pop();
          return new Set(names);
        }),
      );
    return paths.get(commit)!;
  };
  const targetsByIdentity = new Map<string, number[]>();
  for (const [index, target] of targets.entries()) {
    const matching = targetsByIdentity.get(target.identity);
    if (matching) matching.push(index);
    else targetsByIdentity.set(target.identity, [index]);
  }
  const candidates = await mapWithConcurrency(
    children,
    WORKTREE_GIT_CONCURRENCY,
    async (child) => {
      const matching = targetsByIdentity.get(child.identity);
      if (!matching) return [];
      const childPaths = await changedPaths(child.sha);
      const names = [...childPaths];
      const matches: number[] = [];
      for (const index of matching) {
        const targetPaths = await changedPaths(targets[index]!.sha);
        if (names.some((name) => targetPaths.has(name))) matches.push(index);
      }
      return matches;
    },
  );
  const owners = new Map<number, number>();
  const pair = (child: number, visited: Set<number>): boolean => {
    for (const target of candidates[child]!) {
      if (visited.has(target)) continue;
      visited.add(target);
      const owner = owners.get(target);
      if (owner === undefined || pair(owner, visited)) {
        owners.set(target, child);
        return true;
      }
    }
    return false;
  };
  return children.every((_, index) => pair(index, new Set()));
}
export async function worktreeState(
  path: string,
  branch?: string,
  extraTargets?: readonly WorktreeTarget[],
): Promise<State> {
  try {
    return await (
      await worktreeStateReader(path, undefined, extraTargets)
    )(path, branch);
  } catch {
    return { merged: false };
  }
}
