import { ItemButton } from "../components/ui/item-button.tsx";

import { NavListItem } from "../components/NavList.tsx";
import { shortcutTitle } from "../reading/format.ts";
import { translator } from "../i18n.ts";
import { useNarrowBack } from "../reading/useNarrowBack.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  ChevronLeft,
  ExternalLink,
  MoreHorizontal,
  PanelLeft,
  RotateCw,
  Search,
  Square,
  WrapText,
} from "lucide-react";
import {
  forgeCiState,
  type ForgeCi,
  type ForgeCiJob,
  type ForgeCiResult,
  type ForgeCiRun,
  type ForgeCiState,
  type ForgeCiStatusOf,
  type ForgePrView,
  type ForgeReadFailure,
} from "@iori/protocol";
import { AsyncState } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import { forgeMark } from "../forge-status.ts";
import { samePath } from "../host-path.ts";
import { cn } from "../lib/utils.ts";
import type { OpenFile } from "../workspace-panel.tsx";
import { SplitPane } from "../reading/SplitPane.tsx";
import { useSavedViewState } from "../reading/savedViewState.ts";
import { useReadingViewPreferences } from "../reading/view-preferences-context.tsx";
import {
  WorktreePicker,
  type WorktreeChoice,
} from "../reading/WorktreePicker.tsx";
import { CiStateIcon } from "./CiStateIcon.tsx";
import { CiLog } from "./CiLog.tsx";
import { CiFailure } from "./CiFailure.tsx";
import { CiCancelDialog } from "./CiCancelDialog.tsx";
import { AgentTargetPicker, type AgentTarget } from "./AgentTargetPicker.tsx";
import { formatCiFailureForAgent } from "./ci-log.ts";
import { PrPane } from "./PrPane.tsx";
import { ForgeNotice } from "./ForgeFailure.tsx";
import { useForgeTokenChange } from "./forge-token-changes.ts";
import {
  ciDuration,
  ciStatusLabel,
  advanceRerunPolls,
  type PendingReruns,
} from "./ci-format.ts";

type Selection = { kind: "job" | "result"; id: string };
export type CiSection = "pr" | "ci";

const COMPACT_CI_DETAIL_HEADER_WIDTH = 480;

export function nextCiSectionForKey(
  current: CiSection,
  key: string,
): CiSection | undefined {
  if (key === "ArrowLeft" || key === "ArrowRight") {
    return current === "pr" ? "ci" : "pr";
  }
  if (key === "Home") return "pr";
  if (key === "End") return "ci";
  return undefined;
}

export function handleCiSectionTabKeyDown(
  activeSection: CiSection,
  event: Pick<KeyboardEvent<HTMLButtonElement>, "key" | "preventDefault">,
  onSelect: (section: CiSection) => void,
  focusTab: (section: CiSection) => void,
) {
  const next = nextCiSectionForKey(activeSection, event.key);
  if (!next) return;
  event.preventDefault();
  onSelect(next);
  focusTab(next);
}

export function CiSectionTabs({
  activeSection,
  prNumber,
  onSelect,
}: {
  activeSection: CiSection;
  prNumber?: number;
  onSelect: (section: CiSection) => void;
}) {
  const prTabRef = useRef<HTMLButtonElement>(null);
  const ciTabRef = useRef<HTMLButtonElement>(null);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) =>
    handleCiSectionTabKeyDown(activeSection, event, onSelect, (next) => {
      (next === "pr" ? prTabRef : ciTabRef).current?.focus();
    });

  return (
    <div
      role="tablist"
      aria-label="PR / CI"
      className="flex min-h-9 shrink-0 items-stretch self-stretch mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
    >
      <ItemButton
        kind="tab"
        ref={prTabRef}
        role="tab"
        aria-selected={activeSection === "pr"}
        tabIndex={activeSection === "pr" ? 0 : -1}
        data-iori-action="ci-section-pr"
        className={cn(
          "min-w-10 border-b-2 px-2 whitespace-nowrap @lg:px-3",
          activeSection === "pr"
            ? "border-primary text-foreground"
            : "border-transparent text-muted-foreground hover:text-foreground",
        )}
        onClick={() => onSelect("pr")}
        onKeyDown={handleKeyDown}
      >
        {prNumber !== undefined ? `PR #${prNumber}` : "PR"}
      </ItemButton>
      <ItemButton
        kind="tab"
        ref={ciTabRef}
        role="tab"
        aria-selected={activeSection === "ci"}
        tabIndex={activeSection === "ci" ? 0 : -1}
        data-iori-action="ci-section-ci"
        className={cn(
          "min-w-10 border-b-2 px-2 whitespace-nowrap @lg:px-3",
          activeSection === "ci"
            ? "border-primary text-foreground"
            : "border-transparent text-muted-foreground hover:text-foreground",
        )}
        onClick={() => onSelect("ci")}
        onKeyDown={handleKeyDown}
      >
        CI
      </ItemButton>
    </div>
  );
}

export type CiDetailHeaderProps = {
  headerRef?: (element: HTMLDivElement | null) => void;
  narrow: boolean;
  compact: boolean;
  listToggle: React.ReactNode;
  statusState: ForgeCiState;
  status?: ForgeCiStatusOf["status"];
  onLaunchCli?: () => void;
  title: string;
  meta: string;
  showSendFailure: boolean;
  agentTargets: AgentTarget[];
  /** The job has a log to read; its controls stay in place while it loads. */
  showLogControls: boolean;
  logControlsReady: boolean;
  wrap: boolean;
  jobUrl?: string;
  locale: string;
  onSendFailure: (terminalId?: string) => void;
  onOpenFind: () => void;
  onToggleWrap: () => void;
  onOpenBrowser?: () => void;
};

