import type { SharedRows } from "../reading/VirtualRows.tsx";
import { translator } from "../i18n.ts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Minus, Plus, Undo2 } from "lucide-react";
import type { GitDiffSource } from "@iori/protocol";
import { Button } from "../components/ui/button";
import { TextRows, type TextPosition } from "../reading/TextRows.tsx";
import { isAbort, type ReadingTransport } from "../reading/transport.ts";
import type { MenuAction } from "../reading/PathMenu.tsx";
import type { DiffDocument } from "./DiffDocument.ts";

import { ReadingLoading } from "../reading/ReadingStates.tsx";
import { useGitImages } from "./image-source.ts";
import { GitImageDiff } from "./GitImageDiff.tsx";
import { SplitDiffView, type ComposingTarget } from "./SplitDiffView.tsx";
import {
  DiffCommentCard,
  DiffCommentComposer,
  type DiffComment,
  type useCommentEdits,
} from "./DiffComments.tsx";

export type DiffCommand = {
  id: number;
  targetKey: string;
  find?: {
    query: string;
    jump: boolean;
    matchIndex: number;
    first: NonNullable<TextPosition["match"]>;
    onMissing: () => void;
    onError: () => void;
    revision: string;
  };
  direction?: "next" | "prev";
  hunkIndex?: number;
  comment?: DiffComment;
  row?: number;
};
export type DiffOptions = {
  transport: ReadingTransport;
  root: string;
  refreshKey: number;
  locale: string;
  split: boolean;
  wrap: boolean;
  splitRatio?: number;
  onSplitRatio?: (ratio?: number) => void;
  onBackHandler?: (handler: (() => boolean) | undefined) => void;
};
export type DiffReviewActions = {
  comments: DiffComment[];
  composer: {
    value?: ComposingTarget;
    change: (value?: ComposingTarget) => void;
  };
  edits: ReturnType<typeof useCommentEdits>;
  onAddComment: (
    comment: Omit<DiffComment, "id" | "path" | "absolutePath">,
  ) => void;
  onEditComment: (id: string, body: string) => void;
  onDeleteComment: (id: string) => void;
  onUnresolved: (id: string, unresolved: boolean) => void;
  onHunkAction?: (
    action: "stage" | "unstage" | "discard",
    hunkIndex: number,
    fingerprint: string,
  ) => void;
  hunkBusy: boolean;
};

