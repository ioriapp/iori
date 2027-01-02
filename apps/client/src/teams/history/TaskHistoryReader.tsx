import {
  memo,
  useEffect,
  useMemo,
  useImperativeHandle,
  type Ref,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Streamdown, defaultRehypePlugins, type Components } from "streamdown";
import { cn } from "cn";
import { ChevronDown, List, Paperclip, Search } from "lucide-react";
import { Button } from "../../components/ui/button.tsx";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { dialogScrollClass } from "../../components/ui/dialog.tsx";
import {
  ImageViewport,
  type ImageContent,
} from "../../reading/ImageViewport.tsx";
import { FindBar } from "../../reading/FindBar.tsx";
import { markdownRemarkPlugins } from "../../reading/markdown-plugins.ts";
import { Copy } from "./Copy.tsx";
import type {
  TaskAttachmentMeta,
  TaskMessageEvent,
  TaskContentData,
} from "@iori/protocol";
import { AsyncState } from "../../components/AsyncState.tsx";
import { formatBytes } from "../../reading/format.ts";
import { useUiTranslation } from "../../components/use-ui-translation.ts";
import {
  errorKey,
  hasMore,
  isPreviewableImage,
  readAttachmentImage,
  readThrough,
  resultOf,
  statusKey,
  type HistoryRequest,
  type Translate,
} from "./history-state.ts";
import "../../reading/reading.css";
const headingIndent: Record<string, string> = {
  H1: "pl-0",
  H2: "pl-4",
  H3: "pl-8",
  H4: "pl-12",
  H5: "pl-16",
  H6: "pl-20",
};

function showCurrentHeading(item: HTMLElement | null) {
  if (!item) return;
  // メニューの表示位置と高さが決まってから、現在の見出しを表示する。
  const frame = requestAnimationFrame(() =>
    item.scrollIntoView({ block: "nearest" }),
  );
  return () => cancelAnimationFrame(frame);
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const t = useUiTranslation();
  const code = useRef<HTMLPreElement>(null);
  return (
    <div className="mb-4 min-w-0">
      <div className="mb-1 flex justify-end">
        <Copy
          label={t("Copy code")}
          text={() => code.current?.textContent?.replace(/\n$/u, "") ?? ""}
        />
      </div>
      <pre ref={code}>{children}</pre>
    </div>
  );
}

const components = {
  pre: CodeBlock,
  code: ({ children }) => <code>{children}</code>,
  table: ({ children }) => <table>{children}</table>,
  a: ({ children }) => <span>{children}</span>,
  img: ({ alt }) => <span>{alt}</span>,
} as Components;
const attachmentComponents = {
  ...components,
  pre: ({ children }) => <pre>{children}</pre>,
} as Components;

const Markdown = memo(function Markdown({
  text,
  file,
}: {
  text: string;
  file?: TaskAttachmentMeta;
}) {
  const log =
    file &&
    file.mimeType !== "text/markdown" &&
    !/\.(md|markdown)$/iu.test(file.name);
  return (
    <div
      className="reading-markdown min-w-0 [&_p]:max-w-3xl [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap [&_pre]:whitespace-pre"
      data-iori-part="issue-markdown"
    >
      {log ? (
        <pre>{text}</pre>
      ) : (
        <Streamdown
          mode="static"
          controls={false}
          parseIncompleteMarkdown={false}
          remarkPlugins={markdownRemarkPlugins}
          rehypePlugins={[defaultRehypePlugins.sanitize!]}
          components={file ? attachmentComponents : components}
        >
          {text}
        </Streamdown>
      )}
    </div>
  );
});

function matches(root: HTMLElement, query: string) {
  const hits: Range[] = [];
  const needle = query.toLowerCase();
  if (!needle) return hits;
  const markdown = root.querySelector(".reading-markdown");
  if (!markdown) return hits;
  const walker = document.createTreeWalker(markdown, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("button")) continue;
    const value = node.textContent!.toLowerCase();
    for (
      let i = value.indexOf(needle);
      i >= 0;
      i = value.indexOf(needle, i + needle.length)
    ) {
      const range = new Range();
      range.setStart(node, i);
      range.setEnd(node, i + needle.length);
      hits.push(range);
    }
  }
  return hits;
}

