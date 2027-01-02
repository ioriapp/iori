import type { EditorFileInfo } from "./FileInfoBar.tsx";
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  Compartment,
  EditorSelection,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Transaction,
  type Extension,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  defaultKeymap,
  deleteLine,
  history,
  historyKeymap,
  indentWithTab,
  redo,
} from "@codemirror/commands";
import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  highlightSelectionMatches,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  searchKeymap,
  setSearchQuery,
} from "@codemirror/search";
import {
  LanguageDescription,
  bracketMatching,
  indentOnInput,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import {
  AlertTriangle,
  CircleAlert,
  ClipboardCopy,
  Copy,
  CornerDownLeft,
  Search,
  X,
} from "lucide-react";
import type { FileInfo } from "@iori/protocol";
import type { LineJump } from "../workspace-panel.tsx";
import { ConflictDiffDialog } from "./ConflictDiffDialog.tsx";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { translator } from "../i18n.ts";
import { native } from "../native.ts";
import { PathMenu, type MenuAction } from "../reading/PathMenu.tsx";
import { ReadingError } from "../reading/ReadingError.tsx";
import { ReadingLoading } from "../reading/ReadingStates.tsx";
import type { TextPosition } from "../reading/TextRows.tsx";
import {
  ReadError,
  decodeBytes,
  isAbort,
  readErrorCopy,
  type ReadingTransport,
} from "../reading/transport.ts";
import {
  editorPhrasesExtension,
  ioriEditorExtensions,
} from "./codemirror-theme.ts";
import {
  EditorFindPanel,
  type EditorFindFocusRequest,
} from "./EditorFindPanel.tsx";
import {
  adjustScrollTopForTopSpace,
  computeSearchMatchSummary,
  type SearchMatchSummary,
} from "./editor-find.ts";
import { MAX_EDIT_BYTES } from "./surface-limits.ts";

function createHiddenSearchPanel() {
  const dom = document.createElement("div");
  dom.style.display = "none";
  dom.setAttribute("aria-hidden", "true");
  return { dom };
}

export const MAX_EDIT_LINE_LENGTH = 20_000;

const READ_CHUNK_BYTES = 524_288;
const AUTOSAVE_DEBOUNCE_MS = 800;
const MAX_READ_RETRIES = 3;

export type FileSaveParams = {
  contentBase64: string;
  expectedRevision?: string;
  force?: boolean;
};

export type FileSaveResult = {
  revision: string;
  sizeBytes: number;
  modifiedAtMs: number;
};

export type CodeEditorStatus = {
  dirty: boolean;
  saving: boolean;
  conflict: boolean;
  saveError?: string;
  editing: boolean;
  readOnly: boolean;
};

export type CodeEditorHandle = {
  save(force?: boolean): Promise<boolean>;
  reload(): Promise<void>;
  isDirty(): boolean;
  hasPendingChanges(): boolean;
  waitForPendingSave(): Promise<boolean>;
  editorPosition(): { line: number; column?: number } | undefined;
  markConflict(): void;
  hasConflict(): boolean;
  hasSaveError(): boolean;
  setEditing(editing: boolean): void;
  goToLine(line: number): void;
  openFind(replace?: boolean): void;
};

export type CodeEditorSurfaceProps = {
  handle?: Ref<CodeEditorHandle>;
  transport: ReadingTransport;
  root: string;
  info: FileInfo;
  /** Another file is being opened: drop this file's buffer, keep the editor. */
  suspended?: boolean;
  position: TextPosition;
  onPosition: (value: TextPosition) => void;
  wrap: boolean;
  locale: string;
  editing: boolean;
  onEditingChange?: (editing: boolean) => void;
  findRequest?: number;
  replaceRequest?: number;
  goToRequest?: number;
  jumpRequest?: LineJump;
  extraActions?: MenuAction[];
  refresh: number;
  saveFile: (params: FileSaveParams) => Promise<FileSaveResult>;
  onReloadReplacement?: () => void;
  onSaved?: (result: FileSaveResult, lineCount: number) => void;
  onFileInfo?: (info: EditorFileInfo) => void;
  onStatusChange?: (status: CodeEditorStatus) => void;
  onFallbackReadOnly: (
    reason: "too_large" | "invalid_utf8" | "long_line",
  ) => void;
};

type DecodedFile = {
  text: string;
  revision: string | undefined;
  hasBom: boolean;
  mixedEol?: boolean;
  eol: "\n" | "\r\n";
};

function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(
      offset,
      Math.min(offset + chunkSize, bytes.length),
    );
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

function encodeDocumentToBase64(
  text: string,
  eol: "\n" | "\r\n",
  hasBom: boolean,
): string {
  const normalized = eol === "\r\n" ? text.replaceAll("\n", "\r\n") : text;
  const body = new TextEncoder().encode(normalized);
  if (!hasBom) return encodeBase64(body);
  const withBom = new Uint8Array(body.length + 3);
  withBom[0] = 0xef;
  withBom[1] = 0xbb;
  withBom[2] = 0xbf;
  withBom.set(body, 3);
  return encodeBase64(withBom);
}

function hasOversizedLine(text: string): boolean {
  let start = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index === text.length || text.charCodeAt(index) === 10) {
      if (index - start > MAX_EDIT_LINE_LENGTH) return true;
      start = index + 1;
    }
  }
  return false;
}

function concatBytes(parts: Uint8Array[], totalLength: number): Uint8Array {
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    combined.set(part, offset);
    offset += part.length;
  }
  return combined;
}

async function readFullEditableFile(
  transport: ReadingTransport,
  root: string,
  path: string,
  signal: AbortSignal,
): Promise<
  | { ok: true; file: DecodedFile }
  | { ok: false; reason: "too_large" | "invalid_utf8" | "long_line" }
> {
  for (let attempt = 0; attempt <= MAX_READ_RETRIES; attempt += 1) {
    const parts: Uint8Array[] = [];
    let totalBytes = 0;
    let offset = 0;
    let readRevision: string | undefined;
    let restarted = false;

    for (;;) {
      const result = await transport.request(
        "files.read",
        { root, path, offset, length: READ_CHUNK_BYTES },
        signal,
      );
      if (readRevision === undefined) {
        readRevision = result.revision;
      } else if (result.revision !== readRevision) {
        restarted = true;
        break;
      }
      const chunk = decodeBytes(result.bytesBase64);
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_EDIT_BYTES) {
        return { ok: false, reason: "too_large" };
      }
      parts.push(chunk);
      offset = result.nextOffset;
      if (result.eof) break;
    }

    if (restarted) continue;

    const allBytes = concatBytes(parts, totalBytes);
    const hasBom =
      allBytes.length >= 3 &&
      allBytes[0] === 0xef &&
      allBytes[1] === 0xbb &&
      allBytes[2] === 0xbf;
    const contentBytes = hasBom ? allBytes.subarray(3) : allBytes;

    let decoded: string;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(contentBytes);
    } catch {
      return { ok: false, reason: "invalid_utf8" };
    }

    let crlfCount = 0;
    let lfOnlyCount = 0;
    for (let index = 0; index < decoded.length; index += 1) {
      if (decoded.charCodeAt(index) === 10) {
        if (index > 0 && decoded.charCodeAt(index - 1) === 13) crlfCount += 1;
        else lfOnlyCount += 1;
      }
    }
    const eol: "\n" | "\r\n" = crlfCount > lfOnlyCount ? "\r\n" : "\n";
    const text = decoded.replaceAll("\r\n", "\n");
    if (hasOversizedLine(text)) {
      return { ok: false, reason: "long_line" };
    }
    return {
      ok: true,
      file: {
        text,
        revision: readRevision,
        hasBom,
        eol,
        mixedEol: crlfCount > 0 && lfOnlyCount > 0,
      },
    };
  }
  throw new ReadError("read_failed");
}

