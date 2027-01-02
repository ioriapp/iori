import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { cn } from "cn";
import { MessageSquare, MoreHorizontal, Users } from "lucide-react";
import type {
  BoardConversation,
  Changes,
  ForgeStatus,
  TerminalSummary,
} from "@iori/protocol";
import { ForgeMarks } from "../../ForgeMarks.tsx";
import { FORGE_MARKS_CLASS } from "../../navigation/WorktreeItem.tsx";
import { RepeatedOutputLabel } from "../../RepeatedOutput.tsx";
import { ParentSessionMenuItems } from "../ParentSessionMenuItems.tsx";
import { keepDialogFocus } from "../editor/EditorPrimitives.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { CollapsibleChevron } from "../../components/ui/collapsible.tsx";
import { Button } from "../../components/ui/button.tsx";
import { ItemButton } from "../../components/ui/item-button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.tsx";
import { ChangeAmount } from "../ChangeAmount.tsx";
import { AgentFailureDetail } from "./BoardAgentRow.tsx";
import { formatUpdatedAgo } from "./board-state.tsx";

const GOAL_CLAMP_LINES = 2;

function firstLine(goal: string | undefined) {
  return goal?.trim().split(/\r?\n/u)[0]?.trim() ?? "";
}

export function BoardStickyHeader({
  visible,
  conversation,
  activeParent,
  teamName,
  completedTasks,
  totalTasks,
  t,
  onOpenConversation,
}: {
  visible: boolean;
  conversation: BoardConversation;
  activeParent?: TerminalSummary;
  teamName: string;
  completedTasks: number;
  totalTasks: number;
  t: (key: string) => string;
  onOpenConversation: (terminalId: string) => void;
}) {
  const [goalOpen, setGoalOpen] = useState(false);
  useLayoutEffect(() => {
    setGoalOpen(false);
  }, [conversation.id, visible]);
  const goal = conversation.plan?.goal;
  const fallbackTitle =
    teamName || conversation.name || activeParent?.title || "";

  return (
    <div
      data-iori-board-sticky-header=""
      className={cn(
        "w-full border-b border-border bg-background/95 px-4 backdrop-blur-xs @3xl:px-6",
        !visible && "hidden",
      )}
    >
      <div className="flex h-9 w-full items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          {goal ? (
            <Popover open={goalOpen} onOpenChange={setGoalOpen}>
              <PopoverTrigger asChild>
                <ItemButton
                  kind="inline"
                  data-iori-action="board-sticky-goal"
                  title={goal}
                  className="-mx-1.5 max-w-full min-w-0 rounded-xs px-1.5 py-1 text-left text-xs font-medium text-foreground transition-colors hover:bg-muted/70"
                >
                  <span className="block truncate">{firstLine(goal)}</span>
                </ItemButton>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                aria-label={t("Goal")}
                className="max-h-72 w-[min(36rem,calc(100vw-2rem))] overflow-y-auto"
              >
                <p className="text-sm leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere">
                  {goal}
                </p>
              </PopoverContent>
            </Popover>
          ) : (
            <span className="block truncate text-xs font-medium text-foreground">
              {fallbackTitle}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {totalTasks > 0 && (
            <span className="text-xs tabular-nums text-muted-foreground">
              <span aria-hidden="true">
                {completedTasks}/{totalTasks}
              </span>
              <span className="sr-only">
                {t("{completed} of {total} done")
                  .replace("{completed}", String(completedTasks))
                  .replace("{total}", String(totalTasks))}
              </span>
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-iori-action="board-sticky-open-conversation"
            onClick={() =>
              onOpenConversation(activeParent?.id ?? conversation.terminalId)
            }
          >
            <MessageSquare className="size-3" aria-hidden="true" />
            {t("Open conversation")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function BoardHeader({
  headerRef,
  host,
  parents,
  activeParent,
  conversations,
  conversation,
  teamName,
  completedTasks,
  totalTasks,
  cancelledTasks = 0,
  changeTotal,
  forgeStatus,
  now,
  language,
  t,
  onSelectConversation,
  onOpenConversation,
  onOpenChanges,
  onOpenPr,
  onOpenCi,
  onEditTeam,
}: {
  headerRef?: RefObject<HTMLElement | null>;
  host: string;
  parents: TerminalSummary[];
  activeParent?: TerminalSummary;
  conversations: BoardConversation[];
  conversation: BoardConversation;
  teamName: string;
  completedTasks: number;
  totalTasks: number;
  cancelledTasks?: number;
  changeTotal?: Changes;
  forgeStatus?: ForgeStatus;
  now: number;
  language: string;
  t: (key: string) => string;
  onSelectConversation: (id: string) => void;
  onOpenConversation: (terminalId: string) => void;
  /** Not set when the total also counts changes of other worktrees. */
  onOpenChanges?: () => void;
  onOpenPr?: () => void;
  onOpenCi?: () => void;
  onEditTeam: (teamId: string) => void;
}) {
  const [expandGoal, setExpandGoal] = useState(false);
  const [goalOverflow, setGoalOverflow] = useState(false);
  const goalText = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const element = goalText.current;
    if (!element) return;
    const measure = () => {
      // Hidden text has no size; it stays clamped until it is shown again.
      if (!element.clientWidth) return;
      const lineHeight = Number.parseFloat(
        getComputedStyle(element).lineHeight,
      );
      setGoalOverflow(
        lineHeight > 0 &&
          element.scrollHeight > lineHeight * GOAL_CLAMP_LINES + 2,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [conversation.plan?.goal]);
  useEffect(() => {
    setExpandGoal(false);
  }, [conversation.id, conversation.plan?.goal]);

  const parent =
    activeParent ??
    parents.find((item) => item.teamConversation === conversation.id);
  const labels = [...conversations]
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((item) => {
      const terminal = parents.find(
        (entry) => entry.teamConversation === item.id,
      );
      const start = new Date(item.createdAt).toLocaleString(language, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
      return { item, terminal, start };
    });
  const plan = conversation.plan;
  const parentFailed =
    parent?.cliStatus?.state === "done" &&
    parent.cliStatus.outcome === "failure";
  const parentResumePending = Boolean(parent?.cliResumePending);
  const showForge = Boolean(
    (forgeStatus?.pullRequest || forgeStatus?.checks) && (onOpenPr || onOpenCi),
  );

  return (
    <header
      ref={headerRef}
      className="shrink-0 border-b border-border bg-background px-4 pt-2.5 pb-3 @3xl:px-6"
    >
      <div className="w-full">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {conversations.length > 1 && (
              <Select
                value={conversation.id}
                onValueChange={onSelectConversation}
              >
                <SelectTrigger
                  aria-label={t("Conversation")}
                  className="max-w-[min(100%,28rem)] min-w-0 [&_[data-slot=select-value]]:min-w-0 [&_[data-slot=select-value]]:truncate"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-w-[min(36rem,calc(100vw-2rem))]">
                  {labels.map(({ item, terminal, start }) => {
                    const duplicate = labels.some(
                      (other) =>
                        other.item.id !== item.id && other.start === start,
                    );
                    const title =
                      firstLine(item.plan?.goal || terminal?.teamGoal) ||
                      (duplicate ? item.name || terminal?.title : undefined);
                    const label = [
                      ...new Set([
                        duplicate
                          ? (terminal?.cli?.name ?? item.name)
                          : item.name,
                        start,
                        title,
                      ]),
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    return (
                      <SelectItem
                        key={item.id}
                        value={item.id}
                        className="whitespace-normal wrap-anywhere"
                      >
                        <span
                          title={label}
                          className="line-clamp-2 in-data-[slot=select-trigger]:block in-data-[slot=select-trigger]:truncate"
                        >
                          {label}
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            )}
            <Button
              variant="outline"
              data-iori-action="board-open-conversation"
              onClick={() =>
                onOpenConversation(parent?.id ?? conversation.terminalId)
              }
            >
              <MessageSquare className="size-3.5" aria-hidden="true" />
              {t("Open conversation")}
            </Button>
            {showForge && (
              <span
                className={cn(
                  "inline-flex shrink-0 items-center",
                  FORGE_MARKS_CLASS,
                )}
              >
                <ForgeMarks
                  status={forgeStatus}
                  t={t}
                  onOpenPr={() => onOpenPr?.()}
                  onOpenCi={() => onOpenCi?.()}
                />
              </span>
            )}
            {changeTotal && (
              <ChangeAmount
                changes={changeTotal}
                language={language}
                onClick={onOpenChanges}
                className="rounded-xs text-xs [@media(pointer:coarse)]:min-h-10"
              />
            )}
            {parent && (
              <RepeatedOutputLabel
                host={host}
                terminalId={parent.id}
                t={t}
                showOrchestrator
              />
            )}
          </div>
          {(parent || conversation.teamId) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("More actions")}
                  data-iori-action="board-menu"
                >
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onCloseAutoFocus={keepDialogFocus}
              >
                {conversation.teamId && (
                  <DropdownMenuItem
                    data-iori-action="board-edit-team"
                    onSelect={() => onEditTeam(conversation.teamId)}
                  >
                    <Users className="size-3.5" aria-hidden="true" />
                    {teamName
                      ? `${t("Edit team")} (${teamName})`
                      : t("Edit team")}
                  </DropdownMenuItem>
                )}
                {parent && (
                  <ParentSessionMenuItems
                    dropdown
                    hostKey={host}
                    terminalId={parent.id}
                    t={t}
                  />
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {plan?.goal && (
          <div className="relative mt-2.5">
            <p
              ref={goalText}
              className={cn(
                "text-sm leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere",
                goalOverflow && !expandGoal && "line-clamp-2",
              )}
            >
              {plan.goal}
            </p>
            {goalOverflow && (
              <ItemButton
                kind="inline"
                aria-expanded={expandGoal}
                onClick={() => setExpandGoal((open) => !open)}
                className="mt-1 inline-flex items-center gap-1 text-left text-2xs text-muted-foreground transition-colors hover:text-foreground [@media(pointer:coarse)]:min-h-10"
              >
                <CollapsibleChevron open={expandGoal} />
                {t(expandGoal ? "Show less" : "Show all")}
              </ItemButton>
            )}
          </div>
        )}

        {totalTasks > 0 && (
          <div className="mt-2.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-muted-foreground">
              <span>
                {t("{completed} of {total} done")
                  .replace("{completed}", String(completedTasks))
                  .replace("{total}", String(totalTasks))}
                {cancelledTasks > 0 && (
                  <>
                    {t(" · ")}
                    {t("{count} Cancelled").replace(
                      "{count}",
                      String(cancelledTasks),
                    )}
                  </>
                )}
              </span>
              {plan?.updatedAt !== undefined && (
                <span>{formatUpdatedAgo(now - plan.updatedAt, language)}</span>
              )}
            </div>
            <div
              className="h-1 overflow-hidden rounded-sm bg-muted"
              role="progressbar"
              aria-label="Plan"
              aria-valuemin={0}
              aria-valuemax={totalTasks}
              aria-valuenow={completedTasks}
            >
              <span
                className="block h-full w-full origin-left scale-x-(--plan-progress) bg-status-running transition-transform motion-reduce:transition-none"
                style={
                  {
                    "--plan-progress": String(completedTasks / totalTasks),
                  } as CSSProperties
                }
              />
            </div>
          </div>
        )}

        {parentFailed && (
          <AgentFailureDetail
            key={conversation.id}
            failure={parent.cliStatus?.failure}
            t={t}
            className="mt-2.5"
          />
        )}

        {parentResumePending && (
          <div
            role="status"
            data-iori-board-parent-status="resume-pending"
            className="mt-2.5 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-2.5 py-1.5 text-xs text-foreground"
          >
            {t(
              parent?.cliResumeReason === "exit"
                ? "The CLI has exited"
                : "The CLI was interrupted",
            )}
          </div>
        )}
      </div>
    </header>
  );
}
