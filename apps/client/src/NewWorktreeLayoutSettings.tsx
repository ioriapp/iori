import { useEffect } from "react";
import { AsyncState } from "./components/AsyncState.tsx";
import { FieldRow, SettingsSection } from "./components/page-layout.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  useWorktreeLayoutDefault,
  worktreeLayoutDefault,
} from "./new-worktree-layout-store.ts";

export function NewWorktreeLayoutSettings({
  t,
}: {
  t: (key: string) => string;
}) {
  const { saved, save, loadStatus } = useWorktreeLayoutDefault();
  useEffect(() => {
    void worktreeLayoutDefault.load();
  }, []);
  return (
    <SettingsSection
      title={t("New worktree layout")}
      description={t(
        "Only the layout is saved. Open files and CLI content are not saved.",
      )}
    >
      <AsyncState
        mode={loadStatus}
        t={t}
        compact
        skeletonRows={1}
        emptyTitle=""
        errorTitle={t(
          "Could not load the layout for new worktrees. Try again.",
        )}
        onRetry={() => void worktreeLayoutDefault.load()}
      >
        <FieldRow
          label={t(
            saved
              ? "Opens with your saved layout."
              : "Opens with the default layout.",
          )}
          data-iori-view="new-worktree-layout-settings"
        >
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span title={!save ? t("Open a worktree, then save.") : undefined}>
              <Button
                variant="outline"
                size="sm"
                disabled={!save}
                title={!save ? t("Open a worktree, then save.") : undefined}
                data-iori-action="save-worktree-layout"
                onClick={() => void worktreeLayoutDefault.save(t)}
              >
                {t("Save current layout")}
              </Button>
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={!saved}
              data-iori-action="reset-worktree-layout"
              onClick={() => void worktreeLayoutDefault.save(t, true)}
            >
              {t("Reset to default")}
            </Button>
          </div>
        </FieldRow>
      </AsyncState>
    </SettingsSection>
  );
}
