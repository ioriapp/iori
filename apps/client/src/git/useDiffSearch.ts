import { useState, useEffect, useRef } from "react";
import type { GitDiffSource, GitDiffSearchMatch } from "@iori/protocol";
import type { ReadingTransport } from "../reading/transport.ts";
import type { DiffCommand } from "./DiffViewer.tsx";
import { translator } from "../i18n.ts";

type FileResult = {
  index: number;
  start: number;
  count: number;
  first: GitDiffSearchMatch;
  revision: string;
};
type SearchProps = {
  root: string;
  items: readonly { source: GitDiffSource; targetKey: string }[];
  transport: ReadingTransport;
  refreshKey: number;
  locale: string;
  active: boolean;
};
export function useDiffSearch(
  { root, items, transport, refreshKey, locale, active }: SearchProps,
  show: (index: number, command: DiffCommand) => void,
) {
  const [visible, setVisible] = useState(false);
  const [focus, setFocus] = useState(0);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{
    files: FileResult[];
    total: number;
    failed: boolean;
  }>();
  const [cursor, setCursor] = useState(0);
  const [rescan, setRescan] = useState(0);
  const latest = useRef(show);
  latest.current = show;
  const id = useRef(0);
  const key = query ? JSON.stringify(items.map((item) => item.source)) : "";
  const change = (value: string) => {
    if (query === value) return;
    setResults(undefined);
    setCursor(0);
    setQuery(value);
  };
  const read = (index: number, signal: AbortSignal) =>
    transport.request(
      "git.diffSearch",
      {
        root,
        source: items[index]!.source,
        query,
        matchIndex: 0,
        caseSensitive: false,
        from: { row: 0, column: 0 },
        direction: "forward",
      },
      signal,
    );
  useEffect(() => {
    setResults(undefined);
    setCursor(0);
    if (!active || !query) return;
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      let total = 0,
        failed = false;
      const files: FileResult[] = [];
      for (let index = 0; index < items.length; index++) {
        try {
          const { match, count, revision } = await read(index, signal);
          if (signal.aborted) return;
          if (match && count) {
            files.push({ index, start: total, count, first: match, revision });
            total += count;
          }
        } catch {
          if (signal.aborted) return;
          failed = true;
        }
      }
      setResults({ files, total, failed });
    })();
    return () => controller.abort();
  }, [active, query, key, root, refreshKey, transport, rescan]);
  useEffect(() => {
    const file = results?.files.find(
      (f) => cursor >= f.start && cursor < f.start + f.count,
    );
    if (!file || !query || !active) return;
    latest.current(file.index, {
      targetKey: items[file.index]!.targetKey,
      id: ++id.current,
      find: {
        query,
        matchIndex: cursor - file.start,
        first: file.first,
        revision: file.revision,
        onMissing: () => setRescan((n) => n + 1),
        onError: () => setResults({ files: [], total: 0, failed: true }),
      },
    });
  }, [results, cursor, active]);
  const t = translator(locale);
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
        setCursor((n) => (n + results.total + step) % results.total);
    },
    status: !query
      ? undefined
      : !results
        ? t("Loading")
        : results.total
          ? cursor + 1 + "/" + results.total
          : results.failed
            ? t("Could not read the diff.")
            : t("No matches"),
  };
}
