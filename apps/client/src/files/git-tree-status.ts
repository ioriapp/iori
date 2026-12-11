import type { GitChangeEntry, GitChangeKind } from "@iori/protocol";
import { parentOf } from "./tree-anchor.ts";

const GIT_KIND_PRIORITY: Record<GitChangeKind, number> = {
  conflict: 7,
  deleted: 6,
  modified: 5,
  typechange: 4,
  renamed: 3,
  copied: 2,
  added: 1,
  untracked: 0,
};

const badges: Record<GitChangeKind, [string, string]> = {
  added: ["A", "text-status-running-text"],
  untracked: ["U", "text-status-running-text"],
  modified: ["M", "text-status-waiting-text"],
  typechange: ["T", "text-status-waiting-text"],
  deleted: ["D", "text-status-failed-text"],
  conflict: ["!", "text-status-failed-text"],
  renamed: ["R", "text-primary"],
  copied: ["C", "text-primary"],
};

export const gitStatusLetter = (kind: GitChangeKind) => badges[kind][0];
export const gitStatusColorClass = (kind: GitChangeKind) => badges[kind][1];

export function buildGitTreeStatus(entries: readonly GitChangeEntry[]) {
  const fileStatus = new Map<string, GitChangeKind>();
  const modifiedDirs = new Set<string>();
  for (const { path, kind } of entries) {
    const previous = fileStatus.get(path);
    if (
      previous === undefined ||
      GIT_KIND_PRIORITY[kind] > GIT_KIND_PRIORITY[previous]
    )
      fileStatus.set(path, kind);
    if (previous !== undefined) continue;
    let parent = path;
    while (parent) {
      parent = parentOf(parent);
      if (modifiedDirs.has(parent)) break;
      modifiedDirs.add(parent);
    }
  }
  return { fileStatus, modifiedDirs };
}
