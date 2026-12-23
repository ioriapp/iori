import { useSyncExternalStore } from "react";
import { native } from "../native.ts";
import { createExternalEditorStore } from "./controller.ts";

export type { ExternalEditorSettingsTarget } from "./controller.ts";

export const externalEditorStore = createExternalEditorStore(native);

export function useExternalEditorStore() {
  return useSyncExternalStore(
    externalEditorStore.subscribe,
    externalEditorStore.getSnapshot,
    externalEditorStore.getSnapshot,
  );
}
