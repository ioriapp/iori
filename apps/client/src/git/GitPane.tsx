import { useVirtualTreeMotion } from "../reading/use-virtual-tree-motion.ts";
import { useReadingConnected } from "../reading/useConnectionRetry.ts";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  CollapsibleChevron,
} from "../components/ui/collapsible.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "../components/ui/select.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "../components/ui/dialog.tsx";
import { connection } from "../connection.ts";
import { ItemButton } from "../components/ui/item-button.tsx";
import { useIsMobile } from "../hooks/use-mobile.ts";
import { translator } from "../i18n.ts";
import { randomUuid } from "../random-uuid.ts";
import { useNarrowBack } from "../reading/useNarrowBack.ts";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
  useLayoutEffect,
} from "react";
import { cn } from "cn";
import {
  ChevronLeft,
  CircleAlert,
  FolderTree,
  GitCompareArrows,
  History,
  List,
  Minus,
  PanelLeft,
  Plus,
  Search,
  X,
} from "lucide-react";
import type {
  GitChangeArea,
  GitChangeEntry,
  GitCommitFile,
  GitDiffSource,
  GitHistoryEntry,
  GitRepositoryStatus,
  GitWriteResult,
  ReadResultByMethod,
} from "@iori/protocol";
import type { GitOpenOptions, OpenFile } from "../workspace-panel.tsx";
import type { AgentTarget } from "../forge/AgentTargetPicker.tsx";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "../components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { SplitPane } from "../reading/SplitPane.tsx";
import { useSavedViewState } from "../reading/savedViewState.ts";
import type { TextPosition } from "../reading/TextRows.tsx";
import { useReadingViewPreferences } from "../reading/view-preferences-context.tsx";
import {
  WorktreePicker,
  type WorktreeChoice,
} from "../reading/WorktreePicker.tsx";
import { GitListRows, useGitListScroll } from "./GitListRows.tsx";

import { usePagedList } from "../reading/paged.ts";
import {
  ReadError,
  ReadConnectionLost,
  readErrorCopy,
  type ReadingTransport,
} from "../reading/transport.ts";
import { formatDate } from "../reading/format.ts";
import { LIST_ROW_PROBE_CLASS, useRowHeight } from "../reading/rowHeight.ts";
import type { FilesFlush } from "../files/FilesPane.tsx";
import {
  MultiDiffStream,
  readGitPages,
  type ReviewPosition,
  type DiffItem,
  type StreamOptions,
} from "./MultiDiffStream.tsx";
import type { ComposingTarget } from "./SplitDiffView.tsx";
import type { DiffCommand } from "./DiffViewer.tsx";
import {
  changeEntryTargetKey,
  commentMatchesTarget,
  isLegacyViewedKey,
  hasUnsavedEdit,
  nextAnchorKeyAfterRemoval,
  type GitTargetIdentity,
} from "./diff-review.ts";
import { CommitDetail } from "./CommitDetail.tsx";
import { areaName, areaOrder } from "./changes.tsx";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingEmpty, ReadingLoading } from "../reading/ReadingStates.tsx";
import {
  ChangesTreeList,
  ChangeRow,
  useChangesTree,
  type ChangesTreeNode,
} from "./ChangesTree.tsx";
import {
  DiffCommentsControls,
  formatDiffCommentsForAgent,
  type DiffComment,
} from "./DiffComments.tsx";
import {
  GitCommitBox,
  GitDiscardDialog,
  GitRemoteBar,
  type GitDiscardTarget,
  type GitRemoteBarProps,
} from "./GitWriteControls.tsx";

// Only translate messages defined by the Host. Git's own output is already redacted.
const gitWriteMessages = new Set([
  "Git operation failed.",
  "Expected an untracked file.",
  "File is no longer untracked.",
  "Hunk is no longer available.",
  "Diff has changed. Reload and try again.",
  "Switch to a branch before pushing.",
  "The Git push destination must be a branch.",
  "Configure a push remote for this branch.",
  "No staged changes to commit.",
]);

export type GitPaneProps = {
  transport: ReadingTransport;
  hostKey: string;
  /** The worktree or folder; Git reads the repository that contains it. */
  root: string;
  /** The worktree's name, shown until Git reports the branch. */
  label: string;
  /** The opened folder's worktrees, to switch this View between. */
  worktrees?: WorktreeChoice[];
  onSelectWorktree?: (path: string) => void;
  locale?: string;
  visible?: boolean;
  /** The View's state as saved with the workspace layout. */
  viewState?: unknown;
  onViewState?: (state: GitViewState) => void;
  onBackHandler?: (handler: (() => boolean) | undefined) => void;
  /** Shows the history of this file (repository-relative or an absolute Host path). */
  fileHistoryRequest?: { path: string; id: number };
  onFileHistoryShown?: (id: number) => void;
  /** Opens the diff of this changed file in the Changes tab (working tree or branch diff). */
  diffOpenRequest?: { path: string; baseBranch?: string; id: number };
  onDiffOpened?: (id: number) => void;
  /** Shows all changes of a scope, or one commit or range of commits. */
  gitOpenRequest?: Omit<GitOpenOptions, "label"> & { id: number };
  onGitOpened?: (id: number) => void;
  /** Opens this file in Files View (optionally at a 1-based line). */
  onOpenFile?: (file: OpenFile, standalone?: boolean) => void;
  /** Eligible non-child Agent/Terminal destinations. */
  agentTargets?: AgentTarget[];
  onOpenPr?: () => void;
  onLaunchCli?: () => void;
  onOpenTerminal?: () => void;
  /** Sends formatted diff review comments into an eligible Agent/Terminal input without Enter. */
  registerFlush?: (flush: FilesFlush | undefined) => void;
  onSendTextToTerminal?: (
    text: string,
    terminalId?: string,
  ) => boolean | Promise<boolean>;
};

type Selected = Pick<
  GitChangeEntry,
  "area" | "path" | "oldPath" | "kind" | "stages" | "absolutePath"
> & { branchScope?: boolean };
export type GitViewState = ReviewPosition & {
  changesFilter?: string;
  folders?: string[];
  commitPosition?: ReviewPosition;
  filesClosed?: boolean;
  composers?: Record<string, ComposingTarget>;
  edits?: Record<string, string>;
  stages?: Record<string, 1 | 2 | 3>;
  mode: "changes" | "history";
  scope?: "working" | "branch";
  baseBranch?: string;
  splitDiffRatio?: number;
  commitDetailHeight?: number;
  change?: Selected;
  stage?: 1 | 2 | 3;
  commit?: string;
  parent?: string;
  commitFile?: GitCommitFile;
  filter?: string;
  closed: GitChangeArea[];
  listOpen: boolean;
  detailOpen: boolean;
  diff: TextPosition;
  /** The list's share of the width, in percent. */
  ratio?: number;
  /** Review comments not yet sent to an Agent. */
  comments?: DiffComment[];
  /** The files marked viewed, each with the change that was marked. */
  viewedFingerprints?: Record<string, string>;
  /** The message and amend mark of a commit not yet made. */
  commitMessage?: string;
  commitAmend?: boolean;
};
type ViewState = GitViewState;
type Counts = ReadResultByMethod["git.status"]["counts"];
type Row =
  | { section: GitChangeArea; count: number }
  | { area: GitChangeArea; index: number };

function changePaths(entry: GitChangeEntry) {
  return entry.kind === "renamed" && entry.oldPath
    ? [entry.path, entry.oldPath]
    : [entry.path];
}

function filteredChangePaths(rows: ChangesTreeNode[]) {
  const stage: string[] = [];
  const unstage: string[] = [];
  for (const row of rows) {
    if (row.kind !== "file") continue;
    const { entry } = row;
    if (entry.area === "staged") unstage.push(...changePaths(entry));
    else if (entry.area === "unstaged" || entry.area === "untracked")
      stage.push(...changePaths(entry));
  }
  return { stage, unstage };
}

const isCommitHash = (base: string) =>
  /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(base);
const baseName = (base: string) =>
  isCommitHash(base) ? base.slice(0, 10) : base;
const noEntries: GitChangeEntry[] = [];
const noFolders: string[] = [];
function initialStage(entry: Selected) {
  return entry.area === "conflict"
    ? entry.stages?.includes(2)
      ? 2
      : (entry.stages?.[0] ?? 2)
    : undefined;
}
function changeSource(
  entry: Selected,
  scope: GitTargetIdentity["scope"],
  base?: string,
  stage?: 1 | 2 | 3,
): GitDiffSource {
  const { path, oldPath, area } = entry;
  if (scope === "branch" && base)
    return {
      kind: "branch",
      base,
      path,
      oldPath,
      ...(area === "untracked" ? { untracked: true } : {}),
    };
  if (area === "conflict") return { kind: "stage", path, stage: stage ?? 2 };
  return { kind: "change", area, path, oldPath };
}
function readDiffPosition(saved?: Partial<TextPosition>): TextPosition {
  const { top = 0, selection } = saved ?? {};
  return { top, query: "", selection };
}