function needsRead(info: FileInfo): boolean {
  return (
    info.sizeBytes !== 0 &&
    !(info.sizeBytes !== undefined && info.sizeBytes > MAX_EDIT_BYTES)
  );
}

function fileNameOf(path: string): string {
  const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return slash < 0 ? path : path.slice(slash + 1);
}

const setSelectedLinesEffect = StateEffect.define<
  { start: number; end: number } | undefined
>();

const setFindTopSpaceEffect = StateEffect.define<number>();

class FindTopSpaceWidget extends WidgetType {
  readonly height: number;
  constructor(height: number) {
    super();
    this.height = height;
  }
  eq(other: FindTopSpaceWidget): boolean {
    return this.height === other.height;
  }
  get estimatedHeight(): number {
    return this.height;
  }
  toDOM(): HTMLElement {
    const el = document.createElement("div");
    el.style.height = `${this.height}px`;
    el.style.pointerEvents = "none";
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}

const findTopSpaceField = StateField.define<{
  height: number;
  decorations: DecorationSet;
}>({
  create: () => ({ height: 0, decorations: Decoration.none }),
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setFindTopSpaceEffect)) {
        const nextHeight = Math.max(0, effect.value);
        if (nextHeight === value.height) return value;
        return {
          height: nextHeight,
          decorations:
            nextHeight > 0
              ? Decoration.set([
                  Decoration.widget({
                    widget: new FindTopSpaceWidget(nextHeight),
                    side: -1,
                    block: true,
                  }).range(0),
                ])
              : Decoration.none,
        };
      }
    }
    return value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
});

const selectedLinesField = StateField.define<
  { start: number; end: number } | undefined
>({
  create: () => undefined,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setSelectedLinesEffect)) return effect.value;
    }
    return value;
  },
});

function visibleLineAttributes(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const selected = view.state.field(selectedLinesField, false);
  const selectedStart = selected
    ? Math.min(selected.start, selected.end) + 1
    : undefined;
  const selectedEnd = selected
    ? Math.max(selected.start, selected.end) + 1
    : undefined;
  let lastLine = 0;
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      if (line.number > lastLine) {
        const isSelected =
          selectedStart !== undefined &&
          selectedEnd !== undefined &&
          line.number >= selectedStart &&
          line.number <= selectedEnd;
        builder.add(
          line.from,
          line.from,
          Decoration.line({
            attributes: {
              "data-iori-line": String(line.number),
              ...(isSelected ? { "data-selected": "true" } : {}),
            },
          }),
        );
        lastLine = line.number;
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const lineNumberAttributePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = visibleLineAttributes(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.transactions.some((tr) =>
          tr.effects.some((effect) => effect.is(setSelectedLinesEffect)),
        )
      ) {
        this.decorations = visibleLineAttributes(update.view);
      }
    }
  },
  { decorations: (value) => value.decorations },
);

/**
 * CodeMirror 6 text editor surface for Files View: always-editable on desktop,
 * read-only toggleable on touch devices, debounced autosave, external conflict
 * detection and recovery, search/replace, go-to-line, and gutter line selection.
 */
