import { translator } from "../i18n.ts";
import { useEffect, useState, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  MoreHorizontal,
  RefreshCw,
} from "lucide-react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Textarea } from "../components/ui/textarea";

export type GitRemoteBarProps = {
  locale: string;
  ahead?: number;
  behind?: number;
  hasUpstream: boolean;
  upstream?: string;
  busy?:
    | "fetch"
    | "pull"
    | "push"
    | "stage"
    | "unstage"
    | "commit"
    | "discard"
    | "delete"
    | null;
  onFetch: () => void;
  onPull: () => void;
  onPush: () => void;
};

export function GitRemoteBar({
  locale,
  ahead,
  behind,
  hasUpstream,
  upstream,
  busy = null,
  onFetch,
  onPull,
  onPush,
}: GitRemoteBarProps) {
  const t = translator(locale);
  const isBusy = Boolean(busy);
  const state = hasUpstream
    ? [
        ahead === undefined ? "" : `↑${ahead}`,
        behind === undefined ? "" : `↓${behind}`,
      ]
        .filter(Boolean)
        .join(" ")
    : t("No upstream branch");
  const actions = [
    { name: "fetch", icon: RefreshCw, run: onFetch },
    {
      name: "pull",
      icon: ArrowDown,
      run: onPull,
      disabled: !hasUpstream,
      title: hasUpstream ? undefined : t("No upstream branch"),
      count: behind ? `↓${behind}` : undefined,
    },
    {
      name: "push",
      icon: ArrowUp,
      run: onPush,
      title: hasUpstream ? undefined : t("Push branch and set upstream"),
      count: ahead ? `↑${ahead}` : undefined,
    },
  ];

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      data-iori-part="git-remote-bar"
      data-has-upstream={hasUpstream ? "true" : "false"}
    >
      <span
        data-iori-part="git-branch-state"
        title={hasUpstream ? upstream : t("No upstream branch")}
        className="px-1 text-2xs whitespace-nowrap text-muted-foreground tabular-nums"
      >
        {state}
      </span>
      <div className="grid grid-cols-3 gap-1 @max-md/git-list:hidden">
        {actions.map(({ name, icon: Icon, disabled, title, run, count }) => (
          <Button
            key={name}
            type="button"
            variant="ghost"
            disabled={isBusy || disabled}
            pending={busy === name}
            aria-label={name}
            title={title ?? (count ? `${name} ${count}` : name)}
            data-iori-action={`git-${name}`}
            className="min-w-0 gap-1 px-1.5 text-xs @max-lg/git-list:size-8 mobile:min-h-11 mobile:min-w-11 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
            onClick={run}
          >
            <Icon aria-hidden="true" />
            <span className="hidden @lg/git-list:inline">{name}</span>
          </Button>
        ))}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="@md/git-list:hidden mobile:size-11"
            pending={busy === "fetch" || busy === "pull" || busy === "push"}
            aria-label={t("More actions")}
            title={t("More actions")}
          >
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {actions.map(({ name, icon: Icon, disabled, title, run, count }) => (
            <DropdownMenuItem
              key={name}
              disabled={isBusy || disabled}
              title={title}
              className="mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
              onSelect={run}
            >
              <Icon aria-hidden="true" />
              {name}
              {count && <span className="ml-auto tabular-nums">{count}</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export type GitCommitBoxProps = {
  locale: string;
  stagedCount: number;
  canStageAll?: boolean;
  onStageAll?: () => Promise<boolean>;
  hasUpstream: boolean;
  ahead?: number;
  busy?: GitRemoteBarProps["busy"];
  /** The draft is the owner's, so that it outlasts this box. */
  message: string;
  amend: boolean;
  onMessageChange: (message: string) => void;
  onAmendChange: (amend: boolean) => void;
  onCommit: (message: string, amend: boolean) => Promise<boolean>;
  onRequestLastCommitMessage?: () => Promise<string | undefined>;
};

export function GitCommitBox({
  locale,
  stagedCount,
  canStageAll,
  onStageAll,
  hasUpstream,
  ahead,
  busy = null,
  message: draft,
  amend,
  onMessageChange,
  onAmendChange,
  onCommit,
  onRequestLastCommitMessage,
}: GitCommitBoxProps) {
  const t = translator(locale);
  const [localBusy, setLocalBusy] = useState(false);
  // Only user input belongs in the saved draft. A fresh amend reads HEAD
  // again, and editing (even clearing the field) cancels a pending read.
  const [headMessage, setHeadMessage] = useState<string>();
  const [edited, setEdited] = useState(false);
  const prefillFromHead = amend && !edited && !draft.trim();
  const message = prefillFromHead && headMessage ? headMessage : draft;
  useEffect(() => {
    if (!prefillFromHead || !onRequestLastCommitMessage) return;
    let current = true;
    void onRequestLastCommitMessage().then((lastMessage) => {
      if (current) setHeadMessage(lastMessage);
    });
    return () => {
      current = false;
    };
  }, [prefillFromHead, onRequestLastCommitMessage]);

  const submitting = Boolean(busy) || localBusy;
  const canCommit =
    !submitting && message.trim().length > 0 && (stagedCount > 0 || amend);
  const showPushedWarning =
    amend && hasUpstream && (ahead === undefined || ahead === 0);

  const toggleAmend = (next: boolean) => {
    setEdited(false);
    setHeadMessage(undefined);
    onAmendChange(next);
  };

  const submit = async (all = false) => {
    if (all ? submitting || !message.trim() || !canStageAll : !canCommit)
      return;
    setLocalBusy(true);
    try {
      if (all && !(await onStageAll?.())) return;
      const ok = await onCommit(message.trim(), amend);
      if (ok) {
        onMessageChange("");
        toggleAmend(false);
      }
    } finally {
      setLocalBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key === "Enter" &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      data-iori-part="git-commit-box"
    >
      <Textarea
        rows={message.split("\n").length}
        value={message}
        disabled={submitting}
        onChange={(event) => {
          setEdited(true);
          onMessageChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
        placeholder={t("Commit message…")}
        aria-label={t("Commit message")}
        data-iori-field="git-commit-message"
        className="min-h-8 w-full min-w-0 resize-none px-2 py-1.5 text-xs leading-4.5 placeholder-shown:field-sizing-fixed placeholder:truncate mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
      />
      <div className="flex shrink-0">
        <Button
          type="button"
          pending={busy === "commit" || localBusy}
          disabled={!canCommit}
          title={!stagedCount && !amend ? t("No staged changes") : undefined}
          data-iori-action="git-commit-submit"
          className="flex-1 rounded-r-none px-2"
          onClick={() => void submit()}
        >
          {amend ? "amend" : "commit"}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              disabled={submitting}
              aria-label={t("Amend last commit")}
              title={t("Amend last commit")}
              className="w-7 rounded-l-none border-l-primary-foreground/40 px-0"
            >
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuCheckboxItem
              checked={amend}
              disabled={submitting}
              data-iori-action="git-commit-amend"
              className="mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
              onCheckedChange={toggleAmend}
            >
              {t("Amend last commit")}
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!stagedCount && !amend && (
        <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
          {t("No changes are staged.")}
          {canStageAll && (
            <Button
              size="xs"
              variant="outline"
              disabled={submitting || !message.trim()}
              onClick={() => void submit(true)}
            >
              {t("Stage all and commit")}
            </Button>
          )}
        </div>
      )}
      {amend && (
        <div
          role="note"
          className="flex items-start gap-1.5 rounded-md border border-status-waiting-border bg-status-waiting-bg/50 px-2 py-1.5 text-xs text-foreground"
        >
          <AlertTriangle
            className="mt-0.5 size-3.5 shrink-0 text-status-waiting-text"
            aria-hidden="true"
          />
          <span className="min-w-0 wrap-anywhere">
            {t("Amending a commit changes history.")}
            {showPushedWarning && (
              <> {t("The last commit may already have been pushed.")}</>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

export type GitDiscardTarget = {
  label: string;
  untracked: boolean;
  hunk?: boolean;
};

export type GitDiscardDialogProps = {
  target?: GitDiscardTarget;
  locale: string;
  busy?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
};

export function GitDiscardDialog({
  target,
  locale,
  busy = false,
  onOpenChange,
  onConfirm,
}: GitDiscardDialogProps) {
  const t = translator(locale);
  const [localBusy, setLocalBusy] = useState(false);

  useEffect(() => {
    if (target) {
      setLocalBusy(false);
    }
  }, [target]);

  const submitting = busy || localBusy;

  const confirm = async () => {
    if (!target || submitting) return;
    setLocalBusy(true);
    try {
      await onConfirm();
    } finally {
      setLocalBusy(false);
    }
  };

  const title = target
    ? t(
        target.hunk
          ? "Discard this hunk in {path}?"
          : target.untracked
            ? "Delete untracked file {path}?"
            : "Discard changes in {path}?",
      ).replace("{path}", () => target.label)
    : "";

  const description = t(
    target?.untracked
      ? "This permanently deletes the untracked file and cannot be undone."
      : "Discarded changes cannot be undone. Staged changes will be kept.",
  );

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next && !submitting) onOpenChange(false);
      }}
    >
      <DialogContent
        data-iori-dialog="git-discard"
        showCloseButton={false}
        className="max-md:top-auto max-md:bottom-3 max-md:w-[calc(100%-1.5rem)] max-md:max-w-none max-md:translate-y-0 max-md:p-4 sm:max-w-md"
      >
        <DialogHeader className="pr-0">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-1">
          <Button
            type="button"
            variant="outline"
            autoFocus
            disabled={submitting}
            className="max-md:w-full max-md:text-sm"
            onClick={() => onOpenChange(false)}
          >
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            pending={submitting}
            data-iori-action="git-discard-confirm"
            className="max-md:w-full max-md:text-sm"
            onClick={() => void confirm()}
          >
            {t(target?.untracked ? "Delete" : "Discard changes")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
