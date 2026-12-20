import type { RequestParamsByMethod, ResultByMethod } from "@iori/protocol";
import type { HostResponse } from "../connection.ts";

type History = ResultByMethod["folders.history"];

// Only publish the complete response. A failed continuation must not make
// workspaces on subsequent pages appear to have been removed.
export async function readFolderHistory(
  request: (
    params: RequestParamsByMethod["folders.history"],
  ) => Promise<HostResponse<History>>,
  priorityPath?: string,
): Promise<HostResponse<History>> {
  const first = await request(priorityPath ? { priorityPath } : {});
  if (!first?.ok || !first.result.next) return first;
  const { folders, partial } = first.result;
  let cursor: History["next"] = first.result.next;
  while (cursor) {
    const page = await request({ priorityPath, cursor });
    if (!page?.ok) return page;
    const { folders: items, next } = page.result;
    if (
      next &&
      (next.folder < cursor.folder ||
        (next.folder === cursor.folder && next.worktree <= cursor.worktree))
    )
      return undefined;
    if (cursor.worktree) {
      const previous = folders.at(-1);
      const current = items[0];
      if (
        !previous?.worktrees ||
        !current?.worktrees ||
        previous.path !== current.path
      )
        return undefined;
      previous.worktrees = previous.worktrees.concat(current.worktrees);
      folders.push(...items.slice(1));
    } else folders.push(...items);
    cursor = next;
  }
  return { ok: true, result: { folders, partial } };
}
