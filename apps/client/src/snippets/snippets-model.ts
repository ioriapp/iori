import type { Snippet } from "@iori/protocol";

export type SnippetHost = {
  hostKey: string;
  name: string;
  connected: boolean;
  snippets: Snippet[];
  loading?: boolean;
  error?: string;
};

export type SnippetEntry = { hostKey: string; snippet: Snippet };

export function snippetKey({ hostKey, snippet }: SnippetEntry) {
  return `${hostKey}:${snippet.id}`;
}

export function recordSnippetUse(usage: string[], entry: SnippetEntry) {
  const key = snippetKey(entry);
  return [key, ...usage.filter((id) => id !== key)].slice(0, 200);
}

export function visibleSnippets(
  hosts: SnippetHost[],
  activeHost: string,
  usage: string[],
  query: string,
): SnippetEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/u);
  const rank = new Map(usage.map((key, index) => [key, index]));
  const order = (entry: SnippetEntry) =>
    rank.get(snippetKey(entry)) ?? usage.length;
  return [
    ...hosts.filter((host) => host.hostKey === activeHost),
    ...hosts.filter((host) => host.hostKey !== activeHost),
  ].flatMap(({ hostKey, snippets }) =>
    snippets
      .filter(({ name }) => {
        const lower = name.toLowerCase();
        return terms.every((term) => lower.includes(term));
      })
      .map((snippet) => ({ hostKey, snippet }))
      .sort(
        (a, b) =>
          order(a) - order(b) || a.snippet.name.localeCompare(b.snippet.name),
      ),
  );
}
