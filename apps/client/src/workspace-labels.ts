export function basename(path: string) {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts.at(-1) || path;
}

export function worktreeLabel(
  branch: string | undefined,
  worktreePath: string,
  workspacePath: string,
) {
  const folderName = basename(worktreePath);
  const repositoryName = basename(workspacePath);
  return (
    branch ??
    (folderName.startsWith(`${repositoryName}-`)
      ? folderName.slice(repositoryName.length + 1)
      : folderName)
  );
}

// CLI window titles can contain an empty title before their worktree suffix.
export function terminalTitle(title: string) {
  return title.replace(/^\s*\|\s*/u, "");
}