// A saved state is read leniently; the shape is iori's own, so only the types
// the View relies on are kept.
function readViewState(value: unknown): ViewState {
  const saved: Partial<ViewState> =
    value && typeof value === "object" ? { ...value } : {};
  return {
    activeTargetKey:
      saved.activeTargetKey ??
      (saved.change
        ? changeEntryTargetKey(
            saved.change,
            saved.change.branchScope ? "branch" : "working",
            saved.baseBranch,
            saved.stage,
          )
        : undefined),
    changesFilter:
      typeof saved.changesFilter === "string" ? saved.changesFilter : "",
    anchorOffset: saved.anchorOffset,
    anchorRow: saved.anchorRow,
    collapsed: saved.collapsed,
    commitPosition: saved.commitPosition,
    filesClosed: saved.filesClosed,
    composers: saved.composers,
    edits: saved.edits,
    stages:
      saved.stages ??
      (saved.stage && saved.change
        ? { [saved.change.path]: saved.stage }
        : undefined),
    folders: Array.isArray(saved.folders) ? saved.folders : [],
    mode: saved.mode === "history" ? "history" : "changes",
    scope: saved.scope === "branch" ? "branch" : "working",
    baseBranch:
      typeof saved.baseBranch === "string" ? saved.baseBranch : undefined,
    splitDiffRatio: saved.splitDiffRatio,
    commitDetailHeight: saved.commitDetailHeight,
    change: saved.change,
    stage: saved.stage,
    commit: saved.commit,
    parent: saved.parent,
    commitFile: saved.commitFile,
    filter: saved.filter,
    closed: Array.isArray(saved.closed) ? saved.closed : [],
    listOpen: saved.listOpen !== false,
    detailOpen:
      saved.detailOpen === true ||
      (saved.detailOpen === undefined && Boolean(saved.change || saved.commit)),
    diff: readDiffPosition(saved.diff),
    ratio: saved.ratio,
    comments: Array.isArray(saved.comments) ? saved.comments : [],
    viewedFingerprints:
      saved.viewedFingerprints && typeof saved.viewedFingerprints === "object"
        ? Object.fromEntries(
            Object.entries(saved.viewedFingerprints).filter(
              ([key]) => !isLegacyViewedKey(key),
            ),
          )
        : {},
    commitMessage:
      typeof saved.commitMessage === "string" ? saved.commitMessage : "",
    commitAmend: saved.commitAmend === true,
  };
}

/** A View of the workspace frame: the frame supplies the Host, the folder and the saved state. */
export function GitPane(props: GitPaneProps) {
  return (
    <GitWorkspace
      key={JSON.stringify([props.hostKey, props.root])}
      {...props}
    />
  );
}

// GitWorkspace is keyed by Host and root. A notification while a read is
// running queues one read of the latest state without cancelling the first.
function useGitRead(
  transport: ReadingTransport,
  scope: string | undefined,
  base: string | undefined,
  enabled: boolean,
  refresh: unknown,
  read: (signal: AbortSignal) => Promise<void>,
) {
  const latest = useRef<typeof read>(undefined);
  latest.current = enabled ? read : undefined;
  const trigger = useRef<() => void>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    let again = false;
    trigger.current = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      do {
        again = false;
        await latest.current?.(controller.signal);
      } while (again && !controller.signal.aborted);
      running = false;
    };
    return () => controller.abort();
  }, [transport, scope, base]);
  useEffect(() => {
    if (enabled) trigger.current?.();
  }, [transport, scope, base, enabled, refresh]);
}

