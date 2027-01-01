import { useRef, useState } from "react";
import { Activity, Check, Plus, Target, Users, X } from "lucide-react";
import type {
  BoardAgent,
  BoardConversation,
  BoardData,
  ChildSummary,
  PlanActivity,
  PlanTask,
  TerminalSummary,
} from "@iori/protocol";
import { cn } from "cn";
import { AsyncState } from "../../components/AsyncState.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { TaskHistory, type OpenTeamTerminal } from "../TaskHistory.tsx";
import {
  activityDateLabel,
  clockTimeOf,
  describePlanActivity,
  groupActivityByDate,
  timeOf,
  type ActivityEventIconKind,
} from "../board-i18n.ts";
import { BoardAgentRow } from "./BoardAgentRow.tsx";
import {
  agentState,
  groupAgentsByTask,
  isAttentionAgent,
  partitionBoardPlan,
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

function ActivityEventIcon({ icon }: { icon: ActivityEventIconKind }) {
  switch (icon) {
    case "done":
      return (
        <Check className="size-3.5 text-status-complete" strokeWidth={2.25} />
      );
    case "cancel":
      return <X className="size-3.5 text-muted-foreground" strokeWidth={2} />;
    case "add":
      return (
        <Plus className="size-3.5 text-muted-foreground" strokeWidth={2} />
      );
    case "goal":
      return (
        <Target className="size-3.5 text-muted-foreground" strokeWidth={1.75} />
      );
    case "started":
      return (
        <span className="inline-block size-2 rounded-full bg-status-running" />
      );
    case "reset":
      return (
        <span className="inline-block size-2 rounded-full border border-dashed border-status-stopped" />
      );
    case "progress":
    case "updated":
      return (
        <span className="inline-block size-1.5 rounded-full bg-muted-foreground/70" />
      );
  }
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

function SectionHeading({ title, count }: { title: string; count?: number }) {
  return (
    <h2 className="flex items-center gap-2 pb-1.5 font-heading text-xs font-semibold text-muted-foreground">
      <span>{title}</span>
      {count !== undefined && (
        <span className="font-normal tabular-nums">{count}</span>
      )}
    </h2>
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

function TaskAgentGroups({
  host,
  parentCwd,
  groups,
  nested,
  terminals,
  now,
  language,
  t,
  cliNames,
  onHistory,
  onOpenTerminal,
  onOpenGit,
  onStopChild,
}: {
  host: string;
  parentCwd: string;
  groups: GroupedBoardAgent[];
  nested?: boolean;
  terminals: TerminalSummary[];
  now: number;
  language: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  onHistory: (agent: BoardAgent, trigger: HTMLButtonElement) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
  onStopChild?: (child: ChildSummary) => void;
}) {
  if (groups.length === 0) return null;
  return (
    <div className={cn("divide-y divide-border-subtle", nested && "mt-0.5")}>
      {groups.map((group) => (
        <BoardAgentRow
          key={group.taskId}
          host={host}
          parentCwd={parentCwd}
          group={group}
          nested={nested}
          terminals={terminals}
          now={now}
          language={language}
          t={t}
          cliNames={cliNames}
          onHistory={onHistory}
          onOpenTerminal={onOpenTerminal}
          onOpenGit={onOpenGit}
          onStopChild={onStopChild}
        />
      ))}
    </div>
  );
}

function PlanTaskBlock({
  task,
  assigned,
  host,
  parentCwd,
  terminals,
  now,
  language,
  t,
  cliNames,
  onHistory,
  onOpenTerminal,
  onOpenGit,
  onStopChild,
}: {
  task: PlanTask;
  assigned: BoardAgent[];
  host: string;
  parentCwd: string;
  terminals: TerminalSummary[];
  now: number;
  language: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  onHistory: (agent: BoardAgent, trigger: HTMLButtonElement) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
  onStopChild?: (child: ChildSummary) => void;
}) {
  const groups = groupAgentsByTask(assigned);
  const taskLabel = t("Task {number}").replace("{number}", String(task.number));

  if (task.state === "cancelled") {
    return (
      <div data-iori-plan-task={task.number} className="py-2.5">
        <div className="flex min-w-0 items-start gap-2 px-1">
          <TaskStateIcon state="cancelled" />
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {taskLabel}
            </span>
            <p className="min-w-0 flex-1 text-sm leading-snug text-muted-foreground wrap-anywhere">
              <TitleWithAddedBadge
                title={task.title}
                added={task.added}
                lineThrough
                t={t}
              />
              {task.reason ? ` · ${task.reason}` : ""}
            </p>
          </div>
        </div>
        {groups.length > 0 && (
          <TaskAgentGroups
            host={host}
            parentCwd={parentCwd}
            groups={groups}
            nested
            terminals={terminals}
            now={now}
            language={language}
            t={t}
            cliNames={cliNames}
            onHistory={onHistory}
            onOpenTerminal={onOpenTerminal}
            onOpenGit={onOpenGit}
            onStopChild={onStopChild}
          />
        )}
      </div>
    );
  }

  const latest = assigned.reduce<BoardAgent | undefined>(
    (newest, agent) =>
      !newest || agent.createdAt > newest.createdAt ? agent : newest,
    undefined,
  );
  const blocked = groups.find((group) => isAttentionAgent(group.primary));
  const hasFailed = groups.some((group) => group.primary.state === "failed");
  const visualState =
    task.state === "done"
      ? "done"
      : blocked
        ? "blocked"
        : hasFailed
          ? "failed"
          : latest && agentState(latest) === "Reported"
            ? "reported"
            : task.state === "in_progress"
              ? "in_progress"
              : "pending";

  return (
    <div data-iori-plan-task={task.number} className="py-2.5">
      <div className="flex min-w-0 items-start gap-2 px-1">
        <TaskStateIcon state={visualState} />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {taskLabel}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 text-sm leading-snug wrap-anywhere",
                task.state === "done"
                  ? "text-muted-foreground"
                  : "text-foreground",
                task.state === "in_progress" && "font-semibold",
              )}
            >
              <TitleWithAddedBadge
                title={task.title}
                added={task.added}
                t={t}
              />
            </span>
          </div>
          {task.checkpoint && (
            <p className="mt-1 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground wrap-anywhere">
              {task.checkpoint}
            </p>
          )}
        </div>
      </div>

      {groups.length > 0 && (
        <TaskAgentGroups
          host={host}
          parentCwd={parentCwd}
          groups={groups}
          nested
          terminals={terminals}
          now={now}
          language={language}
          t={t}
          cliNames={cliNames}
          onHistory={onHistory}
          onOpenTerminal={onOpenTerminal}
          onOpenGit={onOpenGit}
          onStopChild={onStopChild}
        />
      )}
    </div>
  );
}

export function BoardList({
  host,
  parentCwd,
  conversation,
  terminals,
  agents,
  roles,
  cliNames,
  now,
  language,
  t,
  onOpenTerminal,
  onOpenGit,
  onStopChild,
}: {
  host: string;
  parentCwd: string;
  conversation: BoardConversation;
  terminals: TerminalSummary[];
  agents: BoardAgent[];
  roles: BoardData["roles"];
  cliNames: Readonly<Record<string, string>>;
  now: number;
  language: string;
  t: (key: string) => string;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
  onStopChild?: (child: ChildSummary) => void;
}) {
  const sectionRef = useRef<HTMLDivElement>(null);
  const [history, setHistory] = useState<{
    agent: BoardAgent;
    trigger: HTMLButtonElement;
    openId: number;
  }>();

  const openHistory = (agent: BoardAgent, trigger: HTMLButtonElement) =>
    setHistory({ agent, trigger, openId: performance.now() });

  const plan = conversation.plan;
  const partitions = partitionBoardPlan(plan, agents);
  const activityGroups = groupActivityByDate(plan?.activity ?? []);
  const otherGroups = groupAgentsByTask(partitions.otherAgents);
  const allGroups = groupAgentsByTask(agents);
  const visibleRoles = roles.filter(
    (role) => role.limit !== "" || role.waiting > 0,
  );
  const isJapanese = language.toLowerCase().startsWith("ja");

  const renderRoles = () =>
    visibleRoles.map((role) => (
      <span key={role.name} className="inline-flex items-center gap-1">
        <span>{role.name}</span>
        <strong className="font-medium text-foreground">
          {role.used}
          {role.limit !== "" ? `/${role.limit}` : ""}
        </strong>
        {role.waiting > 0 && (
          <span>
            {" · "}
            {t("{count} Waiting").replace("{count}", String(role.waiting))}
          </span>
        )}
      </span>
    ));

  const renderActivity = (event: PlanActivity, sourceIndex: number) => {
    const entry = describePlanActivity(event, t);
    return (
      <article
        key={`${event.at}-${sourceIndex}`}
        data-iori-board-activity-item={event.kind}
        className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-5"
      >
        <span className="inline-flex max-w-full shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5">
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
          <span
            aria-hidden="true"
            className="flex h-5 w-3.5 shrink-0 items-center justify-center"
          >
            <ActivityEventIcon icon={entry.icon} />
          </span>
          <span className="font-medium leading-5 text-foreground wrap-anywhere">
            {entry.subject && (
              <span className="mr-1.5 tabular-nums">{entry.subject}</span>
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

  const mainTimeline = !partitions.hasPlanTasks ? (
    agents.length === 0 ? (
      <AsyncState
        mode="empty"
        t={t}
        className="border-y-0"
        emptyIcon={<Users className="size-4" aria-hidden="true" />}
        emptyTitle={t("No agents yet")}
        errorTitle={t("Could not load Board")}
      >
        {null}
      </AsyncState>
    ) : (
      <section className="divide-y divide-border-subtle">
        <TaskAgentGroups
          host={host}
          parentCwd={parentCwd}
          groups={allGroups}
          terminals={terminals}
          now={now}
          language={language}
          t={t}
          cliNames={cliNames}
          onHistory={openHistory}
          onOpenTerminal={onOpenTerminal}
          onOpenGit={onOpenGit}
          onStopChild={onStopChild}
        />
      </section>
    )
  ) : (
    <>
      <section className="divide-y divide-border">
        {partitions.tasks.map((task) => (
          <PlanTaskBlock
            key={task.number}
            task={task}
            assigned={partitions.agentsByPlan.get(task.number) ?? []}
            host={host}
            parentCwd={parentCwd}
            terminals={terminals}
            now={now}
            language={language}
            t={t}
            cliNames={cliNames}
            onHistory={openHistory}
            onOpenTerminal={onOpenTerminal}
            onOpenGit={onOpenGit}
            onStopChild={onStopChild}
          />
        ))}
      </section>

      {otherGroups.length > 0 && (
        <section>
          <SectionHeading title={t("Other")} count={otherGroups.length} />
          <div className="divide-y divide-border-subtle border-t border-border-subtle">
            <TaskAgentGroups
              host={host}
              parentCwd={parentCwd}
              groups={otherGroups}
              terminals={terminals}
              now={now}
              language={language}
              t={t}
              cliNames={cliNames}
              onHistory={openHistory}
              onOpenTerminal={onOpenTerminal}
              onOpenGit={onOpenGit}
              onStopChild={onStopChild}
            />
          </div>
        </section>
      )}
    </>
  );

  return (
    <>
      <div
        ref={sectionRef}
        data-iori-board-main=""
        className="flex flex-1 flex-col px-4 pt-3 pb-8 @3xl:px-6"
      >
        <div className="mx-auto flex w-full max-w-240 flex-1 flex-col gap-5">
          {visibleRoles.length > 0 && (
            <div
              data-iori-board-roles="inline"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border-subtle pb-2.5 text-xs tabular-nums text-muted-foreground"
            >
              {renderRoles()}
            </div>
          )}

          {mainTimeline}

          {activityGroups.length > 0 && (
            <section
              data-iori-board-activity=""
              className="flex flex-col gap-4 border-t border-border pt-4"
            >
              <h2 className="flex items-center gap-1.5 font-heading text-xs font-semibold text-muted-foreground">
                <Activity className="size-3.5" aria-hidden="true" />
                <span>{t("Activity")}</span>
              </h2>
              <div className="flex flex-col gap-5">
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
            </section>
          )}
        </div>
      </div>

      {history && history.agent.conversation === conversation.id && (
        <TaskHistory
          key={history.openId}
          host={host}
          taskId={history.agent.task}
          childId={history.agent.id}
          parentTerminalId={history.agent.parentTerminalId}
          title={history.agent.title}
          trigger={history.trigger}
          onRestoreFocus={() => {
            const target = sectionRef.current?.querySelector<HTMLButtonElement>(
              `[data-iori-board-agent="${CSS.escape(history.agent.id)}"] button`,
            );
            if (!target) return false;
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: "nearest" });
            return true;
          }}
          language={language}
          onClose={() => setHistory(undefined)}
          onOpenTerminal={(id, screen) =>
            onOpenTerminal(id, screen && { ...screen, child: history.agent })
          }
        />
      )}
    </>
  );
}
