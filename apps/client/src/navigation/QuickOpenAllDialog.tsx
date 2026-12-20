import { useRef, type JSX } from "react";
import {
  Bot,
  GitBranch,
  GitPullRequest,
  Pin,
  Plus,
  Terminal,
  Users,
  X,
} from "lucide-react";
import { cn } from "cn";
import { CliIcon } from "../CliIcon.tsx";
import { NameEllipsis } from "../reading/PathEllipsis.tsx";
import { TerminalNumber } from "../terminal/TerminalNumber.tsx";
import type { NumberedTitle } from "../terminal/terminal-disambiguation.ts";
import { StatusDot, type AgentStatus } from "../components/StatusDot.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../components/ui/command.tsx";
import { Kbd } from "../components/ui/kbd.tsx";
import { elapsedTime } from "../teams/board-i18n.ts";
import type { QuickOpenStatusKind } from "./quick-open-model.ts";
import {
  HostDataNotices,
  type HostDataNotice,
} from "../workspace/HostDataNotices.tsx";

export type QuickOpenItemKind =
  "worktree" | "agent" | "terminal" | "child" | "pr";

export type { QuickOpenStatusKind };

export type QuickOpenDisplayEntry = {
  id: string;
  kind: QuickOpenItemKind;
  title: string;
  numberedTitle?: NumberedTitle;
  hostKey: string;
  hostName: string;
  hostConnected: boolean;
  workspacePath: string;
  repoName: string;
  worktreePath: string;
  worktreeName: string;
  subtitlePrefix: string;
  subtitleBranch?: string;
  cliId?: string;
  isTeamParent?: boolean;
  archived: boolean;
  pinned: boolean;
  status?: QuickOpenStatusKind;
  elapsedSinceMs?: number;
};

export type QuickOpenAllDialogProps<
  T extends QuickOpenDisplayEntry = QuickOpenDisplayEntry,
> = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isMobile: boolean;
  t: (key: string) => string;
  now: number;
  query: string;
  onQueryChange: (query: string) => void;
  hasAnyEntries: boolean;
  dataNotices: HostDataNotice[];
  toCheck: readonly T[];
  recent: readonly T[];
  filtered: readonly T[];
  onSelect: (entry: T) => void;
  onAddFolder: () => void;
};

const STATUS_PRESENTATION: Record<
  QuickOpenStatusKind,
  { dot: AgentStatus; wordKey?: string; toneClass: string }
> = {
  approval: {
    dot: "waiting",
    wordKey: "Approval",
    toneClass: "text-status-waiting-text",
  },
  question: {
    dot: "waiting",
    wordKey: "Question",
    toneClass: "text-status-waiting-text",
  },
  failed: {
    dot: "failed",
    wordKey: "Failed",
    toneClass: "text-status-failed-text",
  },
  stalled: {
    dot: "waiting",
    wordKey: "Not responding",
    toneClass: "text-status-waiting-text",
  },
  done: {
    dot: "done",
    wordKey: "Done",
    toneClass: "text-muted-foreground",
  },
  running: {
    dot: "active",
    wordKey: "Running",
    toneClass: "text-status-running-text",
  },
  idle: {
    dot: "stopped",
    toneClass: "text-muted-foreground",
  },
};

function EntryIcon({ entry }: { entry: QuickOpenDisplayEntry }) {
  switch (entry.kind) {
    case "worktree":
      return entry.pinned ? (
        <Pin className="size-3.5 text-muted-foreground" aria-hidden="true" />
      ) : (
        <GitBranch
          className="size-3.5 text-muted-foreground"
          aria-hidden="true"
        />
      );
    case "pr":
      return (
        <GitPullRequest
          className="size-3.5 text-status-running-text"
          aria-hidden="true"
        />
      );
    case "terminal":
      return (
        <Terminal
          className="size-3.5 text-muted-foreground"
          aria-hidden="true"
        />
      );
    case "agent":
    case "child":
      if (entry.cliId) {
        return (
          <CliIcon
            cli={{ id: entry.cliId, name: entry.cliId }}
            hostKey={entry.hostKey}
            size={14}
          />
        );
      }
      if (entry.isTeamParent) {
        return (
          <Users
            className="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
        );
      }
      return (
        <Bot className="size-3.5 text-muted-foreground" aria-hidden="true" />
      );
  }
}