export function CodeEditorSurface({
  handle,
  transport,
  root,
  info,
  suspended = false,
  position,
  onPosition,
  wrap,
  locale,
  editing,
  onEditingChange,
  findRequest = 0,
  replaceRequest = 0,
  goToRequest = 0,
  jumpRequest,
  extraActions = [],
  refresh,
  saveFile,
  onReloadReplacement,
  onSaved,
  onFileInfo,
  onStatusChange,
  onFallbackReadOnly,
}: CodeEditorSurfaceProps) {
  const t = translator(locale);

  const [loading, setLoading] = useState(() => needsRead(info));
  const [loadError, setLoadError] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [editingState, setEditingState] = useState(editing);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [diffText, setDiffText] = useState<string>();
  const [saveError, setSaveError] = useState<string>();
  const [goToOpen, setGoToOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState(() => position.query);
  const [replaceText, setReplaceText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [regexp, setRegexp] = useState(false);
  const [findSummary, setFindSummary] = useState<SearchMatchSummary>({
    kind: "empty",
  });
  const [findFocusRequest, setFindFocusRequest] =
    useState<EditorFindFocusRequest>({
      target: "find",
      seq: 0,
    });
  const [docLineCount, setDocLineCount] = useState(1);
  const [contextSnapshot, setContextSnapshot] = useState<{
    hasText: boolean;
    editorPosition?: { line: number; column?: number };
    lines?: { start: number; end: number };
    hasLineSelection: boolean;
  }>({ hasText: false, hasLineSelection: false });

  const hostRef = useRef<HTMLDivElement>(null);
  const goToInputRef = useRef<HTMLInputElement>(null);
  const viewRef = useRef<EditorView | null>(null);

  // Compartments for dynamic CodeMirror reconfiguration.
  const historyCompartment = useRef(new Compartment());
  const readOnlyCompartment = useRef(new Compartment());
  const editableCompartment = useRef(new Compartment());
  const wrapCompartment = useRef(new Compartment());
  const languageCompartment = useRef(new Compartment());
  const phrasesCompartment = useRef(new Compartment());

  // Mutable refs for async callbacks and CodeMirror event handlers.
  const latestPositionRef = useRef(position);
  latestPositionRef.current = position;
  const onPositionRef = useRef(onPosition);
  onPositionRef.current = onPosition;
  const saveFileRef = useRef(saveFile);
  saveFileRef.current = saveFile;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const onFallbackRef = useRef(onFallbackReadOnly);
  onFallbackRef.current = onFallbackReadOnly;
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const editingRef = useRef(editingState);
  editingRef.current = editingState;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;
  const saveErrorRef = useRef(saveError);
  saveErrorRef.current = saveError;
  const findOpenRef = useRef(findOpen);
  findOpenRef.current = findOpen;
  const findStateRef = useRef({
    query: findQuery,
    replace: replaceText,
    caseSensitive,
    wholeWord,
    regexp,
  });
  findStateRef.current = {
    query: findQuery,
    replace: replaceText,
    caseSensitive,
    wholeWord,
    regexp,
  };

  const savedTextRef = useRef("");
  const savedRevisionRef = useRef<string | undefined>(info.revision);
  const latestInfoRevisionRef = useRef<string | undefined>(info.revision);
  latestInfoRevisionRef.current = info.revision;
  const appliedJumpIdRef = useRef<number | undefined>(undefined);
  const hasBomRef = useRef(false);
  const eolRef = useRef<"\n" | "\r\n">("\n");
  const mixedEolRef = useRef(false);
  const language = useMemo(
    () => LanguageDescription.matchFilename(languages, fileNameOf(info.path)),
    [info.path],
  );
  const reportFileInfo = useRef<(state: EditorState) => void>(() => {});
  reportFileInfo.current = (state) => {
    const head = state.selection.main.head;
    const line = state.doc.lineAt(head);
    onFileInfo?.({
      path: info.path,
      cursor: { line: line.number, column: head - line.from + 1 },
      encoding: hasBomRef.current ? "UTF-8 with BOM" : "UTF-8",
      eol: mixedEolRef.current
        ? "Mixed"
        : eolRef.current === "\r\n"
          ? "CRLF"
          : "LF",
      language: language?.name,
    });
  };
  const loadedRef = useRef(false);
  const suppressingChangesRef = useRef(false);
  const autosaveTimerRef = useRef<number | undefined>(undefined);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const editVersion = useRef(0);
  // Changes whenever the surface leaves a file, so late responses are dropped.
  const fileSessionRef = useRef(0);
  const readAbortRef = useRef<AbortController | null>(null);
  const lineAnchorRef = useRef<number | undefined>(undefined);
  const scrollRafRef = useRef<number | undefined>(undefined);
  const fallbackSentRef = useRef(false);
  const initialTopAppliedRef = useRef(false);
  const findTopSpaceRef = useRef(0);

  const clearAutosaveTimer = useCallback(() => {
    if (autosaveTimerRef.current !== undefined) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = undefined;
    }
  }, []);

  const hasPendingChanges = useCallback(
    () =>
      dirtyRef.current ||
      savingRef.current ||
      conflictRef.current ||
      Boolean(saveErrorRef.current),
    [],
  );
  const editorPosition = useCallback(
    (point?: { y: number; gutter: boolean }) => {
      const view = viewRef.current;
      if (!view?.state.doc.length || !loadedRef.current) return;
      const { doc, selection } = view.state;
      const range = latestPositionRef.current.selection;
      const offset = selection.main.from;
      const line = doc.lineAt(offset);
      if (point) {
        const clicked = view.lineBlockAtHeight(point.y - view.documentTop);
        const number = doc.lineAt(clicked.from).number;
        if (
          point.gutter ||
          (number !== line.number && selection.main.empty && !range)
        )
          return { line: number };
      }
      if (range) return { line: Math.min(range.start, range.end) + 1 };
      return { line: line.number, column: offset - line.from + 1 };
    },
    [],
  );
  const markConflict = useCallback(() => {
    readAbortRef.current?.abort();
    clearAutosaveTimer();
    if (!conflictRef.current) {
      saveErrorRef.current = undefined;
      setSaveError(undefined);
    }
    conflictRef.current = true;
    setConflict(true);
  }, [clearAutosaveTimer]);

  const triggerFallback = useCallback(
    (reason: "too_large" | "invalid_utf8" | "long_line") => {
      if (fallbackSentRef.current) return;
      fallbackSentRef.current = true;
      clearAutosaveTimer();
      onFallbackRef.current(reason);
    },
    [clearAutosaveTimer],
  );

  // Sync controlled `editing` prop into internal state.
  useEffect(() => {
    setEditingState(editing);
  }, [editing]);

  // Report status transitions to parent.
  useEffect(() => {
    if (suspended) return;
    onStatusChange?.({
      dirty,
      saving,
      conflict,
      saveError,
      editing: editingState,
      readOnly: !editingState,
    });
  }, [
    onStatusChange,
    info.path,
    suspended,
    dirty,
    saving,
    conflict,
    saveError,
    editingState,
  ]);

  const scheduleAutosaveRef = useRef<() => void>(() => {});
  const loadFromHostRef = useRef<
    (options: {
      preserveView: boolean;
      clearConflict: boolean;
      emptyFastPath?: boolean;
    }) => Promise<void>
  >(async () => {});

  const performSave = useCallback(
    async (force = false): Promise<boolean> => {
      clearAutosaveTimer();
      const session = fileSessionRef.current;
      while (inFlightSaveRef.current) {
        const saved = await inFlightSaveRef.current;
        if (session !== fileSessionRef.current) return false;
        if (!saved && !force) return false;
      }
      const view = viewRef.current;
      if (!view || !loadedRef.current) return false;
      if (conflictRef.current && !force) return false;

      const lineCount = view.state.doc.lines;
      const currentText = view.state.doc.toString();
      if (
        !force &&
        !saveErrorRef.current &&
        currentText === savedTextRef.current
      ) {
        dirtyRef.current = false;
        setDirty(false);
        return true;
      }

      const task = (async (): Promise<boolean> => {
        savingRef.current = true;
        setSaving(true);
        const previousRevision = savedRevisionRef.current;
        const watchedAtStart = latestInfoRevisionRef.current;
        try {
          const contentBase64 = encodeDocumentToBase64(
            currentText,
            eolRef.current,
            hasBomRef.current,
          );
          const result = await saveFileRef.current({
            contentBase64,
            ...(force
              ? { force: true }
              : previousRevision !== undefined
                ? { expectedRevision: previousRevision }
                : {}),
          });
          if (session !== fileSessionRef.current) return true;
          // A replacement may have been reported after the Host wrote this
          // version but before we received its response.
          if (!force && conflictRef.current) return false;
          savedRevisionRef.current = result.revision;
          savedTextRef.current = currentText;
          if (force) {
            conflictRef.current = false;
            setConflict(false);
          }
          saveErrorRef.current = undefined;
          setSaveError(undefined);
          mixedEolRef.current = false;
          if (viewRef.current) reportFileInfo.current(viewRef.current.state);
          const latestView = viewRef.current;
          const stillDirty =
            latestView !== null &&
            latestView.state.doc.toString() !== savedTextRef.current;
          dirtyRef.current = stillDirty;
          setDirty(stillDirty);
          // Publishing a large intermediate save would switch to the read-only
          // view before the subsequent edits have been saved.
          if (!stillDirty || result.sizeBytes <= MAX_EDIT_BYTES)
            onSavedRef.current?.(result, lineCount);
          const watchedRevision = latestInfoRevisionRef.current;
          // A chained save may start before the previous save is rendered.
          if (
            watchedRevision &&
            watchedRevision !== result.revision &&
            watchedRevision !== previousRevision &&
            watchedRevision !== watchedAtStart
          ) {
            // A real external change arrived while this save was in flight.
            if (stillDirty) {
              markConflict();
              return true;
            }
            void loadFromHostRef.current({
              preserveView: true,
              clearConflict: false,
            });
            return true;
          }
          if (stillDirty && !conflictRef.current && editingRef.current) {
            scheduleAutosaveRef.current();
          }
          return true;
        } catch (error) {
          if (session !== fileSessionRef.current) return false;
          if (error instanceof ReadError && error.code === "file_conflict") {
            markConflict();
            return false;
          }
          if (!force && conflictRef.current) return false;
          const translate = translator(localeRef.current);
          const message =
            error instanceof ReadError && error.code === "permission_denied"
              ? translate("You do not have permission to save this file.")
              : error instanceof ReadError && error.code === "path_not_found"
                ? translate("File not found.")
                : translate("Could not save.");
          saveErrorRef.current = message;
          setSaveError(message);
          return false;
        } finally {
          if (session === fileSessionRef.current) {
            savingRef.current = false;
            setSaving(false);
            inFlightSaveRef.current = null;
          }
        }
      })();

      inFlightSaveRef.current = task;
      const ok = await task;
      // If user typed more while this save was running and caller asked to save,
      // flush the newer text as well when not in conflict.
      if (
        ok &&
        session === fileSessionRef.current &&
        !conflictRef.current &&
        viewRef.current &&
        viewRef.current.state.doc.toString() !== savedTextRef.current
      ) {
        return performSave(false);
      }
      return ok;
    },
    [clearAutosaveTimer, markConflict],
  );

  const scheduleAutosave = useCallback(() => {
    clearAutosaveTimer();
    if (conflictRef.current || !editingRef.current) return;
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = undefined;
      if (!conflictRef.current && editingRef.current && dirtyRef.current) {
        void performSave(false);
      }
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [clearAutosaveTimer, performSave]);
  scheduleAutosaveRef.current = scheduleAutosave;

  const applyDocumentContent = useCallback(
    (
      file: DecodedFile,
      options: { preserveView: boolean; clearConflict: boolean },
    ) => {
      const view = viewRef.current;
      savedTextRef.current = file.text;
      savedRevisionRef.current = file.revision;
      hasBomRef.current = file.hasBom;
      eolRef.current = file.eol;
      mixedEolRef.current = file.mixedEol ?? false;
      dirtyRef.current = false;
      setDirty(false);
      saveErrorRef.current = undefined;
      setSaveError(undefined);
      if (options.clearConflict) {
        conflictRef.current = false;
        setConflict(false);
      }
      if (!view) return;

      const prevScrollTop = view.scrollDOM.scrollTop;
      const prevScrollLeft = view.scrollDOM.scrollLeft;
      const prevSel = view.state.selection.main;
      const nextLen = file.text.length;
      const anchor = Math.min(prevSel.anchor, nextLen);
      const head = Math.min(prevSel.head, nextLen);

      const currentText = view.state.doc.toString();
      if (currentText !== file.text) {
        suppressingChangesRef.current = true;
        try {
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: file.text },
            selection: options.preserveView
              ? EditorSelection.single(anchor, head)
              : EditorSelection.cursor(0),
            annotations: Transaction.addToHistory.of(false),
            effects: historyCompartment.current.reconfigure([]),
          });
          view.dispatch({
            effects: historyCompartment.current.reconfigure(history()),
          });
        } finally {
          suppressingChangesRef.current = false;
        }
      }

      reportFileInfo.current(view.state);
      setDocLineCount(view.state.doc.lines);
      if (options.preserveView) {
        view.scrollDOM.scrollTop = prevScrollTop;
        view.scrollDOM.scrollLeft = prevScrollLeft;
      } else if (!initialTopAppliedRef.current) {
        initialTopAppliedRef.current = true;
        const targetLine = Math.min(
          Math.max(1, latestPositionRef.current.top + 1),
          view.state.doc.lines,
        );
        if (targetLine > 1) {
          const line = view.state.doc.line(targetLine);
          view.dispatch({
            effects: EditorView.scrollIntoView(line.from, { y: "start" }),
          });
        }
      }
    },
    [],
  );

  const loadFromHost = useCallback(
    async (options: {
      preserveView: boolean;
      clearConflict: boolean;
      emptyFastPath?: boolean;
    }): Promise<void> => {
      if (info.sizeBytes !== undefined && info.sizeBytes > MAX_EDIT_BYTES) {
        triggerFallback("too_large");
        return;
      }
      readAbortRef.current?.abort();
      if (options.emptyFastPath && info.sizeBytes === 0) {
        setLoading(false);
        setLoadError(undefined);
        loadedRef.current = true;
        setLoaded(true);
        applyDocumentContent(
          {
            text: "",
            revision: info.revision,
            hasBom: false,
            eol: "\n",
          },
          options,
        );
        return;
      }

      const controller = new AbortController();
      const version = editVersion.current;
      readAbortRef.current = controller;
      if (!loadedRef.current) setLoading(true);
      setLoadError(undefined);
      try {
        const result = await readFullEditableFile(
          transport,
          root,
          info.path,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (
          version !== editVersion.current ||
          (!options.clearConflict && hasPendingChanges())
        ) {
          markConflict();
          return;
        }
        if (!result.ok) {
          triggerFallback(result.reason);
          return;
        }
        loadedRef.current = true;
        setLoaded(true);
        setLoading(false);
        applyDocumentContent(result.file, options);
      } catch (error) {
        if (controller.signal.aborted || isAbort(error)) return;
        setLoading(false);
        setLoadError(
          readErrorCopy(error, localeRef.current) ??
            translator(localeRef.current)("Could not read this."),
        );
      } finally {
        if (readAbortRef.current === controller) {
          readAbortRef.current = null;
        }
      }
    },
    [
      applyDocumentContent,
      hasPendingChanges,
      markConflict,
      info.path,
      info.revision,
      info.sizeBytes,
      root,
      transport,
      triggerFallback,
    ],
  );
  loadFromHostRef.current = loadFromHost;
  const reload = useCallback(async () => {
    if (onReloadReplacement) onReloadReplacement();
    else await loadFromHost({ preserveView: true, clearConflict: true });
  }, [loadFromHost, onReloadReplacement]);

  const goToLine = useCallback((lineNumber: number, endLine?: number) => {
    const view = viewRef.current;
    if (!view) return;
    const { doc } = view.state;
    const line = doc.line(
      Math.min(Math.max(1, Math.trunc(lineNumber)), doc.lines),
    );
    const last =
      endLine !== undefined && endLine > lineNumber
        ? doc.line(Math.min(Math.trunc(endLine), doc.lines))
        : line;
    lineAnchorRef.current = undefined;
    view.dispatch({
      selection:
        last.number > line.number
          ? EditorSelection.range(line.from, last.to)
          : EditorSelection.cursor(line.from),
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    view.focus();
    onPositionRef.current({
      ...latestPositionRef.current,
      top: line.number - 1,
      selection: { start: line.number - 1, end: last.number - 1 },
    });
  }, []);

  const applySearchState = useCallback(
    (
      next: {
        query: string;
        replace: string;
        caseSensitive: boolean;
        wholeWord: boolean;
        regexp: boolean;
      },
      options?: { syncPosition?: boolean },
    ) => {
      findStateRef.current = next;
      setFindQuery(next.query);
      setReplaceText(next.replace);
      setCaseSensitive(next.caseSensitive);
      setWholeWord(next.wholeWord);
      setRegexp(next.regexp);

      const view = viewRef.current;
      if (view) {
        const sq = new SearchQuery({
          search: next.query,
          replace: next.replace,
          caseSensitive: next.caseSensitive,
          wholeWord: next.wholeWord,
          regexp: next.regexp,
        });
        view.dispatch({ effects: setSearchQuery.of(sq) });
        setFindSummary(computeSearchMatchSummary(view.state, sq));
      } else {
        setFindSummary({ kind: "empty" });
      }

      if (
        options?.syncPosition !== false &&
        next.query !== latestPositionRef.current.query
      ) {
        onPositionRef.current({
          ...latestPositionRef.current,
          query: next.query,
        });
      }
    },
    [],
  );

  const applyFindTopSpace = useCallback((nextSpace: number) => {
    const next = Math.max(0, nextSpace);
    const prev = findTopSpaceRef.current;
    if (next === prev) return;
    findTopSpaceRef.current = next;
    const view = viewRef.current;
    if (!view) return;
    const prevScrollTop = view.scrollDOM.scrollTop;
    view.dispatch({ effects: setFindTopSpaceEffect.of(next) });
    if (prevScrollTop > 0) {
      view.scrollDOM.scrollTop = adjustScrollTopForTopSpace(
        prevScrollTop,
        prev,
        next,
      );
    }
  }, []);

  const closeFind = useCallback(
    (focusEditor = true) => {
      findOpenRef.current = false;
      setFindOpen(false);
      applyFindTopSpace(0);
      const view = viewRef.current;
      if (view) {
        closeSearchPanel(view);
        if (focusEditor) view.focus();
      }
    },
    [applyFindTopSpace],
  );

  useEffect(() => {
    if (!findOpen) applyFindTopSpace(0);
  }, [findOpen, applyFindTopSpace]);

  const openGoTo = useCallback(() => {
    closeFind(false);
    setGoToOpen(true);
  }, [closeFind]);

  const openFind = useCallback((replace = false) => {
    const view = viewRef.current;
    if (!view) return;
    setGoToOpen(false);

    const sel = view.state.selection.main;
    const selectedText =
      !sel.empty && sel.to <= sel.from + 100
        ? view.state.sliceDoc(sel.from, sel.to)
        : "";
    const singleLineSelection =
      selectedText && !selectedText.includes("\n") ? selectedText : "";

    const current = findStateRef.current;
    const nextState = {
      ...current,
      query: singleLineSelection || current.query,
    };
    const sq = new SearchQuery({
      search: nextState.query,
      replace: nextState.replace,
      caseSensitive: nextState.caseSensitive,
      wholeWord: nextState.wholeWord,
      regexp: nextState.regexp,
    });

    openSearchPanel(view);
    view.dispatch({ effects: setSearchQuery.of(sq) });
    findStateRef.current = nextState;
    setFindQuery(nextState.query);
    setFindSummary(computeSearchMatchSummary(view.state, sq));
    if (nextState.query !== latestPositionRef.current.query) {
      onPositionRef.current({
        ...latestPositionRef.current,
        query: nextState.query,
      });
    }

    const wasOpen = findOpenRef.current;
    findOpenRef.current = true;
    setFindOpen(true);

    if (replace && editingRef.current) {
      setReplaceOpen(true);
      setFindFocusRequest((prev) => ({ target: "replace", seq: prev.seq + 1 }));
    } else {
      if (!wasOpen) {
        setReplaceOpen(false);
      }
      setFindFocusRequest((prev) => ({ target: "find", seq: prev.seq + 1 }));
    }
  }, []);

  const setEditing = useCallback((next: boolean) => {
    setEditingState(next);
    onEditingChangeRef.current?.(next);
  }, []);

  useImperativeHandle(
    handle,
    () => ({
      save: (force?: boolean) => performSave(Boolean(force)),
      reload,
      hasPendingChanges,
      editorPosition,
      waitForPendingSave: async () => {
        while (inFlightSaveRef.current) await inFlightSaveRef.current;
        return hasPendingChanges();
      },
      markConflict,
      isDirty: () => dirtyRef.current,
      hasConflict: () => conflictRef.current,
      hasSaveError: () => Boolean(saveErrorRef.current),
      setEditing,
      goToLine,
      openFind,
    }),
    [
      goToLine,
      editorPosition,
      hasPendingChanges,
      markConflict,
      reload,
      openFind,
      performSave,
      setEditing,
    ],
  );

  const createEditorState = () => {
    const extensions: Extension[] = [
      lineNumbers({
        domEventHandlers: {
          mousedown(view, line, event) {
            if (!(event instanceof MouseEvent) || event.button !== 0)
              return false;
            event.preventDefault();
            view.focus();
            const clickedLine = view.state.doc.lineAt(line.from).number;
            const clickedIndex = clickedLine - 1;
            const anchorIndex =
              event.shiftKey && lineAnchorRef.current !== undefined
                ? lineAnchorRef.current
                : clickedIndex;
            lineAnchorRef.current = anchorIndex;
            const startIndex = Math.min(anchorIndex, clickedIndex);
            const endIndex = Math.max(anchorIndex, clickedIndex);
            const startLine = view.state.doc.line(startIndex + 1);
            const endLine = view.state.doc.line(endIndex + 1);
            view.dispatch({
              selection: EditorSelection.range(startLine.from, endLine.to),
            });
            onPositionRef.current({
              ...latestPositionRef.current,
              selection: { start: startIndex, end: endIndex },
            });
            return true;
          },
        },
      }),
      highlightActiveLineGutter(),
      historyCompartment.current.of(history()),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      selectedLinesField,
      lineNumberAttributePlugin,
      findTopSpaceField,
      EditorView.scrollMargins.of((view) => {
        const top = view.state.field(findTopSpaceField, false)?.height ?? 0;
        return top > 0 ? { top } : null;
      }),
      search({ top: true, createPanel: createHiddenSearchPanel }),
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            if (!conflictRef.current) void performSave(false);
            return true;
          },
        },
        {
          key: "Mod-f",
          run: () => {
            openFind(false);
            return true;
          },
        },
        {
          key: "Mod-g",
          run: () => {
            openGoTo();
            return true;
          },
        },
        {
          key: "Mod-h",
          run: () => {
            openFind(true);
            return true;
          },
        },
        {
          key: "Escape",
          run: () => {
            if (findOpenRef.current) {
              closeFind(true);
              return true;
            }
            return false;
          },
        },
        {
          key: "Mod-Shift-z",
          run: redo,
          preventDefault: true,
        },
        ...searchKeymap,
        ...defaultKeymap.filter((binding) => binding.run !== deleteLine),
        ...historyKeymap,
        indentWithTab,
      ]),
      readOnlyCompartment.current.of(
        EditorState.readOnly.of(!editingRef.current),
      ),
      editableCompartment.current.of(
        EditorView.editable.of(editingRef.current),
      ),
      wrapCompartment.current.of(wrap ? EditorView.lineWrapping : []),
      languageCompartment.current.of([]),
      phrasesCompartment.current.of(editorPhrasesExtension(localeRef.current)),
      ...ioriEditorExtensions,
      EditorView.updateListener.of((update) => {
        if (
          loadedRef.current &&
          !suppressingChangesRef.current &&
          (update.selectionSet || update.docChanged)
        )
          reportFileInfo.current(update.state);
        if (update.docChanged) {
          setDocLineCount(update.state.doc.lines);
          if (!suppressingChangesRef.current) {
            editVersion.current++;
            if (readAbortRef.current && loadedRef.current) markConflict();
            const nextDirty =
              update.state.doc.toString() !== savedTextRef.current;
            dirtyRef.current = nextDirty;
            setDirty(nextDirty);
            if (nextDirty && !conflictRef.current && editingRef.current) {
              scheduleAutosaveRef.current();
            } else if (!nextDirty) {
              clearAutosaveTimer();
              if (!savingRef.current) {
                saveErrorRef.current = undefined;
                setSaveError(undefined);
              }
            }
          }
        }
        if (
          findOpenRef.current &&
          (update.docChanged ||
            update.selectionSet ||
            update.transactions.some((tr) =>
              tr.effects.some((effect) => effect.is(setSearchQuery)),
            ))
        ) {
          setFindSummary(
            computeSearchMatchSummary(
              update.state,
              getSearchQuery(update.state),
            ),
          );
        }
      }),
      EditorView.domEventHandlers({
        blur: () => {
          if (
            dirtyRef.current &&
            !conflictRef.current &&
            !saveErrorRef.current &&
            editingRef.current
          ) {
            void performSave(false);
          }
          return false;
        },
        mousedown: (event) => {
          if (
            event.button === 0 &&
            !(event.target as Element | null)?.closest(".cm-gutters")
          ) {
            lineAnchorRef.current = undefined;
            if (latestPositionRef.current.selection) {
              onPositionRef.current({
                ...latestPositionRef.current,
                selection: undefined,
              });
            }
          }
          return false;
        },
      }),
    ];

    return EditorState.create({ doc: "", extensions });
  };

  // One EditorView serves every file shown in this surface.
  useLayoutEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    const view = new EditorView({ parent: container });
    viewRef.current = view;

    const handleScroll = () => {
      if (scrollRafRef.current !== undefined) return;
      scrollRafRef.current = window.requestAnimationFrame(() => {
        scrollRafRef.current = undefined;
        const currentView = viewRef.current;
        if (!currentView || !loadedRef.current) return;
        const block = currentView.lineBlockAtHeight(
          currentView.scrollDOM.scrollTop,
        );
        const top = currentView.state.doc.lineAt(block.from).number - 1;
        if (top !== latestPositionRef.current.top) {
          onPositionRef.current({ ...latestPositionRef.current, top });
        }
      });
    };
    view.scrollDOM.addEventListener("scroll", handleScroll, { passive: true });

    // The keyboard may shrink the scroller after CodeMirror has placed the
    // caret. Never move the selection or follow it on an ordinary scroll.
    let height = view.scrollDOM.clientHeight;
    const resize = new ResizeObserver(() => {
      const previousHeight = height;
      height = view.scrollDOM.clientHeight;
      const { head, empty } = view.state.selection.main;
      if (
        !loadedRef.current ||
        height <= 0 ||
        height >= previousHeight ||
        !editingRef.current ||
        !view.hasFocus ||
        !empty ||
        findOpenRef.current
      )
        return;
      const caret = view.coordsAtPos(head);
      const top =
        view.scrollDOM.getBoundingClientRect().top + view.scrollDOM.clientTop;
      if (!caret || caret.top < top || caret.bottom > top + height) {
        view.dispatch({
          effects: EditorView.scrollIntoView(head, { y: "nearest" }),
        });
      }
    });
    resize.observe(view.scrollDOM);

    return () => {
      resize.disconnect();
      view.scrollDOM.removeEventListener("scroll", handleScroll);
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Drop everything that belongs to the previous file. Runs before paint, so its
  // text, timers and errors never reach the next file.
  const resetForFile = () => {
    savedTextRef.current = "";
    savedRevisionRef.current = info.revision;
    appliedJumpIdRef.current = undefined;
    hasBomRef.current = false;
    eolRef.current = "\n";
    mixedEolRef.current = false;
    dirtyRef.current = false;
    savingRef.current = false;
    conflictRef.current = false;
    saveErrorRef.current = undefined;
    inFlightSaveRef.current = null;
    lineAnchorRef.current = undefined;
    fallbackSentRef.current = false;
    initialTopAppliedRef.current = false;
    findTopSpaceRef.current = 0;
    findOpenRef.current = false;
    editingRef.current = editing;
    findStateRef.current = {
      query: position.query,
      replace: "",
      caseSensitive: false,
      wholeWord: false,
      regexp: false,
    };
    setLoading(!suspended && needsRead(info));
    setLoadError(undefined);
    setLoaded(false);
    setEditingState(editing);
    setDirty(false);
    setSaving(false);
    setConflict(false);
    setDiffText(undefined);
    setSaveError(undefined);
    setGoToOpen(false);
    setFindOpen(false);
    setReplaceOpen(false);
    setFindQuery(position.query);
    setReplaceText("");
    setCaseSensitive(false);
    setWholeWord(false);
    setRegexp(false);
    setFindSummary({ kind: "empty" });
    setFindFocusRequest({ target: "find", seq: 0 });
    setDocLineCount(1);
    setContextSnapshot({ hasText: false, hasLineSelection: false });
    const view = viewRef.current;
    if (!view) return;
    // setState restores the focus it finds; the next file must not inherit it.
    if (view.hasFocus) view.contentDOM.blur();
    view.setState(createEditorState());
  };

  // Start the file, or only discard the last one while the next is awaited.
  useLayoutEffect(() => {
    resetForFile();
    if (!suspended)
      void loadFromHost({
        preserveView: false,
        clearConflict: true,
        emptyFastPath: true,
      });
    return () => {
      fileSessionRef.current += 1;
      loadedRef.current = false;
      clearAutosaveTimer();
      readAbortRef.current?.abort();
      readAbortRef.current = null;
      if (scrollRafRef.current !== undefined) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = undefined;
      }
    };
    // External revisions of the same file are handled below.
  }, [root, info.path, suspended]);

  // The browser gives a shown scroller its old offset back, which belongs to the
  // previous file. A saved place below the first line is scrolled to on load.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !loaded || latestPositionRef.current.top > 0) return;
    view.scrollDOM.scrollTop = 0;
    view.scrollDOM.scrollLeft = 0;
  }, [info.path, loaded]);

  // Retry initial load on reconnect / refresh signal if load failed.
  useEffect(() => {
    if (refresh > 0 && loadError && !loadedRef.current && !suspended) {
      void loadFromHost({
        preserveView: false,
        clearConflict: false,
        emptyFastPath: true,
      });
    }
  }, [refresh, loadError, suspended, loadFromHost]);

  // External revision updates from file watcher.
  useEffect(() => {
    if (!loadedRef.current) return;
    if (!info.revision || info.revision === savedRevisionRef.current) return;
    // Wait for an in-flight save to finish; Host returns authoritative result
    // (either matching revision on success, or file_conflict on real collision).
    if (savingRef.current) return;
    if (hasPendingChanges()) {
      markConflict();
      return;
    }
    void loadFromHost({
      preserveView: true,
      clearConflict: false,
      emptyFastPath: true,
    });
  }, [info.revision, hasPendingChanges, markConflict, loadFromHost]);

  // Reconfigure editing / read-only mode.
  useEffect(() => {
    if (!editingState) setReplaceOpen(false);
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        readOnlyCompartment.current.reconfigure(
          EditorState.readOnly.of(!editingState),
        ),
        editableCompartment.current.reconfigure(
          EditorView.editable.of(editingState),
        ),
      ],
    });
  }, [editingState]);

  // Keep per-file saved query synchronized with CodeMirror's SearchQuery across
  // initial loads, tab switches, and remounts.
  useEffect(() => {
    if (!loaded) return;
    if (position.query !== findStateRef.current.query) {
      applySearchState(
        { ...findStateRef.current, query: position.query },
        { syncPosition: false },
      );
    } else if (viewRef.current) {
      const sq = new SearchQuery({
        search: findStateRef.current.query,
        replace: findStateRef.current.replace,
        caseSensitive: findStateRef.current.caseSensitive,
        wholeWord: findStateRef.current.wholeWord,
        regexp: findStateRef.current.regexp,
      });
      viewRef.current.dispatch({ effects: setSearchQuery.of(sq) });
      setFindSummary(computeSearchMatchSummary(viewRef.current.state, sq));
    }
  }, [info.path, loaded, position.query, applySearchState]);

  // Sync selected line range decoration (from gutter selection or jump-to-line).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !loaded) return;
    view.dispatch({
      effects: setSelectedLinesEffect.of(position.selection),
    });
  }, [info.path, position.selection, loaded]);

  // Reconfigure line wrapping.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompartment.current.reconfigure(
        wrap ? EditorView.lineWrapping : [],
      ),
    });
  }, [wrap]);

  // Reconfigure localized CodeMirror phrases.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: phrasesCompartment.current.reconfigure(
        editorPhrasesExtension(locale),
      ),
    });
  }, [locale]);

  // Lazy-load language grammar by filename. Each file starts from a new state,
  // so apply it again even when the language is the same.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    let cancelled = false;
    if (!language) {
      view.dispatch({ effects: languageCompartment.current.reconfigure([]) });
      return;
    }
    void language
      .load()
      .then((support) => {
        if (cancelled || viewRef.current !== view) return;
        view.dispatch({
          effects: languageCompartment.current.reconfigure(support),
        });
      })
      .catch(() => {
        // Keep plain text if grammar fails to load.
      });
    return () => {
      cancelled = true;
    };
  }, [language, root, info.path, suspended]);

  // Respond to external find / replace / go-to-line triggers. Counts that change
  // with the file are not new requests, so they are dropped while suspended.
  useEffect(() => {
    if (findRequest > 0 && !suspended) openFind(false);
  }, [findRequest, openFind]);

  useEffect(() => {
    if (replaceRequest > 0 && !suspended) openFind(true);
  }, [replaceRequest, openFind]);

  useEffect(() => {
    if (goToRequest > 0 && !suspended) openGoTo();
  }, [goToRequest, openGoTo]);

  useEffect(() => {
    if (jumpRequest && loaded && appliedJumpIdRef.current !== jumpRequest.id) {
      appliedJumpIdRef.current = jumpRequest.id;
      goToLine(jumpRequest.line, jumpRequest.endLine);
    }
  }, [info.path, jumpRequest, loaded, goToLine]);

  useEffect(() => {
    if (goToOpen) {
      goToInputRef.current?.focus({ preventScroll: true });
      goToInputRef.current?.select();
    }
  }, [goToOpen]);

  const captureContextSnapshot = (event: React.MouseEvent) => {
    const location = editorPosition(
      event.button === 2
        ? {
            y: event.clientY,
            gutter: !!(event.target as Element).closest(".cm-gutters"),
          }
        : undefined,
    );
    const view = viewRef.current;
    if (!view) {
      setContextSnapshot({ hasText: false, hasLineSelection: false });
      return;
    }
    const sel = view.state.selection.main;
    const hasText = !sel.empty;
    const lineSelection = latestPositionRef.current.selection;
    if (lineSelection) {
      const start = Math.min(lineSelection.start, lineSelection.end) + 1;
      const end = Math.max(lineSelection.start, lineSelection.end) + 1;
      setContextSnapshot({
        hasText,
        editorPosition: location,
        lines: { start, end },
        hasLineSelection: true,
      });
      return;
    }
    const startLine = view.state.doc.lineAt(sel.from).number;
    const endLine = view.state.doc.lineAt(sel.to).number;
    setContextSnapshot({
      hasText,
      editorPosition: location,
      lines: { start: startLine, end: endLine },
      hasLineSelection: false,
    });
  };

  const copySelectedText = async () => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    if (sel.empty) return;
    await native.clipboardWrite(view.state.sliceDoc(sel.from, sel.to));
  };

  const copySelectedLines = async () => {
    const view = viewRef.current;
    const lines = contextSnapshot.lines;
    if (!view || !lines) return;
    const startLine = view.state.doc.line(
      Math.min(Math.max(1, lines.start), view.state.doc.lines),
    );
    const endLine = view.state.doc.line(
      Math.min(Math.max(1, lines.end), view.state.doc.lines),
    );
    await native.clipboardWrite(
      view.state.sliceDoc(startLine.from, endLine.to),
    );
  };

  const leadingActions: MenuAction[] = [
    ...(contextSnapshot.hasText
      ? [
          {
            label: t("Copy"),
            icon: <Copy />,
            shortcut: "Ctrl+C",
            action: "copy-text",
            run: copySelectedText,
          },
        ]
      : []),
    ...(contextSnapshot.hasLineSelection
      ? [
          {
            label: t("Copy selected lines"),
            icon: <ClipboardCopy />,
            shortcut: "Ctrl+C",
            action: "copy-lines",
            run: copySelectedLines,
          },
        ]
      : []),
  ];

  const menuActions: MenuAction[] = [
    {
      label: t("Find"),
      icon: <Search />,
      shortcut: "Ctrl+F",
      action: "open-find",
      run: () => openFind(false),
    },
    {
      label: t("Go to line"),
      icon: <CornerDownLeft />,
      shortcut: "Ctrl+G",
      action: "open-go-to-line",
      run: openGoTo,
    },
    ...extraActions,
  ];

  return (
    <div
      className="@container relative flex min-h-0 flex-1 flex-col bg-background"
      data-iori-view="file-editor"
      data-iori-editing={editingState ? "true" : "false"}
      data-iori-dirty={dirty ? "true" : "false"}
      data-iori-conflict={conflict ? "true" : "false"}
    >
      {conflict && (
        <div
          className="flex flex-none flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-status-waiting-border bg-status-waiting-bg/50 px-3 py-1.5 text-xs text-foreground"
          role="alert"
          data-iori-part="file-conflict-bar"
        >
          <AlertTriangle
            className="size-3.5 flex-none text-status-waiting-text"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 wrap-anywhere">
            {t("This file changed outside iori.")}{" "}
            {t(
              "Reloading discards your unsaved changes. Overwriting discards the external changes.",
            )}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              onClick={() => setDiffText(viewRef.current?.state.doc.toString())}
            >
              {t("Show diff")}
            </Button>
            {diffText !== undefined && (
              <ConflictDiffDialog
                path={info.path}
                locale={locale}
                localText={diffText}
                read={async (signal) => {
                  const result = await readFullEditableFile(
                    transport,
                    root,
                    info.path,
                    signal,
                  );
                  if (!result.ok) throw new ReadError("read_failed");
                  return result.file.text;
                }}
                onClose={() => setDiffText(undefined)}
              />
            )}
            <Button
              variant="outline"
              data-iori-action="file-conflict-reload"
              onClick={() => void reload()}
            >
              {t("Reload")}
            </Button>
            <Button
              variant="destructive"
              pending={saving}
              data-iori-action="file-conflict-overwrite"
              onClick={() => void performSave(true)}
            >
              {t("Overwrite")}
            </Button>
          </div>
        </div>
      )}

      {saveError && (
        <div
          className="flex flex-none flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-status-failed-border bg-status-failed-bg/35 px-3 py-1.5 text-xs text-foreground"
          role="alert"
          data-iori-part="file-save-error"
        >
          <CircleAlert
            className="size-3.5 flex-none text-status-failed-text"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 wrap-anywhere">{saveError}</span>
          {!conflict && (
            <Button
              variant="outline"
              pending={saving}
              data-iori-action="file-save-retry"
              onClick={() => void performSave(false)}
            >
              {t("Retry")}
            </Button>
          )}
        </div>
      )}

      {findOpen && (
        <EditorFindPanel
          query={findQuery}
          replace={replaceText}
          caseSensitive={caseSensitive}
          wholeWord={wholeWord}
          regexp={regexp}
          canReplace={editingState}
          replaceOpen={replaceOpen}
          summary={findSummary}
          locale={locale}
          focusRequest={findFocusRequest}
          onQueryChange={(query) =>
            applySearchState({ ...findStateRef.current, query })
          }
          onReplaceChange={(replace) =>
            applySearchState(
              { ...findStateRef.current, replace },
              { syncPosition: false },
            )
          }
          onToggleCaseSensitive={() =>
            applySearchState(
              {
                ...findStateRef.current,
                caseSensitive: !findStateRef.current.caseSensitive,
              },
              { syncPosition: false },
            )
          }
          onToggleWholeWord={() =>
            applySearchState(
              {
                ...findStateRef.current,
                wholeWord: !findStateRef.current.wholeWord,
              },
              { syncPosition: false },
            )
          }
          onToggleRegexp={() =>
            applySearchState(
              {
                ...findStateRef.current,
                regexp: !findStateRef.current.regexp,
              },
              { syncPosition: false },
            )
          }
          onToggleReplaceOpen={() =>
            setReplaceOpen((open) => {
              const next = !open;
              if (next) {
                setFindFocusRequest((prev) => ({
                  target: "replace",
                  seq: prev.seq + 1,
                }));
              }
              return next;
            })
          }
          onOpenFind={() =>
            setFindFocusRequest((prev) => ({
              target: "find",
              seq: prev.seq + 1,
            }))
          }
          onOpenReplace={() => {
            if (!editingRef.current) return;
            setReplaceOpen(true);
            setFindFocusRequest((prev) => ({
              target: "replace",
              seq: prev.seq + 1,
            }));
          }}
          onFindNext={() => {
            const view = viewRef.current;
            if (view) findNext(view);
          }}
          onFindPrevious={() => {
            const view = viewRef.current;
            if (view) findPrevious(view);
          }}
          onReplaceNext={() => {
            const view = viewRef.current;
            if (view && editingRef.current) replaceNext(view);
          }}
          onReplaceAll={() => {
            const view = viewRef.current;
            if (view && editingRef.current) replaceAll(view);
          }}
          onClose={() => closeFind(true)}
          onClearanceChange={applyFindTopSpace}
        />
      )}

      {goToOpen && (
        <form
          className="absolute top-2 right-2 left-2 z-(--z-popover) flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md @[420px]:right-4 @[420px]:left-auto"
          data-iori-view="editor-goto"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = Number(goToInputRef.current?.value);
            if (Number.isSafeInteger(parsed) && parsed > 0) {
              setGoToOpen(false);
              goToLine(parsed);
            }
          }}
        >
          <Input
            ref={goToInputRef}
            inputMode="numeric"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="h-7 min-w-0 flex-1 text-xs text-popover-foreground @[420px]:w-[min(16rem,50vw)] [@media(pointer:coarse)]:h-10"
            data-iori-field="editor-goto-line"
            aria-label={t("Go to line")}
            placeholder={t("Line (1–{value1})").replace("{value1}", () =>
              String(Math.max(1, docLineCount)),
            )}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setGoToOpen(false);
                viewRef.current?.focus();
              }
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Close")}
            onClick={() => {
              setGoToOpen(false);
              viewRef.current?.focus();
            }}
            type="button"
          >
            <X />
          </Button>
        </form>
      )}

      {loadError && !loaded && (
        <ReadingError
          centered
          retryLabel={t("Retry")}
          action="reading-retry"
          onRetry={() =>
            void loadFromHost({
              preserveView: false,
              clearConflict: false,
              emptyFastPath: true,
            })
          }
        >
          {loadError}
        </ReadingError>
      )}

      {loading && !loaded && !loadError && (
        <ReadingLoading label={t("Loading")} rows={8} />
      )}

      <PathMenu
        selectable
        path={info.absolutePath}
        relativePath={info.path}
        lines={contextSnapshot.lines}
        editorPosition={contextSnapshot.editorPosition}
        leadingActions={leadingActions}
        actions={menuActions}
        locale={locale}
      >
        <div
          ref={hostRef}
          onContextMenuCapture={captureContextSnapshot}
          className={
            loaded
              ? "min-h-0 flex-1 overflow-hidden"
              : "hidden min-h-0 flex-1 overflow-hidden"
          }
        />
      </PathMenu>
    </div>
  );
}
