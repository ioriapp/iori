import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  CollapsibleChevron,
} from "../components/ui/collapsible.tsx";
import { ItemButton } from "../components/ui/item-button.tsx";
import { translator } from "../i18n.ts";
import { useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import type { GitCommitFile, ReadResultByMethod } from "@iori/protocol";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { VirtualRows } from "../reading/VirtualRows.tsx";
import { PathMenu } from "../reading/PathMenu.tsx";
import { writePathDrag } from "../path-drag.ts";
import { FileCode2 } from "lucide-react";
import {
  MultiDiffStream,
  LineCounts,
  readGitPages,
  type StreamOptions,
  type DiffItem,
} from "./MultiDiffStream.tsx";
import { commitFileTargetKey } from "./diff-review.ts";
import type { DiffCommand } from "./DiffViewer.tsx";
import {
  ReadConnectionLost,
  isAbort,
  readErrorCopy,
} from "../reading/transport.ts";
import { formatDate } from "../reading/format.ts";
import { LIST_ROW_PROBE_CLASS, useRowHeight } from "../reading/rowHeight.ts";
import { ChangeIcon, kindName, parentDirectory } from "./changes.tsx";
import { FileName } from "../reading/PathEllipsis.tsx";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingEmpty, ReadingLoading } from "../reading/ReadingStates.tsx";

type Commit = ReadResultByMethod["git.commit"];

