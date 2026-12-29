import { ItemButton } from "../../components/ui/item-button.tsx";
import { Fragment } from "react";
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
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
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
  expanded,
  onExpandedChange,
  onOpenTerminal,
  t,
  language,
}: {
  host: string;
  selected: CandidateSummary;
  split: boolean;
  axis: ComparisonAxis;
  tasks: RecordsData["tasks"];
  expanded: string | undefined;
  onExpandedChange: (taskId: string | undefined) => void;
  onOpenTerminal: OpenTeamTerminal;
  t: (key: string) => string;
  language: string;
}) {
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
            const decisionLabel = t(
              task.decision
                ? task.decision === "accept"
                  ? "Accepted"
                  : "Rejected"
                : "Pending",
            );
            const decisionVariant =
              task.decision === "accept"
                ? "running"
                : task.decision === "reject"
                  ? "failed"
                  : "waiting";

            return (
              <Collapsible
                asChild
                key={task.id}
                open={expanded === task.id}
                onOpenChange={(open) =>
                  onExpandedChange(open ? task.id : undefined)
                }
              >
                <article className="py-3.5">
                  <CollapsibleTrigger asChild>
                    <ItemButton
                      kind="row"
                      className="group w-full flex-col gap-1.5 rounded-xs text-xs"
                      data-iori-record-task={task.id}
                      aria-expanded={expanded === task.id}
                    >
                      <time className="text-2xs tabular-nums text-muted-foreground">
                        {new Date(task.createdAt).toLocaleDateString(language)}
                      </time>
                      <strong className="text-sm font-medium text-foreground group-hover:underline group-hover:underline-offset-3 wrap-anywhere">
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
                        <Badge variant={decisionVariant}>{decisionLabel}</Badge>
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
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="mt-3">
                      <TaskHistory
                        host={host}
                        task={task.id}
                        t={t}
                        language={language}
                        onOpenTerminal={onOpenTerminal}
                      />
                    </div>
                  </CollapsibleContent>
                </article>
              </Collapsible>
            );
          })}
      </div>
    </aside>
  );
}
