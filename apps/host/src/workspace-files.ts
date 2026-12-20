import { resolveEffectiveFilesExclude } from "@iori/protocol";
import {
  compileFilesExcludeMatcher,
  defaultFilesExcludeMatcher,
} from "./files-exclude.ts";
import type { HostStore } from "./store.ts";
import { workspacePaths } from "./worktree-ports.ts";

// Only the Git workspace lookup is cached, never file access or Root checks.
const WORKSPACE_CACHE_MS = 3000;
const workspaces = new Map<
  string,
  {
    expires: number;
    path: Promise<string>;
  }
>();

export function invalidateFilesWorkspaceCache(): void {
  workspaces.clear();
}

export function filesWorkspacePath(
  canonicalRoot: string,
  store?: HostStore,
): Promise<string> {
  const known = store?.workspaceIndex?.known(canonicalRoot);
  if (known) return Promise.resolve(known.workspacePath);
  const now = Date.now();
  const cached = workspaces.get(canonicalRoot);
  if (cached && cached.expires > now) return cached.path;
  for (const [root, entry] of workspaces)
    if (entry.expires <= now) workspaces.delete(root);
  const path = workspacePaths(canonicalRoot)
    .then((paths) => paths.workspacePath)
    .catch(() => canonicalRoot);
  workspaces.set(canonicalRoot, { expires: now + WORKSPACE_CACHE_MS, path });
  return path;
}

export async function workspaceFilesMatcher(
  store: HostStore,
  canonicalRoot: string,
) {
  const path = await filesWorkspacePath(canonicalRoot, store);
  const exclude = store.workspaceFiles(path);
  return Object.keys(exclude).length
    ? compileFilesExcludeMatcher(resolveEffectiveFilesExclude(exclude))
    : defaultFilesExcludeMatcher;
}
