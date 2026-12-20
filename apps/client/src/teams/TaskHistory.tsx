import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { ChildSummary, TaskHistoryData } from "@iori/protocol";
import { connection } from "../connection.ts";
import { AsyncState } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/ui/collapsible.tsx";
import { difficultyKey, timeOf } from "./board-i18n.ts";
import { useRecordedModelLabel } from "./context.tsx";

export type OpenTeamTerminal = (
  id: string,
  childScreen?: { archived?: boolean; child?: ChildSummary },
) => void;

function HistoryBody({
  body,
  t,
}: {
  body: string;
  t: (key: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const lines = body.split("\n");
  return (
    <div className="mt-1 space-y-1 text-xs text-muted-foreground">
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
        {lines.slice(0, 3).join("\n")}
      </p>
      {lines.length > 3 && (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger className="inline-flex cursor-pointer items-center gap-1 rounded-xs text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
            {open ? (
              <ChevronDown className="size-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3" aria-hidden="true" />
            )}
            {t(open ? "Show less" : "Show all")}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {lines.slice(3).join("\n")}
            </p>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

export function TaskHistory({
  host,
  task,
  childId,
  t,
  language,
  onOpenTerminal,
}: {
  host: string;
  task: string;
  /** The child whose final screen to open; without it, the task's latest child. */
  childId?: string;
  t: (key: string) => string;
  language: string;
  onOpenTerminal: OpenTeamTerminal;
}) {
  const [data, setData] = useState<TaskHistoryData>();
  const recordedModelLabel = useRecordedModelLabel();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setData(undefined);
    setFailed(false);
    void connection
      .requestHost(host, "teams.task.history", {
        taskId: task,
        ...(childId === undefined ? {} : { childId }),
      })
      .then((result) => {
        if (!active) return;
        if (result?.ok) {
          setData(result.result);
          setFailed(false);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [host, task, childId, retry]);

  return (
    <div data-iori-view="task-history" className="min-w-0">
      <AsyncState
        mode={
          failed
            ? "error"
            : !data
              ? "loading"
              : data.events.length
                ? "ready"
                : "empty"
        }
        t={t}
        compact
        errorTitle={t("Could not load history")}
        emptyTitle={t("There is no history.")}
        onRetry={() => setRetry((value) => value + 1)}
      >
        <ol className="my-3 list-none border-l border-border pl-3.5">
          {data?.events.map((event, index) => (
            <li
              key={`${event.at}-${index}`}
              className="relative mb-3.5 text-xs leading-relaxed last:mb-0"
            >
              <span
                aria-hidden="true"
                className="absolute top-2 -left-[1.0625rem] size-1.5 rounded-full bg-muted-foreground"
              />
              <p className="text-muted-foreground [overflow-wrap:anywhere]">
                <strong className="font-medium text-foreground">
                  {t(event.kind)}
                </strong>{" "}
                <time className="tabular-nums">
                  {timeOf(event.at, language)}
                </time>
                {event.role && ` · ${event.role}`}
                {event.candidate &&
                  ` · ${event.candidate.cli} ${recordedModelLabel(event.candidate)}`}
                {event.difficulty &&
                  ` · ${t("Difficulty {difficulty}").replace(
                    "{difficulty}",
                    t(difficultyKey(event.difficulty)),
                  )}`}
              </p>
              {event.body && <HistoryBody body={event.body} t={t} />}
            </li>
          ))}
        </ol>
      </AsyncState>
      {(data?.childTerminalId || data?.parentTerminalId) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {data.childTerminalId && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                onOpenTerminal(data.childTerminalId!, {
                  archived: data.childScreenArchived,
                })
              }
            >
              {t("Open final screen")}
            </Button>
          )}
          {data.parentTerminalId && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onOpenTerminal(data.parentTerminalId!)}
            >
              {t("Open orchestrator conversation")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
