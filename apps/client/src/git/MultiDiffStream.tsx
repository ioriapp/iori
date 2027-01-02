import { useVirtualTreeMotion } from "../reading/use-virtual-tree-motion.ts";
import { CollapsibleChevron } from "../components/ui/collapsible.tsx";
import { ItemButton } from "../components/ui/item-button.tsx";
import { pagesByPriority } from "../reading/paged.ts";
import { CODE_ROW_PROBE_CLASS, useRowHeight } from "../reading/rowHeight.ts";
import { useReadRange, type SharedRows } from "../reading/VirtualRows.tsx";
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FileCode2,
  History,
  Minus,
  MoreHorizontal,
  Plus,
  Rows2,
  Search,
  SkipBack,
  SkipForward,
  Undo2,
  WrapText,
} from "lucide-react";
import type { GitCommitFile, GitDiffSource } from "@iori/protocol";
import { Button } from "../components/ui/button";
import { ViewedToggle } from "./ViewedToggle.tsx";
import { FindBar } from "../reading/FindBar.tsx";
import { useDiffSearch } from "./useDiffSearch.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import {
  EditorMenuItems,
  preserveEditorDialogFocus,
  useExternalEditorActions,
} from "../external-editor/menu-actions.tsx";
import { readErrorCopy, ReadError } from "../reading/transport.ts";
import { translator } from "../i18n.ts";
import { shortcutTitle } from "../reading/format.ts";
import { PathEllipsis } from "../reading/PathEllipsis.tsx";
import { PathMenu, type MenuAction } from "../reading/PathMenu.tsx";
import { ReadingError } from "../reading/ReadingError.tsx";
import type { TextPosition } from "../reading/TextRows.tsx";
import { ChangeIcon } from "./changes.tsx";
import { DiffDocument } from "./DiffDocument.ts";
import {
  DiffViewer,
  type DiffOptions,
  type DiffCommand,
  type DiffReviewActions,
} from "./DiffViewer.tsx";
import {
  collapseAnchorScrollTop,
  isInitiallyCollapsedLargeDiff,
  nextAnchorKeyAfterRemoval,
} from "./diff-review.ts";

