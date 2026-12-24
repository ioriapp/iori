import { areaName } from "./changes.tsx";
import { translator } from "../i18n.ts";
import { formatShortcut } from "../reading/format.ts";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Copy, MessageSquare, Pencil, Trash2 } from "lucide-react";
import { native } from "../native.ts";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "../components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import { Spinner } from "../components/ui/spinner";
import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/textarea";
import {
  AgentTargetPicker,
  type AgentTarget,
} from "../forge/AgentTargetPicker.tsx";
import {
  canClearSentComments,
  formatDiffCommentsForAgent,
  type DiffComment,
} from "./diff-review.ts";

export { formatDiffCommentsForAgent, type DiffComment };

function lineRangeLabel(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}–L${endLine}`;
}

export function DiffCommentComposer({
  path,
  side,
  startLine,
  endLine,
  initialBody = "",
  requestFocus,
  draftValue,
  onDraftChange,
  locale,
  onSubmit,
  onCancel,
}: {
  path: string;
  side: "old" | "new";
  startLine: number;
  endLine: number;
  initialBody?: string;
  requestFocus?: () => boolean;
  draftValue?: string;
  onDraftChange?: (value: string) => void;
  locale: string;
  onSubmit: (body: string) => void;
  onCancel: () => void;
}) {
  const t = translator(locale);
  const isEditing = initialBody.length > 0;
  const [localBody, setBody] = useState(initialBody);
  const body = draftValue ?? localBody;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const revealPending = useRef(false);

  useLayoutEffect(() => {
    if (requestFocus ? !requestFocus() : draftValue !== undefined) return;
    inputRef.current?.focus({ preventScroll: true });
    revealPending.current = true;
  }, [requestFocus]);

  useLayoutEffect(() => {
    if (!revealPending.current) return;
    revealPending.current = false;
    const input = inputRef.current;
    if (!input || document.activeElement !== input) return;
    const container = input.closest<HTMLElement>(
      '[data-iori-scroll="git-diff"]',
    );
    if (!container) return;
    const viewport = container.getBoundingClientRect();
    const field = input.getBoundingClientRect();
    if (field.top < viewport.top) {
      container.scrollTop += Math.floor(field.top - viewport.top);
    } else if (field.bottom > viewport.bottom) {
      const target =
        container.scrollTop +
        Math.min(
          Math.ceil(field.bottom - viewport.bottom),
          Math.floor(field.top - viewport.top),
        );
      // The virtual rows may still have their pre-comment heights. Finish
      // revealing the field when their measurements update the list.
      revealPending.current =
        target > container.scrollHeight - container.clientHeight;
      container.scrollTop = target;
    }
  });

  const submit = () => {
    const trimmed = body.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!body || body === initialBody) onCancel();
    }
  };

  return (
    <div
      className="my-1.5 border-l-2 border-border bg-muted/30 p-2.5 font-sans text-foreground"
      data-iori-view="diff-comment-composer"
      data-path={path}
      data-side={side}
    >
      <div className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="font-mono text-foreground">
          {lineRangeLabel(startLine, endLine)}
        </span>
        <span className="rounded-xs bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
          {t(side === "old" ? "Before" : "After")}
        </span>
        <span className="min-w-0 truncate" title={path}>
          {path}
        </span>
      </div>
      <Textarea
        ref={inputRef}
        value={body}
        onChange={(event) => {
          setBody(event.target.value);
          onDraftChange?.(event.target.value);
        }}
        onKeyDown={onKeyDown}
        placeholder={t("Write a comment…")}
        aria-label={t("Comment")}
        data-iori-field="diff-comment-input"
        className="min-h-16 resize-y text-xs"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs text-muted-foreground">
          {formatShortcut("Ctrl+Enter / Esc")}
        </span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-iori-action="diff-comment-cancel"
            onClick={onCancel}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            data-iori-action="diff-comment-save"
            disabled={body.trim().length === 0}
            onClick={submit}
          >
            {t(isEditing ? "Save" : "Add comment")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Keep edits with the list while virtual rows or the popover unmount. */
export function useCommentEdits() {
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  return (id: string) => ({
    draftValue: drafts.get(id),
    onDraftChange: (value: string | undefined) => {
      setDrafts((previous) => {
        const next = new Map(previous);
        if (value === undefined) next.delete(id);
        else next.set(id, value);
        return next;
      });
    },
  });
}

export function DiffCommentCard({
  comment,
  locale,
  draftValue,
  onDraftChange,
  allowCopy,
  onEdit,
  onDelete,
}: {
  comment: DiffComment;
  locale: string;
  draftValue?: string;
  onDraftChange?: (value: string | undefined) => void;
  allowCopy?: boolean;
  onEdit?: (id: string, body: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = translator(locale);
  const [editing, setEditing] = useState(false);

  const [copyFailed, setCopyFailed] = useState(false);
  const finishEditing = () => {
    setEditing(false);
    onDraftChange?.(undefined);
  };

  if (editing || draftValue !== undefined) {
    return (
      <DiffCommentComposer
        path={comment.path}
        side={comment.side}
        startLine={comment.startLine}
        endLine={comment.endLine}
        initialBody={comment.body}
        draftValue={draftValue}
        onDraftChange={onDraftChange}
        locale={locale}
        onSubmit={(body) => {
          onEdit?.(comment.id, body);
          finishEditing();
        }}
        onCancel={finishEditing}
      />
    );
  }

  return (
    <div
      className="my-1.5 border-l-2 border-border bg-muted/30 px-2.5 py-2 font-sans text-foreground"
      data-iori-part="diff-comment-card"
      data-comment-id={comment.id}
    >
      <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-mono font-medium text-foreground">
          {lineRangeLabel(comment.startLine, comment.endLine)}
        </span>
        <span className="rounded-xs bg-muted px-1.5 py-0.5 text-2xs text-muted-foreground">
          {t(comment.side === "old" ? "Before" : "After")}
        </span>
        <span className="flex-1" />
        {allowCopy && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-iori-action="diff-comment-copy"
            aria-label={t("Copy")}
            title={t("Copy")}
            onClick={() => {
              setCopyFailed(false);
              void native
                .clipboardWrite(comment.body)
                .catch(() => setCopyFailed(true));
            }}
          >
            <Copy />
          </Button>
        )}
        {onEdit && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-iori-action="diff-comment-edit"
            aria-label={t("Edit")}
            title={t("Edit")}
            onClick={() => setEditing(true)}
          >
            <Pencil />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-iori-action="diff-comment-delete"
          aria-label={t("Delete")}
          title={t("Delete")}
          onClick={() => onDelete(comment.id)}
        >
          <Trash2 />
        </Button>
      </div>
      {copyFailed && (
        <p role="alert" className="text-xs text-status-failed-text">
          {t("Could not copy.")}
        </p>
      )}
      <p className="m-0 text-xs whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">
        {comment.body}
      </p>
    </div>
  );
}

type CommentActions = {
  comments: DiffComment[];
  locale: string;
  targets?: AgentTarget[];
  canSend: boolean;
  onSelectComment: (comment: DiffComment) => void;
  onDeleteComment: (id: string) => void;
  onClearAll: () => void;
  onSent: () => void;
  hasSendable: boolean;
};

function targetLabel(comment: DiffComment, locale: string) {
  const t = translator(locale);
  const stages = { 1: "Base", 2: "Ours", 3: "Theirs" };
  return [
    comment.scope === "branch" && (comment.baseBranch || t("Branch diff")),
    comment.area
      ? areaName(comment.area, locale.startsWith("ja"))
      : comment.scope !== "branch" && t("Working tree"),
    comment.area === "conflict" && comment.stage && t(stages[comment.stage]),
  ]
    .filter(Boolean)
    .join(" · ");
}

type DiffCommentsControlsProps = CommentActions & {
  edits?: ReturnType<typeof useCommentEdits>;
  compact?: boolean;
  onEditComment?: (id: string, body: string) => void;
  onSend: (terminalId?: string) => Promise<boolean> | boolean;
};

export function DiffCommentsControls(props: DiffCommentsControlsProps) {
  if (!props.comments.length) return null;
  return <CommentActionsWithList {...props} />;
}

function CommentActionsWithList({
  comments,
  locale,
  targets,
  canSend,
  onSelectComment,
  onDeleteComment,
  onEditComment,
  onClearAll,
  onSent,
  hasSendable,
  onSend,
  compact,
  edits,
}: DiffCommentsControlsProps) {
  const t = translator(locale);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const localEdits = useCommentEdits();
  const editProps = edits ?? localEdits;
  const latest = useRef(comments);
  useLayoutEffect(() => {
    latest.current = comments;
    return () => {
      latest.current = [];
    };
  }, [comments]);

  const countLabel = t(
    comments.length === 1 ? "{value1} comment" : "{value1} comments",
  ).replace("{value1}", comments.length.toLocaleString(locale));
  const destinations = targets ?? [
    { terminalId: "", worktreePath: "", label: "", isTeamParent: false },
  ];

  const send = async (terminalId?: string) => {
    if (sending || !hasSendable) return;
    setSending(true);
    try {
      const sent = await onSend(terminalId || undefined);
      if (canClearSentComments(sent, comments, latest.current)) onSent();
    } catch {
      // The destination reports the failure. Keep the draft for retry.
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="inline-flex shrink-0 items-center gap-1 font-sans"
      data-iori-part="diff-comments-bar"
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={countLabel}
            title={countLabel}
            data-iori-action="diff-comments-toggle"
          >
            <MessageSquare />
            <span className="tabular-nums">
              {comments.length.toLocaleString(locale)}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={countLabel}
          className="w-[min(26rem,calc(100vw-2rem))] gap-1 p-2"
        >
          <ul
            className="m-0 list-none divide-y divide-border-subtle p-0"
            data-iori-part="diff-comments-list"
          >
            {comments.map((comment) => (
              <li key={comment.id} className="min-w-0 pt-1">
                <button
                  type="button"
                  className="flex w-full flex-col gap-1 rounded-sm p-1 text-left [overflow-wrap:anywhere] enabled:cursor-pointer enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/40"
                  data-iori-action="diff-comments-select"
                  disabled={comment.unresolved}
                  onClick={() => {
                    setOpen(false);
                    onSelectComment(comment);
                  }}
                >
                  <span className="text-muted-foreground">
                    {targetLabel(comment, locale)}
                  </span>
                  <span className="font-mono">
                    {comment.oldPath && <>{comment.oldPath} → </>}
                    {comment.path}
                  </span>
                  {comment.codeExcerpt && (
                    <code className="whitespace-pre-wrap text-muted-foreground">
                      {comment.codeExcerpt}
                    </code>
                  )}
                </button>
                <DiffCommentCard
                  {...editProps(comment.id)}
                  comment={comment}
                  locale={locale}
                  onEdit={onEditComment}
                  onDelete={onDeleteComment}
                  allowCopy
                />
              </li>
            ))}
          </ul>
          <div className="flex justify-end border-t border-border-subtle pt-2">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={sending}
              data-iori-action="diff-comments-clear"
              onClick={() => {
                setOpen(false);
                setConfirming(true);
              }}
            >
              <Trash2 />
              {t("Delete all")}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent
          showCloseButton={false}
          aria-describedby={undefined}
          data-iori-dialog="diff-comments-clear"
        >
          <DialogTitle>
            {t("Delete {name}?").replace("{name}", countLabel)}
          </DialogTitle>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              autoFocus
              className="max-md:min-h-11"
              onClick={() => setConfirming(false)}
            >
              {t("Cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="max-md:min-h-11"
              data-iori-action="diff-comments-clear-confirm"
              onClick={() => {
                setConfirming(false);
                onClearAll();
              }}
            >
              {t("Delete all")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="relative inline-flex" aria-busy={sending}>
        <AgentTargetPicker
          compact={compact}
          targets={canSend ? destinations : []}
          locale={locale}
          label={t("Send comments to Agent")}
          actionId="diff-comments-send"
          size="sm"
          variant="default"
          disabled={sending || !hasSendable}
          className={sending ? "[&>*]:invisible" : undefined}
          onSend={send}
        />
        {sending && (
          <Spinner className="pointer-events-none absolute inset-0 m-auto text-primary-foreground" />
        )}
      </div>
    </div>
  );
}
