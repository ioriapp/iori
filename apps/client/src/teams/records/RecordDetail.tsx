import { ItemButton } from "../../components/ui/item-button.tsx";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { firstAcceptance } from "./comparison.ts";
import type { ComparisonAxis } from "./ComparisonChart.tsx";
import {
  candidateKey,
  taskWorkTime,
  type CandidateSummary,
  type RecordsData,
} from "@iori/protocol";
import { FlatPageHeader } from "../../components/SectionLayout.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { History } from "lucide-react";
import { TaskStatus, taskStatus } from "../history/TaskHistoryStatus.tsx";
import { useRecordedModelLabel } from "../context.tsx";
import { ChangeAmount } from "../ChangeAmount.tsx";
import { TaskHistory, type OpenTeamTerminal } from "../TaskHistory.tsx";
import {
  compactNumber,
  difficultyKey,
  elapsedTime,
  recordMeasurement,
} from "../board-i18n.ts";

export function RecordDetail({
  host,
  selected,
  split,
  axis,
  tasks,
  onOpenTerminal,
  t,
  language,
}: {
  host: string;
  selected: CandidateSummary;
  split: boolean;
  axis: ComparisonAxis;
  tasks: RecordsData["tasks"];
  onOpenTerminal: OpenTeamTerminal;
  t: (key: string) => string;
  language: string;
}) {
  const [history, setHistory] = useState<{
    task: RecordsData["tasks"][number];
    trigger: HTMLButtonElement;
    openId: number;
  }>();
  const [historyKey, setHistoryKey] = useState(selected.key);
  const scroller = useRef<HTMLElement>(null);
  if (historyKey !== selected.key) {
    setHistoryKey(selected.key);
    setHistory(undefined);
  }
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [selected.key]);
  const recordedModelLabel = useRecordedModelLabel();
  const measured = (value: string | undefined, count: number, total: number) =>
    recordMeasurement(value, count, total, language);

  const acceptance = firstAcceptance(selected);
  const showTime =
    axis === "time"
      ? selected.time !== undefined
      : selected.tokens === undefined;
  const metric = showTime
    ? selected.time !== undefined
      ? elapsedTime(selected.time)
      : undefined
    : recordMeasurement(
        selected.tokens !== undefined
          ? compactNumber(selected.tokens)
          : undefined,
        selected.measuredTokens,
        selected.agents,
        language,
        "measurement",
      );
  return (
    <aside
      ref={scroller}
      data-iori-view="record-task-list"
      className={cn(
        "min-h-0 overflow-y-auto bg-background p-4 wrap-anywhere [scrollbar-gutter:stable]",
        split ? "h-full" : "flex-1 desktop:px-6",
      )}
    >
      <FlatPageHeader
        className="pb-3.5 [&_h1]:whitespace-normal"
        title={
          <>
            {selected.role && `${selected.role} · `}
            {selected.candidate.cliName ?? selected.candidate.cli}
          </>
        }
        description={
          <>
            {recordedModelLabel(selected.candidate)}
            <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
              <span>
                {t("Tasks")}{" "}
                <strong className="font-medium text-foreground">
                  {selected.tasks}
                </strong>
              </span>
              {acceptance && (
                <span>
                  {t("First acceptance")}{" "}
                  <strong className="font-medium text-foreground">
                    {acceptance}
                  </strong>
                </span>
              )}
              {metric && (
                <span>
                  {t(showTime ? "record.time" : "Tokens")}{" "}
                  <strong className="font-medium text-foreground">
                    {metric}
                  </strong>
                </span>
              )}
            </span>
          </>
        }
      />
      <div className="divide-y divide-border-subtle">
        {tasks
          .filter((task) => selected.taskIds.includes(task.id))
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((task) => {
            const tokens = task.agents.filter((agent) => agent.tokens);
            const workTime = taskWorkTime(task);
            const metrics = [
              ...(workTime !== undefined ? [elapsedTime(workTime)] : []),
              ...(task.changes
                ? [
                    <ChangeAmount
                      key="changes"
                      changes={task.changes}
                      language={language}
                    />,
                  ]
                : []),
              ...(tokens.length > 0
                ? [
                    measured(
                      t("{count} tokens").replace(
                        "{count}",
                        compactNumber(
                          tokens.reduce(
                            (sum, agent) =>
                              sum + agent.tokens!.input + agent.tokens!.output,
                            0,
                          ),
                        ),
                      ),
                      tokens.length,
                      task.agents.length,
                    ),
                  ]
                : []),
            ];
            const handoff =
              task.agents[0]?.candidate &&
              candidateKey(task.agents[0].role, task.agents[0].candidate) !==
                selected.key;
            return (
              <article key={task.id} className="py-3.5">
                <ItemButton
                  kind="row"
                  className="w-full flex-col gap-1.5 rounded-xs text-xs [@media(hover:hover)]:hover:bg-muted/70"
                  data-iori-record-task={task.id}
                  onClick={(e) =>
                    setHistory({
                      task,
                      trigger: e.currentTarget,
                      openId: e.timeStamp,
                    })
                  }
                >
                  <span className="flex w-full items-center justify-between text-2xs tabular-nums text-muted-foreground">
                    <time>
                      {new Date(task.createdAt).toLocaleDateString(language)}
                    </time>
                    <History className="size-3.5" aria-hidden />
                  </span>
                  <strong className="text-sm font-medium text-foreground wrap-anywhere">
                    {task.title}
                    {handoff && (
                      <Badge
                        variant="secondary"
                        className="ml-2 align-middle font-normal"
                      >
                        {t("Handoff")}
                      </Badge>
                    )}
                  </strong>
                  <small className="text-2xs text-muted-foreground">
                    {task.team} ·{" "}
                    {t("Version {version}").replace(
                      "{version}",
                      String(task.version),
                    )}{" "}
                    ·{" "}
                    {t("Difficulty {difficulty}").replace(
                      "{difficulty}",
                      t(difficultyKey(task.difficulty)),
                    )}{" "}
                    ·{" "}
                    {t("Revisions {count}").replace(
                      "{count}",
                      String(task.revisions),
                    )}
                  </small>
                  <span className="flex flex-wrap items-center gap-1.5 leading-relaxed text-foreground">
                    <TaskStatus t={t} status={taskStatus(task)} />
                    {task.reason && (
                      <span className="text-xs text-muted-foreground wrap-anywhere">
                        {task.reason}
                      </span>
                    )}
                  </span>
                  {metrics.length > 0 && (
                    <small className="flex flex-wrap items-center gap-x-1.5 text-2xs tabular-nums text-muted-foreground">
                      {metrics.map((metric, index) => (
                        <Fragment key={index}>
                          {index > 0 && <span aria-hidden="true">·</span>}
                          {metric}
                        </Fragment>
                      ))}
                    </small>
                  )}
                </ItemButton>
              </article>
            );
          })}
      </div>
      {history && (
        <TaskHistory
          key={history.openId}
          host={host}
          taskId={history.task.id}
          parentTerminalId={history.task.parentTerminalId}
          title={history.task.title}
          trigger={history.trigger}
          language={language}
          onClose={() => setHistory(undefined)}
          onOpenTerminal={onOpenTerminal}
        />
      )}
    </aside>
  );
}
