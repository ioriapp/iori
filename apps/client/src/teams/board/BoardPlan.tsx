import { useRef, useSyncExternalStore, type RefObject } from "react";
import { Activity, Check, ListTodo, X } from "lucide-react";
import type {
  BoardAgent,
  ConversationPlan,
  PlanActivity,
  PlanTask,
} from "@iori/protocol";
import { cn } from "cn";
import { CliIcon } from "../../CliIcon.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { ItemButton } from "../../components/ui/item-button.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../../components/ui/tooltip.tsx";
import {
  activityDateLabel,
  clockTimeOf,
  describePlanActivity,
  groupActivityByDate,
  timeOf,
} from "../board-i18n.ts";
import { TaskStatus } from "../history/TaskHistoryStatus.tsx";
import { ExecutionItems } from "./BoardAgentRow.tsx";
import {
  agentState,
  defaultDelegationGroup,
  groupAgentsByTask,
  groupStatus,
  isAttentionAgent,
  labelDelegations,
  type BoardPlanPartitions,
  type GroupedBoardAgent,
} from "./board-state.tsx";

const graphemeSegmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;

function splitTitleForInlineBadge(title: string): [string, string] {
  const trimmed = title.trimEnd();
  const segments = graphemeSegmenter
    ? Array.from(graphemeSegmenter.segment(trimmed), (item) => item.segment)
    : Array.from(trimmed);
  let kept = 0;
  let index = segments.length;
  while (index > 0 && kept < 2) {
    index -= 1;
    if (!/^\s+$/u.test(segments[index]!)) kept += 1;
  }
  return [segments.slice(0, index).join(""), segments.slice(index).join("")];
}

function TaskStateIcon({
  state,
}: {
  state:
    | "done"
    | "cancelled"
    | "failed"
    | "blocked"
    | "reported"
    | "in_progress"
    | "pending";
}) {
  return (
    <span
      aria-hidden="true"
      className="flex h-5 w-3.5 shrink-0 items-center justify-center"
    >
      {state === "done" ? (
        <Check className="size-3.5 text-status-complete" strokeWidth={2.25} />
      ) : state === "cancelled" ? (
        <X className="size-3.5 text-muted-foreground" strokeWidth={2} />
      ) : state === "failed" ? (
        <X className="size-3.5 text-status-failed-text" strokeWidth={2.25} />
      ) : state === "blocked" ? (
        <span className="inline-block size-2 rounded-full bg-status-waiting" />
      ) : state === "reported" ? (
        <span className="inline-block size-2 rounded-full bg-status-complete" />
      ) : state === "in_progress" ? (
        <span className="status-dot-pulse inline-block size-2 rounded-full bg-status-running" />
      ) : (
        <span className="inline-block size-2 rounded-full border border-dashed border-status-stopped" />
      )}
    </span>
  );
}

function TitleWithAddedBadge({
  title,
  added,
  lineThrough,
  t,
}: {
  title: string;
  added: boolean;
  lineThrough?: boolean;
  t: (key: string) => string;
}) {
  if (!added) {
    return lineThrough ? <span className="line-through">{title}</span> : title;
  }
  const [head, tail] = splitTitleForInlineBadge(title);
  return (
    <>
      <span className={cn(lineThrough && "line-through")}>{head}</span>
      <span className="whitespace-nowrap">
        <span className={cn(lineThrough && "line-through")}>{tail}</span>
        <Badge
          variant="outline"
          className="ml-1.5 inline-flex h-4 px-1 align-middle text-2xs font-normal text-muted-foreground"
        >
          {t("Added")}
        </Badge>
      </span>
    </>
  );
}

const directHistoryQuery = globalThis.matchMedia?.(
  "(hover: hover) and (pointer: fine)",
);

function subscribeDirectHistory(listener: () => void) {
  directHistoryQuery?.addEventListener("change", listener);
  return () => directHistoryQuery?.removeEventListener("change", listener);
}

