import { ItemButton } from "../../components/ui/item-button.tsx";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Activity, Check, ListTodo, X } from "lucide-react";
import type {
  BoardAgent,
  BoardConversation,
  PlanActivity,
} from "@iori/protocol";
import { cn } from "cn";
import { Badge } from "../../components/ui/badge.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
import type { OpenTeamTerminal } from "../TaskHistory.tsx";
import { timeOf } from "../board-i18n.ts";
import {
  agentDuration,
  agentState,
  formatRoleLabel,
  formatUpdatedAgo,
} from "./board-state.tsx";

export function BoardPlan({
  conversation,
  agents,
  now,
  language,
  t,
  className,
  onOpenTerminal,
}: {
  conversation: BoardConversation;
  agents: BoardAgent[];
  now: number;
  language: string;
  t: (key: string) => string;
  className?: string;
  onOpenTerminal: OpenTeamTerminal;
}) {
  const [showGoal, setShowGoal] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  const goalArea = useRef<HTMLDivElement>(null);
  const previousGoal = useRef<HTMLParagraphElement>(null);
  const revealPreviousGoal = useCallback(() => {
    if (showGoal && goalArea.current && previousGoal.current) {
      // Scroll only the goal area. Short goals stop at its bottom edge.
      goalArea.current.scrollTop = previousGoal.current.offsetTop;
    }
  }, [showGoal]);
  // With reduced motion the content opens without an animationend event.
  useLayoutEffect(revealPreviousGoal, [revealPreviousGoal]);

  const plan = conversation.plan;
  const tasks = ["done", "in_progress", "pending"].flatMap(
    (state) => plan?.tasks.filter((task) => task.state === state) ?? [],
  );
  const cancelledTasks =
    plan?.tasks.filter((task) => task.state === "cancelled") ?? [];
  const completed = tasks.filter((task) => task.state === "done").length;
  const activity = [...(plan?.activity ?? [])].reverse();
  const goalUpdate = activity.find((entry) => entry.kind === "goal");

  const taskNumber = (number: number) =>
    t("Task {number}").replace("{number}", String(number));
  const revisions = (count: number) =>
    t("Revisions {count}").replace("{count}", String(count));

  const renderActivity = (event: PlanActivity, index: number) => {
    const note =
      event.by === "host"
        ? t("Started when delegated")
        : event.request
          ? t("Your request")
          : undefined;
    const subject =
      event.task !== undefined
        ? taskNumber(event.task)
        : event.kind === "goal"
          ? t("Goal")
          : undefined;
    return (
      <p
        key={`${event.at}-${index}`}
        className="flex gap-2.5 text-xs leading-relaxed text-muted-foreground"
      >
        <time className="shrink-0 tabular-nums">
          {timeOf(event.at, language)}
        </time>
        <span className="min-w-0 wrap-anywhere">
          {note && (
            <Badge
              variant="outline"
              className="mr-1.5 h-4 px-1 align-middle text-2xs font-normal text-muted-foreground"
            >
              {note}
            </Badge>
          )}
          {[subject, activityDetails(event, t)].filter(Boolean).join(" · ")}
        </span>
      </p>
    );
  };

  const header = (
    <header
      className={cn(
        // Allow 4.5rem for goal text below the headings and above the progress bar.
        "flex shrink-0 flex-col @3xl/tall-board:max-h-[max(38%,10rem)]",
        (tasks.length > 0 || cancelledTasks.length > 0 || plan?.goal) &&
          "border-border @3xl/tall-board:border-b",
      )}
    >
      <h2 className="mb-3 hidden shrink-0 items-center gap-2 px-4 font-heading text-sm font-semibold text-foreground @xl:flex @3xl:px-6">
        <ListTodo
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        Plan
      </h2>

      {plan?.goal && (
        <div
          ref={goalArea}
          className="relative mb-2.5 px-4 pb-1 @3xl:px-6 @3xl/tall-board:overflow-y-auto"
        >
          <strong className="text-2xs font-medium text-muted-foreground">
            {t("Goal")}
          </strong>
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap text-foreground wrap-anywhere">
            {plan.goal}
          </p>
          {plan.updatedAt !== undefined && (
            <p className="mt-1 text-2xs tabular-nums text-muted-foreground">
              {formatUpdatedAgo(now - plan.updatedAt, language)}
            </p>
          )}
          {goalUpdate?.request && goalUpdate.previousGoal?.trim() && (
            <Collapsible open={showGoal} onOpenChange={setShowGoal}>
              <CollapsibleTrigger asChild>
                <ItemButton
                  kind="inline"
                  aria-expanded={showGoal}
                  className="mt-1 inline-flex items-center gap-1 text-left text-2xs text-muted-foreground underline underline-offset-3 transition-colors hover:text-foreground [@media(pointer:coarse)]:min-h-10"
                >
                  <CollapsibleChevron open={showGoal} />
                  {t("Goal updated after your request")} ·{" "}
                  {timeOf(goalUpdate.at, language)}
                </ItemButton>
              </CollapsibleTrigger>
              <CollapsibleContent onAnimationEnd={revealPreviousGoal}>
                <p
                  ref={previousGoal}
                  className="mt-1.5 text-2xs leading-relaxed whitespace-pre-wrap text-muted-foreground wrap-anywhere"
                >
                  {t("Previous goal")} · {goalUpdate.previousGoal}
                </p>
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      )}

      {tasks.length > 0 && (
        <div
          className="mx-4 mb-3 h-1 shrink-0 overflow-hidden rounded-sm bg-muted @3xl:mx-6"
          role="progressbar"
          aria-label="Plan"
          aria-valuemin={0}
          aria-valuemax={tasks.length}
          aria-valuenow={completed}
        >
          <span
            className="block h-full w-full origin-left bg-status-running transition-transform motion-reduce:transition-none"
            style={{
              transform: `scaleX(${tasks.length ? completed / tasks.length : 0})`,
            }}
          />
        </div>
      )}
    </header>
  );

  const content = (
    <>
      {!plan?.goal && tasks.length === 0 && cancelledTasks.length === 0 && (
        <p className="py-4 text-xs text-muted-foreground">{t("No plan yet")}</p>
      )}
      {tasks.length > 0 && (
        <div className="divide-y divide-border-subtle border-t border-border-subtle @3xl/tall-board:border-t-0">
          {tasks.map((task) => {
            const assigned = agents.filter(
              (agent) => agent.plan === task.number,
            );
            const latest = assigned.reduce<BoardAgent | undefined>(
              (newest, agent) =>
                !newest || agent.createdAt > newest.createdAt ? agent : newest,
              undefined,
            );
            const blocked = assigned.find(
              (agent) =>
                ["Question", "Approval", "Not responding"].includes(
                  agentState(agent),
                ) ||
                (agent.state === "waiting" && agent.waiting === "candidates"),
            );
            const current = blocked ?? latest;
            const state =
              task.state === "done"
                ? "done"
                : blocked
                  ? "blocked"
                  : latest?.state === "failed"
                    ? "failed"
                    : latest && agentState(latest) === "Reported"
                      ? "reported"
                      : task.state;

            return (
              <ItemButton
                kind="row"
                key={task.number}
                data-iori-plan-task={task.number}
                onClick={() =>
                  current?.terminalId
                    ? onOpenTerminal(current.terminalId, { child: current })
                    : onOpenTerminal(conversation.terminalId)
                }
                className="w-full items-start gap-2.5 rounded-xs px-1.5 py-2 [@media(hover:hover)]:hover:bg-accent/50 [@media(pointer:coarse)]:min-h-11"
              >
                <span
                  aria-hidden="true"
                  className="mt-1 flex size-3.5 shrink-0 items-center justify-center"
                >
                  {state === "done" ? (
                    <Check
                      className="size-3.5 text-status-complete"
                      strokeWidth={2.25}
                    />
                  ) : state === "failed" ? (
                    <X
                      className="size-3.5 text-status-failed-text"
                      strokeWidth={2.25}
                    />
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
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 flex-wrap items-baseline gap-1.5">
                    <span
                      className={cn(
                        "text-sm wrap-anywhere",
                        state === "done"
                          ? "text-muted-foreground"
                          : "text-foreground",
                        state === "in_progress" && "font-medium",
                      )}
                    >
                      {task.title}
                    </span>
                    {current &&
                      (state === "blocked" || state === "reported") && (
                        <Badge
                          variant={state === "blocked" ? "waiting" : "neutral"}
                        >
                          {t(
                            current.waiting === "candidates"
                              ? "No candidate"
                              : agentState(current),
                          )}
                        </Badge>
                      )}
                    {task.added && (
                      <Badge
                        variant="outline"
                        className="h-4 px-1 text-2xs font-normal text-muted-foreground"
                      >
                        {t("Added")}
                      </Badge>
                    )}
                  </span>
                  <span className="text-2xs text-muted-foreground wrap-anywhere">
                    {assigned.length
                      ? assigned
                          .map((agent) =>
                            [
                              formatRoleLabel(agent, t),
                              agent.cli?.name,
                              agent.model,
                            ]
                              .filter(Boolean)
                              .join(" · "),
                          )
                          .join(" / ")
                      : "Orchestrator"}
                    {` · ${taskNumber(task.number)}`}
                  </span>
                  {task.checkpoint && (
                    <span
                      title={task.checkpoint}
                      className="truncate text-2xs text-muted-foreground"
                    >
                      {task.checkpoint}
                    </span>
                  )}
                  {assigned.some(
                    (agent) => agent.revisions || agent.decision,
                  ) && (
                    <span className="text-2xs text-muted-foreground">
                      {latest &&
                        latest.revisions > 0 &&
                        `${revisions(latest.revisions)} `}
                      {assigned
                        .filter((agent) => agent.decision)
                        .map((agent) =>
                          t(
                            agent.decision === "accept"
                              ? "Accepted"
                              : "Rejected",
                          ),
                        )
                        .join(" · ")}
                    </span>
                  )}
                </span>
                <time className="mt-0.5 shrink-0 text-2xs tabular-nums text-muted-foreground">
                  {latest ? agentDuration(latest, now) : ""}
                </time>
              </ItemButton>
            );
          })}
        </div>
      )}

      {cancelledTasks.length > 0 && (
        <Collapsible open={showCancelled} onOpenChange={setShowCancelled}>
          <CollapsibleTrigger asChild>
            <ItemButton
              kind="row"
              aria-expanded={showCancelled}
              className="mt-2 items-center gap-1.5 rounded-xs py-2 text-xs text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11"
            >
              <CollapsibleChevron open={showCancelled} />
              {t("{count} Cancelled").replace(
                "{count}",
                String(cancelledTasks.length),
              )}
            </ItemButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="space-y-1 pb-2 pl-5">
              {cancelledTasks.map((task) => (
                <p
                  key={task.number}
                  className="text-xs text-muted-foreground line-through wrap-anywhere"
                >
                  {task.title}
                  {task.reason ? ` · ${task.reason}` : ""}
                </p>
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}

      {plan && activity.length > 0 && (
        <Collapsible asChild open={showActivity} onOpenChange={setShowActivity}>
          <section className="mt-4 border-t border-border pt-3">
            <div className="mb-2 flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <Activity className="size-3.5" aria-hidden="true" />
                {t("Activity")}
              </span>
              {activity.length > 5 && (
                <CollapsibleTrigger asChild>
                  <ItemButton
                    kind="row"
                    className="items-center rounded-xs text-xs font-normal text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-10"
                  >
                    {t(showActivity ? "Show less" : "Show all")}
                  </ItemButton>
                </CollapsibleTrigger>
              )}
            </div>
            <div className="space-y-2">
              {activity.slice(0, 5).map(renderActivity)}
            </div>
            {activity.length > 5 && (
              <CollapsibleContent>
                <div className="mt-2 space-y-2">
                  {activity
                    .slice(5)
                    .map((event, index) => renderActivity(event, index + 5))}
                </div>
              </CollapsibleContent>
            )}
          </section>
        </Collapsible>
      )}
    </>
  );

  return (
    <section className={cn("pt-3 @3xl:border-r @3xl:border-border", className)}>
      {header}
      <div className="min-h-0 flex-1 px-4 pb-3 @3xl:px-6 @3xl/tall-board:overflow-y-auto @3xl/tall-board:[scrollbar-gutter:stable]">
        {content}
      </div>
    </section>
  );
}

const planActivityStateLabels: Record<
  NonNullable<PlanActivity["state"]>,
  string
> = {
  pending: "Waiting",
  in_progress: "Running",
  done: "Done",
  cancelled: "Cancelled",
};

function activityDetails(event: PlanActivity, t: (key: string) => string) {
  const parts = [
    event.title,
    event.state === undefined
      ? undefined
      : t(planActivityStateLabels[event.state]),
    event.checkpoint,
    event.reason,
  ].filter((part) => part !== undefined);
  return parts.length > 0 ? parts.join(" · ") : event.text;
}
