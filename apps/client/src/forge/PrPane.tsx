import { connection } from "../connection.ts";
import { requestIssues } from "../issues/issue-requests.ts";
import { ItemButton } from "../components/ui/item-button.tsx";
import { translator } from "../i18n.ts";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  useLayoutEffect,
  useRef,
  type FormEvent,
} from "react";
import {
  AlertCircle,
  Check,
  ExternalLink,
  FileDiff,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  MessageSquare,
} from "lucide-react";
import type {
  ForgeCiState,
  ForgePrComment,
  ForgePrDetail,
  ForgePrFile,
  ForgePrReviewState,
  ForgePrState,
  ForgePrView,
  ForgeReadFailure,
} from "@iori/protocol";
import { AsyncState } from "../components/AsyncState.tsx";
import { Badge } from "../components/ui/badge.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  CollapsibleChevron,
} from "../components/ui/collapsible.tsx";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../components/ui/tabs.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { ChangeIcon, kindName } from "../git/changes.tsx";
import {
  loadIssueMarkdown,
  useLazySurface,
} from "../files/use-lazy-surface.tsx";
import { cn } from "../lib/utils.ts";
import { formatDate } from "../reading/format.ts";
import { AgentTargetPicker, type AgentTarget } from "./AgentTargetPicker.tsx";
import { CiStateIcon } from "./CiStateIcon.tsx";
import { ForgeFailure, ForgeNotice } from "./ForgeFailure.tsx";
import { formatPrCommentsForAgent } from "./pr-agent.ts";

export type PrState = ForgePrState;
export type PrReviewState = ForgePrReviewState;
export type PrFile = ForgePrFile;
export type PrComment = ForgePrComment;
export type PrDetail = ForgePrDetail;
export type PrView = ForgePrView;
export type PrCiSummary = { state: ForgeCiState; label: string };

export type PrPaneProps = {
  hostKey: string;
  root: string;
  onLaunchCli?: () => void;
  locale: string;
  prView?: PrView;
  createdResult?: { url: string; created: boolean };
  loading: boolean;
  error?: { forge?: ForgeReadFailure; message?: string };
  ciSummary?: PrCiSummary;
  onOpenCi?: () => void;
  onReload: () => void;
  onOpenIntegrations?: () => void;
  onOpenWorkspaceSettings?: () => void;
  onOpenInBrowser: (url: string) => void;
  onOpenChangedFile?: (path: string, baseBranch: string) => void;
  agentTargets: AgentTarget[];
  onSendTextToTerminal?: (text: string, terminalId?: string) => boolean;
  onCreatePr: (input: {
    title: string;
    body: string;
    base?: string;
    draft: boolean;
    issue?: number;
  }) => Promise<
    | { ok: true; url: string; created?: boolean }
    | { ok: false; message?: string; forge?: ForgeReadFailure }
  >;
};

type CommentThread = {
  root: PrComment;
  replies: PrComment[];
};

function groupCommentThreads(
  comments: ReadonlyArray<PrComment>,
): CommentThread[] {
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  const rootIdOf = (comment: PrComment): string => {
    const seen = new Set<string>([comment.id]);
    let current = comment;
    while (current.inReplyToId) {
      const parent = byId.get(current.inReplyToId);
      if (!parent || seen.has(parent.id)) break;
      seen.add(parent.id);
      current = parent;
    }
    return current.id;
  };
  const threads = new Map<string, CommentThread>();
  const ordered: CommentThread[] = [];
  for (const comment of comments) {
    const rootId = rootIdOf(comment);
    if (rootId === comment.id) {
      const existing = threads.get(rootId);
      if (existing) {
        existing.root = comment;
      } else {
        const thread: CommentThread = { root: comment, replies: [] };
        threads.set(rootId, thread);
        ordered.push(thread);
      }
    } else {
      let thread = threads.get(rootId);
      if (!thread) {
        const rootComment = byId.get(rootId) ?? comment;
        thread = { root: rootComment, replies: [] };
        threads.set(rootId, thread);
        ordered.push(thread);
      }
      thread.replies.push(comment);
    }
  }
  return ordered;
}

const MAX_COMPACT_HUNK_LINES = 12;

function compactDiffHunk(raw: string): string {
  const lines = raw.replace(/\r\n/gu, "\n").replace(/\r/gu, "\n").split("\n");
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  const tail =
    lines.length > MAX_COMPACT_HUNK_LINES
      ? lines.slice(-MAX_COMPACT_HUNK_LINES)
      : lines;
  return tail.join("\n");
}

