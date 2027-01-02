import {
  readFilesAppearance,
  type FilesAppearance,
} from "./files-appearance.ts";
import type { ExternalEditorSettingsTarget } from "./external-editor/controller.ts";
import type { AgentTarget } from "./forge/AgentTargetPicker.tsx";
import {
  readReadingViewPreferences,
  readReadingViewPreferencesPatch,
  type ReadingViewPreferences,
} from "./reading/view-preferences.ts";
import {
  viewStateKey,
  type DiffOpenRequest,
  type FileHistoryRequest,
  type FileOpenRequest,
  type GitOpenRequest,
  type OpenFile,
  type WorkspaceSearchRequest,
  type WorkspaceViewKind,
  type WorktreeChoice,
} from "./workspace-panel.tsx";

/** The one window a View moves to; a second move replaces what it shows. */
export const POPOUT_FILES_LABEL = "popout-files";
/** The pop-out's own saved state. It is never written into a saved layout. */
export const POPOUT_FILES_STATE_VIEW_KEY = "popout-files-state";
/** The window that owns the workspace and receives the pop-out's messages. */
export const MAIN_WINDOW_LABEL = "main";

export type PopoutCloseBehavior = "return" | "close";

/** "files" is a Files View or a folder outside the workspace; "file" is one file. */
export type PopoutViewKind = "files" | "file" | "git";

/** Everything the pop-out window needs to open the View it was given. */
export type PopoutFilesPayload = FilesAppearance & {
  scopeKey: string;
  tabId: string;
  panelId: string;
  dockPanelId: string;
  selectWorktree?: boolean;
  hostKey: string;
  hostLabel: string;
  isLocalHost?: boolean;
  hostOs?: string;
  installerSshDestination?: string;
  externalEditor?: string;
  /** The main window's connection to the Host; empty when it had none. */
  connectionId: string;
  folderPath: string;
  workspacePath: string;
  worktreePath: string;
  cwd: string;
  label: string;
  externalFolder: boolean;
  file?: OpenFile;
  worktrees: WorktreeChoice[];
  revealInFileManager: boolean;
  initialViewState?: unknown;
  /**
   * The file to open in the worktree this payload shows. It travels with the
   * payload, because a separate message would reach the View being replaced.
   */
  openRequest?: FileOpenRequest;
  closeBehavior?: PopoutCloseBehavior;
  readingView?: ReadingViewPreferences;
  viewKind?: PopoutViewKind;
  agentTargets?: AgentTarget[];
  /** Like `openRequest`, these travel with the payload to the View it opens. */
  fileHistoryRequest?: FileHistoryRequest;
  diffOpenRequest?: DiffOpenRequest;
  gitOpenRequest?: GitOpenRequest;
};

type PopoutTarget = Pick<PopoutFilesPayload, "scopeKey" | "tabId" | "panelId">;

export function samePopoutTarget(a: PopoutTarget, b: PopoutTarget) {
  return (
    a.scopeKey === b.scopeKey && a.tabId === b.tabId && a.panelId === b.panelId
  );
}

export type MainToPopoutMessage =
  | { kind: "terminal-text-result"; id: string; ok: boolean }
  | { kind: "external-editor-saved"; id: number; ok: boolean }
  | { kind: "external-editor-ssh-changed"; hostKey: string }
  | { kind: "open-file"; request: FileOpenRequest }
  | { kind: "workspace-search"; request: WorkspaceSearchRequest }
  | (FilesAppearance & {
      kind: "preferences";
      externalEditor?: string;
      hostKey?: string;
      isLocalHost?: boolean;
      hostOs?: string;
      installerSshDestination?: string;
      closeBehavior?: PopoutCloseBehavior;
      readingView?: ReadingViewPreferences;
    })
  | { kind: "worktrees"; worktrees: WorktreeChoice[] }
  | { kind: "agent-targets"; agentTargets: AgentTarget[] }
  | { kind: "file-history"; request: FileHistoryRequest }
  | { kind: "open-diff"; request: DiffOpenRequest }
  | { kind: "open-git"; request: GitOpenRequest }
  | ({ kind: "return-to-main" } & PopoutTarget)
  | ({ kind: "close-tab" } & PopoutTarget);

