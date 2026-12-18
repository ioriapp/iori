import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, FileText, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  DEFAULT_FILES_EXCLUDE,
  FILES_EXCLUDE_MAX_ENTRIES,
  FILES_EXCLUDE_MAX_PATTERN_LENGTH,
  buildFilesExcludeOverrides,
  isValidFileExcludePattern,
  normalizeFileExcludePattern,
  resolveEffectiveFilesExclude,
  type WorkspaceFilesSettings as Settings,
} from "@iori/protocol";
import { connection } from "./connection.ts";
import { samePath } from "./host-path.ts";
import { AsyncState } from "./components/AsyncState.tsx";
import {
  LoadRecovery,
  SectionSave,
  SettingsSection,
} from "./components/page-layout.tsx";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import type { RegisterSettingsEditor } from "./settings-save.ts";
import { ErrorMessage, useSaveableSettingsEditor } from "./settings/shared.tsx";

type Props = {
  hostKey: string;
  path: string;
  t: (key: string) => string;
  registerEditor?: RegisterSettingsEditor;
};

export type ExcludePatternValidationError =
  | { code: "empty" }
  | { code: "negated" }
  | { code: "control_chars" }
  | { code: "too_long"; max: number }
  | { code: "invalid" }
  | { code: "duplicate" }
  | { code: "too_many"; max: number };

export type ExcludePatternValidationResult =
  | { ok: true; pattern: string; nextPatterns: string[] }
  | { ok: false; error: ExcludePatternValidationError };

export function patternsEqual(
  a: readonly string[],
  b: readonly string[],
): boolean {
  return (
    a.length === b.length && a.every((pattern, index) => pattern === b[index])
  );
}

export function isDefaultExcludePatterns(patterns: readonly string[]): boolean {
  return patternsEqual(patterns, DEFAULT_FILES_EXCLUDE);
}

/**
 * Validates and normalizes an exclude pattern before adding or replacing an entry
 * in the effective pattern list, enforcing protocol constraints and uniqueness.
 */
export function validateExcludePatternInput(
  raw: string,
  existing: readonly string[],
  editingIndex?: number,
): ExcludePatternValidationResult {
  const normalized = normalizeFileExcludePattern(raw);
  if (normalized.length === 0) {
    return { ok: false, error: { code: "empty" } };
  }
  if (normalized.startsWith("!")) {
    return { ok: false, error: { code: "negated" } };
  }
  if (
    normalized.includes("\0") ||
    normalized.includes("\r") ||
    normalized.includes("\n")
  ) {
    return { ok: false, error: { code: "control_chars" } };
  }
  if (normalized.length > FILES_EXCLUDE_MAX_PATTERN_LENGTH) {
    return {
      ok: false,
      error: { code: "too_long", max: FILES_EXCLUDE_MAX_PATTERN_LENGTH },
    };
  }
  if (!isValidFileExcludePattern(normalized)) {
    return { ok: false, error: { code: "invalid" } };
  }
  const duplicate = existing.some(
    (item, index) => index !== editingIndex && item === normalized,
  );
  if (duplicate) {
    return { ok: false, error: { code: "duplicate" } };
  }

  const nextPatterns =
    editingIndex === undefined
      ? [...existing, normalized]
      : existing.map((item, index) =>
          index === editingIndex ? normalized : item,
        );

  if (
    nextPatterns.length > FILES_EXCLUDE_MAX_ENTRIES ||
    Object.keys(buildFilesExcludeOverrides(nextPatterns)).length >
      FILES_EXCLUDE_MAX_ENTRIES
  ) {
    return {
      ok: false,
      error: { code: "too_many", max: FILES_EXCLUDE_MAX_ENTRIES },
    };
  }

  return { ok: true, pattern: normalized, nextPatterns };
}

