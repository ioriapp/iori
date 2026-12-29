import { useVirtualTreeMotion } from "../reading/use-virtual-tree-motion.ts";
import { CollapsibleChevron } from "../components/ui/collapsible.tsx";
import { translator } from "../i18n.ts";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type Ref,
} from "react";
import {
  CopyPlus,
  Download,
  EyeOff,
  FileCode,
  FileDiff,
  FilePlus,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  History,
  Link,
  MoreHorizontal,
  Pencil,
  Search,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { kindName } from "../git/changes.tsx";
import { gitStatusColorClass, gitStatusLetter } from "./git-tree-status.ts";
import type { FileEntry, FilesSortOrder, GitChangeKind } from "@iori/protocol";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { cn } from "cn";
import {
  VirtualRows,
  type ScrollRequest,
  type ScrollAnchor,
} from "../reading/VirtualRows.tsx";
import {
  captureAnchor,
  captureTarget,
  resolveTarget,
  restoreScroll,
  treeRowOf,
  parentOf,
  isCurrentGeneration,
  type TreeTarget,
  type TreeAnchor,
} from "./tree-anchor.ts";
import type { RevealInFileManager } from "../reading/local-file-manager.ts";
import { useExternalEditorActions } from "../external-editor/menu-actions.tsx";
import { PathMenu, type MenuAction } from "../reading/PathMenu.tsx";
import { FileName } from "../reading/PathEllipsis.tsx";
import { canMoveToFolder, duplicateNames, isDirectory } from "./file-entry.ts";
import { carriesPath, readPathDrag, writePathDrag } from "../path-drag.ts";
import { PagedList } from "../reading/paged.ts";
import {
  ReadError,
  readErrorCopy,
  searchErrorCopy,
  type ReadingTransport,
} from "../reading/transport.ts";
import { LIST_ROW_PROBE_CLASS, useRowHeight } from "../reading/rowHeight.ts";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingEmpty, ReadingLoading } from "../reading/ReadingStates.tsx";

const PAGE = 128;

type Located = { directory: string; index: number; depth: number };

export type FileTreeHandle = {
  /** Reads again what a change may have touched; without paths, every open folder. */
  changed(paths?: string[]): void;
  reveal(path: string, options?: { expand?: boolean }): void;
  openFilter(): void;
  collapseAll(): void;
  refresh(): void;
  renamed(from: string, to: string): void;
};

const appendMenuGroup = (target: MenuAction[], group: MenuAction[]) => {
  if (group.length === 0) return;
  if (target.length > 0) {
    target.push({ ...group[0], separatorBefore: true }, ...group.slice(1));
  } else {
    target.push(...group);
  }
};

/**
 * The folder tree. Only open folders are read; a change re-reads the folders
 * it touched and keeps every open folder open.
 */