export function CiDetailHeader({
  headerRef,
  narrow,
  compact,
  listToggle,
  statusState,
  status,
  onLaunchCli,
  title,
  meta,
  showSendFailure,
  agentTargets,
  showLogControls,
  logControlsReady,
  wrap,
  jobUrl,
  locale,
  onSendFailure,
  onOpenFind,
  onToggleWrap,
  onOpenBrowser,
}: CiDetailHeaderProps) {
  const t = translator(locale);
  const hasDetailMoreActions = Boolean(
    showLogControls || (jobUrl && onOpenBrowser),
  );

  return (
    <div
      ref={headerRef}
      data-iori-part="ci-detail-header"
      className={cn(
        "flex min-h-11 min-w-0 shrink-0 items-center gap-2 border-b border-border bg-background px-2 py-1.5 short-landscape:gap-1 short-landscape:py-0",
        narrow && "[@media(pointer:coarse)]:px-1",
      )}
    >
      {listToggle}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 max-w-full items-start gap-2">
          <span className="flex h-5 shrink-0 items-center">
            <CiStateIcon status={status} state={statusState} size={16} />
          </span>
          <span
            title={title}
            className="line-clamp-2 leading-5 min-w-0 flex-1 wrap-anywhere font-semibold text-foreground short-landscape:line-clamp-1"
          >
            {title}
          </span>
        </span>
        {meta && (
          <span className="max-w-full min-w-0 truncate text-xs font-normal text-muted-foreground">
            {meta}
          </span>
        )}
      </div>
      {showSendFailure && (
        <AgentTargetPicker
          targets={agentTargets}
          onLaunchCli={onLaunchCli}
          locale={locale}
          label={t("Send failure to Agent")}
          actionId="ci-send-failure-to-agent"
          compact={compact}
          size="xs"
          variant="outline"
          onSend={onSendFailure}
        />
      )}
      {showLogControls && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("Find in log")}
          title={shortcutTitle(t, t("Find in log"), "Ctrl+F")}
          data-iori-action="ci-log-find"
          disabled={!logControlsReady}
          onClick={onOpenFind}
        >
          <Search />
        </Button>
      )}
      {compact ? (
        hasDetailMoreActions && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("More actions")}
                title={t("More actions")}
                data-iori-action="ci-detail-more"
              >
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {showLogControls && (
                <DropdownMenuCheckboxItem
                  checked={wrap}
                  disabled={!logControlsReady}
                  data-iori-action="ci-log-wrap"
                  className="mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
                  onCheckedChange={() => onToggleWrap()}
                >
                  <WrapText />
                  <span>{t("Wrap long lines")}</span>
                </DropdownMenuCheckboxItem>
              )}
              {jobUrl && onOpenBrowser && (
                <DropdownMenuItem
                  data-iori-action="ci-job-open-browser"
                  className="mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
                  onSelect={onOpenBrowser}
                >
                  <ExternalLink />
                  <span>{t("Open this job in browser")}</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )
      ) : (
        <>
          {showLogControls && (
            <Button
              variant={wrap ? "secondary" : "ghost"}
              size="icon"
              aria-pressed={wrap}
              aria-label={t("Wrap long lines")}
              title={t("Wrap long lines")}
              data-iori-action="ci-log-wrap"
              disabled={!logControlsReady}
              onClick={onToggleWrap}
            >
              <WrapText />
            </Button>
          )}
          {jobUrl && onOpenBrowser && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Open this job in browser")}
              title={t("Open this job in browser")}
              data-iori-action="ci-job-open-browser"
              onClick={onOpenBrowser}
            >
              <ExternalLink />
            </Button>
          )}
        </>
      )}
    </div>
  );
}
export type CiViewState = {
  section?: CiSection;
  selected?: Selection;
  listOpen: boolean;
  detailOpen: boolean;
  stepsOpen?: boolean;
  stepsHeight?: number;
  ratio?: number;
};

// A saved state is read leniently; the shape is iori's own.
function readViewState(value: unknown): CiViewState {
  const saved: Partial<CiViewState> =
    value && typeof value === "object" ? { ...value } : {};
  return {
    section: saved.section,
    selected: saved.selected,
    listOpen: saved.listOpen !== false,
    detailOpen: saved.detailOpen === true,
    stepsOpen: saved.stepsOpen,
    stepsHeight: saved.stepsHeight,
    ratio: saved.ratio,
  };
}

/** Failed, else running, else the first: jobs first, then results without jobs. */
function defaultSelection(ci: ForgeCi): Selection | undefined {
  const jobs = ci.runs.flatMap((run) => run.jobs);
  for (const state of ["failed", "running"] as const) {
    const job = jobs.find((item) => forgeCiState(item.status) === state);
    if (job) return { kind: "job", id: job.id };
  }
  if (jobs[0]) return { kind: "job", id: jobs[0].id };
  for (const state of ["failed", "running"] as const) {
    const result = ci.results.find(
      (item) => forgeCiState(item.status) === state,
    );
    if (result) return { kind: "result", id: result.id };
  }
  return ci.results[0] && { kind: "result", id: ci.results[0].id };
}