function PrStateBadge({ state }: { state: PrState }) {
  switch (state) {
    case "open":
      return (
        <Badge variant="running">
          <GitPullRequest aria-hidden="true" />
          Open
        </Badge>
      );
    case "draft":
      return (
        <Badge variant="neutral">
          <GitPullRequestDraft aria-hidden="true" />
          Draft
        </Badge>
      );
    case "merged":
      return (
        <Badge
          variant="secondary"
          className="border-primary/30 bg-primary/10 text-primary"
        >
          <GitMerge aria-hidden="true" />
          Merged
        </Badge>
      );
    case "closed":
      return (
        <Badge variant="failed">
          <GitPullRequestClosed aria-hidden="true" />
          Closed
        </Badge>
      );
  }
}

function ReviewStateBadge({ state }: { state: PrReviewState }) {
  switch (state) {
    case "approved":
      return (
        <Badge variant="running">
          <Check aria-hidden="true" />
          Approved
        </Badge>
      );
    case "changes_requested":
      return <Badge variant="failed">Changes requested</Badge>;
    case "commented":
      return <Badge variant="outline">Commented</Badge>;
    case "pending":
      return <Badge variant="waiting">Pending</Badge>;
  }
}

function LabelChip({ label }: { label: { name: string; color?: string } }) {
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

function PrDetailView({
  canReady,
  onReload,
  pr,
  ciSummary,
  onOpenCi,
  canCreateNew,
  onStartCreateNew,
  locale,
  onOpenInBrowser,
  onOpenChangedFile,
  agentTargets,
  onLaunchCli,
  hostKey,
  root,
  onSendTextToTerminal,
}: {
  pr: PrDetail;
  canReady?: boolean;
  onReload: () => void;
  hostKey: string;
  root: string;
  onLaunchCli?: () => void;
  ciSummary?: PrCiSummary;
  onOpenCi?: () => void;
  canCreateNew?: boolean;
  onStartCreateNew?: () => void;
  locale: string;
  onOpenInBrowser: (url: string) => void;
  onOpenChangedFile?: (path: string, baseBranch: string) => void;
  agentTargets: AgentTarget[];
  onSendTextToTerminal?: (text: string, terminalId?: string) => boolean;
}) {
  const t = translator(locale);
  const [makingReady, setMakingReady] = useState(false);
  const [readyFailed, setReadyFailed] = useState<"send" | "unsupported">();
  const ja = locale.startsWith("ja");
  const [section, setSection] = useState<"overview" | "files" | "comments">(
    "overview",
  );
  const currentUrl = useRef(pr.url);
  currentUrl.current = pr.url;
  useLayoutEffect(() => {
    setSection("overview");
    setMakingReady(false);
    setReadyFailed(undefined);
  }, [pr.url]);
  const { Surface: IssueMarkdown, fallback: markdownFallback } = useLazySurface(
    loadIssueMarkdown,
    (section === "overview" && Boolean(pr.body.trim())) ||
      (section === "comments" && pr.comments.length > 0),
    t,
  );

  const sendComments = (comments: PrComment[], terminalId?: string) => {
    if (!onSendTextToTerminal) return;
    const text = formatPrCommentsForAgent(pr, comments);
    onSendTextToTerminal(text, terminalId);
  };

  return (
    <div className="@container/pr min-w-0 [&_code]:[font-variant-ligatures:none]">
      <header className="flex flex-col gap-2.5 border-b border-border px-4 py-3 wrap-anywhere short-landscape:py-1">
        <div className="flex flex-wrap items-start justify-between gap-2 short-landscape:flex-nowrap short-landscape:items-center">
          <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1.5 short-landscape:flex-row short-landscape:items-center">
            <div className="flex flex-wrap items-center gap-2 short-landscape:shrink-0">
              <PrStateBadge state={pr.state} />
              <span className="font-mono text-xs text-muted-foreground">
                #{pr.number}
              </span>
              <span className="text-xs text-muted-foreground short-landscape:hidden">
                {pr.author} · {formatDate(pr.createdAt, locale)}
              </span>
            </div>
            <h2
              title={pr.title}
              className={cn(
                "m-0 text-base font-semibold leading-snug text-foreground wrap-anywhere",
                section !== "overview" && "short-landscape:truncate",
              )}
            >
              {pr.title}
            </h2>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-1.5">
            {pr.state === "draft" && (
              <>
                {canReady && (
                  <Button
                    pending={makingReady}
                    onClick={async () => {
                      const startUrl = pr.url;
                      setMakingReady(true);
                      try {
                        const response = await connection.requestHost(
                          hostKey,
                          "forge.pr.ready",
                          { path: root, number: pr.number, url: pr.url },
                        );
                        if (currentUrl.current !== startUrl) return;
                        if (response?.ok && response.result.ready) {
                          onReload();
                          setReadyFailed(undefined);
                        } else if (
                          response &&
                          !response.ok &&
                          response.error.code === "git_failed"
                        ) {
                          setReadyFailed("unsupported");
                          onReload();
                        } else
                          setReadyFailed(
                            !response ||
                              (!response.ok &&
                                (response.error.forge?.reason ===
                                  "unreachable" ||
                                  response.error.code === "internal_error"))
                              ? "send"
                              : "unsupported",
                          );
                      } catch {
                        if (currentUrl.current !== startUrl) return;
                        setReadyFailed("send");
                      } finally {
                        if (currentUrl.current === startUrl)
                          setMakingReady(false);
                      }
                    }}
                  >
                    {t("Ready for review")}
                  </Button>
                )}
                {(!canReady || readyFailed) && (
                  <span
                    role="alert"
                    className="text-xs text-status-failed-text"
                  >
                    {t(
                      canReady && readyFailed === "send"
                        ? "Could not send. Check the connection and try again."
                        : "This PR cannot be marked ready here. Open it in your browser.",
                    )}
                  </span>
                )}
              </>
            )}
            {canCreateNew && onStartCreateNew && (
              <Button
                type="button"
                variant="outline"
                className="short-landscape:min-w-11"
                data-iori-action="pr-open-create"
                title={t("Create new PR")}
                onClick={onStartCreateNew}
              >
                <GitPullRequest aria-hidden="true" />
                <span className="short-landscape:sr-only">
                  {t("Create new PR")}
                </span>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className="short-landscape:min-w-11"
              data-iori-action="pr-open-browser"
              title={t("Open in browser")}
              onClick={() => onOpenInBrowser(pr.url)}
            >
              <ExternalLink aria-hidden="true" />
              <span className="short-landscape:sr-only">
                {t("Open in browser")}
              </span>
            </Button>
          </div>
        </div>
      </header>

      <Tabs
        value={section}
        onValueChange={(value) => {
          if (
            value === "overview" ||
            value === "files" ||
            value === "comments"
          ) {
            setSection(value);
          }
        }}
        className="gap-0"
      >
        <div className="overflow-x-auto border-b border-border px-2 @sm/pr:px-4">
          <TabsList
            variant="line"
            className="w-max border-b-0 mobile:min-h-11 [@media(pointer:coarse)]:min-h-11 [&_button]:px-1.5 @sm/pr:[&_button]:px-2.5 [&_svg]:hidden @sm/pr:[&_svg]:block"
          >
            <TabsTrigger
              value="overview"
              className="mobile:min-h-11 pointer-coarse:min-h-11"
            >
              {t("Overview")}
            </TabsTrigger>
            <TabsTrigger
              value="files"
              className="mobile:min-h-11 pointer-coarse:min-h-11"
            >
              <FileDiff aria-hidden="true" />
              <span>{t("pr.Files")}</span>
              <Badge variant="secondary" className="h-4 px-1 text-2xs">
                {pr.files.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger
              value="comments"
              className="mobile:min-h-11 pointer-coarse:min-h-11"
            >
              <MessageSquare aria-hidden="true" />
              <span>{t("Comments")}</span>
              <Badge variant="secondary" className="h-4 px-1 text-2xs">
                {pr.comments.length}
              </Badge>
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent
          value="overview"
          className="px-4 py-3"
          data-iori-part="pr-body"
        >
          <div className="mb-3 flex flex-col gap-2 border-b border-border-subtle pb-3 wrap-anywhere">
            <span className="hidden text-xs text-muted-foreground short-landscape:block">
              {pr.author} · {formatDate(pr.createdAt, locale)}
            </span>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
              <code className="rounded-sm border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                {pr.baseBranch}
              </code>
              <span aria-hidden="true">←</span>
              <code className="rounded-sm border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                {pr.headBranch}
              </code>
            </div>

            {(pr.labels.length > 0 || pr.reviewers.length > 0) && (
              <dl className="m-0 flex flex-col gap-1.5 pt-1 text-xs">
                {pr.labels.length > 0 && (
                  <div className="flex min-w-0 items-baseline gap-3">
                    <dt className="w-[6em] shrink-0 text-muted-foreground">
                      {t("Labels")}
                    </dt>
                    <dd className="m-0 flex min-w-0 flex-wrap gap-1.5">
                      {pr.labels.map((label) => (
                        <LabelChip key={label.name} label={label} />
                      ))}
                    </dd>
                  </div>
                )}
                {pr.reviewers.length > 0 && (
                  <div className="flex min-w-0 items-baseline gap-3">
                    <dt className="w-[6em] shrink-0 text-muted-foreground">
                      {t("Reviewers")}
                    </dt>
                    <dd className="m-0 flex min-w-0 flex-wrap items-center gap-2">
                      {pr.reviewers.map((reviewer) => (
                        <span
                          key={reviewer.login}
                          className="inline-flex items-center gap-1.5 text-foreground"
                        >
                          <span className="wrap-anywhere">
                            {reviewer.login}
                          </span>
                          {reviewer.state && (
                            <ReviewStateBadge state={reviewer.state} />
                          )}
                        </span>
                      ))}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </div>
          {ciSummary && (
            <div
              data-iori-part="pr-ci-summary"
              className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3 text-xs"
            >
              <span className="flex items-center gap-2 font-medium text-foreground">
                <CiStateIcon state={ciSummary.state} size={14} />
                <span>{ciSummary.label}</span>
              </span>
              {onOpenCi && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-iori-action="pr-open-ci"
                  onClick={onOpenCi}
                >
                  {t("View CI")}
                </Button>
              )}
            </div>
          )}
          {!pr.body.trim() ? (
            <p className="m-0 text-xs text-muted-foreground">
              {t("No description provided.")}
            </p>
          ) : IssueMarkdown ? (
            <IssueMarkdown text={pr.body} base={pr.url} locale={locale} />
          ) : (
            markdownFallback
          )}
        </TabsContent>

        <TabsContent
          value="files"
          className="px-4 py-3"
          data-iori-part="pr-files"
        >
          {pr.files.length === 0 ? (
            <p className="m-0 text-xs text-muted-foreground">
              {t("No changed files.")}
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col divide-y divide-border-subtle p-0">
              {pr.files.map((file) => {
                const interactive = Boolean(onOpenChangedFile);
                return (
                  <li key={`${file.status}:${file.oldPath ?? ""}:${file.path}`}>
                    <ItemButton
                      kind="row"
                      data-iori-action="pr-file-open"
                      data-path={file.path}
                      disabled={!interactive}
                      onClick={() =>
                        onOpenChangedFile?.(file.path, pr.baseBranch)
                      }
                      className={cn(
                        "w-full items-center gap-2.5 px-3 py-1.5 text-xs",
                        interactive
                          ? "hover:bg-accent/50 focus-visible:bg-accent/50 mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
                          : "cursor-default",
                      )}
                    >
                      <ChangeIcon kind={file.status} ja={ja} />
                      <span className="sr-only">
                        {kindName(file.status, ja)}
                      </span>
                      <span className="min-w-0 flex-1 font-mono text-foreground wrap-anywhere">
                        {file.status === "renamed" && file.oldPath
                          ? `${file.oldPath} → ${file.path}`
                          : file.path}
                      </span>
                      {(file.additions !== undefined ||
                        file.deletions !== undefined) && (
                        <span className="flex shrink-0 items-center gap-1.5 font-mono text-2xs">
                          {file.additions !== undefined && (
                            <span className="text-diff-add-text">
                              +{file.additions}
                            </span>
                          )}
                          {file.deletions !== undefined && (
                            <span className="text-diff-del-text">
                              −{file.deletions}
                            </span>
                          )}
                        </span>
                      )}
                    </ItemButton>
                  </li>
                );
              })}
            </ul>
          )}
        </TabsContent>

        <TabsContent
          value="comments"
          className="min-w-0 px-4 py-3"
          data-iori-part="pr-comments"
        >
          {pr.comments.length === 0 ? (
            <p className="m-0 text-xs text-muted-foreground">
              {t("No comments yet.")}
            </p>
          ) : !IssueMarkdown ? (
            markdownFallback
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {t(
                    pr.comments.length === 1
                      ? "{value1} comment"
                      : "{value1} comments",
                  ).replace(
                    "{value1}",
                    pr.comments.length.toLocaleString(locale),
                  )}
                </span>
                <AgentTargetPicker
                  onLaunchCli={onLaunchCli}
                  targets={agentTargets}
                  locale={locale}
                  label={t("Send all comments to Agent")}
                  variant="default"
                  actionId="pr-comments-send-all"
                  disabled={!onSendTextToTerminal}
                  onSend={(terminalId) => sendComments(pr.comments, terminalId)}
                />
              </div>

              <div className="flex flex-col divide-y divide-border-subtle border-t border-border-subtle">
                {groupCommentThreads(pr.comments).map((thread) => {
                  const allInThread = [thread.root, ...thread.replies];
                  const renderCommentBody = (
                    comment: PrComment,
                    isReply: boolean,
                  ) => {
                    const hunk =
                      !isReply && comment.diffHunk
                        ? compactDiffHunk(comment.diffHunk)
                        : "";
                    return (
                      <article
                        key={comment.id}
                        className={cn(
                          "flex min-w-0 flex-col gap-2",
                          isReply &&
                            "border-l-2 border-border-subtle pl-3 pt-2",
                        )}
                      >
                        <header className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <b className="font-semibold text-foreground wrap-anywhere">
                              {comment.author}
                            </b>
                            <span className="text-muted-foreground">
                              {formatDate(comment.createdAt, locale)}
                            </span>
                          </div>
                          <AgentTargetPicker
                            onLaunchCli={onLaunchCli}
                            targets={agentTargets}
                            locale={locale}
                            size="xs"
                            label={t("Send to Agent")}
                            actionId="pr-comment-send"
                            disabled={!onSendTextToTerminal}
                            onSend={(terminalId) =>
                              sendComments([comment], terminalId)
                            }
                          />
                        </header>

                        {!isReply && comment.path && (
                          <div className="flex flex-col gap-1.5">
                            <Button
                              type="button"
                              variant="link"
                              size="xs"
                              disabled={!onOpenChangedFile}
                              onClick={() =>
                                onOpenChangedFile?.(
                                  comment.path!,
                                  pr.baseBranch,
                                )
                              }
                              className="w-fit max-w-full"
                            >
                              <code className="truncate">
                                {comment.line !== undefined
                                  ? `${comment.path}:${comment.line}`
                                  : comment.path}
                              </code>
                            </Button>
                            {hunk && (
                              <pre className="m-0 overflow-x-auto rounded-sm border border-border-subtle bg-muted/50 px-2.5 py-2 font-mono text-2xs leading-relaxed text-foreground">
                                <code>
                                  {hunk.split("\n").map((line, i) => (
                                    <span
                                      key={i}
                                      className={cn(
                                        "block",
                                        line.startsWith("+") &&
                                          "text-status-running-text",
                                        line.startsWith("-") &&
                                          "text-status-failed-text",
                                      )}
                                    >
                                      {line}
                                    </span>
                                  ))}
                                </code>
                              </pre>
                            )}
                          </div>
                        )}

                        <IssueMarkdown
                          text={comment.body}
                          base={comment.url ?? pr.url}
                          locale={locale}
                        />
                      </article>
                    );
                  };
                  return (
                    <div
                      key={thread.root.id}
                      data-iori-part="pr-comment-thread"
                      className="flex min-w-0 flex-col gap-2 py-3"
                    >
                      {renderCommentBody(thread.root, false)}
                      {thread.replies.length > 0 && (
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-2xs text-muted-foreground">
                              {t(
                                thread.replies.length === 1
                                  ? "{count} reply"
                                  : "{count} replies",
                              ).replace(
                                "{count}",
                                thread.replies.length.toLocaleString(locale),
                              )}
                            </span>
                            <AgentTargetPicker
                              onLaunchCli={onLaunchCli}
                              targets={agentTargets}
                              locale={locale}
                              size="xs"
                              label={t("Send thread to Agent")}
                              actionId="pr-thread-send"
                              disabled={!onSendTextToTerminal}
                              onSend={(terminalId) =>
                                sendComments(allInThread, terminalId)
                              }
                            />
                          </div>
                          {thread.replies.map((reply) =>
                            renderCommentBody(reply, true),
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

// Translate only messages emitted by the Host. Preserve Git's redacted details.
function createFailureMessage(
  message: string | undefined,
  t: (key: string) => string,
) {
  if (!message) return t("Could not create the PR.");
  switch (message) {
    case "This branch has no push remote. Configure its Git push remote, then try again.":
    case "The Git push destination must be a valid branch. Check this branch's push mapping, then try again.":
    case "This worktree has a detached HEAD. Switch to a branch before creating a Pull request.":
    case "The base branch must be a valid branch name.":
    case "Choose a base branch different from the work branch.":
    case "Git push failed. Check this Host's Git authentication and push remote, then try again.":
    case "Could not create the Pull request. Check the push remote and Forge access.":
    case "Forge unavailable":
      return t(message);
  }
  if (
    message.startsWith("Git push failed.\n") ||
    message === "Git push failed."
  )
    return t("Git push failed.") + message.slice("Git push failed.".length);
  const branch =
    /^Cannot create a Pull request from the default branch \((.+)\)\. Switch to a work branch, then try again\.$/u.exec(
      message,
    )?.[1];
  if (branch)
    return t(
      "Cannot create a Pull request from the default branch ({branch}). Switch to a work branch, then try again.",
    ).replace("{branch}", () => branch);
  return message;
}

function PrCreateForm({
  hostKey,
  root,
  prView,
  locale,
  onBackToDetail,
  onOpenIntegrations,
  onOpenWorkspaceSettings,
  onCreatePr,
}: {
  prView: PrView;
  hostKey: string;
  root: string;
  locale: string;
  onBackToDetail?: () => void;
  onOpenIntegrations?: () => void;
  onOpenWorkspaceSettings?: () => void;
  onCreatePr: PrPaneProps["onCreatePr"];
}) {
  const t = translator(locale);
  const branchOptions = Array.from(
    new Set(
      [
        ...(prView.defaultBranch ? [prView.defaultBranch] : []),
        ...(prView.branches ?? []),
      ].filter((branch) => branch.length > 0),
    ),
  );
  const initialBase = prView.defaultBranch ?? branchOptions[0] ?? "";

  const [title, setTitle] = useState(prView.preview?.subject ?? "");
  const [comparison, setComparison] = useState(prView.preview);
  const [issues, setIssues] =
    useState<Array<{ number: number; title: string }>>();
  const [suggest, setSuggest] = useState(0);
  const connected = useSyncExternalStore(connection.subscribe, () =>
    connection.getSnapshot().connectedHosts.includes(hostKey),
  );
  useEffect(() => {
    if (!suggest || !connected || issues) return;
    const controller = new AbortController();
    void requestIssues(
      hostKey,
      "forge.issues.list",
      { path: root, state: "open", labels: [], page: 1 },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) setIssues(result.issues);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [hostKey, root, suggest, connected, issues]);
  const [base, setBase] = useState(initialBase);
  const [body, setBody] = useState(prView.preview?.template ?? "");
  useEffect(() => {
    if (base === prView.preview?.base) {
      setComparison(prView.preview);
      return;
    }
    const controller = new AbortController();
    void connection
      .requestHost(
        hostKey,
        "forge.pr",
        { path: root, previewBase: base },
        undefined,
        controller.signal,
      )
      .then((response) => {
        if (!controller.signal.aborted)
          setComparison(response?.ok ? response.result.preview : undefined);
      })
      .catch(() => {
        if (!controller.signal.aborted) setComparison(undefined);
      });
    return () => controller.abort();
  }, [base, hostKey, root, prView.preview]);
  const [issueText, setIssueText] = useState("");
  const [draft, setDraft] = useState(true);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<{
    message?: string;
    forge?: ForgeReadFailure;
  }>();
  const [inputError, setInputError] = useState<"title" | "issue">();

  useEffect(() => {
    if (!base && initialBase) {
      setBase(initialBase);
    }
  }, [base, initialBase]);

  const handleSubmit = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (pending) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setInputError("title");
      return;
    }

    const trimmedIssue = issueText.trim();
    let issueNumber: number | undefined;
    if (trimmedIssue) {
      const parsed = Number.parseInt(trimmedIssue, 10);
      if (
        !/^\d+$/u.test(trimmedIssue) ||
        !Number.isSafeInteger(parsed) ||
        parsed <= 0
      ) {
        setInputError("issue");
        return;
      }
      issueNumber = parsed;
    }

    setPending(true);
    setInputError(undefined);
    setSubmitError(undefined);
    try {
      const result = await onCreatePr({
        title: trimmedTitle,
        body,
        ...(base.trim() ? { base: base.trim() } : {}),
        draft,
        ...(issueNumber !== undefined ? { issue: issueNumber } : {}),
      });
      if (!result.ok) {
        setSubmitError({
          message: result.message,
          forge: result.forge,
        });
      }
    } catch {
      setSubmitError({});
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="min-w-0 px-4 py-4 wrap-anywhere">
      <form
        className="mx-auto flex max-w-2xl flex-col gap-4"
        data-iori-part="pr-create-form"
        onChange={() => setSubmitError(undefined)}
        onSubmit={(event) => void handleSubmit(event)}
      >
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-base font-semibold text-foreground">
            {t("Create PR")}
          </h2>
          {prView.currentBranch && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
              <code className="rounded-sm border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                {base || prView.defaultBranch || "main"}
              </code>
              <span aria-hidden="true">←</span>
              <code className="rounded-sm border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-2xs text-foreground">
                {prView.currentBranch}
              </code>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-create-title">
            {t("Title")}
            <span className="text-status-failed-text" aria-hidden="true">
              *
            </span>
          </Label>
          <Input
            id="pr-create-title"
            data-iori-field="pr-create-title"
            value={title}
            aria-invalid={inputError === "title"}
            onChange={(event) => {
              setTitle(event.target.value);
              if (inputError === "title") setInputError(undefined);
            }}
            placeholder={t("Enter PR title")}
            required
            disabled={pending}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-create-base">{t("Base branch")}</Label>
          {branchOptions.length > 0 ? (
            <Select
              value={base}
              onValueChange={(next) => {
                setBase(next);
                setSubmitError(undefined);
              }}
              disabled={pending}
            >
              <SelectTrigger
                id="pr-create-base"
                data-iori-field="pr-create-base"
                className="w-full"
              >
                <SelectValue placeholder={t("Select base branch")} />
              </SelectTrigger>
              <SelectContent>
                {branchOptions.map((branch) => (
                  <SelectItem key={branch} value={branch}>
                    {branch}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              id="pr-create-base"
              data-iori-field="pr-create-base"
              value={base}
              onChange={(event) => setBase(event.target.value)}
              placeholder={prView.defaultBranch ?? "main"}
              disabled={pending}
            />
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          {comparison?.base === base && comparison.commits ? (
            <Collapsible className="text-xs">
              <CollapsibleTrigger asChild>
                <ItemButton
                  kind="row"
                  className="items-center gap-1.5 mobile:min-h-touch pointer-coarse:min-h-touch"
                >
                  <CollapsibleChevron />
                  <span>
                    {t(
                      comparison.commits.length === 1
                        ? "1 commit"
                        : "{count} commits",
                    ).replace(
                      "{count}",
                      String(comparison.commits.length) +
                        (comparison.commitsTruncated ? "+" : ""),
                    )}{" "}
                    · {t("pr.Files")} {comparison.changes}
                  </span>
                </ItemButton>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ul className="max-h-40 overflow-auto">
                  {comparison.commits.map((row) => (
                    <li key={row.hash}>
                      <code>{row.hash}</code> {row.subject}
                    </li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          ) : (
            <span className="text-xs text-muted-foreground">
              {t(
                comparison && comparison.base !== base
                  ? "Loading"
                  : "Could not compare these branches.",
              )}
            </span>
          )}
          {!!prView.preview?.uncommitted && (
            <p role="status" className="text-xs text-status-waiting-text">
              {t("{count} uncommitted changes will not be included.").replace(
                "{count}",
                String(prView.preview.uncommitted),
              )}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-create-body">{t("Body")}</Label>
          <Textarea
            id="pr-create-body"
            data-iori-field="pr-create-body"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder={t("Describe your changes (optional)")}
            rows={6}
            disabled={pending}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="pr-create-issue">
            {t("Issue number to close (optional)")}
          </Label>
          <Input
            id="pr-create-issue"
            data-iori-field="pr-create-issue"
            list="pr-open-issues"
            onFocus={() => setSuggest((n) => n + 1)}
            inputMode="numeric"
            value={issueText}
            aria-invalid={inputError === "issue"}
            aria-describedby={
              inputError === "issue"
                ? "pr-create-issue-error"
                : "pr-create-issue-help"
            }
            onChange={(event) => {
              setIssueText(event.target.value);
              if (inputError === "issue") setInputError(undefined);
            }}
            placeholder="123"
            disabled={pending}
          />
          <datalist id="pr-open-issues">
            {issues?.map((i) => (
              <option key={i.number} value={i.number}>
                {i.title}
              </option>
            ))}
          </datalist>
          {inputError === "issue" && (
            <p
              id="pr-create-issue-error"
              role="alert"
              className="text-xs text-status-failed-text"
            >
              {t("Enter a positive integer for the Issue number.")}
            </p>
          )}
          <p
            id="pr-create-issue-help"
            className="m-0 text-xs text-muted-foreground wrap-anywhere"
          >
            {t(
              "Appends Closes #{number} to the description. Merging the PR may close the Issue.",
            ).replace(
              "{number}",
              /^\d+$/u.test(issueText.trim())
                ? issueText.trim().replace(/^0+(?=\d)/u, "")
                : "123",
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <Checkbox
            id="pr-create-draft"
            data-iori-action="pr-create-draft"
            checked={draft}
            onCheckedChange={(checked) => setDraft(checked === true)}
            disabled={pending}
          />
          <Label
            htmlFor="pr-create-draft"
            className="cursor-pointer mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
          >
            {t("Create as Draft")}
          </Label>
        </div>

        {inputError === "title" && (
          <div
            role="alert"
            data-iori-state="pr-create-failed"
            className="flex items-start gap-2 text-xs text-status-failed-text"
          >
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            {t("Enter a title.")}
          </div>
        )}
        {submitError && (
          <ForgeFailure
            write
            form="line"
            state="pr-create-failed"
            retryAction="pr-create-retry"
            subject={createFailureMessage(submitError.message, t)}
            failure={submitError.forge}
            locale={locale}
            recovery={{
              onRetry: () => {
                setSubmitError(undefined);
                void handleSubmit();
              },
              onOpenIntegrations,
              onOpenWorkspaceSettings,
            }}
          />
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="submit"
            data-iori-action="pr-create-submit"
            pending={pending}
            disabled={!title.trim()}
          >
            {t("Push and create PR")}
          </Button>
          {onBackToDetail && (
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={onBackToDetail}
            >
              {t("Back to PR")}
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

function cannotCreateMessage(
  reason: PrView["reason"],
  locale: string,
): { title: string; detail?: string } {
  const t = translator(locale);
  switch (reason) {
    case "default_branch":
      return {
        title: t("Cannot create a PR from the default branch."),
        detail: t("Switch to another branch to create a PR."),
      };
    case "no_push_target":
      return {
        title: t("This branch has no valid push destination."),
        detail: t("Check the remote and branch configured for push."),
      };
    case "detached_head":
      return {
        title: t("Cannot create a PR from a detached HEAD."),
        detail: t("Check out a branch first."),
      };
    case "unsupported":
      return {
        title: t("PR creation is not supported for this repository's Forge."),
      };
    default:
      return {
        title: t("Cannot create a PR for this branch."),
      };
  }
}

export function PrPane({
  locale,
  prView,
  createdResult,
  loading,
  error,
  ciSummary,
  onOpenCi,
  onReload,
  onOpenIntegrations,
  onOpenWorkspaceSettings,
  onOpenInBrowser,
  onOpenChangedFile,
  agentTargets,
  onLaunchCli,
  hostKey,
  root,
  onSendTextToTerminal,
  onCreatePr,
}: PrPaneProps) {
  const t = translator(locale);
  const [creatingFor, setCreatingFor] = useState<string>();
  const target = JSON.stringify([
    prView?.currentBranch,
    prView?.pr?.url,
    prView?.pr?.state,
  ]);
  const creatingNew = creatingFor === target && prView?.canCreate;
  const awaiting = !!createdResult && prView?.pr?.url !== createdResult.url;
  const shownPr = awaiting || creatingNew ? undefined : prView?.pr;
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setCreatingFor(undefined);
  }, [target]);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [shownPr?.url, prView?.currentBranch, awaiting]);
  const recovery = {
    onRetry: onReload,
    onOpenIntegrations,
    onOpenWorkspaceSettings,
  };
  const readErrorSubject = error?.message || t("Could not read the PR.");

  if (error && !prView) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
        <ForgeFailure
          form="notice"
          state="pr-failed"
          retryAction="pr-retry"
          subject={readErrorSubject}
          failure={error.forge}
          locale={locale}
          recovery={recovery}
        />
      </div>
    );
  }

  if (loading && !prView) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
        <AsyncState
          mode="loading"
          loadingLabel={t("Loading")}
          emptyTitle=""
          errorTitle=""
          className="border-t-0"
        >
          {null}
        </AsyncState>
      </div>
    );
  }

  if (!prView) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-background">
        <ForgeNotice>
          <p>{t("No PR information.")}</p>
        </ForgeNotice>
      </div>
    );
  }

  const notice =
    !prView.pr && !prView.canCreate
      ? cannotCreateMessage(prView.reason, locale)
      : undefined;

  return (
    <div
      ref={scroller}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background text-sm"
      data-iori-part={shownPr ? "pr-detail" : undefined}
    >
      {error && (
        <div className="border-b border-border px-4 py-2.5">
          <ForgeFailure
            form="line"
            state="pr-failed"
            retryAction="pr-retry"
            subject={readErrorSubject}
            failure={error.forge}
            locale={locale}
            recovery={recovery}
          />
        </div>
      )}

      {createdResult && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-running-border bg-status-running-bg/35 px-3 py-2 text-xs text-foreground"
        >
          <span>
            {t(
              createdResult.created === false
                ? "Branch pushed. An existing PR was found."
                : "PR created.",
            )}
          </span>
          {awaiting && loading && t("Loading")}
          {awaiting && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onOpenInBrowser(createdResult.url)}
            >
              <ExternalLink aria-hidden="true" />
              <span>{t("Open in browser")}</span>
            </Button>
          )}
        </div>
      )}
      {shownPr ? (
        <PrDetailView
          hostKey={hostKey}
          root={root}
          onLaunchCli={onLaunchCli}
          canReady={prView.canReady}
          onReload={onReload}
          pr={shownPr}
          ciSummary={ciSummary}
          onOpenCi={onOpenCi}
          canCreateNew={
            prView.canCreate &&
            (shownPr.state === "closed" || shownPr.state === "merged")
          }
          onStartCreateNew={() => setCreatingFor(target)}
          locale={locale}
          onOpenInBrowser={onOpenInBrowser}
          onOpenChangedFile={onOpenChangedFile}
          agentTargets={agentTargets}
          onSendTextToTerminal={onSendTextToTerminal}
        />
      ) : awaiting ? null : prView.canCreate ? (
        <PrCreateForm
          hostKey={hostKey}
          root={root}
          key={target}
          prView={prView}
          locale={locale}
          onBackToDetail={
            prView.pr ? () => setCreatingFor(undefined) : undefined
          }
          onOpenIntegrations={onOpenIntegrations}
          onOpenWorkspaceSettings={onOpenWorkspaceSettings}
          onCreatePr={onCreatePr}
        />
      ) : (
        <ForgeNotice data-iori-state="pr-cannot-create">
          <p className="font-medium text-foreground">{notice?.title}</p>
          {notice?.detail && <p className="text-xs">{notice.detail}</p>}
        </ForgeNotice>
      )}
    </div>
  );
}
