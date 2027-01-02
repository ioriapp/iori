import { protectWebEdit } from "../web-session.ts";
import { ItemButton } from "../components/ui/item-button.tsx";
import { translator } from "../i18n.ts";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import { currentWebBrowserId } from "../web-session.ts";
import {
  filesTabView,
  openFilesTab,
  type FilesTabFailure,
  type WebFilesSource,
  type WebFilesTab,
} from "../web-files-tab.ts";
import { createViewSaves } from "../view-saves.ts";
import { useIsMobile } from "../hooks/use-mobile.ts";
import { useNarrowBack } from "../reading/useNarrowBack.ts";
import type { LeaveGuard } from "../teams/TeamEditor.tsx";
import { useFileUploads } from "./FileUploads.tsx";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronsDownUp,
  Code,
  Download,
  Eye,
  FileCode,
  FilePlus,
  FolderPlus,
  FolderOpen,
  History,
  ListFilter,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  RotateCw,
  Search,
  SquareArrowOutUpRight,
  WrapText,
  X,
} from "lucide-react";
import type {
  OpenFile,
  FileOpenRequest,
  LineJump,
  WorkspaceSearchRequest,
} from "../workspace-panel.tsx";
import {
  FILES_EXCLUDE_MAX_ENTRIES,
  buildFilesExcludeOverrides,
  isValidFileExcludePattern,
  normalizeFileExcludePattern,
  resolveEffectiveFilesExclude,
  type FileEntry,
  type FileInfo,
  type FilePropertiesText,
  type GitChangeEntry,
} from "@iori/protocol";
import { cn } from "cn";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { SplitPane } from "../reading/SplitPane.tsx";
import { useReadingViewPreferences } from "../reading/view-preferences-context.tsx";
import {
  useSaveOnPageHide,
  useSavedViewState,
} from "../reading/savedViewState.ts";
import {
  WorktreePicker,
  type WorktreeChoice,
} from "../reading/WorktreePicker.tsx";
import {
  joinHostPath,
  type RevealInFileManager,
} from "../reading/local-file-manager.ts";
import {
  EditorMenuItems,
  preserveEditorDialogFocus,
  useEditorBuffer,
  useExternalEditorActions,
} from "../external-editor/menu-actions.tsx";
import { PathMenu, type MenuAction } from "../reading/PathMenu.tsx";
import { BreadcrumbPath, FileName } from "../reading/PathEllipsis.tsx";
import {
  emptyPosition,
  nativeReadingPositions,
  positionKey,
  type FilePosition,
  type ReadingPositions,
} from "../reading/positions.ts";
import {
  ReadConnectionLost,
  ReadError,
  isAbort,
  readErrorCopy,
  type ReadingTransport,
} from "../reading/transport.ts";
import { formatBytes, shortcutTitle } from "../reading/format.ts";
import { buildGitTreeStatus } from "./git-tree-status.ts";
import { FilePropertiesDialog } from "./FilePropertiesDialog.tsx";
import { FileInfoBar, type EditorFileInfo } from "./FileInfoBar.tsx";
import type { ImageSize } from "../reading/ImageViewport.tsx";
import { OpenFiles } from "./OpenFiles.tsx";
import { FileTree, type FileTreeHandle } from "./FileTree.tsx";
import { duplicateNames, fileName, isDirectory } from "./file-entry.ts";
import { parentOf } from "./tree-anchor.ts";
import {
  FileCreateDialog,
  FileDeleteDialog,
  FileMoveDialog,
  FileRenameDialog,
  fileManageErrorCopy,
} from "./FileManageDialogs.tsx";
import { TextSurface } from "./TextSurface.tsx";
import type {
  CodeEditorHandle,
  CodeEditorStatus,
} from "./CodeEditorSurface.tsx";
import { WorkspaceSearchPane } from "./WorkspaceSearchPane.tsx";
import { UnsavedChangesDialog } from "../components/UnsavedChangesDialog.tsx";
import {
  MAX_EDIT_BYTES,
  MAX_RENDERED_MARKDOWN_BYTES,
} from "./surface-limits.ts";
import { useLazySurface } from "./use-lazy-surface.tsx";
import { ImageSurface } from "./ImageSurface.tsx";
import { useReadingConnected } from "../reading/useConnectionRetry.ts";
import { ReadingError } from "../reading/ReadingError.tsx";
import type { TextPosition } from "../reading/TextRows.tsx";
import { ReadingEmpty, ReadingLoading } from "../reading/ReadingStates.tsx";
import {
  HorizontalTabScrollbar,
  useHorizontalWheelScroll,
} from "../components/ui/horizontal-tab-scroll.tsx";

const loadEditor = () =>
  import("./CodeEditorSurface.tsx").then((module) => module.CodeEditorSurface);
const loadMarkdown = () =>
  import("./MarkdownSurface.tsx").then((module) => module.MarkdownSurface);

/**
 * Saves the edits still pending in this View and flushes its latest state.
 * `ok` is false when an edit could not be saved; the unsaved-changes dialog
 * then stays open on the View for the user to decide.
 */
export type FilesFlush = () => Promise<{ ok: boolean; viewState: unknown }>;

export const missingWorkspaceMessage =
  "This workspace is no longer available on the Host. Reopen the folder in iori.";
export type OpenFilesTab = (showError: () => void) => void;
export const WebFilesTabContext = createContext<
  | { source: WebFilesSource; register: (open: OpenFilesTab) => () => void }
  | { source: WebFilesTab; register?: undefined; missing: boolean }
  | null
>(null);

export type FilesPaneProps = {
  standalone?: OpenFile;
  externalFolder?: boolean;
  openRequest?: FileOpenRequest;
  onFileOpened?: (id: number) => void;
  onOpenFile?: (file: OpenFile, standalone?: boolean) => void;
  transport: ReadingTransport;
  hostKey: string;
  hostLabel: string;
  /** The opened folder or worktree; paths in the View are relative to it. */
  root: string;
  /** The worktree's name or branch shown above the list. */
  label: string;
  /** The opened folder's worktrees, to switch this View between. */
  worktrees?: WorktreeChoice[];
  onSelectWorktree?: (path: string) => void;
  locale?: string;
  visible?: boolean;
  /** The View's state as saved with the workspace layout. */
  viewState?: unknown;
  onViewState?: (state: FilesViewState) => void;
  onBackHandler?: (handler: (() => boolean) | undefined) => void;
  registerGuard?: (guard: LeaveGuard) => () => void;
  positions?: ReadingPositions;
  onFileHistory?: (absolutePath: string) => void;
  onOpenDiff?: (path: string) => void;
  onSendPathToTerminal?: (absolutePath: string) => void;
  onOpenTerminalInFolder?: (absolutePath: string) => void;
  revealInFileManager?: RevealInFileManager;
  searchRequest?: WorkspaceSearchRequest;
  onSearchRequestShown?: (id: number) => void;
  /** A window that can close this View on its own asks it to flush first. */
  registerFlush?: (flush: FilesFlush | undefined) => void;
};

export type FilesViewState = {
  tabs: string[];
  active?: string;
  detailOpen: boolean;
  listOpen: boolean;
  expanded: string[];
  /** The list's share of the width, in percent. */
  ratio?: number;
};

const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

// A saved state is read leniently; entries in another shape are dropped.
function readViewState(value: unknown): FilesViewState {
  const saved: Record<string, unknown> =
    value && typeof value === "object" ? { ...value } : {};
  return {
    tabs: strings(saved.tabs),
    active: typeof saved.active === "string" ? saved.active : undefined,
    detailOpen: saved.detailOpen === true,
    listOpen: saved.listOpen !== false,
    expanded: strings(saved.expanded),
    ratio: typeof saved.ratio === "number" ? saved.ratio : undefined,
  };
}

const isMarkdown = (path?: string) => /\.(md|markdown)$/iu.test(path ?? "");

// Search stays closest to More when the list narrows. The visual order of
// the other buttons is independent of the order in which they move to More.
const toolbarPriority = [
  "search",
  "filter",
  "newFile",
  "newFolder",
  "sort",
  "reload",
  "collapse",
] as const;
type ToolbarAction = (typeof toolbarPriority)[number];

function useFilesToolbar(mobile: boolean) {
  const [count, setCount] = useState(0);
  const measure = useCallback((row: HTMLDivElement | null) => {
    if (!row) return;
    // Flex gives this row the space left by the intrinsic worktree picker
    // and More. Overflowed buttons stay measurable outside the flex flow.
    const buttons = toolbarPriority.map((name) =>
      row.querySelector<HTMLButtonElement>(`[data-toolbar-action="${name}"]`)!,
    );
    const fit = () => {
      let space = row.getBoundingClientRect().width;
      const gap = parseFloat(getComputedStyle(row).columnGap);
      let visible = 0;
      for (const button of buttons) {
        const width = button.getBoundingClientRect().width;
        if (!width) break;
        // The button's border box excludes its transparent touch margins.
        const style = getComputedStyle(button);
        space -=
          width +
          parseFloat(style.marginLeft) +
          parseFloat(style.marginRight) +
          (visible ? gap : 0);
        if (space < 0) break;
        visible++;
      }
      setCount(visible);
    };
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    for (const button of buttons) observer.observe(button);
    fit();
    return () => observer.disconnect();
  }, []);
  const direct = new Set(
    toolbarPriority.slice(0, mobile ? Math.min(2, count) : count),
  );
  return { measure, direct };
}

function sourceJumpPosition(
  { line, endLine = line }: LineJump,
  lineCount?: number,
) {
  const last = Math.max(1, lineCount ?? endLine);
  const top = Math.min(line, last) - 1;
  return {
    top,
    selection: { start: top, end: Math.min(endLine, last) - 1 },
  };
}

// Shared across tabs, including a file closed before the bridge reconnected.
const positionSaves = createViewSaves(nativeReadingPositions.save);
if (native.isProductWeb)
  void native.onWebReconnected(positionSaves.retryFailed);

function editableFile(info: FileInfo) {
  return (
    info.kind === "text" &&
    !info.symlinkTarget &&
    (info.sizeBytes ?? 0) <= MAX_EDIT_BYTES
  );
}

/** A View of the workspace frame: the frame supplies the Host, the folder and the saved state. */
export function FilesPane(props: FilesPaneProps) {
  // A different Host or folder starts from its own state.
  return (
    <FilesWorkspace
      key={JSON.stringify([props.hostKey, props.root])}
      {...props}
    />
  );
}

