import { NavListItem } from "../components/NavList.tsx";
import { formatRelativeTime, translator } from "../i18n.ts";
import { useNarrowBack } from "../reading/useNarrowBack.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ChevronDown,
  ChevronLeft,
  CircleCheck,
  CircleDot,
  ExternalLink,
  MessageSquare,
  RotateCw,
  Tag,
} from "lucide-react";
import type {
  ForgeIssue,
  ForgeIssueLabel,
  ForgeIssueRepository,
  ForgeIssueState,
  ForgeIssueSummary,
} from "@iori/protocol";
import { AsyncState } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "../components/ui/toggle-group.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { SplitPane } from "../reading/SplitPane.tsx";
import { useSavedViewState } from "../reading/savedViewState.ts";
import { ReadConnectionLost, isAbort } from "../reading/transport.ts";
import { formatDate } from "../reading/format.ts";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import { Input } from "../components/ui/input.tsx";
import type { OpenFile } from "../workspace-panel.tsx";
import { requestIssues } from "./issue-requests.ts";
import {
  loadIssueMarkdown,
  useLazySurface,
} from "../files/use-lazy-surface.tsx";
import { IssuesFailure, issuesUnavailable } from "./IssuesFailure.tsx";
import { ForgeAction, ForgeNotice } from "../forge/ForgeFailure.tsx";
import { cn } from "../lib/utils.ts";
import { useForgeTokenChange } from "../forge/forge-token-changes.ts";

export type IssuesViewState = {
  state: ForgeIssueState;
  labels: string[];
  selected?: number;
  /** On a narrow screen, whether the Issue replaces the list. */
  detailOpen: boolean;
  /** The list's share of the width, in percent. */
  ratio?: number;
};

// The list shows titles and labels, so it starts wider than Files' and Git's.
const LIST_RATIO = 38;
const LIST_MIN_WIDTH = 320;

// A saved state is read leniently; the shape is iori's own.
function readViewState(value: unknown): IssuesViewState {
  const saved: Partial<IssuesViewState> =
    value && typeof value === "object" ? { ...value } : {};
  return {
    state: saved.state === "closed" ? "closed" : "open",
    labels: Array.isArray(saved.labels)
      ? saved.labels.filter((label) => typeof label === "string")
      : [],
    ...(typeof saved.selected === "number" ? { selected: saved.selected } : {}),
    detailOpen: saved.detailOpen === true,
    ...(typeof saved.ratio === "number" ? { ratio: saved.ratio } : {}),
  };
}

type Listing = {
  /** The state and labels these Issues were read with. */
  filter: string;
  url: string;
  enabled: boolean;
  issues: ForgeIssueSummary[];
  pages: number;
  hasMore: boolean;
};
type ListRead = "reset" | "refresh" | "more";

function LabelChip({ label }: { label: ForgeIssueLabel }) {
  return (
    <span
      className="inline-flex h-5 max-w-full items-center gap-1.5 truncate rounded-sm border border-border bg-background px-2 text-2xs font-medium text-foreground"
      data-iori-label={label.name}
    >
      <span
        aria-hidden="true"
        className="size-2 shrink-0 rounded-full bg-muted-foreground ring-1 ring-foreground/35"
        style={label.color ? { backgroundColor: label.color } : undefined}
      />
      <span className="truncate">{label.name}</span>
    </span>
  );
}

function StateIcon({ state }: { state: ForgeIssueState }) {
  return state === "open" ? (
    <CircleDot
      size={15}
      className="mt-0.5 shrink-0 text-status-running-text"
      aria-label="Open"
    />
  ) : (
    <CircleCheck
      size={15}
      className="mt-0.5 shrink-0 text-status-complete"
      aria-label="Closed"
    />
  );
}

/** A repository's Issues: the list beside the chosen Issue, or one at a time. */
export function IssuesPane(props: {
  hostKey: string;
  /** A folder of the repository; every worktree shows the same Issues. */
  path: string;
  locale: string;
  visible: boolean;
  viewState?: unknown;
  onViewState?: (state: IssuesViewState) => void;
  onBackHandler?: (handler: (() => boolean) | undefined) => void;
  /** Recovery from a failed read: the Host's Integrations settings. */
  onOpenIntegrations?: () => void;
  /** Recovery from a failed read: the workspace's Git settings. */
  onOpenWorkspaceSettings?: () => void;
  onOpenFile?: (file: OpenFile) => void;
  /** Opens the repository's worktree screen filled in for the Issue. */
  onStartIssue?: (issue: { number: number; title: string }) => void;
}) {
  return (
    <IssuesView key={JSON.stringify([props.hostKey, props.path])} {...props} />
  );
}

