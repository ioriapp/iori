import { ItemButton } from "../components/ui/item-button.tsx";
import { useReadRange, type SharedRows } from "../reading/VirtualRows.tsx";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronsUpDown, Plus } from "lucide-react";
import { cn } from "cn";
import type { SyntaxSpan } from "@iori/protocol";
import { ReadingError } from "../reading/ReadingError.tsx";
import { FindBar } from "../reading/FindBar.tsx";
import { LongLine } from "../reading/LongLine.tsx";
import {
  isAbort,
  ReadConnectionLost,
  readErrorCopy,
} from "../reading/transport.ts";
import { translator } from "../i18n.ts";
import { Button } from "../components/ui/button";
import { PathMenu, type MenuAction } from "../reading/PathMenu.tsx";
import {
  useRowCommentMenu,
  type TextMatch,
  type TextPosition,
  type TextRow,
} from "../reading/TextRows.tsx";
import { CODE_ROW_PROBE_CLASS, useRowHeight } from "../reading/rowHeight.ts";
import {
  DiffCommentCard,
  DiffCommentComposer,
  useCommentEdits,
  type DiffComment,
} from "./DiffComments.tsx";
import type { DiffDocument } from "./DiffDocument.ts";
import { pairDiffRows, type SplitPair } from "./diff-review.ts";

export { pairDiffRows, type SplitPair };

const OVERSCAN = 10;

const SYNTAX_CLASS: Record<string, string> = {
  comment: "text-(--syntax-comment)",
  keyword: "text-(--syntax-keyword)",
  string: "text-(--syntax-string)",
  number: "text-(--syntax-number)",
  constant: "text-(--syntax-constant)",
  type: "text-(--syntax-type)",
  function: "text-(--syntax-function)",
  variable: "text-(--syntax-variable)",
  property: "text-(--syntax-property)",
  tag: "text-(--syntax-tag)",
  attribute: "text-(--syntax-attribute)",
  operator: "text-(--syntax-operator)",
  regexp: "text-(--syntax-regexp)",
  escape: "text-(--syntax-escape)",
  heading: "font-bold text-(--syntax-heading)",
  emphasis: "italic text-(--syntax-emphasis)",
  strong: "font-bold text-(--syntax-strong)",
  link: "text-(--syntax-link)",
  inserted: "text-(--syntax-inserted)",
  deleted: "text-(--syntax-deleted)",
};

const EMPTY_CELL_STYLE: CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(-45deg, transparent, transparent 4px, color-mix(in oklch, var(--border) 35%, transparent) 4px, color-mix(in oklch, var(--border) 35%, transparent) 5px)",
};

function renderSyntax(
  text: string,
  syntax?: SyntaxSpan[],
  start = 0,
  end = text.length,
): ReactNode {
  if (!syntax?.length) return text.slice(start, end);
  const parts: ReactNode[] = [];
  let at = start;
  for (const [column, length, kind] of syntax) {
    const from = Math.max(start, column);
    const to = Math.min(end, column + length);
    if (to <= from) continue;
    if (from > at) parts.push(text.slice(at, from));
    parts.push(
      <span key={from} data-syntax={kind} className={SYNTAX_CLASS[kind]}>
        {text.slice(from, to)}
      </span>,
    );
    at = to;
  }
  if (at < end) parts.push(text.slice(at, end));
  return parts;
}

function renderMatch(
  row: TextRow,
  match: TextMatch | undefined,
  onMark: (element: HTMLElement | null) => void,
) {
  if (!match) return renderSyntax(row.text, row.syntax);
  const end = match.column + match.length;
  return (
    <>
      {renderSyntax(row.text, row.syntax, 0, match.column)}
      <mark
        ref={onMark}
        data-iori-part="search-current"
        className="rounded-xs bg-status-waiting/75 text-inherit outline-1 outline-status-waiting"
      >
        {row.text.slice(match.column, end)}
      </mark>
      {renderSyntax(row.text, row.syntax, end)}
    </>
  );
}

type DisplayItem = SplitPair | { kind: "loading"; sourceIndex: number };

export type ComposingTarget = {
  side: "old" | "new";
  line: number;
  codeExcerpt: string;
  draft?: string;
};

/** Map only the displayed rows. A replacement may pair rows thousands of
 * lines apart, so reading a single continuous source range is not viable. */
