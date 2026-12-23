import type { ClientOs, native } from "../native.ts";
import {
  resolveExternalEditorEntry,
  type EditorsStatus,
  type ExternalEditorMenuItem,
} from "./selection.ts";
import {
  externalEditorSshViewKey,
  normalizeInstallerSshDestination,
  validateSshDestination,
} from "./ssh-destination.ts";
import {
  parseExternalEditorError,
  type ExternalEditor,
  type ExternalEditorTarget,
} from "./types.ts";

type Platform = Pick<
  typeof native,
  "isProductWeb" | "externalEditorsList" | "openInExternalEditor" | "saveView"
> & {
  loadView: (scope: string) => Promise<string | null>;
};

export type ExternalEditorSettingsTarget =
  | { section: "general"; focus: "external-editor" }
  | { section: "connection"; hostKey: string; focus: "external-editor-ssh" };

type OpenOptions = {
  returnFocus?: HTMLElement | null;
  defaultEditorId?: string;
  installerDestination?: string;
  action?: ExternalEditorMenuItem["action"];
};

type Failure = {
  kind: "destination" | "preference" | "launch" | "saved";
  code?: NonNullable<ReturnType<typeof parseExternalEditorError>>["code"];
  editor: string;
};

export type EditorDialogState = {
  id: number;
  returnFocus?: HTMLElement | null;
  waitingForSave?: boolean;
  target: ExternalEditorTarget;
  installerDestination?: string;
  selectedId?: string;
  failure?: Failure;
};

type Destination =
  { status: "loading" | "error" } | { status: "ready"; value: string | null };
type Snapshot = {
  enabled: boolean;
  editorsStatus: EditorsStatus;
  editors: ExternalEditor[];
  destinations: ReadonlyMap<string, Destination>;
  dialog?: EditorDialogState;
};