/** Separate buttons per delegation need a pointer that can hover and aim. */
function useDirectHistory() {
  return useSyncExternalStore(
    subscribeDirectHistory,
    () => directHistoryQuery?.matches ?? false,
  );
}

type OpenHistory = (agent: BoardAgent, trigger: HTMLButtonElement) => void;
type Delegation = ReturnType<typeof labelDelegations>[number];

function DelegationIcon({
  host,
  group,
  t,
}: {
  host: string;
  group: GroupedBoardAgent;
  t: (key: string) => string;
}) {
  const agent = group.primary;
  return agent.cli ? (
    <CliIcon hostKey={host} cli={agent.cli} size={14} />
  ) : (
    <span
      aria-hidden="true"
      className="inline-flex size-3.5 shrink-0 items-center justify-center"
    >
      <TaskStatus t={t} iconOnly status={groupStatus(group)} />
    </span>
  );
}

/** One line for who and how it is going, one for what it runs on. */
function DelegationDescription({
  delegation: { group, label },
  t,
}: {
  delegation: Delegation;
  t: (key: string) => string;
}) {
  const { model, effort, difficulty } = group.primary;
  return (
    <span className="flex min-w-0 flex-col wrap-anywhere">
      <span>{[label, t(groupStatus(group))].join(" · ")}</span>
      {(model || effort || difficulty) && (
        <span className="text-2xs opacity-75">
          <ExecutionItems
            model={model}
            effort={effort}
            difficulty={difficulty}
            t={t}
          />
        </span>
      )}
    </span>
  );
}

// These buttons appear only for a pointer that can hover and aim, so a narrow
// window does not reserve a touch target that moves them below the first line.
const ROW_BUTTON = "my-0 after:min-h-0";