function IssuesView({
  hostKey,
  path,
  locale,
  visible,
  viewState,
  onViewState,
  onBackHandler,
  onOpenIntegrations,
  onOpenWorkspaceSettings,
  onStartIssue,
  onOpenFile,
}: Parameters<typeof IssuesPane>[0]) {
  const t = translator(locale);
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const [view, setView] = useState(() => readViewState(viewState));
  const update = (value: Partial<IssuesViewState>) =>
    setView((current) => ({ ...current, ...value }));
  const changeRatio = useSavedViewState(view, onViewState);
  const [narrow, setNarrow] = useState(false);
  const connected = useSyncExternalStore(connection.subscribe, () =>
    connection.getSnapshot().connectedHosts.includes(hostKey),
  );
  // Issues are read when shown, again when shown after being hidden, and
  // after the Host connection returns.
  const active = visible && connected;

  const [repository, setRepository] = useState<ForgeIssueRepository>();
  const [listing, setListing] = useState<Listing>();
  const [listFailure, setListFailure] = useState<{
    error: unknown;
    read: ListRead;
  }>();
  const [listBusy, setListBusy] = useState<ListRead>();
  const listingRef = useRef(listing);
  listingRef.current = listing;
  const running = useRef<AbortController | undefined>(undefined);
  const filter = JSON.stringify([view.state, [...view.labels].sort()]);
  const readList = useCallback(
    async (read: ListRead) => {
      const shown =
        listingRef.current?.filter === filter ? listingRef.current : undefined;
      if (read === "more" && (running.current || !shown?.hasMore)) return;
      running.current?.abort();
      const controller = new AbortController();
      running.current = controller;
      setListBusy(read);
      if (!shown) setListFailure(undefined);
      const [state, labels] = JSON.parse(filter) as [ForgeIssueState, string[]];
      // A refresh reads again the pages already shown, so the place stays.
      const first = read === "more" && shown ? shown.pages + 1 : 1;
      const last = read === "refresh" && shown ? shown.pages : first;
      try {
        let issues = read === "more" && shown ? shown.issues : [];
        let next: Listing | undefined;
        for (let page = first; page <= last; page++) {
          const result = await requestIssues(
            hostKey,
            "forge.issues.list",
            { path, state, labels, page },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          // An Issue opened meanwhile moves the rest down a page.
          const seen = new Set(issues.map((issue) => issue.number));
          issues = [
            ...issues,
            ...result.issues.filter((issue) => !seen.has(issue.number)),
          ];
          setRepository(result.repository);
          next = {
            filter,
            url: result.url,
            enabled: result.enabled,
            issues,
            pages: page,
            hasMore: result.hasMore,
          };
          if (!result.hasMore) break;
        }
        if (next) setListing(next);
        setListFailure(undefined);
      } catch (error) {
        if (controller.signal.aborted || isAbort(error)) return;
        // Without the Host the list stays as it is until it reconnects.
        if (!(error instanceof ReadConnectionLost))
          setListFailure({ error, read });
      } finally {
        if (running.current === controller) {
          running.current = undefined;
          setListBusy(undefined);
        }
      }
    },
    [hostKey, path, filter],
  );
  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => {
    if (!active) return;
    void readList(listingRef.current?.filter === filter ? "refresh" : "reset");
  }, [active, filter, readList]);

  const [labels, setLabels] = useState<ForgeIssueLabel[]>([]);
  const [labelsLoaded, setLabelsLoaded] = useState(false);
  const [labelsLoading, setLabelsLoading] = useState(false);
  const [labelsFailure, setLabelsFailure] = useState<{ error: unknown }>();
  const [labelsRetry, setLabelsRetry] = useState(0);
  const [labelsMenuOpen, setLabelsMenuOpen] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    // The repository is named even when its Issues cannot be read.
    requestIssues(
      hostKey,
      "forge.issues.repository",
      { path },
      controller.signal,
    )
      .then((result) => {
        if (result.repository) setRepository(result.repository);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [active, hostKey, path, reload]);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setLabelsLoading(true);
    setLabelsFailure(undefined);
    requestIssues(hostKey, "forge.issues.labels", { path }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setLabels(result.labels);
        setLabelsLoaded(true);
        setLabelsFailure(undefined);
      })
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbort(error) ||
          error instanceof ReadConnectionLost
        )
          return;
        setLabelsFailure({ error });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLabelsLoading(false);
      });
    return () => controller.abort();
  }, [active, hostKey, path, reload, labelsRetry]);

  const [detail, setDetail] = useState<{
    number: number;
    issue?: ForgeIssue;
    /** The repository reads, but the Issue was removed or moved. */
    gone?: boolean;
    failure?: unknown;
  }>();
  const [detailRetry, setDetailRetry] = useState(0);
  const selected = view.selected;
  useEffect(() => {
    if (selected === undefined || !active) return;
    const controller = new AbortController();
    // The same Issue stays on screen while it is read again.
    setDetail((current) =>
      current?.number === selected
        ? { ...current, failure: undefined }
        : { number: selected },
    );
    requestIssues(
      hostKey,
      "forge.issues.show",
      { path, number: selected },
      controller.signal,
    )
      .then((result) =>
        setDetail({
          number: selected,
          issue: result.issue,
          gone: !result.issue,
        }),
      )
      .catch((error: unknown) => {
        if (
          controller.signal.aborted ||
          isAbort(error) ||
          error instanceof ReadConnectionLost
        )
          return;
        setDetail((current) =>
          current?.number === selected
            ? { ...current, failure: error }
            : current,
        );
      });
    return () => controller.abort();
  }, [selected, active, hostKey, path, reload, detailRetry]);

  const shown = listing?.filter === filter ? listing : undefined;
  const rows = shown?.issues.filter(
    (issue) =>
      !term ||
      String(issue.number) === term.replace(/^#/u, "") ||
      issue.title.toLowerCase().includes(term),
  );
  const empty = shown && (!shown.enabled || (!rows?.length && !shown.hasMore));
  const detailOpen = view.detailOpen && selected !== undefined;

  // On a narrow screen, going back leaves the Issue for the list.
  const showsDetail = narrow && detailOpen;
  useNarrowBack(onBackHandler, showsDetail, () => {
    setView((current) => ({ ...current, detailOpen: false }));
    return true;
  });

  // The list reads the next page before its end comes into view. A hidden
  // list keeps its place: the WebView restores it when shown again.
  const scroller = useRef<HTMLDivElement>(null);
  const loadMore = useCallback(() => {
    const box = scroller.current;
    if (
      active &&
      !term &&
      !listFailure &&
      box &&
      box.clientHeight > 0 &&
      box.scrollTop + box.clientHeight * 2 >= box.scrollHeight
    )
      void readList("more");
  }, [active, term, listFailure, readList]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const observer = new ResizeObserver(() => loadMore());
    observer.observe(box);
    return () => observer.disconnect();
  }, [loadMore]);
  const search = useRef<
    { filter: string; term: string; lastPage: number } | undefined
  >(undefined);
  useEffect(() => {
    if (!term) {
      search.current = undefined;
      loadMore();
      return;
    }
    if (!active || listFailure || !shown?.hasMore) return;
    if (search.current?.term !== term || search.current.filter !== filter)
      search.current = { term, filter, lastPage: shown.pages + 3 };
    if (shown.pages < search.current.lastPage) void readList("more");
  }, [active, filter, loadMore, term, shown, listFailure, readList]);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [filter]);
  const detailBox = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (detailBox.current) detailBox.current.scrollTop = 0;
  }, [selected]);

  const now = Date.now();
  const menuLabels = [
    ...labels,
    // A chosen label the Forge no longer lists can still be cleared.
    ...view.labels
      .filter((name) => !labels.some((label) => label.name === name))
      .map((name) => ({ name })),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const chosen = [...view.labels].sort((a, b) => a.localeCompare(b));
  // Without a list read, the repository's own Issues page still opens.
  const browserUrl = shown?.url ?? repository?.url;
  const reloadAll = () => {
    void readList(shown ? "refresh" : "reset");
    setReload((value) => value + 1);
  };
  // A token registered, replaced or removed may let a failed read work now.
  useForgeTokenChange(
    hostKey,
    active &&
      (Boolean(listFailure) ||
        Boolean(labelsFailure) ||
        detail?.failure !== undefined),
    reloadAll,
  );
  // A failed reload keeps the Issues already listed; otherwise it says why
  // where the list would be, without the empty list's sentence.
  const kept = Boolean(shown?.issues.length);
  const unavailable = !kept && issuesUnavailable(listFailure?.error);
  const failure = listFailure && (
    <IssuesFailure
      subject="list"
      form={kept ? "line" : "notice"}
      className={kept ? "mx-3 my-2" : undefined}
      error={listFailure.error}
      locale={locale}
      recovery={{
        onRetry: () =>
          void readList(
            listFailure.read === "more" ? "more" : shown ? "refresh" : "reset",
          ),
        onOpenIntegrations,
        onOpenWorkspaceSettings,
      }}
    />
  );

  const head = (
    <div
      className="sticky top-0 z-(--z-sticky) flex shrink-0 flex-col gap-2 border-b border-border bg-background px-3 py-2.5 [@media(max-height:500px)]:static"
      data-iori-part="issues-head"
    >
      <div className="flex min-h-7 min-w-0 items-center gap-2 font-semibold">
        <span
          className="min-w-0 truncate text-foreground"
          title={
            repository ? `${repository.owner}/${repository.repo}` : undefined
          }
          data-iori-part="issues-repository"
        >
          {repository && `${repository.owner}/${repository.repo}`}
        </span>
        {repository && (
          <span className="shrink-0 text-xs font-normal text-muted-foreground">
            {repository.forge.label}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Reload")}
            title={t("Reload")}
            pending={listBusy === "reset" || listBusy === "refresh"}
            data-iori-action="issues-reload"
            onClick={reloadAll}
          >
            <RotateCw />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Open in browser")}
            title={t("Open in browser")}
            disabled={!browserUrl}
            data-iori-action="issues-open-browser"
            onClick={() => browserUrl && void native.openUrl(browserUrl)}
          >
            <ExternalLink />
          </Button>
        </span>
      </div>
      {!unavailable && shown?.enabled !== false && (
        <div className="button-target-group flex min-w-0 flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            value={view.state}
            onValueChange={(value) =>
              value &&
              update({
                state: value as ForgeIssueState,
                selected: undefined,
                detailOpen: false,
              })
            }
            aria-label={t("Issue state")}
          >
            <ToggleGroupItem value="open" data-iori-action="issues-open">
              Open
            </ToggleGroupItem>
            <ToggleGroupItem value="closed" data-iori-action="issues-closed">
              Closed
            </ToggleGroupItem>
          </ToggleGroup>
          <DropdownMenu open={labelsMenuOpen} onOpenChange={setLabelsMenuOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant={chosen.length ? "secondary" : "outline"}
                className="max-w-full"
                data-filtered={chosen.length > 0}
                data-iori-action="issues-labels"
                title={chosen.join(", ") || undefined}
              >
                <Tag />
                <span className="min-w-0 truncate">
                  {chosen.length ? chosen.join(", ") : t("Labels")}
                </span>
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="min-w-56 max-h-[min(26rem,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto"
            >
              {labelsFailure && (
                <IssuesFailure
                  subject="labels"
                  form="line"
                  error={labelsFailure.error}
                  locale={locale}
                  recovery={{
                    onRetry: () => setLabelsRetry((value) => value + 1),
                    onOpenIntegrations,
                    onOpenWorkspaceSettings,
                  }}
                />
              )}
              {!labelsFailure && !labelsLoaded && menuLabels.length === 0 && (
                <div
                  role="status"
                  data-iori-state="issues-labels-loading"
                  className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground"
                >
                  <Spinner className="size-3.5" aria-hidden="true" />
                  <span>{t("Loading")}</span>
                </div>
              )}
              {!labelsFailure && labelsLoaded && menuLabels.length === 0 && (
                <p className="m-0 px-2 py-1.5 text-xs text-muted-foreground">
                  {t("There are no labels.")}
                </p>
              )}
              {menuLabels.map((label) => (
                <DropdownMenuCheckboxItem
                  key={label.name}
                  checked={view.labels.includes(label.name)}
                  className="mobile:min-h-10 [@media(pointer:coarse)]:min-h-10"
                  data-iori-action="issues-label"
                  data-iori-label={label.name}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) =>
                    update({
                      labels: checked
                        ? [...view.labels, label.name]
                        : view.labels.filter((name) => name !== label.name),
                    })
                  }
                >
                  <LabelChip label={label} />
                </DropdownMenuCheckboxItem>
              ))}
              {!labelsFailure &&
                !labelsLoaded &&
                labelsLoading &&
                menuLabels.length > 0 && (
                  <div
                    role="status"
                    data-iori-state="issues-labels-loading"
                    className="flex items-center gap-2 border-t border-border-subtle px-2 py-2 text-xs text-muted-foreground"
                  >
                    <Spinner className="size-3.5" aria-hidden="true" />
                    <span>{t("Loading")}</span>
                  </div>
                )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              update({ selected: undefined, detailOpen: false });
            }}
            aria-label={t("Search by title or number")}
            placeholder={t("Search by title or number")}
            className="min-w-0 flex-auto basis-full"
          />
        </div>
      )}
    </div>
  );

  const list = (
    <div
      ref={scroller}
      className="flex min-h-0 flex-1 flex-col overflow-auto bg-background pb-3"
      data-iori-scroll="issues-list"
      onScroll={loadMore}
    >
      {head}
      {failure}
      {listFailure && !kept ? null : !shown && !rows?.length ? (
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
      ) : shown && !shown.enabled ? (
        <ForgeNotice data-iori-state="issues-disabled">
          <p>{t("This repository does not use Issues.")}</p>
        </ForgeNotice>
      ) : empty ? (
        <ForgeNotice data-iori-state="issues-empty">
          <p>
            {t(
              term
                ? "No matches"
                : view.labels.length > 0
                  ? view.state === "open"
                    ? "No open Issues match the selected labels."
                    : "No closed Issues match the selected labels."
                  : view.state === "open"
                    ? "There are no open Issues."
                    : "There are no closed Issues.",
            )}
          </p>
          {view.labels.length > 0 && (
            <ForgeAction
              data-iori-action="issues-clear-labels"
              onClick={() => update({ labels: [] })}
            >
              {t("Clear label filters")}
            </ForgeAction>
          )}
        </ForgeNotice>
      ) : (
        <div
          data-iori-part="issues-rows"
          inert={!shown}
          aria-busy={!shown}
          aria-hidden={!shown}
          className="divide-y divide-border-subtle border-b border-border-subtle aria-busy:opacity-50 [&>button]:rounded-none"
        >
          {rows?.map((issue) => (
            <NavListItem
              multiline
              chevron={narrow}
              type="button"
              key={issue.number}
              active={!narrow && issue.number === selected}
              aria-current={issue.number === selected || undefined}
              data-iori-issue={issue.number}
              onClick={() =>
                update({ selected: issue.number, detailOpen: true })
              }
            >
              <StateIcon state={issue.state} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="leading-snug font-medium wrap-anywhere">
                  {issue.title}
                </span>
                <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  #{issue.number}
                  {issue.author && ` · ${issue.author}`} ·{" "}
                  {t("updated {value1}").replace("{value1}", () =>
                    String(formatRelativeTime(issue.updatedAt, now, locale)),
                  )}
                  {issue.comments > 0 && (
                    <span
                      className="ml-1.5 inline-flex items-center gap-1"
                      title={t(
                        issue.comments === 1
                          ? "{value1} comment"
                          : "{value1} comments",
                      ).replace("{value1}", () => String(issue.comments))}
                    >
                      <MessageSquare size={12} aria-hidden="true" />
                      {issue.comments}
                    </span>
                  )}
                </span>
                {issue.labels.length > 0 && (
                  <span className="flex min-w-0 flex-wrap gap-x-1.5 gap-y-1">
                    {issue.labels.map((label) => (
                      <LabelChip key={label.name} label={label} />
                    ))}
                  </span>
                )}
              </span>
            </NavListItem>
          ))}
        </div>
      )}
      {term && shown?.hasMore && !listFailure && (
        <ForgeAction
          className="mx-2 mt-2 shrink-0"
          disabled={!active}
          pending={!!listBusy}
          onClick={() => void readList("more")}
        >
          {t("Load more")}
        </ForgeAction>
      )}
    </div>
  );

  const currentDetail =
    selected !== undefined && detail?.number === selected ? detail : undefined;
  const issue = currentDetail?.issue;
  const { Surface: IssueMarkdown, fallback: markdownFallback } = useLazySurface(
    loadIssueMarkdown,
    Boolean(issue?.body?.trim() || issue?.thread.length),
    t,
  );
  const detailFailure = currentDetail?.failure;
  const detailGone = Boolean(currentDetail?.gone);
  const summary =
    issue ?? shown?.issues.find((item) => item.number === selected);
  const author = summary?.author;
  const createdDate = summary && formatDate(summary.createdAt, locale);
  const [beforeAuthor, afterAuthor] = t("{author} opened on {date}")
    .replace("{date}", () => createdDate ?? "")
    .split("{author}");
  const detailView = (
    <section
      ref={detailBox}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto bg-background"
      data-iori-part="issue-detail"
      data-iori-issue-detail={selected}
    >
      {narrow && selected !== undefined && (
        <div className="sticky top-0 z-(--z-sticky) flex h-9 shrink-0 items-center gap-1 border-b border-border bg-background px-1.5 mobile:min-h-11 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:px-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Back to Issues")}
            title={t("Back to Issues")}
            data-iori-action="issues-back"
            onClick={() => update({ detailOpen: false })}
          >
            <ChevronLeft />
          </Button>
        </div>
      )}
      {selected === undefined ? (
        !unavailable && (
          <ForgeNotice>
            <p>{t("Select an Issue to read it")}</p>
          </ForgeNotice>
        )
      ) : (
        <div
          className={cn(
            "w-full max-w-240",
            narrow ? "px-4 pt-2 pb-10" : "px-8 pt-6 pb-12",
          )}
        >
          {/* The title, the facts and the actions each take their own line at every
              width, so the title never gives up room to the buttons (forge.md). */}
          <header className="mb-6 flex min-w-0 flex-col gap-2.5 border-b border-border pb-5">
            <h1 className="m-0 min-w-0 font-heading text-lg font-semibold tracking-tight text-foreground wrap-anywhere">
              {summary ? (
                <>
                  {summary.title}{" "}
                  <span className="font-normal text-muted-foreground">
                    #{summary.number}
                  </span>
                </>
              ) : (
                <span className="font-normal text-muted-foreground">
                  #{selected}
                </span>
              )}
            </h1>
            {summary && (
              <div className="flex items-start gap-2 text-xs leading-6 text-muted-foreground">
                <span
                  className={cn(
                    "inline-flex h-6 shrink-0 items-center gap-1 rounded-sm border px-2 font-medium",
                    summary.state === "open"
                      ? "border-status-running-border bg-status-running-bg text-status-running-text"
                      : "border-border-subtle bg-muted text-foreground",
                  )}
                >
                  {summary.state === "open" ? (
                    <CircleDot size={13} aria-hidden="true" />
                  ) : (
                    <CircleCheck
                      size={13}
                      className="text-status-complete"
                      aria-hidden="true"
                    />
                  )}
                  {summary.state === "open" ? "Open" : "Closed"}
                </span>
                <span className="min-w-0">
                  {author ? (
                    <>
                      {beforeAuthor}
                      <span className="whitespace-normal wrap-anywhere">
                        {author}
                      </span>
                      <span className="whitespace-nowrap">{afterAuthor}</span>
                    </>
                  ) : (
                    <span className="whitespace-nowrap">
                      {t("Opened on {value1}").replace(
                        "{value1}",
                        () => createdDate ?? "",
                      )}
                    </span>
                  )}
                  {" · "}
                  <span className="whitespace-nowrap">
                    {t(
                      summary.comments === 1
                        ? "{value1} comment"
                        : "{value1} comments",
                    ).replace("{value1}", () => String(summary.comments))}
                  </span>
                </span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {onStartIssue && (
                <Button
                  size="default"
                  disabled={!summary || detailGone}
                  data-iori-action="issue-start"
                  onClick={() =>
                    summary &&
                    onStartIssue({
                      number: summary.number,
                      title: summary.title,
                    })
                  }
                >
                  {t("Start with this Issue")}
                </Button>
              )}
              <Button
                variant="outline"
                size="default"
                disabled={!summary}
                data-iori-action="issue-open-browser"
                onClick={() => summary && void native.openUrl(summary.url)}
              >
                <ExternalLink />
                {t("Open in browser")}
              </Button>
            </div>
          </header>
          {summary &&
            (summary.labels.length > 0 || Boolean(issue?.assignees.length)) && (
              <dl className="mb-5 flex flex-col gap-2 border-b border-border-subtle pb-4 text-xs">
                {summary.labels.length > 0 && (
                  <div className="flex min-w-0 items-baseline gap-3">
                    <dt className="w-[5em] shrink-0 text-muted-foreground">
                      {t("Labels")}
                    </dt>
                    <dd className="m-0 flex min-w-0 flex-wrap gap-x-1.5 gap-y-1">
                      {summary.labels.map((label) => (
                        <LabelChip key={label.name} label={label} />
                      ))}
                    </dd>
                  </div>
                )}
                {issue && issue.assignees.length > 0 && (
                  <div className="flex min-w-0 items-baseline gap-3">
                    <dt className="w-[5em] shrink-0 text-muted-foreground">
                      {t("Assignees")}
                    </dt>
                    <dd className="m-0 min-w-0 text-foreground wrap-anywhere">
                      {issue.assignees.join(", ")}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          {detailFailure !== undefined && (
            <IssuesFailure
              subject="issue"
              form={issue ? "line" : "notice"}
              className={issue ? "mb-4" : "mx-0 my-0"}
              error={detailFailure}
              locale={locale}
              recovery={{
                onRetry: () => setDetailRetry((value) => value + 1),
                onOpenIntegrations,
                onOpenWorkspaceSettings,
              }}
            />
          )}
          {detailGone && (
            <ForgeNotice data-iori-state="issue-gone">
              <p>{t("This Issue was not found.")}</p>
            </ForgeNotice>
          )}
          {!issue && detailFailure === undefined && !detailGone && (
            <AsyncState
              mode="loading"
              compact
              t={t}
              emptyTitle=""
              errorTitle=""
              className="border-t-0 px-0"
            >
              {null}
            </AsyncState>
          )}
          {issue && (
            <div
              className="flex flex-col divide-y divide-border"
              data-iori-part="issue-posts"
            >
              {!issue.body?.trim() && issue.thread.length === 0 && (
                <ForgeNotice>
                  <p>{t("No description or comments.")}</p>
                </ForgeNotice>
              )}
              {markdownFallback}
              {IssueMarkdown && issue.body?.trim() && (
                <article
                  className="min-w-0 py-4 first:pt-0"
                  data-iori-part="issue-body"
                >
                  <header className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                    <b className="font-semibold text-foreground">
                      {issue.author}
                    </b>
                    <span className="text-muted-foreground">
                      {formatDate(issue.createdAt, locale)}
                    </span>
                  </header>
                  <IssueMarkdown
                    root={path}
                    onOpenFile={onOpenFile}
                    text={issue.body}
                    base={issue.url}
                    locale={locale}
                  />
                </article>
              )}
              {IssueMarkdown &&
                issue.thread.map((comment) => (
                  <article
                    key={comment.id}
                    className="min-w-0 py-4 first:pt-0"
                    data-iori-part="issue-comment"
                  >
                    <header className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                      <b className="font-semibold text-foreground">
                        {comment.author}
                      </b>
                      <span className="text-muted-foreground">
                        {formatDate(comment.createdAt, locale)}
                      </span>
                    </header>
                    <IssueMarkdown
                      root={path}
                      onOpenFile={onOpenFile}
                      text={comment.body}
                      base={issue.url}
                      locale={locale}
                    />
                  </article>
                ))}
            </div>
          )}
        </div>
      )}
    </section>
  );

  const onNarrow = useCallback((value: boolean) => setNarrow(value), []);
  return (
    <div
      className={cn(
        "h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-sm",
        visible ? "flex" : "hidden",
      )}
      data-iori-view="issues"
      hidden={!visible}
    >
      <SplitPane
        list={list}
        detailOpen={detailOpen}
        listOpen
        onNarrow={onNarrow}
        locale={locale}
        ratio={view.ratio ?? LIST_RATIO}
        minListWidth={LIST_MIN_WIDTH}
        onRatio={changeRatio}
      >
        {detailView}
      </SplitPane>
    </div>
  );
}