function reveal(hit: Range, area: HTMLElement) {
  const bounds = hit.getBoundingClientRect();
  const horizontal = hit.startContainer.parentElement?.closest("pre,table");
  if (horizontal) {
    const box = horizontal.getBoundingClientRect();
    if (bounds.left < box.left || bounds.right > box.right)
      horizontal.scrollLeft +=
        bounds.left - box.left - horizontal.clientWidth / 3;
  }
  const viewport = area.getBoundingClientRect();
  if (bounds.top < viewport.top || bounds.bottom > viewport.bottom)
    area.scrollTop += bounds.top - viewport.top - area.clientHeight / 3;
}

export type Position = { top: number; endLine?: number };
type ReaderProps = {
  ref: Ref<{ closeFind: () => boolean }>;
  split: boolean;
  returnFile: RefObject<string | undefined>;
  /** Not set while the history of the selected delegation is loading. */
  entry?: TaskMessageEvent;
  file?: TaskAttachmentMeta;
  quote: boolean;
  openFile: (file: TaskAttachmentMeta) => void;
  positions: Map<string, Position>;
  pages: Map<string, TaskContentData>;
  connected: boolean;
  positionKey: string;
  request: HistoryRequest;
  taskId: string;
  t: Translate;
  language: string;
  legacyBody?: string;
};

export function Reader(props: ReaderProps) {
  const { entry, file, t } = props;
  if (!entry || !file || !isPreviewableImage(file))
    return <TextReader {...props} />;
  if (file.contentStatus !== "available")
    return (
      <p className="p-5 text-muted-foreground">
        {t(statusKey(file.contentStatus, true))}
      </p>
    );
  return <ImageReader {...props} entry={entry} file={file} />;
}

function ImageReader(
  props: ReaderProps & { entry: TaskMessageEvent; file: TaskAttachmentMeta },
) {
  const { file, entry, taskId, connected, request, language, t } = props;
  const { attachmentId, name } = file;
  const { eventId } = entry;
  const [tools, setTools] = useState<HTMLDivElement | null>(null);
  const [retry, setRetry] = useState(0);
  const [failure, setFailure] = useState<string>();
  const [preview, setPreview] = useState<
    | { status: "ok"; image: ImageContent }
    | { status: "unsupported" | "deleted" | "missing" }
  >();
  const loaded = useRef<typeof preview>(undefined);
  const key = JSON.stringify([taskId, eventId, attachmentId]);
  const currentKey = useRef(key);
  // The frame stays mounted; nothing of the previous image may be rendered.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setPreview(undefined);
    setFailure(undefined);
    setRetry(0);
  }
  useLayoutEffect(() => {
    currentKey.current = key;
  }, [key]);

  // Keep the image and its viewport for the lifetime of the attachment.
  useEffect(() => {
    setPreview(undefined);
    return () => {
      if (loaded.current?.status === "ok" && loaded.current.image.url)
        URL.revokeObjectURL(loaded.current.image.url);
      loaded.current = undefined;
    };
  }, [request, taskId, eventId, attachmentId, name]);

  useEffect(() => {
    if (loaded.current) return;
    if (!connected) {
      setFailure("Not connected to this Host.");
      return;
    }
    setFailure(undefined);
    const controller = new AbortController();
    const { signal } = controller;
    const isCurrent = () => !signal.aborted && currentKey.current === key;
    void readAttachmentImage(request, { taskId, eventId, attachmentId }, signal)
      .then((result) => {
        if (!isCurrent()) return;
        if (result.status === "ok") {
          const { blob } = result;
          const url = URL.createObjectURL(blob);
          loaded.current = {
            status: "ok",
            image: {
              url,
              path: name,
              mimeType: blob.type,
              sizeBytes: blob.size,
            },
          };
        } else loaded.current = result;
        setPreview(loaded.current);
      })
      .catch((error) => {
        if (isCurrent()) setFailure(errorKey(error));
      });
    return () => controller.abort();
  }, [request, taskId, eventId, attachmentId, name, key, connected, retry]);

  if (preview?.status === "unsupported") return <TextReader {...props} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AsyncState
        compact
        t={t}
        mode={preview ? "ready" : failure ? "error" : "loading"}
        errorTitle={t(failure ?? "Could not load.")}
        emptyTitle=""
        onRetry={() => setRetry((v) => v + 1)}
      >
        {preview?.status === "ok" ? (
          <>
            <div
              ref={setTools}
              className="flex flex-wrap items-center justify-end gap-1 px-4 pb-2"
            />
            <div className="flex min-h-0 flex-1 flex-col border-t border-border">
              <ImageViewport
                image={preview.image}
                locale={language}
                toolsContainer={tools}
              />
            </div>
          </>
        ) : preview ? (
          <p className="p-5 text-muted-foreground">
            {t(statusKey(preview.status, true))}
          </p>
        ) : null}
      </AsyncState>
    </div>
  );
}