export type PopoutToMainMessage =
  | { kind: "external-editor-settings"; target: ExternalEditorSettingsTarget }
  | { kind: "external-editor-default"; id: number; editorId: string }
  | { kind: "external-editor-ssh-changed"; hostKey: string }
  | { kind: "shown"; payload: PopoutFilesPayload }
  | { kind: "reading-view-preferences"; patch: Partial<ReadingViewPreferences> }
  | {
      kind: "view-state";
      scopeKey: string;
      tabId: string;
      panelId: string;
      state: unknown;
    }
  | {
      kind: "returning";
      scopeKey: string;
      tabId: string;
      panelId: string;
      state: unknown;
      closeTab?: boolean;
    }
  | {
      kind: "file-history";
      scopeKey: string;
      worktreePath: string;
      absolutePath: string;
    }
  | {
      kind: "open-diff";
      scopeKey: string;
      worktreePath: string;
      path: string;
      baseBranch?: string;
    }
  | {
      kind: "send-path-to-terminal";
      scopeKey: string;
      worktreePath: string;
      absolutePath: string;
    }
  | {
      kind: "open-terminal-in-folder";
      scopeKey: string;
      worktreePath: string;
      absolutePath: string;
    }
  | { kind: "select-worktree"; scopeKey: string; path: string }
  | {
      kind: "open-file-in-main";
      scopeKey: string;
      file: OpenFile;
      standalone?: boolean;
    }
  | {
      kind: "send-text-to-terminal";
      id?: string;
      scopeKey: string;
      text: string;
      terminalId?: string;
    };

/** The state a pop-out last reported, kept for the main window to merge back. */
export type SavedPopoutFilesState = {
  scopeKey: string;
  tabId: string;
  panelId: string;
  state: unknown;
  updatedAt: number;
};

/** Files and Git Views, and an opened file or folder, move to a window. */
export function isPopoutFilesTab(
  kind: WorkspaceViewKind,
  file?: OpenFile,
): boolean {
  return (
    kind === "files" || kind === "git" || (kind === "file" && Boolean(file))
  );
}

/** The key a moved View's state is saved under; it matches `panelProps`. */
export function popoutViewStateKey(
  kind: WorkspaceViewKind,
  dockPanelId: string,
  readingPath: string,
  file?: OpenFile,
): string {
  const key = viewStateKey(dockPanelId);
  return kind === "file" && file?.kind !== "directory"
    ? key
    : `${key}:reading:${readingPath}`;
}

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isFlag = (value: unknown): value is boolean => typeof value === "boolean";
const isKind = (value: unknown): value is "file" | "directory" =>
  value === "file" || value === "directory";
const isCloseBehavior = (value: unknown): value is PopoutCloseBehavior =>
  value === "return" || value === "close";
const isViewKind = (value: unknown): value is PopoutViewKind =>
  value === "files" || value === "file" || value === "git";
const readOptionalReadingView = (value: unknown) =>
  value === undefined ? undefined : readReadingViewPreferences(value);

/** An absent member is fine; a member of another type is not. */
const absentOr = <T>(
  value: unknown,
  isType: (item: unknown) => item is T,
): value is T | undefined => value === undefined || isType(value);

/** The members that are present, as JSON text would carry them. */
function present<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, member]) => member !== undefined),
  ) as T;
}