function splitLayout(source: DiffDocument) {
  let saved = 0;
  const runs = (source.replacements ?? []).map(([start, deleted, added]) => {
    const display = start - saved;
    saved += Math.min(deleted, added);
    return { start, display, deleted, added, saved };
  });
  const runAt = (index: number, field: "display" | "start") => {
    let low = 0,
      high = runs.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (runs[mid]![field] <= index) low = mid + 1;
      else high = mid;
    }
    return runs[low - 1];
  };
  return {
    count: source.count - saved,
    indices(index: number) {
      const run = runAt(index, "display");
      if (!run) return [index];
      const offset = index - run.display;
      if (offset < Math.min(run.deleted, run.added))
        return [run.start + offset, run.start + run.deleted + offset];
      if (offset < run.deleted) return [run.start + offset];
      return [index + run.saved];
    },
    displayIndex(index: number) {
      const run = runAt(index, "start");
      if (!run) return index;
      const offset = index - run.start;
      if (offset < run.deleted + run.added)
        return (
          run.display + (offset < run.deleted ? offset : offset - run.deleted)
        );
      return index - run.saved;
    },
  };
}

function displayItem(source: DiffDocument, indices: number[]): DisplayItem {
  const rows = indices.flatMap((sourceIndex) => {
    const row = source.row(sourceIndex);
    return row ? [{ row, sourceIndex }] : [];
  });
  return pairDiffRows(rows)[0] ?? { kind: "loading", sourceIndex: indices[0]! };
}

function cellLineNumber(side: "old" | "new", row: TextRow): number | undefined {
  return side === "old" ? row.oldLine : row.newLine;
}

const MIN_SPLIT_RATIO = 20;
const MAX_SPLIT_RATIO = 80;
const DEFAULT_SPLIT_RATIO = 50;

const SplitCell = memo(function SplitCell({
  side,
  index,
  render,
}: {
  side: "old" | "new";
  index?: number;
  render: (side: "old" | "new", index?: number) => ReactNode;
  version: number;
}) {
  return render(side, index);
});

