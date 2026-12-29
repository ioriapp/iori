import { translator } from "../i18n.ts";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Streamdown, defaultRehypePlugins, type Components } from "streamdown";
import { ClipboardCopy } from "lucide-react";
import GithubSlugger from "github-slugger";
import type { LineJump, OpenFile } from "../workspace-panel.tsx";
import type { FileInfo } from "@iori/protocol";
import { native } from "../native.ts";
import { FindBar } from "../reading/FindBar.tsx";
import { PathMenu, type MenuAction } from "../reading/PathMenu.tsx";
import {
  ReadConnectionLost,
  isAbort,
  readErrorCopy,
  type ReadingTransport,
} from "../reading/transport.ts";
import { InlineImage } from "./ImageSurface.tsx";
import { markdownRemarkPluginsForTheme } from "../reading/markdown-plugins.ts";
import {
  resolveStandaloneTarget,
  standaloneRehypePlugins,
} from "../reading/markdown-local-path.ts";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingLoading } from "../reading/ReadingStates.tsx";
import "../reading/reading.css";
import { readFileChunks } from "./read-file-chunks.ts";
import { matchMarkdownLines } from "./markdown-line-match.ts";
import { useConnectionRetry } from "../reading/useConnectionRetry.ts";

const RefreshContext = createContext(0);
const imageSizes = new Map<string, { width: number; height: number }>();

