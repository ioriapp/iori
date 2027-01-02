import { useState, useEffect, useRef } from "react";
import type { GitDiffSource, GitDiffSearchMatch } from "@iori/protocol";
import type { ReadingTransport } from "../reading/transport.ts";
import type { DiffCommand } from "./DiffViewer.tsx";
import { translator } from "../i18n.ts";

type FileResult = {
  index: number;
  targetKey: string;
  start: number;
  count: number;
  first: GitDiffSearchMatch;
  revision: string;
};
type Results = {
  files: FileResult[];
  total: number;
  failed?: string;
};
type SearchProps = {
  streamKey: string;
  root: string;
  items: readonly { source: GitDiffSource; targetKey: string }[];
  transport: ReadingTransport;
  refreshKey: number;
  locale: string;
  active: boolean;
};
export function useDiffSearch(
  {
    streamKey,
    root,
    items,
    transport,
    refreshKey,
    locale,
    active,
  }: SearchProps,
  ensureCurrent: (index: number, signal: AbortSignal) => Promise<void>,
  show: (index: number, command: DiffCommand) => void,
) {
  const [visible, setVisible] = useState(false);
  const [focus, setFocus] = useState(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results>();
  const [cursor, setCursor] = useState(0);
  const [rescan, setRescan] = useState(0);
  // Another stream starts without the previous query. Clearing it also aborts
  // the running search.
  const [shownStream, setShownStream] = useState(streamKey);
  if (shownStream !== streamKey) {
    setShownStream(streamKey);
    setVisible(false);
    setQuery("");
    setResults(undefined);
    setCursor(0);
  }
  const currentStream = useRef(streamKey);
  currentStream.current = streamKey;
  const retry = () => setRescan((n) => n + 1);
  const latest = useRef(show);
  latest.current = show;
  const id = useRef(0);
  const jumpOnResults = useRef(false);
  const selected = useRef<{
    targetKey: string;
    matchIndex: number;
    cursor: number;
  }>(undefined);
  const key = query ? JSON.stringify(items.map((item) => item.source)) : "";
  const change = (value: string) => {
    if (query === value) return;
    selected.current = undefined;
    jumpOnResults.current = Boolean(value);
    setResults(undefined);
    setQuery(value);
  };
  const select = (results: Results, cursor: number, jump: boolean) => {
    const file = results.files.find(
      (f) => cursor >= f.start && cursor < f.start + f.count,
    );
    if (!file) return;
    const { targetKey, index } = file;
    const path = items[index]!.source.path;
    const matchIndex = cursor - file.start;
    selected.current = { targetKey, matchIndex, cursor };
    setCursor(cursor);
    // Moving to the sole match is still a new navigation request.
    latest.current(index, {
      targetKey,
      id: ++id.current,
      find: {
        query,
        jump,
        matchIndex,
        first: file.first,
        revision: file.revision,
        onMissing: retry,
        onError: () =>
          setResults((current) =>
            current === results ? { ...results, failed: path } : current,
          ),
      },
    });
  };
  useEffect(() => {
    setResults(undefined);
    if (!active || !query) return;
    const controller = new AbortController();
    const { signal } = controller;
    const stale = () => signal.aborted || currentStream.current !== streamKey;
    void (async () => {
      const results: Results = { files: [], total: 0 };
      for (const [index, { source, targetKey }] of items.entries()) {
        try {
          await ensureCurrent(index, signal);
          if (stale()) return;
          const { match, count, revision } = await transport.request(
            "git.diffSearch",
            {
              root,
              source,
              query,
              matchIndex: 0,
              caseSensitive: false,
              from: { row: 0, column: 0 },
              direction: "forward",
            },
            signal,
          );
          if (stale()) return;
          if (match && count) {
            results.files.push({
              index,
              targetKey,
              start: results.total,
              count,
              first: match,
              revision,
            });
            results.total += count;
          }
        } catch {
          if (stale()) return;
          results.failed ??= source.path;
        }
      }
      setResults(results);
      const previous = selected.current;
      const same = results.files.find(
        (file) => file.targetKey === previous?.targetKey,
      );
      const next =
        same && previous
          ? same.start + Math.min(previous.matchIndex, same.count - 1)
          : Math.min(previous?.cursor ?? 0, results.total - 1);
      select(results, next, jumpOnResults.current);
      if (results.total || !results.failed) jumpOnResults.current = false;
    })();
    return () => controller.abort();
  }, [active, query, key, root, refreshKey, transport, rescan]);
  const t = translator(locale);
  const failed = results?.failed;
  return {
    visible,
    focus,
    query,
    change,
    open: () => {
      setFocus((n) => n + 1);
      setVisible(true);
    },
    close: () => {
      change("");
      setVisible(false);
    },
    move: (step: number) => {
      if (results?.total)
        select(results, (cursor + results.total + step) % results.total, true);
    },
    retry,
    failure:
      failed && t("Could not read {file}.").replace("{file}", () => failed),
    status: !query
      ? undefined
      : !results
        ? t("Loading")
        : results.total
          ? cursor + 1 + "/" + results.total
          : results.failed
            ? undefined
            : t("No matches"),
  };
}