export type DiffItem = {
  targetKey: string;
  source: GitDiffSource;
  file: GitCommitFile;
  comparison: string;
  section?: string;
  stages?: ReactNode;
};
export type ReviewPosition = {
  activeTargetKey?: string;
  anchorOffset?: number;
  anchorRow?: { index: number; offset: number };
  collapsed?: Record<string, boolean>;
  diff?: TextPosition;
};
export type StreamOptions = DiffOptions & {
  narrow: boolean;
  active: boolean;
  hostKey: string;
  missingPaths: ReadonlySet<string>;
  lead: ReactNode;
  onOpenFile?: (file: GitCommitFile, line?: number) => void;
  onHistory: (path: string) => void;
  onSplitChange: (value: boolean) => void;
  onWrapChange: (value: boolean) => void;
  position: ReviewPosition;
  onPosition: (change: Partial<ReviewPosition>) => void;
  snapshot: RefObject<(() => Partial<ReviewPosition>) | undefined>;
};
type Review = {
  openedFingerprints: Map<string, string | undefined>;
  controls: (compact: boolean) => ReactNode;
  viewed: ReadonlySet<string>;
  excluded: ReadonlySet<string>;
  onUnavailable: (key: string) => void;
  marked: number;
  total: number;
  toggle: (item: DiffItem, fingerprint?: string) => void;
  actions: (item: DiffItem) => DiffReviewActions;
  stage?: (item: DiffItem) => void;
  discard?: (item: DiffItem) => void;
};
type StreamProps = StreamOptions & {
  /** Names what is compared. Another key starts over in the same elements. */
  streamKey: string;
  items: DiffItem[];
  jump?: DiffCommand;
  review?: Review;
  overview?: ReactNode;
};
export function LineCounts({ file }: { file: GitCommitFile }) {
  return (
    <span className="flex shrink-0 gap-1 text-2xs tabular-nums">
      {file.addedLines !== undefined && (
        <span className="text-diff-add-text">+{file.addedLines}</span>
      )}
      {file.removedLines !== undefined && (
        <span className="text-diff-del-text">−{file.removedLines}</span>
      )}
    </span>
  );
}
export function DiffHeader({
  item,
  locale,
  collapsed,
  onToggle,
  viewed,
  onViewed,
  onOpenFile,
  onHistory,
  editorActions = [],
  onStage,
  onDiscard,
  busy,
  error,
}: {
  item: DiffItem;
  locale: string;
  collapsed: boolean;
  onToggle: () => void;
  viewed?: boolean;
  onViewed?: () => void;
  onOpenFile?: () => void;
  onHistory: () => void;
  editorActions?: MenuAction[];
  onStage?: () => void;
  onDiscard?: () => void;
  busy?: boolean;
  error?: ReactNode;
}) {
  const { file, source } = item;
  const staged = source.kind === "change" && source.area === "staged";
  const t = translator(locale);
  const path = file.oldPath ? file.oldPath + " → " + file.path : file.path;
  return (
    <div
      className="sticky top-0 z-20 border-y border-border bg-background select-none"
      data-iori-part="diff-header"
      data-path={file.path}
    >
      <div className="flex min-w-0 items-center gap-1 px-1.5">
        <div className="min-w-0 flex-1">
          <PathMenu
            path={file.absolutePath}
            relativePath={file.path}
            locale={locale}
            actions={editorActions}
          >
            <ItemButton
              kind="row"
              aria-expanded={!collapsed}
              title={path}
              className="min-h-10 w-full items-center gap-1 text-xs"
              data-iori-action="git-diff-toggle"
              onClick={onToggle}
            >
              <CollapsibleChevron open={!collapsed} className="size-4" />
              <ChangeIcon kind={file.kind} ja={locale.startsWith("ja")} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  data-iori-action={
                    source.kind === "commit"
                      ? "git-commit-diff-path"
                      : "git-detail-path"
                  }
                  className="flex min-w-0 gap-1 font-medium"
                  title={path}
                >
                  {file.oldPath && (
                    <>
                      <PathEllipsis path={file.oldPath} /> →{" "}
                    </>
                  )}
                  <PathEllipsis path={file.path} />
                </span>
                <span
                  className="truncate text-2xs text-muted-foreground"
                  title={item.comparison}
                  data-iori-part="git-detail-area"
                >
                  {item.comparison}
                </span>
              </span>
            </ItemButton>
          </PathMenu>
        </div>
        <LineCounts file={file} />
        {onViewed && (
          <ViewedToggle
            detail
            label={t("Viewed")}
            viewed={!!viewed}
            path={file.path}
            onClick={onViewed}
          />
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              data-iori-action="git-diff-more"
              aria-label={t("More actions")}
              title={t("More actions")}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={preserveEditorDialogFocus}
            className="pointer-coarse:[&_[role=menuitem]]:min-h-11"
          >
            {onOpenFile && (
              <DropdownMenuItem
                data-iori-action="git-open-in-files"
                onSelect={onOpenFile}
              >
                <FileCode2 />
                {t("Open in Files")}
              </DropdownMenuItem>
            )}
            {editorActions[0]?.groupLabel && (
              <DropdownMenuLabel>
                {editorActions[0].groupLabel}
              </DropdownMenuLabel>
            )}
            <EditorMenuItems actions={editorActions} dropdown />
            <DropdownMenuItem
              data-iori-action="git-file-history"
              onSelect={onHistory}
            >
              <History />
              {t("File history")}
            </DropdownMenuItem>
            {onStage && (
              <DropdownMenuItem
                disabled={busy}
                data-iori-action={
                  staged ? "git-unstage-file" : "git-stage-file"
                }
                onSelect={onStage}
              >
                {staged ? <Minus /> : <Plus />}
                {staged ? t("Unstage changes") : t("Stage changes")}
              </DropdownMenuItem>
            )}
            {onDiscard && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={busy}
                  variant="destructive"
                  data-iori-action="git-discard-file"
                  onSelect={onDiscard}
                >
                  <Undo2 />
                  {t("Discard changes")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {item.stages}
      {error}
    </div>
  );
}
export function isCompactDiffHeader(narrow: boolean, width: number) {
  return narrow || (width > 0 && width < 480);
}
export function ReviewToolbar({
  lead,
  locale,
  width,
  narrow,
  split,
  wrap,
  onSplitChange,
  onWrapChange,
  review,
  allClosed,
  onToggleAll,
  moveFile,
  moveHunk,
  find,
  finding,
  disabled,
}: Pick<
  StreamProps,
  | "lead"
  | "locale"
  | "narrow"
  | "split"
  | "wrap"
  | "onSplitChange"
  | "onWrapChange"
  | "review"
> & {
  width: number;
  allClosed: boolean;
  onToggleAll: () => void;
  moveFile: (step: number) => void;
  moveHunk: (direction: "prev" | "next") => void;
  find: () => void;
  finding?: boolean;
  disabled: boolean;
}) {
  const t = translator(locale);
  const compact = isCompactDiffHeader(narrow, width);
  const actions = [
    {
      id: allClosed ? "git-diff-expand-all" : "git-diff-collapse-all",
      label: allClosed ? t("Expand all") : t("Collapse all"),
      icon: allClosed ? <ChevronsUpDown /> : <ChevronsDownUp />,
      run: onToggleAll,
    },
    {
      id: "git-diff-prev-hunk",
      label: t("Previous change"),
      icon: <ChevronUp />,
      run: () => moveHunk("prev"),
    },
    {
      id: "git-diff-next-hunk",
      label: t("Next change"),
      icon: <ChevronDown />,
      run: () => moveHunk("next"),
    },
    {
      id: "open-find",
      label: t("Find in diff"),
      icon: <Search />,
      pressed: finding,
      run: find,
    },
    ...(!narrow
      ? [
          {
            id: "git-diff-split",
            label: split ? t("Inline diff") : t("Side by side"),
            icon: split ? <Rows2 /> : <Columns2 />,
            run: () => onSplitChange(!split),
            pressed: split,
          },
        ]
      : []),
    {
      id: "git-diff-wrap",
      label: t("Wrap lines"),
      icon: <WrapText />,
      run: () => onWrapChange(!wrap),
      pressed: wrap,
    },
    {
      id: "git-diff-prev-file",
      label: t("Previous file"),
      icon: <SkipBack />,
      run: () => moveFile(-1),
    },
    {
      id: "git-diff-next-file",
      label: t("Next file"),
      icon: <SkipForward />,
      run: () => moveFile(1),
    },
  ];
  const direct = compact
    ? width >= 460
      ? 4
      : width >= 350
        ? 2
        : 1
    : width < 650
      ? 6
      : actions.length;
  const shown =
    compact && direct < 4
      ? [actions[0], actions[3]].slice(0, direct)
      : actions.slice(0, direct);
  const more = actions.filter((action) => !shown.includes(action));
  return (
    <div
      className="flex h-10 min-w-0 flex-none items-center border-b border-border bg-background px-1 mobile:h-12 pointer-coarse:h-12"
      data-iori-part="git-review-toolbar"
    >
      {lead}
      <span
        className="min-w-0 flex-1 truncate px-1 text-2xs tabular-nums text-muted-foreground"
        data-iori-part={review ? "git-viewed-count" : undefined}
        title={review ? t("Viewed") : undefined}
      >
        {review && (
          <>
            <span className="sr-only @md/review:not-sr-only">
              {t("Viewed")}{" "}
            </span>
            {review.marked}/{review.total}
          </>
        )}
      </span>
      {review && (
        <div className="flex min-w-0 max-w-1/2 justify-end">
          {review.controls(width < 800)}
        </div>
      )}
      {shown.map((a) => (
        <Button
          key={a.id}
          variant="ghost"
          size="icon"
          className="aria-pressed:bg-accent"
          disabled={disabled}
          data-iori-action={a.id}
          title={
            a.id === "open-find" ? shortcutTitle(t, a.label, "Ctrl+F") : a.label
          }
          aria-label={a.label}
          aria-pressed={a.pressed}
          onClick={a.run}
        >
          {a.icon}
        </Button>
      ))}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              data-iori-action="git-review-more"
              aria-label={t("More actions")}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {more.map((a) => (
              <DropdownMenuItem
                key={a.id}
                disabled={disabled}
                data-iori-action={a.id}
                className="pointer-coarse:min-h-11"
                onSelect={a.run}
              >
                {a.icon}
                {a.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

// Each stream session owns its documents. Mounted cards pin their pages;
// the remaining budget holds recently visited files and nearby previews.
const MAX_CACHED_PAGES = 128;
class DiffCache {
  documents = new Map<string, DiffDocument>();
  mounted = new Set<string>();

  remember(key: string, doc: DiffDocument) {
    this.documents.delete(key);
    this.documents.set(key, doc);
  }

  trim() {
    let pages = 0;
    for (const doc of this.documents.values())
      pages += Math.max(1, doc.cachedPages);
    for (const [key, doc] of this.documents) {
      if (pages <= MAX_CACHED_PAGES) break;
      if (this.mounted.has(key)) continue;
      pages -= Math.max(1, doc.cachedPages);
      doc.dispose();
      this.documents.delete(key);
    }
  }

  stop() {
    for (const doc of this.documents.values()) doc.dispose();
    this.documents.clear();
  }
}

function estimateBody(
  item: DiffItem,
  split: boolean,
  rowHeight: number,
  hunkHeight: number,
) {
  const { file, source } = item;
  const added = file.addedLines ?? 0;
  const removed = file.removedLines ?? 0;
  const changes = split ? Math.max(added, removed) : added + removed;
  // Git supplies up to three context lines on each side. For large
  // replacements most rows are changes; small edits are usually surrounded.
  const context =
    file.kind === "modified" ? Math.max(0, 6 - Math.min(added, removed)) : 0;
  const actions =
    source.kind === "change" &&
    (source.area === "unstaged" || source.area === "staged") &&
    changes
      ? hunkHeight
      : 0;
  return (changes ? changes + context : 6) * rowHeight + actions;
}

const emptyPosition: TextPosition = { top: 0, query: "" };
function DiffCard({
  onRowsLayout,
  options,
  item,
  closed,
  onToggle,
  reveal,
  scrollElement,
  overlay,
  fileTop,
  estimatedHeight,
  hunkHeight,
  command,
  position,
  onPosition,
  cache,
  opened,
}: {
  onRowsLayout?: (rows: SharedRows, commentRow?: number) => void;
  options: StreamProps;
  item: DiffItem;
  closed: boolean;
  onToggle: () => void;
  reveal: () => void;
  scrollElement: HTMLElement;
  overlay: HTMLElement;
  fileTop: number;
  estimatedHeight: number;
  hunkHeight: number;
  command?: DiffCommand;
  position: TextPosition;
  onPosition: (value: TextPosition) => void;
  cache: DiffCache;
  opened: Map<string, string | undefined>;
}) {
  const {
    review,
    locale,
    root,
    transport,
    hostKey,
    missingPaths,
    onOpenFile,
    onHistory,
  } = options;
  const { file, source, targetKey } = item;
  const t = translator(locale);
  const [, render] = useReducer((n) => n + 1, 0);
  const sourceKey = JSON.stringify(source);
  const doc = useMemo(
    () =>
      closed
        ? undefined
        : (cache.documents.get(sourceKey) ??
          new DiffDocument(transport, root, source, render)),
    [transport, root, sourceKey, closed],
  );
  useEffect(() => {
    if (!doc) return;
    const retained = cache.documents.get(sourceKey) === doc;
    cache.mounted.add(sourceKey);
    cache.remember(sourceKey, doc);
    doc.resume(render);
    if (!retained || (!doc.opening && (!doc.revision || doc.error)))
      doc.open(source.kind !== "commit" && !opened.has(targetKey));
    return () => {
      cache.mounted.delete(sourceKey);
      doc.dispose();
      cache.trim();
    };
  }, [doc, cache, opened]);
  useEffect(() => {
    if (doc?.revision && !doc.error)
      opened.set(targetKey, doc.contentFingerprint);
    if (
      doc?.error instanceof ReadError &&
      doc.error.code === "permission_denied"
    )
      review?.onUnavailable(targetKey);
  }, [doc, doc?.revision, doc?.contentFingerprint, doc?.error]);
  const heading = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = heading.current?.firstElementChild;
    if (!node) return;
    const measure = () => setHeight(node.getBoundingClientRect().height);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);
  const external = useExternalEditorActions(hostKey, t);
  const exists = file.kind !== "deleted" && !missingPaths.has(file.path);
  const working =
    source.kind === "branch" ||
    (source.kind === "change" && source.area !== "staged");
  const selected = position.selection;
  const currentRow = selected
    ? Math.min(selected.start, selected.end)
    : position.top;
  const editorActions =
    exists && !doc?.info?.directory
      ? external(
          file.absolutePath,
          "file",
          { line: working ? doc?.row(currentRow)?.newLine : undefined },
          !working,
        )
      : [];
  const openFile =
    exists && onOpenFile
      ? () =>
          onOpenFile(
            file,
            selected || currentRow > 0
              ? (doc?.lineOf(currentRow) ?? doc?.firstChangedLine())
              : doc?.firstChangedLine(),
          )
      : undefined;
  const history = () => onHistory(file.path);
  const actions: MenuAction[] = [
    ...(openFile
      ? [
          {
            label: t("Open in Files"),
            icon: <FileCode2 />,
            action: "git-open-in-files",
            run: openFile,
          },
        ]
      : []),
    ...editorActions,
    {
      label: t("File history"),
      icon: <History />,
      action: "file-history",
      run: history,
    },
  ];
  const controls = review?.actions(item);
  const failure = doc && !doc.revision && Boolean(doc.error);
  return (
    <div
      ref={heading}
      className="relative min-w-0 [&_.image-diff-side>div:first-child]:top-(--diff-heading)"
      style={
        {
          "--diff-heading": height + "px",
          minHeight:
            doc && !doc.revision && !failure ? estimatedHeight : undefined,
        } as CSSProperties
      }
    >
      <DiffHeader
        item={item}
        locale={locale}
        collapsed={closed}
        onToggle={onToggle}
        viewed={review?.viewed.has(targetKey)}
        onViewed={
          review && !review.excluded.has(targetKey)
            ? () => {
                reveal();
                review.toggle(item, doc?.contentFingerprint);
              }
            : undefined
        }
        onOpenFile={openFile}
        onHistory={history}
        editorActions={editorActions}
        onStage={review?.stage ? () => review.stage?.(item) : undefined}
        onDiscard={
          review?.discard &&
          source.kind === "change" &&
          source.area !== "staged"
            ? () => review.discard?.(item)
            : undefined
        }
        busy={controls?.hunkBusy}
        error={
          failure && (
            <ReadingError
              retryLabel={t("Retry")}
              action="reading-retry"
              onRetry={() => doc.retry()}
            >
              {readErrorCopy(doc.error, locale)}
            </ReadingError>
          )
        }
      />
      {closed &&
        isInitiallyCollapsedLargeDiff(file) &&
        options.position.collapsed?.[targetKey] === undefined &&
        !review?.viewed.has(targetKey) && (
          <div className="flex justify-center py-2">
            <Button
              variant="outline"
              data-iori-action="git-diff-show"
              onClick={onToggle}
            >
              {t("Show diff")}
            </Button>
          </div>
        )}
      {doc && !failure && (
        <div className="virtual-diff-body">
          <DiffViewer
            {...options}
            onRowsLayout={onRowsLayout}
            document={doc}
            hunkHeight={hunkHeight}
            source={source}
            absolutePath={file.absolutePath}
            position={position}
            onPosition={onPosition}
            actions={actions}
            scrollElement={scrollElement}
            overlay={overlay}
            fileTop={fileTop}
            command={command}
            review={controls}
          />
        </div>
      )}
    </div>
  );
}

// Native split selections cross gutters and the other column. Intersect
// with just the source file and side where the selection began. Within one
// unified file TextRows handles even endpoints outside the rendered range.
function copyDiffSelection(event: React.ClipboardEvent<HTMLDivElement>) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return;
  const anchor = selection.anchorNode;
  const start = anchor instanceof Element ? anchor : anchor?.parentElement;
  const file = start?.closest("article");
  if (!file || !start?.closest(".reading-line-text")) return;
  const side = start.closest<HTMLElement>("[data-side]")?.dataset.side;
  if (!side && file.contains(selection.focusNode)) return;
  const range = selection.getRangeAt(0);
  const lines: string[] = [];
  for (const node of file.querySelectorAll(".reading-line-text")) {
    if (
      !range.intersectsNode(node) ||
      node.closest<HTMLElement>("[data-side]")?.dataset.side !== side
    )
      continue;
    const part = range.cloneRange();
    if (!node.contains(range.startContainer)) part.setStart(node, 0);
    if (!node.contains(range.endContainer))
      part.setEnd(node, node.childNodes.length);
    lines.push(part.toString());
  }
  event.preventDefault();
  event.stopPropagation();
  event.clipboardData.setData("text/plain", lines.join("\n"));
}
type Pin = { key: string; offset: number; row?: ReviewPosition["anchorRow"] };
/** Reading state of one comparison. Late callbacks keep the session they
 * started with, so they cannot change the one shown now. */
type Session = {
  streamKey: string;
  positions: Map<string, TextPosition>;
  pinned?: Pin;
  measurements?: { key: string; rows: SharedRows };
  lastJump?: DiffCommand;
  previous: { keys: string[]; closed: boolean[] };
  restore: boolean;
  placed: boolean;
};
function newSession(streamKey: string): Session {
  return {
    streamKey,
    positions: new Map(),
    previous: { keys: [], closed: [] },
    restore: true,
    placed: false,
  };
}
export function MultiDiffStream(props: StreamProps) {
  const {
    streamKey,
    items,
    position,
    snapshot,
    review,
    overview,
    jump,
    active,
  } = props;
  const [session, setSession] = useState(() => newSession(streamKey));
  const [ready, setReady] = useState(false);
  const [command, setCommand] = useState<DiffCommand>();
  if (session.streamKey !== streamKey) {
    setSession(newSession(streamKey));
    setReady(false);
    setCommand(undefined);
  }
  const currentSession = useRef(session);
  currentSession.current = session;
  const onPosition: StreamProps["onPosition"] = (change) => {
    if (currentSession.current === session) props.onPosition(change);
  };
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [overlay, setOverlay] = useState<HTMLDivElement | null>(null);
  const overviewRef = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => {
    const node = overviewRef.current;
    if (!node) return;
    const update = () => setMargin(node.offsetHeight);
    const observer = new ResizeObserver(update);
    observer.observe(node);
    update();
    return () => observer.disconnect();
  }, []);
  const opened = useMemo(
    () => review?.openedFingerprints ?? new Map<string, string | undefined>(),
    [review?.openedFingerprints, props.refreshKey, props.transport, session],
  );
  const cache = useMemo(
    () => new DiffCache(),
    [props.transport, props.root, props.refreshKey, session],
  );
  useEffect(() => () => cache.stop(), [cache]);
  const codeRow = useRowHeight(22);
  const hunkRow = useRowHeight(26);
  const keys = useMemo(() => items.map((item) => item.targetKey), [items]);
  const closed = useMemo(
    () =>
      items.map(
        ({ targetKey, file }) =>
          position.collapsed?.[targetKey] ??
          (!!review?.viewed.has(targetKey) ||
            isInitiallyCollapsedLargeDiff(file)),
      ),
    [items, position.collapsed, review?.viewed],
  );
  const getItemKey = useCallback(
    (index: number) => (closed[index] ? "closed:" : "open:") + keys[index],
    [keys, closed, props.split, codeRow.height, hunkRow.height],
  );
  // Keep the same focused header while the virtualizer still sees the old
  // scroll offset inside a long diff. Only a closed card has no body to mount.
  const currentIndex = keys.indexOf(position.activeTargetKey ?? "");
  const closedIndex = closed[currentIndex] ? currentIndex : -1;
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indices = defaultRangeExtractor(range);
      if (closedIndex >= 0 && closedIndex < indices[0])
        indices.unshift(closedIndex);
      return indices;
    },
    [closedIndex],
  );
  const files = useVirtualizer({
    rangeExtractor,
    count: items.length,
    getScrollElement: () => scroll,
    scrollMargin: margin,
    getItemKey,
    estimateSize: (i) =>
      (items[i].section ? 28 : 0) +
      (closed[i]
        ? 42
        : Math.max(
            42 +
              estimateBody(
                items[i],
                props.split,
                codeRow.height,
                hunkRow.height,
              ),
            keys[i] === position.activeTargetKey &&
              position.anchorOffset &&
              position.anchorOffset > 0
              ? position.anchorOffset + (scroll?.clientHeight ?? 0)
              : 0,
          )),
    overscan: 0,
  });
  files.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) =>
    !session.pinned && item.end <= (instance.scrollOffset ?? 0);
  const rendered = files.getVirtualItems();
  const prefetch = useCallback(
    (
      first: number,
      last: number,
      visibleFirst: number,
      visibleLast: number,
    ) => {
      const wanted = new Set<string>();
      const read = (i: number) => {
        if (closed[i]) return;
        const item = items[i];
        const key = JSON.stringify(item.source);
        wanted.add(key);
        if (cache.documents.has(key)) return;
        const doc = new DiffDocument(
          props.transport,
          props.root,
          item.source,
          () => {},
        );
        cache.remember(key, doc);
        doc.open(item.source.kind !== "commit" && !opened.has(item.targetKey));
      };
      // Mounted cards start first. Fetch neighbours without mounting their UI.
      if (active && ready) {
        for (const index of pagesByPriority(
          1,
          { first, last },
          { first: visibleFirst, last: visibleLast },
        ))
          read(index);
      }
      for (const [key, doc] of cache.documents) {
        if (!cache.mounted.has(key) && !wanted.has(key)) {
          doc.dispose();
          if (!doc.revision) cache.documents.delete(key);
        }
      }
      cache.trim();
    },
    [active, ready, cache, closed, items, opened],
  );
  useReadRange(
    files.range?.startIndex ?? 0,
    files.range?.endIndex ?? -1,
    items.length,
    prefetch,
  );
  const saved = useRef(position);
  saved.current = position;
  const [, refreshPositions] = useReducer((n) => n + 1, 0);
  const current = items[Math.max(0, currentIndex)];
  const sectionHeight = (index: number) => (items[index]?.section ? 28 : 0);
  const topOf = (index: number) =>
    (files.measurementsCache[index]?.start ?? margin) + sectionHeight(index);
  // A file can move as neighbours finish loading. Use its natural top
  // (not the sticky header's rectangle), plus the saved offset in a row
  // when text wraps. Re-evaluate after *both* file and row measurements.
  const align = () => {
    const pin = session.pinned;
    if (!active || !pin || !scroll?.clientHeight) return;
    const index = keys.indexOf(pin.key);
    if (index < 0) return;
    const row =
      pin.row && session.measurements?.key === pin.key
        ? session.measurements.rows.measurementsCache[pin.row.index]
        : undefined;
    const top =
      row && pin.row ? row.start + pin.row.offset : topOf(index) + pin.offset;
    if (scroll.scrollTop !== Math.round(top)) scroll.scrollTop = top;
  };
  const anchor = () => {
    if (!active || !scroll?.clientHeight || !items.length || !ready) return {};
    const index = session.pinned
      ? keys.indexOf(session.pinned.key)
      : (files.getVirtualItemForOffset(scroll.scrollTop)?.index ?? 0);
    const key = keys[index];
    if (!key) return {};
    const row =
      props.wrap && session.measurements?.key === key
        ? session.measurements.rows.getVirtualItemForOffset(scroll.scrollTop)
        : undefined;
    const anchorRow =
      row && scroll.scrollTop >= row.start && scroll.scrollTop < row.end
        ? { index: row.index, offset: scroll.scrollTop - row.start }
        : undefined;
    return {
      anchorRow: session.pinned ? session.pinned.row : anchorRow,
      activeTargetKey: key,
      anchorOffset: session.pinned?.offset ?? scroll.scrollTop - topOf(index),
      diff:
        session.positions.get(key) ??
        (key === saved.current.activeTargetKey
          ? saved.current.diff
          : undefined) ??
        emptyPosition,
    };
  };
  useLayoutEffect(() => {
    snapshot.current = anchor;
    return () => {
      snapshot.current = undefined;
    };
  });
  const report = (moving = false) => {
    if (!scroll?.clientHeight || !active || !ready) return;
    const next = anchor();
    if (moving && next.activeTargetKey === position.activeTargetKey) return;
    if (
      next.activeTargetKey &&
      (next.activeTargetKey !== position.activeTargetKey ||
        next.anchorOffset !== position.anchorOffset ||
        next.anchorRow?.index !== position.anchorRow?.index ||
        next.anchorRow?.offset !== position.anchorRow?.offset)
    )
      onPosition(next);
  };
  // Keep offsets local during manual scrolling. A search jump must be saved
  // immediately, even when reloading before the scroll-end notification.
  useEffect(() => {
    if (!files.isScrolling) report();
  }, [files.isScrolling]);
  const motion = useVirtualTreeMotion(() => scroll, active && ready);
  useLayoutEffect(
    () => motion.cancel,
    [scroll, props.root, props.refreshKey, props.split, jump, session],
  );
  // The scroll element outlives a session, and a hidden one keeps its old
  // offset. Start at the top once it has a layout, before restoring a position.
  useLayoutEffect(() => {
    if (session.placed || !active || !scroll?.clientHeight) return;
    session.placed = true;
    scroll.scrollTop = 0;
    files.scrollOffset = 0;
    files.measure();
  }, [session, active, scroll, files.scrollRect?.height]);
  const reveal = () => motion.reveal(".virtual-diff-body");
  const changeClosed = (index: number, value: boolean) => {
    const collapsed = { ...position.collapsed, [keys[index]]: value };
    onPosition({ collapsed });
  };
  const go = (index: number, request?: DiffCommand) => {
    const key = keys[index];
    if (!key || !scroll) return;
    session.pinned = { key, offset: 0 };
    setCommand(request);
    onPosition({
      activeTargetKey: key,
      anchorOffset: 0,
      anchorRow: undefined,
      diff: session.positions.get(key) ?? emptyPosition,
      ...(closed[index]
        ? { collapsed: { ...position.collapsed, [key]: false } }
        : {}),
    });
    align();
  };
  // Preserve an explicit last-file selection even if there isn't enough content
  // beneath it for the browser to put it at the top.
  useLayoutEffect(() => {
    if (!active) {
      session.pinned = undefined;
      session.measurements = undefined;
      setCommand(undefined);
      session.restore = true;
      return;
    }
    if (
      !scroll?.clientHeight ||
      !items.length ||
      margin !== overviewRef.current?.offsetHeight
    )
      return;
    const prev = session.previous;
    session.previous = { keys, closed };
    const requested =
      jump && jump !== session.lastJump ? keys.indexOf(jump.targetKey) : -1;
    if (requested >= 0) {
      session.lastJump = jump;
      go(requested, jump);
    } else if (session.restore) {
      if (currentIndex >= 0) {
        const offset = position.anchorOffset ?? 0;
        session.pinned = {
          key: keys[currentIndex],
          offset,
          row: props.wrap && offset > 0 ? position.anchorRow : undefined,
        };
        session.positions.set(
          keys[currentIndex],
          position.diff ?? emptyPosition,
        );
        if (
          closed[currentIndex] &&
          (offset > 0 || position.anchorOffset === undefined)
        )
          changeClosed(currentIndex, false);
        if (position.anchorOffset === undefined && position.diff?.top) {
          session.pinned = undefined;
          scroll.scrollTop = topOf(currentIndex);
          setCommand({
            targetKey: keys[currentIndex],
            id: Date.now(),
            row: position.diff.top,
          });
        }
      }
    } else if (currentIndex < 0 && position.activeTargetKey) {
      const next = nextAnchorKeyAfterRemoval(
        prev.keys,
        position.activeTargetKey,
      );
      const index = Math.max(0, next ? keys.indexOf(next) : 0);
      session.pinned = undefined;
      scroll.scrollTop = index ? topOf(index) : 0;
      onPosition({
        activeTargetKey: keys[index],
        anchorOffset: 0,
        anchorRow: undefined,
        diff: emptyPosition,
      });
    } else if (currentIndex >= 0) {
      const before = prev.keys.indexOf(keys[currentIndex]);
      if (before >= 0 && !prev.closed[before] && closed[currentIndex]) {
        const top = topOf(currentIndex);
        session.pinned = {
          key: keys[currentIndex],
          offset: collapseAnchorScrollTop(scroll.scrollTop, top) - top,
        };
      } else if (
        before !== currentIndex ||
        prev.closed.slice(0, before).some((value, i) => value !== closed[i])
      ) {
        scroll.scrollTop = topOf(currentIndex) + (position.anchorOffset ?? 0);
      }
    }
    session.restore = false;
    setReady(true);
  }, [
    session,
    keys,
    closed,
    jump,
    active,
    scroll,
    margin,
    files.scrollRect?.height,
  ]);
  useLayoutEffect(align);
  const moveFile = (step: number) => go(Math.max(0, currentIndex) + step);
  const request = (params: Partial<DiffCommand>) => {
    if (!current) return;
    session.pinned = undefined;
    const next = { id: Date.now(), targetKey: current.targetKey, ...params };
    if (closed[Math.max(0, currentIndex)]) go(Math.max(0, currentIndex), next);
    else setCommand(next);
  };
  const moveHunk = (direction: "prev" | "next") => request({ direction });
  const search = useDiffSearch(
    props,
    async (index, signal) => {
      // The map belongs to this watch generation. Closed and offscreen files
      // have no card to refresh their mutable diff before a full search.
      const { source, targetKey } = items[index]!;
      if (source.kind === "commit" || opened.has(targetKey)) return;
      const doc = cache.documents.get(JSON.stringify(source));
      if (doc?.opening) return;
      const result = await props.transport.request(
        "git.diffOpen",
        { root: props.root, source, refresh: true },
        signal,
      );
      if (!signal.aborted) opened.set(targetKey, result.contentFingerprint);
    },
    (index, command) => {
      if (!command.find?.jump) {
        setCommand((previous) => (previous?.find ? command : previous));
        return;
      }
      if (index === currentIndex && !closed[index]) {
        session.pinned = undefined;
        setCommand(command);
      } else go(index, command);
    },
  );
  const find = search.open;
  const closeFind = () => {
    search.close();
    setCommand(undefined);
    scroll?.focus({ preventScroll: true });
  };
  const allClosed = closed.every(Boolean);
  const release = () => {
    session.pinned = undefined;
    if (command) setCommand(undefined);
  };
  // Selecting a file leaves focus in the list. Its shortcuts also apply there.
  useEffect(() => {
    const pane = overlay?.closest<HTMLElement>(".git-pane");
    if (!active || !pane) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.defaultPrevented ||
        (event.target as Element).closest(
          "input,textarea,select,[contenteditable=true],[role=menu],[role=dialog]",
        ) ||
        document.querySelector(
          "[role=dialog][data-state=open],[role=alertdialog][data-state=open],dialog[open],[data-iori-part=git-image-expanded]",
        )
      )
        return;
      const key = event.key;
      if (key === "Escape" && search.visible) closeFind();
      else if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === "f")
        find();
      else if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.shiftKey &&
        event.altKey &&
        (key === "ArrowDown" || key === "ArrowUp")
      )
        moveHunk(key === "ArrowDown" ? "next" : "prev");
      else if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        (key === "j" || key === "k")
      )
        moveFile(key === "j" ? 1 : -1);
      else {
        release();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    pane.addEventListener("keydown", keydown, true);
    return () => pane.removeEventListener("keydown", keydown, true);
  });
  return (
    <div
      ref={setOverlay}
      className="@container/review group/split relative flex min-h-0 min-w-0 flex-1 flex-col"
      data-narrow={props.narrow}
      data-iori-part="git-diff"
    >
      <div
        ref={codeRow.probe}
        className={CODE_ROW_PROBE_CLASS}
        aria-hidden="true"
      />
      {/* The xs action button plus the hunk bar's two borders. */}
      <div
        ref={hunkRow.probe}
        className="pointer-events-none invisible absolute box-content h-6 border-y"
        aria-hidden="true"
      />
      <ReviewToolbar
        {...props}
        width={files.scrollRect?.width ?? 0}
        disabled={!items.length}
        allClosed={allClosed}
        onToggleAll={() => {
          reveal();
          const collapsed = { ...position.collapsed };
          for (const key of keys) collapsed[key] = !allClosed;
          onPosition({ collapsed });
        }}
        moveFile={moveFile}
        moveHunk={moveHunk}
        find={find}
        finding={search.visible}
      />
      {search.visible && search.failure && (
        <ReadingError
          retryLabel={translator(props.locale)("Retry")}
          onRetry={search.retry}
        >
          {search.failure}
        </ReadingError>
      )}
      {search.visible && (
        <FindBar
          query={search.query}
          onQuery={search.change}
          onClose={closeFind}
          onPrevious={() => search.move(-1)}
          onNext={() => search.move(1)}
          status={search.status}
          locale={props.locale}
          focusKey={search.focus}
        />
      )}
      <div
        ref={setScroll}
        className="relative min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto [overflow-anchor:none]"
        tabIndex={0}
        data-iori-scroll="git-diff"
        onCopyCapture={copyDiffSelection}
        onScroll={() => report(!command?.find)}
        onWheelCapture={release}
        onTouchStartCapture={release}
        onPointerDownCapture={release}
      >
        <div ref={overviewRef}>{overview}</div>
        <div
          className="relative"
          style={{
            height: files.getTotalSize(),
            // Keep the last heading reachable even when scrolling back
            // changes which file is selected.
            minHeight:
              items.length > 0
                ? topOf(items.length - 1) - margin + (scroll?.clientHeight ?? 0)
                : undefined,
          }}
        >
          {active &&
            ready &&
            scroll &&
            overlay &&
            rendered.map((row) => {
              const index = row.index;
              const item = items[index];
              const key = item.targetKey;
              const selected = current?.targetKey === key;
              const pos =
                (selected ? position.diff : undefined) ??
                session.positions.get(key) ??
                emptyPosition;
              return (
                <article
                  key={key}
                  data-index={index}
                  ref={files.measureElement}
                  className="absolute inset-x-0 min-w-0"
                  style={{ top: row.start - margin }}
                  data-iori-part="git-diff-file"
                  data-path={item.file.path}
                  data-area={
                    "area" in item.source ? item.source.area : item.source.kind
                  }
                  aria-current={selected || undefined}
                >
                  {item.section && (
                    <div
                      className="flex items-center bg-muted px-2 text-xs font-medium text-muted-foreground"
                      style={{ height: sectionHeight(index) }}
                    >
                      {item.section}
                    </div>
                  )}
                  <DiffCard
                    item={item}
                    onRowsLayout={
                      selected
                        ? (rows, commentRow) => {
                            session.measurements = { key, rows };
                            const pin = session.pinned;
                            if (commentRow !== undefined && pin?.key === key) {
                              const target = rows.measurementsCache[commentRow];
                              if (target) {
                                const center =
                                  target.start +
                                  (target.size - scroll.clientHeight) / 2;
                                pin.offset = Math.max(0, center - topOf(index));
                                pin.row = undefined;
                              }
                            }
                            if (
                              command?.hunkIndex !== undefined ||
                              command?.direction ||
                              command?.find
                            )
                              session.pinned = undefined;
                            align();
                          }
                        : undefined
                    }
                    opened={opened}
                    options={props}
                    closed={closed[index]}
                    onToggle={() => {
                      reveal();
                      changeClosed(index, !closed[index]);
                    }}
                    reveal={reveal}
                    cache={cache}
                    scrollElement={scroll}
                    overlay={overlay}
                    fileTop={row.start + sectionHeight(index)}
                    estimatedHeight={row.size - sectionHeight(index)}
                    hunkHeight={hunkRow.height}
                    command={
                      command?.targetKey === key &&
                      (!command.find || command.find.query === search.query)
                        ? command
                        : undefined
                    }
                    position={{ ...pos, query: search.query, match: undefined }}
                    onPosition={(diff) => {
                      diff = { ...diff, query: "", match: undefined };
                      session.positions.set(key, diff);
                      if (
                        diff.selection !== pos.selection ||
                        diff.query !== pos.query ||
                        diff.match !== pos.match
                      ) {
                        if (selected) onPosition({ diff });
                        else refreshPositions();
                      }
                    }}
                  />
                </article>
              );
            })}
        </div>
      </div>
    </div>
  );
}

// A page may end at the byte boundary before reaching the requested count.
export async function readGitPages<T>(
  read: (start: number) => Promise<{ items: T[]; total: number }>,
  signal: AbortSignal,
) {
  const entries: T[] = [];
  for (;;) {
    const page = await read(entries.length);
    signal.throwIfAborted();
    entries.push(...page.items);
    if (entries.length >= page.total) return entries;
    if (!page.items.length) throw new ReadError("read_failed");
  }
}
