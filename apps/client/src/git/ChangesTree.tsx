import type { useVirtualTreeMotion } from "../reading/use-virtual-tree-motion.ts";
import { CollapsibleChevron } from "../components/ui/collapsible.tsx";
import { Button } from "../components/ui/button.tsx";
import { ItemButton } from "../components/ui/item-button.tsx";
import { useMemo, useState } from "react";
import {
  FileCode2,
  Folder,
  FolderOpen,
  History,
  Minus,
  Plus,
  Undo2,
} from "lucide-react";
import { cn } from "cn";
import type { GitChangeEntry } from "@iori/protocol";
import { translator } from "../i18n.ts";
import { ViewedToggle } from "./ViewedToggle.tsx";
import { useExternalEditorActions } from "../external-editor/menu-actions.tsx";
import { PathMenu, type MenuAction } from "../reading/PathMenu.tsx";
import { NameEllipsis } from "../reading/PathEllipsis.tsx";
import { GitListRows, type ListScroll } from "./GitListRows.tsx";
import { writePathDrag } from "../path-drag.ts";
import {
  ChangeIcon,
  kindName,
  parentDirectory,
  areaOrder,
} from "./changes.tsx";
import { buildChangesTreeRows, type ChangesTreeNode } from "./diff-review.ts";

export { buildChangesTreeRows, type ChangesTreeNode };

function defaultEntryKey(entry: GitChangeEntry): string {
  return `${entry.area}:${entry.path}`;
}

type ChangeRowProps = {
  mode: "tree" | "flat";
  selectedKey?: string;
  viewedPaths: ReadonlySet<string>;
  excluded: ReadonlySet<string>;
  locale: string;
  hostKey: string;
  repositoryRoot: string;
  onSelect: (entry: GitChangeEntry) => void;
  onToggleViewed: (entry: GitChangeEntry) => void;
  missingPaths: ReadonlySet<string>;
  onOpenInFiles?: (entry: GitChangeEntry) => void;
  onFileHistory?: (entry: GitChangeEntry) => void;
  onStageEntry?: (entry: GitChangeEntry) => void;
  onUnstageEntry?: (entry: GitChangeEntry) => void;
  onDiscardEntry?: (entry: GitChangeEntry) => void;
  writeBusy?: boolean;
  getEntryKey?: (entry: GitChangeEntry) => string;
};

// Saved paths used to apply to every section. Git paths are relative, so
// a leading slash distinguishes scoped keys even for names containing ":".
function folderKey(path: string, area?: GitChangeEntry["area"]) {
  return `/${area ?? "branch"}/${path}`;
}

function savedFolderKeys(paths: string[]) {
  return new Set(
    paths.flatMap((path) =>
      path.startsWith("/")
        ? [path]
        : [folderKey(path), ...areaOrder.map((area) => folderKey(path, area))],
    ),
  );
}

