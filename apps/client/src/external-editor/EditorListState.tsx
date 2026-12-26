import type { ReactNode } from "react";
import { AsyncState } from "../components/AsyncState.tsx";
import type { Translate } from "../settings/shared.tsx";
import { externalEditorStore } from "./store.ts";
import type { EditorsStatus } from "./selection.ts";
import { localEditorNames, sshEditorNames } from "./types.ts";

export function EditorListState({
  t,
  status,
  empty,
  ssh,
  children,
}: {
  t: Translate;
  status: EditorsStatus;
  empty: boolean;
  ssh?: boolean;
  children: ReactNode;
}) {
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
      emptyTitle={
        ssh
          ? t(
              "No editor with SSH support was found on this device. Install one of the following editors: {editors}.",
            ).replace("{editors}", sshEditorNames.join(", "))
          : t("No supported editors were found.")
      }
      emptyDescription={ssh ? undefined : localEditorNames.join(", ")}
      emptyActionLabel={t("Reload")}
      onEmptyAction={externalEditorStore.refresh}
    >
      {children}
    </AsyncState>
  );
}
