import {
  readFilesAppearance,
  type FilesAppearance,
} from "./files-appearance.ts";
import type { FolderHistoryItem } from "@iori/protocol";
import type { FilesViewState } from "./files/FilesPane.tsx";
import { randomUuid } from "./random-uuid.ts";
import type { FilePosition } from "./reading/positions.ts";
import type { ReadingViewPreferences } from "./reading/view-preferences.ts";
import type { OpenFile, WorktreeChoice } from "./workspace-panel.tsx";

export type WebFilesSource = Omit<FilesAppearance, "locale"> & {
  hostLabel: string;
  workspacePath: string;
  folderPath: string;
  /** The workspace's worktree. The Files view may show a child or an outside folder. */
  worktreePath: string;
  /** Children may work in a separate repository outside the parent's list. */
  worktrees: (WorktreeChoice & { outsideWorkspace?: boolean })[];
};

export type WebFilesTab = WebFilesSource & {
  id: string;
  browserId: string;
  hostKey: string;
  root: string;
  label: string;
  externalFolder: boolean;
  standalone?: OpenFile;
  locale: string;
  readingView: ReadingViewPreferences;
  view: FilesViewState;
  positions: Record<string, FilePosition>;
};

export function filesTabUrl(href: string, id: string) {
  return new URL(`/#files-tab=${id}`, href).href;
}

// An invalid Files URL must not open the normal workspace and save its layout.
export function readFilesTabId(hash: string): string | null | undefined {
  const ids = new URLSearchParams(hash.slice(1)).getAll("files-tab");
  if (!ids.length) return undefined;
  return ids.length === 1 &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(ids[0])
    ? ids[0]
    : null;
}

// A new same-origin tab inherits a copy of sessionStorage. Replace its one
// slot, even when opening from another Files tab. No shared storage or expiry.
const storageKey = "iori.filesTab.v1";
export function saveFilesTab(
  storage: Pick<Storage, "setItem">,
  tab: WebFilesTab,
) {
  storage.setItem(storageKey, JSON.stringify(tab));
}

export function readFilesTab(
  storage: Pick<Storage, "getItem">,
  id: string | null,
  browserId: string | null,
): WebFilesTab | null {
  if (!id || !browserId) return null;
  try {
    const value: WebFilesTab | null = JSON.parse(
      storage.getItem(storageKey) ?? "null",
    );
    if (
      !value ||
      value.id !== id ||
      value.browserId !== browserId ||
      ![
        value.hostKey,
        value.hostLabel,
        value.workspacePath,
        value.folderPath,
        value.worktreePath,
        value.root,
        value.label,
      ].every((item) => typeof item === "string") ||
      !Array.isArray(value.worktrees) ||
      !value.worktrees.every(
        (item) =>
          typeof item?.path === "string" && typeof item.label === "string",
      ) ||
      !value.view ||
      (value.view.active !== undefined &&
        typeof value.view.active !== "string") ||
      !value.positions ||
      (value.standalone &&
        (value.standalone.root !== value.root ||
          typeof value.standalone.path !== "string" ||
          typeof value.standalone.absolutePath !== "string"))
    )
      return null;
    const appearance = readFilesAppearance(value);
    return appearance ? { ...value, ...appearance } : null;
  } catch {
    return null;
  }
}

export function filesTabView(
  view: FilesViewState,
  path?: string,
): FilesViewState {
  return path
    ? {
        ...view,
        tabs: view.tabs.includes(path) ? view.tabs : [...view.tabs, path],
        active: path,
        detailOpen: true,
      }
    : view;
}

export function filesTabTitle({
  standalone,
  view,
  label,
  externalFolder,
  root,
  hostLabel,
}: WebFilesTab) {
  const path = standalone?.path ?? view.active;
  const target = externalFolder ? root.split(/[\\/]/u).at(-1) : label;
  return `${path?.split("/").at(-1) || target || label} · ${hostLabel} — iori`;
}

export function matchesFilesWorkspace(
  tab: WebFilesTab,
  hostKey: string,
  folders: FolderHistoryItem[],
) {
  if (hostKey !== tab.hostKey) return false;
  return folders.some((folder) => {
    if (!folder.inSidebar || folder.workspacePath !== tab.workspacePath)
      return false;
    const includes = (path: string) =>
      folder.kind === "git"
        ? folder.worktrees?.some(
            (worktree) => !worktree.removing && worktree.path === path,
          )
        : folder.path === path;
    return (
      (folder.path === tab.folderPath || includes(tab.folderPath)) &&
      includes(tab.worktreePath) &&
      (tab.externalFolder ||
        tab.standalone ||
        includes(tab.root) ||
        tab.worktrees.some(
          (item) => item.outsideWorkspace && item.path === tab.root,
        ))
    );
  });
}

export type FilesTabFailure = "blocked" | "failed";

/** Keep the user gesture even when an edit still needs saving. */
export async function openFilesTab(
  loading: string,
  prepare: () => Promise<Omit<WebFilesTab, "id"> | undefined>,
): Promise<FilesTabFailure | undefined> {
  let tab: Window | null = null;
  try {
    // With noopener even a successful open returns null. Open only a blank
    // same-origin document, then remove its opener before any navigation.
    tab = window.open("about:blank", "_blank");
    if (tab === null) return "blocked";
    tab.opener = null;
    tab.document.title = loading;
    tab.document.body.textContent = loading;
    const target = await prepare();
    if (tab.closed || tab.location.href !== "about:blank") return;
    if (!target) {
      tab.close();
      return "failed";
    }
    const id = randomUuid();
    saveFilesTab(tab.sessionStorage, { ...target, id });
    tab.location.replace(filesTabUrl(location.href, id));
  } catch {
    tab?.close();
    return "failed";
  }
}