function DelegationButtons({
  host,
  delegations,
  t,
  onHistory,
}: {
  host: string;
  delegations: Delegation[];
  t: (key: string) => string;
  onHistory: OpenHistory;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const visible =
    delegations.length > 3 ? delegations.slice(0, 2) : delegations;
  const more = delegations.slice(visible.length);
  return (
    <div className="flex shrink-0 items-center py-0.5 pr-1">
      {visible.map((delegation) => {
        const { group, order, label } = delegation;
        return (
          <Tooltip key={group.taskId}>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size={order ? "xs" : "icon-xs"}
                className={cn(
                  ROW_BUTTON,
                  order &&
                    "gap-0.5 px-1 text-2xs tabular-nums text-muted-foreground hover:text-foreground",
                )}
                data-iori-action="board-plan-cli-history"
                data-iori-task-id={group.taskId}
                aria-label={[label, t(groupStatus(group))].join(" · ")}
                onClick={(event) =>
                  onHistory(group.primary, event.currentTarget)
                }
              >
                <DelegationIcon host={host} group={group} t={t} />
                {order}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <DelegationDescription delegation={delegation} t={t} />
            </TooltipContent>
          </Tooltip>
        );
      })}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={moreRef}
              type="button"
              variant="ghost"
              size="xs"
              className={cn(
                ROW_BUTTON,
                "px-1 text-2xs tabular-nums text-muted-foreground hover:text-foreground",
              )}
              data-iori-action="board-plan-more-history"
              aria-label={`${t("Task history")} +${more.length}`}
            >
              +{more.length}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-w-80">
            {more.map((delegation) => (
              <DropdownMenuItem
                key={delegation.group.taskId}
                data-iori-task-id={delegation.group.taskId}
                onSelect={() => {
                  if (moreRef.current)
                    onHistory(delegation.group.primary, moreRef.current);
                }}
              >
                <DelegationIcon host={host} group={delegation.group} t={t} />
                <DelegationDescription delegation={delegation} t={t} />
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function PlanTaskRow({
  task,
  assigned,
  activeGroupTaskIds,
  highlighted,
  directHistory,
  host,
  t,
  cliNames,
  onHighlightPlanTask,
  onHistory,
}: {
  task: PlanTask;
  assigned: BoardAgent[];
  activeGroupTaskIds: ReadonlySet<string>;
  highlighted: boolean;
  directHistory: boolean;
  host: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  onHighlightPlanTask: (taskNumber: number | undefined) => void;
  onHistory: OpenHistory;
}) {
  const groups = groupAgentsByTask(assigned);
  const delegations = labelDelegations(groups, cliNames, t);
  const defaultGroup = defaultDelegationGroup(groups, activeGroupTaskIds);
  const cancelled = task.state === "cancelled";
  const latest = assigned.reduce<BoardAgent | undefined>(
    (newest, agent) =>
      !newest || agent.createdAt > newest.createdAt ? agent : newest,
    undefined,
  );
  const visualState =
    task.state === "done" || cancelled
      ? task.state
      : groups.some((group) => isAttentionAgent(group.primary))
        ? "blocked"
        : groups.some((group) => group.primary.state === "failed")
          ? "failed"
          : latest && agentState(latest) === "Reported"
            ? "reported"
            : task.state;

  const content = (
    <>
      <TaskStateIcon state={visualState} />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="min-w-12 shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
          {t("Task {number}").replace("{number}", String(task.number))}
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 text-sm leading-snug wrap-anywhere",
            task.state === "done" || cancelled
              ? "text-muted-foreground"
              : "text-foreground",
            task.state === "in_progress" && "font-semibold",
          )}
        >
          <TitleWithAddedBadge
            title={task.title}
            added={task.added}
            lineThrough={cancelled}
            t={t}
          />
          {cancelled && task.reason ? ` · ${task.reason}` : ""}
        </span>
      </span>
    </>
  );

  return (
    <div
      data-iori-plan-task={task.number}
      onPointerEnter={(event) => {
        if (
          groups.length > 0 &&
          event.pointerType === "mouse" &&
          globalThis.matchMedia?.("(hover: hover)").matches
        ) {
          onHighlightPlanTask(task.number);
        }
      }}
      onPointerLeave={() => onHighlightPlanTask(undefined)}
      onFocus={(event) => {
        if (
          groups.length > 0 &&
          event.target instanceof HTMLElement &&
          event.target.matches(":focus-visible")
        ) {
          onHighlightPlanTask(task.number);
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          onHighlightPlanTask(undefined);
        }
      }}
      className={cn(
        "rounded-xs py-1 transition-colors",
        highlighted && "bg-accent/55",
      )}
    >
      {defaultGroup ? (
        <div className="flex min-w-0 items-start">
          <ItemButton
            kind="row"
            data-iori-action="board-plan-task-history"
            title={t("Task history")}
            onClick={(event) =>
              onHistory(defaultGroup.primary, event.currentTarget)
            }
            className={cn(
              "flex-1 items-start gap-2 rounded-xs px-1.5 py-1 [@media(pointer:coarse)]:min-h-11",
              !highlighted && "hover:bg-muted/70",
            )}
          >
            {content}
            {!directHistory && (
              <span className="flex h-5 shrink-0 items-center gap-1 pl-1">
                {groups.slice(0, 3).map((group) => (
                  <DelegationIcon
                    key={group.taskId}
                    host={host}
                    group={group}
                    t={t}
                  />
                ))}
                {groups.length > 3 && (
                  <span className="text-2xs tabular-nums text-muted-foreground">
                    +{groups.length - 3}
                  </span>
                )}
              </span>
            )}
          </ItemButton>
          {directHistory && (
            <DelegationButtons
              host={host}
              delegations={delegations}
              t={t}
              onHistory={onHistory}
            />
          )}
        </div>
      ) : (
        <div className="flex min-w-0 items-start gap-2 px-1.5 py-1">
          {content}
        </div>
      )}
      {task.state === "in_progress" && task.checkpoint && (
        <p
          title={task.checkpoint}
          className="mt-0.5 line-clamp-2 pr-1.5 pl-7 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground wrap-anywhere"
        >
          {task.checkpoint}
        </p>
      )}
    </div>
  );
}

export function BoardPlan({
  conversationId,
  scrollRef,
  plan,
  partitions,
  activeGroupTaskIds,
  host,
  language,
  t,
  cliNames,
  isTwoColumn,
  highlightedPlanTask,
  showCompleted,
  showCancelled,
  showActivity,
  className,
  onToggleCompleted,
  onToggleCancelled,
  onToggleActivity,
  onHighlightPlanTask,
  onHistory,
}: {
  conversationId: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  plan: ConversationPlan | undefined;
  partitions: BoardPlanPartitions;
  activeGroupTaskIds: ReadonlySet<string>;
  host: string;
  language: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  isTwoColumn: boolean;
  highlightedPlanTask: number | undefined;
  showCompleted: boolean;
  showCancelled: boolean;
  showActivity: boolean;
  className?: string;
  onToggleCompleted: (open: boolean) => void;
  onToggleCancelled: (open: boolean) => void;
  onToggleActivity: (open: boolean) => void;
  onHighlightPlanTask: (taskNumber: number | undefined) => void;
  onHistory: OpenHistory;
}) {
  const isJapanese = language.toLowerCase().startsWith("ja");
  const directHistory = useDirectHistory();
  const activity = plan?.activity ?? [];
  const activityGroups = groupActivityByDate(activity);
  const { doneTasks, inProgressTasks, pendingTasks, cancelledTasks } =
    partitions;
  const collapseDone =
    !isTwoColumn &&
    doneTasks.length > 0 &&
    (inProgressTasks.length > 0 || pendingTasks.length > 0);
  const remainingTasks = [...inProgressTasks, ...pendingTasks];

  const renderTask = (task: PlanTask) => (
    <PlanTaskRow
      key={`${conversationId}:${task.number}`}
      task={task}
      assigned={partitions.agentsByPlan.get(task.number) ?? []}
      activeGroupTaskIds={activeGroupTaskIds}
      highlighted={highlightedPlanTask === task.number}
      directHistory={directHistory}
      host={host}
      t={t}
      cliNames={cliNames}
      onHighlightPlanTask={onHighlightPlanTask}
      onHistory={onHistory}
    />
  );

  const renderActivity = (event: PlanActivity, sourceIndex: number) => {
    const entry = describePlanActivity(event, t);
    return (
      <article
        key={`${event.at}-${sourceIndex}`}
        data-iori-board-activity-item={event.kind}
        className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 pl-3 text-xs leading-5"
      >
        <span className="-ml-3 inline-flex max-w-full shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <time
            dateTime={new Date(event.at).toISOString()}
            title={timeOf(event.at, language)}
            className={cn(
              "shrink-0 whitespace-nowrap font-mono leading-5 tabular-nums text-muted-foreground",
              isJapanese ? "min-w-10" : "min-w-16",
            )}
          >
            {clockTimeOf(event.at, language)}
          </time>
          <span className="font-medium leading-5 text-foreground wrap-anywhere">
            {entry.subject && (
              <span className="mr-1.5 inline-block min-w-12 tabular-nums">
                {entry.subject}
              </span>
            )}
            <span>{entry.label}</span>
          </span>
          {event.request && (
            <Badge
              variant="outline"
              className="h-4 px-1 text-2xs font-normal text-muted-foreground"
            >
              {t("Your request")}
            </Badge>
          )}
        </span>
        {entry.body && (
          <p
            className={cn(
              "min-w-0 max-w-full shrink-0 text-xs leading-5 whitespace-pre-wrap text-muted-foreground wrap-anywhere",
              entry.body.includes("\n") && "basis-full",
            )}
          >
            {entry.body}
          </p>
        )}
      </article>
    );
  };

  return (
    <section
      data-iori-board-plan=""
      className={cn(
        "flex min-w-0 flex-col",
        isTwoColumn ? "min-h-0" : "px-4 pt-3 pb-6 @3xl:px-6",
        className,
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 bg-background pb-2",
          isTwoColumn
            ? "px-4 pt-3 @3xl:pl-6 [@container(min-width:45rem)]:pr-4"
            : "mb-1",
        )}
      >
        <h2 className="flex items-center gap-1.5 font-heading text-xs font-semibold text-muted-foreground">
          <ListTodo className="size-3.5" aria-hidden="true" />
          <span>Plan</span>
          <span className="font-normal tabular-nums">
            {partitions.tasks.length}
          </span>
        </h2>
      </div>

      <div
        ref={scrollRef}
        className={cn(
          isTwoColumn &&
            "px-4 pt-1 pb-6 @3xl:pl-6 [@container(min-width:45rem)]:pr-4 [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:flex-1 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-y-auto [@container(min-width:45rem)]:[@container(min-height:600px)]:[scrollbar-gutter:stable]",
        )}
      >
        {partitions.hasPlanTasks && (
          <TooltipProvider>
            <div className="flex flex-col">
              {collapseDone && (
                <Collapsible
                  open={showCompleted}
                  onOpenChange={onToggleCompleted}
                >
                  <CollapsibleTrigger asChild>
                    <ItemButton
                      kind="row"
                      data-iori-action="board-completed-tasks"
                      aria-expanded={showCompleted}
                      className="w-full items-center gap-1.5 rounded-xs px-1.5 py-2 text-xs text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11"
                    >
                      <CollapsibleChevron open={showCompleted} />
                      <span>
                        {t("{count} Finished").replace(
                          "{count}",
                          String(doneTasks.length),
                        )}
                      </span>
                    </ItemButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div>{doneTasks.map(renderTask)}</div>
                  </CollapsibleContent>
                </Collapsible>
              )}

              {(!collapseDone ? partitions.orderedTasks : remainingTasks)
                .length > 0 && (
                <div>
                  {(!collapseDone
                    ? partitions.orderedTasks
                    : remainingTasks
                  ).map(renderTask)}
                </div>
              )}

              {cancelledTasks.length > 0 && (
                <Collapsible
                  open={showCancelled}
                  onOpenChange={onToggleCancelled}
                >
                  <CollapsibleTrigger asChild>
                    <ItemButton
                      kind="row"
                      data-iori-action="board-cancelled"
                      aria-expanded={showCancelled}
                      className={cn(
                        "w-full items-center gap-1.5 rounded-xs px-1.5 py-2 text-xs text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11",
                        partitions.orderedTasks.length > 0 && "mt-1",
                      )}
                    >
                      <CollapsibleChevron open={showCancelled} />
                      <span>
                        {t("{count} Cancelled").replace(
                          "{count}",
                          String(cancelledTasks.length),
                        )}
                      </span>
                    </ItemButton>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div>{cancelledTasks.map(renderTask)}</div>
                  </CollapsibleContent>
                </Collapsible>
              )}
            </div>
          </TooltipProvider>
        )}

        {activityGroups.length > 0 && (
          <Collapsible open={showActivity} onOpenChange={onToggleActivity}>
            <CollapsibleTrigger asChild>
              <ItemButton
                kind="row"
                data-iori-action="board-activity"
                aria-expanded={showActivity}
                className={cn(
                  "w-full items-center gap-1.5 rounded-xs px-1.5 py-2 text-xs font-medium text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11",
                  partitions.hasPlanTasks && "mt-3",
                )}
              >
                <CollapsibleChevron open={showActivity} />
                <Activity className="size-3.5" aria-hidden="true" />
                <span>{t("Activity")}</span>
                <span className="font-normal tabular-nums">
                  {activity.length}
                </span>
              </ItemButton>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div
                data-iori-board-activity=""
                className="flex flex-col gap-5 pt-2 pb-1"
              >
                {activityGroups.map((group) => (
                  <div
                    key={group.key}
                    data-iori-board-activity-date={group.key}
                    className="flex flex-col gap-3"
                  >
                    <h3 className="text-2xs font-medium text-muted-foreground">
                      {activityDateLabel(group.at, language)}
                    </h3>
                    <div className="space-y-2">
                      {group.items.map(({ event, sourceIndex }) =>
                        renderActivity(event, sourceIndex),
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </section>
  );
}
