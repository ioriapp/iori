import type { ReactNode } from "react";
import { ArrowLeft, History, RotateCcw, Save } from "lucide-react";
import { cn } from "cn";
import { MiddleEllipsis } from "../../MiddleEllipsis.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { useI18n } from "../context.tsx";
import { ActionsMenu } from "./EditorPrimitives.tsx";
import type { EditableTeamRecord, WorkingAction } from "./types.ts";

export function TeamSaveStatus({
  dirty,
  saveMessage,
}: {
  dirty: boolean;
  saveMessage: string;
}) {
  const { t } = useI18n();
  const error = saveMessage.startsWith("Could");

  if (error) {
    return (
      <span
        role="alert"
        className="text-xs font-medium text-status-failed-text [overflow-wrap:anywhere]"
      >
        {t(saveMessage)}
      </span>
    );
  }
  return (
    <Badge
      variant={dirty ? "waiting" : "neutral"}
      role="status"
      className={cn(
        "mobile:h-auto mobile:min-h-5 mobile:shrink mobile:px-1 mobile:text-center mobile:leading-tight",
        dirty && "mobile:whitespace-normal mobile:[overflow-wrap:anywhere]",
      )}
    >
      {t(dirty ? "Unsaved changes" : saveMessage || "Saved")}
    </Badge>
  );
}

export function TeamDetailHeader({
  record,
  detailTitle,
  dirty,
  working,
  workingOn,
  saveMessage,
  isMobile,
  onBack,
  onOpenHistory,
  onUndo,
  onSave,
  renderTeamMenu,
}: {
  record: EditableTeamRecord;
  detailTitle: string;
  dirty: boolean;
  working: boolean;
  workingOn?: WorkingAction;
  saveMessage: string;
  isMobile: boolean;
  onBack: () => void;
  onOpenHistory: () => void;
  onUndo: () => void;
  onSave: () => void;
  renderTeamMenu: () => ReactNode;
}) {
  const { t } = useI18n();
  const team = record.draft;
  const error = saveMessage.startsWith("Could");
  return (
    <div className="@container/actions sticky top-0 z-(--z-sticky) shrink-0 border-b border-border bg-background">
      <header
        data-iori-team-id={team.id}
        data-iori-team-version={team.version}
        className="team-save-header flex flex-wrap items-center gap-x-3 gap-y-2 px-6 py-2.5 mobile:min-h-[max(44px,2.25rem)] mobile:flex-nowrap mobile:gap-1 mobile:px-1 mobile:py-1 mobile:short-landscape:py-0.5"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 mobile:flex-nowrap mobile:gap-1">
          <Button
            type="button"
            variant="ghost"
            size={isMobile ? "icon-touch" : "sm"}
            title={team.name}
            aria-label={isMobile ? t("Back") : team.name}
            onClick={onBack}
            className={cn(
              "text-muted-foreground hover:text-foreground",
              isMobile ? "size-[44px]" : "h-7 min-w-0 max-w-52 shrink px-1.5",
            )}
          >
            <ArrowLeft
              className={cn("shrink-0", isMobile ? "size-5" : "size-3.5")}
              aria-hidden="true"
            />
            {!isMobile && (
              <MiddleEllipsis
                className="min-w-0 overflow-hidden"
                text={team.name}
              />
            )}
          </Button>
          {!isMobile && (
            <>
              <h1 className="m-0 min-w-0 font-heading text-base font-semibold text-foreground [overflow-wrap:anywhere]">
                {detailTitle}
              </h1>
              <span className="text-xs tabular-nums text-muted-foreground">
                {t("Version {version}").replace(
                  "{version}",
                  String(record.saved.version),
                )}
              </span>
            </>
          )}
          <TeamSaveStatus
            dirty={dirty}
            saveMessage={error || isMobile ? "" : saveMessage}
          />
        </div>

        <div className="flex shrink-0 items-center gap-1.5 mobile:gap-1">
          <Button
            type="button"
            variant="outline"
            size={isMobile ? "icon-touch" : "sm"}
            className="team-history-button mobile:size-[44px]"
            data-iori-action="team-history"
            aria-label={isMobile ? t("History") : undefined}
            onClick={onOpenHistory}
          >
            <History
              className={cn(isMobile ? "size-4" : "size-3.5")}
              aria-hidden="true"
            />
            {!isMobile && <span>{t("History")}</span>}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("Undo")}
            disabled={!dirty || working}
            onClick={onUndo}
            className="mobile:h-[44px] mobile:@max-[24rem]/actions:w-[44px] mobile:@max-[24rem]/actions:px-0"
          >
            <RotateCcw className="size-3.5 mobile:size-4" aria-hidden="true" />
            <span className="mobile:@max-[24rem]/actions:hidden">
              {t("Undo")}
            </span>
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={!dirty || working}
            aria-label={t("Save")}
            pending={workingOn === "save"}
            className="team-save-button mobile:h-10 mobile:min-w-[44px] mobile:px-3 mobile:text-sm mobile:@max-[19rem]/actions:px-0"
            data-iori-action="team-save"
            onClick={onSave}
          >
            <Save
              className="hidden size-4 mobile:@max-[19rem]/actions:block"
              aria-hidden="true"
            />
            <span className="mobile:@max-[19rem]/actions:hidden">
              {t("Save")}
            </span>
          </Button>

          <ActionsMenu
            label="Team actions"
            size={isMobile ? "icon-touch" : "icon-sm"}
            triggerClassName="mobile:size-[44px]"
          >
            {renderTeamMenu()}
          </ActionsMenu>
        </div>
      </header>

      {error && (
        <div className="border-t border-status-failed-border bg-status-failed-bg/45 px-6 py-2 mobile:px-3.5">
          <TeamSaveStatus dirty={dirty} saveMessage={saveMessage} />
        </div>
      )}
    </div>
  );
}