function GitWorkspace({
  transport,
  hostKey,
  root,
  label,
  worktrees = [],
  onSelectWorktree,
  locale = "en",
  visible = true,
  viewState,
  onViewState,
  onBackHandler,
  fileHistoryRequest,
  onFileHistoryShown,
  diffOpenRequest,
  onDiffOpened,
  gitOpenRequest,
  onGitOpened,
  onOpenFile,
  agentTargets,
  onOpenPr,
  onLaunchCli,
  onOpenTerminal,
  onSendTextToTerminal,
  registerFlush,
}: GitPaneProps) {
  const ja = locale.startsWith("ja");
  const t = translator(locale);
  const { preferences, update: updatePreferences } =
    useReadingViewPreferences();
  const [view, setView] = useState(() => readViewState(viewState));
  const [paneNarrow, setNarrow] = useState(true);
  const mobile = useIsMobile();
  const narrow = paneNarrow || mobile;
  const snapshot = useRef<StreamOptions["snapshot"]["current"]>(undefined);
  const [diffRefresh, setDiffRefresh] = useState(0);
  const [jump, setJump] = useState<DiffCommand>();
  const openedFingerprints = useMemo(
    () => new Map<string, string | undefined>(),
    [diffRefresh, transport],
  );
  const [workingLoadedEntries, setWorkingEntries] =
    useState<GitChangeEntry[]>(noEntries);
  const [statusError, setStatusError] = useState<unknown>();
  const [loadedBase, setLoadedBase] = useState<string>();
  const [verified, setVerified] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (!visible) setVerified(new Set());
  }, [visible]);
  const [pendingHunk, setPendingHunk] = useState<{
    key: string;
    index: number;
    entries: GitChangeEntry[];
    order: string[];
  }>();

  const [repository, setRepository] = useState<GitRepositoryStatus>();
  const [isRepository, setIsRepository] = useState<boolean>();
  const [counts, setCounts] = useState<Counts>();

  const [commitRefresh, setCommitRefresh] = useState(0);
  const [watchError, setWatchError] = useState<string>();
  const [watchRetry, setWatchRetry] = useState(0);
  const [branchesState, setBranchesState] = useState<{
    current?: string;
    defaultBase?: string;
    branches: string[];
    loaded: boolean;
    error?: unknown;
  }>({ branches: [], loaded: false });
  const [branchRefresh, setBranchRefresh] = useState(0);
  const [branchData, setBranchEntries] = useState<GitChangeEntry[]>([]);
  const [branchLoading, setBranchLoading] = useState(false);
  const [branchError, setBranchError] = useState<unknown>();
  const changesFilter = view.changesFilter ?? "";
  const setChangesFilter = (value: string) => update({ changesFilter: value });
  const filterInput = useRef<HTMLInputElement>(null);
  const [writeBusy, setWriteBusy] = useState<NonNullable<
    GitRemoteBarProps["busy"]
  > | null>(null);
  const [writeError, setWriteError] = useState<{
    summary: string;
    reason?: string;
  }>();
  const [success, setSuccess] = useState<{
    kind: "push" | "fetch";
    branch?: string;
    head?: string;
  }>();
  const [canCreatePr, setCanCreatePr] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const diverged = !!repository?.ahead && !!repository.behind;
  const pushed =
    success?.kind === "push" &&
    success.branch === repository?.branch &&
    success.head === repository?.head;
  const supportsPr = Boolean(onOpenPr);
  useEffect(() => {
    setCanCreatePr(false);
    if (!pushed || !supportsPr) return;
    const controller = new AbortController();
    void connection
      .requestHost(
        hostKey,
        "forge.pr",
        { path: root },
        undefined,
        controller.signal,
      )
      .then((response) => {
        if (!controller.signal.aborted && response?.ok)
          setCanCreatePr(response.result.canCreate);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [hostKey, root, pushed, success, supportsPr]);
  const [discardRequest, setDiscardRequest] = useState<{
    target: GitDiscardTarget;
    run: () => Promise<void>;
  }>();
  const writeBusyRef = useRef(writeBusy);
  writeBusyRef.current = writeBusy;
  const update = (value: Partial<ViewState>) =>
    setView((current) => ({ ...current, ...value }));
  // Comments, viewed marks and the commit draft are part of the View's saved
  // state, so they stay when it moves to a window or shows another worktree.
  const comments = view.comments ?? [];
  const viewedFingerprints = view.viewedFingerprints ?? {};
  const setComments = (change: (current: DiffComment[]) => DiffComment[]) =>
    setView((current) => ({
      ...current,
      comments: change(current.comments ?? []),
    }));
  const row = useRowHeight();
  const { viewport, header, scroll } = useGitListScroll(row.height);

  // A file's history asked for by Files is shown once.
  const shown = useRef(onFileHistoryShown);
  shown.current = onFileHistoryShown;
  useEffect(() => {
    if (!fileHistoryRequest) return;
    update({
      mode: "history",
      filter: fileHistoryRequest.path,
      commit: undefined,
      commitFile: undefined,
      detailOpen: false,
    });
    shown.current?.(fileHistoryRequest.id);
  }, [fileHistoryRequest]);

  const diffOpened = useRef(onDiffOpened);
  diffOpened.current = onDiffOpened;
  const [pathRequest, setPathRequest] =
    useState<GitPaneProps["diffOpenRequest"]>();
  useEffect(() => {
    if (!diffOpenRequest) return;
    setPathRequest(diffOpenRequest);
    update({
      mode: "changes",
      scope: diffOpenRequest.baseBranch ? "branch" : "working",
      changesFilter: "",
      detailOpen: true,
      change: undefined,
      activeTargetKey: undefined,
      anchorOffset: undefined,
    });
  }, [diffOpenRequest]);

  // A branch diff asked for from outside needs a branch to compare with; it is
  // known only once the branches are read.
  const [branchRequested, setBranchRequested] = useState(false);
  const gitOpened = useRef(onGitOpened);
  gitOpened.current = onGitOpened;
  useEffect(() => {
    if (!gitOpenRequest) return;
    const { id, scope = "working", baseBranch, commit } = gitOpenRequest;
    setPathRequest(undefined);
    setJump(undefined);
    setBranchRequested(!commit && scope === "branch");
    update(
      commit
        ? {
            mode: "history",
            filter: undefined,
            commit: commit.hash,
            parent: commit.parent,
            commitFile: undefined,
            commitPosition: undefined,
            detailOpen: true,
          }
        : {
            mode: "changes",
            scope,
            ...(baseBranch ? { baseBranch } : {}),
            changesFilter: "",
            detailOpen: true,
            change: undefined,
            activeTargetKey: undefined,
            anchorOffset: undefined,
            anchorRow: undefined,
          },
    );
    gitOpened.current?.(id);
  }, [gitOpenRequest]);
  // The view is saved with the workspace layout shortly after it changes, and
  // at once when the View closes.
  const saveRatio = useSavedViewState(view, onViewState);
  const listRatio = useRef(view.ratio);
  const changeRatio = useCallback(
    (ratio: number) => {
      listRatio.current = ratio;
      saveRatio(ratio);
    },
    [saveRatio],
  );
  const latest = useRef(view);
  latest.current = view;
  useLayoutEffect(() => {
    registerFlush?.(async () => {
      const current = latest.current;
      const anchor = snapshot.current?.();
      const position =
        current.mode === "history"
          ? { commitPosition: { ...current.commitPosition, ...anchor } }
          : anchor;
      return {
        ok: true,
        viewState: { ...current, ...position, ratio: listRatio.current },
      };
    });
    return () => registerFlush?.(undefined);
  }, [registerFlush]);
  // Drafts are saved at once: a move to or from another window hands over the
  // last saved state, which a delayed save may not have reached yet.
  const savedDrafts = useRef(view);
  useEffect(() => {
    const previous = savedDrafts.current;
    savedDrafts.current = view;
    if (
      previous.mode !== view.mode ||
      previous.scope !== view.scope ||
      previous.baseBranch !== view.baseBranch ||
      previous.activeTargetKey !== view.activeTargetKey ||
      previous.commit !== view.commit ||
      previous.commitPosition?.activeTargetKey !==
        view.commitPosition?.activeTargetKey ||
      previous.parent !== view.parent ||
      previous.detailOpen !== view.detailOpen ||
      previous.comments !== view.comments ||
      previous.viewedFingerprints !== view.viewedFingerprints ||
      previous.commitMessage !== view.commitMessage ||
      previous.commitAmend !== view.commitAmend
    )
      onViewState?.({ ...view, ratio: listRatio.current });
  }, [view]);

  const [imageOpen, setImageOpen] = useState(false);
  const imageBack = useRef<(() => boolean) | undefined>(undefined);
  const setImageBack = useCallback((handler: (() => boolean) | undefined) => {
    imageBack.current = handler;
    setImageOpen(!!handler);
  }, []);
  const showsDetail = narrow && view.detailOpen;
  useNarrowBack(
    onBackHandler,
    showsDetail,
    () => {
      if (imageBack.current?.()) return true;
      update({ detailOpen: false });
      return true;
    },
    imageOpen,
  );
  useGitRead(
    transport,
    undefined,
    undefined,
    visible,
    branchRefresh,
    async (signal) => {
      let metadata: ReadResultByMethod["git.status"];
      await readGitPages(async (start) => {
        const page = await transport.request(
          "git.status",
          { root, start, count: 512 },
          signal,
        );
        metadata = page;
        return {
          items: page.entries,
          total: areaOrder.reduce((n, a) => n + page.counts[a], 0),
        };
      }, signal)
        .then((entries) => {
          if (signal.aborted) return;
          setIsRepository(metadata.isRepository);
          setRepository(metadata.repository);
          setCounts(metadata.counts);
          setWorkingEntries(entries);
          setStatusError(undefined);
        })
        .catch((error) => {
          if (!signal.aborted && !(error instanceof ReadConnectionLost))
            setStatusError(error);
        });
    },
  );
  const history = usePagedList<GitHistoryEntry>(
    `history:${root}:${view.filter ?? ""}`,
    async (start, count, signal) => {
      const result = await transport.request(
        "git.history",
        { root, start, count, ...(view.filter ? { path: view.filter } : {}) },
        signal,
      );
      return { items: result.commits, hasMore: result.hasMore };
    },
    64,
  );

  const scope = view.scope ?? "working";
  const listLayout = preferences.gitListLayout;
  const matchedBase = view.baseBranch
    ? branchesState.branches.includes(view.baseBranch) ||
      isCommitHash(view.baseBranch)
      ? view.baseBranch
      : branchesState.branches.find(
          (branch) => branch === `origin/${view.baseBranch}`,
        )
    : undefined;
  useEffect(() => {
    if (view.mode === "history" || !view.detailOpen) setJump(undefined);
  }, [view.mode, view.detailOpen]);
  const requestedBase = pathRequest?.baseBranch;
  const remoteBase =
    requestedBase &&
    !requestedBase.includes("/") &&
    branchesState.branches.includes("origin/" + requestedBase)
      ? "origin/" + requestedBase
      : requestedBase;
  const effectiveBase =
    remoteBase ??
    matchedBase ??
    (!branchesState.loaded && view.baseBranch
      ? view.baseBranch
      : branchesState.defaultBase);

  useEffect(() => {
    if (!branchRequested || !branchesState.loaded || branchesState.error)
      return;
    setBranchRequested(false);
    if (!effectiveBase) update({ scope: "working" });
  }, [branchRequested, branchesState, effectiveBase]);

  // A worktree can start from a commit that no branch points to.
  const baseChoices =
    effectiveBase &&
    isCommitHash(effectiveBase) &&
    !branchesState.branches.includes(effectiveBase)
      ? [...branchesState.branches, effectiveBase]
      : branchesState.branches;

  const branchEntries = loadedBase === effectiveBase ? branchData : noEntries;
  useGitRead(
    transport,
    undefined,
    undefined,
    visible && isRepository !== false,
    branchRefresh,
    async (signal) => {
      setBranchesState((prev) => ({
        ...prev,
        loaded: Boolean(prev.defaultBase),
        error: undefined,
      }));
      await transport
        .request("git.branches", { root }, signal)
        .then((result) => {
          if (signal.aborted) return;
          setBranchesState({
            current: result.current,
            defaultBase:
              result.defaultBase === result.current
                ? undefined
                : result.defaultBase,
            branches: result.branches.filter((b) => b !== result.current),
            loaded: true,
          });
        })
        .catch((error) => {
          if (signal.aborted || error instanceof ReadConnectionLost) return;
          setBranchesState((prev) => ({
            ...prev,
            loaded: true,
            error,
          }));
        });
    },
  );

  const readBranch =
    visible &&
    view.mode === "changes" &&
    scope === "branch" &&
    Boolean(effectiveBase) &&
    (!requestedBase || branchesState.loaded);
  useEffect(() => {
    if (!readBranch) setBranchLoading(false);
  }, [readBranch]);
  useGitRead(
    transport,
    scope,
    effectiveBase,
    readBranch,
    branchRefresh,
    async (signal) => {
      if (!effectiveBase) return;
      setBranchLoading(true);
      setBranchError(undefined);
      await readGitPages(async (start) => {
        const page = await transport.request(
          "git.branchChanges",
          { root, base: effectiveBase, start, count: 512 },
          signal,
        );
        return { items: page.entries, total: page.total };
      }, signal)
        .then((entries) => {
          if (signal.aborted) return;
          setLoadedBase(effectiveBase);
          setBranchEntries(entries);
          setBranchLoading(false);
        })
        .catch((error) => {
          if (signal.aborted) return;
          if (!(error instanceof ReadConnectionLost)) setBranchError(error);
          setBranchLoading(false);
        });
    },
  );

  const needsAllWorking =
    scope === "working" && (listLayout === "tree" || changesFilter.length > 0);
  const lists = useRef({ history });
  lists.current = { history };
  useEffect(() => {
    if (!visible) return;
    return transport.watch(
      root,
      "git",
      ({ paths }) => {
        setWatchError(undefined);
        setBranchRefresh((value) => value + 1);
        setDiffRefresh((value) => value + 1);
        if (!paths) {
          lists.current.history.refresh();
          setCommitRefresh((value) => value + 1);
        }
      },
      (error) => setWatchError(readErrorCopy(error, locale)),
    );
  }, [transport, root, visible, watchRetry, locale]);
  // Changes are listed in sections; a closed section shows only its heading.
  const areaStart: Partial<Record<GitChangeArea, number>> = {};
  if (counts) {
    let offset = 0;
    for (const area of areaOrder) {
      areaStart[area] = offset;
      offset += counts[area];
    }
  }
  const rowAt = (index: number): Row | undefined => {
    if (!counts) return undefined;
    let at = index;
    for (const area of areaOrder) {
      const count = counts[area];
      if (!count) continue;
      if (at === 0) return { section: area, count };
      at -= 1;
      const shown = view.closed.includes(area) ? 0 : count;
      if (at < shown) return { area, index: areaStart[area]! + at };
      at -= shown;
    }
    return undefined;
  };
  const changeRows = counts
    ? areaOrder.reduce(
        (sum, area) =>
          sum +
          (counts[area]
            ? 1 + (view.closed.includes(area) ? 0 : counts[area])
            : 0),
        0,
      )
    : 0;

  const activeEntries =
    scope === "branch" ? branchEntries : workingLoadedEntries;
  const folders = {
    closed: view.folders ?? noFolders,
    update: (folders: string[]) => update({ folders }),
  };
  const workingTree = useChangesTree(
    scope === "working" ? workingLoadedEntries : noEntries,
    listLayout,
    changesFilter,
    true,
    folders,
  );
  const branchTree = useChangesTree(
    branchEntries,
    listLayout,
    changesFilter,
    false,
    folders,
  );
  const tree = scope === "branch" ? branchTree : workingTree;
  const filteredPaths = changesFilter
    ? filteredChangePaths(workingTree.ordered)
    : undefined;
  const orderedEntries = useMemo(
    () =>
      tree.ordered.flatMap((node) =>
        node.kind === "file" ? [node.entry] : [],
      ),
    [tree.ordered],
  );
  const base = scope === "branch" ? effectiveBase : undefined;
  const stageFor = useCallback(
    (entry: GitChangeEntry) => {
      if (entry.area !== "conflict") return undefined;
      const stage = view.stages?.[entry.path];
      return stage && entry.stages?.includes(stage)
        ? stage
        : initialStage(entry);
    },
    [view.stages],
  );
  const identity = (entry: GitChangeEntry): GitTargetIdentity => ({
    scope,
    baseBranch: base,
    area: entry.area,
    stage: stageFor(entry),
    path: entry.path,
    oldPath: entry.oldPath,
  });
  const getEntryKey = useCallback(
    (entry: GitChangeEntry) =>
      changeEntryTargetKey(entry, scope, base, stageFor(entry)),
    [scope, base, stageFor],
  );
  const targets = useMemo(
    () => new Map(activeEntries.map((entry) => [getEntryKey(entry), entry])),
    [activeEntries, getEntryKey],
  );
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const excluded = useMemo(
    () =>
      new Set(
        [...targets]
          .filter(
            ([key, entry]) =>
              entry.error || entry.directory || unavailable.has(key),
          )
          .map(([key]) => key),
      ),
    [targets, unavailable],
  );
  // Keep the saved count while disconnected. Only a verified mark can
  // collapse the diff when the view becomes visible again.
  const markedCount = useMemo(
    () =>
      Object.keys(viewedFingerprints).filter(
        (key) => targets.has(key) && !excluded.has(key),
      ).length,
    [targets, excluded, viewedFingerprints],
  );
  const viewedPaths = useMemo(
    () =>
      new Set(
        [...verified].filter(
          (key) =>
            targets.has(key) && !excluded.has(key) && viewedFingerprints[key],
        ),
      ),
    [verified, targets, excluded, viewedFingerprints],
  );
  const pendingMarks = useRef(new Map<string, AbortController>());
  // An old saved path or an unverified fingerprint cannot collapse a file.
  const previousTargets = useRef<{
    scope: string;
    base?: string;
    entries: Map<string, GitChangeEntry>;
  }>({ scope, base, entries: new Map() });
  useEffect(
    () => () => {
      for (const request of pendingMarks.current.values()) request.abort();
      pendingMarks.current.clear();
    },
    [transport, scope, base],
  );
  useEffect(() => {
    setUnavailable((current) => (current.size ? new Set() : current));
  }, [targets]);
  useGitRead(
    transport,
    scope,
    base,
    visible &&
      !!counts &&
      (scope !== "branch" || (!!base && loadedBase === base)),
    targets,
    async (signal) => {
      const previous = previousTargets.current;
      if (previous.scope !== scope || previous.base !== base)
        setVerified(new Set());
      previousTargets.current = { scope, base, entries: targets };
      const marked = [...targets].filter(([key]) => viewedFingerprints[key]);
      const removed =
        previous.scope === scope && previous.base === base
          ? [...previous.entries].flatMap(([key, entry]) =>
              !targets.has(key) &&
              viewedFingerprints[key] &&
              !(
                entry.area === "conflict" &&
                activeEntries.some(
                  (current) =>
                    current.area === "conflict" && current.path === entry.path,
                )
              )
                ? [key]
                : [],
            )
          : [];
      const apply = (keys: string[], valid?: ReadonlySet<string>) => {
        if (signal.aborted) return;
        setVerified((current) => {
          const next = new Set(current);
          for (const key of keys)
            if (valid?.has(key)) next.add(key);
            else next.delete(key);
          return next;
        });
        if (!valid) return;
        setView((current) => {
          const values = { ...current.viewedFingerprints };
          let changed = false;
          for (const key of keys)
            if (!valid.has(key) && values[key] === viewedFingerprints[key]) {
              delete values[key];
              changed = true;
            }
          return changed ? { ...current, viewedFingerprints: values } : current;
        });
      };
      if (removed.length) apply(removed, new Set());

      for (let start = 0; start < marked.length; start += 64) {
        const batch = marked.slice(start, start + 64);
        const result = await transport
          .request(
            "git.changeFingerprints",
            {
              root,
              items: batch.map(([, entry]) =>
                changeSource(entry, scope, base, stageFor(entry)),
              ),
            },
            signal,
          )
          .catch(() => undefined);
        if (signal.aborted) return;
        const keys = batch.map(([key]) => key);
        if (!result) {
          apply(keys);
          continue;
        }
        const missing = keys.filter((_, i) => result.fingerprints[i] === null);
        if (missing.length)
          setUnavailable((current) => new Set([...current, ...missing]));
        apply(
          keys,
          new Set(
            keys.filter(
              (key, i) => result.fingerprints[i] === viewedFingerprints[key],
            ),
          ),
        );
      }
    },
  );
  const toggleViewed = async (
    entry: GitChangeEntry,
    contentFingerprint?: string,
  ) => {
    const key = getEntryKey(entry);
    const pending = pendingMarks.current.get(key);
    if (pending) {
      pending.abort();
      pendingMarks.current.delete(key);
      return;
    }
    const checked = !viewedPaths.has(key);
    let fp =
      contentFingerprint ?? openedFingerprints.get(key) ?? entry.fingerprint;
    if (checked && !fp) {
      const controller = new AbortController();
      pendingMarks.current.set(key, controller);
      const result = await transport
        .request(
          "git.changeFingerprints",
          { root, items: [changeSource(entry, scope, base, stageFor(entry))] },
          controller.signal,
        )
        .catch(() => undefined);
      if (controller.signal.aborted) return;
      pendingMarks.current.delete(key);
      fp = result?.fingerprints[0] ?? undefined;
      if (!fp) {
        if (result?.fingerprints[0] === null)
          setUnavailable((current) => new Set(current).add(key));
        return;
      }
    }
    setVerified((current) => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
    setView((current) => {
      const viewedFingerprints = { ...current.viewedFingerprints };
      const collapsed = { ...current.collapsed };
      if (checked && fp) {
        viewedFingerprints[key] = fp;
        delete collapsed[key];
      } else {
        delete viewedFingerprints[key];
        collapsed[key] = false;
      }
      return { ...current, viewedFingerprints, collapsed };
    });
  };

  const openInFiles = useCallback(
    (path: string, absolutePath: string, line?: number) => {
      if (!onOpenFile) return;
      onOpenFile({
        absolutePath,
        root: repository?.root ?? root,
        path,
        displayPath: path,
        ...(line !== undefined ? { line } : {}),
      });
    },
    [onOpenFile, repository?.root, root],
  );

  const branchFailure =
    branchesState.error ?? (effectiveBase ? branchError : undefined);
  const selectEntry = (entry: GitChangeEntry, comment?: DiffComment) => {
    const targetKey = getEntryKey(entry);
    setJump({ targetKey, id: Date.now(), comment });
    update({
      mode: "changes",
      change: { ...entry, branchScope: scope === "branch" },
      stage: stageFor(entry),
      detailOpen: true,
      activeTargetKey: targetKey,
      anchorOffset: 0,
      anchorRow: undefined,
      diff: readDiffPosition(),
      collapsed: { ...view.collapsed, [targetKey]: false },
    });
  };
  useEffect(() => {
    if (!pathRequest) return;
    if (
      scope === "branch"
        ? !branchFailure &&
          (!branchesState.loaded || loadedBase !== effectiveBase)
        : !counts && !statusError
    )
      return;
    const entry = activeEntries.find(
      (entry) =>
        entry.path === pathRequest.path ||
        entry.absolutePath === pathRequest.path,
    );
    if (scope === "branch") update({ baseBranch: effectiveBase });
    if (entry) selectEntry(entry);
    else update({ detailOpen: false });
    diffOpened.current?.(pathRequest.id);
    setPathRequest(undefined);
  }, [
    pathRequest,
    activeEntries,
    scope,
    effectiveBase,
    branchesState.loaded,
    loadedBase,
    branchError,
    statusError,
    counts,
  ]);
  useEffect(() => {
    if (
      !pendingHunk ||
      pendingHunk.entries === workingLoadedEntries ||
      scope !== "working"
    )
      return;
    setPendingHunk(undefined);
    const { key, index, order } = pendingHunk;
    const targetKey = targets.has(key)
      ? key
      : nextAnchorKeyAfterRemoval(
          order.filter((k) => k === key || targets.has(k)),
          key,
        );
    if (targetKey)
      setJump({
        targetKey,
        id: Date.now(),
        hunkIndex: key === targetKey ? index : undefined,
      });
  }, [pendingHunk, workingLoadedEntries, scope, targets]);
  const selectedKey =
    narrow && !view.detailOpen
      ? undefined
      : view.activeTargetKey && targets.has(view.activeTargetKey)
        ? view.activeTargetKey
        : orderedEntries[0]
          ? getEntryKey(orderedEntries[0])
          : undefined;
  useLayoutEffect(() => {
    const list = viewport.current;
    if (
      !selectedKey ||
      !list ||
      narrow ||
      view.mode !== "changes" ||
      list.matches(":hover") ||
      list.contains(document.activeElement)
    )
      return;
    const host =
      scroll?.element ?? list.querySelector<HTMLElement>("[data-iori-scroll]");
    if (!host) return;
    const index =
      needsAllWorking || scope === "branch"
        ? tree.rows.findIndex(
            (node) =>
              node.kind === "file" && getEntryKey(node.entry) === selectedKey,
          )
        : (() => {
            const entry = targets.get(selectedKey);
            if (!entry || view.closed.includes(entry.area)) return -1;
            let index = 0;
            for (const area of areaOrder) {
              const count = counts?.[area] ?? 0;
              if (!count) continue;
              index++;
              if (area === entry.area)
                return (
                  index +
                  workingLoadedEntries.indexOf(entry) -
                  (areaStart[area] ?? 0)
                );
              if (!view.closed.includes(area)) index += count;
            }
            return -1;
          })();
    if (index < 0) return;
    const top = (scroll?.margin ?? 0) + index * row.height;
    if (top < host.scrollTop) host.scrollTop = top;
    else if (top + row.height > host.scrollTop + host.clientHeight)
      host.scrollTop = top + row.height - host.clientHeight;
  }, [selectedKey]);
  const openHistory = (path: string) =>
    update({
      mode: "history",
      filter: path,
      commit: undefined,
      commitFile: undefined,
      detailOpen: false,
    });

  const runWrite = async (
    kind: NonNullable<GitRemoteBarProps["busy"]>,
    operation: () => Promise<GitWriteResult>,
  ): Promise<boolean> => {
    if (writeBusyRef.current) return false;
    writeBusyRef.current = kind;
    setWriteBusy(kind);
    setWriteError(undefined);
    setSuccess(undefined);
    const failed = t(
      {
        stage: "Could not stage changes.",
        unstage: "Could not unstage changes.",
        discard: "Could not discard changes.",
        delete: "Could not delete the untracked file.",
        commit: "Could not commit.",
        fetch: "Could not fetch.",
        pull: "Could not pull.",
        push: "Could not push.",
      }[kind],
    );
    try {
      const result = await operation();
      if (!result.ok) {
        const reason = gitWriteMessages.has(result.message)
          ? t(result.message)
          : result.message;
        const summary = gitWriteMessages.has(result.message)
          ? reason
          : /not possible to fast-forward|divergent branches/iu.test(reason)
            ? t("The branches have diverged.")
            : /unmerged files|unresolved conflict/iu.test(reason)
              ? t("Resolve conflicts in Terminal and stage the changes.")
              : /non-fast-forward|fetch first/iu.test(reason)
                ? t("Fetch the remote changes before pushing.")
                : /authentication failed|permission denied/iu.test(reason)
                  ? t("Check your Git credentials and repository permissions.")
                  : failed;
        setWriteError({
          summary,
          reason: summary === reason ? undefined : reason,
        });
        return false;
      }

      if (kind === "fetch" || kind === "push")
        setSuccess({
          kind,
          branch: repository?.branch,
          head: repository?.head,
        });
      lists.current.history.refresh();
      setBranchRefresh((value) => value + 1);
      setCommitRefresh((value) => value + 1);
      setDiffRefresh((value) => value + 1);
      return true;
    } catch (error) {
      const reason =
        error instanceof ReadConnectionLost
          ? t("Disconnected")
          : error instanceof ReadError && error.code === "permission_denied"
            ? t("You do not have permission to complete this operation.")
            : error instanceof ReadError &&
                [
                  "not_registered",
                  "not_git_repository",
                  "path_not_found",
                  "path_outside_root",
                ].includes(error.code)
              ? readErrorCopy(error, locale)
              : undefined;
      setWriteError({ summary: failed, reason });
      return false;
    } finally {
      writeBusyRef.current = null;
      setWriteBusy(null);
    }
  };

  const changeStage = (action: "stage" | "unstage", paths?: string[]) => {
    if (paths?.length === 0) return;
    void runWrite(action, () =>
      transport.request(
        action === "stage" ? "git.stage" : "git.unstage",
        paths ? { root, paths } : { root, all: true },
      ),
    );
  };
  const bulkStageButton = (
    action: "stage" | "unstage",
    section?: GitChangeArea,
  ) => {
    const stage = action === "stage";
    const paths = filteredPaths?.[action];
    const count = stage
      ? (counts?.unstaged ?? 0) + (counts?.untracked ?? 0)
      : (counts?.staged ?? 0);
    if ((paths?.length ?? count) === 0) return null;
    const label = stage
      ? paths
        ? t("Stage changes")
        : t("Stage all changes in the repository")
      : paths
        ? t("Unstage changes")
        : t("Unstage all changes in the repository");
    const Icon = stage ? Plus : Minus;
    return (
      <ItemButton
        kind="inline"
        disabled={Boolean(writeBusy)}
        aria-label={label}
        title={label}
        data-iori-action={stage ? "git-stage-all" : "git-unstage-all"}
        data-area={stage ? section : undefined}
        className={cn(
          "inline-flex size-6 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40 mobile:size-touch pointer-coarse:size-touch",
          section &&
            "flex-none opacity-0 transition-opacity group-hover/section:opacity-100 focus-visible:opacity-100 mobile:opacity-100 [@media(pointer:coarse)]:opacity-100",
        )}
        onMouseDown={(event) => {
          // Blurring an empty filter moves the button before the pointer is released.
          if (!changesFilter && filterInput.current?.matches(":focus"))
            event.preventDefault();
        }}
        onClick={() => {
          filterInput.current?.blur();
          changeStage(action, paths);
        }}
      >
        <Icon className="size-3" aria-hidden="true" />
      </ItemButton>
    );
  };
  const handleDiscardEntry = (entry: GitChangeEntry) => {
    const untracked = entry.area === "untracked";
    setDiscardRequest({
      target: { label: entry.path, untracked },
      run: async () => {
        await runWrite(untracked ? "delete" : "discard", () =>
          transport.request("git.discard", {
            root,
            paths: [entry.path],
            ...(untracked ? { untracked: true } : {}),
          }),
        );
        setDiscardRequest(undefined);
      },
    });
  };
  const handleHunkAction = (
    item: DiffItem,
    action: "stage" | "unstage" | "discard",
    hunkIndex: number,
    expectedFingerprint: string,
  ) => {
    const { path } = item.file;
    const run = async () => {
      const ok = await runWrite(action, () =>
        transport.request("git.applyHunk", {
          root,
          action,
          path,
          hunkIndex,
          expectedFingerprint,
        }),
      );
      if (ok)
        setPendingHunk({
          key: item.targetKey,
          index: hunkIndex,
          entries: workingLoadedEntries,
          order: orderedEntries.map(getEntryKey),
        });
      if (action === "discard") setDiscardRequest(undefined);
    };
    if (action === "discard")
      setDiscardRequest({
        target: { label: path, untracked: false, hunk: true },
        run,
      });
    else void run();
  };
  const loadLastCommitMessage = useCallback(async (): Promise<
    string | undefined
  > => {
    try {
      const page = await transport.request("git.history", {
        root,
        start: 0,
        count: 1,
      });
      const head = page.commits[0];
      if (!head) return undefined;
      const detail = await transport.request("git.commit", {
        root,
        hash: head.hash,
      });
      let message = detail.message;
      let next = detail.messageNextOffset;
      while (next !== undefined) {
        const more = await transport.request("git.commitMessage", {
          root,
          hash: head.hash,
          offset: next,
        });
        message += more.text;
        next = more.nextOffset;
      }
      return message.trimEnd();
    } catch {
      return undefined;
    }
  }, [transport, root]);
  const handleCommit = (message: string, amend: boolean) =>
    runWrite("commit", () =>
      transport.request("git.createCommit", {
        root,
        message,
        ...(amend ? { amend: true } : {}),
      }),
    );
  const handleFetch = () => {
    void runWrite("fetch", () => transport.request("git.fetch", { root }));
  };
  const handlePull = () => {
    void runWrite("pull", () => transport.request("git.pull", { root }));
  };
  const handlePush = () => {
    void runWrite("push", () => transport.request("git.push", { root }));
  };
  const backLabel =
    view.mode === "history" ? t("Back to history") : t("Back to changes");
  const listToggle = (
    <Button
      variant="ghost"
      size="icon"
      className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      data-iori-action={narrow ? "reading-back" : "toggle-git-list"}
      aria-label={
        narrow ? backLabel : view.listOpen ? t("Hide list") : t("Show list")
      }
      title={narrow ? backLabel : undefined}
      aria-pressed={narrow ? undefined : view.listOpen}
      onClick={() => {
        if (!narrow) update({ listOpen: !view.listOpen });
        else update({ detailOpen: false });
      }}
    >
      {narrow ? <ChevronLeft /> : <PanelLeft />}
    </Button>
  );

  const showChanges = isRepository && view.mode === "changes";
  const layoutToggle = showChanges && (
    <Button
      variant="ghost"
      size="icon"
      className="aria-pressed:bg-accent aria-pressed:text-accent-foreground"
      data-iori-action="git-changes-layout"
      aria-pressed={listLayout === "tree"}
      aria-label={listLayout === "tree" ? t("View as list") : t("View as tree")}
      title={listLayout === "tree" ? t("View as list") : t("View as tree")}
      onClick={() =>
        updatePreferences({
          gitListLayout: listLayout === "tree" ? "flat" : "tree",
        })
      }
    >
      {listLayout === "tree" ? <List /> : <FolderTree />}
    </Button>
  );

  const tabs = (
    <div className="flex flex-wrap items-center gap-x-1 border-b border-border px-1 mobile:gap-y-1.5 mobile:px-1.5">
      <div className="button-target-group flex min-w-0 flex-1 items-stretch @lg/git-list:flex-none">
        <Tabs
          value={view.mode}
          onValueChange={(mode) =>
            update({ mode: mode as ViewState["mode"], detailOpen: false })
          }
          className="shrink-0"
        >
          <TabsList
            variant="line"
            className="border-b-0 mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
          >
            <TabsTrigger
              value="changes"
              className="min-h-8 min-w-10 px-1 text-2xs @sm/git-list:px-2 @sm/git-list:text-xs mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
              data-iori-action="git-mode-changes"
            >
              {t("Changes")}
            </TabsTrigger>
            <TabsTrigger
              value="history"
              className="min-h-8 min-w-10 px-1 text-2xs @sm/git-list:px-2 @sm/git-list:text-xs mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
              data-iori-action="git-mode-history"
              title={t("History")}
            >
              <History
                className="hidden @max-[17rem]/git-list:block"
                aria-hidden="true"
              />
              <span className="@max-[17rem]/git-list:sr-only">
                {t("History")}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {showChanges && (
          <ToggleGroup
            type="single"
            role="group"
            variant="outline"
            spacing={1}
            value={scope}
            className="ml-1 min-w-0 self-center"
            aria-label={t("Changes")}
            onValueChange={(value) => {
              if (value !== "working" && value !== "branch") return;
              update({
                scope: value,
                change: undefined,
                activeTargetKey: undefined,
                anchorOffset: undefined,
                detailOpen: false,
                diff: readDiffPosition(),
              });
            }}
          >
            {(["working", "branch"] as const).map((value) => {
              const label =
                value === "working" ? t("Working tree") : t("Branch diff");
              return (
                <ToggleGroupItem
                  key={value}
                  value={value}
                  data-iori-action={`git-scope-${value}`}
                  role="button"
                  aria-checked={undefined}
                  aria-pressed={scope === value}
                  title={label}
                  className="shrink px-1 text-2xs @sm/git-list:px-2 @sm/git-list:text-xs"
                >
                  {value === "branch" && (
                    <GitCompareArrows
                      className="hidden size-3.5 shrink-0 @max-[15rem]/git-list:block"
                      aria-hidden="true"
                    />
                  )}
                  <span
                    className={cn(
                      "truncate",
                      value === "branch" && "@max-[15rem]/git-list:sr-only",
                    )}
                  >
                    {label}
                  </span>
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        )}
      </div>
      {showChanges && (
        <div
          className={cn(
            "relative flex min-w-0 items-center @lg/git-list:flex-1",
            changesFilter
              ? "@max-lg/git-list:basis-full @max-lg/git-list:pb-1"
              : "w-8 @max-lg/git-list:focus-within:basis-full @max-lg/git-list:focus-within:pb-1 mobile:w-10 [@media(pointer:coarse)]:w-10",
          )}
        >
          <Search
            className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground mobile:left-3 [@media(pointer:coarse)]:left-3"
            aria-hidden="true"
          />
          <Input
            ref={filterInput}
            value={changesFilter}
            onChange={(event) => setChangesFilter(event.target.value)}
            placeholder={t("Filter files…")}
            aria-label={t("Filter files…")}
            title={t("Filter files…")}
            autoComplete="off"
            data-iori-field="git-changes-filter"
            className={cn(
              "h-7 pl-7 text-xs mobile:h-10 mobile:pl-9 [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:pl-9",
              changesFilter
                ? "pr-10"
                : "@max-lg/git-list:not-focus:cursor-pointer @max-lg/git-list:not-focus:border-transparent @max-lg/git-list:not-focus:bg-transparent dark:@max-lg/git-list:not-focus:bg-transparent @max-lg/git-list:not-focus:px-0 @max-lg/git-list:not-focus:placeholder:text-transparent",
            )}
          />
          {changesFilter && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("Clear the file filter")}
              className="absolute right-0 text-muted-foreground"
              onClick={() => setChangesFilter("")}
            >
              <X />
            </Button>
          )}
        </div>
      )}
    </div>
  );

  const changesHeader = (
    <>
      {scope === "branch" && baseChoices.length > 0 && (
        <div className="flex items-center gap-1.5 border-b border-border-subtle px-1.5 py-1">
          <label
            htmlFor={`git-base-${root}`}
            className="shrink-0 text-2xs text-muted-foreground"
          >
            {t("Base branch")}
          </label>
          <Select
            value={effectiveBase ?? ""}
            onValueChange={(branch) =>
              update({
                baseBranch: branch,
                change: undefined,
                activeTargetKey: undefined,
                anchorOffset: undefined,
                detailOpen: false,
                diff: readDiffPosition(),
              })
            }
          >
            <SelectTrigger
              id={"git-base-" + root}
              data-iori-field="git-base-branch"
              className="min-w-0 flex-1"
            >
              <SelectValue placeholder={t("Select a branch")} />
            </SelectTrigger>
            <SelectContent>
              {baseChoices.map((branch) => (
                <SelectItem key={branch} value={branch}>
                  {baseName(branch)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {isRepository && scope === "working" && (
        <div className="flex-none border-b border-border-subtle px-1.5 py-1.5">
          <GitCommitBox
            locale={locale}
            stagedCount={counts?.staged ?? 0}
            canStageAll={
              !!counts &&
              !counts.conflict &&
              !changesFilter &&
              !!(counts.unstaged || counts.untracked)
            }
            onStageAll={() =>
              runWrite("stage", () =>
                transport.request("git.stage", { root, all: true }),
              )
            }
            hasUpstream={Boolean(repository?.upstream)}
            ahead={repository?.ahead}
            busy={writeBusy}
            message={view.commitMessage ?? ""}
            amend={view.commitAmend === true}
            onMessageChange={(commitMessage) => update({ commitMessage })}
            onAmendChange={(commitAmend) => update({ commitAmend })}
            onCommit={handleCommit}
            onRequestLastCommitMessage={loadLastCommitMessage}
          />
          <div className="mt-1 flex flex-wrap items-center gap-1 text-xs">
            {success &&
              success.branch === repository?.branch &&
              success.head === repository?.head && (
                <span role="status" className="text-status-running-text">
                  {t("{operation} completed.").replace(
                    "{operation}",
                    success.kind,
                  )}
                </span>
              )}
            {diverged || !!counts?.conflict ? (
              <>
                <span className="text-status-waiting-text">
                  {t(
                    counts?.conflict
                      ? "Resolve conflicts in Terminal and stage the changes."
                      : "The branches have diverged.",
                  )}
                </span>
                {onOpenTerminal && (
                  <Button size="xs" variant="outline" onClick={onOpenTerminal}>
                    {t("Open Terminal")}
                  </Button>
                )}
              </>
            ) : pushed && canCreatePr ? (
              <Button className="flex-1" onClick={onOpenPr}>
                {t("Create PR")}
              </Button>
            ) : (
              repository?.branch &&
              repository.head &&
              (!repository.upstream || !!repository.ahead) && (
                <Button
                  variant="outline"
                  className="flex-1"
                  disabled={!!writeBusy}
                  onClick={handlePush}
                >
                  {repository.upstream
                    ? "push ↑" + repository.ahead
                    : t("Publish branch")}
                </Button>
              )
            )}
          </div>
        </div>
      )}
    </>
  );

  const missingPaths = useMemo(() => {
    const missingPaths = new Set(
      workingLoadedEntries.flatMap((entry) =>
        entry.area === "staged"
          ? []
          : entry.kind === "deleted"
            ? [entry.path]
            : entry.kind === "renamed" && entry.oldPath
              ? [entry.oldPath]
              : [],
      ),
    );
    if (writeBusy === "delete" && discardRequest)
      missingPaths.add(discardRequest.target.label);
    return missingPaths;
  }, [workingLoadedEntries, writeBusy, discardRequest]);
  const connected = useReadingConnected(transport);
  const motion = useVirtualTreeMotion(
    () =>
      scroll?.element ??
      viewport.current?.querySelector<HTMLElement>(".reading-virtual"),
    connected &&
      visible &&
      view.mode === "changes" &&
      !!activeEntries.length &&
      !(scope === "branch" ? branchFailure : statusError) &&
      !watchError,
  );
  useLayoutEffect(
    () => motion.cancel,
    [
      root,
      transport,
      activeEntries,
      scope,
      base,
      changesFilter,
      listLayout,
      row.height,
      scroll,
      selectedKey,
      narrow,
      view.detailOpen,
    ],
  );
  const commonRow = {
    missingPaths,
    mode: listLayout,
    viewedPaths,
    excluded,
    getEntryKey,
    selectedKey,
    locale,
    hostKey,
    repositoryRoot: repository?.root ?? root,
    onToggleViewed: toggleViewed,
    onOpenInFiles: onOpenFile
      ? (entry: GitChangeEntry) => openInFiles(entry.path, entry.absolutePath)
      : undefined,
    onFileHistory: (entry: GitChangeEntry) => openHistory(entry.path),
  };
  const workingRow = {
    ...commonRow,
    onSelect: (entry: GitChangeEntry) => selectEntry(entry),
    onStageEntry: (entry: GitChangeEntry) =>
      changeStage("stage", changePaths(entry)),
    onUnstageEntry: (entry: GitChangeEntry) =>
      changeStage("unstage", changePaths(entry)),
    onDiscardEntry: handleDiscardEntry,
    writeBusy: Boolean(writeBusy),
  };

  const changesList = (
    <>
      {!counts && !statusError && (
        <ReadingLoading compact label={t("Loading")} rows={5} />
      )}
      {isRepository === false && (
        <ReadingEmpty
          compact
          title={t("There is no Git repository in this folder.")}
        />
      )}
      {isRepository && scope === "branch" && (
        <>
          {branchFailure &&
          (!effectiveBase ||
            !branchEntries.length) ? null : !branchesState.loaded ? (
            <ReadingLoading compact label={t("Loading")} rows={5} />
          ) : !effectiveBase ? (
            !branchesState.branches.length && (
              <ReadingEmpty
                compact
                title={t("No other branches to compare.")}
              />
            )
          ) : branchLoading && branchEntries.length === 0 ? (
            <ReadingLoading compact label={t("Loading")} rows={5} />
          ) : branchEntries.length === 0 ? (
            <ReadingEmpty compact title={t("There are no changes.")} />
          ) : (
            <ChangesTreeList
              {...commonRow}
              scroll={scroll}
              rowHeight={row.height}
              tree={branchTree}
              motion={motion}
              onSelect={(entry) => selectEntry(entry)}
            />
          )}
        </>
      )}
      {isRepository && scope === "working" && counts && changeRows === 0 && (
        <ReadingEmpty compact title={t("There are no changes.")} />
      )}
      {isRepository &&
        scope === "working" &&
        changeRows > 0 &&
        needsAllWorking && (
          <ChangesTreeList
            {...workingRow}
            scroll={scroll}
            rowHeight={row.height}
            tree={workingTree}
            motion={motion}
          />
        )}
      {isRepository &&
        scope === "working" &&
        changeRows > 0 &&
        !needsAllWorking && (
          <GitListRows
            scroll={scroll}
            count={changeRows}
            rowKey={(index) => {
              const shown = rowAt(index);
              if (!shown) return index;
              if ("section" in shown) return `section:${shown.section}`;
              const entry = workingLoadedEntries[shown.index];
              return entry
                ? getEntryKey(entry)
                : `pending:${shown.area}:${shown.index}`;
            }}
            rowHeight={row.height}
            dataId="git-changes"
            label={t("Changes")}
            renderRow={(index) => {
              const shown = rowAt(index);
              if (!shown) return null;
              if ("section" in shown) {
                const closed = view.closed.includes(shown.section);
                return (
                  <div
                    className="group/section flex h-full w-full items-center pr-1.5"
                    data-area={shown.section}
                  >
                    <ItemButton
                      kind="row"
                      className="git-section-heading h-full flex-1 items-center gap-1 px-2 text-xs font-semibold text-muted-foreground [@media(hover:hover)]:hover:text-foreground [&_svg]:size-3"
                      data-area={shown.section}
                      aria-expanded={!closed}
                      onClick={() => {
                        motion.toggle(
                          closed,
                          (child) =>
                            child.dataset.area === shown.section &&
                            child.dataset.path !== undefined,
                        );
                        update({
                          closed: closed
                            ? view.closed.filter(
                                (area) => area !== shown.section,
                              )
                            : [...view.closed, shown.section],
                        });
                      }}
                    >
                      <CollapsibleChevron open={!closed} className="size-3" />
                      <span>{areaName(shown.section, ja)}</span>
                      <span className="git-count ml-auto rounded-full bg-muted px-1.5 text-2xs font-medium text-muted-foreground tabular-nums">
                        {shown.count}
                      </span>
                    </ItemButton>
                    {shown.section === "staged" &&
                      bulkStageButton("unstage", shown.section)}
                    {(shown.section === "unstaged" ||
                      shown.section === "untracked") &&
                      bulkStageButton("stage", shown.section)}
                  </div>
                );
              }
              const entry = workingLoadedEntries[shown.index];
              if (!entry) return <div className="h-full" data-loading="true" />;
              return <ChangeRow {...workingRow} entry={entry} />;
            }}
          />
        )}
    </>
  );

  const historyList = (
    <>
      {history.loaded && history.count === 0 ? (
        <ReadingEmpty compact title={t("There is no history.")} />
      ) : (
        <div
          className={cn("relative flex flex-col", !scroll && "min-h-0 flex-1")}
        >
          {!history.loaded && !history.error && (
            <ReadingLoading
              compact
              label={t("Loading")}
              rows={5}
              className="pointer-events-none absolute inset-x-0 top-0 z-1"
            />
          )}
          <GitListRows
            scroll={scroll}
            count={history.count}
            rowHeight={row.height * 2 - 4}
            dataId="git-history"
            label={t("Commit history")}
            onRange={(first, last) => history.ensure(first, last)}
            renderRow={(index) => {
              const commit = history.get(index);
              if (!commit)
                return <div className="h-full" data-loading="true" />;
              return (
                <ItemButton
                  kind="row"
                  className="h-full w-full flex-col justify-center px-2.5 py-1 text-xs text-foreground group-data-[narrow=false]/split:aria-[current=true]:bg-sidebar-accent group-data-[narrow=false]/split:aria-[current=true]:text-foreground group-data-[narrow=false]/split:aria-[current=true]:shadow-[inset_2px_0_0_var(--primary)] [@media(hover:hover)]:hover:bg-muted/70"
                  aria-current={
                    (!narrow && view.commit === commit.hash) || undefined
                  }
                  data-iori-action="git-commit-select"
                  data-hash={commit.hash}
                  onClick={() =>
                    update({
                      commit: commit.hash,
                      commitPosition: undefined,
                      filesClosed: false,
                      commitFile: undefined,
                      parent: undefined,
                      detailOpen: true,
                    })
                  }
                >
                  <span className="truncate font-medium">{commit.subject}</span>
                  <span className="flex gap-2 overflow-hidden text-xs whitespace-nowrap text-muted-foreground">
                    <code className="font-mono text-muted-foreground">
                      {commit.hash.slice(0, 7)}
                    </code>
                    <span className="truncate">
                      {commit.author.replace(/\s*<[^>]*>$/u, "")}
                    </span>
                    <time className="shrink-0">
                      {formatDate(commit.authorTimeMs, locale)}
                    </time>
                  </span>
                </ItemButton>
              );
            }}
          />
        </div>
      )}
    </>
  );

  const failure =
    view.mode === "changes"
      ? scope === "branch"
        ? branchFailure
        : statusError
      : history.error;
  const writeFailure = writeError && (
    <div
      role="alert"
      data-iori-part="git-write-error"
      className="mx-2 my-1.5 flex flex-none items-start gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-2.5 py-1.5 text-xs text-foreground"
    >
      <CircleAlert
        className="mt-0.5 size-3.5 shrink-0 text-status-failed-text"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 wrap-anywhere">
        {writeError.summary}
        {writeError.reason && (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <ItemButton kind="row" className="items-center gap-1">
                <CollapsibleChevron />
                {t("Details")}
              </ItemButton>
            </CollapsibleTrigger>
            <CollapsibleContent className="overflow-hidden">
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap">
                {writeError.reason}
              </pre>
            </CollapsibleContent>
          </Collapsible>
        )}
        {onOpenTerminal && (
          <Button variant="outline" size="xs" onClick={onOpenTerminal}>
            {t("Open Terminal")}
          </Button>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("Close")}
        data-iori-action="git-write-error-dismiss"
        onClick={() => setWriteError(undefined)}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
  const list = (
    <div
      ref={viewport}
      className={cn(
        "@container/git-list relative flex min-h-0 flex-1 flex-col [&_.reading-virtual]:relative",
        scroll && "overflow-y-auto [overflow-anchor:none]",
      )}
      data-iori-scroll={
        scroll
          ? view.mode === "history"
            ? "git-history"
            : needsAllWorking || scope === "branch"
              ? "git-changes-tree"
              : "git-changes"
          : undefined
      }
      tabIndex={scroll ? 0 : undefined}
    >
      <div ref={header} className="flex flex-none flex-col">
        <div
          className="flex min-h-9 min-w-0 flex-wrap items-center gap-1 px-1"
          data-iori-part="git-list-header"
        >
          <div className="flex min-w-0 flex-1 basis-44 items-center">
            <WorktreePicker
              label={repository?.branch ?? label}
              root={root}
              worktrees={worktrees}
              onSelect={onSelectWorktree}
              field="git-worktree"
            />
          </div>
          {layoutToggle}
          {isRepository && (
            <GitRemoteBar
              locale={locale}
              ahead={repository?.ahead}
              behind={repository?.behind}
              hasUpstream={Boolean(repository?.upstream)}
              upstream={repository?.upstream}
              busy={writeBusy}
              onFetch={handleFetch}
              onPull={handlePull}
              onPush={handlePush}
            />
          )}
        </div>
        {!showsDetail && writeFailure}
        {tabs}
        {Boolean(failure) && (
          <ReadingError
            retryLabel={t("Retry")}
            action="git-list-retry"
            onRetry={() =>
              view.mode === "changes"
                ? setBranchRefresh((value) => value + 1)
                : history.retry()
            }
          >
            {readErrorCopy(failure, locale)}
          </ReadingError>
        )}
        {showChanges && changesHeader}
        {showChanges && needsAllWorking && changeRows > 0 && (
          <div className="flex flex-none items-center justify-between gap-1 border-b border-border-subtle px-2 py-1 text-2xs text-muted-foreground">
            <span className="truncate tabular-nums">
              {t("Staged {staged} · Unstaged {unstaged}")
                .replace("{staged}", String(counts?.staged ?? 0))
                .replace(
                  "{unstaged}",
                  String((counts?.unstaged ?? 0) + (counts?.untracked ?? 0)),
                )}
            </span>
            <div className="flex shrink-0 items-center gap-0.5">
              {bulkStageButton("stage")}
              {bulkStageButton("unstage")}
            </div>
          </div>
        )}
        {view.mode === "history" && (
          <>
            {view.filter && (
              <div
                className="git-filter mx-1.5 my-1 flex flex-none items-center gap-1 rounded-sm border border-border-subtle bg-muted/60 py-0.5 pr-1 pl-2 text-xs [@media(pointer:coarse)]:min-h-10"
                title={view.filter}
              >
                <span className="min-w-0 flex-1 truncate text-foreground">
                  {view.filter}
                </span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("Clear the file filter")}
                  data-iori-action="git-history-clear-filter"
                  onClick={() =>
                    update({
                      filter: undefined,
                      commit: undefined,
                      commitFile: undefined,
                    })
                  }
                >
                  <X />
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {view.mode === "changes" ? changesList : historyList}
    </div>
  );

  const items = useMemo(() => {
    const totals = new Map<GitChangeArea, number>();
    for (const entry of orderedEntries)
      totals.set(entry.area, (totals.get(entry.area) ?? 0) + 1);
    return orderedEntries.map((entry, index): DiffItem => {
      const { area } = entry;
      const stage = stageFor(entry);
      const source = changeSource(entry, scope, base, stage);
      const targetKey = getEntryKey(entry);
      const areaLabel = areaName(area, ja);
      const comparison =
        area === "untracked"
          ? areaLabel + " · ∅ → " + t("Working tree")
          : source.kind === "branch"
            ? "merge-base " + baseName(source.base) + " → " + t("Working tree")
            : area === "staged"
              ? areaLabel +
                " · " +
                (repository && !repository.head ? "∅" : "HEAD") +
                " → index"
              : area === "unstaged"
                ? areaLabel + " · index → " + t("Working tree")
                : areaLabel;
      const section =
        scope === "working" && area !== orderedEntries[index - 1]?.area
          ? areaLabel + " " + totals.get(area)
          : undefined;
      return {
        targetKey,
        file: entry,
        source,
        comparison,
        section,
        stages: source.kind === "stage" && (
          <div
            className="flex items-center gap-1 px-2 pb-1"
            role="group"
            aria-label={t("Conflict stage")}
          >
            {entry.stages?.map((value) => (
              <Button
                key={value}
                variant={value === stage ? "secondary" : "ghost"}
                size="xs"
                className="px-1.5"
                data-iori-action="git-conflict-stage"
                data-stage={value}
                onClick={() => {
                  const next = changeEntryTargetKey(entry, scope, base, value);
                  update({
                    stages: { ...view.stages, [entry.path]: value },
                    stage: value,
                    change: entry,
                    activeTargetKey: next,
                    diff: readDiffPosition(),
                  });
                  setJump({ id: Date.now(), targetKey: next });
                }}
              >
                {value === 1
                  ? t("Base")
                  : value === 2
                    ? t("Ours")
                    : t("Theirs")}
              </Button>
            ))}
          </div>
        ),
      };
    });
  }, [
    orderedEntries,
    scope,
    base,
    stageFor,
    getEntryKey,
    locale,
    repository,
    view.stages,
  ]);
  const resolveComment = (c: DiffComment) =>
    c.targetKey
      ? targets.get(c.targetKey)
      : activeEntries.find((entry) => commentMatchesTarget(c, identity(entry)));
  const shownComments = comments.map((c) =>
    resolveComment(c) ? c : { ...c, unresolved: true },
  );
  const edit = (id: string, body: string) =>
    setComments((current) =>
      current.map((c) => (c.id === id ? { ...c, body } : c)),
    );
  const remove = (id: string) => setDeleting(id);
  const edits = (id: string) => ({
    draftValue: view.edits?.[id],
    onDraftChange: (value?: string) =>
      setView((current) => {
        const next = { ...current.edits };
        if (value === undefined) delete next[id];
        else next[id] = value;
        return { ...current, edits: next };
      }),
  });
  const sendable = comments.filter((c) => !hasUnsavedEdit(c, view.edits));
  const controls = (compact: boolean) => (
    <DiffCommentsControls
      comments={shownComments}
      locale={locale}
      targets={agentTargets}
      compact={compact}
      edits={edits}
      canSend={Boolean(onSendTextToTerminal)}
      onLaunchCli={onLaunchCli}
      onSelectComment={(comment) => {
        const entry = resolveComment(comment);
        if (!entry) return;
        if (!orderedEntries.includes(entry)) setChangesFilter("");
        selectEntry(entry, comment);
      }}
      onEditComment={edit}
      onDeleteComment={remove}
      onClearAll={() => update({ comments: [], edits: {} })}
      hasSendable={sendable.length > 0}
      onSent={() => {
        const ids = new Set(sendable.map((c) => c.id));
        setView((current) => {
          const edits = { ...current.edits };
          const comments = current.comments?.filter((c) => {
            if (!ids.has(c.id) || hasUnsavedEdit(c, edits)) return true;
            delete edits[c.id];
            return false;
          });
          return { ...current, comments, edits };
        });
      }}
      onSend={(terminalId) =>
        onSendTextToTerminal?.(
          formatDiffCommentsForAgent(sendable),
          terminalId,
        ) ?? false
      }
    />
  );
  const stream: StreamOptions = {
    hostKey,
    transport,
    root,
    locale,
    narrow,
    missingPaths,
    lead: listToggle,
    snapshot,
    active: visible && (!narrow || view.detailOpen),
    refreshKey: diffRefresh,
    onOpenFile: onOpenFile
      ? (file, line) => openInFiles(file.path, file.absolutePath, line)
      : undefined,
    onHistory: openHistory,
    onBackHandler: setImageBack,
    split: !narrow && preferences.gitSplitDiff,
    onSplitChange: (gitSplitDiff) => updatePreferences({ gitSplitDiff }),
    wrap: preferences.gitDiffWrap,
    onWrapChange: (gitDiffWrap) => updatePreferences({ gitDiffWrap }),
    splitRatio: view.splitDiffRatio,
    onSplitRatio: (splitDiffRatio) => update({ splitDiffRatio }),
    position: view,
    onPosition: (change) => update(change),
  };
  const detail =
    view.mode === "changes" ? (
      <MultiDiffStream
        {...stream}
        streamKey={JSON.stringify([scope, base])}
        items={items}
        jump={jump}
        review={{
          controls,
          openedFingerprints,
          viewed: viewedPaths,
          excluded,
          onUnavailable: (key) =>
            setUnavailable((current) =>
              current.has(key) ? current : new Set(current).add(key),
            ),
          marked: markedCount,
          total: targets.size - excluded.size,
          toggle: (item, fp) =>
            void toggleViewed(targets.get(item.targetKey)!, fp),
          stage:
            scope === "working"
              ? (item) =>
                  changeStage(
                    item.source.kind === "change" &&
                      item.source.area === "staged"
                      ? "unstage"
                      : "stage",
                    changePaths(targets.get(item.targetKey)!),
                  )
              : undefined,
          discard:
            scope === "working"
              ? (item) => handleDiscardEntry(targets.get(item.targetKey)!)
              : undefined,
          actions: (item) => {
            const key = item.targetKey;
            const entry = targets.get(key)!;
            return {
              comments: comments.filter((c) => resolveComment(c) === entry),
              composer: {
                value: view.composers?.[key],
                change: (value) =>
                  setView((current) => {
                    const composers = { ...current.composers };
                    const active = composers[key];
                    if (!value) delete composers[key];
                    else if (value.draft !== undefined) composers[key] = value;
                    else {
                      const lineKey = (target: ComposingTarget) =>
                        JSON.stringify([key, target.side, target.line]);
                      if (active?.draft) composers[lineKey(active)] = active;
                      const id = lineKey(value);
                      composers[key] = composers[id] ?? value;
                      delete composers[id];
                    }
                    return { ...current, composers };
                  }),
              },
              edits,
              onAddComment: (draft) =>
                setComments((current) => [
                  ...current,
                  {
                    ...draft,
                    ...identity(entry),
                    targetKey: key,
                    id: randomUuid(),
                    absolutePath: entry.absolutePath,
                  },
                ]),
              onEditComment: edit,
              onDeleteComment: remove,
              onUnresolved: (id, unresolved) =>
                setComments((current) =>
                  current.map((c) => (c.id === id ? { ...c, unresolved } : c)),
                ),
              onHunkAction:
                scope === "working"
                  ? (action, index, fp) =>
                      handleHunkAction(item, action, index, fp)
                  : undefined,
              hunkBusy: Boolean(writeBusy),
            };
          },
        }}
      />
    ) : view.commit ? (
      <CommitDetail
        stream={{
          ...stream,
          refreshKey: commitRefresh,
          position: view.commitPosition ?? {},
          onPosition: (change) =>
            setView((current) => ({
              ...current,
              commitPosition: { ...current.commitPosition, ...change },
            })),
        }}
        repositoryRoot={repository?.root ?? root}
        hash={view.commit}
        parent={view.parent}
        onParent={(parent) =>
          update({ parent, commitPosition: undefined, commitFile: undefined })
        }
        initialFile={view.commitFile}
        filesClosed={Boolean(view.filesClosed)}
        onFilesClosed={(filesClosed) => update({ filesClosed })}
        detailHeight={view.commitDetailHeight}
        onDetailHeight={(commitDetailHeight) => update({ commitDetailHeight })}
      />
    ) : (
      <>
        <div className="flex min-h-9 min-w-0 flex-none items-center gap-1 border-b border-border px-1.5">
          {listToggle}
        </div>
        <ReadingEmpty title={t("Select a commit to see its details")} />
      </>
    );
  const onNarrow = useCallback((value: boolean) => setNarrow(value), []);
  return (
    <div
      className={cn(
        "git-pane flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-sm [&[hidden]]:hidden",
        mobile &&
          !view.detailOpen &&
          "[&_.reading-list]:w-full! [&_.reading-detail]:hidden [&_.reading-divider]:hidden",
      )}
      data-iori-view="git"
      hidden={!visible}
    >
      <div
        ref={row.probe}
        className={LIST_ROW_PROBE_CLASS}
        aria-hidden="true"
      />
      {watchError && (
        <ReadingError
          retryLabel={t("Retry")}
          action="git-watch-retry"
          onRetry={() => setWatchRetry((value) => value + 1)}
        >
          {watchError}
        </ReadingError>
      )}
      {showsDetail && writeFailure}
      {narrow &&
        !view.detailOpen &&
        view.mode === "changes" &&
        comments.length > 0 && (
          <div className="flex flex-none justify-end border-b border-border p-1">
            {controls(true)}
          </div>
        )}
      <SplitPane
        list={list}
        minListWidth={320}
        detailOpen={view.detailOpen}
        listOpen={mobile ? !view.detailOpen : view.listOpen}
        onNarrow={onNarrow}
        locale={locale}
        ratio={view.ratio}
        onRatio={changeRatio}
      >
        {detail}
      </SplitPane>
      <Dialog
        open={!!deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
      >
        <DialogContent showCloseButton={false} aria-describedby={undefined}>
          <DialogTitle>{t("Delete comment?")}</DialogTitle>
          <DialogFooter>
            <Button
              variant="outline"
              autoFocus
              onClick={() => setDeleting(undefined)}
            >
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setComments((current) =>
                  current.filter((c) => c.id !== deleting),
                );
                setDeleting(undefined);
              }}
            >
              {t("Delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <GitDiscardDialog
        target={discardRequest?.target}
        locale={locale}
        busy={Boolean(writeBusy)}
        onOpenChange={(open) => {
          if (!open) setDiscardRequest(undefined);
        }}
        onConfirm={async () => {
          await discardRequest?.run();
        }}
      />
    </div>
  );
}
