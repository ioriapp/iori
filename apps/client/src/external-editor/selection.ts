import type { ExternalEditor, ExternalEditorTarget } from "./types.ts";

type Mode = ExternalEditorTarget["mode"];
export type EditorsStatus = "idle" | "loading" | "ready" | "error";

export function availableEditorsForMode(editors: ExternalEditor[], mode: Mode) {
  const available =
    mode === "local"
      ? editors
      : editors.filter((editor) => editor.supportsRemoteSsh === true);
  return available.map((editor) => ({
    ...editor,
    showPath: available.some(
      (other) => other !== editor && other.name === editor.name,
    ),
  }));
}

export type ExternalEditorMenuItem = {
  labelKey: string;
  editor?: ExternalEditor;
  action: "direct" | "dialog" | "another";
};

export function resolveExternalEditorEntry({
  editors,
  mode,
  defaultEditorId,
  hasSavedSshDestination,
  editorsStatus,
}: {
  editors: ExternalEditor[];
  mode: Mode;
  defaultEditorId?: string;
  hasSavedSshDestination: boolean;
  editorsStatus: EditorsStatus;
}): { primary: ExternalEditorMenuItem; secondary?: ExternalEditorMenuItem } {
  const generic: ExternalEditorMenuItem = {
    labelKey: "Open in External Editor…",
    action: "dialog",
  };
  if (editorsStatus !== "ready") return { primary: generic };
  const available = availableEditorsForMode(editors, mode);
  const missing =
    defaultEditorId && !editors.some(({ id }) => id === defaultEditorId);
  const editor =
    available.find(({ id }) => id === defaultEditorId) ??
    (!missing && available.length === 1 ? available[0] : undefined);
  if (!editor) return { primary: generic };
  const setup = mode === "ssh" && !hasSavedSshDestination;
  return {
    primary: {
      labelKey: setup ? "Open in {editor}…" : "Open in {editor}",
      editor,
      action: setup ? "dialog" : "direct",
    },
    secondary:
      available.length > 1
        ? { labelKey: "Open in Another Editor…", action: "another" }
        : undefined,
  };
}