type Shown =
  | { kind: "job"; job: ForgeCiJob; run: ForgeCiRun }
  | { kind: "result"; result: ForgeCiResult };
function find(ci: ForgeCi, selection?: Selection): Shown | undefined {
  if (!selection) return undefined;
  if (selection.kind === "result") {
    const result = ci.results.find((item) => item.id === selection.id);
    return result && { kind: "result", result };
  }
  for (const run of ci.runs) {
    const job = run.jobs.find((item) => item.id === selection.id);
    if (job) return { kind: "job", job, run };
  }
  return undefined;
}

const NOT_STARTED = new Set(["queued", "waiting", "pending", "blocked"]);

// Names, events and times share the list's line, so it starts as wide as the
// Issues list (forge.md「CIの詳細」).
const LIST_RATIO = 38;
const LIST_MIN_WIDTH = 320;

export type CiPaneProps = {
  hostKey: string;
  /** The worktree whose push target's CI is shown. */
  root: string;
  label: string;
  worktrees?: WorktreeChoice[];
  onSelectWorktree?: (path: string) => void;
  locale?: string;
  visible?: boolean;
  viewState?: unknown;
  onViewState?: (state: CiViewState) => void;
  onBackHandler?: (handler: (() => boolean) | undefined) => void;
  /** The sidebar's PR or CI mark asked to open that section of this worktree. */
  openRequest?: { id: number; section?: CiSection };
  onOpenRequestShown?: (id: number) => void;
  /** Recovery from a failed read: the Host's Integrations settings. */
  onOpenIntegrations?: () => void;
  /** Recovery from a failed read: the workspace's Git settings. */
  onOpenWorkspaceSettings?: () => void;
  /** Opens a workspace-relative `file:line` from CI logs in Files View. */
  onOpenFile?: (file: OpenFile, standalone?: boolean) => void;
  /** Opens a PR changed file in Git View's branch diff. */
  onOpenDiff?: (path: string, baseBranch?: string) => void;
  /** Eligible non-child Agent/Terminal destinations for "Send failure to Agent". */
  agentTargets?: AgentTarget[];
  onLaunchCli?: () => void;
  /** Inserts formatted CI failure details or PR comments into an eligible Agent/Terminal without Enter. */
  onSendTextToTerminal?: (text: string, terminalId?: string) => boolean;
};

/** The CI View of a worktree tab (forge.md「CIの詳細」). */
export function CiPane(props: CiPaneProps) {
  return (
    <CiWorkspace key={JSON.stringify([props.hostKey, props.root])} {...props} />
  );
}