function QuickOpenRow<T extends QuickOpenDisplayEntry>({
  entry,
  isMobile,
  now,
  t,
  onSelect,
}: {
  entry: T;
  isMobile: boolean;
  now: number;
  t: (key: string) => string;
  onSelect: (entry: T) => void;
}) {
  const presentation =
    entry.hostConnected && entry.status
      ? STATUS_PRESENTATION[entry.status]
      : undefined;
  const dotState = presentation?.dot;
  const statusWord = presentation?.wordKey;
  const statusToneClass = presentation?.toneClass;
  const elapsed =
    entry.hostConnected && entry.elapsedSinceMs !== undefined
      ? elapsedTime(now - entry.elapsedSinceMs)
      : undefined;

  const fullSubtitle = [entry.subtitlePrefix, entry.subtitleBranch]
    .filter(Boolean)
    .join(" · ");
  const hasTrailingMeta = Boolean(
    (isMobile && dotState) ||
    statusWord ||
    entry.archived ||
    !entry.hostConnected ||
    elapsed,
  );

  const trailingMeta = hasTrailingMeta ? (
    <span className="ml-auto flex shrink-0 items-center gap-1.5">
      {isMobile && dotState && (
        <StatusDot
          state={dotState}
          label={t(statusWord ?? "Idle")}
          animated={entry.status === "running"}
          t={t}
        />
      )}
      {statusWord && (
        <span className={cn("text-2xs font-medium", statusToneClass)}>
          {t(statusWord)}
        </span>
      )}
      {entry.archived && (
        <span className="rounded-sm border border-border px-1.5 py-0.5 text-2xs text-muted-foreground">
          {t("Archived")}
        </span>
      )}
      {!entry.hostConnected && (
        <span className="rounded-sm border border-border px-1.5 py-0.5 text-2xs text-muted-foreground">
          {t("Disconnected")}
        </span>
      )}
      {elapsed && (
        <span className="text-2xs tabular-nums text-muted-foreground">
          {elapsed}
        </span>
      )}
    </span>
  ) : null;

  return (
    <CommandItem
      value={entry.id}
      showCheck={false}
      onSelect={() => onSelect(entry)}
      title={
        !isMobile
          ? fullSubtitle
            ? `${entry.title}\n${fullSubtitle}`
            : entry.title
          : undefined
      }
      className="min-h-11 items-center gap-2.5 rounded-md px-2.5 py-1.5 [@media(pointer:coarse)]:min-h-12"
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        <EntryIcon entry={entry} />
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          {!isMobile && dotState && (
            <StatusDot
              state={dotState}
              label={t(statusWord ?? "Idle")}
              animated={entry.status === "running"}
              t={t}
            />
          )}
          <span
            className={cn(
              "flex min-w-0 flex-1 items-baseline gap-1 text-xs font-medium",
              entry.archived ? "text-muted-foreground" : "text-foreground",
            )}
          >
            <NameEllipsis text={entry.numberedTitle?.title ?? entry.title} />
            <TerminalNumber value={entry.numberedTitle?.displayNumber} />
          </span>
          {!isMobile && trailingMeta}
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="flex min-w-0 flex-1 items-center gap-1 text-2xs text-muted-foreground">
            <NameEllipsis
              text={entry.hostName}
              className="max-w-[35%] shrink-0"
            />
            <span className="shrink-0" aria-hidden="true">
              ·
            </span>
            <NameEllipsis text={entry.repoName} />
            {entry.subtitleBranch && (
              <>
                <span className="shrink-0" aria-hidden="true">
                  ·
                </span>
                <NameEllipsis
                  text={entry.subtitleBranch}
                  className="min-w-[min(4ch,35%)] max-w-[50%] shrink-[0.25]"
                />
              </>
            )}
          </span>
          {isMobile && trailingMeta}
        </span>
      </span>
    </CommandItem>
  );
}

/**
 * Full-Host jump dialog for navigating across worktrees, Agents, Terminals, and PRs.
 */
