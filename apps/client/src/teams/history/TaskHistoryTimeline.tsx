import { Fragment, useLayoutEffect, useRef } from "react";
import { cn } from "cn";
import {
  NavList,
  NavListItem,
  NavListSection,
} from "../../components/NavList.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { useRecordedModelLabel } from "../context.tsx";
import { difficultyKey, timeOf } from "../board-i18n.ts";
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

export function Timeline({
  data,
  index,
  select,
  detail,
  split,
  t,
  language,
}: {
  data: HistoryData;
  index: number;
  select: (index: number) => void;
  detail: boolean;
  split: boolean;
  t: Translate;
  language: string;
}) {
  const { entries, participants, task } = data;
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
      <NavListSection>
        {entries.map((entry, i) => {
          const previous = entries[i - 1];
          const person = participants.find(
            (item) => item.childId === entry.childId,
          );
          const candidate = person?.candidate ?? entry.candidate;
          const heading = [
            agentName(person, t, participants.length > 1),
            candidate && (candidate.cliName || candidate.cli),
            candidate && modelLabel(candidate),
            data.legacyBodies &&
              entry.difficulty &&
              t("Difficulty {difficulty}").replace(
                "{difficulty}",
                t(difficultyKey(entry.difficulty)),
              ),
          ]
            .filter(Boolean)
            .join(" · ");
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
                <h3
                  title={heading}
                  className={cn(
                    "truncate px-2 py-1 text-2xs font-semibold text-muted-foreground",
                    previous && "mt-3 border-t border-border pt-3",
                  )}
                >
                  {heading}
                </h3>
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
                        {t("{count} lines").replace(
                          "{count}",
                          String(entry.lineCount),
                        )}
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
              {task.decision &&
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
    </NavList>
  );
}
