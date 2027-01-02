import { Terminal, Users } from "lucide-react";
import type {
  BoardAgent,
  BoardConversation,
  ChildSummary,
  PlanTask,
  TerminalSummary,
} from "@iori/protocol";
import { cn } from "cn";
import { CliIcon } from "../../CliIcon.tsx";
import { isStalledCliStatus } from "../../CliStatus.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
import { ItemButton } from "../../components/ui/item-button.tsx";
import { childFailure, elapsedTime, endedSummary } from "../board-i18n.ts";
import { TaskStatus } from "../history/TaskHistoryStatus.tsx";
import type { OpenTeamTerminal } from "../TaskHistory.tsx";
import { useBoardActivity } from "../use-board-activity.ts";
import { BoardAgentRow } from "./BoardAgentRow.tsx";
import {
  orchestratorState,
  type BoardPlanPartitions,
  type GroupedBoardAgent,
} from "./board-state.tsx";

function OrchestratorRow({
  host,
  conversation,
  activeParent,
  unassignedInProgressTasks,
  now,
  t,
  onOpenConversation,
  onJumpPlanTask,
  onHighlightPlanTask,
}: {
  host: string;
  conversation: BoardConversation;
  activeParent?: TerminalSummary;
  unassignedInProgressTasks: PlanTask[];
  now: number;
  t: (key: string) => string;
  onOpenConversation: (terminalId: string) => void;
  onJumpPlanTask: (taskNumber: number) => void;
  onHighlightPlanTask: (taskNumber: number | undefined) => void;
}) {
  const parentId = activeParent?.id ?? conversation.terminalId;
  const state = orchestratorState(activeParent);
  const running = activeParent?.cliStatus?.state === "active";
  const awaitingAnswer = state === "Approval" || state === "Question";
  const activity = useBoardActivity(
    running,
    activeParent?.cliStatus?.activity,
    awaitingAnswer,
  );
  const stalledElapsed =
    state === "Not responding" && isStalledCliStatus(activeParent?.cliStatus)
      ? elapsedTime(now - activeParent.cliStatus.stalledSince)
      : undefined;
  const failureFirstLine =
    state === "Failed"
      ? (childFailure(activeParent?.cliStatus?.failure, t)
          ?.trim()
          .split(/\r?\n/u)[0] ?? "")
      : undefined;
  const statusSummary =
    state === "Running" && activity?.kind === "tool"
      ? [activity.tool, activity.summary].filter(Boolean).join(" ") || t(state)
      : [t(state), stalledElapsed, failureFirstLine]
          .filter(Boolean)
          .join(" · ");
  const durationText = activeParent?.cliStatus?.since
    ? elapsedTime(now - activeParent.cliStatus.since)
    : "";
  const openLabel = t("Open orchestrator conversation");

  return (
    <div
      data-iori-board-orchestrator={parentId}
      className="flex min-w-0 items-start gap-2 border-b border-border px-1.5 pt-1 pb-2.5"
    >
      <span className="flex h-6 w-3.5 shrink-0 items-center justify-center mobile:h-touch pointer-coarse:h-touch">
        <TaskStatus t={t} iconOnly status={state} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <ItemButton
            kind="row"
            title={openLabel}
            onClick={() => onOpenConversation(parentId)}
            className="min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded-xs text-left hover:underline hover:underline-offset-3 mobile:min-h-touch pointer-coarse:min-h-touch"
          >
            {activeParent?.cli && (
              <>
                <span className="inline-flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
                  <CliIcon hostKey={host} cli={activeParent.cli} size={12} />
                  <span className="truncate">{activeParent.cli.name}</span>
                </span>
                <span
                  aria-hidden="true"
                  className="shrink-0 text-2xs text-muted-foreground/60"
                >
                  ·
                </span>
              </>
            )}
            <strong className="min-w-0 truncate text-xs font-medium text-foreground">
              Orchestrator
            </strong>
          </ItemButton>
          <div className="flex min-h-6 shrink-0 items-center gap-1 mobile:min-h-touch pointer-coarse:min-h-touch">
            {durationText && (
              <time className="text-2xs tabular-nums text-muted-foreground">
                {durationText}
              </time>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="text-muted-foreground hover:text-foreground"
              data-iori-action="board-orchestrator-terminal"
              aria-label={openLabel}
              title={openLabel}
              onClick={() => onOpenConversation(parentId)}
            >
              <Terminal aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            title={statusSummary}
            className={cn(
              "min-w-0 truncate text-xs leading-4",
              state === "Failed"
                ? "text-status-failed-text"
                : "text-muted-foreground",
            )}
          >
            {statusSummary}
          </span>
          {unassignedInProgressTasks.map((task) => {
            const label = t("Task {number}").replace(
              "{number}",
              String(task.number),
            );
            return (
              <ItemButton
                key={task.number}
                kind="inline"
                data-iori-action="board-agent-jump-task"
                data-iori-target-plan-task={task.number}
                title={`${label}: ${task.title}`}
                onPointerEnter={(event) => {
                  if (
                    event.pointerType === "mouse" &&
                    globalThis.matchMedia?.("(hover: hover)").matches
                  ) {
                    onHighlightPlanTask(task.number);
                  }
                }}
                onPointerLeave={() => onHighlightPlanTask(undefined)}
                onFocus={(event) => {
                  if (event.currentTarget.matches(":focus-visible"))
                    onHighlightPlanTask(task.number);
                }}
                onBlur={() => onHighlightPlanTask(undefined)}
                onClick={(event) => {
                  event.stopPropagation();
                  onJumpPlanTask(task.number);
                }}
                className="group/jump inline-flex w-fit shrink-0 items-center rounded-xs mobile:-my-1.5 mobile:min-h-touch pointer-coarse:-my-1.5 pointer-coarse:min-h-touch"
              >
                <span className="shrink-0 rounded-xs bg-muted px-1.5 py-0.5 text-2xs leading-none font-medium tabular-nums text-foreground transition-colors group-hover/jump:bg-accent">
                  {label}
                </span>
              </ItemButton>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function BoardAgents({
  host,
  parentCwd,
  conversation,
  activeParent,
  hasPlan,
  partitions,
  activeGroups,
  endedGroups,
  terminals,
  now,
  language,
  t,
  cliNames,
  highlightedAgentsTask,
  showFinished,
  className,
  onToggleFinished,
  onOpenConversation,
  onJumpPlanTask,
  onHighlightPlanTask,
  onHistory,
  onOpenTerminal,
  onOpenGit,
  onStopChild,
}: {
  host: string;
  parentCwd: string;
  conversation: BoardConversation;
  activeParent?: TerminalSummary;
  hasPlan: boolean;
  partitions: BoardPlanPartitions;
  activeGroups: GroupedBoardAgent[];
  endedGroups: GroupedBoardAgent[];
  terminals: TerminalSummary[];
  now: number;
  language: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  highlightedAgentsTask: number | undefined;
  showFinished: boolean;
  className?: string;
  onToggleFinished: (open: boolean) => void;
  onOpenConversation: (terminalId: string) => void;
  onJumpPlanTask: (taskNumber: number) => void;
  onHighlightPlanTask: (taskNumber: number | undefined) => void;
  onHistory: (agent: BoardAgent, trigger: HTMLButtonElement) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
  onStopChild?: (child: ChildSummary, taskId: string) => void;
}) {
  const activePlanNumbers = new Set<number>();
  for (const group of activeGroups) {
    if (group.primary.plan !== undefined) {
      activePlanNumbers.add(group.primary.plan);
    }
  }
  const unassignedInProgressTasks = partitions.inProgressTasks.filter(
    (task) => !activePlanNumbers.has(task.number),
  );

  const renderGroup = (group: GroupedBoardAgent) => {
    const planTask =
      group.primary.plan !== undefined
        ? partitions.taskByNumber.get(group.primary.plan)
        : undefined;
    return (
      <BoardAgentRow
        key={group.taskId}
        host={host}
        parentCwd={parentCwd}
        group={group}
        planTask={planTask}
        hasPlanTasks={partitions.hasPlanTasks}
        showTaskLink={hasPlan}
        highlighted={
          planTask !== undefined && highlightedAgentsTask === planTask.number
        }
        terminals={terminals}
        now={now}
        language={language}
        t={t}
        cliNames={cliNames}
        onJumpPlanTask={onJumpPlanTask}
        onHighlightPlanTask={onHighlightPlanTask}
        onHistory={onHistory}
        onOpenTerminal={onOpenTerminal}
        onOpenGit={onOpenGit}
        onStopChild={
          onStopChild ? (child) => onStopChild(child, group.taskId) : undefined
        }
      />
    );
  };

  return (
    <section
      data-iori-board-agents=""
      className={cn(
        "flex min-w-0 flex-col",
        hasPlan
          ? "px-4 pt-3 pb-6 @3xl:px-6 [@container(min-width:45rem)]:p-0"
          : "px-4 pt-3 pb-6 @3xl:px-6",
        className,
      )}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 bg-background pb-2",
          hasPlan
            ? "mb-1 [@container(min-width:45rem)]:mb-0 [@container(min-width:45rem)]:border-b [@container(min-width:45rem)]:border-border-subtle [@container(min-width:45rem)]:px-4 [@container(min-width:45rem)]:pt-3 @3xl:[@container(min-width:45rem)]:pr-6"
            : "mb-1",
        )}
      >
        <h2 className="flex items-center gap-1.5 font-heading text-xs font-semibold text-muted-foreground">
          <Users className="size-3.5" aria-hidden="true" />
          <span>Agents</span>
          <span className="font-normal tabular-nums">
            {activeGroups.length}
          </span>
        </h2>
      </div>

      <div
        className={cn(
          hasPlan &&
            "[@container(min-width:45rem)]:px-4 [@container(min-width:45rem)]:pt-1 [@container(min-width:45rem)]:pb-6 @3xl:[@container(min-width:45rem)]:pr-6 [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:flex-1 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-y-auto [@container(min-width:45rem)]:[@container(min-height:600px)]:[scrollbar-gutter:stable]",
        )}
      >
        <OrchestratorRow
          host={host}
          conversation={conversation}
          activeParent={activeParent}
          unassignedInProgressTasks={unassignedInProgressTasks}
          now={now}
          t={t}
          onOpenConversation={onOpenConversation}
          onJumpPlanTask={onJumpPlanTask}
          onHighlightPlanTask={onHighlightPlanTask}
        />

        {activeGroups.length > 0 && (
          <div className="divide-y divide-border-subtle">
            {activeGroups.map(renderGroup)}
          </div>
        )}

        {!hasPlan && activeGroups.length === 0 && endedGroups.length === 0 && (
          <p className="py-4 text-xs text-muted-foreground">
            {t("No agents yet")}
          </p>
        )}

        {endedGroups.length > 0 && (
          <Collapsible open={showFinished} onOpenChange={onToggleFinished}>
            <CollapsibleTrigger asChild>
              <ItemButton
                kind="row"
                data-iori-action="board-finished"
                aria-expanded={showFinished}
                className={cn(
                  "w-full items-center gap-1.5 rounded-xs px-1.5 py-2 text-xs text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11",
                  activeGroups.length > 0 && "mt-1 border-t border-border",
                )}
              >
                <CollapsibleChevron open={showFinished} />
                <span>
                  {endedSummary(
                    endedGroups.map((group) => group.primary),
                    t,
                  )}
                </span>
              </ItemButton>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="divide-y divide-border-subtle border-t border-border-subtle">
                {endedGroups.map(renderGroup)}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </section>
  );
}
