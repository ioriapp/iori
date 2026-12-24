import { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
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
import { Checkbox } from "../components/ui/checkbox";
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
    () => (folders ? new Set(folders.closed) : localFolders),
    [folders?.closed, localFolders],
  );
  const toggleFolder = (folderPath: string) => {
    const next = new Set(collapsedFolders);
    if (!next.delete(folderPath)) next.add(folderPath);
    if (folders) folders.update([...next]);
    else setCollapsedFolders(next);
  };
  const treeRows = (collapsed: ReadonlySet<string>) =>
    grouped
      ? areaOrder.flatMap((area) =>
          buildChangesTreeRows(
            entries.filter((e) => e.area === area),
            collapsed,
            filter,
          ),
        )
      : buildChangesTreeRows(entries, collapsed, filter);
  const rows: ChangesTreeNode[] = useMemo(() => {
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
  scroll,
  rowHeight,
  ...rowProps
}: ChangeRowProps & {
  tree: ReturnType<typeof useChangesTree>;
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
          ? `folder:${index}:${node.path}`
          : `file:${getEntryKey(node.entry)}`;
      }}
      dataId="git-changes-tree"
      label={t("Changed files")}
      renderRow={(index) => {
        const node = rows[index];
        if (!node) return null;

        if (node.kind === "folder") {
          const collapsed = collapsedFolders.has(node.path);
          return (
            <button
              type="button"
              className="flex h-full w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent pr-2 text-left text-xs whitespace-nowrap text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset [@media(hover:hover)]:hover:bg-muted/70"
              style={{ paddingLeft: `${node.depth * 14 + 8}px` }}
              aria-expanded={!collapsed}
              data-iori-action="git-tree-folder"
              data-path={node.path}
              title={node.path}
              onClick={() => toggleFolder(node.path)}
            >
              {collapsed ? (
                <ChevronRight className="size-3.5 flex-none text-muted-foreground" />
              ) : (
                <ChevronDown className="size-3.5 flex-none text-muted-foreground" />
              )}
              {collapsed ? (
                <Folder className="size-3.5 flex-none text-muted-foreground" />
              ) : (
                <FolderOpen className="size-3.5 flex-none text-muted-foreground" />
              )}
              <NameEllipsis text={node.label} className="flex-1 font-medium" />
              <span className="flex-none text-2xs text-muted-foreground tabular-nums">
                {node.count}
              </span>
            </button>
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
            "group-data-[narrow=false]/split:bg-accent group-data-[narrow=false]/split:text-accent-foreground group-data-[narrow=false]/split:shadow-[inset_2px_0_0_var(--primary)]",
        )}
        style={{
          paddingLeft: `min(${depth * 0.875}rem, 20%)`,
        }}
        data-area={entry.area}
        data-kind={entry.kind}
        data-path={entry.path}
        data-viewed={viewed ? "true" : undefined}
      >
        {!excluded.has(entryKey) && (
          <label className="flex h-full w-7 shrink-0 cursor-pointer items-center justify-center mobile:w-10 [@media(pointer:coarse)]:w-10">
            <Checkbox
              checked={viewed}
              onCheckedChange={() => onToggleViewed(entry)}
              data-iori-action="git-toggle-viewed"
              data-path={entry.path}
              aria-label={t("Viewed")}
              title={t("Viewed")}
              className="size-3.5 cursor-pointer after:hidden"
            />
          </label>
        )}
        <button
          type="button"
          className={cn(
            "@container flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 overflow-hidden border-0 bg-transparent p-0 text-left text-xs whitespace-nowrap text-inherit outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset",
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
              className={parent ? "max-w-[80%] shrink-0" : undefined}
            />
            {parent && (
              <NameEllipsis text={parent} className="text-muted-foreground" />
            )}
          </span>
          {showArea &&
            (onStageEntry || onUnstageEntry) &&
            entry.area === "staged" && (
              <span className="flex-none rounded-xs bg-diff-add-bg px-1 text-[0.625rem] font-medium text-diff-add-text">
                {t("Staged")}
              </span>
            )}
          {showArea &&
            (onStageEntry || onUnstageEntry) &&
            entry.area === "conflict" && (
              <span className="flex-none rounded-xs bg-status-failed-bg px-1 text-[0.625rem] font-medium text-status-failed-text">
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
        </button>
        {(canStage || canUnstage || canDiscard) && (
          <span className="ml-1 flex flex-none items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100 mobile:opacity-100 [@media(pointer:coarse)]:opacity-100">
            {canDiscard && (
              <button
                type="button"
                disabled={writeBusy}
                aria-label={t("Discard changes")}
                title={t("Discard changes")}
                data-iori-action="git-discard-file"
                data-path={entry.path}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-xs border-0 bg-transparent text-muted-foreground hover:bg-destructive/15 hover:text-destructive disabled:opacity-40 mobile:size-10 [@media(pointer:coarse)]:size-10"
                onClick={(event) => {
                  event.stopPropagation();
                  onDiscardEntry!(entry);
                }}
              >
                <Undo2 className="size-3.5" aria-hidden="true" />
              </button>
            )}
            {canStage && (
              <button
                type="button"
                disabled={writeBusy}
                aria-label={t("Stage changes")}
                title={t("Stage changes")}
                data-iori-action="git-stage-file"
                data-path={entry.path}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-xs border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 mobile:size-10 [@media(pointer:coarse)]:size-10"
                onClick={(event) => {
                  event.stopPropagation();
                  onStageEntry!(entry);
                }}
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </button>
            )}
            {canUnstage && (
              <button
                type="button"
                disabled={writeBusy}
                aria-label={t("Unstage changes")}
                title={t("Unstage changes")}
                data-iori-action="git-unstage-file"
                data-path={entry.path}
                className="inline-flex size-6 cursor-pointer items-center justify-center rounded-xs border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 mobile:size-10 [@media(pointer:coarse)]:size-10"
                onClick={(event) => {
                  event.stopPropagation();
                  onUnstageEntry!(entry);
                }}
              >
                <Minus className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </span>
        )}
      </div>
    </PathMenu>
  );
}
