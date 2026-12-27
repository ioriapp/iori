import type { ReactNode } from "react";
import { AsyncState } from "../components/AsyncState.tsx";
import { FieldRow } from "../components/page-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import type { Translate } from "../settings/shared.tsx";
import { externalEditorStore } from "./store.ts";
import type { EditorsStatus } from "./selection.ts";
import { localEditorNames, sshEditorNames } from "./types.ts";

export function EditorListState({
  t,
  status,
  empty,
  emptyLayout = "dialog",
  ssh,
  children,
}: {
  t: Translate;
  status: EditorsStatus;
  empty: boolean;
  emptyLayout?: "dialog" | "settings";
  ssh?: boolean;
  children: ReactNode;
}) {
  const emptyTitle = ssh
    ? t(
        "No editor with SSH support was found on this device. Install one of the following editors: {editors}.",
      ).replace("{editors}", sshEditorNames.join(", "))
    : t("No supported editors were found.");
  const emptyDescription = ssh ? undefined : localEditorNames.join(", ");
  if (status === "ready" && empty && emptyLayout === "settings") {
    return (
      <FieldRow label={emptyTitle} description={emptyDescription}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={externalEditorStore.refresh}
        >
          {t("Reload")}
        </Button>
      </FieldRow>
    );
  }
  return (
    <AsyncState
      compact
      skeletonRows={0}
      mode={
        status === "ready"
          ? empty
            ? "empty"
            : "ready"
          : status === "idle"
            ? "loading"
            : status
      }
      t={t}
      errorTitle={t("Could not load the list of editors.")}
      onRetry={externalEditorStore.refresh}
      emptyTitle={emptyTitle}
      emptyDescription={emptyDescription}
      emptyActionLabel={t("Reload")}
      onEmptyAction={externalEditorStore.refresh}
    >
      {children}
    </AsyncState>
  );
}