export function FileTree({
  connected,
  transport,
  onMissingRoot,
  root,
  hostKey,
  selected,
  onOpen,
  locale,
  expanded,
  onExpanded,
  handle,
  onPut,
  folderActions,
  onFolderDrop,
  onSave,
  gitStatusByPath,
  gitModifiedDirs,
  sortOrder,
  onProperties,
  onCreate,
  onRename,
  onDuplicate,
  onDelete,
  onRequestMove,
  onMove,
  onOpenDiff,
  onFileHistory,
  onSendPathToTerminal,
  onOpenTerminalInFolder,
  revealInFileManager,
  onFindInFolder,
  onExcludeFromList,
}: {
  connected: boolean;
  onMissingRoot?: () => void;
  onSave: (path: string) => void;
  onPut: (files: File[], folder: string) => void;
  folderActions: (folder: string, allowZip: boolean) => MenuAction[];
  onFolderDrop: () => void;
  transport: ReadingTransport;
  root: string;
  hostKey: string;
  selected?: string;
  onOpen: (path: string) => void;
  locale: string;
  expanded: string[];
  onExpanded: (paths: string[]) => void;
  handle: Ref<FileTreeHandle>;
  gitStatusByPath?: ReadonlyMap<string, GitChangeKind>;
  gitModifiedDirs?: ReadonlySet<string>;
  sortOrder: FilesSortOrder;
  onProperties: (path: string, returnFocus: HTMLElement) => void;
  onCreate?: (parentFolder: string, kind: "file" | "directory") => void;
  onRename?: (entry: FileEntry) => void;
  onDuplicate?: (entry: FileEntry) => void;
  onDelete?: (entry: FileEntry) => void;
  onRequestMove?: (entry: FileEntry) => void;
  onMove?: (from: string, targetFolder: string) => void;
  onOpenDiff?: (path: string) => void;
  onFileHistory?: (absolutePath: string) => void;
  onSendPathToTerminal?: (absolutePath: string) => void;
  onOpenTerminalInFolder?: (absolutePath: string) => void;
  revealInFileManager?: RevealInFileManager;
  onFindInFolder?: (folder: string) => void;
  onExcludeFromList?: (entry: FileEntry) => void;
}) {
  const t = translator(locale);
  const [dropFolder, setDropFolder] = useState<string>();
  const dragSource = useRef<
    { hostKey: string; root: string; path: string } | undefined
  >(undefined);
  const destination = (target: EventTarget | null) =>
    (target instanceof Element
      ? target.closest<HTMLElement>("[data-iori-put-folder]")?.dataset
          .ioriPutFolder
      : undefined) ?? "";
  const canMoveTo = (
    source: { hostKey: string; root: string; path: string },
    targetFolder: string,
  ) =>
    source.hostKey === hostKey &&
    source.root === root &&
    canMoveToFolder(source.path, targetFolder);
  const editActionsFor = (entry: FileEntry): MenuAction[] => [
    ...(onRename
      ? [
          {
            label: t("files.Rename"),
            icon: <Pencil aria-hidden="true" />,
            shortcut: "F2",
            action: "files-rename",
            transfersFocus: "after-close" as const,
            run: () => onRename(entry),
          },
        ]
      : []),
    ...(onRequestMove
      ? [
          {
            label: t("Move…"),
            icon: <FolderInput aria-hidden="true" />,
            action: "files-move",
            transfersFocus: true,
            run: () => onRequestMove(entry),
          },
        ]
      : []),
    ...(onDuplicate
      ? [
          {
            label: t("Duplicate"),
            icon: <CopyPlus aria-hidden="true" />,
            action: "files-duplicate",
            run: () => onDuplicate(entry),
          },
        ]
      : []),
    ...(onDelete
      ? [
          {
            label: t("Delete"),
            icon: <Trash2 aria-hidden="true" />,
            destructive: true,
            action: "files-delete",
            run: () => onDelete(entry),
          },
        ]
      : []),
  ];
  const editorActions = useExternalEditorActions(hostKey, t);
  const revealAction = (path: string, openDirectory: boolean): MenuAction[] =>
    revealInFileManager
      ? [
          {
            label: t(revealInFileManager.labelKey),
            icon: <FolderOpen aria-hidden="true" />,
            action: "files-reveal-in-file-manager",
            run: () => revealInFileManager.open(path, openDirectory),
          },
        ]
      : [];
  const folderCreateActions = (
    folder: string,
    absoluteFolder: string,
  ): MenuAction[] => [
    ...(onCreate
      ? [
          {
            label: t("New file…"),
            icon: <FilePlus aria-hidden="true" />,
            action: "files-new-file",
            run: () => onCreate(folder, "file"),
          },
          {
            label: t("New folder…"),
            icon: <FolderPlus aria-hidden="true" />,
            action: "files-new-folder",
            run: () => onCreate(folder, "directory"),
          },
        ]
      : []),
    ...(onOpenTerminalInFolder
      ? [
          {
            label: t("Open Terminal in this folder"),
            icon: <Terminal aria-hidden="true" />,
            action: "files-open-terminal",
            transfersFocus: true,
            run: () => onOpenTerminalInFolder(absoluteFolder),
          },
        ]
      : []),
    ...editorActions(absoluteFolder, "folder"),
    ...revealAction(absoluteFolder, folder === ""),
    ...(folder !== "" && onFindInFolder
      ? [
          {
            label: t("Find in folder"),
            icon: <Search aria-hidden="true" />,
            action: "files-find-in-folder",
            transfersFocus: true,
            run: () => onFindInFolder(folder),
          },
        ]
      : []),
  ];
  const sendPathAction = (absolutePath: string): MenuAction[] =>
    onSendPathToTerminal
      ? [
          {
            label: t("Send path to Terminal"),
            icon: <Terminal aria-hidden="true" />,
            action: "files-send-to-terminal",
            transfersFocus: true,
            run: () => onSendPathToTerminal(absolutePath),
          },
        ]
      : [];
  const [, render] = useReducer((value: number) => value + 1, 0);
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [treeFocus, setTreeFocus] = useState(0);
  const [findFocus, setFindFocus] = useState(0);
  const focusPath = useRef<string | undefined>(undefined);
  const findFocusPath = useRef<string | undefined>(undefined);
  const anchorRef = useRef<(() => ScrollAnchor) | undefined>(undefined);
  const refreshGeneration = useRef(0);
  const dataGeneration = useRef(0);
  const revealDataGeneration = useRef(0);
  const relocating = useRef(new Set<string>());
  const userGeneration = useRef(0);
  const scrollKey = useRef(0);
  const pending = useRef<
    | {
        generation: number;
        anchor?: TreeAnchor;
        focus: TreeTarget;
        located?: Map<string, number>;
      }
    | undefined
  >(undefined);
  const pendingFind = useRef<{ generation: number; path: string } | undefined>(
    undefined,
  );
  const [scroll, setScroll] = useState<ScrollRequest>();
  const lists = useRef(new Map<string, PagedList<FileEntry>>());
  // Where each open folder sits in its parent; found again after its parent changes.
  const positions = useRef(new Map<string, number>());
  const open = useRef(new Set(expanded));
  const filterInput = useRef<HTMLInputElement>(null);
  const row = useRowHeight();
  const pendingReveal = useRef<
    { path: string; expand?: boolean; data: number } | undefined
  >(undefined);
  const revealing = useRef<string | undefined>(undefined);
  const cancelCorrection = () => {
    motion.cancel();
    refreshGeneration.current += 1;
    userGeneration.current += 1;
    pending.current = undefined;
    pendingFind.current = undefined;
    pendingReveal.current = undefined;
    revealing.current = undefined;
  };

  const sort = useRef(sortOrder);
  const listFor = useCallback(
    (path: string) => {
      let list = lists.current.get(path);
      if (!list) {
        list = new PagedList<FileEntry>(async (start, count, signal) => {
          const result = await transport.request(
            "files.list",
            { root, path, start, count, sort: sort.current },
            signal,
          );
          return { items: result.entries, total: result.total };
        }, PAGE);
        list.subscribe(render);
        lists.current.set(path, list);
      }
      return list;
    },
    [transport, root],
  );
  useEffect(
    () => () => {
      dataGeneration.current += 1;
      revealDataGeneration.current += 1;
      refreshGeneration.current += 1;
      userGeneration.current += 1;
      for (const list of lists.current.values()) list.pause();
    },
    [listFor],
  );

  const locateChild = useCallback(
    async (path: string) => {
      const parent = parentOf(path);
      const result = await transport.request("files.list", {
        root,
        path: parent,
        sort: sort.current,
        start: 0,
        count: 1,
        locate: path.slice(path.lastIndexOf("/") + 1),
      });
      return result.located;
    },
    [transport, root],
  );

  const setOpen = (paths: Set<string>) => {
    open.current = paths;
    onExpanded([...paths]);
    render();
  };

  // Open folders restored from the saved view find their places first.
  useEffect(() => {
    let disposed = false;
    const generation = dataGeneration.current;
    void (async () => {
      for (const path of [...open.current].sort(
        (a, b) => a.split("/").length - b.split("/").length,
      )) {
        let index: number | undefined;
        try {
          index = await locateChild(path);
        } catch {
          if (disposed) return;
          continue;
        }
        if (
          disposed ||
          !isCurrentGeneration(generation, dataGeneration.current)
        )
          return;
        if (!open.current.has(path)) continue;
        if (index === undefined) {
          for (const child of open.current)
            if (child === path || child.startsWith(`${path}/`))
              open.current.delete(child);
        } else {
          positions.current.set(path, index);
          if (!listFor(path).loaded) listFor(path).ensure(0, 0);
        }
      }
      render();
    })();
    return () => {
      disposed = true;
    };
  }, [locateChild, listFor]);

  const findList = useRef<PagedList<FileEntry> | undefined>(undefined);
  useEffect(() => {
    findList.current?.pause();
    findList.current = undefined;
    findFocusPath.current = undefined;
    setFindFocus(0);
    if (!query) return render();
    const list = new PagedList<FileEntry>(async (start, count, signal) => {
      const result = await transport.request(
        "files.find",
        { root, query, start, count },
        signal,
      );
      return { items: result.entries, hasMore: result.hasMore };
    }, PAGE);
    list.subscribe(render);
    findList.current = list;
    render();
    return () => list.pause();
  }, [transport, root, query]);

  const childrenOf = (path: string) =>
    [...open.current]
      .filter(
        (child) => parentOf(child) === path && positions.current.has(child),
      )
      .map((child) => [positions.current.get(child)!, child] as const)
      .sort((a, b) => a[0] - b[0]);
  const size = (path: string): number => {
    const list = listFor(path);
    // A child folder has no rows until we know its size. The extra page
    // placeholder would move the siblings once before the real expansion.
    if (path && connected && !list.loaded) return 0;
    let count = list.count;
    for (const [, child] of childrenOf(path)) count += size(child);
    return count;
  };
  const locate = (row: number, path = "", depth = 0): Located => {
    let index = row;
    for (const [position, child] of childrenOf(path)) {
      if (index <= position) break;
      const childSize = size(child);
      if (index <= position + childSize)
        return locate(index - position - 1, child, depth + 1);
      index -= childSize;
    }
    return { directory: path, index, depth };
  };
  const rowOf = (path: string, known = positions.current): number | undefined =>
    treeRowOf(path, known, childrenOf, size);

  const normalEntryAt = (row: number) => {
    const at = locate(row);
    return { ...at, entry: listFor(at.directory).get(at.index) };
  };

  const targetAt = (row: number, path?: string): TreeTarget => {
    const at = normalEntryAt(row);
    const target = path ?? at.entry?.path;
    if (!target)
      return captureTarget(row, undefined, at.index, () => undefined);
    const list = lists.current.get(parentOf(target));
    const index = list?.indexOf((entry) => entry.path === target);
    return captureTarget(row, target, index, (sibling) =>
      sibling >= 0 ? list?.get(sibling)?.path : undefined,
    );
  };

  const cachedFocusRow = () => {
    const path = focusPath.current;
    if (!path) return undefined;
    const index = lists.current
      .get(parentOf(path))
      ?.indexOf((entry) => entry.path === path, true);
    if (index === undefined) return undefined;
    const known = new Map(positions.current).set(path, index);
    return rowOf(path, known);
  };

  const capturePositions = () => {
    if (pending.current) return pending.current;
    const anchor = !findList.current && anchorRef.current?.();
    return {
      anchor: anchor
        ? captureAnchor(anchor, targetAt(anchor.index))
        : undefined,
      focus: targetAt(cachedFocusRow() ?? treeFocus, focusPath.current),
    };
  };

  // Apply together after new folder counts and positions arrive. Retained old
  // pages are useful for display, but never for a new flattened row number.
  useLayoutEffect(() => {
    const restore = pending.current;
    if (
      !restore?.located ||
      !isCurrentGeneration(restore.generation, refreshGeneration.current)
    )
      return;
    const visibleLists = [...lists.current]
      .filter(([path]) => path === "" || open.current.has(path))
      .map(([, list]) => list);
    if (visibleLists.some((list) => list.error)) {
      pending.current = undefined;
      return;
    }
    if (visibleLists.some((list) => !list.currentLoaded)) return;
    pending.current = undefined;
    const total = size("");
    const lookup = (path: string) => rowOf(path, restore.located);
    const next = resolveTarget(restore.focus, lookup, total);
    focusPath.current = restore.focus.paths.find(
      (path) => lookup(path) === next,
    );
    setTreeFocus(next);
    render();
    if (restore.anchor && !findList.current)
      setScroll(
        restoreScroll(
          restore.anchor,
          lookup,
          total,
          row.height,
          ++scrollKey.current,
        ),
      );
  });

  const resolveReveal = (path: string, expand?: boolean) => {
    const generation = userGeneration.current;
    const data = revealDataGeneration.current;
    pendingReveal.current = undefined;
    void (async () => {
      const parts = path.split("/");
      const found = new Map<string, number>();
      for (let depth = 1; depth <= parts.length; depth += 1) {
        const current = parts.slice(0, depth).join("/");
        const index = await locateChild(current);
        if (!isCurrentGeneration(generation, userGeneration.current)) return;
        if (!isCurrentGeneration(data, revealDataGeneration.current)) {
          resolveReveal(path, expand);
          return;
        }
        if (index === undefined) {
          revealing.current = undefined;
          return;
        }
        found.set(current, index);
      }
      const next = new Set(open.current);
      for (const [current, index] of found) {
        positions.current.set(current, index);
        listFor(parentOf(current)).ensure(index, index);
        if (current !== path || expand) {
          next.add(current);
          if (!listFor(current).loaded) listFor(current).ensure(0, 0);
        }
      }
      focusPath.current = path;
      pendingReveal.current = { path, expand, data };
      setOpen(next);
    })().catch(() => {
      if (isCurrentGeneration(generation, userGeneration.current))
        revealing.current = undefined;
    });
  };

  // Reveal is an explicit user operation, and waits for the ancestor counts
  // before applying the scroll request.
  useLayoutEffect(() => {
    const reveal = pendingReveal.current;
    if (!reveal || query || findList.current) return;
    if (!isCurrentGeneration(reveal.data, revealDataGeneration.current)) {
      resolveReveal(reveal.path, reveal.expand);
      return;
    }
    const path = reveal.path;
    // Only counts that contribute to the target's row are needed. An already
    // displayed preceding subtree can use its retained count while it refreshes.
    const subtreeReady = (folder: string): boolean => {
      const list = listFor(folder);
      return (
        (list.loaded || Boolean(list.error)) &&
        childrenOf(folder).every(([, child]) => subtreeReady(child))
      );
    };
    const parts = path.split("/");
    for (let depth = 0; depth < parts.length; depth++) {
      const parent = parts.slice(0, depth).join("/");
      const child = parts.slice(0, depth + 1).join("/");
      if (!listFor(parent).currentLoaded) return;
      const position = positions.current.get(child);
      if (position === undefined) return;
      if (
        childrenOf(parent).some(
          ([index, sibling]) => index < position && !subtreeReady(sibling),
        )
      )
        return;
    }
    const index = rowOf(path);
    if (index === undefined) return;
    pendingReveal.current = undefined;
    revealing.current = undefined;
    focusPath.current = path;
    setTreeFocus(index);
    setScroll({ index, align: "center", key: ++scrollKey.current });
  });

  const toggle = (entry: FileEntry, index: number) => {
    cancelCorrection();
    const next = new Set(open.current);
    positions.current.set(entry.path, index);
    focusPath.current = entry.path;
    setTreeFocus(rowOf(entry.path) ?? treeFocus);
    const closing = next.has(entry.path);
    const list = listFor(entry.path);
    motion.toggle(
      !closing,
      (child) => !!child.dataset.ioriFile?.startsWith(`${entry.path}/`),
      () => list.loaded,
    );
    if (closing) {
      for (const path of next)
        if (path === entry.path || path.startsWith(`${entry.path}/`)) {
          next.delete(path);
          const child = lists.current.get(path);
          child?.pause();
          if (!child?.currentLoaded || child.error) lists.current.delete(path);
        }
    } else {
      next.add(entry.path);
      list.ensure(0, 0);
    }
    setOpen(next);
  };

  const refreshPaths = (paths?: string[], saved = capturePositions()) => {
    motion.cancel();
    const generation = ++refreshGeneration.current;
    const data = ++dataGeneration.current;
    if (findList.current) {
      if (findFocusPath.current)
        pendingFind.current = { generation, path: findFocusPath.current };
      findList.current.refresh();
    }
    pending.current =
      revealing.current !== undefined
        ? undefined
        : { ...saved, generation, located: undefined };
    const folders = paths
      ? new Set(paths.flatMap((path) => [parentOf(path), path]))
      : undefined;
    const revealPath = revealing.current;
    if (revealPath !== undefined) {
      const parts = revealPath.split("/");
      if (
        !folders ||
        parts.some((_, depth) => folders.has(parts.slice(0, depth).join("/")))
      )
        revealDataGeneration.current += 1;
    }
    for (const [path, list] of lists.current) {
      if (path && !open.current.has(path)) {
        // Never reopen a cached page after a change to it or an ancestor.
        if (
          !folders ||
          folders.has(path) ||
          paths?.some((changed) => path.startsWith(changed + "/"))
        )
          lists.current.delete(path);
        continue;
      }
      if (folders && !folders.has(path)) continue;
      list.refresh();
    }
    const affected = [...open.current].filter(
      (child) =>
        !folders ||
        folders.has(parentOf(child)) ||
        !positions.current.has(child) ||
        relocating.current.has(child),
    );
    relocating.current = new Set(affected);
    const currentData = () => isCurrentGeneration(data, dataGeneration.current);
    void (async () => {
      const relocated = await Promise.all(
        affected.map(async (child) => {
          try {
            return { child, index: await locateChild(child) };
          } catch {
            return { child, index: positions.current.get(child), failed: true };
          }
        }),
      );
      if (!currentData()) return;
      relocating.current.clear();
      const nextOpen = new Set(open.current);
      for (const { child, index, failed } of relocated) {
        if (failed || !nextOpen.has(child)) continue;
        if (index === undefined) {
          for (const path of nextOpen) {
            if (path !== child && !path.startsWith(`${child}/`)) continue;
            nextOpen.delete(path);
            positions.current.delete(path);
            lists.current.get(path)?.pause();
            lists.current.delete(path);
          }
        } else {
          positions.current.set(child, index);
          if (!listFor(child).loaded) listFor(child).ensure(0, 0);
        }
      }
      if (nextOpen.size !== open.current.size) setOpen(nextOpen);
      else render();
      const restore = pending.current;
      if (
        relocated.some(({ child, failed }) => failed && nextOpen.has(child))
      ) {
        if (restore?.generation === generation) pending.current = undefined;
        return;
      }
      if (
        !restore ||
        !isCurrentGeneration(generation, refreshGeneration.current)
      )
        return;
      const located = new Map(positions.current);
      const candidates = new Set([
        ...(restore.anchor?.paths ?? []),
        ...restore.focus.paths,
      ]);
      for (const path of candidates)
        if (!open.current.has(path)) located.delete(path);
      const locatePath = async (path: string) => {
        if (open.current.has(path) && located.has(path)) return;
        const parent = parentOf(path);
        if (parent && (!open.current.has(parent) || !located.has(parent))) {
          located.delete(path);
          return;
        }
        const list = listFor(parent);
        const cached = list.indexOf((entry) => entry.path === path, true);
        // Cached data is valid only if the affected parent has received its new generation.
        const index = cached ?? (await locateChild(path));
        if (index !== undefined) located.set(path, index);
        else located.delete(path);
      };
      await Promise.all(
        [...candidates].map(async (path) => {
          try {
            await locatePath(path);
          } catch {
            located.delete(path);
          }
        }),
      );
      if (
        !currentData() ||
        !isCurrentGeneration(generation, refreshGeneration.current)
      )
        return;
      restore.located = located;
      render();
    })();
  };

  useLayoutEffect(() => {
    if (sort.current === sortOrder) return;
    sort.current = sortOrder;
    refreshPaths();
  }, [sortOrder]);

  useImperativeHandle(handle, () => {
    return {
      changed: refreshPaths,
      refresh() {
        refreshPaths(undefined);
      },
      renamed(from, to) {
        const rewrite = (value: string) =>
          value === from
            ? to
            : value.startsWith(`${from}/`)
              ? `${to}${value.slice(from.length)}`
              : value;
        const saved = capturePositions();
        const rewriteTarget = <T extends TreeTarget>(target: T): T => ({
          ...target,
          paths: target.paths.map(rewrite),
        });
        if (focusPath.current) focusPath.current = rewrite(focusPath.current);
        if (findFocusPath.current)
          findFocusPath.current = rewrite(findFocusPath.current);
        const nextOpen = new Set<string>();
        for (const path of open.current) nextOpen.add(rewrite(path));
        for (const [path, list] of lists.current) {
          if (path === from || path.startsWith(`${from}/`)) {
            list.pause();
            lists.current.delete(path);
          }
        }
        for (const path of [...positions.current.keys()]) {
          if (path === from || path.startsWith(`${from}/`)) {
            positions.current.delete(path);
          }
        }
        setOpen(nextOpen);
        refreshPaths(undefined, {
          focus: rewriteTarget(saved.focus),
          anchor: saved.anchor && rewriteTarget(saved.anchor),
        });
      },
      collapseAll() {
        cancelCorrection();
        motion.toggle(false, (child) => Number(child.ariaLevel) > 1);
        const path = focusPath.current?.split("/")[0];
        const index = path
          ? (listFor("").indexOf((entry) => entry.path === path) ??
            positions.current.get(path))
          : undefined;
        focusPath.current = index === undefined ? undefined : path;
        setTreeFocus(index ?? 0);
        for (const [path, list] of lists.current) {
          if (path === "") continue;
          list.pause();
          if (!list.currentLoaded || list.error) lists.current.delete(path);
        }
        positions.current.clear();
        setOpen(new Set());
      },
      openFilter() {
        cancelCorrection();
        setFilterOpen(true);
        filterInput.current?.focus({ preventScroll: true });
      },
      reveal(path, options) {
        cancelCorrection();
        revealing.current = path;
        setQuery("");
        setFilterOpen(false);
        resolveReveal(path, options?.expand);
      },
    };
  });

  // Re-read the visible range when the flattened structure changes, even if
  // relocating an expanded folder leaves the overall row count unchanged.
  const rangeLayout = findList.current
    ? ""
    : JSON.stringify(
        [...open.current].map((path) => [
          path,
          positions.current.get(path),
          lists.current.get(path)?.loaded ? lists.current.get(path)?.count : 0,
        ]),
      );
  const [range, setRange] = useState({ first: 0, last: -1 });
  const onRange = useCallback(
    (first: number, last: number, visibleFirst = first, visibleLast = last) => {
      if (findList.current)
        return findList.current.ensure(first, last, visibleFirst, visibleLast);
      if (!open.current.size)
        return listFor("").ensure(first, last, visibleFirst, visibleLast);
      setRange((current) =>
        current.first === visibleFirst && current.last === visibleLast
          ? current
          : { first: visibleFirst, last: visibleLast },
      );
      const wanted = new Map<
        string,
        {
          first: number;
          last: number;
          visibleFirst: number;
          visibleLast: number;
        }
      >();
      for (let row = first; row <= last; row += 1) {
        const at = locate(row);
        const range = wanted.get(at.directory);
        if (range) {
          range.last = at.index;
          if (row <= visibleFirst) range.visibleFirst = at.index;
          if (row <= visibleLast) range.visibleLast = at.index;
        } else
          wanted.set(at.directory, {
            first: at.index,
            last: at.index,
            visibleFirst: at.index,
            visibleLast: at.index,
          });
      }
      for (const [path, range] of wanted)
        listFor(path).ensure(
          range.first,
          range.last,
          range.visibleFirst,
          range.visibleLast,
        );
    },
    [listFor, query, findList.current, rangeLayout],
  );

  const searching = Boolean(findList.current);
  const focus = searching ? findFocus : (cachedFocusRow() ?? treeFocus);
  const focusedPath = searching ? findFocusPath.current : focusPath.current;
  const setFocus = (index: number, path?: string) => {
    if (searching) {
      findFocusPath.current = path;
      setFindFocus(index);
    } else {
      focusPath.current = path;
      setTreeFocus(index);
    }
    render();
  };
  const total = findList.current ? findList.current.count : size("");
  const activeList = findList.current ?? listFor("");
  const loading =
    !activeList.loaded || (total === 0 && !activeList.currentLoaded);
  const empty = !loading && total === 0;
  const entryAt = (row: number) => {
    if (findList.current)
      return { entry: findList.current.get(row), depth: 0, index: row };
    return normalEntryAt(row);
  };
  // Only compare names in the rendered range, including rows that were
  // placeholders when the range was first requested.
  const names: string[] = [];
  if (!searching && open.current.size) {
    for (let i = range.first; i <= range.last && i < total; i++) {
      const { entry } = normalEntryAt(i);
      if (entry && !isDirectory(entry)) names.push(entry.name);
    }
  }
  const duplicates = duplicateNames(names);
  useLayoutEffect(() => {
    const restore = pendingFind.current;
    if (
      restore &&
      isCurrentGeneration(restore.generation, refreshGeneration.current)
    ) {
      const index = findList.current?.indexOf(
        (entry) => entry.path === restore.path,
        true,
      );
      if (index !== undefined) {
        pendingFind.current = undefined;
        setFindFocus(index);
      }
    }
    if (searching) {
      if (!findFocusPath.current)
        findFocusPath.current = findList.current?.get(findFocus, true)?.path;
    } else if (!pending.current && revealing.current === undefined) {
      if (!focusPath.current) {
        const at = normalEntryAt(treeFocus);
        const list = listFor(at.directory);
        focusPath.current = list.get(at.index, true)?.path;
      } else {
        const index = cachedFocusRow();
        if (index !== undefined && index !== treeFocus) setTreeFocus(index);
      }
    }
  });
  const failed = searching
    ? findList.current?.error
    : [...lists.current.values()].find((list) => list.error)?.error;
  const treePane = useRef<HTMLDivElement>(null);
  const motion = useVirtualTreeMotion(
    () => treePane.current?.querySelector<HTMLElement>('[role="tree"]'),
    connected && !searching && !query && !failed && !empty,
  );
  useLayoutEffect(
    () => motion.cancel,
    [root, transport, sortOrder, row.height, selected],
  );
  const rootError = lists.current.get("")?.error;
  useEffect(() => {
    if (
      rootError instanceof ReadError &&
      (rootError.code === "path_not_found" ||
        rootError.code === "not_a_directory")
    )
      onMissingRoot?.();
  }, [rootError, onMissingRoot]);

  const activate = (entry: FileEntry, index: number) => {
    if (searching) {
      onOpen(entry.path);
      return;
    }
    if (isDirectory(entry)) toggle(entry, index);
    else onOpen(entry.path);
  };

  return (
    <PathMenu
      path={root}
      locale={locale}
      leadingActions={folderCreateActions("", root)}
      actions={folderActions("", true)}
      onProperties={(trigger) => onProperties("", trigger)}
      separateActions={false}
    >
      <div
        className="relative flex min-h-0 flex-1 flex-col pt-1 data-[drop-root]:bg-accent data-[drop-root]:outline-1 data-[drop-root]:-outline-offset-1 data-[drop-root]:outline-ring"
        tabIndex={-1}
        data-drop-root={dropFolder === "" || undefined}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDropFolder(destination(event.target));
            return;
          }
          if (onMove && carriesPath(event.dataTransfer)) {
            const source = dragSource.current;
            const target = destination(event.target);
            if (source && canMoveTo(source, target)) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropFolder(target);
            } else {
              setDropFolder(undefined);
            }
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDropFolder(undefined);
        }}
        onDrop={(event) => {
          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            setDropFolder(undefined);
            const items = Array.from(event.dataTransfer.items);
            if (items.some((item) => item.webkitGetAsEntry()?.isDirectory)) {
              onFolderDrop();
              return;
            }
            onPut(
              Array.from(event.dataTransfer.files),
              destination(event.target),
            );
            return;
          }
          if (onMove && carriesPath(event.dataTransfer)) {
            event.preventDefault();
            setDropFolder(undefined);
            dragSource.current = undefined;
            const drag = readPathDrag(event.dataTransfer);
            const target = destination(event.target);
            if (drag && canMoveTo(drag, target)) {
              onMove(drag.path, target);
            }
          }
        }}
      >
        <div
          ref={row.probe}
          className={LIST_ROW_PROBE_CLASS}
          aria-hidden="true"
        />
        {(filterOpen || query) && (
          <div className="flex flex-none items-center gap-1 border-b border-border-subtle px-1.5 py-1.5">
            <Input
              ref={filterInput}
              autoFocus
              autoComplete="off"
              className="h-7 text-xs [@media(pointer:coarse)]:h-10"
              aria-label={t("Filter by file name")}
              data-iori-field="file-filter"
              placeholder={t("Filter by file name")}
              value={query}
              onChange={(event) => {
                cancelCorrection();
                setQuery(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  cancelCorrection();
                  setQuery("");
                  setFilterOpen(false);
                }
              }}
            />
            <Button
              variant="ghost"
              size="icon"
              className="mobile:size-11 [@media(pointer:coarse)]:size-11"
              aria-label={t("Clear filter")}
              data-iori-action="file-filter-clear"
              onClick={() => {
                cancelCorrection();
                setQuery("");
                setFilterOpen(false);
              }}
            >
              <X />
            </Button>
          </div>
        )}
        {!connected && !loading && !empty && (
          <span
            role="status"
            className="px-3 py-1.5 text-xs text-muted-foreground"
          >
            {t("Disconnected")}
          </span>
        )}
        {connected && Boolean(failed) && (
          <ReadingError
            retryLabel={t("Retry")}
            onRetry={() => {
              findList.current?.retry();
              for (const list of lists.current.values())
                if (list.error) list.retry();
            }}
          >
            {searching
              ? searchErrorCopy(failed, locale)
              : failed instanceof ReadError && failed.code === "path_not_found"
                ? t("path_not_found")
                : (readErrorCopy(failed, locale) ?? t("Could not read this."))}
          </ReadingError>
        )}
        <div ref={treePane} className="relative flex min-h-0 flex-1 flex-col">
          {connected && loading && !failed && (
            <ReadingLoading
              compact
              label={t("Loading")}
              rows={5}
              className="pointer-events-none absolute inset-x-0 top-0 z-1"
            />
          )}
          {!connected && (loading || empty) ? (
            <ReadingEmpty compact title={t("Disconnected")} />
          ) : empty && !failed ? (
            <ReadingEmpty
              compact
              title={t(searching ? "No matches" : "No items to display")}
            />
          ) : (
            <VirtualRows
              count={total}
              rowHeight={row.height}
              rowKey={(index) => entryAt(index).entry?.absolutePath ?? index}
              dataId={searching ? "file-find" : "file-tree"}
              role="tree"
              label={t("settings.files")}
              className="relative overflow-x-hidden py-1 [&_.reading-virtual-row]:w-full"
              scrollRequest={scroll}
              scrollAnchorRef={anchorRef}
              onUserScroll={cancelCorrection}
              onRange={onRange}
              onKeyDown={(event) => {
                const current = entryAt(focus);
                const path = searching
                  ? findFocusPath.current
                  : focusPath.current;
                const entry =
                  path && current.entry?.path !== path
                    ? undefined
                    : current.entry;
                if (
                  ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(
                    event.key,
                  )
                )
                  cancelCorrection();
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const next = Math.max(
                    0,
                    Math.min(
                      total - 1,
                      focus + (event.key === "ArrowDown" ? 1 : -1),
                    ),
                  );
                  setFocus(next, entryAt(next).entry?.path);
                  setScroll({ index: next, key: ++scrollKey.current });
                } else if (
                  event.key === "ArrowRight" &&
                  entry &&
                  isDirectory(entry) &&
                  !open.current.has(entry.path) &&
                  !searching
                ) {
                  event.preventDefault();
                  toggle(entry, current.index);
                } else if (event.key === "ArrowLeft" && !searching && entry) {
                  event.preventDefault();
                  if (open.current.has(entry.path))
                    toggle(entry, current.index);
                  else {
                    const parent = rowOf(parentOf(entry.path));
                    if (parent !== undefined && parentOf(entry.path)) {
                      setFocus(parent, parentOf(entry.path));
                      setScroll({ index: parent, key: ++scrollKey.current });
                    }
                  }
                } else if (event.key === "Enter" && entry) {
                  event.preventDefault();
                  if (event.altKey)
                    onProperties(entry.path, event.currentTarget);
                  else activate(entry, current.index);
                } else if (event.key === "F2" && entry && onRename) {
                  event.preventDefault();
                  onRename(entry);
                } else if (
                  event.key.length === 1 &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  !event.altKey
                ) {
                  cancelCorrection();
                  setFilterOpen(true);
                  setQuery((value) => value + event.key);
                  event.preventDefault();
                }
              }}
              renderRow={(rowIndex) => {
                const { entry, depth, index } = entryAt(rowIndex);
                if (!entry) {
                  if (!connected && !searching && depth > 0) {
                    const { directory } = locate(rowIndex);
                    return (
                      <div className="flex h-full items-center gap-2 pl-5 text-xs text-muted-foreground">
                        {t("Disconnected")}
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => listFor(directory).refresh()}
                        >
                          {t("Retry")}
                        </Button>
                      </div>
                    );
                  }
                  return <div className="h-full" data-loading="true" />;
                }
                const directory = isDirectory(entry);
                const showParent =
                  searching || (!directory && duplicates.has(entry.name));
                const gitStatus = !directory
                  ? gitStatusByPath?.get(entry.path)
                  : undefined;
                const opened = open.current.has(entry.path);
                const children = opened
                  ? lists.current.get(entry.path)
                  : undefined;
                const outside =
                  entry.kind === "symlink" &&
                  entry.symlinkTarget !== "inside_root"
                    ? t(
                        entry.symlinkTarget === "broken"
                          ? "broken link"
                          : "outside",
                      )
                    : undefined;
                const dirtyFolder =
                  directory && gitModifiedDirs?.has(entry.path);
                const gitLabel = gitStatus
                  ? kindName(gitStatus, locale.startsWith("ja"))
                  : dirtyFolder
                    ? t("Contains modified files")
                    : undefined;
                const downloadable =
                  entry.kind === "file" ||
                  (entry.kind === "symlink" &&
                    entry.targetKind === "file" &&
                    entry.symlinkTarget === "inside_root");
                const leadingActions: MenuAction[] = [];
                if (directory) {
                  appendMenuGroup(
                    leadingActions,
                    folderCreateActions(entry.path, entry.absolutePath),
                  );
                } else {
                  appendMenuGroup(leadingActions, [
                    ...(onOpenDiff && gitStatus
                      ? [
                          {
                            label: t("Show diff"),
                            icon: <FileDiff aria-hidden="true" />,
                            action: "files-open-diff",
                            run: () => onOpenDiff(entry.path),
                          },
                        ]
                      : []),
                    ...(onFileHistory
                      ? [
                          {
                            label: t("File history"),
                            icon: <History aria-hidden="true" />,
                            action: "file-history",
                            run: () => onFileHistory(entry.absolutePath),
                          },
                        ]
                      : []),
                  ]);
                }
                appendMenuGroup(leadingActions, editActionsFor(entry));
                const sendPath = sendPathAction(entry.absolutePath);
                const actions: MenuAction[] = [];
                appendMenuGroup(actions, sendPath);
                if (!directory) {
                  if (downloadable)
                    actions.push(...editorActions(entry.absolutePath, "file"));
                  actions.push(...revealAction(entry.absolutePath, false));
                }
                if (onExcludeFromList) {
                  appendMenuGroup(actions, [
                    {
                      label: t("Exclude from file tree"),
                      icon: <EyeOff aria-hidden="true" />,
                      action: "files-exclude-from-list",
                      run: () => onExcludeFromList(entry),
                    },
                  ]);
                }
                if (directory) {
                  appendMenuGroup(
                    actions,
                    folderActions(entry.path, entry.kind === "directory"),
                  );
                } else if (downloadable) {
                  appendMenuGroup(actions, [
                    {
                      label: t("Download…"),
                      icon: <Download aria-hidden="true" />,
                      action: "files-save",
                      run: () => onSave(entry.path),
                    },
                  ]);
                }
                return (
                  <PathMenu
                    path={entry.absolutePath}
                    mobileTitle={entry.name}
                    relativePath={entry.path}
                    locale={locale}
                    leadingActions={leadingActions}
                    actions={actions}
                    onProperties={(trigger) =>
                      onProperties(entry.path, trigger)
                    }
                    separateActions={sendPath.length === 0}
                  >
                    <div
                      className={cn(
                        "relative flex h-full cursor-pointer items-center gap-1.5 pr-2 pl-[calc(0.5rem+var(--indent))] text-xs whitespace-nowrap text-foreground select-none [--indent:min(25%,calc(var(--level,0)*0.75rem))] [@media(pointer:coarse)]:pr-0",
                        "before:pointer-events-none before:absolute before:inset-y-0 before:left-2 before:w-(--indent) before:bg-[repeating-linear-gradient(to_right,transparent_0_calc(0.75rem-1px),var(--border-subtle)_calc(0.75rem-1px)_0.75rem)] before:content-['']",
                        "[@media(hover:hover)]:hover:bg-muted/70 data-open:bg-accent data-open:outline-1 data-open:-outline-offset-1 data-open:outline-ring",
                        "group-data-[narrow=false]/split:data-[active]:bg-sidebar-accent group-data-[narrow=false]/split:data-[active]:text-foreground group-data-[narrow=false]/split:data-[active]:shadow-[inset_2px_0_0_var(--primary)]",
                        "group-focus/virtual:data-[focused]:outline-1 group-focus/virtual:data-[focused]:-outline-offset-1 group-focus/virtual:data-[focused]:outline-ring",
                        "data-[drop-target]:bg-accent data-[drop-target]:outline-1 data-[drop-target]:-outline-offset-1 data-[drop-target]:outline-ring",
                      )}
                      role="treeitem"
                      onPointerDown={(event) => {
                        // Keep the Root menu from also starting a long press.
                        if (event.pointerType !== "mouse")
                          event.stopPropagation();
                      }}
                      aria-label={showParent ? entry.path : entry.name}
                      aria-description={gitLabel ?? outside}
                      aria-level={depth + 1}
                      aria-selected={selected === entry.path}
                      aria-expanded={
                        directory && !searching ? opened : undefined
                      }
                      aria-busy={
                        (children &&
                          connected &&
                          !children.loaded &&
                          !children.error) ||
                        undefined
                      }
                      data-active={selected === entry.path || undefined}
                      data-focused={
                        (focusedPath
                          ? focusedPath === entry.path
                          : focus === rowIndex) || undefined
                      }
                      data-iori-file={entry.path}
                      data-iori-put-folder={
                        directory ? entry.path : parentOf(entry.path)
                      }
                      data-drop-target={
                        (directory && dropFolder === entry.path) || undefined
                      }
                      style={{ "--level": depth } as CSSProperties}
                      title={entry.path}
                      draggable
                      onDragStart={(event) => {
                        dragSource.current = {
                          hostKey,
                          root,
                          path: entry.path,
                        };
                        writePathDrag(event.dataTransfer, {
                          hostKey,
                          root,
                          path: entry.path,
                          absolutePath: entry.absolutePath,
                        });
                      }}
                      onDragEnd={() => {
                        dragSource.current = undefined;
                        setDropFolder(undefined);
                      }}
                      onClick={() => {
                        cancelCorrection();
                        setFocus(rowIndex, entry.path);
                        activate(entry, index);
                      }}
                    >
                      <span
                        className="inline-flex w-3.5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-3"
                        aria-hidden="true"
                      >
                        {directory && !searching && (
                          <CollapsibleChevron
                            open={opened}
                            className="size-3"
                          />
                        )}
                      </span>
                      {directory ? (
                        opened ? (
                          <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                        )
                      ) : entry.kind === "symlink" ? (
                        <Link className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <FileCode className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <FileName
                        name={entry.name}
                        parent={
                          showParent ? parentOf(entry.path) || "." : undefined
                        }
                        className={gitStatus && gitStatusColorClass(gitStatus)}
                      />
                      {outside && (
                        <span className="min-w-0 truncate text-xs text-muted-foreground">
                          {outside}
                        </span>
                      )}
                      {gitStatus && (
                        <span
                          role="img"
                          className={cn(
                            "ml-auto shrink-0 font-mono text-3xs font-semibold",
                            gitStatusColorClass(gitStatus),
                          )}
                          data-iori-git-status={gitStatus}
                          title={gitLabel}
                          aria-label={gitLabel}
                        >
                          {gitStatusLetter(gitStatus)}
                        </span>
                      )}
                      {dirtyFolder && (
                        <span
                          role="img"
                          className="ml-auto size-1.5 shrink-0 rounded-full bg-status-waiting-text"
                          data-iori-git-dirty="true"
                          title={gitLabel}
                          aria-label={gitLabel}
                        />
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="button-target-sized hidden h-full w-touch-lg text-muted-foreground mobile:inline-flex [@media(pointer:coarse)]:inline-flex"
                        aria-label={t("More actions")}
                        aria-haspopup="menu"
                        onKeyDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          // Reuse the row's long-press menu and its focus handling.
                          const button = event.currentTarget;
                          const bounds = button.getBoundingClientRect();
                          button.dispatchEvent(
                            new MouseEvent("contextmenu", {
                              bubbles: true,
                              cancelable: true,
                              clientX: bounds.left,
                              clientY: bounds.bottom,
                            }),
                          );
                        }}
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </Button>
                    </div>
                  </PathMenu>
                );
              }}
            />
          )}
        </div>
      </div>
    </PathMenu>
  );
}