/** A commit's full message, author, parents and changed files. */
export function CommitDetail({
  stream,
  repositoryRoot,
  hash,
  parent,
  onParent,
  initialFile,
  filesClosed,
  onFilesClosed,
  detailHeight,
  onDetailHeight,
}: {
  stream: StreamOptions;
  repositoryRoot: string;
  hash: string;
  parent?: string;
  onParent: (parent: string) => void;
  initialFile?: GitCommitFile;
  filesClosed: boolean;
  onFilesClosed: (closed: boolean) => void;
  detailHeight?: number;
  onDetailHeight: (height?: number) => void;
}) {
  const { transport, root, hostKey, locale, refreshKey, onOpenFile } = stream;
  const ja = locale.startsWith("ja");
  const t = translator(locale);
  const [commit, setCommit] = useState<Commit>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [dragHeight, setDragHeight] = useState<number>();
  const [loaded, setLoaded] = useState<{
    hash: string;
    parent?: string;
    files: GitCommitFile[];
  }>();
  const [filesError, setFilesError] = useState<unknown>();
  const [jump, setJump] = useState<DiffCommand>();
  const detailRef = useRef<HTMLDivElement>(null);
  const stopResize = useRef<() => void>(undefined);

  // The elements stay while another commit is read; its state starts over.
  const framesShown = useRef(false);
  const [keepFrames, setKeepFrames] = useState(false);
  const [shownHash, setShownHash] = useState(hash);
  if (shownHash !== hash) {
    setShownHash(hash);
    setKeepFrames(framesShown.current);
    setCommit(undefined);
    setError(undefined);
    setRetry(0);
    setDragHeight(undefined);
  }
  const merge = (commit?.parents.length ?? 0) > 1;
  // Another base than the commit's own parent shows a range of commits.
  const compared =
    merge || (commit && parent !== commit.parents[0]) ? parent : undefined;
  const ready = commit && (!merge || compared);
  const streamKey = JSON.stringify([hash, compared ?? ""]);
  const [shownStream, setShownStream] = useState(streamKey);
  if (shownStream !== streamKey) {
    setShownStream(streamKey);
    setLoaded(undefined);
    setFilesError(undefined);
    setJump(undefined);
  }
  // A read can settle before the effect of the previous commit is cleaned up.
  const current = useRef({ hash, streamKey });
  current.current = { hash, streamKey };
  const frames = commit ? Boolean(ready) : keepFrames && !error;
  useLayoutEffect(() => {
    framesShown.current = frames;
  }, [frames]);
  useLayoutEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
    return () => stopResize.current?.();
  }, [hash]);
  const activeHeight = dragHeight ?? detailHeight;
  useEffect(() => {
    const controller = new AbortController();
    const stale = () =>
      controller.signal.aborted || current.current.hash !== hash;
    // Keep the last body during a reconnect/read retry of the same commit
    // rather than blanking it and resetting the file list.
    void (async () => {
      const value = await transport.request(
        "git.commit",
        { root, hash },
        controller.signal,
      );
      let message = value.message;
      let next = value.messageNextOffset;
      while (next !== undefined) {
        const more = await transport.request(
          "git.commitMessage",
          { root, hash, offset: next },
          controller.signal,
        );
        message += more.text;
        next = more.nextOffset;
      }
      if (stale()) return;
      setCommit({ ...value, message });
      setError(undefined);
    })().catch((cause: unknown) => {
      if (stale() || isAbort(cause) || cause instanceof ReadConnectionLost)
        return;
      setError(readErrorCopy(cause, locale));
    });
    return () => controller.abort();
  }, [transport, root, hash, retry, refreshKey]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const stale = () =>
      controller.signal.aborted || current.current.streamKey !== streamKey;
    setFilesError(undefined);
    void readGitPages(async (start) => {
      const result = await transport.request(
        "git.commitFiles",
        { root, hash, parent: compared, start, count: 512 },
        controller.signal,
      );
      return { items: result.files, total: result.total };
    }, controller.signal)
      .then((files) => {
        if (!stale()) setLoaded({ hash, parent: compared, files });
      })
      .catch((error) => {
        if (!stale() && !(error instanceof ReadConnectionLost))
          setFilesError(error);
      });
    return () => controller.abort();
  }, [ready, transport, root, hash, compared, refreshKey, retry]);
  const files =
    loaded?.hash === hash && loaded.parent === compared
      ? loaded.files
      : undefined;
  const from = compared ?? commit?.parents[0];
  const items = useMemo<DiffItem[]>(
    () =>
      files?.map((file) => ({
        file,
        targetKey: commitFileTargetKey(hash, from, file),
        source: {
          kind: "commit",
          hash,
          parent: compared,
          path: file.path,
          oldPath: file.oldPath,
        },
        comparison: (from?.slice(0, 7) ?? "∅") + " → " + hash.slice(0, 7),
      })) ?? [],
    [files, hash, from, compared],
  );
  useEffect(() => {
    if (!initialFile || stream.position.activeTargetKey || !files) return;
    setJump({
      targetKey: commitFileTargetKey(hash, from, initialFile),
      id: Date.now(),
    });
  }, [files, initialFile]);
  const [subject, ...body] = (commit?.message ?? "").split("\n");
  const row = useRowHeight();

  const overview = (
    <>
      <div
        ref={row.probe}
        className={LIST_ROW_PROBE_CLASS}
        aria-hidden="true"
      />
      <div
        className="flex min-h-9 min-w-0 flex-none items-center gap-1.5 border-b border-border px-1.5"
        data-iori-part="commit-header"
      >
        <code
          className="shrink-0 font-mono text-xs text-muted-foreground"
          title={hash}
        >
          {hash.slice(0, 10)}
        </code>
        <span className="min-w-0 whitespace-pre-wrap px-1 text-xs font-semibold text-foreground wrap-anywhere">
          {subject}
        </span>
      </div>
      {error && (
        <ReadingError
          centered={!commit}
          retryLabel={t("Retry")}
          onRetry={() => setRetry((value) => value + 1)}
        >
          {error}
        </ReadingError>
      )}
      {(commit || !error) && (
        <div
          ref={detailRef}
          className={
            activeHeight === undefined
              ? "max-h-[45vh] flex-none overflow-auto px-3 py-2.5"
              : "max-h-[75vh] flex-none overflow-auto px-3 py-2.5"
          }
          style={
            activeHeight !== undefined
              ? { height: `${activeHeight}px` }
              : undefined
          }
          data-iori-part="commit-detail"
        >
          {commit ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{commit.author}</span>
                <time>{formatDate(commit.authorTimeMs, locale)}</time>
              </div>
              {body.join("\n").trim() && (
                <pre
                  className="my-2 font-sans text-xs leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere"
                  data-iori-part="commit-message"
                >
                  {body.join("\n").trim()}
                </pre>
              )}
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground [&_code]:font-mono">
                {commit.parents.length === 0 && (
                  <span>{t("Root commit (no parent)")}</span>
                )}
                {commit.parents.length === 1 && (
                  <span>
                    {t("Parent")} <code>{commit.parents[0]!.slice(0, 10)}</code>
                  </span>
                )}
                {compared && !commit.parents.includes(compared) && (
                  <code data-iori-part="commit-range">
                    {compared.slice(0, 10)} → {hash.slice(0, 10)}
                  </code>
                )}
                {merge && (
                  <>
                    <span>{t("Compare with parent")}</span>
                    <Select value={parent ?? ""} onValueChange={onParent}>
                      <SelectTrigger
                        aria-label={t("Parent to compare")}
                        data-iori-action="git-parent-select"
                      >
                        <SelectValue placeholder={t("Choose a parent")} />
                      </SelectTrigger>
                      <SelectContent>
                        {commit.parents.map((value, index) => (
                          <SelectItem key={value} value={value}>
                            {t("Parent {value1}").replace("{value1}", () =>
                              String(index + 1),
                            )}{" "}
                            · {value.slice(0, 10)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                )}
              </div>
            </>
          ) : (
            <ReadingLoading label={t("Loading")} rows={5} className="p-0" />
          )}
        </div>
      )}
      {commit && !ready && (
        <div className="h-px flex-none bg-border" aria-hidden="true" />
      )}
      {frames && (
        <div
          role="separator"
          aria-orientation="horizontal"
          tabIndex={0}
          aria-label={t("Commit details height")}
          aria-valuenow={
            activeHeight !== undefined ? Math.round(activeHeight) : undefined
          }
          data-iori-action="git-commit-detail-resize"
          className="relative h-px flex-none cursor-row-resize touch-none bg-border transition-colors before:absolute before:inset-x-0 before:-inset-y-[3px] before:z-2 before:content-[''] hover:bg-primary/50 focus-visible:outline-2 focus-visible:outline-ring [@media(pointer:coarse)]:before:-inset-y-2"
          onDoubleClick={() => {
            setDragHeight(undefined);
            onDetailHeight?.(undefined);
          }}
          onPointerDown={(event) => {
            const box = detailRef.current;
            if (!box) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            const startY = event.clientY;
            const startHeight = box.getBoundingClientRect().height;
            const parentHeight =
              box.parentElement?.getBoundingClientRect().height ??
              window.innerHeight;
            const maxHeight = Math.max(120, Math.round(parentHeight * 0.75));
            let latest = startHeight;
            const clamp = (value: number) =>
              Math.round(Math.min(maxHeight, Math.max(56, value)));
            const move = (moved: PointerEvent) => {
              latest = clamp(startHeight + (moved.clientY - startY));
              setDragHeight(latest);
            };
            const stop = () => {
              window.removeEventListener("pointermove", move);
              window.removeEventListener("pointerup", up);
              window.removeEventListener("pointercancel", up);
              stopResize.current = undefined;
            };
            const up = () => {
              stop();
              setDragHeight(undefined);
              onDetailHeight?.(latest);
            };
            stopResize.current?.();
            stopResize.current = stop;
            window.addEventListener("pointermove", move);
            window.addEventListener("pointerup", up);
            window.addEventListener("pointercancel", up);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            const box = detailRef.current;
            const current =
              activeHeight ?? box?.getBoundingClientRect().height ?? 160;
            const parentHeight =
              box?.parentElement?.getBoundingClientRect().height ??
              window.innerHeight;
            const maxHeight = Math.max(120, Math.round(parentHeight * 0.75));
            const next = Math.round(
              Math.min(
                maxHeight,
                Math.max(56, current + (event.key === "ArrowUp" ? -24 : 24)),
              ),
            );
            onDetailHeight?.(next);
          }}
        />
      )}
      {commit && merge && !compared && (
        <ReadingEmpty title={t("Choose a parent to see the changes.")} />
      )}
      {frames && (
        <Collapsible
          open={!filesClosed}
          onOpenChange={(open) => onFilesClosed(!open)}
          className="flex flex-none flex-col"
        >
          <CollapsibleTrigger asChild>
            <ItemButton
              kind="row"
              data-iori-action="git-commit-files-toggle"
              className="git-section-heading h-7 flex-none items-center gap-1.5 border-b border-border-subtle px-2.5 text-xs font-semibold text-muted-foreground [@media(pointer:coarse)]:h-10"
              data-static="true"
            >
              <CollapsibleChevron open={!filesClosed} />
              <span>{t("Changed files")}</span>
              {files !== undefined && (
                <span className="git-count ml-auto rounded-full bg-muted px-1.5 text-2xs font-medium text-muted-foreground tabular-nums">
                  {files.length}
                </span>
              )}
            </ItemButton>
          </CollapsibleTrigger>
          {Boolean(filesError) && (
            <ReadingError
              retryLabel={t("Retry")}
              onRetry={() => setRetry((value) => value + 1)}
            >
              {readErrorCopy(filesError, locale)}
            </ReadingError>
          )}
          {files && (
            <CollapsibleContent inert={filesClosed} className="overflow-hidden">
              <div
                className="flex max-h-[30vh] flex-col"
                style={{ height: files.length * row.height + 4 }}
              >
                <VirtualRows
                  count={files.length}
                  rowHeight={row.height}
                  dataId="git-commit-files"
                  className="py-0.5 [&_.reading-virtual-row]:w-full"
                  label={t("Files in the commit")}

                  renderRow={(index) => {
                    const file = files[index];
                    if (!file)
                      return <div className="h-full" data-loading="true" />;
                    const name = file.path.slice(
                      file.path.lastIndexOf("/") + 1,
                    );
                    return (
                      <PathMenu
                        path={file.absolutePath}
                        relativePath={file.path}
                        locale={locale}
                        actions={
                          onOpenFile &&
                          file.kind !== "deleted" &&
                          !stream.missingPaths.has(file.path)
                            ? [
                                {
                                  label: t("Open in Files"),
                                  icon: <FileCode2 />,
                                  action: "git-open-in-files",
                                  run: () => onOpenFile(file),
                                },
                              ]
                            : []
                        }
                      >
                        <ItemButton
                          kind="row"
                          className="h-full w-full items-center gap-1.5 pr-2.5 pl-5 text-xs whitespace-nowrap text-foreground [@media(hover:hover)]:hover:bg-muted/70"
                          data-iori-action="git-commit-file-select"
                          data-path={file.path}
                          title={`${file.oldPath ? `${file.oldPath} → ` : ""}${file.path} · ${kindName(file.kind, ja)}`}
                          draggable
                          onDragStart={(event) =>
                            writePathDrag(event.dataTransfer, {
                              hostKey,
                              root: repositoryRoot,
                              path: file.path,
                              absolutePath: file.absolutePath,
                            })
                          }
                          onClick={() =>
                            setJump({
                              targetKey: items[index].targetKey,
                              id: Date.now(),
                            })
                          }
                        >
                          <ChangeIcon kind={file.kind} ja={ja} />
                          <FileName
                            name={name}
                            parent={parentDirectory(file.path)}
                          />
                          <LineCounts file={file} />
                        </ItemButton>
                      </PathMenu>
                    );
                  }}
                />
              </div>
            </CollapsibleContent>
          )}
        </Collapsible>
      )}
    </>
  );
  return (
    <MultiDiffStream
      {...stream}
      streamKey={streamKey}
      items={items}
      overview={overview}
      jump={jump}
    />
  );
}
