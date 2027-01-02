import { Fragment, useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "cn";
import { CliIcon } from "../../CliIcon.tsx";
import {
  NavList,
  NavListItem,
  NavListSection,
} from "../../components/NavList.tsx";
import { AsyncState } from "../../components/AsyncState.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { ChangeAmount } from "../ChangeAmount.tsx";
import { useRecordedModelLabel } from "../context.tsx";
import { compactNumber, elapsedTime, timeOf } from "../board-i18n.ts";
import {
  agentName,
  kindLabel,
  pendingLabel,
  statusKey,
  type HistoryData,
  type Translate,
} from "./history-state.ts";
import { TaskStatus, taskStatus } from "./TaskHistoryStatus.tsx";

function previewText(preview: string) {
  return preview
    .replace(/^#+\s+/u, "")
    .replace(/!?\[([^\]]*)\]\([^)]+\)/gu, "$1")
    .replace(/(\*\*|__|~~|`)(.+?)\1/gu, "$2");
}

export function wrapModelText(text: string): ReactNode {
  const parts = text.split("/");
  if (parts.length === 1) return text;
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && (
        <>
          {"/"}
          <wbr />
        </>
      )}
      {part}
    </Fragment>
  ));
}

export function Timeline({
  data,
  host,
  index,
  select,
  detail,
  split,
  t,
  language,
}: {
  /** Not set while the history of the selected delegation is loading. */
  data?: HistoryData;
  host: string;
  index: number;
  select: (index: number) => void;
  detail: boolean;
  split: boolean;
  t: Translate;
  language: string;
}) {
  const { entries, participants, task } = data ?? {
    entries: [],
    participants: [],
    task: undefined,
  };
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const wasDetail = useRef(false);
  const modelLabel = useRecordedModelLabel();
  const selected = entries[index]?.eventId;
  useLayoutEffect(() => {
    const row = rows.current[index];
    if (!split && wasDetail.current && !detail) row?.focus();
    if (split) row?.scrollIntoView({ block: "nearest" });
    wasDetail.current = detail;
  }, [selected, split, detail]);
  return (
    <NavList aria-label={t("Message list")}>
      {!data ? (
        <AsyncState compact t={t} mode="loading" emptyTitle="" errorTitle="">
          {null}
        </AsyncState>
      ) : (
        <NavListSection>
          {entries.map((entry, i) => {
            const previous = entries[i - 1];
            const person = participants.find(
              (item) => item.childId === entry.childId,
            );
            const candidate = person?.candidate ?? entry.candidate;
            const multiple = participants.length > 1;
            const roleHeading = agentName(person, t, multiple);
            const ended =
              !!person &&
              (person.state === "finished" ||
                person.state === "stopped" ||
                person.state === "failed");
            const workTime =
              ended && person.workMs !== undefined
                ? elapsedTime(person.workMs)
                : undefined;
            const cliName =
              candidate?.cliName || person?.cli?.name || candidate?.cli;
            const cliSummary =
              person?.cli ??
              (candidate && cliName
                ? { id: candidate.cli, name: cliName }
                : undefined);
            const modelText = candidate ? modelLabel(candidate) : "";
            const tokensText = person?.tokens
              ? t("{count} tokens").replace(
                  "{count}",
                  compactNumber(person.tokens.input + person.tokens.output),
                )
              : undefined;
            const hasChanges =
              person?.changes !== undefined &&
              (person.changes.added !== undefined ||
                person.changes.removed !== undefined ||
                person.changes.files !== undefined);
            const summary =
              entry.contentStatus === "available"
                ? previewText(entry.preview)
                : t(statusKey(entry.contentStatus, false));
            const pending = pendingLabel(entry, t);
            return (
              <Fragment key={entry.eventId}>
                {entry.at === undefined &&
                  (!previous || previous.at !== undefined) && (
                    <p className="my-2 px-2 text-xs text-muted-foreground">
                      {t("Messages without timestamps")}
                    </p>
                  )}
                {previous?.childId !== entry.childId && (
                  <div
                    className={cn(
                      "flex flex-col gap-0.5 px-2.5 pt-1 pb-1.5",
                      previous && "mt-3 border-t border-border pt-3",
                    )}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <h3 className="min-w-0 text-xs font-semibold text-foreground wrap-anywhere">
                        {roleHeading}
                      </h3>
                      {multiple && person && (
                        <TaskStatus
                          status={taskStatus({
                            status: person.state,
                            decision: person.decision,
                            stoppedBy: person.stoppedBy,
                          })}
                          t={t}
                        />
                      )}
                      {workTime && (
                        <time className="ml-auto shrink-0 text-2xs tabular-nums text-muted-foreground">
                          {workTime}
                        </time>
                      )}
                    </div>
                    {cliName && (
                      <div className="flex min-w-0 items-center gap-1 text-2xs text-foreground/85 wrap-anywhere [&>.cli-icon]:shrink-0">
                        {cliSummary && (
                          <CliIcon hostKey={host} cli={cliSummary} size={12} />
                        )}
                        <span>{cliName}</span>
                      </div>
                    )}
                    {modelText && (
                      <div className="min-w-0 text-2xs leading-snug text-muted-foreground wrap-anywhere">
                        {wrapModelText(modelText)}
                      </div>
                    )}
                    {(tokensText || hasChanges) && (
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs tabular-nums text-muted-foreground">
                        {tokensText && <span>{tokensText}</span>}
                        {hasChanges && (
                          <ChangeAmount
                            changes={person!.changes!}
                            language={language}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}
                <NavListItem
                  active={split && i === index}
                  chevron={!split}
                  multiline
                  ref={(node) => {
                    rows.current[i] = node;
                  }}
                  onClick={() => select(i)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
                      return;
                    event.preventDefault();
                    const next = i + (event.key === "ArrowDown" ? 1 : -1);
                    const row = rows.current[next];
                    if (!row) return;
                    row.focus();
                    if (split) select(next);
                  }}
                  label={
                    <span className="flex flex-wrap items-center gap-1.5 text-2xs tabular-nums text-muted-foreground">
                      {entry.decision ? (
                        <TaskStatus status={taskStatus(entry)} t={t} />
                      ) : (
                        <strong className="text-xs font-semibold text-foreground">
                          {kindLabel(entry, t)}
                        </strong>
                      )}
                      {entry.at !== undefined && (
                        <time title={timeOf(entry.at, language)}>
                          {new Date(entry.at).toLocaleTimeString(language, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </time>
                      )}
                      {entry.attachments.length > 0 && (
                        <Badge variant="outline">
                          {t("Attachments {count}").replace(
                            "{count}",
                            String(entry.attachments.length),
                          )}
                        </Badge>
                      )}
                      {entry.lineCount !== undefined && (
                        <span className="ml-auto">
                          {t(
                            entry.lineCount === 1
                              ? "{count} line"
                              : "{count} lines",
                          ).replace("{count}", String(entry.lineCount))}
                        </span>
                      )}
                    </span>
                  }
                  description={
                    <>
                      {summary && (
                        <span
                          title={summary}
                          className="mt-1 block truncate text-xs text-foreground"
                        >
                          {summary}
                        </span>
                      )}
                      {pending && <span className="mt-1 block">{pending}</span>}
                    </>
                  }
                />
                {task?.decision &&
                  entry.at !== undefined &&
                  entries[i + 1]?.at === undefined &&
                  !entries.some((e) => e.kind === "decision") && (
                    <p className="mx-2 mt-2 flex items-center gap-2 border-t border-border py-2 text-xs text-muted-foreground">
                      <TaskStatus status={taskStatus(task)} t={t} />
                      {task.decidedAt !== undefined && (
                        <time>{timeOf(task.decidedAt, language)}</time>
                      )}
                    </p>
                  )}
              </Fragment>
            );
          })}
        </NavListSection>
      )}
    </NavList>
  );
}