/** Relative Markdown targets stay in the open folder and pass through the Host path boundary. */
export function markdownPath(base: string, target: string): string | undefined {
  if (
    /^[a-z][a-z\d+.-]*:/iu.test(target) ||
    target.startsWith("//") ||
    target.startsWith("/")
  )
    return undefined;
  const parts = base.split("/");
  parts.pop();
  let decoded: string;
  try {
    decoded = decodeURIComponent(target.split(/[?#]/u)[0]!);
  } catch {
    return undefined;
  }
  for (const part of decoded.split("/")) {
    if (part === "..") {
      if (!parts.length) return undefined;
      parts.pop();
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/");
}

type HastNode = {
  type?: string;
  value?: string;
  children?: HastNode[];
  position?: { start: { line: number }; end: { line: number } };
};
const lineAttributes = (node?: HastNode) => ({
  "data-iori-markdown-line": node?.position?.start.line,
  "data-iori-markdown-end-line": node?.position?.end.line,
});
const blockSelector = "[data-iori-markdown-line]";
function matchingBlocks(elements: HTMLElement[], jump: LineJump) {
  const indices = new Map<Element, number>();
  const blocks = elements.map((element, index) => {
    indices.set(element, index);
    const parent = element.parentElement?.closest(blockSelector);
    return {
      index,
      startLine: Number(element.dataset.ioriMarkdownLine),
      endLine: Number(element.dataset.ioriMarkdownEndLine),
      parentIndex: parent ? indices.get(parent) : undefined,
    };
  });
  return matchMarkdownLines(blocks, jump).map((index) => elements[index]!);
}

const textOf = (node: HastNode | undefined): string =>
  node?.type === "text"
    ? (node.value ?? "")
    : (node?.children ?? []).map(textOf).join("");

function useDocumentTheme(): "dark" | "light" {
  const read = () =>
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
      ? "dark"
      : "light";
  const [theme, setTheme] = useState<"dark" | "light">(read);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => setTheme(read());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function LocalImage({
  hostKey,
  onReveal,
  transport,
  root,
  path,
  alt,
  width,
  locale,
  standalone,
}: {
  hostKey?: string;
  onReveal: (slot: HTMLElement, reveal: () => void) => void;
  standalone?: boolean;
  transport: ReadingTransport;
  root: string;
  path: string;
  alt?: string;
  width?: number | string;
  locale: string;
}) {
  const refresh = useContext(RefreshContext);
  const cacheKey = hostKey && JSON.stringify([hostKey, root, path]);
  const [size] = useState(() =>
    cacheKey ? imageSizes.get(cacheKey) : undefined,
  );
  const [loaded, setLoaded] = useState(false);
  const [info, setInfo] = useState<FileInfo | null>();
  const [imageRoot, setImageRoot] = useState(root);
  const { attempt, begin } = useConnectionRetry(refresh);
  useEffect(() => {
    const controller = new AbortController();
    const lost = begin();
    void (async () => {
      const target = standalone
        ? (
            await transport.request(
              "files.resolve",
              { root, paths: [path] },
              controller.signal,
            )
          ).results[0]
        : { root, path, found: true, kind: "file" as const };
      if (!target?.found || target.kind === "directory") {
        setInfo(null);
        return;
      }
      const info = await transport.request(
        "files.info",
        { root: target.root, path: target.path },
        controller.signal,
      );
      setImageRoot(target.root);
      setInfo(info);
    })().catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      if (cause instanceof ReadConnectionLost) lost();
      else setInfo((current) => current ?? null);
    });
    return () => controller.abort();
  }, [transport, root, path, standalone, attempt, begin]);
  if (info !== undefined && info?.kind !== "image")
    return <span className="text-xs text-muted-foreground">{alt}</span>;
  return (
    <span
      className={
        loaded
          ? "contents"
          : width
            ? "mr-2 mb-2 inline-block max-w-full align-top [&>img]:hidden"
            : "block max-w-full [&>img]:hidden"
      }
      style={
        !loaded
          ? {
              width: Number(width) || size?.width,
              aspectRatio: size ? `${size.width} / ${size.height}` : undefined,
              minHeight: size ? undefined : "1lh",
            }
          : undefined
      }
      onLoadCapture={(event) => {
        const image = event.target;
        if (!(image instanceof HTMLImageElement)) return;
        if (cacheKey && image.naturalWidth && image.naturalHeight)
          imageSizes.set(cacheKey, {
            width: image.naturalWidth,
            height: image.naturalHeight,
          });
        if (!loaded) onReveal(event.currentTarget, () => setLoaded(true));
      }}
      onErrorCapture={() => setLoaded(true)}
    >
      {info ? (
        <InlineImage
          transport={transport}
          root={imageRoot}
          info={info}
          alt={alt}
          width={width}
          locale={locale}
          refresh={refresh}
        />
      ) : (
        <span className="text-xs text-muted-foreground">{alt}</span>
      )}
    </span>
  );
}

function findRanges(container: HTMLElement, query: string): Range[] {
  const ranges: Range[] = [];
  const needle = query.toLowerCase();
  if (!needle) return ranges;
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node as Text).data.toLowerCase();
    for (
      let at = text.indexOf(needle);
      at >= 0;
      at = text.indexOf(needle, at + needle.length)
    ) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

function paint(name: string, ranges: Range[]) {
  if (!("highlights" in CSS)) return;
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
  else CSS.highlights.delete(name);
}

export type MarkdownPosition = { line: number; query: string; match?: number };

/**
 * A Markdown document drawn whole. Raw HTML is shown as text, links open only
 * on an explicit click, and remote images are never fetched.
 */
export function MarkdownSurface({
  hostKey,
  transport,
  root,
  info,
  position,
  onPosition,
  onOpen,
  standalone,
  onOpenFile,
  locale,
  findRequest = 0,
  jumpRequest,
  onClearJump,
  extraActions,
  refresh,
}: {
  hostKey?: string;
  transport: ReadingTransport;
  root: string;
  info: FileInfo;
  position: MarkdownPosition;
  onPosition: (value: MarkdownPosition) => void;
  onOpen: (path: string) => void;
  standalone?: boolean;
  onOpenFile?: (file: OpenFile, standalone?: boolean) => void;
  locale: string;
  findRequest?: number;
  jumpRequest?: LineJump;
  onClearJump?: () => void;
  extraActions?: MenuAction[];
  refresh: number;
}) {
  const t = translator(locale);
  const [text, setText] = useState<string>();
  const [error, setError] = useState<string>();
  const [failedLink, setFailedLink] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [findOpen, setFindOpen] = useState(Boolean(position.query));
  const [findFocus, setFindFocus] = useState(0);
  const [status, setStatus] = useState<string>();
  const [editorLine, setEditorLine] = useState<number>();
  const [selectedText, setSelectedText] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const latest = useRef(position);
  latest.current = position;
  const restored = useRef(false);
  const scrolledJump = useRef<number>(undefined);
  const jumpTop = useRef<number>(undefined);
  const { attempt, begin } = useConnectionRetry(refresh);

  useEffect(() => {
    const controller = new AbortController();
    const lost = begin();
    void (async () => {
      const parts = await readFileChunks(
        transport,
        root,
        info.path,
        controller.signal,
      );
      const value = new TextDecoder().decode(
        await new Blob(parts).arrayBuffer(),
      );
      if (controller.signal.aborted) return;
      // The previous version stays on screen until this one is read.
      setText(value);
      setError(undefined);
    })().catch((cause: unknown) => {
      if (controller.signal.aborted || isAbort(cause)) return;
      if (cause instanceof ReadConnectionLost) return lost();
      setError(readErrorCopy(cause, locale));
    });
    return () => controller.abort();
  }, [transport, root, info.path, info.revision, retry, attempt, begin]);

  useEffect(() => {
    if (!findRequest) return;
    setFindOpen(true);
    setFindFocus((value) => value + 1);
  }, [findRequest]);

  // Blocks carry their source line so the reading position survives a switch to source.
  const cachedBlocks = useRef<HTMLElement[]>(undefined);
  const blocks = () =>
    (cachedBlocks.current ??= [
      ...(content.current?.querySelectorAll<HTMLElement>(blockSelector) ?? []),
    ]);
  const scrollToBlock = (target: HTMLElement) => {
    const box = scroller.current;
    if (!box) return;
    // Keep the document padding above the first block when reopening at the top.
    box.scrollTop =
      target === blocks()[0] ? 0 : target.offsetTop - box.offsetTop;
  };
  useEffect(() => {
    if (text === undefined || restored.current) return;
    restored.current = true;
    const target = blocks().find(
      (node) => Number(node.dataset.ioriMarkdownLine) >= latest.current.line,
    );
    if (target) scrollToBlock(target);
  }, [text]);

  // The first block in view is found by binary search, so this stays cheap per scroll event.
  const onScroll = () => {
    const box = scroller.current;
    // A hidden view resets its scroll position; that is not the reader moving.
    if (!box || box.clientHeight === 0) return;
    // Keep the linked source line while the viewport includes context above it.
    if (box.scrollTop === jumpTop.current) return;
    jumpTop.current = undefined;
    const top = box.getBoundingClientRect().top;
    const list = blocks();
    let low = 0;
    let high = list.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (list[middle]!.getBoundingClientRect().bottom <= top) low = middle + 1;
      else high = middle;
    }
    const line = Number(list[low]?.dataset.ioriMarkdownLine ?? 1);
    if (line !== latest.current.line) onPosition({ ...latest.current, line });
  };

  const ranges = useRef<Range[]>([]);
  useEffect(() => {
    if (!content.current) return;
    ranges.current = findOpen
      ? findRanges(content.current, position.query)
      : [];
    paint("iori-find", ranges.current);
    const current =
      position.match === undefined ? undefined : ranges.current[position.match];
    paint("iori-find-current", current ? [current] : []);
    return () => {
      paint("iori-find", []);
      paint("iori-find-current", []);
    };
  }, [text, position.query, position.match, findOpen]);
  const step = (direction: 1 | -1) => {
    const count = ranges.current.length;
    if (!count) {
      setStatus(t("No matches"));
      return;
    }
    setStatus(undefined);
    const now = latest.current.match;
    const next =
      now === undefined
        ? direction === 1
          ? 0
          : count - 1
        : (now + direction + count) % count;
    onPosition({ ...latest.current, match: next });
    const rect = ranges.current[next]!.getBoundingClientRect();
    const box = scroller.current;
    if (box)
      box.scrollTop +=
        rect.top - box.getBoundingClientRect().top - box.clientHeight / 3;
  };

  const link = async (href: string) => {
    setFailedLink(undefined);
    try {
      if (href.startsWith("#")) {
        const target = content.current?.querySelector(
          `#${CSS.escape(decodeURIComponent(href.slice(1)))}`,
        );
        if (target instanceof HTMLElement && scroller.current) {
          scrollToBlock(target);
          // The scroll event may come after the view changes; record the position now.
          onScroll();
        }
      } else if (/^(https?:|mailto:)/iu.test(href)) await native.openUrl(href);
      else if (standalone) {
        const path = resolveStandaloneTarget(href);
        if (path === undefined) return;
        const {
          results: [target],
        } = await transport.request("files.resolve", {
          root,
          paths: [path],
        });
        if (target?.found) onOpenFile?.(target, true);
        else setFailedLink(href);
      } else {
        const path = markdownPath(info.path, href);
        if (path !== undefined) onOpen(path);
      }
    } catch {
      setFailedLink(href);
    }
  };

  const latestLink = useRef(link);
  latestLink.current = link;
  const theme = useDocumentTheme();
  const remarkPlugins = useMemo(
    () => markdownRemarkPluginsForTheme(theme),
    [theme],
  );
  const rendered = useMemo(() => {
    if (text === undefined) return null;
    // Reveal one image at a time. The content's bottom moves only by the
    // distance the browser hasn't already compensated with scroll anchoring.
    const revealImage = (slot: HTMLElement, reveal: () => void) => {
      const box = scroller.current;
      const documentBody = content.current;
      if (!box || !documentBody || !box.clientHeight) return reveal();
      const linked = box.scrollTop === jumpTop.current;
      const target = linked
        ? documentBody.querySelector<HTMLElement>(
            "[data-iori-markdown-highlight]",
          )
        : undefined;
      const boundary = (target ?? box).getBoundingClientRect().top;
      if (slot.getBoundingClientRect().bottom > boundary) return reveal();
      const before = documentBody.getBoundingClientRect().bottom;
      flushSync(reveal);
      box.scrollTop += documentBody.getBoundingClientRect().bottom - before;
      if (linked) jumpTop.current = box.scrollTop;
    };
    // Headings get GitHub's anchors once, in document order; renders reuse them.
    const slugger = new GithubSlugger();
    const anchors = new Map<number, string>();
    const anchor = (node?: HastNode) => {
      const line = node?.position?.start.line ?? -1;
      let value = anchors.get(line);
      if (value === undefined) {
        value = slugger.slug(textOf(node));
        anchors.set(line, value);
      }
      return value;
    };
    const block =
      (Tag: "p" | "li" | "blockquote" | "table" | "tr" | "pre") =>
      ({ node, children }: { node?: HastNode; children?: ReactNode }) => (
        <Tag {...lineAttributes(node)}>{children}</Tag>
      );
    const heading =
      (Tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6") =>
      ({ node, children }: { node?: HastNode; children?: ReactNode }) => (
        <Tag id={anchor(node)} {...lineAttributes(node)}>
          {children}
        </Tag>
      );
    const components = {
      h1: heading("h1"),
      h2: heading("h2"),
      h3: heading("h3"),
      h4: heading("h4"),
      h5: heading("h5"),
      h6: heading("h6"),
      p: block("p"),
      li: block("li"),
      blockquote: block("blockquote"),
      table: block("table"),
      tr: block("tr"),
      hr: ({ node }: { node?: HastNode }) => <hr {...lineAttributes(node)} />,
      // Code is one plain surface, not Streamdown's frame, header row and inner frame.
      pre: block("pre"),
      code: ({
        className,
        children,
      }: {
        className?: string;
        children?: ReactNode;
      }) => <code className={className}>{children}</code>,
      a: ({
        href,
        "data-iori-local-href": localHref,
        children,
      }: {
        href?: string;
        "data-iori-local-href"?: string;
        children?: ReactNode;
      }) => {
        const target = standalone ? (localHref ?? href) : href;
        return (
          // No href: middle-click and Ctrl+click cannot open a new WebView window.
          <a
            role="link"
            tabIndex={0}
            data-iori-href={target}
            onClick={(event) => {
              event.preventDefault();
              if (target) void latestLink.current(target);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && target)
                void latestLink.current(target);
            }}
          >
            {children}
          </a>
        );
      },
      img: ({
        src,
        "data-iori-local-src": localSrc,
        alt,
        width,
      }: {
        src?: string | Blob;
        "data-iori-local-src"?: string;
        alt?: string;
        width?: number | string;
      }) => {
        const target = standalone ? (localSrc ?? src) : src;
        const path =
          typeof target !== "string"
            ? undefined
            : standalone
              ? resolveStandaloneTarget(target)
              : markdownPath(info.path, target);
        return path === undefined ? (
          <span className="text-xs text-muted-foreground">{alt}</span>
        ) : (
          <LocalImage
            hostKey={hostKey}
            onReveal={revealImage}
            standalone={standalone}
            transport={transport}
            root={root}
            path={path}
            alt={alt}
            width={width}
            locale={locale}
          />
        );
      },
    } as Components;
    return (
      <Streamdown
        mode="static"
        controls={false}
        parseIncompleteMarkdown={false}
        linkSafety={{ enabled: false }}
        remarkPlugins={remarkPlugins}
        rehypePlugins={
          standalone
            ? standaloneRehypePlugins
            : [defaultRehypePlugins.sanitize!]
        }
        components={components}
      >
        {text}
      </Streamdown>
    );
  }, [
    text,
    hostKey,
    transport,
    root,
    info.path,
    locale,
    remarkPlugins,
    standalone,
  ]);

  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    const invalidate = () => {
      cachedBlocks.current = undefined;
    };
    const observer = new MutationObserver(invalidate);
    observer.observe(node, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-iori-markdown-line"],
    });
    return () => {
      observer.disconnect();
      invalidate();
    };
  }, [rendered, error]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!rendered || !box || !jumpRequest) return;
    restored.current = true;
    const matches = matchingBlocks(blocks(), jumpRequest);
    for (const block of matches) block.dataset.ioriMarkdownHighlight = "true";
    const first = matches[0];
    // A theme change can recreate the blocks without a new navigation.
    if (first && scrolledJump.current !== jumpRequest.id) {
      scrolledJump.current = jumpRequest.id;
      box.scrollTop = Math.max(
        0,
        box.scrollTop +
          first.getBoundingClientRect().top -
          box.getBoundingClientRect().top -
          box.clientHeight / 4,
      );
      jumpTop.current = box.scrollTop;
      if (!findOpen) box.focus({ preventScroll: true });
    }
    return () => {
      for (const block of matches) delete block.dataset.ioriMarkdownHighlight;
    };
  }, [rendered, jumpRequest, findOpen]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {findOpen && (
        <FindBar
          query={position.query}
          onQuery={(query) => {
            setStatus(undefined);
            onPosition({ ...latest.current, query, match: undefined });
          }}
          onNext={() => step(1)}
          onPrevious={() => step(-1)}
          onClose={() => {
            setFindOpen(false);
            scroller.current?.focus({ preventScroll: true });
          }}
          status={status}
          locale={locale}
          focusKey={findFocus}
        />
      )}
      {failedLink && (
        <ReadingError
          retryLabel={t("Retry")}
          onRetry={() => void link(failedLink)}
          dismissLabel={t("Close")}
          onDismiss={() => setFailedLink(undefined)}
        >
          {t("Could not open the link.")}
        </ReadingError>
      )}
      {error && (
        <ReadingError
          centered={text === undefined}
          retryLabel={t("Retry")}
          onRetry={() => setRetry((value) => value + 1)}
        >
          {error}
        </ReadingError>
      )}
      <PathMenu
        selectable
        path={info.absolutePath}
        lines={{ start: position.line, end: position.line }}
        editorPosition={{ line: editorLine }}
        actions={[
          ...(selectedText
            ? [
                {
                  label: t("Copy"),
                  icon: <ClipboardCopy />,
                  shortcut: "Ctrl+C",
                  action: "copy-text",
                  run: () => native.clipboardWrite(selectedText),
                },
              ]
            : []),
          ...(extraActions ?? []),
        ]}
        locale={locale}
      >
        <div
          ref={scroller}
          className="min-h-0 flex-1 overflow-auto outline-none peer-data-[centered]/error:hidden"
          data-iori-scroll="file-markdown"
          tabIndex={0}
          onContextMenuCapture={(event) => {
            const block = (event.target as Element).closest<HTMLElement>(
              blockSelector,
            );
            setEditorLine(
              block ? Number(block.dataset.ioriMarkdownLine) : undefined,
            );
            const selection = window.getSelection();
            setSelectedText(
              selection?.anchorNode &&
                selection.focusNode &&
                content.current?.contains(selection.anchorNode) &&
                content.current.contains(selection.focusNode)
                ? selection.toString()
                : "",
            );
          }}
          onScroll={onScroll}
          onKeyDown={(event) => {
            if (
              (event.ctrlKey || event.metaKey) &&
              !event.shiftKey &&
              event.key.toLowerCase() === "f"
            ) {
              event.preventDefault();
              setFindOpen(true);
              setFindFocus((value) => value + 1);
            } else if (event.key === "Escape") {
              if (findOpen) setFindOpen(false);
              else onClearJump?.();
            }
          }}
        >
          {text === undefined && !error ? (
            <ReadingLoading label={t("Loading")} rows={6} />
          ) : (
            <div
              ref={content}
              className="reading-markdown"
              data-iori-part="markdown-rendered"
            >
              <RefreshContext.Provider value={refresh}>
                {rendered}
              </RefreshContext.Provider>
            </div>
          )}
        </div>
      </PathMenu>
    </div>
  );
}
