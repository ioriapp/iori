import { ChevronRight } from "lucide-react";
import { cn } from "cn";
import { Button } from "../components/ui/button.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { useI18n } from "./context.tsx";
import {
  historySummary,
  type TeamHistory,
  type TeamHistorySummary,
} from "./team-history.ts";

export function TeamHistoryEntry({
  entry,
  previous,
  selected,
  date,
  onSelect,
}: {
  entry: TeamHistorySummary | TeamHistory;
  previous?: TeamHistory;
  selected: boolean;
  date: string;
  onSelect: () => void;
}) {
  const { t } = useI18n();
  const version = "team" in entry ? entry.team.version : entry.version;

  return (
    <button
      type="button"
      data-iori-history-version={version}
      aria-current={selected || undefined}
      onClick={onSelect}
      className={cn(
        "relative flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-3 text-left text-xs transition-colors hover:bg-accent/35 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring mobile:py-4",
        selected &&
          "bg-accent/55 before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-primary",
      )}
    >
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
          <strong className="font-semibold text-foreground mobile:text-sm">
            {t("Version {version}").replace("{version}", String(version))}
          </strong>
          <time className="text-2xs text-muted-foreground mobile:text-xs">
            {date}
          </time>
        </span>
        <span className="leading-relaxed text-muted-foreground">
          {historySummary(entry, t, previous)}
        </span>
        {entry.memo && (
          <span className="leading-relaxed whitespace-pre-wrap text-foreground">
            {entry.memo}
          </span>
        )}
      </span>
      <ChevronRight
        className="hidden size-4 shrink-0 text-muted-foreground mobile:block"
        aria-hidden="true"
      />
    </button>
  );
}

export type TeamMemoDraft = {
  text: string;
  saving?: boolean;
  error?: boolean;
};

export function TeamHistoryMemo({
  entry,
  draft,
  onChange,
  onSaveMemo,
}: {
  entry: TeamHistorySummary;
  draft?: TeamMemoDraft;
  onChange: (draft?: string) => void;
  onSaveMemo: (memo: string) => void;
}) {
  const { t } = useI18n();

  if (draft === undefined) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {entry.memo && (
          <p className="min-w-0 whitespace-pre-wrap">{entry.memo}</p>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mobile:min-h-10"
          data-iori-action="team-memo-add"
          onClick={() => onChange(entry.memo ?? "")}
        >
          {t(entry.memo ? "Edit memo" : "Add memo")}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        autoFocus
        rows={3}
        data-iori-field="team-memo"
        aria-label={`${t("Version {version}").replace("{version}", String(entry.version))} ${t("Memo")}`}
        value={draft.text}
        disabled={draft.saving}
        className="min-h-20 text-xs"
        onChange={(event) => onChange(event.target.value)}
      />
      {draft.error && (
        <p className="m-0 text-xs text-status-failed-text" role="alert">
          {t("Could not save memo. Reconnect and retry.")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mobile:min-h-10"
          disabled={draft.saving}
          onClick={() => onChange()}
        >
          {t("Cancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          className="mobile:min-h-10"
          data-iori-action="team-memo-save"
          pending={draft.saving}
          onClick={() => onSaveMemo(draft.text)}
        >
          {t("Save memo")}
        </Button>
      </div>
    </div>
  );
}
