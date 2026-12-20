import { parseGitWorktrees } from "../worktree-list.ts";
import { worktreeTitleSlug } from "@iori/protocol";
import { worktreeOptions } from "../worktree-creation.ts";
import {
  recordWorktreeBase,
  recordWorktreeCreatedAt,
  worktreeState,
  type WorktreeTarget,
} from "../worktree-state.ts";
import { basename, dirname, join, relative } from "node:path";
import { realpath, readFile, lstat } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { collectGit } from "../git-process.ts";
import { discoverRepository, hasHead } from "../git-reading.ts";
import {
  removeRemainingWorktreeFolder,
  worktreeRegistered,
} from "../worktree-residual.ts";

export const NO_COMMITS_FOR_NEW_WORKTREE =
  "This repository has no commits yet, so a new worktree cannot be created. Use --worktree parent, or make the first commit and try again.";

function formatWorktreeNames(names: string[]): string {
  const limit = 20;
  if (names.length <= limit) return names.join(", ");
  return `${names.slice(0, limit).join(", ")}, and ${names.length - limit} more`;
}

export function childWorktreeSlug(title: string): string {
  return worktreeTitleSlug(title) || "worker";
}

export async function childWorktree(
  parent: string,
  requested: string,
  title: string,
  repo?: string,
  beforeCreate?: (plan: { path: string; branch: string }) => void,
): Promise<string> {
  if (repo) parent = repo;
  if (requested === "parent") return realpath(parent);
  let repository: Awaited<ReturnType<typeof discoverRepository>>;
  try {
    repository = await discoverRepository(parent);
  } catch (error) {
    if (
      !repo &&
      requested === "new" &&
      (error as { code?: string }).code === "not_git_repository"
    )
      return realpath(parent);
    throw error;
  }
  const { stdout } = await collectGit(parent, [
    "worktree",
    "list",
    "--porcelain",
    "-z",
  ]);
  const entries = parseGitWorktrees(stdout.toString("utf8"));
  if (requested !== "new") {
    // A CLI can select a name from this repository's real Git inventory,
    // never submit a path or reach another repository through a symlink.
    const matches = entries.filter(
      (e) => basename(e.path) === requested || e.branch === requested,
    );
    if (matches.length === 0) {
      const available = entries.slice(1).map((e) => basename(e.path));
      if (available.length === 0)
        throw new Error(
          `Worktree "${requested}" was not found in this repository. No existing worktrees are available; use new or parent.`,
        );
      throw new Error(
        `Worktree "${requested}" was not found in this repository. Use one of these worktree folder names: ${formatWorktreeNames(available)} (or new / parent).`,
      );
    }
    if (matches.length > 1) {
      const matched = matches.map((e) => basename(e.path));
      throw new Error(
        `Worktree "${requested}" is ambiguous in this repository. Matching worktree folder names: ${formatWorktreeNames(matched)}.`,
      );
    }
    const path = await realpath(matches[0]!.path);
    if ((await discoverRepository(path)).commonDir !== repository.commonDir)
      throw new Error("Worktree is outside this repository.");
    return path;
  }
  const primary = await realpath(entries[0]!.path);
  if (!(await hasHead(repository.root)))
    throw new Error(NO_COMMITS_FOR_NEW_WORKTREE);
  const slug = childWorktreeSlug(title);
  const directory = await realpath(dirname(primary));
  const refs = await collectGit(parent, [
    "for-each-ref",
    "--format=%(refname)",
    "refs/heads",
  ]);
  const branches = refs.stdout.toString("utf8").split("\n");
  for (;;) {
    const name = `${slug}-${randomBytes(4).toString("hex")}`;
    const branchName = `iori/${name}`;
    const branch = `refs/heads/${branchName}`;
    const path = join(directory, `${basename(primary)}-${name}`);
    if (
      branches.some((ref) => ref === branch || ref.startsWith(branch + "/")) ||
      entries.some((entry) => relative(entry.path, path) === "")
    )
      continue;
    try {
      await lstat(path);
      continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    // Git's refusal may follow a partly completed checkout. Do not replay
    // creation or override an existing branch after an ambiguous failure.
    const start = repo
      ? (
          await collectGit(parent, [
            "rev-parse",
            `${(await worktreeOptions(parent)).defaultBranch}^{commit}`,
          ])
        ).stdout
          .toString("utf8")
          .trim()
      : "HEAD";
    beforeCreate?.({ path, branch: branchName });
    await addGitWorktree(parent, path, branchName, start);
    const base = (await collectGit(path, ["rev-parse", "HEAD"])).stdout
      .toString("utf8")
      .trim();
    await recordWorktreeBase(path, base);
    return realpath(path);
  }
}
export async function checkChildWorktreeRemoval(
  parent: string,
  child: string,
): Promise<void> {
  const [parentPath, childPath] = await Promise.all([
    realpath(parent),
    realpath(child),
  ]);
  if (parentPath === childPath)
    throw new Error(
      "Cannot remove the parent's worktree. Use --worktree keep.",
    );
  const [a, b] = await Promise.all([
    discoverRepository(parentPath),
    discoverRepository(childPath),
  ]);
  if (a.commonDir !== b.commonDir)
    throw new Error("Worktree is outside this repository.");
  const inventory = await collectGit(parentPath, [
    "worktree",
    "list",
    "--porcelain",
    "-z",
  ]);
  const entries = parseGitWorktrees(inventory.stdout.toString("utf8"));
  // Git may list a path through a symlink; compare the real paths.
  const registered = await Promise.all(
    entries.map(({ path }) => realpath(path).catch(() => path)),
  );
  if (!registered.some((path) => relative(path, childPath) === ""))
    throw new Error("Worktree is outside this repository.");
  const primary = entries[0]?.path;
  if (primary && (await realpath(primary)) === childPath)
    throw new Error("Cannot remove the main worktree. Use --worktree keep.");
}
export async function worktreeBranch(
  path: string,
): Promise<string | undefined> {
  const result = await collectGit(
    path,
    ["symbolic-ref", "--quiet", "--short", "HEAD"],
    undefined,
    [0, 1],
  );
  return result.stdout.toString("utf8").trim() || undefined;
}
export async function branchRemovable(
  path: string,
  branch: string,
  extraTargets?: readonly WorktreeTarget[],
): Promise<boolean> {
  const state = await worktreeState(path, branch, extraTargets);
  return state.merged || state.createdCommits === 0;
}
export async function deleteWorktreeBranch(
  repository: string,
  branch: string,
): Promise<boolean> {
  const result = await collectGit(
    repository,
    ["branch", "-D", "--", branch],
    undefined,
    [0, 1, 128],
  );
  return result.code === 0;
}
export async function removeChildWorktree(
  parent: string,
  child: string,
  discard: boolean,
  createdBranch?: string,
  beforeRemove?: () => Promise<void>,
): Promise<string | undefined> {
  await checkChildWorktreeRemoval(parent, child);
  // The removal command can change either HEAD before we decide what to keep.
  await beforeRemove?.();
  const branch = await worktreeBranch(child);
  const isCreatedBranch = branch !== undefined && branch === createdBranch;
  let shouldDeleteBranch = isCreatedBranch && discard;
  if (isCreatedBranch && !discard) {
    const parentBranch = await worktreeBranch(parent);
    const head =
      parentBranch && parentBranch !== branch
        ? await collectGit(
            parent,
            ["rev-parse", "--verify", "HEAD"],
            undefined,
            [0, 128],
          )
        : undefined;
    const sha = head?.code === 0 ? head.stdout.toString("utf8").trim() : "";
    shouldDeleteBranch = await branchRemovable(
      child,
      branch,
      parentBranch && sha ? [{ name: parentBranch, sha }] : [],
    );
  }
  // Do not retry with force, unlock or prune after Git's refusal.
  try {
    await collectGit(parent, [
      "worktree",
      "remove",
      ...(discard ? ["--force"] : []),
      "--",
      child,
    ]);
  } catch (error) {
    const remains = await lstat(child).then(
      () => true,
      () => false,
    );
    if (!remains || (await worktreeRegistered(parent, child).catch(() => true)))
      throw error;
  }
  // Git may leave (or a surviving process may recreate) files such as
  // ignored output after removing the worktree. Delete what remains at
  // the verified child path; a failure surfaces as a failed removal.
  await removeRemainingWorktreeFolder(child);
  if (!branch) return undefined;
  if (!isCreatedBranch)
    return `Branch ${branch} was kept because it is not the branch iori created for this child.`;
  if (!shouldDeleteBranch)
    return `Branch ${branch} was kept because it has unmerged commits.`;
  const remaining = parseGitWorktrees(
    (
      await collectGit(parent, ["worktree", "list", "--porcelain", "-z"])
    ).stdout.toString("utf8"),
  );
  if (remaining.some((entry) => entry.branch === branch))
    return `Branch ${branch} was kept because another worktree uses it.`;
  const sha = (
    await collectGit(
      parent,
      ["rev-parse", "--short", `refs/heads/${branch}`],
      undefined,
      [0, 1],
    )
  ).stdout
    .toString("utf8")
    .trim();
  if (!(await deleteWorktreeBranch(parent, branch)))
    return `The worktree was removed, but Git could not delete branch ${branch}.`;
  return sha
    ? `Branch ${branch} was deleted (was ${sha}).`
    : `Branch ${branch} was deleted.`;
}

// Only the caller's iori-owned child path can use this after Git removed its
// registration. A moved path or a new repository must not be removed.
export async function isResidualChildWorktree(
  parent: string,
  child: string,
): Promise<boolean> {
  const [parentPath, childPath] = await Promise.all([
    realpath(parent),
    realpath(child),
  ]);
  if (relative(child, childPath) !== "" || parentPath === childPath)
    return false;
  try {
    await lstat(join(child, ".git"));
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return !(await worktreeRegistered(parentPath, child));
}
export async function worktreeChanges(
  cwd: string,
  base?: string,
  countUntrackedLines = true,
): Promise<Required<import("@iori/protocol").Changes>> {
  // Deletion shows both the index and the working tree, including staged edits
  // subsequently reverted only in the working tree. Team reports keep their base diff.
  const revisions = base === undefined ? [[], ["--cached"]] : [[base]];
  const changed = new Set<string>();
  let added = 0,
    removed = 0;
  for (const revision of revisions) {
    const diff = await collectGit(cwd, [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--numstat",
      "-z",
      ...revision,
      "--",
    ]);
    const fields = diff.stdout.toString("utf8").split("\0");
    for (let i = 0; i < fields.length; i++) {
      if (!fields[i]) continue;
      const match = /^([0-9]+|-)\t([0-9]+|-)\t(.*)$/su.exec(fields[i]!);
      if (!match) continue;
      added += match[1] === "-" ? 0 : Number(match[1]);
      removed += match[2] === "-" ? 0 : Number(match[2]);
      changed.add(match[3] || fields[i + 2]!);
      if (match[3] === "") i += 2;
    }
  }
  const untracked = await collectGit(cwd, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  for (const path of untracked.stdout
    .toString("utf8")
    .split("\0")
    .filter(Boolean)) {
    const absolute = join(cwd, path);
    changed.add(path);
    if (!countUntrackedLines) continue;
    // Count a symlink as a file without reading its target outside the worktree.
    if ((await lstat(absolute)).isSymbolicLink()) continue;
    const content = await readFile(absolute);
    if (!content.includes(0) && content.length)
      added +=
        content.toString("utf8").split("\n").length -
        (content.at(-1) === 10 ? 1 : 0);
  }
  return { added, removed, files: changed.size };
}

/** Shared native Git boundary for user-created and delegated worktrees. */
export async function addGitWorktree(
  cwd: string,
  path: string,
  branch: string,
  base: string,
): Promise<void> {
  await collectGit(cwd, ["worktree", "add", "-b", branch, "--", path, base]);
  await recordWorktreeCreatedAt(path);
}