export function createExternalEditorStore(platform: Platform) {
  let state: Snapshot = {
    enabled: false,
    editorsStatus: "idle",
    editors: [],
    destinations: new Map(),
  };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<Snapshot>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  async function refresh() {
    if (!state.enabled || state.editorsStatus === "loading") return;
    update({ editorsStatus: "loading" });
    try {
      const editors = await platform.externalEditorsList();
      if (state.enabled) update({ editorsStatus: "ready", editors });
    } catch {
      if (state.enabled) update({ editorsStatus: "error" });
    }
  }

  const generations = new Map<string, number>();
  const generation = (hostKey: string) => generations.get(hostKey) ?? 0;
  const writes = new Map<string, Promise<boolean>>();
  const setDestination = (key: string, destination: Destination) =>
    update({ destinations: new Map(state.destinations).set(key, destination) });

  const savedListeners = new Set<(hostKey: string) => void>();
  async function loadHostSshDestination(hostKey: string, reload = false) {
    if (!state.enabled) return;
    const current = state.destinations.get(hostKey);
    if (!reload && current && current.status !== "error") return;
    // Keep the settings editor and its draft mounted during a window sync.
    const loading: Destination =
      current?.status === "ready" ? { ...current } : { status: "loading" };
    setDestination(hostKey, loading);
    try {
      const raw = await platform.loadView(externalEditorSshViewKey(hostKey));
      if (state.destinations.get(hostKey) !== loading) return;
      const result = raw === null ? null : validateSshDestination(raw);
      setDestination(
        hostKey,
        typeof result === "string"
          ? { status: "error" }
          : { status: "ready", value: result?.value ?? null },
      );
    } catch {
      if (state.destinations.get(hostKey) === loading)
        setDestination(hostKey, { status: "error" });
    }
  }

  // Serialize writes per Host so a clear also wins on disk over a save
  // already inside native.saveView. Ignore stale completions in the UI.
  function saveHostSshDestination(hostKey: string, raw: string | null) {
    const result = raw === null ? null : validateSshDestination(raw);
    if (!state.enabled || typeof result === "string")
      return Promise.resolve(false);
    const value = result?.value ?? null;
    const version = generation(hostKey);
    const write = async () => {
      if (generation(hostKey) !== version) return false;
      try {
        await platform.saveView(externalEditorSshViewKey(hostKey), value);
      } catch {
        return false;
      }
      if (generation(hostKey) !== version) return false;
      setDestination(hostKey, { status: "ready", value });
      for (const listener of savedListeners) listener(hostKey);
      return true;
    };
    const pending = (writes.get(hostKey) ?? Promise.resolve()).then(write);
    writes.set(hostKey, pending);
    return pending.finally(() => {
      if (writes.get(hostKey) === pending) writes.delete(hostKey);
    });
  }

  async function clearHostSshDestination(hostKey: string) {
    if (!state.enabled) return false;
    const version = generation(hostKey) + 1;
    generations.set(hostKey, version);
    if (state.dialog?.target.hostKey === hostKey) closeDialog();
    setDestination(hostKey, { status: "loading" });
    const ok = await saveHostSshDestination(hostKey, null);
    if (!ok && version === generation(hostKey))
      setDestination(hostKey, { status: "error" });
    return ok;
  }

  let openSettings:
    ((target: ExternalEditorSettingsTarget) => void) | undefined;
  let nextId = 0;
  const pending = new Set<string>();

  function closeDialog() {
    update({ dialog: undefined });
  }

  const isCurrent = (dialog: EditorDialogState) =>
    state.dialog?.id === dialog.id;

  async function remainingChanges(target: ExternalEditorTarget) {
    try {
      return await target.waitForPendingSave?.();
    } catch {
      return true;
    }
  }

  async function waitForFiles(dialog: EditorDialogState) {
    const { target } = dialog;
    update({ dialog: { ...dialog, waitingForSave: true } });
    const unsavedInFiles = await remainingChanges(target);
    return { ...dialog, target: { ...target, unsavedInFiles } };
  }

  function selectEditor(selectedId: string) {
    const { dialog } = state;
    if (dialog && dialog.selectedId !== selectedId)
      update({ dialog: { ...dialog, selectedId, failure: undefined } });
  }

  async function saveDefault(
    dialog: EditorDialogState,
    editor: ExternalEditor,
    setDefault: (id: string) => Promise<boolean | void> | void,
  ) {
    try {
      if ((await setDefault(editor.id)) === false) throw new Error();
      if (isCurrent(dialog)) closeDialog();
    } catch {
      if (isCurrent(dialog)) {
        update({
          dialog: {
            ...dialog,
            selectedId: editor.id,
            failure: { kind: "preference", editor: editor.name },
          },
        });
      }
    }
  }

  async function launch(
    dialog: EditorDialogState,
    editor: ExternalEditor,
    options?: {
      destination?: string;
      setDefault?: (id: string) => Promise<boolean | void> | void;
    },
  ) {
    const confirmedUnsaved = options && dialog.target.unsavedInFiles;
    if (options && dialog.target.waitForPendingSave) {
      if (state.dialog?.id !== dialog.id || state.dialog.waitingForSave) return;
      dialog = await waitForFiles(dialog);
      if (!isCurrent(dialog)) return;
      update({ dialog });
    }
    const { target } = dialog;
    const { hostKey, mode, targetKind, path, line, column, remoteOs } = target;
    const key = JSON.stringify([
      hostKey,
      mode,
      targetKind,
      path,
      line,
      column,
      editor.id,
    ]);
    if (pending.has(key)) return;
    pending.add(key);
    const version = generation(hostKey);
    const active = () =>
      state.enabled &&
      generation(hostKey) === version &&
      (options ? isCurrent(dialog) : !state.dialog);
    let stage: Failure["kind"] = "launch";
    try {
      const unsaved =
        !options && target.waitForPendingSave
          ? await remainingChanges(target)
          : target.unsavedInFiles;
      if (!active()) return;
      if (unsaved && !confirmedUnsaved) {
        update({
          dialog: {
            ...dialog,
            selectedId: editor.id,
            target: { ...target, unsavedInFiles: true },
          },
        });
        return;
      }
      if (options?.destination) {
        stage = "destination";
        if (!(await saveHostSshDestination(hostKey, options.destination)))
          throw new Error();
        if (!active()) return;
      }
      stage = options?.destination ? "saved" : "launch";
      await platform.openInExternalEditor({
        editorId: editor.id,
        hostKey,
        mode,
        targetKind,
        path,
        line: unsaved ? undefined : line,
        column: unsaved ? undefined : column,
        remoteOs,
      });
      if (options?.setDefault && active()) {
        await saveDefault(dialog, editor, options.setDefault);
      } else if (options && active()) closeDialog();
    } catch (cause) {
      if (!active()) return;
      const code = parseExternalEditorError(cause)?.code;
      update({
        dialog: {
          ...dialog,
          selectedId: editor.id,
          failure: { kind: stage, code, editor: editor.name },
        },
      });
    } finally {
      pending.delete(key);
    }
  }

  async function requestOpen(
    target: ExternalEditorTarget,
    options: OpenOptions = {},
  ) {
    if (!state.enabled || state.dialog) return;
    const { mode, hostKey } = target;
    const destination = state.destinations.get(hostKey);
    const { primary } = resolveExternalEditorEntry({
      ...state,
      mode,
      defaultEditorId: options.defaultEditorId,
      hasSavedSshDestination:
        destination?.status === "ready" && !!destination.value,
    });
    let dialog: EditorDialogState = {
      id: ++nextId,
      returnFocus: options.returnFocus,
      target,
      installerDestination: normalizeInstallerSshDestination(
        options.installerDestination,
      ),
      selectedId: options.action === "another" ? undefined : primary.editor?.id,
    };
    const direct =
      primary.action === "direct" &&
      (!options.action || options.action === "direct") &&
      primary.editor;
    // A dirty buffer may just be saving. Wait before showing a warning.
    if (target.unsavedInFiles && target.waitForPendingSave) {
      dialog = await waitForFiles(dialog);
      if (!isCurrent(dialog)) return;
      if (direct && !dialog.target.unsavedInFiles) {
        closeDialog();
        dialog.target.waitForPendingSave = undefined;
      }
    }
    if (direct && !dialog.target.unsavedInFiles) {
      await launch(dialog, direct);
      return;
    }
    update({ dialog });
    if (mode === "ssh" && !destination) await loadHostSshDestination(hostKey);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    initialize(clientOs?: ClientOs) {
      const enabled = !!clientOs && !platform.isProductWeb;
      if (enabled === state.enabled) return;
      update({ enabled, dialog: undefined });
      if (enabled) return refresh();
      update({ editorsStatus: "idle", editors: [], destinations: new Map() });
    },
    refresh,
    loadHostSshDestination,
    onDestinationSaved(callback: (hostKey: string) => void) {
      savedListeners.add(callback);
      return () => {
        savedListeners.delete(callback);
      };
    },
    saveHostSshDestination,
    clearHostSshDestination,
    requestOpen,
    selectEditor,
    closeDialog,
    launch,
    saveDefault,
    setOpenSettings(callback?: typeof openSettings) {
      openSettings = callback;
      return () => {
        if (openSettings === callback) openSettings = undefined;
      };
    },
    openSettings(target: ExternalEditorSettingsTarget) {
      if (!openSettings) return;
      closeDialog();
      openSettings(target);
    },
  };
}