function TextReader({
  ref,
  split,
  returnFile,
  entry,
  file,
  quote,
  openFile,
  positions,
  pages,
  connected,
  positionKey,
  request,
  taskId,
  t,
  language,
  legacyBody,
}: ReaderProps) {
  const label = t(
    file
      ? "Copy attachment"
      : quote
        ? "Copy quote"
        : entry?.hasQuotedSection
          ? "Copy prompt"
          : "Copy message",
  );
  const eventId = entry?.eventId ?? "";
  const attachmentId = file?.attachmentId;
  const target = useMemo(
    () => ({
      taskId,
      eventId,
      ...(attachmentId
        ? { attachmentId }
        : { section: quote ? ("quoted" as const) : ("body" as const) }),
    }),
    [taskId, eventId, attachmentId, quote],
  );
  const status = file?.contentStatus ?? entry?.contentStatus;
  const [page, setPage] = useState<TaskContentData | undefined>(() =>
    status === "available" ? pages.get(positionKey) : undefined,
  );
  const [failure, setFailure] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState("");
  const [searchFailure, setSearchFailure] = useState<string>();
  const [searchRetry, setSearchRetry] = useState(0);
  const pageRef = useRef(page);
  const load = useRef<AbortController | undefined>(undefined);
  const restore = useRef(true);
  const composing = useRef(false);
  const area = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [headings, setHeadings] = useState<HTMLElement[]>([]);
  const [section, setSection] = useState(0);
  const [find, setFind] = useState(0);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Range[]>([]);
  const [index, setIndex] = useState(0);
  const findStart = useRef(0);
  const currentKey = useRef(positionKey);
  // The toolbar and the scroll area stay mounted while the content changes.
  // Resetting during render keeps the previous text out of every frame.
  const [shownKey, setShownKey] = useState(positionKey);
  if (shownKey !== positionKey) {
    setShownKey(positionKey);
    setPage(status === "available" ? pages.get(positionKey) : undefined);
    setFailure(undefined);
    setRetry(0);
    setLoading(false);
    setSearching(false);
    setSearched("");
    setSearchFailure(undefined);
    setSearchRetry(0);
    setHeadings([]);
    setSection(0);
    setFind(0);
    setQuery("");
    setHits([]);
    setIndex(0);
  }
  // Runs before the other effects, so that they only see the new content.
  useLayoutEffect(() => {
    currentKey.current = positionKey;
    pageRef.current = page;
    restore.current = true;
    composing.current = false;
    findStart.current = 0;
    area.current!.scrollTop = 0;
  }, [positionKey]);
  const text = page?.text;
  function isCurrent(signal: AbortSignal) {
    return !signal.aborted && currentKey.current === positionKey;
  }
  function display(result: TaskContentData) {
    if (result.status === "ok") pages.set(positionKey, result);
    else pages.delete(positionKey);
    pageRef.current = result;
    setPage(result);
  }
  useEffect(() => {
    if (!status) return;
    const controller = new AbortController();
    load.current = controller;
    setFailure(undefined);
    setLoading(false);
    if (status !== "available") display({ status });
    else if (file?.isText === false) display({ status: "binary" });
    else if (legacyBody !== undefined)
      display({ status: "ok", text: legacyBody });
    else if (connected && !pages.has(positionKey)) {
      setLoading(true);
      void readThrough(
        request,
        target,
        controller.signal,
        undefined,
        pageRef.current?.endLine ?? positions.get(positionKey)?.endLine,
      )
        .then((result) => {
          if (isCurrent(controller.signal)) display(result);
        })
        .catch((error) => {
          if (isCurrent(controller.signal)) {
            pageRef.current = undefined;
            setPage(undefined);
            setFailure(errorKey(error));
          }
        })
        .finally(() => {
          if (isCurrent(controller.signal)) setLoading(false);
        });
    }
    return () => load.current?.abort();
  }, [
    request,
    target,
    status,
    file?.isText,
    legacyBody,
    retry,
    connected,
    pages,
    positions,
    positionKey,
  ]);
  async function more() {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setFailure(undefined);
    try {
      const next = await readThrough(request, target, controller.signal, page);
      if (isCurrent(controller.signal)) display(next);
    } catch (error) {
      if (isCurrent(controller.signal)) setFailure(errorKey(error));
    } finally {
      if (isCurrent(controller.signal)) setLoading(false);
    }
  }
  async function fullText() {
    const result = await readThrough(
      request,
      target,
      new AbortController().signal,
      page,
      Infinity,
    );
    if (result.status !== "ok" || result.truncated) throw new Error();
    return result.text ?? "";
  }

  function jump(index: number) {
    const box = area.current!;
    box.scrollTop +=
      headings[index]!.getBoundingClientRect().top -
      box.getBoundingClientRect().top -
      16;
    track(box, headings);
  }

  function track(box: HTMLElement, items: HTMLElement[]) {
    // Saved while this content is on screen: once the next content is
    // rendered, scrollTop is already clamped to its height.
    if (page)
      positions.set(positionKey, { top: box.scrollTop, endLine: page.endLine });
    if (
      items.length &&
      box.scrollTop > 0 &&
      box.scrollTop + box.clientHeight >= box.scrollHeight - 8
    ) {
      setSection(items.length - 1);
      return;
    }
    const top = box.getBoundingClientRect().top;
    const next = items.findIndex(
      (el) => el.getBoundingClientRect().top > top + 24,
    );
    setSection(Math.max(0, (next < 0 ? items.length : next) - 1));
  }

  useLayoutEffect(() => {
    const box = area.current!;
    const items = Array.from(
      content.current!.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"),
    );
    setHeadings(items);
    if (page && restore.current) {
      box.scrollTop = positions.get(positionKey)?.top ?? 0;
      restore.current = false;
    }
    track(box, items);
  }, [page, positionKey, positions]);

  function openFind() {
    findStart.current = area.current!.scrollTop;
    setFind((value) => value + 1);
  }

  function closeFind() {
    if (!find) return false;
    setFind(0);
    setQuery("");
    setSearched("");
    setSearchFailure(undefined);
    setHits([]);
    area.current?.focus({ preventScroll: true });
    return true;
  }
  useImperativeHandle(ref, () => ({ closeFind }));

  useLayoutEffect(() => {
    if (!text || loading) return;
    function shortcut(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        openFind();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [text, loading]);

  useLayoutEffect(() => {
    const current = hits[index];
    if (current) reveal(current, area.current!);
    if (!("highlights" in CSS)) return;
    if (current) {
      const all = new Highlight();
      for (const hit of hits) all.add(hit);
      CSS.highlights.set("iori-find", all);
      CSS.highlights.set("iori-find-current", new Highlight(current));
    }
    return () => {
      CSS.highlights.delete("iori-find");
      CSS.highlights.delete("iori-find-current");
    };
  }, [hits, index]);

  useEffect(() => {
    setSearchFailure(undefined);
    setSearched("");
    if (
      !query ||
      !connected ||
      legacyBody !== undefined ||
      status !== "available"
    ) {
      setSearching(false);
      setSearched(query);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setSearching(true);
    async function search() {
      const result = resultOf(
        await request("teams.task.search", { ...target, query }, signal),
      );
      if (!isCurrent(signal)) return;
      if (result.status !== "ok") {
        display({ status: result.status });
        return;
      }
      const through = result.truncated ? Infinity : result.matches.at(-1)?.line;
      const current = pageRef.current;
      if (
        through &&
        current &&
        hasMore(current) &&
        through > current.endLine!
      ) {
        const next = await readThrough(
          request,
          target,
          signal,
          current,
          through,
        );
        if (!isCurrent(signal)) return;
        display(next);
      }
      setSearched(query);
    }
    void search()
      .catch((error) => {
        if (isCurrent(signal)) setSearchFailure(errorKey(error));
      })
      .finally(() => {
        if (isCurrent(signal)) setSearching(false);
      });
    return () => controller.abort();
  }, [
    target,
    query,
    legacyBody,
    request,
    searchRetry,
    status,
    connected,
    pages,
  ]);
  useLayoutEffect(() => {
    const box = area.current!;
    const start =
      box.getBoundingClientRect().top + findStart.current - box.scrollTop;
    const nextHits = matches(content.current!, searched);
    setHits(nextHits);
    setIndex(
      Math.max(
        0,
        nextHits.findIndex((hit) => hit.getBoundingClientRect().top >= start),
      ),
    );
  }, [text, searched]);
  const attachments = !file && !!entry?.attachments.length && (
    <div
      key={entry.eventId}
      className={cn(
        "flex w-full min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border-subtle px-4 py-2 text-xs mobile:px-3 desktop:max-h-[25dvh] desktop:overflow-y-auto",
        split && "bg-muted/40",
      )}
    >
      <span className="text-muted-foreground mobile:sr-only">
        {t("Attachments")}
      </span>
      {entry.attachments.map((f) =>
        f.contentStatus === "available" ? (
          <Button
            variant="outline"
            title={f.name}
            className="max-w-full gap-2 mobile:w-full mobile:justify-start"
            ref={(button) => {
              if (button && returnFile.current === f.attachmentId) {
                button.focus({ preventScroll: true });
                returnFile.current = undefined;
              }
            }}
            key={f.attachmentId}
            onClick={() => openFile(f)}
          >
            <Paperclip />
            <span className="truncate">{f.title || f.name}</span>
            <span className="shrink-0 text-2xs tabular-nums text-muted-foreground mobile:ml-auto">
              {f.lineCount !== undefined &&
                t("{count} lines").replace("{count}", String(f.lineCount)) +
                  " · "}
              {formatBytes(f.byteLength, language)}
            </span>
          </Button>
        ) : (
          <span
            key={f.attachmentId}
            title={f.name}
            className="wrap-anywhere text-muted-foreground"
          >
            {f.title || f.name} · {t(statusKey(f.contentStatus, true))}
          </span>
        ),
      )}
    </div>
  );

  return (
    <>
      <div
        onCompositionStartCapture={() => {
          composing.current = true;
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
        }}
        onBlurCapture={() => {
          composing.current = false;
        }}
        onKeyDownCapture={(event) => {
          if (
            (event.key === "Escape" || event.key === "Enter") &&
            (composing.current ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229)
          )
            event.stopPropagation();
        }}
        className="flex h-10 shrink-0 items-center justify-end gap-1 px-4 mobile:h-14 mobile:px-3 pointer-coarse:h-14 [&>[role=search]]:static [&>[role=search]]:max-w-full [&_input]:flex-1!"
      >
        {!find ? (
          <>
            {headings.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="xs"
                    aria-label={t("Headings")}
                    className="min-w-0 max-w-80 shrink"
                  >
                    <List />
                    <span className="truncate">
                      {headings[section]?.textContent}
                    </span>
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuRadioGroup value={String(section)}>
                    {headings.map((heading, i) => (
                      <DropdownMenuRadioItem
                        key={i}
                        ref={i === section ? showCurrentHeading : undefined}
                        className="mobile:min-h-touch pointer-coarse:min-h-touch"
                        value={String(i)}
                        onSelect={() => jump(i)}
                      >
                        <span
                          className={
                            "max-w-sm wrap-anywhere " +
                            headingIndent[heading.tagName]
                          }
                        >
                          {heading.textContent}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              variant="ghost"
              className="ml-auto"
              size="xs"
              onClick={openFind}
              disabled={!text || loading}
            >
              <Search />
              {t("Search")}
            </Button>
            <Copy
              resetKey={positionKey}
              label={label}
              text={page && hasMore(page) ? fullText : (text ?? "")}
              disabled={
                !text ||
                loading ||
                page?.truncated ||
                (!connected && page && hasMore(page))
              }
            />
          </>
        ) : (
          <FindBar
            query={query}
            locale={language}
            focusKey={find}
            status={
              searching
                ? t("Loading")
                : query
                  ? (hits.length ? index + 1 : 0) + " / " + hits.length
                  : undefined
            }
            onQuery={setQuery}
            onNext={() => hits.length && setIndex((index + 1) % hits.length)}
            onPrevious={() =>
              hits.length && setIndex((index + hits.length - 1) % hits.length)
            }
            onClose={closeFind}
          />
        )}
      </div>
      {searchFailure && (
        <div role="alert" className="flex items-center gap-2 px-4 text-xs">
          {t(searchFailure)}
          <Button
            size="xs"
            variant="outline"
            onClick={() => setSearchRetry((v) => v + 1)}
          >
            {t("Retry")}
          </Button>
        </div>
      )}
      {split && attachments}
      <div
        ref={area}
        tabIndex={0}
        onScroll={(e) => track(e.currentTarget, headings)}
        className={cn(
          dialogScrollClass,
          "flex min-h-0 flex-1 flex-col border-t border-border outline-none",
          !split && attachments && "bg-muted/40",
        )}
      >
        {!split && attachments}
        <div
          ref={content}
          className="flex-auto bg-background p-5 pb-12 mobile:px-4"
        >
          <AsyncState
            compact
            t={t}
            mode={
              page || (entry && !connected)
                ? "ready"
                : failure
                  ? "error"
                  : "loading"
            }
            errorTitle={t(failure ?? "Could not load.")}
            emptyTitle=""
            onRetry={() => setRetry((v) => v + 1)}
          >
            {page?.status === "binary" && file ? (
              <div className="space-y-2 wrap-anywhere">
                <p>
                  {file.name} · {formatBytes(file.byteLength, language)} ·{" "}
                  {t("Binary file")}
                </p>
                <p className="text-muted-foreground">
                  {t("This attachment cannot be displayed as text.")}
                </p>
              </div>
            ) : page && page.status !== "ok" ? (
              <p className="text-muted-foreground">
                {t(statusKey(page.status, !!file))}
              </p>
            ) : (
              <>
                {text && <Markdown key={positionKey} text={text} file={file} />}
                {page?.truncated && (
                  <p className="text-muted-foreground">
                    {t("Some long lines were truncated.")}
                  </p>
                )}
                {page && hasMore(page) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {failure && <span role="alert">{t(failure)}</span>}
                    <Button
                      pending={loading}
                      disabled={searching || !connected}
                      variant="outline"
                      onClick={() => void more()}
                    >
                      {t(failure ? "Retry" : "Load more lines")}
                    </Button>
                  </div>
                )}
              </>
            )}
          </AsyncState>
        </div>
      </div>
    </>
  );
}
