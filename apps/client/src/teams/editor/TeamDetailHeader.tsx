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
  const error =
    saveMessage.startsWith("Could") ||
    saveMessage === "Enter a different name for each role.";

  if (error) {
    return (
      <span
        role="alert"
        className="text-xs font-medium text-status-failed-text wrap-anywhere"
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
        dirty && "mobile:whitespace-normal mobile:wrap-anywhere",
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
  const error =
    saveMessage.startsWith("Could") ||
    saveMessage === "Enter a different name for each role.";
  return (
    <div className="@container/actions sticky top-0 z-(--z-sticky) shrink-0 border-b border-border bg-background">
      <header
        data-iori-team-id={team.id}
        data-iori-team-version={team.version}
        className="team-save-header flex flex-wrap items-center gap-x-3 gap-y-2 px-6 py-2.5 mobile:min-h-[max(44px,2.25rem)] mobile:flex-nowrap mobile:gap-1 mobile:px-1 mobile:py-1 mobile:short-landscape:py-0.5"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1 desktop:@max-3xl/actions:basis-full @max-3xl/actions:flex-nowrap mobile:gap-1">
          <Button
            type="button"
            variant="ghost"
            size={isMobile ? "icon" : "default"}
            title={team.name}
            aria-label={isMobile ? t("Back") : team.name}
            onClick={onBack}
            className={cn(
              "text-muted-foreground hover:text-foreground",
              !isMobile && "min-w-0 max-w-52 shrink px-1.5",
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
              <h1 className="m-0 min-w-0 font-heading text-base font-semibold text-foreground wrap-anywhere @max-3xl/actions:truncate">
                {detailTitle}
              </h1>
              <span className="text-xs tabular-nums text-muted-foreground @max-3xl/actions:hidden">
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

        <div className="ml-auto flex shrink-0 items-center gap-1.5 mobile:gap-1">
          <Button
            type="button"
            variant="outline"
            size={isMobile ? "icon" : "default"}
            className="team-history-button @max-sm/actions:px-2"
            data-iori-action="team-history"
            aria-label={t("History")}
            title={t("History")}
            onClick={onOpenHistory}
          >
            <History
              className={cn(isMobile ? "size-4" : "size-3.5")}
              aria-hidden="true"
            />
            {!isMobile && (
              <span className="@max-sm/actions:hidden">{t("History")}</span>
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            aria-label={t("Discard changes")}
            title={t("Discard changes")}
            disabled={!dirty || working}
            onClick={onUndo}
            className="@max-sm/actions:w-touch-lg @max-sm/actions:px-0"
          >
            <RotateCcw className="size-3.5 mobile:size-4" aria-hidden="true" />
            <span className="@max-sm/actions:hidden">
              {t("Discard changes")}
            </span>
          </Button>

          <Button
            type="button"
            variant="default"
            disabled={!dirty || working}
            aria-label={t("Save")}
            pending={workingOn === "save"}
            className="team-save-button mobile:min-w-touch-lg mobile:px-3 mobile:@max-[19rem]/actions:px-0"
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

          <ActionsMenu label="Team actions">{renderTeamMenu()}</ActionsMenu>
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