export function useChangesTree(
  entries: GitChangeEntry[],
  mode: ChangeRowProps["mode"],
  filter: string,
  grouped = false,
  folders?: { closed: string[]; update: (value: string[]) => void },
) {
  const [localFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const collapsedFolders = useMemo(
    () => (folders ? savedFolderKeys(folders.closed) : localFolders),
    [folders?.closed, localFolders],
  );
  const toggleFolder = (folderPath: string) => {
    const next = new Set(collapsedFolders);
    if (!next.delete(folderPath)) next.add(folderPath);
    if (folders) folders.update([...next]);
    else setCollapsedFolders(next);
  };
  const treeRows = (collapsed: ReadonlySet<string>) => {
    const section = (area?: GitChangeEntry["area"]) => {
      const prefix = folderKey("", area);
      const paths = new Set(
        [...collapsed]
          .filter((key) => key.startsWith(prefix))
          .map((key) => key.slice(prefix.length)),
      );
      return buildChangesTreeRows(
        area ? entries.filter((entry) => entry.area === area) : entries,
        paths,
        filter,
      ).map((node) => (node.kind === "folder" ? { ...node, area } : node));
    };
    return grouped ? areaOrder.flatMap(section) : section();
  };
  const rows = useMemo<
    (ChangesTreeNode & { area?: GitChangeEntry["area"] })[]
  >(() => {
    if (mode === "tree") {
      return treeRows(collapsedFolders);
    }
    const needle = filter.trim().toLowerCase();
    return entries
      .filter(
        (entry) =>
          !needle ||
          entry.path.toLowerCase().includes(needle) ||
          Boolean(entry.oldPath?.toLowerCase().includes(needle)),
      )
      .map((entry) => {
        const slash = entry.path.lastIndexOf("/");
        return {
          kind: "file" as const,
          entry,
          depth: 0,
          name: slash < 0 ? entry.path : entry.path.slice(slash + 1),
        };
      });
  }, [entries, mode, collapsedFolders, filter, grouped]);

  const ordered = useMemo(
    () =>
      mode === "tree" && collapsedFolders.size ? treeRows(new Set()) : rows,
    [rows],
  );
  return { rows, ordered, collapsedFolders, toggleFolder };
}

export function ChangesTreeList({
  tree: { rows, collapsedFolders, toggleFolder },
  motion,
  scroll,
  rowHeight,
  ...rowProps
}: ChangeRowProps & {
  tree: ReturnType<typeof useChangesTree>;
  motion: ReturnType<typeof useVirtualTreeMotion>;
  scroll?: ListScroll;
  rowHeight: number;
}) {
  const { locale, getEntryKey = defaultEntryKey } = rowProps;
  const t = translator(locale);

  return (
    <GitListRows
      scroll={scroll}
      count={rows.length}
      rowHeight={rowHeight}
      rowKey={(index) => {
        const node = rows[index];
        return node.kind === "folder"
          ? folderKey(node.path, node.area)
          : `file:${getEntryKey(node.entry)}`;
      }}
      dataId="git-changes-tree"
      label={t("Changed files")}
      renderRow={(index) => {
        const node = rows[index];
        if (!node) return null;

        if (node.kind === "folder") {
          const key = folderKey(node.path, node.area);
          const collapsed = collapsedFolders.has(key);
          return (
            <ItemButton
              kind="row"
              className="h-full w-full items-center gap-1.5 pr-2 text-xs whitespace-nowrap text-foreground [@media(hover:hover)]:hover:bg-muted/70"
              style={{ paddingLeft: `${node.depth * 14 + 8}px` }}
              aria-expanded={!collapsed}
              data-iori-action="git-tree-folder"
              data-area={node.area}
              data-path={node.path}
              title={node.path}
              onClick={() => {
                motion.toggle(
                  collapsed,
                  (child) =>
                    (!node.area || child.dataset.area === node.area) &&
                    !!child.dataset.path?.startsWith(`${node.path}/`),
                );
                toggleFolder(key);
              }}
            >
              <CollapsibleChevron open={!collapsed} muted />
              {collapsed ? (
                <Folder className="size-3.5 flex-none text-muted-foreground" />
              ) : (
                <FolderOpen className="size-3.5 flex-none text-muted-foreground" />
              )}
              <NameEllipsis text={node.label} className="flex-1 font-medium" />
              <span className="flex-none text-2xs text-muted-foreground tabular-nums">
                {node.count}
              </span>
            </ItemButton>
          );
        }

        return (
          <ChangeRow
            {...rowProps}
            entry={node.entry}
            depth={node.depth}
            showArea
          />
        );
      }}
    />
  );
}

export function ChangeRow({
  entry,
  depth = 0,
  showArea = false,
  mode,
  selectedKey,
  viewedPaths,
  excluded,
  locale,
  hostKey,
  repositoryRoot,
  onSelect,
  onToggleViewed,
  missingPaths,
  onOpenInFiles,
  onFileHistory,
  onStageEntry,
  onUnstageEntry,
  onDiscardEntry,
  writeBusy = false,
  getEntryKey = defaultEntryKey,
}: ChangeRowProps & {
  entry: GitChangeEntry;
  depth?: number;
  showArea?: boolean;
}) {
  const ja = locale.startsWith("ja");
  const t = translator(locale);
  const name = entry.path.slice(entry.path.lastIndexOf("/") + 1);
  const parent = mode === "flat" ? parentDirectory(entry.path) : undefined;
  const entryKey = getEntryKey(entry);
  const active = selectedKey === entryKey;
  const viewed = viewedPaths.has(entryKey);
  const issue = entry.error ? t("Unreadable") : undefined;
  const canStage = entry.area !== "staged" && Boolean(onStageEntry);
  const canUnstage = entry.area === "staged" && Boolean(onUnstageEntry);
  const canDiscard =
    (entry.area === "unstaged" || entry.area === "untracked") &&
    Boolean(onDiscardEntry);
  const editorActions = useExternalEditorActions(hostKey, t);
  const actions: MenuAction[] = [
    ...(canStage
      ? [
          {
            label: t("Stage changes"),
            icon: <Plus />,
            action: "git-stage-file",
            disabled: writeBusy,
            run: () => onStageEntry!(entry),
          },
        ]
      : []),
    ...(canUnstage
      ? [
          {
            label: t("Unstage changes"),
            icon: <Minus />,
            action: "git-unstage-file",
            disabled: writeBusy,
            run: () => onUnstageEntry!(entry),
          },
        ]
      : []),
    ...(canDiscard
      ? [
          {
            label: t("Discard changes"),
            icon: <Undo2 />,
            action: "git-discard-file",
            disabled: writeBusy,
            destructive: true,
            run: () => onDiscardEntry!(entry),
          },
        ]
      : []),
    ...(onOpenInFiles
      ? [
          {
            label: t("Open in Files"),
            icon: <FileCode2 />,
            action: "git-open-in-files",
            run: () => onOpenInFiles(entry),
          },
        ]
      : []),
    ...(entry.kind === "deleted" || missingPaths.has(entry.path)
      ? []
      : editorActions(
          entry.absolutePath,
          "file",
          undefined,
          entry.area === "staged" || entry.area === "conflict",
        )),
    ...(onFileHistory
      ? [
          {
            label: t("File history"),
            icon: <History />,
            action: "git-file-history",
            run: () => onFileHistory(entry),
          },
        ]
      : []),
  ];

  return (
    <PathMenu
      path={entry.absolutePath}
      relativePath={entry.path}
      leadingActions={actions}
      locale={locale}
    >
      <div
        className={cn(
          "group/row flex h-full w-full items-center pr-1 text-xs whitespace-nowrap text-foreground [@media(hover:hover)]:hover:bg-muted/70",
          active &&
            "group-data-[narrow=false]/split:bg-sidebar-accent group-data-[narrow=false]/split:text-foreground group-data-[narrow=false]/split:shadow-[inset_2px_0_0_var(--primary)]",
        )}
        style={{
          paddingLeft: `min(${depth * 0.875}rem, 20%)`,
        }}
        data-area={entry.area}
        data-kind={entry.kind}
        data-path={entry.path}
        data-viewed={viewed ? "true" : undefined}
      >
        <ItemButton
          kind="row"
          className={cn(
            "@container h-full flex-1 items-center gap-1 overflow-hidden pl-2 text-xs whitespace-nowrap text-inherit",
            viewed && "opacity-60",
          )}
          aria-current={active || undefined}
          data-iori-action="git-change-select"
          data-area={entry.area}
          data-kind={entry.kind}
          data-path={entry.path}
          title={`${entry.oldPath ? `${entry.oldPath} → ` : ""}${entry.path} · ${kindName(entry.kind, ja)}${issue ? ` · ${issue}` : ""}`}
          draggable
          onDragStart={(event) =>
            writePathDrag(event.dataTransfer, {
              hostKey,
              root: repositoryRoot,
              path: entry.path,
              absolutePath: entry.absolutePath,
            })
          }
          onClick={() => onSelect(entry)}
        >
          <ChangeIcon kind={entry.kind} ja={ja} />
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <NameEllipsis
              text={name}
              className={parent ? "max-w-16/20 shrink-0" : undefined}
            />
            {parent && (
              <NameEllipsis text={parent} className="text-muted-foreground" />
            )}
          </span>
          {showArea &&
            (onStageEntry || onUnstageEntry) &&
            entry.area === "staged" && (
              <span className="flex-none rounded-xs bg-diff-add-bg px-1 text-3xs font-medium text-diff-add-text">
                {t("Staged")}
              </span>
            )}
          {showArea &&
            (onStageEntry || onUnstageEntry) &&
            entry.area === "conflict" && (
              <span className="flex-none rounded-xs bg-status-failed-bg px-1 text-3xs font-medium text-status-failed-text">
                {t("Conflict")}
              </span>
            )}
          {issue && (
            <span className="flex-none text-xs text-status-failed-text">
              {issue}
            </span>
          )}
          {(entry.addedLines !== undefined ||
            entry.removedLines !== undefined) && (
            <span className="ml-auto flex shrink-0 gap-1 text-2xs tabular-nums @max-[10rem]:hidden">
              {entry.addedLines ? (
                <span className="text-diff-add-text">+{entry.addedLines}</span>
              ) : null}
              {entry.removedLines ? (
                <span className="text-diff-del-text">
                  −{entry.removedLines}
                </span>
              ) : null}
            </span>
          )}
        </ItemButton>
        {(canStage || canUnstage || canDiscard) && (
          <span className="ml-1 flex flex-none items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100 mobile:opacity-100 [@media(pointer:coarse)]:opacity-100">
            {canDiscard && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={writeBusy}
                aria-label={t("Discard changes")}
                title={t("Discard changes")}
                data-iori-action="git-discard-file"
                data-path={entry.path}
                className="text-muted-foreground mobile:size-10 hover:text-destructive"
                onClick={(event) => {
                  event.stopPropagation();
                  onDiscardEntry!(entry);
                }}
              >
                <Undo2 className="size-3.5" aria-hidden="true" />
              </Button>
            )}
            {canStage && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={writeBusy}
                aria-label={t("Stage changes")}
                title={t("Stage changes")}
                data-iori-action="git-stage-file"
                data-path={entry.path}
                className="text-muted-foreground mobile:size-10"
                onClick={(event) => {
                  event.stopPropagation();
                  onStageEntry!(entry);
                }}
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </Button>
            )}
            {canUnstage && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={writeBusy}
                aria-label={t("Unstage changes")}
                title={t("Unstage changes")}
                data-iori-action="git-unstage-file"
                data-path={entry.path}
                className="text-muted-foreground mobile:size-10"
                onClick={(event) => {
                  event.stopPropagation();
                  onUnstageEntry!(entry);
                }}
              >
                <Minus className="size-3.5" aria-hidden="true" />
              </Button>
            )}
          </span>
        )}
        {!excluded.has(entryKey) && (
          <ViewedToggle
            label={t("Viewed")}
            viewed={viewed}
            path={entry.path}
            onClick={() => onToggleViewed(entry)}
          />
        )}
      </div>
    </PathMenu>
  );
}