function CiWorkspace({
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
  openRequest,
  onOpenRequestShown,
  onOpenIntegrations,
  onOpenWorkspaceSettings,
  onOpenFile,
  onOpenDiff,
  agentTargets = [],
  onLaunchCli,
  onSendTextToTerminal,
}: CiPaneProps) {
  const t = translator(locale);
  const { preferences, update: updatePreferences } =
    useReadingViewPreferences();
  const [view, setView] = useState(() => readViewState(viewState));
  const activeSection: CiSection = openRequest?.section ?? view.section ?? "pr";
  const update = (value: Partial<CiViewState>) =>
    setView((current) => ({ ...current, ...value }));
  const changeRatio = useSavedViewState(view, onViewState);
  const [narrow, setNarrow] = useState(false);
  const [detailHeaderEl, setDetailHeaderEl] = useState<HTMLDivElement | null>(
    null,
  );
  const [detailHeaderNarrow, setDetailHeaderNarrow] = useState(false);
  useLayoutEffect(() => {
    if (!detailHeaderEl) return;
    const measure = () => {
      const width = detailHeaderEl.clientWidth;
      if (width > 0) {
        setDetailHeaderNarrow(width < COMPACT_CI_DETAIL_HEADER_WIDTH);
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(detailHeaderEl);
    return () => observer.disconnect();
  }, [detailHeaderEl]);
  const compactDetailHeader = narrow || detailHeaderNarrow;
  const [ci, setCi] = useState<ForgeCi>();
  const [loading, setLoading] = useState(false);
  // A failed read, and why when the Host could tell.
  const [failed, setFailed] = useState<{ forge?: ForgeReadFailure }>();
  const [reads, setReads] = useState(0);
  const [logRetry, setLogRetry] = useState(0);
  const [prView, setPrView] = useState<ForgePrView>();
  // Keep the returned URL across section switches until the Forge serves the new PR.
  const [createdPr, setCreatedPr] = useState<{
    branch?: string;
    url: string;
    created: boolean;
  }>();
  const [prLoading, setPrLoading] = useState(false);
  const [prError, setPrError] = useState<{
    forge?: ForgeReadFailure;
    message?: string;
  }>();
  const [prReads, setPrReads] = useState(0);
  const [findRequest, setFindRequest] = useState(0);
  const [failureContext, setFailureContext] = useState<{
    jobId: string;
    hasLines: boolean;
    failedStepName?: string;
    errorExcerpt: string;
  }>();
  const [actionBusy, setActionBusy] = useState<{
    runId: string;
    kind: "rerun-failed" | "rerun-all" | "cancel";
  }>();
  const [actionFailed, setActionFailed] = useState<{
    kind: "rerun-failed" | "rerun-all" | "cancel";
    forge?: ForgeReadFailure;
  }>();
  const [cancelTarget, setCancelTarget] = useState<{
    runId: string;
    runName: string;
  }>();
  // The reader's own reads also ask again which Forge the site is.
  const redetect = useRef(false);
  const prRedetect = useRef(false);
  const reread = () => {
    setLogRetry((value) => value + 1);
    setActionFailed(undefined);
    redetect.current = true;
    prRedetect.current = true;
    setReads((value) => value + 1);
    setPrReads((value) => value + 1);
  };
  const markAtRead = useRef<string | undefined>(undefined);
  const prMarkAtRead = useRef<string | undefined>(undefined);

  // The mark opens the requested section (PR or CI with failed job chosen), once per press.
  const shown = useRef(onOpenRequestShown);
  shown.current = onOpenRequestShown;
  useEffect(() => {
    if (!openRequest) return;
    const requestedSection: CiSection = openRequest.section ?? "pr";
    setView((current) => ({
      ...current,
      section: requestedSection,
      ...(requestedSection === "ci"
        ? { selected: undefined, detailOpen: false }
        : {}),
    }));
    shown.current?.(openRequest.id);
  }, [openRequest]);

  // Read when shown, when asked, and when the sidebar's CI mark changes.
  // The last content stays while reading and after a failed read. A read no
  // longer wanted stops its stream, and the Host stops it too.
  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setLoading(true);
    markAtRead.current = JSON.stringify(
      forgeMark(hostKey, root)?.checks ?? null,
    );
    const params = redetect.current
      ? { path: root, redetect: true as const }
      : { path: root };
    redetect.current = false;
    void connection
      .requestHost(hostKey, "forge.ci", params, undefined, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response?.ok) {
          setCi(response.result);
          setReruns((current) =>
            Object.fromEntries(
              response.result.runs
                .filter((run) => current[run.id]?.key === runKey(run))
                .map((run) => [run.id, current[run.id]!]),
            ),
          );
          setFailed(undefined);
        } else
          setFailed({
            forge: response?.ok === false ? response.error.forge : undefined,
          });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed({});
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hostKey, root, visible, reads]);
  useEffect(() => {
    if (!visible || activeSection !== "pr") return;
    const controller = new AbortController();
    setPrLoading(true);
    prMarkAtRead.current = JSON.stringify(
      forgeMark(hostKey, root)?.pullRequest ?? null,
    );
    const params = prRedetect.current
      ? { path: root, redetect: true as const }
      : { path: root };
    prRedetect.current = false;
    void connection
      .requestHost(hostKey, "forge.pr", params, undefined, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response?.ok) {
          setPrView(response.result);
          setCreatedPr((current) =>
            current &&
            current.branch === response.result.currentBranch &&
            current.url !== response.result.pr?.url
              ? current
              : undefined,
          );
          setPrError(undefined);
        } else {
          setPrError({
            forge: response?.ok === false ? response.error.forge : undefined,
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPrError({});
      })
      .finally(() => {
        if (!controller.signal.aborted) setPrLoading(false);
      });
    return () => controller.abort();
  }, [hostKey, root, visible, activeSection, prReads]);
  useEffect(() => {
    if (!visible) return;
    const stop = connection.subscribeHostEvents((host, event) => {
      if (
        host !== hostKey ||
        event.type !== "forge.changed" ||
        !samePath(event.path, root)
      )
        return;
      if (JSON.stringify(event.status.checks ?? null) !== markAtRead.current)
        setReads((value) => value + 1);
      if (
        JSON.stringify(event.status.pullRequest ?? null) !==
        prMarkAtRead.current
      )
        setPrReads((value) => value + 1);
    });
    return () => {
      stop();
    };
  }, [hostKey, root, visible]);
  // A token registered, replaced or removed may let a failed read work now.
  useForgeTokenChange(hostKey, visible && Boolean(failed || prError), () => {
    setReads((value) => value + 1);
    setPrReads((value) => value + 1);
  });

  const selected = useMemo(
    () =>
      ci
        ? (find(ci, view.selected) ?? find(ci, defaultSelection(ci)))
        : undefined,
    [ci, view.selected],
  );
  // A job's log is read again when its state changes, and while it runs.
  const logRefresh = useMemo(() => {
    if (selected?.kind !== "job") return "";

    return JSON.stringify([
      selected.job.status,
      forgeCiState(selected.job.status) === "running" ? reads : logRetry,
    ]);
  }, [selected, reads, logRetry]);

  // On a narrow screen, going back leaves the detail for the list (in CI section).
  const showsDetail = activeSection === "ci" && narrow && view.detailOpen;
  useNarrowBack(onBackHandler, showsDetail, () => {
    setView((value) => ({ ...value, detailOpen: false }));
    return true;
  });

  const now = Date.now();
  const choose = (selection: Selection) =>
    update({ selected: selection, detailOpen: true });
  const isSelected = (selection: Selection) =>
    selected !== undefined &&
    selected.kind === selection.kind &&
    (selected.kind === "job" ? selected.job.id : selected.result.id) ===
      selection.id;
  const openUrl = (url: string | undefined) => {
    if (url) void native.openUrl(url);
  };
  const openLogFile = useCallback(
    (relativePath: string, line?: number, column?: number) => {
      if (!onOpenFile) return;
      const base = root.replace(/[\\/]+$/u, "");
      const sep = root.includes("\\") ? "\\" : "/";
      const normalized = relativePath.replace(/^\/+/u, "");
      const absolutePath = `${base}${sep}${sep === "\\" ? normalized.replaceAll("/", "\\") : normalized}`;
      onOpenFile({
        absolutePath,
        root,
        path: normalized,
        displayPath: normalized,
        ...(line !== undefined ? { line } : {}),
        ...(column !== undefined ? { column } : {}),
      });
    },
    [onOpenFile, root],
  );
  const [reruns, setReruns] = useState<PendingReruns>({});
  const runKey = (run: NonNullable<typeof ci>["runs"][number]) =>
    JSON.stringify([
      run.status,
      run.startedAt,
      run.completedAt,
      run.jobs.map((job) => job.id),
    ]);
  useEffect(() => {
    if (!visible || loading || !Object.keys(reruns).length) return;
    const timer = setTimeout(() => {
      setReruns(advanceRerunPolls);
      setReads((n) => n + 1);
    }, 5000);
    return () => clearTimeout(timer);
  }, [visible, loading, reruns]);
  const rerunWorkflow = async (runId: string, failedOnly: boolean) => {
    if (actionBusy) return;
    setActionBusy({
      runId,
      kind: failedOnly ? "rerun-failed" : "rerun-all",
    });
    setActionFailed(undefined);
    try {
      const response = await connection.requestHost(hostKey, "forge.ci.rerun", {
        path: root,
        run: runId,
        ...(failedOnly ? { failedOnly: true } : {}),
      });
      if (response?.ok) {
        const run = ci?.runs.find((r) => r.id === runId);
        if (run)
          setReruns((current) => ({
            ...current,
            [runId]: { key: runKey(run), polls: 0 },
          }));
        setReads((value) => value + 1);
      } else {
        setActionFailed({
          kind: failedOnly ? "rerun-failed" : "rerun-all",
          forge: response?.ok === false ? response.error.forge : undefined,
        });
      }
    } catch {
      setActionFailed({ kind: failedOnly ? "rerun-failed" : "rerun-all" });
    } finally {
      setActionBusy(undefined);
    }
  };
  const cancelWorkflow = async (runId: string) => {
    if (actionBusy) return;
    setActionBusy({ runId, kind: "cancel" });
    setActionFailed(undefined);
    try {
      const response = await connection.requestHost(
        hostKey,
        "forge.ci.cancel",
        { path: root, run: runId },
      );
      if (response?.ok) {
        setReads((value) => value + 1);
      } else {
        setActionFailed({
          kind: "cancel",
          forge: response?.ok === false ? response.error.forge : undefined,
        });
      }
    } catch {
      setActionFailed({ kind: "cancel" });
    } finally {
      setActionBusy(undefined);
      setCancelTarget(undefined);
    }
  };

  const createPr = async (input: {
    title: string;
    body: string;
    base?: string;
    draft: boolean;
    issue?: number;
  }): Promise<
    | { ok: true; url: string; created: boolean }
    | { ok: false; message?: string; forge?: ForgeReadFailure }
  > => {
    try {
      const response = await connection.requestHost(
        hostKey,
        "forge.pr.create",
        {
          path: root,
          title: input.title,
          body: input.body,
          ...(input.base ? { base: input.base } : {}),
          draft: input.draft,
          ...(input.issue !== undefined ? { issue: input.issue } : {}),
        },
      );
      if (response?.ok) {
        setCreatedPr({
          branch: prView?.currentBranch,
          url: response.result.url,
          created: response.result.created,
        });
        setPrReads((value) => value + 1);
        setReads((value) => value + 1);
        return {
          ok: true,
          url: response.result.url,
          created: response.result.created,
        };
      }
      return {
        ok: false,
        message: response?.ok === false ? response.error.message : undefined,
        forge: response?.ok === false ? response.error.forge : undefined,
      };
    } catch {
      return { ok: false };
    }
  };

  // Without CI, the top shows only the switcher and reloading (forge.md).
  const hasCi = Boolean(ci && (ci.runs.length || ci.results.length));
  const ciSummary = useMemo<
    { state: ForgeCiState; label: string } | undefined
  >(() => {
    if (ci && (ci.runs.length > 0 || ci.results.length > 0)) {
      const items: ForgeCiStatusOf[] = [
        ...ci.runs.flatMap((run) => (run.jobs.length > 0 ? run.jobs : [run])),
        ...ci.results,
      ];
      let failedCount = 0;
      let runningCount = 0;
      let passedCount = 0;
      for (const item of items) {
        const state = forgeCiState(item.status);
        if (state === "failed") failedCount += 1;
        else if (state === "running") runningCount += 1;
        else if (state === "passed") passedCount += 1;
      }
      const total = items.length;
      if (failedCount > 0) {
        return {
          state: "failed",
          label: t("CI: {count} of {total} failed")
            .replace("{count}", String(failedCount))
            .replace("{total}", String(total)),
        };
      }
      if (runningCount > 0) {
        return {
          state: "running",
          label: t("CI running ({count}/{total})")
            .replace("{count}", String(runningCount))
            .replace("{total}", String(total)),
        };
      }
      if (
        items.some((item) => item.status === "cancelled") ||
        ci.runs.some((run) => run.status === "cancelled")
      )
        return { state: "cancelled", label: t("CI cancelled") };
      if (passedCount > 0) {
        return {
          state: "passed",
          label: t("CI passed ({count}/{total})")
            .replace("{count}", String(passedCount))
            .replace("{total}", String(total)),
        };
      }
      return {
        state: "other",
        label: t("CI ({total})").replace("{total}", String(total)),
      };
    }
    const checks = forgeMark(hostKey, root)?.checks;
    if (!checks) return undefined;
    const labelText =
      checks.state === "other"
        ? checks.word
          ? `CI: ${checks.word}`
          : "CI"
        : t(`CI ${checks.state}`);
    return { state: checks.state, label: labelText };
  }, [ci, hostKey, root, locale, t]);
  const prNumber = createdPr
    ? undefined
    : (prView?.pr?.number ?? forgeMark(hostKey, root)?.pullRequest?.number);
  const head = (
    <div
      className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-1 border-b border-border bg-background px-1.5 @lg:flex-nowrap @2xl:gap-x-2"
      data-iori-part="ci-head"
    >
      <div className="flex min-w-0 flex-1 items-center @lg:max-w-[36%] @lg:flex-initial [&>*]:min-w-0 [&>*]:max-w-full [&>*]:font-normal">
        <WorktreePicker
          label={label}
          root={root}
          worktrees={worktrees}
          onSelect={onSelectWorktree}
          field="ci-worktree"
        />
      </div>
      <CiSectionTabs
        activeSection={activeSection}
        prNumber={prNumber}
        onSelect={(section) => update({ section })}
      />
      {activeSection === "ci" && hasCi && ci?.commit && (
        <span
          className="grid flex-1 grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-2 whitespace-nowrap @max-lg:order-last @max-lg:basis-full @max-lg:px-2 @max-lg:pb-2"
          title={`${ci.commit.sha} ${ci.commit.subject ?? ""}`.trim()}
          data-iori-part="ci-commit"
        >
          <code className="font-mono text-xs text-muted-foreground">
            {ci.commit.sha.slice(0, 7)}
          </code>
          {ci.commit.subject && (
            <span className="min-w-0 truncate text-foreground">
              {ci.commit.subject}
            </span>
          )}
        </span>
      )}
      <span className="ml-auto flex shrink-0 items-center gap-0.5">
        {activeSection === "ci" && hasCi && ci?.url && (
          <Button
            variant="outline"
            className="@max-2xl:w-7 @max-2xl:px-0"
            aria-label={t("Open in browser")}
            title={t("Open in browser")}
            data-iori-action="ci-open-browser"
            onClick={() => openUrl(ci.url)}
          >
            <ExternalLink />
            <span className="@max-2xl:hidden">{t("Open in browser")}</span>
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("Reload")}
          title={t("Reload")}
          pending={activeSection === "pr" ? prLoading : loading}
          data-iori-action="ci-reload"
          onClick={reread}
        >
          <RotateCw />
        </Button>
      </span>
    </div>
  );
  const failure = (failed || actionFailed) && (
    <CiFailure
      subject={actionFailed?.kind ?? "ci"}
      form={ci ? "line" : "notice"}
      className={ci ? "mx-3 my-2" : undefined}
      failure={(actionFailed ?? failed)?.forge}
      locale={locale}
      recovery={{
        onRetry: reread,
        onOpenIntegrations,
        onOpenWorkspaceSettings,
      }}
    />
  );

  // A row's name keeps its width the longest: its note (an event, a
  // description) shrinks first and goes, then the name; the time stays.
  const ciMeta = (
    item: ForgeCiStatusOf,
    duration?: string,
  ): string | undefined => {
    const parts = [ciStatusLabel(item), duration].filter(Boolean);
    return parts.length > 0 ? parts.join(" · ") : undefined;
  };
  const row = (
    selection: Selection,
    item: ForgeCiStatusOf,
    name: string,
    note: string | undefined,
    meta: string | undefined,
    nested: boolean,
  ) => (
    <NavListItem
      multiline
      chevron={narrow}
      type="button"
      key={`${selection.kind}:${selection.id}`}
      nested={nested}
      active={!narrow && isSelected(selection)}
      aria-current={isSelected(selection) || undefined}
      data-iori-action={`ci-select-${selection.kind}`}
      data-iori-ci-id={selection.id}
      data-iori-ci-status={item.status}
      title={name}
      onClick={() => choose(selection)}
    >
      <CiStateIcon status={item.status} state={forgeCiState(item.status)} />
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 flex-auto py-0.5 text-xs leading-4 whitespace-normal wrap-anywhere">
          {name}
        </span>
        {note && (
          <span className="ml-auto min-w-0 shrink-1000 truncate text-xs font-normal text-muted-foreground">
            {note}
          </span>
        )}
      </span>
      {meta && (
        <span className="ml-auto max-w-11/20 shrink-0 truncate pl-2 text-xs font-normal text-muted-foreground">
          {meta}
        </span>
      )}
    </NavListItem>
  );
  const list = ci && (
    <div
      className="min-h-0 flex-1 overflow-auto bg-background py-2"
      data-iori-part="ci-list"
    >
      {ci.runs.map((run) => {
        const runMeta = ciMeta(run, ciDuration(run, now));
        const runState = forgeCiState(run.status);
        const canRerunRun = Boolean(ci.canRerun) && runState !== "running";
        const canCancelRun = Boolean(ci.canCancel) && runState === "running";
        return (
          <div
            className="not-first:mt-2 not-first:border-t not-first:border-border-subtle not-first:pt-2"
            key={run.id}
            data-iori-ci-run={run.id}
          >
            <div
              className="flex min-h-7 items-center gap-1.5 px-3 text-sm font-semibold text-foreground max-md:min-h-touch pointer-coarse:min-h-touch"
              title={run.name}
            >
              <CiStateIcon status={run.status} state={runState} />
              <span className="min-w-0 flex-auto truncate">{run.name}</span>
              {run.event && (
                <span className="min-w-0 shrink-1000 truncate text-xs font-normal text-muted-foreground">
                  {run.event}
                </span>
              )}
              {runMeta && (
                <span className="ml-auto max-w-7/20 shrink-0 truncate text-xs font-normal text-muted-foreground">
                  {runMeta}
                </span>
              )}
              {canRerunRun && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="xs"
                      variant="outline"
                      pending={actionBusy?.runId === run.id}
                      disabled={Boolean(actionBusy) || !!reruns[run.id]}
                    >
                      {t("Rerun")}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {runState === "failed" && (
                      <DropdownMenuItem
                        data-iori-action="ci-rerun-failed"
                        data-run-id={run.id}
                        onSelect={() => void rerunWorkflow(run.id, true)}
                      >
                        {t("Rerun failed jobs")}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      data-iori-action="ci-rerun-all"
                      data-run-id={run.id}
                      onSelect={() => void rerunWorkflow(run.id, false)}
                    >
                      {t("Rerun all")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {canCancelRun && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  disabled={Boolean(actionBusy)}
                  pending={
                    actionBusy?.runId === run.id && actionBusy.kind === "cancel"
                  }
                  aria-label={t("Cancel workflow")}
                  title={t("Cancel workflow")}
                  data-iori-action="ci-cancel-run"
                  data-run-id={run.id}
                  className="shrink-0 text-destructive hover:text-destructive"
                  onClick={() =>
                    setCancelTarget({ runId: run.id, runName: run.name })
                  }
                >
                  <Square />
                </Button>
              )}
            </div>
            {reruns[run.id] && (
              <p role="status" className="px-3 text-xs text-muted-foreground">
                {t("Rerun requested")}
              </p>
            )}
            {run.jobs.map((job) =>
              row(
                { kind: "job", id: job.id },
                job,
                job.name,
                undefined,
                ciMeta(job, ciDuration(job, now)),
                true,
              ),
            )}
          </div>
        );
      })}
      {ci.results.length > 0 && (
        <div className="not-first:mt-2 not-first:border-t not-first:border-border-subtle not-first:pt-2">
          {ci.runs.length > 0 && (
            <div className="flex min-h-7 items-center px-3 text-xs font-medium text-muted-foreground max-md:min-h-touch pointer-coarse:min-h-touch">
              {t("Other results")}
            </div>
          )}
          {ci.results.map((result) =>
            row(
              { kind: "result", id: result.id },
              result,
              result.name,
              result.description,
              ciMeta(result),
              ci.runs.length > 0,
            ),
          )}
        </div>
      )}
    </div>
  );

  const listToggle = (
    <Button
      variant="ghost"
      size="icon"
      data-iori-action={narrow ? "ci-back" : "toggle-ci-list"}
      aria-label={
        narrow
          ? t("Back to CI")
          : view.listOpen
            ? t("Hide list")
            : t("Show list")
      }
      title={narrow ? t("Back to CI") : undefined}
      aria-pressed={narrow ? undefined : view.listOpen}
      onClick={() =>
        narrow
          ? update({ detailOpen: false })
          : update({ listOpen: !view.listOpen })
      }
    >
      {narrow ? <ChevronLeft /> : <PanelLeft />}
    </Button>
  );
  const shownStatus =
    selected?.kind === "job" ? selected.job : selected?.result;
  const status = shownStatus?.status;
  const logNotice =
    status === "skipped"
      ? t("This job did not run.")
      : status && NOT_STARTED.has(status)
        ? t("This job has not started yet.")
        : undefined;
  const detailHeader = ci && selected && status && (
    <CiDetailHeader
      headerRef={setDetailHeaderEl}
      narrow={narrow}
      compact={compactDetailHeader}
      listToggle={listToggle}
      statusState={forgeCiState(status)}
      status={status}
      onLaunchCli={onLaunchCli}
      title={selected.kind === "job" ? selected.job.name : selected.result.name}
      meta={[
        shownStatus && ciStatusLabel(shownStatus),
        selected.kind === "job"
          ? ciDuration(selected.job, now)
          : selected.result.description,
        selected.kind === "job" ? selected.run.name : undefined,
      ]
        .filter(Boolean)
        .join(" · ")}
      showSendFailure={
        selected.kind === "job" &&
        forgeCiState(selected.job.status) === "failed"
      }
      agentTargets={onSendTextToTerminal ? agentTargets : []}
      showLogControls={
        selected.kind === "job" && Boolean(ci.logs) && !logNotice
      }
      logControlsReady={
        selected.kind === "job" &&
        failureContext?.jobId === selected.job.id &&
        failureContext.hasLines
      }
      wrap={preferences.ciLogWrap}
      jobUrl={selected.kind === "job" ? selected.job.url : undefined}
      locale={locale}
      onSendFailure={(terminalId) => {
        if (!onSendTextToTerminal || selected.kind !== "job") return;
        const message = formatCiFailureForAgent({
          jobName: selected.job.name,
          runName: selected.run.name,
          jobId: selected.job.id,
          failedStepName: failureContext?.failedStepName,
          errorExcerpt: failureContext?.errorExcerpt ?? "",
        });
        onSendTextToTerminal(message, terminalId);
      }}
      onOpenFind={() => setFindRequest((value) => value + 1)}
      onToggleWrap={() =>
        updatePreferences({ ciLogWrap: !preferences.ciLogWrap })
      }
      onOpenBrowser={
        selected.kind === "job" && selected.job.url
          ? () => openUrl(selected.job.url)
          : undefined
      }
    />
  );
  const detail = ci && selected && status && (
    <div
      className="@container/ci flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-iori-part="ci-detail"
      data-iori-ci-selected={
        selected.kind === "job" ? selected.job.id : selected.result.id
      }
    >
      {selected.kind === "job" && ci.logs ? (
        logNotice ? (
          <>
            {detailHeader}
            <ForgeNotice>
              <p>{logNotice}</p>
            </ForgeNotice>
          </>
        ) : (
          <CiLog
            header={detailHeader}
            hostKey={hostKey}
            root={root}
            job={selected.job}
            wrap={preferences.ciLogWrap}
            refresh={logRefresh}
            hideFailure={Boolean(failed || actionFailed)}
            stepsOpen={view.stepsOpen !== false}
            onStepsOpen={(stepsOpen) => update({ stepsOpen })}
            stepsHeight={view.stepsHeight}
            onStepsHeight={(stepsHeight) => update({ stepsHeight })}
            locale={locale}
            recovery={{ onOpenIntegrations, onOpenWorkspaceSettings }}
            findRequest={findRequest}
            onOpenFile={onOpenFile ? openLogFile : undefined}
            onFailureContext={setFailureContext}
          />
        )
      ) : (
        <>
          {detailHeader}
          <ForgeNotice data-iori-state="ci-browser-only">
            <Button
              variant="outline"
              data-iori-action="ci-detail-open-browser"
              onClick={() =>
                openUrl(
                  (selected.kind === "job"
                    ? selected.job.url
                    : selected.result.url) ?? ci.commit?.url,
                )
              }
            >
              <ExternalLink />
              {t("Open in browser")}
            </Button>
          </ForgeNotice>
        </>
      )}
    </div>
  );

  const onNarrow = useCallback((value: boolean) => setNarrow(value), []);
  const empty =
    ci && !ci.commit ? (
      <ForgeNotice data-iori-state="ci-no-target">
        <p>
          {t(
            "This branch has no push destination. Push it to see its commit's CI.",
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          data-iori-action="ci-empty-open-pr"
          onClick={() => update({ section: "pr" })}
        >
          {t("Open PR")}
        </Button>
      </ForgeNotice>
    ) : ci && ci.runs.length === 0 && ci.results.length === 0 ? (
      <ForgeNotice data-iori-state="ci-none">
        <p>{t("There is no CI for this commit.")}</p>
      </ForgeNotice>
    ) : undefined;
  return (
    <div
      className={cn(
        "@container h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-sm",
        visible ? "flex" : "hidden",
      )}
      data-iori-view="ci"
      data-iori-ci-path={root}
      data-iori-ci-section={activeSection}
      data-iori-state={
        activeSection === "pr"
          ? prView
            ? "loaded"
            : prError
              ? "failed"
              : "reading"
          : ci
            ? "loaded"
            : failed
              ? "failed"
              : "reading"
      }
      hidden={!visible}
    >
      {!showsDetail && head}
      {activeSection === "pr" ? (
        <PrPane
          hostKey={hostKey}
          root={root}
          onLaunchCli={onLaunchCli}
          locale={locale}
          prView={prView}
          createdResult={createdPr}
          loading={prLoading}
          error={prError}
          ciSummary={ciSummary}
          onOpenCi={() => update({ section: "ci" })}
          onReload={reread}
          onOpenIntegrations={onOpenIntegrations}
          onOpenWorkspaceSettings={onOpenWorkspaceSettings}
          onOpenInBrowser={(url) => openUrl(url)}
          onOpenChangedFile={
            onOpenDiff
              ? (path, baseBranch) => onOpenDiff(path, baseBranch)
              : undefined
          }
          agentTargets={agentTargets}
          onSendTextToTerminal={onSendTextToTerminal}
          onCreatePr={createPr}
        />
      ) : (
        <>
          {failure}
          {empty ??
            (ci ? (
              <SplitPane
                list={list}
                detailOpen={view.detailOpen}
                listOpen={view.listOpen}
                onNarrow={onNarrow}
                locale={locale}
                ratio={view.ratio ?? LIST_RATIO}
                minListWidth={LIST_MIN_WIDTH}
                onRatio={changeRatio}
              >
                {detail}
              </SplitPane>
            ) : !failed ? (
              <AsyncState
                mode="loading"
                compact
                t={t}
                emptyTitle=""
                errorTitle=""
                className="border-t-0"
              >
                {null}
              </AsyncState>
            ) : null)}
        </>
      )}
      <CiCancelDialog
        runName={cancelTarget?.runName}
        locale={locale}
        busy={actionBusy?.kind === "cancel"}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(undefined);
        }}
        onConfirm={async () => {
          if (cancelTarget) await cancelWorkflow(cancelTarget.runId);
        }}
      />
    </div>
  );
}