export function SplitDiffView({
  onRowsLayout,
  source,
  path,
  relativePath,
  locale,
  wrap,
  position,
  onPosition,
  findRequest,
  embedded = false,
  scrollElement,
  scrollMargin = 0,
  scrollToRow,
  splitRatio,
  onSplitRatio,
  comments = [],
  composer,
  edits,
  onAddComment,
  onEditComment,
  onDeleteComment,
  onExpand,
  estimateRowBefore,
  renderRowBefore,
  extraActions = [],
}: {
  source: DiffDocument;
  position?: TextPosition;
  onPosition?: (position: TextPosition) => void;
  findRequest?:
    number | { query: string; direction: "next" | "previous"; id: number };
  /** In a stream the parent owns the viewport and measures the start of this body. */
  embedded?: boolean;
  onRowsLayout?: (
    rows: SharedRows,
    displayIndex: (index: number) => number,
  ) => void;
  scrollElement?: HTMLElement | null;
  scrollMargin?: number;
  path: string;
  relativePath?: string;
  locale: string;
  wrap: boolean;
  scrollToRow?: { id: number; row: number };
  splitRatio?: number;
  onSplitRatio?: (ratio: number | undefined) => void;
  comments?: DiffComment[];
  composer?: {
    value?: ComposingTarget;
    requestFocus?: () => boolean;
    change: (value?: ComposingTarget) => void;
  };
  edits?: ReturnType<typeof useCommentEdits>;
  onAddComment?: (comment: Omit<DiffComment, "id">) => void;
  onEditComment?: (id: string, body: string) => void;
  onDeleteComment?: (id: string) => void;
  onExpand?: (sourceIndex: number) => void;
  estimateRowBefore?: (sourceIndex: number) => number;
  renderRowBefore?: (sourceIndex: number) => ReactNode;
  extraActions?: MenuAction[];
}) {
  const t = translator(locale);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const codeRow = useRowHeight(22);
  const [localComposer, setLocalComposer] = useState<ComposingTarget>();
  const composing = composer ? composer.value : localComposer;
  const setComposing = composer?.change ?? setLocalComposer;
  const localEdits = useCommentEdits();
  const editProps = edits ?? localEdits;
  const commentMenu = useRowCommentMenu(t("Add comment"));
  const [activeLine, setActiveLine] = useState<number>();
  const [dragRatio, setDragRatio] = useState<number>();
  const clampRatio = (value: number) =>
    Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, value));
  const activeSplitRatio = clampRatio(
    dragRatio ?? splitRatio ?? DEFAULT_SPLIT_RATIO,
  );
  const displayPath = relativePath ?? path;

  const layout = useMemo(
    () => splitLayout(source),
    [source, source.replacements, source.count],
  );

  const commentsByKey = useMemo(() => {
    const map = new Map<string, DiffComment[]>();
    for (const comment of comments) {
      if (comment.unresolved) continue;
      if (comment.path !== displayPath && comment.absolutePath !== path) {
        continue;
      }
      const key = `${comment.side}:${comment.endLine}`;
      const list = map.get(key);
      if (list) list.push(comment);
      else map.set(key, [comment]);
    }
    return map;
  }, [comments, displayPath, path]);

  const [localPosition, setLocalPosition] = useState<TextPosition>(
    position ?? {
      top: 0,
      query: "",
    },
  );
  const controlled = position && onPosition;
  const current = controlled ? position : localPosition;
  const latest = useRef(current);
  latest.current = current;
  const update = (change: Partial<TextPosition>) => {
    const value = { ...latest.current, ...change };
    latest.current = value;
    if (!controlled) setLocalPosition(value);
    onPosition?.(value);
  };
  const [findOpen, setFindOpen] = useState(!embedded && Boolean(current.query));
  const [findFocus, setFindFocus] = useState(0);
  const [clearance, setClearance] = useState(0);
  const [status, setStatus] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [retry, setRetry] = useState(0);
  const searching = useRef<AbortController | undefined>(undefined);
  const [target, setTarget] = useState<
    { row: number; align: "center" | "start" } | undefined
  >(() =>
    !embedded && current.top > 0
      ? { row: current.top, align: "start" }
      : undefined,
  );
  const margin = embedded ? scrollMargin : 0;
  const estimateHeight = (index: number) => {
    if (!estimateRowBefore) return codeRow.height;
    const [left, right] = layout.indices(index);
    return (
      codeRow.height +
      (estimateRowBefore(left!) ||
        (right === undefined ? 0 : estimateRowBefore(right)))
    );
  };
  const virtualizer = useVirtualizer({
    count: layout.count,
    getScrollElement: () =>
      embedded ? (scrollElement ?? null) : scrollerRef.current,
    enabled: !embedded || Boolean(scrollElement),
    initialOffset: () => (embedded ? (scrollElement?.scrollTop ?? 0) : 0),
    scrollMargin: margin,
    paddingStart: clearance,
    scrollPaddingStart: clearance,
    estimateSize: estimateHeight,
    overscan: OVERSCAN,
  });

  if (embedded)
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
      item,
      _,
      instance,
    ) => {
      const top = instance.scrollOffset ?? 0;
      return item.end <= top && top < margin + instance.getTotalSize();
    };
  const virtualItems = virtualizer.getVirtualItems();
  const visibleFirst = virtualItems[0]?.index ?? 0;
  const visibleLast =
    virtualItems.at(-1)?.index ?? Math.min(layout.count - 1, 63);
  const onRange = useCallback(
    (first: number, last: number, start: number, end: number) => {
      source.ensure(first, last, start, end, layout.indices);
    },
    [source, layout],
  );
  useReadRange(visibleFirst, visibleLast, layout.count, onRange);

  useEffect(() => {
    if (scrollToRow) setTarget({ row: scrollToRow.row, align: "center" });
  }, [scrollToRow?.id, scrollToRow?.row]);

  useLayoutEffect(() => {
    if (!target || (embedded && !scrollElement) || !source.count) return;
    const row = Math.min(target.row, source.count - 1);
    virtualizer.scrollToIndex(layout.displayIndex(row), {
      align: target.align,
    });
    setTarget(undefined);
  }, [target, layout, embedded, scrollElement, virtualizer]);

  const topIndex = virtualizer.range?.startIndex;
  useEffect(() => {
    if (target || topIndex === undefined) return;
    const offset = virtualizer.scrollOffset ?? 0;
    if (
      embedded &&
      (offset < margin || offset >= margin + virtualizer.getTotalSize())
    )
      return;
    const top = layout.indices(topIndex)[0]!;
    if (top !== latest.current.top) update({ top });
  }, [topIndex, layout, embedded, margin, target]);

  // Each unwrapped cell scrolls independently. Only move the matching cells.
  const reveal = useRef(false);
  const onMark = useCallback((element: HTMLElement | null) => {
    // Virtual rows lose their own scrollLeft when unmounted during a jump.
    if (element) reveal.current = true;
  }, []);
  useLayoutEffect(() => {
    if (scrollToRow && current.match) reveal.current = true;
  }, [scrollToRow?.id]);
  useLayoutEffect(() => {
    onRowsLayout?.(virtualizer, layout.displayIndex);
    if (!reveal.current || !current.match) return;
    const index = layout.displayIndex(current.match.row);
    const range = virtualizer.range;
    if (!range || index < range.startIndex || index > range.endIndex) return;
    const marks = scrollerRef.current?.querySelectorAll<HTMLElement>(
      '[data-iori-part="search-current"]',
    );
    if (!marks?.length) return;
    reveal.current = false;
    for (const mark of marks) {
      if (mark.closest('[data-iori-scroll="long-line"]')) continue;
      const cell = mark.closest<HTMLElement>("[data-iori-row]");
      if (!cell) continue;
      const bounds = cell.getBoundingClientRect();
      const rect = mark.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right)
        cell.scrollLeft += rect.left - bounds.left - cell.clientWidth / 2;
    }
  });

  const report = (error: unknown) => {
    if (!isAbort(error) && !(error instanceof ReadConnectionLost)) {
      setFailure(readErrorCopy(error, locale) ?? t("Could not read this."));
    }
  };
  const changeQuery = (query: string) => {
    searching.current?.abort();
    reveal.current = false;
    setStatus(undefined);
    update({ query, match: undefined });
  };
  const find = async (direction: "forward" | "backward") => {
    const { query, match, top } = latest.current;
    if (!query) return;
    searching.current?.abort();
    const controller = new AbortController();
    searching.current = controller;
    const from = match
      ? {
          row: match.row,
          column: match.column + (direction === "forward" ? 1 : 0),
        }
      : { row: top, column: 0 };
    try {
      const result = await source.search(
        query,
        from,
        direction,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setFailure(undefined);
      update({ match: result.match });
      if (!result.match) {
        setStatus(t("No matches"));
        return;
      }
      setStatus(
        result.wrapped
          ? t(
              direction === "forward"
                ? "Wrapped to the top"
                : "Wrapped to the end",
            )
          : undefined,
      );
      reveal.current = true;
      setTarget({ row: result.match.row, align: "center" });
    } catch (error) {
      if (!controller.signal.aborted) report(error);
    }
  };
  const openFind = () => {
    setFindOpen(true);
    setFindFocus((value) => value + 1);
  };
  useEffect(() => () => searching.current?.abort(), [source, source.revision]);
  useEffect(() => {
    if (typeof findRequest === "number") {
      if (findRequest) openFind();
    } else if (findRequest) {
      if (findRequest.query !== latest.current.query)
        changeQuery(findRequest.query);
      void find(findRequest.direction === "next" ? "forward" : "backward");
    }
  }, [
    typeof findRequest,
    typeof findRequest === "number" ? findRequest : findRequest?.id,
  ]);

  const gutterDigits = Math.max(3, String(source.count + 1).length);
  const [editorLine, setEditorLine] = useState<number>();
  const menuLines =
    activeLine === undefined
      ? undefined
      : { start: activeLine, end: activeLine };

  const renderCell = useCallback(
    (side: "old" | "new", index?: number) => {
      const row = index === undefined ? undefined : source.row(index);
      if (index === undefined || !row) {
        return (
          <div
            className="min-w-0 flex-1 bg-muted/40 select-none"
            style={EMPTY_CELL_STYLE}
            data-side={side}
            data-empty="true"
            aria-hidden="true"
          />
        );
      }
      const sourceIndex = index;
      const match =
        current.match?.row === sourceIndex ? current.match : undefined;
      const lineNum = cellLineNumber(side, row);
      const addComment =
        onAddComment && lineNum !== undefined
          ? () => setComposing({ side, line: lineNum, codeExcerpt: row.text })
          : undefined;
      const tone =
        row.kind === "added"
          ? "bg-diff-add-bg"
          : row.kind === "deleted"
            ? "bg-diff-del-bg"
            : "bg-background";
      const marker =
        row.kind === "added"
          ? "+"
          : row.kind === "deleted"
            ? "−"
            : row.kind === "note"
              ? ""
              : " ";
      const markerTone =
        row.kind === "added"
          ? "text-diff-add-text"
          : row.kind === "deleted"
            ? "text-diff-del-text"
            : "text-muted-foreground";

      return (
        <div
          className={cn(
            "group/cell flex min-h-5.5 min-w-0 flex-1",
            wrap
              ? "whitespace-pre-wrap wrap-anywhere"
              : "overflow-x-auto whitespace-pre",
            tone,
            row.kind === "note" && "italic text-muted-foreground",
          )}
          data-side={side}
          data-kind={row.kind}
          data-iori-row={sourceIndex}
          data-iori-old-line={side === "old" ? lineNum : undefined}
          data-iori-new-line={side === "new" ? lineNum : undefined}
          onMouseEnter={() => {
            if (lineNum !== undefined) setActiveLine(lineNum);
          }}
        >
          <span
            className="relative flex flex-none items-start text-xs text-muted-foreground select-none pointer-coarse:min-w-10 pointer-coarse:justify-end"
            onPointerDown={commentMenu.gutter(lineNum, addComment)}
          >
            {addComment && (
              <ItemButton
                kind="inline"
                className="flex size-5.5 flex-none items-center justify-center p-0 text-primary opacity-0 transition-opacity group-hover/cell:opacity-100 hover:bg-primary/15 focus-visible:opacity-100 pointer-coarse:hidden"
                data-iori-action="diff-add-comment"
                data-side={side}
                data-line={lineNum}
                aria-label={t("Add comment")}
                title={t("Add comment")}
                onClick={addComment}
              >
                <Plus className="size-3.5" />
              </ItemButton>
            )}
            <span className="inline-block box-content w-[calc(var(--gutter-digits,4)*0.6em)] pr-2.5 pl-1.5 text-right tabular-nums">
              {lineNum ?? ""}
            </span>
          </span>
          <span
            className={cn("w-4 flex-none text-center select-none", markerTone)}
            aria-hidden="true"
          >
            {marker}
          </span>
          {row.complete ? (
            <span className="reading-line-text min-w-0 flex-1 pr-3">
              {renderMatch(row, match, onMark)}
            </span>
          ) : (
            <div className="min-w-0 flex-1 @container [--gutter-width:0px]">
              <LongLine
                key={source.revision}
                start={row.byteOffset}
                focus={match}
                read={source.read}
                locateEnd={(signal) => source.rowEnd(sourceIndex, signal)}
                onError={report}
                refresh={retry}
              />
            </div>
          )}
        </div>
      );
    },
    [
      source,
      source.revision,
      current.match,
      onMark,
      wrap,
      locale,
      retry,
      onAddComment,
      setComposing,
    ],
  );

  return (
    <div
      ref={containerRef}
      className={cn("relative flex min-h-0 flex-col", !embedded && "flex-1")}
      onKeyDown={(event) => {
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "f"
        ) {
          event.preventDefault();
          openFind();
        }
      }}
      data-iori-view="git-diff-split"
      style={
        {
          "--split-left": `${activeSplitRatio}%`,
        } as CSSProperties
      }
    >
      {findOpen && (
        <div
          className={
            embedded ? "sticky top-(--diff-heading) z-20 h-0" : "contents"
          }
        >
          <FindBar
            query={current.query}
            onQuery={changeQuery}
            onNext={() => void find("forward")}
            onPrevious={() => void find("backward")}
            onClose={() => {
              setFindOpen(false);
              scrollerRef.current?.focus({ preventScroll: true });
            }}
            status={status}
            locale={locale}
            focusKey={findFocus}
            onClearanceChange={setClearance}
          />
        </div>
      )}
      {(failure || Boolean(source.error)) && (
        <ReadingError
          retryLabel={t("Retry")}
          action="reading-retry"
          onRetry={() => {
            setFailure(undefined);
            setRetry((value) => value + 1);
            source.retry();
          }}
        >
          {failure ??
            readErrorCopy(source.error, locale) ??
            t("Could not read this.")}
        </ReadingError>
      )}
      <div
        ref={codeRow.probe}
        className={CODE_ROW_PROBE_CLASS}
        aria-hidden="true"
      />
      <div
        role="separator"
        aria-orientation="vertical"
        tabIndex={0}
        aria-valuemin={MIN_SPLIT_RATIO}
        aria-valuemax={MAX_SPLIT_RATIO}
        aria-valuenow={Math.round(activeSplitRatio)}
        aria-label={t("Split diff width")}
        data-iori-action="git-split-diff-resize"
        className="absolute inset-y-0 z-10 w-px -translate-x-1/2 cursor-col-resize touch-none bg-transparent transition-colors before:absolute before:inset-y-0 before:-inset-x-[4px] before:content-[''] hover:bg-primary/60 focus-visible:bg-primary focus-visible:outline-none [@media(pointer:coarse)]:before:-inset-x-2"
        style={{ left: `${activeSplitRatio}%` }}
        onDoubleClick={() => {
          setDragRatio(undefined);
          onSplitRatio?.(undefined);
        }}
        onPointerDown={(event) => {
          const box = containerRef.current;
          if (!box) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          const bounds = box.getBoundingClientRect();
          if (bounds.width <= 0) return;
          let latest = activeSplitRatio;
          const move = (moved: PointerEvent) => {
            latest = Math.round(
              clampRatio(((moved.clientX - bounds.left) / bounds.width) * 100),
            );
            setDragRatio(latest);
          };
          const up = () => {
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", up);
            setDragRatio(undefined);
            onSplitRatio?.(latest);
          };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
          window.addEventListener("pointercancel", up);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const next = Math.round(
            clampRatio(activeSplitRatio + (event.key === "ArrowLeft" ? -2 : 2)),
          );
          onSplitRatio?.(next);
        }}
      />
      <PathMenu
        selectable
        path={path}
        relativePath={relativePath}
        lines={menuLines}
        editorPosition={{ line: editorLine }}
        editorGroupLabel={!editorLine ? t("Working tree") : undefined}
        leadingActions={commentMenu.actions}
        actions={extraActions}
        locale={locale}
      >
        <div
          ref={scrollerRef}
          onPointerDownCapture={commentMenu.clear}
          onContextMenuCapture={(event) => {
            const line = (event.target as Element).closest<HTMLElement>(
              "[data-iori-new-line]",
            )?.dataset.ioriNewLine;
            setEditorLine(line ? Number(line) : undefined);
          }}
          className={cn(
            "reading-virtual min-h-0 min-w-0 bg-background font-mono text-compact leading-5.5 [overflow-anchor:none] outline-none",
            !embedded && "flex-1 overflow-auto",
          )}
          data-iori-scroll="git-diff-split"
          data-iori-row-count={layout.count}
          tabIndex={0}
          style={
            {
              "--gutter-digits": String(gutterDigits),
            } as CSSProperties
          }
        >
          <div
            className="relative min-w-full"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualItems.map((virtualItem) => {
              const item = displayItem(
                source,
                layout.indices(virtualItem.index),
              );

              if (item.kind === "loading") {
                return (
                  <div
                    key={virtualItem.key}
                    data-index={virtualItem.index}
                    ref={virtualizer.measureElement}
                    className="absolute left-0 w-full min-h-(--row-height) opacity-0"
                    style={
                      {
                        top: virtualItem.start - margin,
                        "--row-height":
                          estimateHeight(virtualItem.index) + "px",
                      } as CSSProperties
                    }
                    data-loading="true"
                  />
                );
              }

              if (item.kind === "omission") {
                return (
                  <div
                    key={virtualItem.key}
                    data-index={virtualItem.index}
                    ref={virtualizer.measureElement}
                    className="absolute left-0 w-full"
                    style={{ top: virtualItem.start - margin }}
                    data-kind="omission"
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-5.5 w-full justify-start rounded-none border-y border-border-subtle bg-muted/60 font-sans text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                      data-iori-action="git-expand-context"
                      onClick={() => onExpand?.(item.sourceIndex)}
                    >
                      <ChevronsUpDown />
                      {t(
                        item.omitted === 1
                          ? "{value1} unchanged line"
                          : "{value1} unchanged lines",
                      ).replace("{value1}", () => String(item.omitted))}
                    </Button>
                  </div>
                );
              }

              const leftLine = item.left
                ? cellLineNumber("old", item.left.row)
                : undefined;
              const rightLine = item.right
                ? cellLineNumber("new", item.right.row)
                : undefined;
              const leftComments =
                leftLine === undefined
                  ? []
                  : (commentsByKey.get(`old:${leftLine}`) ?? []);
              const rightComments =
                rightLine === undefined
                  ? []
                  : (commentsByKey.get(`new:${rightLine}`) ?? []);
              const composingLeft =
                composing &&
                composing.side === "old" &&
                leftLine !== undefined &&
                composing.line === leftLine;
              const composingRight =
                composing &&
                composing.side === "new" &&
                rightLine !== undefined &&
                composing.line === rightLine;
              const hasThread =
                leftComments.length > 0 ||
                rightComments.length > 0 ||
                Boolean(composingLeft) ||
                Boolean(composingRight);

              const beforeSlot =
                (item.left ? renderRowBefore?.(item.left.sourceIndex) : null) ||
                (item.right ? renderRowBefore?.(item.right.sourceIndex) : null);

              return (
                <div
                  key={virtualItem.key}
                  data-index={virtualItem.index}
                  ref={virtualizer.measureElement}
                  className="absolute left-0 w-full"
                  style={{ top: virtualItem.start - margin }}
                >
                  {beforeSlot}
                  <div
                    className="grid divide-x divide-border-subtle"
                    style={{
                      gridTemplateColumns:
                        "minmax(0, var(--split-left, 50%)) minmax(0, calc(100% - var(--split-left, 50%)))",
                    }}
                  >
                    <SplitCell
                      side="old"
                      index={item.left?.sourceIndex}
                      render={renderCell}
                      version={source.rowVersion}
                    />
                    <SplitCell
                      side="new"
                      index={item.right?.sourceIndex}
                      render={renderCell}
                      version={source.rowVersion}
                    />
                  </div>
                  {hasThread && (
                    <div
                      className="grid divide-x divide-border-subtle border-y border-border-subtle bg-muted/20"
                      style={{
                        gridTemplateColumns:
                          "minmax(0, var(--split-left, 50%)) minmax(0, calc(100% - var(--split-left, 50%)))",
                      }}
                    >
                      <div className="min-w-0 px-3 py-1">
                        {leftComments.map((comment) => (
                          <DiffCommentCard
                            key={comment.id}
                            {...editProps(comment.id)}
                            comment={comment}
                            locale={locale}
                            onEdit={(id, body) => onEditComment?.(id, body)}
                            onDelete={(id) => onDeleteComment?.(id)}
                          />
                        ))}
                        {composingLeft && composing && (
                          <DiffCommentComposer
                            requestFocus={composer?.requestFocus}
                            draftValue={composing.draft}
                            onDraftChange={(draft) =>
                              setComposing({ ...composing, draft })
                            }
                            path={displayPath}
                            side="old"
                            startLine={composing.line}
                            endLine={composing.line}
                            locale={locale}
                            onSubmit={(body) => {
                              onAddComment?.({
                                path: displayPath,
                                absolutePath: path,
                                side: "old",
                                startLine: composing.line,
                                endLine: composing.line,
                                codeExcerpt: composing.codeExcerpt,
                                body,
                              });
                              setComposing(undefined);
                            }}
                            onCancel={() => setComposing(undefined)}
                          />
                        )}
                      </div>
                      <div className="min-w-0 px-3 py-1">
                        {rightComments.map((comment) => (
                          <DiffCommentCard
                            key={comment.id}
                            {...editProps(comment.id)}
                            comment={comment}
                            locale={locale}
                            onEdit={(id, body) => onEditComment?.(id, body)}
                            onDelete={(id) => onDeleteComment?.(id)}
                          />
                        ))}
                        {composingRight && composing && (
                          <DiffCommentComposer
                            requestFocus={composer?.requestFocus}
                            draftValue={composing.draft}
                            onDraftChange={(draft) =>
                              setComposing({ ...composing, draft })
                            }
                            path={displayPath}
                            side="new"
                            startLine={composing.line}
                            endLine={composing.line}
                            locale={locale}
                            onSubmit={(body) => {
                              onAddComment?.({
                                path: displayPath,
                                absolutePath: path,
                                side: "new",
                                startLine: composing.line,
                                endLine: composing.line,
                                codeExcerpt: composing.codeExcerpt,
                                body,
                              });
                              setComposing(undefined);
                            }}
                            onCancel={() => setComposing(undefined)}
                          />
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </PathMenu>
    </div>
  );
}