/** The opened body shares vertical scrolling with all files in the review. */
export function DiffViewer({
  onRowsLayout,
  transport,
  root,
  refreshKey,
  locale,
  split,
  wrap,
  splitRatio,
  onSplitRatio,
  onBackHandler,
  document,
  hunkHeight,
  source,
  absolutePath,
  position,
  onPosition,
  actions,
  scrollElement,
  overlay,
  fileTop,
  command,
  review,
}: DiffOptions & {
  document: DiffDocument;
  hunkHeight: number;
  source: GitDiffSource;
  absolutePath: string;
  position: TextPosition;
  onPosition: (value: TextPosition) => void;
  actions: MenuAction[];
  onRowsLayout?: (rows: SharedRows, commentRow?: number) => void;
  scrollElement: HTMLElement;
  overlay: HTMLElement;
  fileTop: number;
  command?: DiffCommand;
  review?: DiffReviewActions;
}) {
  const t = translator(locale);
  const {
    comments = [],
    onAddComment,
    onDeleteComment,
    onEditComment,
    onHunkAction,
    hunkBusy,
  } = review ?? {};
  const composing = review?.composer.value;
  const focusComposer = useRef(false);
  const setComposing = (value?: ComposingTarget) => {
    focusComposer.current = !!value && value.draft === undefined;
    review?.composer.change(value);
  };
  const requestFocus = () => {
    const requested = focusComposer.current;
    focusComposer.current = false;
    return requested;
  };
  const [scrollToRow, setScrollToRow] = useState<{ id: number; row: number }>();
  const [found, setFound] = useState<{
    id: number;
    revision: string;
    match: TextPosition["match"];
  }>();
  const lastHunkRowRef = useRef<number | undefined>(undefined);
  const key = JSON.stringify(source);
  const body = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const node = body.current;
    if (!node) return;
    const measure = () => setOffset(node.offsetTop);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node.parentElement!);
    return () => observer.disconnect();
  }, [document.revision, fileTop]);
  const [located, setLocated] = useState<{ id: number; row: number }>();
  const commentRow =
    command?.comment && located?.id === command.id ? located.row : undefined;
  const embedded = {
    onRowsLayout: (
      rows: SharedRows,
      displayIndex?: (index: number) => number,
    ) =>
      onRowsLayout?.(
        rows,
        commentRow !== undefined && displayIndex
          ? displayIndex(commentRow)
          : commentRow,
      ),
    scrollElement,
    scrollMargin: fileTop + offset,
  };
  const notes =
    (source.kind === "change" && source.area === "untracked") ||
    (source.kind === "branch" && source.untracked)
      ? [t("Git does not track this file yet; all of it shows as added.")]
      : [];
  const info = document.info;
  const singleImage = Boolean(
    document.revision &&
    document.totalRows === 0 &&
    !info?.binary &&
    "oldPath" in source &&
    source.oldPath,
  );
  const imageCandidate =
    source.kind !== "stage" && Boolean(info?.binary || singleImage);
  const { images, retry: retryImage } = useGitImages(
    transport,
    root,
    source,
    imageCandidate,
    singleImage,
    refreshKey,
    locale,
  );
  const isImage =
    imageCandidate &&
    Object.values(images).some(
      (image) => image.info?.present && image.mimeType?.startsWith("image/"),
    );
  const probingImage =
    imageCandidate &&
    !Object.values(images).every((image) => image.info || image.error);
  const shown: string[] = [...notes];
  if (info?.binary && !isImage && !probingImage)
    shown.push(t("Binary file: there is no line diff."));
  if (info?.directory)
    shown.push(
      t(
        "This is a folder (such as a nested repository); there is no line diff.",
      ),
    );
  if (
    info?.newFile &&
    !(source.kind === "change" && source.area === "untracked")
  )
    shown.push(t("This file was added."));
  if (info?.deletedFile) shown.push(t("This file was deleted."));
  if (info?.oldMode && info.newMode && info.oldMode !== info.newMode)
    shown.push(
      t("Mode changed: {value1} → {value2}")
        .replace("{value1}", () => String(info.oldMode))
        .replace("{value2}", () => String(info.newMode)),
    );
  if (
    document.revision &&
    document.totalRows === 0 &&
    !info?.binary &&
    !info?.directory
  )
    shown.push(t("There are no content changes."));
  useEffect(() => {
    lastHunkRowRef.current = undefined;
  }, [document.revision]);
  const shownHunks = document.shownHunks();
  const jumpHunk = (direction: "prev" | "next") => {
    if (shownHunks.length === 0) return;
    const currentRow = lastHunkRowRef.current ?? position.top;
    let target: number | undefined;
    if (direction === "next") {
      target = shownHunks.find((row) => row > currentRow) ?? shownHunks[0];
    } else {
      for (let i = shownHunks.length - 1; i >= 0; i -= 1) {
        if (shownHunks[i]! < currentRow) {
          target = shownHunks[i];
          break;
        }
      }
      target ??= shownHunks.at(-1);
    }
    if (target !== undefined) {
      lastHunkRowRef.current = target;
      setScrollToRow((prev) => ({
        id: Math.max(Date.now(), (prev?.id ?? 0) + 1),
        row: target!,
      }));
    }
  };
  const lastFind = useRef<number>(undefined);
  // A file can be reopened after the search has evicted it from the Host
  // cache. Only the ordinal within that file survives a revision change.
  useEffect(() => {
    const find = command?.find;
    const revision = document.revision;
    if (!find || !revision) return;
    const controller = new AbortController();
    const reveal = async () => {
      const match =
        find.matchIndex === 0 && find.revision === revision
          ? document.revealMatch(find.first)
          : await document.matchAt(
              find.query,
              find.matchIndex,
              controller.signal,
            );
      if (controller.signal.aborted || document.revision !== revision) return;
      if (!match) return find.onMissing();
      setFound({ id: command.id, revision, match });
      if (!find.jump || lastFind.current === command.id) return;
      lastFind.current = command.id;
      setScrollToRow((prev) => ({
        id: Math.max(Date.now(), (prev?.id ?? 0) + 1),
        row: match.row,
      }));
    };
    void reveal().catch((error: unknown) => {
      if (!controller.signal.aborted && !isAbort(error)) find.onError();
    });
    return () => controller.abort();
  }, [command, document, document.revision]);
  const currentMatch =
    command?.find &&
    found?.id === command.id &&
    found.revision === document.revision
      ? found.match
      : undefined;
  const handledCommand = useRef<DiffCommand>(undefined);
  useEffect(() => {
    if (
      !command ||
      command.find ||
      !document.revision ||
      handledCommand.current === command
    )
      return;
    handledCommand.current = command;
    if (command.direction) jumpHunk(command.direction);
    const hunks = document.shownPatchHunks();
    const row =
      command.hunkIndex === undefined
        ? command.row
        : (hunks[command.hunkIndex] ?? hunks.at(-1))?.shownRow;
    if (row !== undefined) setScrollToRow({ id: command.id, row });
  }, [command?.id, document.revision]);
  const commentKey = JSON.stringify(comments.map((c) => c.id));
  useEffect(() => {
    if (!review || !document.revision || !comments.length) return;
    const controller = new AbortController();
    void (async () => {
      for (const c of comments) {
        const row = await document.locateLine(
          c.side,
          c.endLine,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const unresolved =
          row === undefined ||
          (c.startLine === c.endLine &&
            document.row(row)?.text !== c.codeExcerpt);
        if (Boolean(c.unresolved) !== unresolved)
          review.onUnresolved(c.id, unresolved);
        if (!unresolved && row !== undefined && command?.comment?.id === c.id)
          setLocated({ id: command.id, row });
      }
    })().catch(() => {
      if (!controller.signal.aborted && command?.comment)
        review.onUnresolved(command.comment.id, true);
    });
    return () => controller.abort();
  }, [
    document,
    document.revision,
    command?.comment?.id,
    command?.id,
    commentKey,
  ]);
  const effectiveSplit = split && !isImage;
  const displayPath = source.path;
  const hunkArea =
    source.kind === "change" &&
    (source.area === "staged" || source.area === "unstaged")
      ? source.area
      : undefined;
  const patchHunksByShownRow = new Map<
    number,
    { hunkIndex: number; fingerprint: string }
  >();
  if (onHunkAction && hunkArea) {
    for (const item of document.shownPatchHunks()) {
      patchHunksByShownRow.set(item.shownRow, {
        hunkIndex: item.hunkIndex,
        fingerprint: item.fingerprint,
      });
    }
  }
  // A remounted file can start at its last row. Keep the height of hunk
  // actions above the viewport even before their rows have been measured.
  const estimateRowBefore = patchHunksByShownRow.size
    ? (index: number) => (patchHunksByShownRow.has(index) ? hunkHeight : 0)
    : undefined;
  const renderHunkBar = (shownRow: number) => {
    if (!onHunkAction || !hunkArea) return null;
    const hunk = patchHunksByShownRow.get(shownRow);
    if (!hunk) return null;

    return (
      <div
        className="flex items-center justify-end gap-1 border-y border-border-subtle bg-muted/50 px-2 font-sans text-2xs"
        data-iori-part="git-hunk-actions"
        data-hunk-index={hunk.hunkIndex}
      >
        {hunkArea === "unstaged" ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={hunkBusy}
              className="px-1.5"
              data-iori-action="git-hunk-stage"
              data-hunk-index={hunk.hunkIndex}
              onClick={() =>
                onHunkAction("stage", hunk.hunkIndex, hunk.fingerprint)
              }
            >
              <Plus className="size-3" aria-hidden="true" />
              <span>{t("Stage hunk")}</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={hunkBusy}
              className="px-1.5 text-destructive hover:text-destructive"
              data-iori-action="git-hunk-discard"
              data-hunk-index={hunk.hunkIndex}
              onClick={() =>
                onHunkAction("discard", hunk.hunkIndex, hunk.fingerprint)
              }
            >
              <Undo2 className="size-3" aria-hidden="true" />
              <span>{t("Discard hunk")}</span>
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={hunkBusy}
            className="px-1.5"
            data-iori-action="git-hunk-unstage"
            data-hunk-index={hunk.hunkIndex}
            onClick={() =>
              onHunkAction("unstage", hunk.hunkIndex, hunk.fingerprint)
            }
          >
            <Minus className="size-3" aria-hidden="true" />
            <span>{t("Unstage hunk")}</span>
          </Button>
        )}
      </div>
    );
  };

  return (
    <>
      {shown.length > 0 && (
        <div
          className="flex-none border-b border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground [&_p]:my-0.5"
          data-iori-part="diff-notes"
        >
          {shown.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}
      {isImage || (probingImage && !singleImage) ? (
        <GitImageDiff
          images={images}
          active
          overlay={overlay}
          single={singleImage}
          locale={locale}
          retry={retryImage}
          onBackHandler={onBackHandler}
        />
      ) : (
        <div
          ref={body}
          className="reading-body relative flex min-h-0 min-w-0 flex-col"
        >
          {!document.revision ? (
            <ReadingLoading label={t("Loading")} rows={6} />
          ) : (
            document.totalRows > 0 &&
            (effectiveSplit ? (
              <SplitDiffView
                {...embedded}
                embedded
                position={{
                  ...position,
                  match: currentMatch,
                }}
                onPosition={onPosition}
                composer={
                  review && {
                    value: composing,
                    change: setComposing,
                    requestFocus,
                  }
                }
                edits={review?.edits}
                key={key}
                source={document}
                path={absolutePath}
                relativePath={displayPath}
                locale={locale}
                wrap={wrap}
                scrollToRow={scrollToRow}
                splitRatio={splitRatio}
                onSplitRatio={onSplitRatio}
                comments={comments}
                onAddComment={onAddComment}
                onEditComment={onEditComment}
                onDeleteComment={onDeleteComment}
                onExpand={(index) => document.expand(index)}
                estimateRowBefore={estimateRowBefore}
                renderRowBefore={
                  patchHunksByShownRow.size > 0 ? renderHunkBar : undefined
                }
                extraActions={actions}
              />
            ) : (
              <TextRows
                {...embedded}
                key={key}
                source={document}
                path={absolutePath}
                lineOf={(index) => document.lineOf(index)}
                position={{
                  ...position,
                  match: currentMatch,
                }}
                onPosition={onPosition}
                wrap={wrap}
                locale={locale}
                dataId="git-diff-body"
                scrollToRow={scrollToRow}
                onExpand={(index) => document.expand(index)}
                extraActions={actions}
                onAddRowComment={
                  onAddComment
                    ? ({ side, line, text }) =>
                        setComposing({ side, line, codeExcerpt: text })
                    : undefined
                }
                hasInlineSlots={
                  Boolean(composing) ||
                  comments.length > 0 ||
                  patchHunksByShownRow.size > 0
                }
                estimateRowBefore={estimateRowBefore}
                renderRowBefore={
                  patchHunksByShownRow.size > 0
                    ? ({ rowIndex }) => renderHunkBar(rowIndex)
                    : undefined
                }
                renderRowAfter={
                  onAddComment || comments.length > 0
                    ? ({ row }) => {
                        const rowComments = comments.filter(
                          (comment) =>
                            !comment.unresolved &&
                            ((comment.side === "old" &&
                              row.oldLine === comment.endLine) ||
                              (comment.side === "new" &&
                                row.newLine === comment.endLine)),
                        );
                        const showComposer =
                          composing &&
                          ((composing.side === "old" &&
                            row.oldLine === composing.line) ||
                            (composing.side === "new" &&
                              row.newLine === composing.line));
                        if (!showComposer && rowComments.length === 0)
                          return null;
                        return (
                          <div className="flex flex-col gap-1.5">
                            {rowComments.map((comment) => (
                              <DiffCommentCard
                                key={comment.id}
                                {...review?.edits(comment.id)}
                                comment={comment}
                                locale={locale}
                                onEdit={(id, body) => onEditComment?.(id, body)}
                                onDelete={(id) => onDeleteComment?.(id)}
                              />
                            ))}
                            {showComposer && (
                              <DiffCommentComposer
                                requestFocus={requestFocus}
                                draftValue={composing.draft}
                                onDraftChange={(draft) =>
                                  setComposing({ ...composing, draft })
                                }
                                path={displayPath}
                                side={composing.side}
                                startLine={composing.line}
                                endLine={composing.line}
                                locale={locale}
                                onSubmit={(body) => {
                                  onAddComment?.({
                                    side: composing.side,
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
                        );
                      }
                    : undefined
                }
              />
            ))
          )}
        </div>
      )}
    </>
  );
}