export function formatExcludeValidationError(
  error: ExcludePatternValidationError,
  t: (key: string) => string,
): string {
  switch (error.code) {
    case "empty":
      return t("Enter an exclude pattern.");
    case "negated":
      return t("Negated patterns starting with ! are not supported.");
    case "control_chars":
      return t(
        "Exclude patterns cannot contain line breaks or NUL characters.",
      );
    case "too_long":
      return t("Exclude patterns must be {max} characters or fewer.").replace(
        "{max}",
        String(error.max),
      );
    case "invalid":
      return t("Enter a valid exclude pattern.");
    case "duplicate":
      return t("This exclude pattern is already in the list.");
    case "too_many":
      return t("You can register up to {max} exclude patterns.").replace(
        "{max}",
        String(error.max),
      );
  }
}

function ExcludeSection({
  hostKey,
  path,
  patterns: initial,
  registerEditor,
  t,
}: {
  hostKey: string;
  path: string;
  patterns: string[];
  registerEditor?: RegisterSettingsEditor;
  t: Props["t"];
}) {
  const [patterns, setPatterns] = useState<string[]>(initial);
  const [newPattern, setNewPattern] = useState("");
  const [addError, setAddError] = useState<string>();
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [editError, setEditError] = useState<string>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const draft = useRef(initial);
  const baseline = useRef(initial);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (patternsEqual(initial, baseline.current)) return;
    if (patternsEqual(draft.current, baseline.current)) {
      draft.current = initial;
      setPatterns(initial);
      setEditingIndex(null);
      setEditingValue("");
      setEditError(undefined);
    }
    baseline.current = initial;
  }, [initial]);

  useEffect(() => {
    if (editingIndex !== null) {
      editInputRef.current?.focus({ preventScroll: true });
      editInputRef.current?.select();
    }
  }, [editingIndex]);

  useEffect(() => {
    if (editingIndex === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== "Escape") return;
      const row = editInputRef.current?.closest("[data-iori-exclude-row]");
      const activeElement = document.activeElement;
      if (row && activeElement && !row.contains(activeElement)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setEditingIndex(null);
      setEditingValue("");
      setEditError(undefined);
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [editingIndex]);

  const dirty = !patternsEqual(patterns, baseline.current);

  const updatePatterns = (next: string[]) => {
    draft.current = next;
    setPatterns(next);
    setSaved(false);
    setError("");
  };

  const discard = () => {
    draft.current = baseline.current;
    setPatterns(baseline.current);
    setEditingIndex(null);
    setEditingValue("");
    setEditError(undefined);
    setNewPattern("");
    setAddError(undefined);
    setSaved(false);
    setError("");
  };

  const startEdit = (index: number) => {
    const pattern = draft.current[index];
    if (pattern === undefined) return;
    setEditingIndex(index);
    setEditingValue(pattern);
    setEditError(undefined);
  };

  const cancelEdit = () => {
    setEditingIndex(null);
    setEditingValue("");
    setEditError(undefined);
  };

  const commitEdit = () => {
    if (editingIndex === null) return;
    const result = validateExcludePatternInput(
      editingValue,
      draft.current,
      editingIndex,
    );
    if (!result.ok) {
      setEditError(formatExcludeValidationError(result.error, t));
      return;
    }
    setEditingIndex(null);
    setEditingValue("");
    setEditError(undefined);
    if (!patternsEqual(result.nextPatterns, draft.current)) {
      updatePatterns(result.nextPatterns);
    }
  };

  const removePattern = (index: number) => {
    const next = draft.current.filter((_, idx) => idx !== index);
    if (editingIndex === index) {
      cancelEdit();
    } else if (editingIndex !== null && editingIndex > index) {
      setEditingIndex(editingIndex - 1);
    }
    setAddError(undefined);
    updatePatterns(next);
  };

  const addPattern = () => {
    const result = validateExcludePatternInput(newPattern, draft.current);
    if (!result.ok) {
      setAddError(formatExcludeValidationError(result.error, t));
      return;
    }
    setNewPattern("");
    setAddError(undefined);
    updatePatterns(result.nextPatterns);
  };

  const resetToDefaults = () => {
    cancelEdit();
    setAddError(undefined);
    updatePatterns([...DEFAULT_FILES_EXCLUDE]);
  };

  const save = async (): Promise<boolean> => {
    if (busy) return false;
    let nextPatterns = draft.current;
    let committedEdit = false;
    let committedAdd = false;

    if (editingIndex !== null && editingIndex < nextPatterns.length) {
      const editResult = validateExcludePatternInput(
        editingValue,
        nextPatterns,
        editingIndex,
      );
      if (!editResult.ok) {
        setEditError(formatExcludeValidationError(editResult.error, t));
        return false;
      }
      nextPatterns = editResult.nextPatterns;
      committedEdit = true;
    }

    if (newPattern.trim().length > 0) {
      const addResult = validateExcludePatternInput(newPattern, nextPatterns);
      if (!addResult.ok) {
        setAddError(formatExcludeValidationError(addResult.error, t));
        return false;
      }
      nextPatterns = addResult.nextPatterns;
      committedAdd = true;
    }

    if (committedEdit || committedAdd) {
      draft.current = nextPatterns;
      setPatterns(nextPatterns);
      if (committedEdit) {
        cancelEdit();
      }
      if (committedAdd) {
        setNewPattern("");
        setAddError(undefined);
      }
    }

    const rawSubmitted = draft.current;
    const exclude = buildFilesExcludeOverrides(rawSubmitted);
    setBusy(true);
    setSaved(false);
    setError("");
    try {
      const response = await connection.requestHost(
        hostKey,
        "workspace.files.set",
        { path, exclude },
      );
      if (!response?.ok) throw new Error();
      const result = resolveEffectiveFilesExclude(response.result.exclude);
      baseline.current = result;
      if (patternsEqual(draft.current, rawSubmitted)) {
        draft.current = result;
        setPatterns(result);
        setSaved(true);
      }
      return true;
    } catch {
      setError("Could not save. Select Save to try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  useSaveableSettingsEditor(
    dirty,
    () => !patternsEqual(draft.current, baseline.current),
    registerEditor,
    discard,
    save,
  );

  return (
    <SettingsSection
      title={t("Exclude")}
      className="mobile:[&>.section-heading]:flex-col"
      description={t(
        "Configure glob patterns to exclude files and folders from the file tree, file search, workspace search, and ZIP downloads. Saving also updates open Files tabs. Files opened directly by path and files already open are not affected.",
      )}
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isDefaultExcludePatterns(patterns)}
          data-iori-action="workspace-files-exclude-reset"
          onClick={resetToDefaults}
        >
          {t("Reset to defaults")}
        </Button>
      }
      onSave={() => {
        if (dirty || Boolean(error)) void save();
      }}
    >
      {patterns.length === 0 ? (
        !newPattern.trim() && (
          <p
            className="m-0 text-xs leading-relaxed text-muted-foreground"
            data-iori-state="workspace-files-exclude-empty"
          >
            {t(
              dirty
                ? "Saving will remove all exclude patterns."
                : "No exclude patterns configured.",
            )}
          </p>
        )
      ) : (
        <div className="section-rows" data-iori-list="workspace-files-exclude">
          {patterns.map((pattern, index) =>
            editingIndex === index ? (
              <div
                key={pattern}
                data-iori-exclude-row={pattern}
                className="flex min-w-0 flex-col gap-1.5"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Input
                    ref={editInputRef}
                    value={editingValue}
                    placeholder={t("Exclude Pattern...")}
                    aria-label={t("Edit Exclude Item")}
                    aria-invalid={Boolean(editError)}
                    className="min-w-0 flex-1 font-mono text-xs [font-variant-ligatures:none]"
                    data-iori-field="workspace-files-exclude-edit"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(event) => {
                      setEditingValue(event.target.value);
                      setEditError(undefined);
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === "Enter") {
                        event.preventDefault();
                        event.stopPropagation();
                        commitEdit();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        event.nativeEvent.stopImmediatePropagation();
                        cancelEdit();
                      }
                    }}
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-foreground hover:text-primary mobile:size-10"
                      aria-label={t("OK")}
                      title={t("OK")}
                      data-iori-action="workspace-files-exclude-edit-confirm"
                      onClick={commitEdit}
                    >
                      <Check className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-foreground mobile:size-10"
                      aria-label={t("Cancel")}
                      title={t("Cancel")}
                      data-iori-action="workspace-files-exclude-edit-cancel"
                      onClick={cancelEdit}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                {editError && <ErrorMessage message={editError} />}
              </div>
            ) : (
              <div
                key={pattern}
                data-iori-exclude-row={pattern}
                className="flex min-w-0 items-center justify-between gap-2"
              >
                <span
                  className="min-w-0 flex-1 truncate font-mono text-xs text-foreground [font-variant-ligatures:none]"
                  title={pattern}
                >
                  {pattern}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:text-foreground mobile:size-10"
                    aria-label={t("Edit Exclude Item")}
                    title={t("Edit Exclude Item")}
                    data-iori-action="workspace-files-exclude-edit"
                    onClick={() => startEdit(index)}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:text-destructive mobile:size-10"
                    aria-label={t("Remove Exclude Item")}
                    title={t("Remove Exclude Item")}
                    data-iori-action="workspace-files-exclude-remove"
                    onClick={() => removePattern(index)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ),
          )}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <Input
            value={newPattern}
            placeholder={t("Exclude Pattern...")}
            aria-label={t("Exclude Pattern...")}
            aria-invalid={Boolean(addError)}
            className="min-w-0 flex-[1_1_8rem] font-mono text-xs [font-variant-ligatures:none]"
            data-iori-field="workspace-files-exclude-add"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => {
              setNewPattern(event.target.value);
              setAddError(undefined);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                addPattern();
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            data-iori-action="workspace-files-exclude-add"
            onClick={addPattern}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            {t("Add Pattern")}
          </Button>
        </div>
        {addError && <ErrorMessage message={addError} />}
      </div>
      <SectionSave
        t={t}
        busy={busy}
        dirty={dirty}
        action="save-workspace-files"
        discardAction="discard-workspace-files"
        onDiscard={discard}
        onSave={() => void save()}
        error={Boolean(error)}
        state="workspace-files-saved"
        message={error ? t(error) : saved ? t("Settings saved") : undefined}
      />
    </SettingsSection>
  );
}

export function WorkspaceFilesSettings({
  hostKey,
  path,
  t,
  registerEditor,
}: Props) {
  const [settings, setSettings] = useState<Settings>();
  const [failed, setFailed] = useState(false);
  const reading = useRef(0);

  const load = useCallback(async () => {
    const revision = ++reading.current;
    try {
      const response = await connection.requestHost(
        hostKey,
        "workspace.files.get",
        { path },
      );
      if (revision !== reading.current) return;
      if (!response?.ok) throw new Error();
      setSettings(response.result);
      setFailed(false);
    } catch {
      if (revision === reading.current) setFailed(true);
    }
  }, [hostKey, path]);

  useEffect(() => {
    void load();
    const stop = connection.subscribeHostEvents((host, event) => {
      if (host !== hostKey) return;
      if (
        event.type === "workspace.files.changed" &&
        samePath(event.workspacePath, path)
      ) {
        setSettings(event.settings);
        setFailed(false);
      } else if (event.type === "folders.changed") {
        void load();
      }
    });
    return () => {
      stop();
    };
  }, [hostKey, path, load]);

  const effectivePatterns = useMemo(
    () => (settings ? resolveEffectiveFilesExclude(settings.exclude) : []),
    [settings],
  );

  const mode = failed && !settings ? "error" : !settings ? "loading" : "ready";

  return (
    <div
      className="flex min-w-0 flex-col gap-7"
      data-iori-view="workspace-files-settings"
      data-iori-workspace-path={path}
    >
      <AsyncState
        mode={mode}
        t={t}
        compact
        skeletonRows={3}
        emptyIcon={<FileText className="size-4" aria-hidden="true" />}
        emptyTitle=""
        errorTitle={t("Could not load settings. Retry.")}
        retryLabel={t("Retry")}
        onRetry={() => void load()}
      >
        {failed && settings && (
          <LoadRecovery
            message={t("Could not load settings. Retry.")}
            retryLabel={t("Retry")}
            onRetry={() => void load()}
          />
        )}
        {settings && (
          <ExcludeSection
            hostKey={hostKey}
            path={path}
            patterns={effectivePatterns}
            registerEditor={registerEditor}
            t={t}
          />
        )}
      </AsyncState>
    </div>
  );
}