function FilesWorkspace({
  standalone,
  externalFolder = false,
  openRequest,
  onFileOpened,
  onOpenFile,
  transport,
  hostKey,
  hostLabel,
  root,
  label,
  worktrees = [],
  onSelectWorktree,
  locale = "en",
  visible = true,
  viewState,
  onViewState,
  onBackHandler,
  registerGuard,
  positions = nativeReadingPositions,
  onFileHistory,
  onOpenDiff,
  onSendPathToTerminal,
  onOpenTerminalInFolder,
  revealInFileManager,
  searchRequest,
  onSearchRequestShown,
  registerFlush,
}: FilesPaneProps) {
  const t = translator(locale);
  const connected = useReadingConnected(transport);
  const { preferences, update } = useReadingViewPreferences();
  const { filesWrap: wrap, filesSortOrder: sortOrder } = preferences;
  const [view, setView] = useState(() =>
    standalone
      ? {
          ...readViewState(viewState),
          tabs: [standalone.path],
          active: standalone.path,
          detailOpen: true,
        }
      : readViewState(viewState),
  );
  const [narrow, setNarrow] = useState(false);
  const [info, setInfo] = useState<FileInfo>();
  // A missing or no longer editable file would unmount CodeMirror. Keep its
  // replacement separate until the user chooses to discard the buffer.
  const [replacement, setReplacement] = useState<FileInfo | null>();
  const [infoError, setInfoError] = useState<{
    message: string;
    missing: boolean;
  }>();
  const [watchError, setWatchError] = useState<string>();
  const [watchRetry, setWatchRetry] = useState(0);
  const [position, setPosition] = useState<FilePosition>();
  const [infoRequest, setInfoRequest] = useState(0);
  const [readRefresh, setReadRefresh] = useState(0);
  const [gitTree, setGitTree] = useState(() => buildGitTreeStatus([]));
  const [properties, setProperties] = useState<{
    path: string;
    returnFocus: HTMLElement;
  }>();
  const showProperties = (path: string, returnFocus: HTMLElement) =>
    setProperties({ path, returnFocus });
  const [editorInfo, setEditorInfo] = useState<EditorFileInfo>();
  const [readLanguage, setReadLanguage] = useState<string>();
  const [dimensions, setDimensions] = useState<ImageSize>();
  const [imageTools, setImageTools] = useState<HTMLDivElement | null>(null);
  const [gitStatusRequest, setGitStatusRequest] = useState(0);
  const [createTarget, setCreateTarget] = useState<{
    parentFolder: string;
    kind: "file" | "directory";
  }>();
  const [renameTarget, setRenameTarget] = useState<{
    path: string;
    name: string;
    isDirectory: boolean;
  }>();
  const [moveTarget, setMoveTarget] = useState<FileEntry>();
  const [deleteTarget, setDeleteTarget] = useState<{
    path: string;
    name: string;
    isDirectory: boolean;
    isSymlink: boolean;
  }>();
  const [manageError, setManageError] = useState<string>();
  const [excludeToast, setExcludeToast] = useState<{
    id: number;
    path: string;
    previousExclude: Record<string, boolean>;
  }>();
  const [excludeUndoing, setExcludeUndoing] = useState(false);
  const excludeRequestId = useRef(0);
  const excludeToastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const excludeToastHovered = useRef(false);
  const dismissExcludeToast = useCallback(() => {
    clearTimeout(excludeToastTimer.current);
    excludeToastTimer.current = undefined;
    excludeToastHovered.current = false;
    setExcludeToast(undefined);
  }, []);
  const resetExcludeToastTimer = useCallback(() => {
    clearTimeout(excludeToastTimer.current);
    excludeToastTimer.current = undefined;
    if (excludeToastHovered.current) return;
    excludeToastTimer.current = setTimeout(() => {
      excludeToastTimer.current = undefined;
      setExcludeToast(undefined);
    }, 8000);
  }, []);
  useEffect(() => {
    if (!excludeToast) {
      clearTimeout(excludeToastTimer.current);
      excludeToastTimer.current = undefined;
      return;
    }
    resetExcludeToastTimer();
    return () => {
      clearTimeout(excludeToastTimer.current);
      excludeToastTimer.current = undefined;
    };
  }, [excludeToast, resetExcludeToastTimer]);
  const [coarsePointer, setCoarsePointer] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: coarse)").matches,
  );
  const [mobileEditing, setMobileEditing] = useState(false);
  const [editorStatus, setEditorStatus] = useState<CodeEditorStatus>();
  const isMobile = useIsMobile();
  const pendingChanges = Boolean(
    editorStatus?.dirty ||
    editorStatus?.saving ||
    editorStatus?.conflict ||
    editorStatus?.saveError,
  );
  const webTab = useContext(WebFilesTabContext);
  const showNewTabAction = !!webTab && !isMobile;
  const independentTab = !!webTab && !webTab.register;
  const [folderMissing, setRootMissing] = useState(false);
  const rootMissing = folderMissing || (independentTab && webTab.missing);
  const [tabError, setTabError] = useState<{
    reason: FilesTabFailure;
    path?: string;
    link?: OpenFile;
  }>();
  useEffect(() => {
    if (!native.isProductWeb || !pendingChanges) return;
    return protectWebEdit(async (discard) => {
      const editor = editorRef.current;
      if (!editor) return false;
      if (await editor.waitForPendingSave()) {
        if (discard) await editor.reload();
        else if (editor.hasConflict() || !(await editor.save(false)))
          return false;
      }
      return !editor.hasPendingChanges();
    });
  }, [pendingChanges]);
  const [fallbackReadOnly, setFallbackReadOnly] = useState<{
    reason: "too_large" | "invalid_utf8" | "long_line";
    path: string;
    revision?: string;
  }>();
  const [pendingLeave, setPendingLeave] = useState<{
    path: string;
    action: () => void;
    onCancel?: () => void;
  }>();
  const [leaveSaving, setLeaveSaving] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFolder, setSearchFolder] = useState<string>();
  const [searchFocus, setSearchFocus] = useState(0);
  const [searchRefresh, setSearchRefresh] = useState(0);
  const [jumpRequest, setJumpRequest] = useState<LineJump & { path: string }>();
  const requestJump = useCallback(
    (path: string, line: number, endLine?: number) => {
      setJumpRequest((previous) => ({
        id: Math.max(Date.now(), (previous?.id ?? 0) + 1),
        path,
        line,
        endLine,
      }));
    },
    [],
  );
  const tree = useRef<FileTreeHandle>(null);
  const editorRef = useRef<CodeEditorHandle>(null);
  const lastControls = useRef<{
    info: FileInfo;
    markdown: boolean;
    markdownLabel: string;
    tooLarge: boolean;
    rendered: boolean;
    source: boolean;
    editable: boolean;
    textual: boolean;
  }>(undefined);
  const lastInfoBar = useRef<
    Omit<
      React.ComponentProps<typeof FileInfoBar>,
      "locale" | "onProperties"
    > & {
      /** Shown since an earlier file, so it does not wait for this one's rows. */
      kept: boolean;
    }
  >(undefined);
  const lastSurface = useRef<{
    kind: "editor" | "text" | "image";
    info: FileInfo;
    position: FilePosition;
  }>(undefined);
  const { measure, direct } = useFilesToolbar(isMobile);
  const openAfterMenu = useRef<() => void>(undefined);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(pointer: coarse)");
    const update = () => setCoarsePointer(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const uploads = useFileUploads(
    transport,
    hostKey,
    hostLabel,
    root,
    locale,
    Boolean(standalone),
  );
  const save = uploads.save;
  const revealAction = (path: string): MenuAction[] =>
    revealInFileManager
      ? [
          {
            label: t(revealInFileManager.labelKey),
            icon: <FolderOpen aria-hidden="true" />,
            action: "files-reveal-in-file-manager",
            run: () => revealInFileManager.open(path, false),
          },
        ]
      : [];
  const saveAction = (path: string): MenuAction => ({
    label: t("Download…"),
    icon: <Download aria-hidden="true" />,
    action: "files-save",
    run: () => save(path),
  });
  const strip = useRef<HTMLDivElement>(null);
  useHorizontalWheelScroll(strip);
  const tabRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const pendingFocusTab = useRef<string | undefined>(undefined);
  const active = view.active;
  const repeatedTabs = useMemo(
    () => duplicateNames(view.tabs.map(fileName)),
    [view.tabs],
  );
  useEffect(() => {
    const target = pendingFocusTab.current;
    if (!target) return;
    pendingFocusTab.current = undefined;
    tabRefs.current.get(target)?.focus({ preventScroll: true });
  }, [view.tabs, active]);
  useEffect(() => {
    const list = strip.current;
    if (!list) return;
    const update = () => {
      list.dataset.left = String(list.scrollLeft > 1);
      list.dataset.right = String(
        list.scrollLeft + list.clientWidth < list.scrollWidth - 1,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(list);
    for (const tab of list.children) observer.observe(tab);
    list.addEventListener("scroll", update);
    update();
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", update);
    };
  }, [view.tabs, standalone]);
  const activeRef = useRef(active);
  activeRef.current = active;
  // Find, replace and go-to requests belong to the file they were made for.
  const [requests, setRequests] = useState({
    path: "",
    find: 0,
    replace: 0,
    goTo: 0,
  });
  const request = (kind: "find" | "replace" | "goTo") =>
    setRequests((value) => ({
      path: active ?? "",
      find:
        (value.path === active ? value.find : 0) + (kind === "find" ? 1 : 0),
      replace:
        (value.path === active ? value.replace : 0) +
        (kind === "replace" ? 1 : 0),
      goTo:
        (value.path === active ? value.goTo : 0) + (kind === "goTo" ? 1 : 0),
    }));
  const findRequest = requests.path === active ? requests.find : 0;
  const replaceRequest = requests.path === active ? requests.replace : 0;
  const goToRequest = requests.path === active ? requests.goTo : 0;

  const appliedSearch = useRef<number>(undefined);
  useEffect(() => {
    if (!searchRequest || appliedSearch.current === searchRequest.id) return;
    appliedSearch.current = searchRequest.id;
    setSearchFolder(searchRequest.folder);
    setSearchOpen(true);
    setSearchFocus((value) => value + 1);
    setView((value) => ({
      ...value,
      listOpen: true,
      detailOpen: false,
    }));
    onSearchRequestShown?.(searchRequest.id);
  }, [searchRequest, onSearchRequestShown]);

  const guardLeave = useCallback(
    (action: () => void, onCancel?: () => void) => {
      const path = activeRef.current;
      const editor = editorRef.current;
      if (!path || !editor?.hasPendingChanges()) {
        action();
        return;
      }
      if (editor.hasConflict() || editor.hasSaveError()) {
        setPendingLeave({ path, action, onCancel });
        return;
      }
      void editor.save(false).then((ok) => {
        if (activeRef.current !== path) onCancel?.();
        else if (ok && !editor.hasPendingChanges()) action();
        else setPendingLeave({ path, action, onCancel });
      });
    },
    [],
  );
  useLayoutEffect(
    () => registerGuard?.(guardLeave),
    [registerGuard, guardLeave],
  );
  const cancelLeave = () => {
    pendingLeave?.onCancel?.();
    setPendingLeave(undefined);
    // The failed save and the draft may be hidden behind the tree.
    if (active && narrow && !view.detailOpen)
      setView((current) => ({ ...current, detailOpen: true }));
  };

  const onFileOpenedRef = useRef(onFileOpened);
  onFileOpenedRef.current = onFileOpened;

  const revealDirectory = useCallback((path: string) => {
    setSearchOpen(false);
    setView((value) => ({ ...value, listOpen: true, detailOpen: false }));
    if (path) tree.current?.reveal(path, { expand: true });
  }, []);
  const appliedOpen = useRef<number>(undefined);
  useEffect(() => {
    if (!openRequest) return;
    if (openRequest.kind === "directory") {
      if (appliedOpen.current === openRequest.id) return;
      appliedOpen.current = openRequest.id;
      revealDirectory(openRequest.path);
      onFileOpenedRef.current?.(openRequest.id);
      return;
    }
    const path = openRequest.path;
    const apply = () => {
      tree.current?.reveal(path);
      setView((value) => ({
        ...value,
        active: path,
        detailOpen: true,
        tabs: value.tabs.includes(path) ? value.tabs : [...value.tabs, path],
      }));
    };
    if (path === activeRef.current) apply();
    else guardLeave(apply);
  }, [openRequest, guardLeave, revealDirectory]);

  // The View's tabs, open folders and list width are saved with the
  // workspace layout shortly after they change, and at once when it closes.
  const saveRatio = useSavedViewState(view, onViewState);
  const latestView = useRef(view);
  latestView.current = view;
  const latestRatio = useRef(view.ratio);
  const changeRatio = useCallback(
    (value: number) => {
      latestRatio.current = value;
      saveRatio(value);
    },
    [saveRatio],
  );

  // Both back actions restore the list without closing the file or its editor.
  const showsDetail = !standalone && narrow && view.detailOpen;
  useNarrowBack(onBackHandler, showsDetail, () => {
    setView((value) => ({ ...value, detailOpen: false }));
    return true;
  });

  // Reading positions are kept per file.
  const saves = useMemo(
    () =>
      positions === nativeReadingPositions
        ? positionSaves
        : createViewSaves<FilePosition>((key, value) =>
            positions.save(key, value),
          ),
    [positions],
  );
  const activeKey = active && positionKey(hostKey, root, active);
  const saveFailed = useSyncExternalStore(
    saves.subscribe,
    () => !!activeKey && saves.failed(activeKey),
  );
  const loadPosition = useCallback(
    (key: string) => Promise.resolve(saves.pending(key) ?? positions.load(key)),
    [saves, positions],
  );
  const latest = useRef<{ key: string; value: FilePosition } | undefined>(
    undefined,
  );
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const persist = useCallback(() => {
    clearTimeout(saveTimer.current);
    const value = latest.current;
    if (!value) return Promise.resolve();
    return saves.flush(value.key);
  }, [saves]);
  useSaveOnPageHide(persist);
  useEffect(
    () => () => {
      clearTimeout(saveTimer.current);
      persist();
    },
    [persist],
  );
  useEffect(() => {
    if (!activeKey) return;
    let disposed = false;
    clearTimeout(saveTimer.current);
    persist();
    const key = activeKey;
    latest.current = undefined;
    setPosition(undefined);
    void loadPosition(key)
      .catch(() => null)
      .then((stored) => {
        if (disposed) return;
        const value = stored ?? emptyPosition();

        latest.current = { key, value };
        setPosition(value);
      });
    return () => {
      disposed = true;
    };
  }, [loadPosition, activeKey, persist]);
  // Changes apply to the latest position, which may be newer than the last render.
  const updatePosition = useCallback(
    (change: (current: FilePosition) => FilePosition) => {
      if (!latest.current) return;
      const value = change(latest.current.value);
      latest.current = { key: latest.current.key, value };
      saves.stage(latest.current.key, value);
      setPosition(value);
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(persist, 250);
    },
    [persist, saves],
  );

  // A window that closes this View by itself first saves what is pending and
  // takes the View's latest state. An edit that cannot be saved keeps the
  // unsaved-changes dialog open here, and the window stays.
  const flush: FilesFlush = async () => {
    const editor = editorRef.current;
    const state = () => ({ ...latestView.current, ratio: latestRatio.current });
    if (active && editor?.hasPendingChanges()) {
      const saved =
        !editor.hasConflict() && !editor.hasSaveError()
          ? await editor.save(false)
          : false;
      if (!saved || editor.hasPendingChanges()) {
        // Choosing not to save drops the edit, so that the window can close.
        const discard = () => {
          if (editorRef.current?.hasPendingChanges())
            void editorRef.current.reload();
        };
        setPendingLeave({ path: active, action: discard });
        return { ok: false, viewState: state() };
      }
    }
    await persist();
    const viewState = state();
    onViewState?.(viewState);
    return { ok: true, viewState };
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    if (!registerFlush) return;
    registerFlush(() => flushRef.current());
    return () => registerFlush(undefined);
  }, [registerFlush]);

  // The outer tab, an inner file tab and the list menu all capture this
  // panel's current view. Opening a copy never asks to discard an edit.
  const openInNewTab = (
    path?: string,
    showError?: () => void,
    link?: OpenFile,
  ) => {
    if (!webTab) return;
    setTabError(undefined);
    void openFilesTab(t("Loading"), async () => {
      const browserId = currentWebBrowserId();
      if (!browserId) return;
      const editor = editorRef.current;
      // Only the original tab owns the draft. The copy reads what the Host has.
      if (
        !link &&
        (!path || path === active) &&
        editor?.isDirty() &&
        !editor.hasConflict() &&
        !editor.hasSaveError()
      )
        await editor.save(false).catch(() => false);
      const entry = latest.current;
      const tabView = link
        ? readViewState(undefined)
        : filesTabView({ ...view, ratio: latestRatio.current }, path);
      return {
        ...webTab.source,
        browserId,
        hostKey,
        root: link?.root ?? root,
        label: link?.displayPath ?? label,
        standalone: link
          ? link.kind === "directory"
            ? undefined
            : link
          : standalone,
        externalFolder: link ? link.kind === "directory" : externalFolder,
        locale,
        readingView: preferences,
        view: tabView,
        positions: link
          ? {}
          : {
              ...(!webTab.register && webTab.source.positions),
              ...(entry && { [entry.key]: entry.value }),
            },
      };
    }).then((reason) => {
      if (!reason) return;
      setTabError({ reason, path, link });
      if (!visible) showError?.();
    });
  };
  useLayoutEffect(() =>
    webTab?.register?.((showError) => openInNewTab(undefined, showError)),
  );
  const openTabAction = (path: string): MenuAction[] =>
    showNewTabAction
      ? [
          {
            label: t("Open in a new tab"),
            icon: <SquareArrowOutUpRight aria-hidden="true" />,
            action: "file-tab-open-new-tab",
            run: () => openInNewTab(path),
          },
        ]
      : [];

  useEffect(() => {
    if (
      !openRequest ||
      openRequest.kind === "directory" ||
      appliedOpen.current === openRequest.id ||
      !position ||
      openRequest.path !== active ||
      latest.current?.key !== positionKey(hostKey, root, active)
    )
      return;
    appliedOpen.current = openRequest.id;
    if (openRequest.line)
      requestJump(openRequest.path, openRequest.line, openRequest.endLine);
    onFileOpened?.(openRequest.id);
  }, [openRequest, position, active, hostKey, root, requestJump, onFileOpened]);

  // The open file follows changes on the Host without a button.
  useEffect(() => {
    if (!visible) return;
    return transport.watch(
      root,
      standalone ? "file" : "files",
      ({ paths }) => {
        setWatchError(undefined);
        if (!paths) {
          setReadRefresh((value) => value + 1);
        }
        tree.current?.changed(paths);
        const shown = activeRef.current;
        if (!paths || (shown && paths.includes(shown)))
          setInfoRequest((value) => value + 1);
        setGitStatusRequest((value) => value + 1);
      },
      (error) => {
        if (
          independentTab &&
          (error.code === "path_not_found" || error.code === "not_a_directory")
        )
          setRootMissing(true);
        else
          setWatchError(
            error.code === "path_not_found" && !standalone
              ? t("path_not_found")
              : readErrorCopy(error, locale),
          );
      },
    );
  }, [
    transport,
    root,
    visible,
    watchRetry,
    locale,
    standalone,
    independentTab,
  ]);
  useEffect(() => {
    if (standalone) return;
    const stop = connection.subscribeHostEvents((host, event) => {
      if (host === hostKey && event.type === "workspace.files.changed") {
        setSearchRefresh((value) => value + 1);
      }
    });
    return () => {
      stop();
    };
  }, [hostKey, standalone]);
  useEffect(() => {
    if (standalone || externalFolder || !visible) return;
    const controller = new AbortController();
    void (async () => {
      const entries: GitChangeEntry[] = [];
      const count = 512;
      for (let start = 0; ; start += count) {
        const result = await transport.request(
          "git.status",
          { root, start, count },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (!result.isRepository) break;
        entries.push(...result.entries);
        const total = Object.values(result.counts).reduce(
          (sum, n) => sum + n,
          0,
        );
        if (result.entries.length < count || entries.length >= total) break;
      }
      setGitTree(buildGitTreeStatus(entries));
    })().catch(() => {
      if (!controller.signal.aborted) setGitTree(buildGitTreeStatus([]));
    });
    return () => controller.abort();
  }, [transport, root, visible, standalone, externalFolder, gitStatusRequest]);
  useEffect(() => {
    if (!active || !visible) return;
    const controller = new AbortController();
    const updateInfo = (value?: FileInfo) => {
      const editor = editorRef.current;
      if ((!value || !editableFile(value)) && editor?.hasPendingChanges()) {
        editor.markConflict();
        setReplacement(value ?? null);
        return;
      }
      setReplacement(undefined);
      setInfo(value);
    };
    void transport
      .request("files.info", { root, path: active }, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        updateInfo(value);
        setInfoError(undefined);
      })
      .catch((cause: unknown) => {
        if (
          controller.signal.aborted ||
          isAbort(cause) ||
          cause instanceof ReadConnectionLost
        )
          return;
        if (cause instanceof ReadError && cause.code === "path_not_found") {
          updateInfo();
          setInfoError({
            message: t("File not found"),
            missing: true,
          });
        } else {
          const message = readErrorCopy(cause, locale);
          setInfoError(message ? { message, missing: false } : undefined);
        }
      });
    return () => controller.abort();
  }, [transport, root, active, visible, infoRequest, locale, standalone]);
  useEffect(() => {
    setInfo((current) => (current?.path === active ? current : undefined));
    setReplacement(undefined);
    setJumpRequest((jump) => (jump?.path === active ? jump : undefined));
    setInfoError(undefined);
    setMobileEditing(false);
    setInitialMarkdown(undefined);
    setEditorStatus(undefined);
    setEditorInfo(undefined);
    setReadLanguage(undefined);
    setDimensions(undefined);
  }, [active]);

  useLayoutEffect(() => {
    // Reveal the whole active tab after selecting it or rotating the device.
    // scrollIntoView would also move the workspace's clipped containers.
    const list = strip.current;
    const tab = active && tabRefs.current.get(active)?.parentElement;
    if (!list || !tab) return;
    const reveal = () => {
      const bounds = list.getBoundingClientRect();
      const tabBounds = tab.getBoundingClientRect();
      if (tabBounds.right > bounds.right)
        list.scrollLeft += tabBounds.right - bounds.right;
      else if (tabBounds.left < bounds.left)
        list.scrollLeft -= bounds.left - tabBounds.left;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    reveal();
    return () => observer.disconnect();
  }, [active, view.detailOpen, standalone]);

  const openDirect = (path: string) => {
    setView((current) => ({
      ...current,
      tabs: current.tabs.includes(path)
        ? current.tabs
        : [...current.tabs, path],
      active: path,
      detailOpen: true,
    }));
  };
  const open = (path: string) => {
    if (path === active) {
      openDirect(path);
      return;
    }
    guardLeave(() => openDirect(path));
  };
  const selectTab = (path: string, focus = false) => {
    const run = () => {
      setView((value) => ({
        ...value,
        active: path,
        detailOpen: true,
      }));
      if (focus) tabRefs.current.get(path)?.focus({ preventScroll: true });
    };
    if (path === active) run();
    else guardLeave(run);
  };
  const close = (path: string, restoreFocus = false) => {
    const run = () => {
      setView((current) => {
        const tabs = current.tabs.filter((item) => item !== path);
        const index = current.tabs.indexOf(path);
        const nextActive =
          current.active === path
            ? (tabs[Math.min(index, tabs.length - 1)] ?? undefined)
            : current.active;
        if (restoreFocus && nextActive) pendingFocusTab.current = nextActive;
        return {
          ...current,
          tabs,
          active: nextActive,
          detailOpen: current.detailOpen && Boolean(nextActive),
        };
      });
    };
    if (path === active) guardLeave(run);
    else run();
  };
  const closeTabs = (
    path: string,
    mode: "others" | "right" | "left" | "all",
  ) => {
    const run = () => {
      setView((current) => {
        const index = current.tabs.indexOf(path);
        const tabs = current.tabs.filter((item, itemIndex) => {
          if (mode === "all") return false;
          if (mode === "others") return item === path;
          return mode === "right" ? itemIndex <= index : itemIndex >= index;
        });
        const nextActive =
          current.active && tabs.includes(current.active)
            ? current.active
            : tabs.includes(path)
              ? path
              : undefined;
        return {
          ...current,
          tabs,
          active: nextActive,
          detailOpen: current.detailOpen && Boolean(nextActive),
        };
      });
    };
    const index = view.tabs.indexOf(path);
    const activeIndex = active ? view.tabs.indexOf(active) : -1;
    const closesActive =
      active !== undefined &&
      (mode === "all" ||
        (mode === "others" && active !== path) ||
        (mode === "right" && activeIndex > index) ||
        (mode === "left" && activeIndex < index));
    if (closesActive) guardLeave(run);
    else run();
  };

  const current = info?.path === active ? info : undefined;
  const markdown = isMarkdown(active) && current?.kind === "text";
  const [initialMarkdown, setInitialMarkdown] = useState<string>();
  useEffect(() => {
    if (!activeKey || !markdown || !position) return;
    if (initialMarkdown === activeKey) return;
    setInitialMarkdown(activeKey);
    if (current.sizeBytes === 0) {
      updatePosition((value) => ({ ...value, source: true }));
      if (coarsePointer) setMobileEditing(true);
    }
  }, [
    activeKey,
    markdown,
    position,
    current,
    coarsePointer,
    updatePosition,
    initialMarkdown,
  ]);
  const tooLarge =
    markdown && (current?.sizeBytes ?? 0) > MAX_RENDERED_MARKDOWN_BYTES;
  const markdownLabel = tooLarge
    ? t("Large documents are shown as source")
    : position?.source
      ? t("Show rendered")
      : t("Show source");
  const rendered =
    markdown &&
    !tooLarge &&
    position &&
    !position.source &&
    (current.sizeBytes !== 0 || initialMarkdown === activeKey);
  const jump = jumpRequest?.path === active ? jumpRequest : undefined;
  const appliedJump = useRef<number>(undefined);
  // Search and Terminal links may arrive before the saved mode or the file size.
  useEffect(() => {
    if (!jump || !current || !position || appliedJump.current === jump.id)
      return;
    appliedJump.current = jump.id;
    updatePosition((value) =>
      rendered
        ? { ...value, markdown: { ...value.markdown, line: jump.line } }
        : { ...value, ...sourceJumpPosition(jump, current.lineCount) },
    );
  }, [jump, current, position, rendered, updatePosition]);
  const isFallbackReadOnly = Boolean(
    current &&
    fallbackReadOnly &&
    fallbackReadOnly.path === current.path &&
    fallbackReadOnly.revision === current.revision,
  );
  const canEditText = Boolean(
    current && editableFile(current) && !rendered && !isFallbackReadOnly,
  );
  const { Surface: MarkdownSurface, fallback: markdownFallback } =
    useLazySurface(loadMarkdown, Boolean(rendered), t);
  const { Surface: CodeEditorSurface, fallback: editorFallback } =
    useLazySurface(loadEditor, Boolean(position) && canEditText, t);
  const readOnlyFallback = Boolean(
    current &&
    current.kind === "text" &&
    !rendered &&
    !canEditText &&
    (current.lineCount ?? 0) > 0,
  );
  // Previews and read-only surfaces do not decode an editable document. Ask for
  // the available text attributes without transferring the file contents again.
  const readOnlyPath =
    current?.kind === "text" && !canEditText ? current.path : undefined;
  const readOnlyRevision = readOnlyPath ? current?.revision : undefined;
  const [readAttributes, setReadAttributes] = useState<{
    path: string;
    revision?: string;
    text?: FilePropertiesText;
  }>();
  useEffect(() => {
    if (!readOnlyPath || !visible) return;
    const controller = new AbortController();
    void transport
      .request(
        "files.properties",
        { root, path: readOnlyPath },
        controller.signal,
      )
      .then((value) => {
        if (!controller.signal.aborted)
          setReadAttributes({
            path: readOnlyPath,
            revision: readOnlyRevision,
            text: value.text,
          });
      })
      .catch(() => {
        // File info still supplies the size, modification time and line count.
      });
    return () => controller.abort();
  }, [root, transport, readOnlyPath, readOnlyRevision, visible]);
  const readText =
    readAttributes?.path === readOnlyPath &&
    readAttributes?.revision === readOnlyRevision
      ? readAttributes?.text
      : undefined;
  const textual =
    current?.kind === "text" && (canEditText || (current.lineCount ?? 0) > 0);
  const editorActions = useExternalEditorActions(hostKey, t);
  useEditorBuffer(
    hostKey,
    canEditText ? current?.absolutePath : undefined,
    editorRef,
  );
  const currentPosition = () => {
    if (current?.kind !== "text") return;
    if (canEditText) return editorRef.current?.editorPosition();
    if (!current.lineCount || !position) return;
    if (rendered) return { line: position.markdown.line };
    const selected = position.selection;
    return {
      line:
        (selected ? Math.min(selected.start, selected.end) : position.top) + 1,
    };
  };
  const fileActions = (path: string) =>
    editorActions(
      current?.path === path
        ? current.absolutePath
        : (standalone?.absolutePath ?? joinHostPath(root, path)),
      current?.path === path && current.kind === "directory"
        ? "folder"
        : "file",
      path === active ? currentPosition : undefined,
    );
  const menuActions: MenuAction[] = [
    ...(active ? [saveAction(active), ...fileActions(active)] : []),
    ...(onFileHistory && current
      ? [
          {
            label: t("File history"),
            icon: <History />,
            action: "file-history",
            run: () => onFileHistory(current.absolutePath),
          },
        ]
      : []),
  ];

  const rewritePath = (value: string, from: string, to: string) =>
    value === from
      ? to
      : value.startsWith(`${from}/`)
        ? `${to}${value.slice(from.length)}`
        : value;
  const matchesPath = (value: string, removed: string) =>
    value === removed || value.startsWith(`${removed}/`);
  const createEntry = async (
    relativePath: string,
    kind: "file" | "directory",
  ) => {
    try {
      const created = await transport.request("files.create", {
        root,
        path: relativePath,
        kind,
      });
      setManageError(undefined);
      tree.current?.changed();
      tree.current?.reveal(created.path);
      if (kind === "file") open(created.path);
      return undefined;
    } catch (error) {
      return fileManageErrorCopy(error, locale);
    }
  };
  const applyRename = async (from: string, to: string) => {
    try {
      const renamed = await transport.request("files.rename", {
        root,
        from,
        to,
      });
      setManageError(undefined);
      persist();
      const previous = active && matchesPath(active, from) ? active : from;
      const storedPosition =
        latest.current?.key === positionKey(hostKey, root, previous)
          ? latest.current.value
          : await loadPosition(positionKey(hostKey, root, previous)).catch(
              () => null,
            );
      if (storedPosition) {
        await saves.save(
          positionKey(hostKey, root, rewritePath(previous, from, renamed.path)),
          storedPosition,
        );
      }
      setView((current) => {
        const tabs = current.tabs.map((tab) =>
          rewritePath(tab, from, renamed.path),
        );
        const nextActive = current.active
          ? rewritePath(current.active, from, renamed.path)
          : undefined;
        const expanded = current.expanded.map((folder) =>
          rewritePath(folder, from, renamed.path),
        );
        return { ...current, tabs, active: nextActive, expanded };
      });
      tree.current?.renamed(from, renamed.path);
      tree.current?.reveal(renamed.path);
      return undefined;
    } catch (error) {
      return fileManageErrorCopy(error, locale);
    }
  };
  const renameEntry = (from: string, to: string) => {
    // Moving a parent remounts the editor just like moving the file itself.
    if (!active || !matchesPath(active, from)) return applyRename(from, to);
    return new Promise<string | undefined>((resolve) => {
      guardLeave(
        () => void applyRename(from, to).then(resolve),
        () => resolve(undefined),
      );
    });
  };
  const duplicateEntry = async (entry: FileEntry) => {
    try {
      const copied = await transport.request("files.duplicate", {
        root,
        path: entry.path,
      });
      setManageError(undefined);
      tree.current?.changed();
      tree.current?.reveal(copied.path);
    } catch (error) {
      setManageError(fileManageErrorCopy(error, locale));
    }
  };
  const deleteEntry = async (path: string) => {
    try {
      await transport.request("files.delete", { root, path });
      setManageError(undefined);
      setView((current) => {
        const tabs = current.tabs.filter((tab) => !matchesPath(tab, path));
        const activeRemoved = current.active
          ? matchesPath(current.active, path)
          : false;
        const nextActive = activeRemoved ? tabs.at(-1) : current.active;
        const expanded = current.expanded.filter(
          (folder) => !matchesPath(folder, path),
        );
        return {
          ...current,
          tabs,
          active: nextActive,
          detailOpen: current.detailOpen && Boolean(nextActive),
          expanded,
        };
      });
      tree.current?.changed();
      return undefined;
    } catch (error) {
      return fileManageErrorCopy(error, locale);
    }
  };
  const moveEntry = (from: string, targetFolder: string) => {
    const name = fileName(from);
    const to = targetFolder ? `${targetFolder}/${name}` : name;
    return renameEntry(from, to);
  };
  const excludeErrorCopy = (error: unknown) =>
    error instanceof ReadConnectionLost
      ? t("Could not connect to the Host.")
      : t("Could not update the exclude patterns.");
  const excludeEntry = async (entry: FileEntry) => {
    const normalized = normalizeFileExcludePattern(entry.path);
    if (!isValidFileExcludePattern(normalized)) {
      setManageError(t("This path cannot be used as an exclude pattern."));
      return;
    }
    const requestId = ++excludeRequestId.current;
    try {
      const settings = await transport.request("workspace.files.get", {
        path: root,
      });
      if (requestId !== excludeRequestId.current) return;
      const previousExclude = settings.exclude;
      const active = resolveEffectiveFilesExclude(previousExclude);
      const nextActive = active.includes(normalized)
        ? active
        : [...active, normalized];
      const nextExclude = buildFilesExcludeOverrides(nextActive);
      if (
        nextActive.length > FILES_EXCLUDE_MAX_ENTRIES ||
        Object.keys(nextExclude).length > FILES_EXCLUDE_MAX_ENTRIES
      ) {
        setManageError(
          t("You can register up to {max} exclude patterns.").replace(
            "{max}",
            String(FILES_EXCLUDE_MAX_ENTRIES),
          ),
        );
        return;
      }
      await transport.request("workspace.files.set", {
        path: root,
        exclude: nextExclude,
      });
      if (requestId !== excludeRequestId.current) return;
      setManageError(undefined);
      excludeToastHovered.current = false;
      setExcludeToast({
        id: requestId,
        path: normalized,
        previousExclude,
      });
      tree.current?.changed();
      setSearchRefresh((value) => value + 1);
    } catch (error) {
      if (requestId !== excludeRequestId.current) return;
      setManageError(excludeErrorCopy(error));
    }
  };
  const undoExclude = async () => {
    if (!excludeToast || excludeUndoing) return;
    const { previousExclude } = excludeToast;
    const requestId = ++excludeRequestId.current;
    setExcludeUndoing(true);
    try {
      await transport.request("workspace.files.set", {
        path: root,
        exclude: previousExclude,
      });
      if (requestId !== excludeRequestId.current) return;
      setManageError(undefined);
      dismissExcludeToast();
      tree.current?.changed();
      setSearchRefresh((value) => value + 1);
    } catch (error) {
      if (requestId !== excludeRequestId.current) return;
      setManageError(excludeErrorCopy(error));
    } finally {
      setExcludeUndoing(false);
    }
  };
  const bulkTabActions = (path: string, index: number): MenuAction[] => [
    {
      label: t("Close Others"),
      action: "file-tab-close-others",
      disabled: view.tabs.length === 1,
      run: () => closeTabs(path, "others"),
    },
    {
      label: t("Close to the Right"),
      action: "file-tab-close-right",
      disabled: index === view.tabs.length - 1,
      run: () => closeTabs(path, "right"),
    },
    {
      label: t("Close to the Left"),
      action: "file-tab-close-left",
      disabled: index === 0,
      run: () => closeTabs(path, "left"),
    },
    {
      label: t("Close All"),
      action: "file-tab-close-all",
      run: () => closeTabs(path, "all"),
    },
  ];
  const openFiles = (fromTree: boolean) => (
    <OpenFiles
      fromTree={fromTree}
      root={root}
      tabs={view.tabs}
      active={active}
      dirty={editorStatus?.dirty}
      locale={locale}
      onSelect={selectTab}
      onClose={close}
      bulkActions={
        active ? bulkTabActions(active, view.tabs.indexOf(active)) : []
      }
    />
  );
  const sortChoices = (
    <DropdownMenuRadioGroup
      value={sortOrder}
      onValueChange={(value) =>
        update({ filesSortOrder: value === "modified" ? "modified" : "name" })
      }
    >
      <DropdownMenuRadioItem value="name">
        {t("Sort by name")}
      </DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="modified">
        {t("Sort by date modified")}
      </DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
  );
  const openFilter = () => {
    setSearchOpen(false);
    tree.current?.openFilter();
  };
  const toggleSearch = () => {
    if (!searchOpen) setSearchFocus((value) => value + 1);
    setSearchOpen(!searchOpen);
  };
  const actions: Record<Exclude<ToolbarAction, "sort">, MenuAction> = {
    search: {
      action: "open-workspace-search",
      label: t("Search in workspace"),
      icon: <Search />,
      run: toggleSearch,
      transfersFocus: !searchOpen,
    },
    filter: {
      action: "open-file-filter",
      label: t("Filter by file name"),
      icon: <ListFilter />,
      run: openFilter,
      transfersFocus: true,
    },
    newFile: {
      action: "files-toolbar-new-file",
      label: t("New file…"),
      icon: <FilePlus />,
      run: () => setCreateTarget({ parentFolder: "", kind: "file" }),
    },
    newFolder: {
      action: "files-toolbar-new-folder",
      label: t("New folder…"),
      icon: <FolderPlus />,
      run: () => setCreateTarget({ parentFolder: "", kind: "directory" }),
    },
    reload: {
      action: "files-toolbar-reload",
      label: t("Reload"),
      icon: <RotateCw />,
      run: () => {
        tree.current?.refresh();
        setInfoRequest((value) => value + 1);
        setGitStatusRequest((value) => value + 1);
      },
    },
    collapse: {
      action: "files-toolbar-collapse-all",
      label: t("Collapse all"),
      icon: <ChevronsDownUp />,
      run: () => tree.current?.collapseAll(),
    },
  };
  const toolbarButton = (name: ToolbarAction) => {
    const item =
      name === "sort"
        ? {
            action: "sort-files",
            label: t("Sort"),
            icon: <ArrowUpDown />,
            run: undefined,
          }
        : actions[name];
    const visible = direct.has(name);
    return (
      <Button
        variant="ghost"
        size="icon-xs"
        className={cn(
          !visible && "invisible absolute",
          name === "sort" && sortOrder === "modified" && "text-primary",
          name === "search" &&
            "aria-pressed:bg-accent aria-pressed:text-accent-foreground",
        )}
        inert={!visible}
        aria-label={item.label}
        aria-pressed={name === "search" ? searchOpen : undefined}
        title={item.label}
        data-iori-action={visible ? item.action : undefined}
        data-toolbar-action={name}
        onClick={item.run}
      >
        {item.icon}
      </Button>
    );
  };
  const menuItem = (name: keyof typeof actions) => {
    if (direct.has(name)) return null;
    const item = actions[name];
    return (
      <DropdownMenuItem
        data-iori-action={item.action}
        onSelect={() => {
          if (item.transfersFocus) openAfterMenu.current = item.run;
          else void item.run();
        }}
      >
        {item.icon}
        {item.label}
      </DropdownMenuItem>
    );
  };
  const list = (
    <>
      <div
        className="flex h-9 min-w-0 flex-none items-center gap-0 px-1 mobile:h-11 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:gap-0.5 [@media(pointer:coarse)]:px-1.5"
        data-iori-part="files-list-header"
      >
        <WorktreePicker
          label={label}
          labelClassName="max-w-40"
          root={root}
          worktrees={worktrees}
          onSelect={
            onSelectWorktree && !registerGuard
              ? (path) => guardLeave(() => onSelectWorktree(path))
              : onSelectWorktree
          }
          field="files-worktree"
        />
        <div
          ref={measure}
          className="relative flex min-w-0 flex-1 items-center justify-end gap-[inherit]"
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              {toolbarButton("sort")}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">{sortChoices}</DropdownMenuContent>
          </DropdownMenu>
          {toolbarButton("newFile")}
          {toolbarButton("newFolder")}
          {toolbarButton("reload")}
          {toolbarButton("collapse")}
          {toolbarButton("filter")}
          {toolbarButton("search")}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t("More actions")}
              title={t("More actions")}
              data-iori-action="files-toolbar-more"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              preserveEditorDialogFocus(event);
              const open = openAfterMenu.current;
              if (!open) return;
              openAfterMenu.current = undefined;
              event.preventDefault();
              open();
            }}
          >
            {menuItem("filter")}
            {menuItem("search")}
            {!direct.has("filter") && <DropdownMenuSeparator />}
            {menuItem("newFile")}
            {menuItem("newFolder")}
            {menuItem("reload")}
            {!direct.has("sort") &&
              (coarsePointer || isMobile || narrow ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>{t("Sort")}</DropdownMenuLabel>
                  {sortChoices}
                  <DropdownMenuSeparator />
                </>
              ) : (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger
                    data-iori-action="sort-files"
                    className={cn(sortOrder === "modified" && "text-primary")}
                  >
                    <ArrowUpDown />
                    {t("Sort")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>{sortChoices}</DropdownMenuSubContent>
                </DropdownMenuSub>
              ))}
            {menuItem("collapse")}
            {!direct.has("collapse") && <DropdownMenuSeparator />}
            <EditorMenuItems actions={editorActions(root, "folder")} dropdown />
            {uploads.folderActions("", true).map((item) => (
              <DropdownMenuItem
                key={item.action}
                data-iori-action={item.action}
                disabled={item.disabled}
                onSelect={item.run}
              >
                {item.icon}
                {item.label}
              </DropdownMenuItem>
            ))}
            {showNewTabAction && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  data-iori-action="files-toolbar-open-new-tab"
                  onSelect={() => openInNewTab()}
                >
                  <SquareArrowOutUpRight />
                  {t("Open in a new tab")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {manageError && (
        <ReadingError
          retryLabel={t("Close")}
          action="files-manage-error-dismiss"
          onRetry={() => setManageError(undefined)}
        >
          {manageError}
        </ReadingError>
      )}
      {searchOpen && (
        <WorkspaceSearchPane
          folder={searchFolder}
          onClearFolder={() => setSearchFolder(undefined)}
          locale={locale}
          focusRequest={searchFocus}
          connected={connected}
          refreshRevision={searchRefresh}
          searchWorkspace={(params, signal) =>
            transport.request(
              "files.searchWorkspace",
              { root, ...params },
              signal,
            )
          }
          onSelectMatch={(path, line) => {
            const navigate = () => {
              openDirect(path);
              tree.current?.reveal(path);
              requestJump(path, line);
            };
            if (path === active) navigate();
            else guardLeave(navigate);
          }}
          onClose={() => setSearchOpen(false)}
        />
      )}
      <div
        className={
          searchOpen ? "hidden" : "flex min-h-0 flex-1 flex-col overflow-hidden"
        }
      >
        <FileTree
          connected={connected}
          onMissingRoot={
            independentTab ? () => setRootMissing(true) : undefined
          }
          onSave={(path) => void save(path)}
          onPut={uploads.put}
          folderActions={uploads.folderActions}
          onFolderDrop={uploads.folderError}
          handle={tree}
          transport={transport}
          root={root}
          hostKey={hostKey}
          locale={locale}
          selected={active}
          onOpen={open}
          expanded={view.expanded}
          onExpanded={(expanded) =>
            setView((value) => ({ ...value, expanded }))
          }
          gitStatusByPath={externalFolder ? undefined : gitTree.fileStatus}
          gitModifiedDirs={externalFolder ? undefined : gitTree.modifiedDirs}
          sortOrder={sortOrder}
          onProperties={showProperties}
          onCreate={(parentFolder, kind) =>
            setCreateTarget({ parentFolder, kind })
          }
          onRename={(entry) =>
            setRenameTarget({
              path: entry.path,
              name: entry.name,
              isDirectory: isDirectory(entry),
            })
          }
          onDuplicate={(entry) => void duplicateEntry(entry)}
          onDelete={(entry) =>
            setDeleteTarget({
              path: entry.path,
              name: entry.name,
              isDirectory: isDirectory(entry),
              isSymlink: entry.kind === "symlink",
            })
          }
          onRequestMove={setMoveTarget}
          onMove={(from, targetFolder) => {
            void moveEntry(from, targetFolder).then((error) => {
              if (error) setManageError(error);
            });
          }}
          onOpenDiff={onOpenDiff}
          onFileHistory={onFileHistory}
          onSendPathToTerminal={onSendPathToTerminal}
          onOpenTerminalInFolder={onOpenTerminalInFolder}
          revealInFileManager={revealInFileManager}
          onExcludeFromList={
            !standalone && !externalFolder
              ? (entry) => void excludeEntry(entry)
              : undefined
          }
          onFindInFolder={(folder) => {
            setSearchFolder(folder);
            setSearchOpen(true);
            setSearchFocus((value) => value + 1);
            setView((value) => ({
              ...value,
              listOpen: true,
              detailOpen: false,
            }));
          }}
        />
      </div>
      {narrow && openFiles(true)}
      {uploads.controls}
    </>
  );

  const waiting =
    connected && Boolean(active) && !infoError && (!current || !position);
  // While the next file is being read, its header and information bar keep the
  // controls of the last file in place, disabled.
  if (current && position)
    lastControls.current = {
      info: current,
      markdown,
      markdownLabel,
      tooLarge,
      rendered: Boolean(rendered),
      source: Boolean(position.source),
      editable: canEditText,
      textual,
    };
  else if (!waiting) lastControls.current = undefined;
  const controls = lastControls.current;

  // Reserve the status width so autosave cannot move the toolbar to a new line.
  const savingStatus = controls?.editable && (
    <span
      className={cn(
        "px-1.5 text-2xs text-muted-foreground",
        !editorStatus?.saving && "invisible",
      )}
      data-iori-part="file-edit-status"
    >
      {t("Saving")}
    </span>
  );
  const sourceControls = (
    <>
      {controls?.editable && coarsePointer && (
        <Button
          variant={mobileEditing ? "secondary" : "ghost"}
          className="gap-1 px-2"
          data-iori-action="file-toggle-edit"
          aria-pressed={mobileEditing}
          disabled={waiting}
          onClick={() => {
            if (mobileEditing) {
              void editorRef.current?.save(false);
              setMobileEditing(false);
            } else {
              setMobileEditing(true);
            }
          }}
        >
          {mobileEditing ? (
            <>
              <Check className="size-3.5" aria-hidden="true" />
              {t("Done")}
            </>
          ) : (
            <>
              <Pencil className="size-3.5" aria-hidden="true" />
              {t("Edit")}
            </>
          )}
        </Button>
      )}
      {controls?.textual && !controls.rendered && (
        <Button
          variant="ghost"
          size="icon"
          className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          data-iori-action="file-wrap"
          aria-pressed={wrap}
          disabled={waiting}
          aria-label={t("Wrap lines")}
          title={t("Wrap lines")}
          onClick={() => update({ filesWrap: !wrap })}
        >
          <WrapText />
        </Button>
      )}
    </>
  );

  const header = active && (
    <div
      className="@container/file-header flex min-h-9 min-w-0 flex-none flex-wrap items-center gap-x-1 border-b border-border px-1.5 mobile:min-h-11 pointer-coarse:min-h-11"
      data-iori-part="file-header"
    >
      <PathMenu
        path={current?.absolutePath ?? active}
        onProperties={(trigger) => showProperties(active, trigger)}
        relativePath={standalone ? undefined : active}
        locale={locale}
        actions={[
          ...(standalone ? openTabAction(active) : []),
          ...fileActions(active),
          ...revealAction(
            current?.absolutePath ??
              standalone?.absolutePath ??
              joinHostPath(root, active),
          ),
          saveAction(active),
        ]}
      >
        <nav
          className="grid min-h-7 min-w-[min(8rem,50%)] flex-1 grid-cols-1 items-center px-1 text-xs whitespace-nowrap text-muted-foreground mobile:min-h-touch pointer-coarse:min-h-touch"
          tabIndex={-1}
          title={standalone?.absolutePath ?? active}
          aria-label={t("Path")}
        >
          {standalone ? (
            <MiddleEllipsis
              text={standalone.displayPath}
              className="min-w-0 overflow-hidden text-xs text-muted-foreground"
            />
          ) : (
            <BreadcrumbPath
              path={active}
              locale={locale}
              onSelectDirectory={revealDirectory}
            />
          )}
        </nav>
      </PathMenu>
      {controls?.markdown ? (
        // Keep the shared toolbar on the first line when editing controls wrap.
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-1 empty:hidden @max-lg/file-header:order-last @max-lg/file-header:basis-full">
          {savingStatus}
          {sourceControls}
        </div>
      ) : (
        savingStatus
      )}
      <div
        className={cn(
          "ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-1",
          controls?.markdown &&
            "min-h-9 mobile:min-h-11 pointer-coarse:min-h-11",
        )}
      >
        {!controls?.markdown && sourceControls}
        {controls?.markdown && (
          <Button
            variant="ghost"
            size="icon"
            className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            data-iori-action="markdown-source"
            aria-pressed={controls.source || controls.tooLarge}
            disabled={waiting || controls.tooLarge || !position}
            title={controls.markdownLabel}
            aria-label={controls.markdownLabel}
            onClick={() => {
              const toggle = () => {
                if (position?.source) setJumpRequest(undefined);
                updatePosition((value) =>
                  value.source
                    ? {
                        ...value,
                        source: false,
                        markdown: { ...value.markdown, line: value.top + 1 },
                      }
                    : {
                        ...value,
                        source: true,
                        ...(jump
                          ? sourceJumpPosition(jump, current?.lineCount)
                          : {
                              top: Math.max(0, value.markdown.line - 1),
                              selection: undefined,
                            }),
                        match: undefined,
                      },
                );
              };
              if (position?.source) guardLeave(toggle);
              else toggle();
            }}
          >
            {controls.source || controls.tooLarge ? <Eye /> : <Code />}
          </Button>
        )}
        {onFileHistory && controls && (
          <Button
            variant="ghost"
            size="icon"
            data-iori-action="file-history"
            aria-label={t("File history")}
            title={t("File history")}
            disabled={waiting}
            onClick={() => current && onFileHistory(current.absolutePath)}
          >
            <History />
          </Button>
        )}
        {controls?.info.kind === "image" && (
          <div
            ref={setImageTools}
            inert={waiting}
            className="ml-auto max-w-full"
          />
        )}
        {controls?.textual && (
          <Button
            variant="ghost"
            size="icon"
            data-iori-action="open-find"
            aria-label={t("Find")}
            title={shortcutTitle(t, t("Find"), "Ctrl+F")}
            disabled={waiting}
            onClick={() => request("find")}
          >
            <Search />
          </Button>
        )}
      </div>
    </div>
  );

  const fileError = infoError && (
    <ReadingError
      centered={!current}
      retryLabel={
        infoError.missing || (standalone && !current) ? t("Reload") : t("Retry")
      }
      action="file-retry"
      onRetry={() => setInfoRequest((value) => value + 1)}
    >
      {infoError.message}
    </ReadingError>
  );
  // Files of one kind share a surface. While the next file is being read, the
  // last surface stays mounted but hidden, without its callbacks or requests.
  if (current && position) {
    const kind =
      canEditText && CodeEditorSurface
        ? "editor"
        : current.kind === "image"
          ? "image"
          : readOnlyFallback
            ? "text"
            : undefined;
    lastSurface.current = kind && { kind, info: current, position };
  } else if (!waiting) lastSurface.current = undefined;
  const shownSurface = lastSurface.current;
  const surfaceKind = shownSurface?.kind;
  // A late scroll or search result must not move another file's position.
  const surfaceKey =
    shownSurface && positionKey(hostKey, root, shownSurface.info.path);
  const onSurfacePosition = (value: TextPosition) => {
    if (latest.current?.key === surfaceKey)
      updatePosition((current) => ({ ...current, ...value }));
  };
  let surface: React.ReactNode = null;
  let body: React.ReactNode = null;
  if (shownSurface && surfaceKind === "editor" && CodeEditorSurface)
    surface = (
      <CodeEditorSurface
        handle={editorRef}
        suspended={waiting}
        transport={transport}
        root={root}
        info={shownSurface.info}
        refresh={readRefresh}
        position={shownSurface.position}
        onPosition={onSurfacePosition}
        wrap={wrap}
        locale={locale}
        editing={!coarsePointer || mobileEditing}
        onEditingChange={(next) => {
          if (coarsePointer) setMobileEditing(next);
        }}
        findRequest={findRequest}
        replaceRequest={replaceRequest}
        goToRequest={goToRequest}
        jumpRequest={waiting ? undefined : jump}
        extraActions={menuActions}
        saveFile={(params) =>
          transport.request("files.write", {
            root,
            path: shownSurface.info.path,
            ...params,
          })
        }
        onFileInfo={setEditorInfo}
        onReloadReplacement={
          replacement === undefined
            ? undefined
            : () => {
                setEditorStatus(undefined);
                setInfo(replacement ?? undefined);
                setReplacement(undefined);
              }
        }
        onSaved={(result, lineCount) => {
          if (result.sizeBytes > MAX_EDIT_BYTES) setEditorStatus(undefined);
          setReplacement(undefined);
          setInfoError(undefined);
          setInfo((prev) =>
            prev && prev.path === shownSurface.info.path
              ? {
                  ...prev,
                  revision: result.revision,
                  sizeBytes: result.sizeBytes,
                  lineCount,
                  modifiedAtMs: result.modifiedAtMs,
                }
              : prev,
          );
          setGitStatusRequest((value) => value + 1);
        }}
        onStatusChange={setEditorStatus}
        onFallbackReadOnly={(reason) =>
          setFallbackReadOnly({
            reason,
            path: shownSurface.info.path,
            revision: shownSurface.info.revision,
          })
        }
      />
    );
  else if (shownSurface && surfaceKind === "text")
    surface = (
      <TextSurface
        onLanguage={waiting ? undefined : setReadLanguage}
        jumpRequest={waiting ? undefined : jump}
        transport={transport}
        root={root}
        info={shownSurface.info}
        refresh={readRefresh}
        position={shownSurface.position}
        onPosition={onSurfacePosition}
        wrap={wrap}
        locale={locale}
        findRequest={findRequest}
        goToRequest={goToRequest}
        extraActions={menuActions}
      />
    );
  else if (shownSurface && surfaceKind === "image") {
    surface = (
      <ImageSurface
        toolsContainer={imageTools}
        onDimensionsChange={waiting ? undefined : setDimensions}
        transport={transport}
        root={root}
        info={shownSurface.info}
        refresh={readRefresh}
        locale={locale}
      />
    );
    if (fileActions(shownSurface.info.path).length)
      surface = (
        <PathMenu
          locale={locale}
          path={shownSurface.info.absolutePath}
          actions={menuActions}
        >
          <div className="flex min-h-0 flex-1 flex-col">{surface}</div>
        </PathMenu>
      );
  }
  if (!connected && (!current || !position))
    body = <ReadingEmpty title={t("Disconnected")} />;
  else if (!active)
    body = <ReadingEmpty title={t("Choose a file from the file tree")} />;
  else if (infoError && !current) body = fileError;
  else if (!current || !position)
    body = <ReadingLoading label={t("Loading")} rows={6} />;
  else if (rendered && MarkdownSurface)
    body = (
      <MarkdownSurface
        hostKey={hostKey}
        transport={transport}
        root={root}
        info={current}
        refresh={readRefresh}
        position={position.markdown}
        jumpRequest={jump}
        onClearJump={() => setJumpRequest(undefined)}
        onPosition={(markdownPosition) =>
          updatePosition((current) => ({
            ...current,
            markdown: markdownPosition,
          }))
        }
        onOpen={open}
        standalone={Boolean(standalone)}
        onOpenFile={
          onOpenFile ??
          (webTab && standalone
            ? (file) => openInNewTab(undefined, undefined, file)
            : undefined)
        }
        locale={locale}
        findRequest={findRequest}
        extraActions={menuActions}
      />
    );
  else if (rendered) body = markdownFallback;
  else if (canEditText) body = surface ? null : editorFallback;
  else if (current.kind === "text" && current.lineCount === 0)
    body = <ReadingEmpty title={t("This file is empty")} state="empty-file" />;
  else if (current.kind === "text")
    body = (
      <>
        {readOnlyFallback && (
          <div
            className="flex flex-none items-center gap-2 border-b border-border-subtle bg-muted/40 px-3 py-1 text-2xs text-muted-foreground"
            data-iori-part="file-readonly-notice"
          >
            <span className="font-medium text-foreground">
              {t("Read-only")}
            </span>
            <span>
              {current.symlinkTarget
                ? t("Files opened through symbolic links cannot be edited.")
                : fallbackReadOnly?.reason === "invalid_utf8" &&
                    isFallbackReadOnly
                  ? t("This file contains invalid UTF-8.")
                  : fallbackReadOnly?.reason === "long_line" &&
                      isFallbackReadOnly
                    ? t("This file contains a line too long to edit.")
                    : t("This file is too large to edit.")}
            </span>
          </div>
        )}
      </>
    );
  else if (current.kind === "image") body = null;
  else if (current.kind === "symlink")
    body = (
      <ReadingEmpty
        state={`link-${current.symlinkTarget ?? "unknown"}`}
        title={
          current.symlinkTarget === "outside_root"
            ? t("This link points outside the open folder.")
            : t("This link's target no longer exists.")
        }
      />
    );
  else if (current.kind === "directory")
    body = <ReadingEmpty title={t("This is a folder")} />;
  else
    body = (
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-auto p-4">
        <div className="my-auto">
          <ReadingEmpty
            compact
            state={
              current.kind === "binary" ? "binary-file" : "unsupported-file"
            }
            title={
              current.kind === "binary"
                ? t("This file cannot be shown as text")
                : t("This format cannot be displayed")
            }
            description={[
              current.mimeType,
              current.sizeBytes === undefined
                ? undefined
                : formatBytes(current.sizeBytes, locale),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
          <div className="flex flex-wrap justify-center gap-2">
            {[
              saveAction(current.path),
              ...fileActions(current.path).slice(0, 1),
            ].map((action) => (
              <Button
                key={action.action}
                variant="outline"
                disabled={action.disabled}
                onClick={(event) =>
                  action.openInEditor
                    ? action.openInEditor(undefined, event.currentTarget)
                    : void action.run()
                }
              >
                {action.icon}
                {action.label}
              </Button>
            ))}
          </div>
        </div>
      </div>
    );

  if (surface)
    body = (
      <>
        {body}
        <div key="surface" className={waiting ? "hidden" : "contents"}>
          {surface}
        </div>
      </>
    );

  const editorFile =
    canEditText && editorInfo?.path === active ? editorInfo : undefined;
  // The bar also stays while the editor opens the next file's contents.
  const infoReady = current && position && (!canEditText || editorFile);
  if (infoReady) {
    const last = lastInfoBar.current;
    lastInfoBar.current =
      current.kind === "directory" || current.kind === "symlink"
        ? undefined
        : {
            info: current,
            cursor: editorStatus?.editing ? editorFile?.cursor : undefined,
            encoding: editorFile?.encoding ?? readText?.encoding,
            eol: editorFile?.eol ?? readText?.eol,
            language:
              editorFile?.language ?? readLanguage ?? readText?.language,
            dimensions,
            kept:
              last !== undefined &&
              (last.kept || last.info.path !== current.path),
          };
  } else if (!waiting && !(current && canEditText))
    lastInfoBar.current = undefined;
  const infoBar = lastInfoBar.current;
  const detail = (
    <>
      {header}
      {current && replacement === undefined && fileError}
      <div
        className="reading-body peer/body relative flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (event.defaultPrevented || !(event.ctrlKey || event.metaKey))
            return;
          const key = event.key.toLowerCase();
          if (key === "g" && textual && !rendered) {
            event.preventDefault();
            request("goTo");
          } else if (key === "h" && canEditText) {
            event.preventDefault();
            request("replace");
          } else if (key === "f" && !event.shiftKey && textual) {
            event.preventDefault();
            request("find");
          }
        }}
      >
        {current &&
        current.kind !== "text" &&
        current.kind !== "image" &&
        current.kind !== "symlink" &&
        fileActions(current.path).length ? (
          <PathMenu
            locale={locale}
            path={current.absolutePath}
            actions={menuActions}
          >
            <div className="flex min-h-0 flex-1 flex-col">{body}</div>
          </PathMenu>
        ) : (
          body
        )}
      </div>
      {active && infoBar && (
        <div
          className={cn(
            "min-w-0 shrink-0 peer-has-[[data-centered=true]]/body:hidden",
            !infoBar.kept &&
              infoReady &&
              (rendered
                ? "peer-not-has-[[data-iori-part=markdown-rendered]]/body:hidden"
                : readOnlyFallback &&
                  "peer-not-has-[[data-iori-row]]/body:hidden"),
          )}
        >
          <FileInfoBar
            info={infoBar.info}
            locale={locale}
            cursor={infoBar.cursor}
            encoding={infoBar.encoding}
            eol={infoBar.eol}
            language={infoBar.language}
            dimensions={infoBar.dimensions}
            onProperties={(trigger) => showProperties(active, trigger)}
          />
        </div>
      )}
    </>
  );

  const activeTabIndex = active ? view.tabs.indexOf(active) : -1;
  const focusableTabIndex = activeTabIndex >= 0 ? activeTabIndex : 0;
  const missingRootError = rootMissing && (
    <ReadingError
      centered={!pendingChanges}
      retryLabel={t("Reload")}
      onRetry={() => location.reload()}
    >
      {t(folderMissing ? "path_not_found" : missingWorkspaceMessage)}
    </ReadingError>
  );
  if (rootMissing && !pendingChanges)
    return (
      <>
        {missingRootError}
        {uploads.controls}
      </>
    );

  return (
    <div
      className="files-pane flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-sm [&[hidden]]:hidden"
      aria-label={standalone ? t("File") : undefined}
      data-iori-view={standalone ? "file" : "files"}
      hidden={!visible}
    >
      {missingRootError}
      {tabError && (
        <ReadingError
          action="files-open-new-tab-retry"
          retryLabel={t("Retry")}
          onRetry={() => openInNewTab(tabError.path, undefined, tabError.link)}
          dismissLabel={t("Close")}
          onDismiss={() => setTabError(undefined)}
        >
          {t(
            tabError.reason === "blocked"
              ? "Could not open a new tab. Allow pop-ups for this site."
              : "Could not open a new tab.",
          )}
        </ReadingError>
      )}
      {(watchError || saveFailed) && (
        <ReadingError
          retryLabel={t("Retry")}
          action={watchError ? "files-watch-retry" : "files-save-retry"}
          onRetry={() => {
            if (watchError) setWatchRetry((value) => value + 1);
            else persist();
          }}
        >
          {watchError ?? t("Could not save the reading position.")}
        </ReadingError>
      )}
      {standalone ? (
        <>
          {detail}
          {uploads.controls}
        </>
      ) : (
        <SplitPane
          locale={locale}
          ratio={view.ratio}
          onRatio={changeRatio}
          detailOpen={view.detailOpen}
          listOpen={view.listOpen}
          onNarrow={setNarrow}
          list={list}
        >
          <div
            className="@container/file-tabs flex h-9 flex-none items-center border-b border-border bg-sidebar group-data-[narrow=true]/split:h-11 mobile:h-11 [@media(pointer:coarse)]:h-11"
            data-iori-part="file-tabs"
          >
            <Button
              variant="ghost"
              size="icon"
              className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
              data-iori-action={narrow ? "reading-back" : "toggle-file-list"}
              aria-label={
                narrow
                  ? t("Back to file tree")
                  : view.listOpen
                    ? t("Hide file tree")
                    : t("Show file tree")
              }
              aria-pressed={narrow ? undefined : view.listOpen}
              onClick={() =>
                setView((value) =>
                  narrow
                    ? { ...value, detailOpen: false }
                    : { ...value, listOpen: !value.listOpen },
                )
              }
            >
              {narrow ? <ChevronLeft /> : <PanelLeft />}
            </Button>
            <div className="group/tab-strip relative flex h-full min-w-0 flex-1">
              <div
                ref={strip}
                role="tablist"
                className="no-scrollbar flex h-full min-w-0 flex-1 overflow-x-auto overscroll-x-contain [--tab-fade-left:0px] [--tab-fade-right:0px] [mask-image:linear-gradient(to_right,transparent,var(--foreground)_var(--tab-fade-left),var(--foreground)_calc(100%-var(--tab-fade-right)),transparent)] data-[left=true]:[--tab-fade-left:1rem] data-[right=true]:[--tab-fade-right:1rem]"
              >
                {view.tabs.map((path, index) => {
                  const isSelected = path === active;
                  const name = fileName(path);
                  return (
                    <PathMenu
                      key={path}
                      path={
                        info?.path === path
                          ? info.absolutePath
                          : joinHostPath(root, path)
                      }
                      onProperties={(trigger) => showProperties(path, trigger)}
                      relativePath={path}
                      locale={locale}
                      showIcons={false}
                      leadingActions={[
                        {
                          label: t("Close"),
                          action: "file-tab-close",
                          run: () => close(path),
                        },
                        ...bulkTabActions(path, index),
                      ]}
                      actions={[
                        ...openTabAction(path),
                        {
                          label: t("Reveal in file tree"),
                          action: "file-tab-reveal",
                          run: () => {
                            setView((current) => ({
                              ...current,
                              listOpen: true,
                              detailOpen: false,
                            }));
                            tree.current?.reveal(path);
                          },
                        },
                        ...fileActions(path),
                        ...revealAction(
                          info?.path === path
                            ? info.absolutePath
                            : joinHostPath(root, path),
                        ),
                        ...(onFileHistory
                          ? [
                              {
                                label: t("File history"),
                                action: "file-tab-history",
                                run: () =>
                                  onFileHistory(
                                    info?.path === path
                                      ? info.absolutePath
                                      : joinHostPath(root, path),
                                  ),
                              },
                            ]
                          : []),
                        saveAction(path),
                      ]}
                      separateActions={false}
                    >
                      <div
                        className={cn(
                          "group/tab flex h-full max-w-[min(15.5rem,100%)] flex-none items-center border-b-2 transition-colors select-none",
                          isSelected
                            ? "border-primary bg-background text-foreground"
                            : "border-transparent text-muted-foreground hover:text-foreground",
                        )}
                        title={path}
                        onAuxClick={(event) => {
                          if (event.button === 1) close(path);
                        }}
                      >
                        <ItemButton
                          kind="tab"
                          ref={(element) => {
                            if (element) tabRefs.current.set(path, element);
                            else tabRefs.current.delete(path);
                          }}
                          role="tab"
                          aria-selected={isSelected}
                          aria-label={path}
                          tabIndex={index === focusableTabIndex ? 0 : -1}
                          data-iori-tab={path}
                          className="flex h-full flex-1 gap-1.5 pr-1 pl-2 mobile:pr-4 [@media(pointer:coarse)]:pr-4"
                          onClick={() => selectTab(path)}
                          onKeyDown={(event) => {
                            const count = view.tabs.length;
                            if (!count) return;
                            if (event.key === "ArrowRight") {
                              event.preventDefault();
                              selectTab(view.tabs[(index + 1) % count]!, true);
                            } else if (event.key === "ArrowLeft") {
                              event.preventDefault();
                              selectTab(
                                view.tabs[(index - 1 + count) % count]!,
                                true,
                              );
                            } else if (event.key === "Home") {
                              event.preventDefault();
                              selectTab(view.tabs[0]!, true);
                            } else if (event.key === "End") {
                              event.preventDefault();
                              selectTab(view.tabs[count - 1]!, true);
                            } else if (event.key === "Delete") {
                              event.preventDefault();
                              close(path, true);
                            }
                          }}
                        >
                          <FileCode
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <FileName
                            name={name}
                            parent={
                              repeatedTabs.has(name)
                                ? parentOf(path) || "."
                                : undefined
                            }
                          />
                          {isSelected && editorStatus?.dirty && (
                            <span
                              role="img"
                              aria-label={t("Unsaved changes")}
                              className="size-1.5 shrink-0 rounded-full bg-current"
                            />
                          )}
                        </ItemButton>
                        {!coarsePointer && !isMobile && (
                          <ItemButton
                            kind="inline"
                            tabIndex={-1}
                            className={cn(
                              "mr-1 inline-flex size-4.5 flex-none items-center justify-center rounded-sm text-current transition-opacity hover:bg-accent focus-visible:opacity-100",
                              isSelected
                                ? "opacity-100"
                                : "opacity-0 group-hover/tab:opacity-100",
                            )}
                            aria-label={t("Close {value1}").replace(
                              "{value1}",
                              () => String(path),
                            )}
                            onClick={(event) => {
                              event.stopPropagation();
                              close(path);
                            }}
                          >
                            <X className="size-3" aria-hidden="true" />
                          </ItemButton>
                        )}
                      </div>
                    </PathMenu>
                  );
                })}
              </div>
              <HorizontalTabScrollbar scrollRef={strip} />
            </div>
            {openFiles(false)}
          </div>
          {detail}
        </SplitPane>
      )}
      {!standalone && (
        <>
          <FileCreateDialog
            root={root}
            open={Boolean(createTarget)}
            kind={createTarget?.kind ?? "file"}
            parentFolder={createTarget?.parentFolder ?? ""}
            locale={locale}
            onOpenChange={(open) => {
              if (!open) setCreateTarget(undefined);
            }}
            onSubmit={(relativePath) =>
              createEntry(relativePath, createTarget?.kind ?? "file")
            }
          />
          <FileRenameDialog
            key={renameTarget?.path}
            target={renameTarget}
            locale={locale}
            onOpenChange={(open) => {
              if (!open) setRenameTarget(undefined);
            }}
            onSubmit={renameEntry}
          />
          {moveTarget && (
            <FileMoveDialog
              target={moveTarget}
              root={root}
              transport={transport}
              connected={connected}
              locale={locale}
              onClose={() => setMoveTarget(undefined)}
              onSubmit={moveEntry}
            />
          )}
          <FileDeleteDialog
            target={deleteTarget}
            locale={locale}
            onOpenChange={(open) => {
              if (!open) setDeleteTarget(undefined);
            }}
            onConfirm={deleteEntry}
          />
        </>
      )}
      {properties && (
        <FilePropertiesDialog
          key={properties.path}
          transport={transport}
          root={root}
          path={properties.path}
          returnFocus={properties.returnFocus}
          locale={locale}
          standalone={Boolean(standalone)}
          dimensions={
            current?.kind === "image" && current.path === properties.path
              ? dimensions
              : undefined
          }
          onClose={() => setProperties(undefined)}
        />
      )}
      <UnsavedChangesDialog
        open={Boolean(pendingLeave)}
        filePath={
          pendingLeave && (standalone?.absolutePath ?? pendingLeave.path)
        }
        saving={leaveSaving}
        t={t}
        title={
          editorStatus?.conflict
            ? t("This file changed outside iori.")
            : undefined
        }
        description={
          editorStatus?.conflict
            ? t(
                "Reloading discards your unsaved changes. Overwriting discards the external changes.",
              )
            : undefined
        }
        saveLabel={editorStatus?.conflict ? t("Overwrite") : undefined}
        view="file-unsaved-changes"
        onCancel={cancelLeave}
        onDiscard={() => {
          setPendingLeave(undefined);
          if (pendingLeave && pendingLeave.path === active)
            pendingLeave.action();
          else pendingLeave?.onCancel?.();
        }}
        onSave={() => {
          const editor = editorRef.current;
          if (!pendingLeave || pendingLeave.path !== active || !editor) {
            cancelLeave();
            return;
          }
          setLeaveSaving(true);
          void editor
            .save(editor.hasConflict())
            .then((ok) => {
              setLeaveSaving(false);
              if (
                ok &&
                !editor.hasPendingChanges() &&
                activeRef.current === pendingLeave.path
              ) {
                setPendingLeave(undefined);
                pendingLeave.action();
              } else {
                cancelLeave();
              }
            })
            .catch(() => {
              setLeaveSaving(false);
              cancelLeave();
            });
        }}
      />
      {excludeToast && (
        <div
          className="fixed right-4 bottom-4 z-(--z-toast) flex max-w-[min(35rem,calc(100vw-2rem))] items-center gap-3 rounded-lg border border-border bg-popover px-3 py-2.5 text-sm text-popover-foreground shadow-md max-[700px]:right-2 max-[700px]:bottom-2 max-[700px]:flex-col max-[700px]:items-start max-[700px]:gap-2"
          role="status"
          data-iori-state="files-exclude-toast"
          onPointerEnter={() => {
            excludeToastHovered.current = true;
            clearTimeout(excludeToastTimer.current);
            excludeToastTimer.current = undefined;
          }}
          onPointerLeave={() => {
            excludeToastHovered.current = false;
            resetExcludeToastTimer();
          }}
        >
          <span className="min-w-0 wrap-anywhere">
            {t('Excluded "{path}" from the file tree.').replace(
              "{path}",
              () => excludeToast.path,
            )}
          </span>
          <div className="flex flex-none items-center gap-1.5">
            <Button
              variant="outline"
              disabled={excludeUndoing}
              data-iori-action="files-exclude-undo"
              onClick={() => void undoExclude()}
            >
              {t("Undo")}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Close")}
              data-iori-action="files-exclude-toast-close"
              onClick={dismissExcludeToast}
            >
              <X />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