export function QuickOpenAllDialog<T extends QuickOpenDisplayEntry>({
  open,
  onOpenChange,
  isMobile,
  t,
  now,
  query,
  onQueryChange,
  hasAnyEntries,
  dataNotices,
  toCheck,
  recent,
  filtered,
  onSelect,
  onAddFolder,
}: QuickOpenAllDialogProps<T>): JSX.Element {
  const wasOpenRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const suppressRestoreFocusRef = useRef(false);
  const composingRef = useRef(false);

  // Capture focus synchronously on open transition before autoFocus moves it.
  if (open && !wasOpenRef.current) {
    suppressRestoreFocusRef.current = false;
    composingRef.current = false;
    const active =
      typeof document !== "undefined" ? document.activeElement : null;
    previousFocusRef.current =
      active instanceof HTMLElement &&
      !active.closest('[data-slot="dialog-content"]')
        ? active
        : null;
  }
  wasOpenRef.current = open;

  const hasQuery = query.trim().length > 0;
  const searchLabel = t("Jump to a folder, worktree, Agent, Terminal, or PR…");
  const hasResults =
    hasAnyEntries &&
    (hasQuery ? filtered.length > 0 : toCheck.length > 0 || recent.length > 0);

  const handleSelect = (entry: T) => {
    suppressRestoreFocusRef.current = true;
    onSelect(entry);
    onOpenChange(false);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("Quick Open")}
      description={searchLabel}
      showCloseButton={false}
      onOpenAutoFocus={(event) => {
        if (isMobile) {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }
      }}
      onCloseAutoFocus={(event) => {
        if (suppressRestoreFocusRef.current) {
          event.preventDefault();
          return;
        }
        if (previousFocusRef.current?.isConnected) {
          event.preventDefault();
          previousFocusRef.current.focus({ preventScroll: true });
        }
      }}
      onEscapeKeyDown={(event) => {
        if (
          composingRef.current ||
          event.isComposing ||
          event.keyCode === 229
        ) {
          event.preventDefault();
        }
      }}
      className={cn(
        "flex translate-y-0 flex-col gap-0 overflow-hidden rounded-xl! p-0",
        isMobile
          ? "inset-x-3 top-6 right-3 left-3 max-h-[calc(100dvh-3rem)] w-auto max-w-none translate-x-0 sm:max-w-none"
          : "top-[12vh] max-h-[76vh] w-[min(42.5rem,calc(100vw-4rem))] max-w-[42.5rem] sm:max-w-[42.5rem]",
      )}
    >
      <Command
        label={searchLabel}
        shouldFilter={false}
        loop
        data-iori-view="quick-open-all"
        className="flex min-h-0 flex-1 flex-col mobile:[&_[data-slot=input-group]]:min-h-[46px] mobile:[&_[data-slot=input-group-addon]]:py-0"
      >
        <CommandInput
          value={query}
          onValueChange={onQueryChange}
          aria-label={searchLabel}
          placeholder={searchLabel}
          data-iori-field="quick-open-all-input"
          autoFocus={!isMobile}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          endAction={
            isMobile ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-[44px] text-muted-foreground hover:text-foreground"
                aria-label={t("Close")}
                onClick={() => onOpenChange(false)}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            ) : undefined
          }
        />

        <CommandList
          label={t("Suggestions")}
          showScrollbar
          className={
            isMobile ? "min-h-0 max-h-none flex-1" : "max-h-[min(32rem,56vh)]"
          }
        >
          {!hasResults && dataNotices.length > 0 && (
            <div className="p-3">
              <HostDataNotices notices={dataNotices} t={t} />
            </div>
          )}
          {!hasAnyEntries ? (
            <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
              {dataNotices.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {t("No folders, worktrees, or Agents yet.")}
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 px-2.5 text-xs mobile:min-h-[40px] pointer-coarse:min-h-[40px]"
                onClick={() => {
                  suppressRestoreFocusRef.current = true;
                  onAddFolder();
                  onOpenChange(false);
                }}
              >
                <Plus className="size-3.5" aria-hidden="true" />
                {t("Add folder")}
              </Button>
            </div>
          ) : hasQuery ? (
            filtered.length === 0 ? (
              dataNotices.length === 0 && (
                <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                  {t("No matches")}
                </div>
              )
            ) : (
              <CommandGroup>
                {filtered.map((entry) => (
                  <QuickOpenRow
                    key={entry.id}
                    entry={entry}
                    isMobile={isMobile}
                    now={now}
                    t={t}
                    onSelect={handleSelect}
                  />
                ))}
              </CommandGroup>
            )
          ) : (
            <>
              {toCheck.length > 0 && (
                <CommandGroup heading={t("To check")}>
                  {toCheck.map((entry) => (
                    <QuickOpenRow
                      key={entry.id}
                      entry={entry}
                      isMobile={isMobile}
                      now={now}
                      t={t}
                      onSelect={handleSelect}
                    />
                  ))}
                </CommandGroup>
              )}
              {recent.length > 0 && (
                <CommandGroup heading={t("Recent")}>
                  {recent.map((entry) => (
                    <QuickOpenRow
                      key={entry.id}
                      entry={entry}
                      isMobile={isMobile}
                      now={now}
                      t={t}
                      onSelect={handleSelect}
                    />
                  ))}
                </CommandGroup>
              )}
            </>
          )}
        </CommandList>

        {!isMobile && (
          <div className="flex items-center justify-end gap-4 border-t border-border-subtle px-[18px] py-1.5 text-2xs text-muted-foreground pointer-coarse:hidden">
            {hasResults && (
              <>
                <span className="inline-flex items-center gap-1">
                  <Kbd className="rounded-xs border border-border bg-muted/50 px-1 py-0.5">
                    ↑↓
                  </Kbd>
                  <span>{t("Select")}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Kbd className="rounded-xs border border-border bg-muted/50 px-1 py-0.5">
                    Enter
                  </Kbd>
                  <span>{t("Open")}</span>
                </span>
              </>
            )}
            <span className="inline-flex items-center gap-1">
              <Kbd className="rounded-xs border border-border bg-muted/50 px-1 py-0.5">
                Esc
              </Kbd>
              <span>{t("Close")}</span>
            </span>
          </div>
        )}
      </Command>
    </CommandDialog>
  );
}