function parseJson(raw: string | null): unknown {
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function readWorktrees(value: unknown): WorktreeChoice[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const choices: WorktreeChoice[] = [];
  for (const item of value as unknown[]) {
    if (!isFields(item) || !isText(item.path) || !isText(item.label))
      return undefined;
    if (!absentOr(item.primary, isFlag)) return undefined;
    choices.push(
      present({
        path: item.path,
        label: item.label,
        primary: item.primary,
        createdAt: isNumber(item.createdAt) ? item.createdAt : undefined,
      }),
    );
  }
  return choices;
}

function readOpenFile(value: unknown): OpenFile | undefined {
  if (!isFields(value)) return undefined;
  const { kind, absolutePath, root, path, displayPath, line, endLine, column } =
    value;
  if (
    !isText(absolutePath) ||
    !isText(root) ||
    !isText(path) ||
    !isText(displayPath) ||
    !absentOr(kind, isKind) ||
    !absentOr(line, isNumber) ||
    !absentOr(endLine, isNumber) ||
    !absentOr(column, isNumber)
  )
    return undefined;
  return present({
    kind,
    absolutePath,
    root,
    path,
    displayPath,
    line,
    endLine,
    column,
  });
}

function readOpenRequest(value: unknown): FileOpenRequest | undefined {
  if (!isFields(value)) return undefined;
  const { tabId, path, kind, line, endLine, column, id } = value;
  if (
    !isText(tabId) ||
    !isText(path) ||
    !isNumber(id) ||
    !absentOr(kind, isKind) ||
    !absentOr(line, isNumber) ||
    !absentOr(endLine, isNumber) ||
    !absentOr(column, isNumber)
  )
    return undefined;
  return present({ tabId, path, kind, line, endLine, column, id });
}

function readAgentTargets(value: unknown): AgentTarget[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const targets: AgentTarget[] = [];
  for (const item of value as unknown[]) {
    if (!isFields(item)) return undefined;
    const { terminalId, worktreePath, label, isTeamParent, cliName } = item;
    if (
      !isText(terminalId) ||
      !isText(worktreePath) ||
      !isText(label) ||
      !isFlag(isTeamParent) ||
      !absentOr(cliName, isText)
    )
      return undefined;
    targets.push(
      present({ terminalId, worktreePath, label, isTeamParent, cliName }),
    );
  }
  return targets;
}

function readFileHistoryRequest(
  value: unknown,
): FileHistoryRequest | undefined {
  if (!isFields(value)) return undefined;
  const { tabId, path, id } = value;
  if (!isText(tabId) || !isText(path) || !isNumber(id)) return undefined;
  return { tabId, path, id };
}

function readDiffOpenRequest(value: unknown): DiffOpenRequest | undefined {
  if (!isFields(value)) return undefined;
  const { tabId, path, baseBranch, id } = value;
  if (
    !isText(tabId) ||
    !isText(path) ||
    !isNumber(id) ||
    !absentOr(baseBranch, isText)
  )
    return undefined;
  return present({ tabId, path, baseBranch, id });
}

const isGitScope = (value: unknown): value is "working" | "branch" =>
  value === "working" || value === "branch";

function readGitOpenRequest(value: unknown): GitOpenRequest | undefined {
  if (!isFields(value)) return undefined;
  const { tabId, scope, baseBranch, commit, id } = value;
  if (
    !isText(tabId) ||
    !isNumber(id) ||
    !absentOr(scope, isGitScope) ||
    !absentOr(baseBranch, isText)
  )
    return undefined;
  if (commit === undefined) return present({ tabId, scope, baseBranch, id });
  if (!isFields(commit)) return undefined;
  const { hash, parent } = commit;
  if (!isText(hash) || !absentOr(parent, isText)) return undefined;
  return present({
    tabId,
    scope,
    baseBranch,
    commit: present({ hash, parent }),
    id,
  });
}

function readSearchRequest(value: unknown): WorkspaceSearchRequest | undefined {
  if (!isFields(value)) return undefined;
  const { tabId, folder, id } = value;
  if (!isText(tabId) || !isNumber(id) || !absentOr(folder, isText))
    return undefined;
  return present({ tabId, folder, id });
}

/** The payload the main window gave a pop-out window; null when it is unusable. */
export function parsePopoutFilesPayload(
  raw: string | null,
): PopoutFilesPayload | null {
  return readPayload(parseJson(raw));
}

function readPayload(value: unknown): PopoutFilesPayload | null {
  if (!isFields(value)) return null;
  const {
    scopeKey,
    tabId,
    panelId,
    dockPanelId,
    selectWorktree,
    hostKey,
    hostLabel,
    isLocalHost,
    hostOs,
    installerSshDestination,
    externalEditor,
    connectionId,
    folderPath,
    workspacePath,
    worktreePath,
    cwd,
    label,
    externalFolder,
    revealInFileManager,
    initialViewState,
    closeBehavior,
    viewKind,
  } = value;
  const appearance = readFilesAppearance(value);
  const file = value.file === undefined ? undefined : readOpenFile(value.file);
  const openRequest =
    value.openRequest === undefined
      ? undefined
      : readOpenRequest(value.openRequest);
  const agentTargets =
    value.agentTargets === undefined
      ? undefined
      : readAgentTargets(value.agentTargets);
  const fileHistoryRequest =
    value.fileHistoryRequest === undefined
      ? undefined
      : readFileHistoryRequest(value.fileHistoryRequest);
  const diffOpenRequest =
    value.diffOpenRequest === undefined
      ? undefined
      : readDiffOpenRequest(value.diffOpenRequest);
  const gitOpenRequest =
    value.gitOpenRequest === undefined
      ? undefined
      : readGitOpenRequest(value.gitOpenRequest);
  const worktrees = readWorktrees(value.worktrees);
  if (
    !isText(scopeKey) ||
    !isText(tabId) ||
    !isText(panelId) ||
    !isText(dockPanelId) ||
    !absentOr(selectWorktree, isFlag) ||
    !isText(hostKey) ||
    !isText(hostLabel) ||
    !absentOr(isLocalHost, isFlag) ||
    !absentOr(hostOs, isText) ||
    !absentOr(installerSshDestination, isText) ||
    !absentOr(externalEditor, isText) ||
    !isText(connectionId) ||
    !isText(folderPath) ||
    !isText(workspacePath) ||
    !isText(worktreePath) ||
    !isText(cwd) ||
    !isText(label) ||
    !isFlag(externalFolder) ||
    !isFlag(revealInFileManager) ||
    !appearance ||
    !absentOr(closeBehavior, isCloseBehavior) ||
    !absentOr(viewKind, isViewKind) ||
    (value.file !== undefined && !file) ||
    (value.openRequest !== undefined && !openRequest) ||
    (value.agentTargets !== undefined && !agentTargets) ||
    (value.fileHistoryRequest !== undefined && !fileHistoryRequest) ||
    (value.diffOpenRequest !== undefined && !diffOpenRequest) ||
    (value.gitOpenRequest !== undefined && !gitOpenRequest) ||
    !worktrees
  )
    return null;
  return present({
    scopeKey,
    tabId,
    panelId,
    dockPanelId,
    selectWorktree,
    hostKey,
    hostLabel,
    isLocalHost,
    hostOs,
    installerSshDestination,
    externalEditor,
    connectionId,
    folderPath,
    workspacePath,
    worktreePath,
    cwd,
    label,
    externalFolder,
    file,
    worktrees,
    revealInFileManager,
    initialViewState,
    openRequest,
    ...appearance,
    closeBehavior,
    readingView: readOptionalReadingView(value.readingView),
    viewKind,
    agentTargets,
    fileHistoryRequest,
    diffOpenRequest,
    gitOpenRequest,
  });
}

/** A message from the main window to the pop-out; null when it is unusable. */
export function parseMainToPopoutMessage(
  raw: string,
): MainToPopoutMessage | null {
  const value = parseJson(raw);
  if (!isFields(value)) return null;
  const kind = value.kind;
  switch (kind) {
    case "terminal-text-result":
      return isText(value.id) && isFlag(value.ok)
        ? { kind, id: value.id, ok: value.ok }
        : null;
    case "external-editor-saved":
      return isNumber(value.id) && isFlag(value.ok)
        ? { kind, id: value.id, ok: value.ok }
        : null;
    case "external-editor-ssh-changed":
      return isText(value.hostKey) ? { kind, hostKey: value.hostKey } : null;
    case "open-file": {
      const request = readOpenRequest(value.request);
      return request ? { kind, request } : null;
    }
    case "workspace-search": {
      const request = readSearchRequest(value.request);
      return request ? { kind: "workspace-search", request } : null;
    }
    case "preferences": {
      const appearance = readFilesAppearance(value);
      const {
        closeBehavior,
        externalEditor,
        hostKey,
        isLocalHost,
        hostOs,
        installerSshDestination,
      } = value;
      return appearance &&
        absentOr(hostKey, isText) &&
        absentOr(isLocalHost, isFlag) &&
        absentOr(hostOs, isText) &&
        absentOr(installerSshDestination, isText) &&
        absentOr(externalEditor, isText) &&
        absentOr(closeBehavior, isCloseBehavior)
        ? present({
            kind,
            ...appearance,
            closeBehavior,
            externalEditor,
            hostKey,
            isLocalHost,
            hostOs,
            installerSshDestination,
            readingView: readOptionalReadingView(value.readingView),
          })
        : null;
    }
    case "worktrees": {
      const worktrees = readWorktrees(value.worktrees);
      return worktrees ? { kind: "worktrees", worktrees } : null;
    }
    case "agent-targets": {
      const agentTargets = readAgentTargets(value.agentTargets);
      return agentTargets ? { kind, agentTargets } : null;
    }
    case "file-history": {
      const request = readFileHistoryRequest(value.request);
      return request ? { kind, request } : null;
    }
    case "open-diff": {
      const request = readDiffOpenRequest(value.request);
      return request ? { kind, request } : null;
    }
    case "open-git": {
      const request = readGitOpenRequest(value.request);
      return request ? { kind, request } : null;
    }
    case "return-to-main":
    case "close-tab": {
      const { scopeKey, tabId, panelId } = value;
      return isText(scopeKey) && isText(tabId) && isText(panelId)
        ? { kind, scopeKey, tabId, panelId }
        : null;
    }
    default:
      return null;
  }
}

/** An empty settings patch is ignored; malformed workspace messages return null. */
export function parsePopoutToMainMessage(
  raw: string,
): PopoutToMainMessage | null | undefined {
  const value = parseJson(raw);
  if (!isFields(value)) return null;
  const kind = value.kind;
  if (kind === "external-editor-settings") {
    const { target } = value;
    if (!isFields(target)) return null;
    const { section, focus, hostKey } = target;
    if (section === "general" && focus === "external-editor")
      return { kind, target: { section, focus } };
    if (
      section === "connection" &&
      focus === "external-editor-ssh" &&
      isText(hostKey)
    )
      return { kind, target: { section, focus, hostKey } };
    return null;
  }
  if (kind === "external-editor-default")
    return isNumber(value.id) && isText(value.editorId)
      ? { kind, id: value.id, editorId: value.editorId }
      : null;
  if (kind === "external-editor-ssh-changed")
    return isText(value.hostKey) ? { kind, hostKey: value.hostKey } : null;
  if (kind === "shown") {
    const payload = readPayload(value.payload);
    return payload ? { kind, payload } : null;
  }
  if (kind === "reading-view-preferences") {
    const patch = readReadingViewPreferencesPatch(value.patch);
    return Object.keys(patch).length ? { kind, patch } : undefined;
  }
  const { scopeKey } = value;
  if (!isText(scopeKey)) return null;
  switch (kind) {
    case "view-state": {
      const { tabId, panelId, state } = value;
      return isText(tabId) && isText(panelId)
        ? present({ kind, scopeKey, tabId, panelId, state })
        : null;
    }
    case "returning": {
      const { tabId, panelId, state, closeTab } = value;
      return isText(tabId) && isText(panelId) && absentOr(closeTab, isFlag)
        ? present({ kind, scopeKey, tabId, panelId, state, closeTab })
        : null;
    }
    case "file-history":
    case "send-path-to-terminal":
    case "open-terminal-in-folder": {
      const { worktreePath, absolutePath } = value;
      return isText(worktreePath) && isText(absolutePath)
        ? { kind, scopeKey, worktreePath, absolutePath }
        : null;
    }
    case "open-diff": {
      const { worktreePath, path, baseBranch } = value;
      return isText(worktreePath) &&
        isText(path) &&
        absentOr(baseBranch, isText)
        ? present({ kind, scopeKey, worktreePath, path, baseBranch })
        : null;
    }
    case "select-worktree": {
      const { path } = value;
      return isText(path) ? { kind, scopeKey, path } : null;
    }
    case "open-file-in-main": {
      const file = readOpenFile(value.file);
      const { standalone } = value;
      return file && absentOr(standalone, isFlag)
        ? present({ kind, scopeKey, file, standalone })
        : null;
    }
    case "send-text-to-terminal": {
      const { id, text, terminalId } = value;
      return absentOr(id, isText) &&
        isText(text) &&
        text !== "" &&
        absentOr(terminalId, isText)
        ? present({ kind, scopeKey, id, text, terminalId })
        : null;
    }
    default:
      return null;
  }
}

/** Validated last state saved by a pop-out window; null when absent or unusable. */
export function parseSavedPopoutFilesState(
  raw: unknown,
): SavedPopoutFilesState | null {
  if (!isFields(raw)) return null;
  const { scopeKey, tabId, panelId, state, updatedAt } = raw;
  if (!isText(scopeKey) || !isText(tabId) || !isText(panelId)) return null;
  return {
    scopeKey,
    tabId,
    panelId,
    state,
    updatedAt: isNumber(updatedAt) ? updatedAt : 0,
  };
}

/**
 * The layout's View states with the pop-out's last state in place of the panel's
 * own, when the pop-out belongs to the layout's scope. Other layouts are not touched.
 */
export function mergePopoutViewStateIntoViews(
  views: Record<string, unknown>,
  saved: SavedPopoutFilesState | null,
  currentScopeKey: string,
): Record<string, unknown> {
  if (!saved || saved.scopeKey !== currentScopeKey || saved.state === undefined)
    return views;
  return { ...views, [saved.panelId]: saved.state };
}
