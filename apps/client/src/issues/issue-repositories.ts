import { useEffect, useState } from "react";
import type { ForgeIssueRepository } from "@iori/protocol";
import { connection } from "../connection.ts";

export const issueRepositoryKey = (host: string, workspacePath: string) =>
  JSON.stringify([host, workspacePath]);

type RepositoryRead = ReturnType<
  typeof connection.requestHost<"forge.issues.repository">
>;
const repositoriesByHost = new Map<
  string,
  { connectionId: string; reads: Map<string, RepositoryRead> }
>();
const listeners = new Set<(host: string) => void>();
connection.subscribeHostEvents((host, event) => {
  if (
    event.type !== "forge.settings.changed" &&
    event.type !== "folders.changed" &&
    event.type !== "snapshot"
  )
    return;
  repositoriesByHost.delete(host);
  for (const listener of listeners) listener(host);
});
connection.subscribe(() => {
  for (const key of repositoriesByHost.keys())
    if (!connection.getSnapshot().connectedHosts.includes(key))
      repositoriesByHost.delete(key);
});

function requestRepository(host: string, path: string) {
  const connectionId = connection.connectionIdOf(host);
  if (!connectionId) return Promise.resolve(undefined);
  let cache = repositoriesByHost.get(host);
  if (!cache || cache.connectionId !== connectionId) {
    cache = { connectionId, reads: new Map() };
    repositoriesByHost.set(host, cache);
  }
  const current = cache.reads.get(path);
  if (current) return current;
  const pending = connection
    .requestHost(host, "forge.issues.repository", { path })
    .catch(() => undefined)
    .then((response) => {
      if (cache !== repositoriesByHost.get(host)) return;
      if (!response?.ok) cache.reads.delete(path);
      return response;
    });
  cache.reads.set(path, pending);
  return pending;
}

/**
 * The Forge repository of each repository in the sidebar, so that its row
 * offers Issues only when the Forge is known. Read once per repository and
 * again when the Host's Forge settings or detection change; a failed read
 * keeps what was known.
 */
export function useIssueRepositories(
  repositories: { host: string; workspacePath: string }[],
  connectedHosts: string[],
) {
  const [known, setKnown] = useState<
    Record<string, ForgeIssueRepository | null>
  >({});
  const [revisions, setRevisions] = useState<Record<string, number>>({});
  useEffect(() => {
    const invalidate = (host: string) =>
      setRevisions((current) => ({
        ...current,
        [host]: (current[host] ?? 0) + 1,
      }));
    listeners.add(invalidate);
    return () => {
      listeners.delete(invalidate);
    };
  }, []);
  const wanted = JSON.stringify(
    repositories
      .filter((item) => connectedHosts.includes(item.host))
      .map((item) => [item.host, item.workspacePath, revisions[item.host] ?? 0])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  );
  useEffect(() => {
    let active = true;
    for (const [host, path] of JSON.parse(wanted) as [string, string][])
      void requestRepository(host, path)
        .then((result) => {
          if (!active || !result?.ok) return;
          const key = issueRepositoryKey(host, path);
          const repository = result.result.repository ?? null;
          setKnown((current) =>
            current[key] === repository
              ? current
              : { ...current, [key]: repository },
          );
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [wanted]);
  return known;
}
