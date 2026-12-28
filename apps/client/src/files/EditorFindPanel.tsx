import { ItemButton } from "../components/ui/item-button.tsx";
import { shortcutTitle } from "../reading/format.ts";
import { useEffect, useRef, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  Regex,
  WholeWord,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { translator } from "../i18n.ts";
import { useOverlayClearance } from "../reading/FindBar.tsx";
import {
  INITIAL_HISTORY_CURSOR,
  formatMatchSummary,
  getSessionFindHistory,
  getSessionReplaceHistory,
  navigateHistory,
  pushSessionFindHistory,
  pushSessionReplaceHistory,
  resolveFindPanelKeyAction,
  type HistoryCursor,
  type SearchMatchSummary,
} from "./editor-find.ts";

export type EditorFindFocusRequest = {
  target: "find" | "replace";
  seq: number;
};

export type EditorFindPanelProps = {
  query: string;
  replace: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
  canReplace: boolean;
  replaceOpen: boolean;
  summary: SearchMatchSummary;
  locale: string;
  focusRequest: EditorFindFocusRequest;
  onQueryChange: (value: string) => void;
  onReplaceChange: (value: string) => void;
  onToggleCaseSensitive: () => void;
  onToggleWholeWord: () => void;
  onToggleRegexp: () => void;
  onToggleReplaceOpen: () => void;
  onOpenFind: () => void;
  onOpenReplace: () => void;
  onFindNext: () => void;
  onFindPrevious: () => void;
  onReplaceNext: () => void;
  onReplaceAll: () => void;
  onClose: () => void;
  onClearanceChange?: (px: number) => void;
};

/**
 * VS Code-style overlay find/replace panel for CodeMirror 6.
 * Adapts to the editor pane width via CSS container queries, suppresses
 * browser autofill, provides inline ArrowUp/ArrowDown session history, and
 * moves focus directly between Find and Replace on Tab / Shift+Tab.
 */
export function EditorFindPanel({
  query,
  replace,
  caseSensitive,
  wholeWord,
  regexp,
  canReplace,
  replaceOpen,
  summary,
  locale,
  focusRequest,
  onQueryChange,
  onReplaceChange,
  onToggleCaseSensitive,
  onToggleWholeWord,
  onToggleRegexp,
  onToggleReplaceOpen,
  onOpenFind,
  onOpenReplace,
  onFindNext,
  onFindPrevious,
  onReplaceNext,
  onReplaceAll,
  onClose,
  onClearanceChange,
}: EditorFindPanelProps) {
  const t = translator(locale);
  const panelRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  useOverlayClearance(panelRef, onClearanceChange);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const findHistoryCursorRef = useRef<HistoryCursor>(INITIAL_HISTORY_CURSOR);
  const replaceHistoryCursorRef = useRef<HistoryCursor>(INITIAL_HISTORY_CURSOR);
  const lastFocusSeqRef = useRef(0);

  const showReplace = canReplace && replaceOpen;
  const isRegexError = summary.kind === "invalid";
  const countText = formatMatchSummary(summary, {
    noMatches: t("No matches"),
    invalidRegex: t("Invalid regular expression"),
  });

  useEffect(() => {
    if (focusRequest.seq <= lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusRequest.seq;
    const input =
      focusRequest.target === "replace" && showReplace
        ? replaceInputRef.current
        : findInputRef.current;
    input?.focus({ preventScroll: true });
    input?.select();
  }, [focusRequest, showReplace]);

  const recordFind = () => {
    if (query) {
      pushSessionFindHistory(query);
      findHistoryCursorRef.current = INITIAL_HISTORY_CURSOR;
    }
  };

  const recordReplace = () => {
    if (query) {
      pushSessionFindHistory(query);
      findHistoryCursorRef.current = INITIAL_HISTORY_CURSOR;
    }
    if (replace) {
      pushSessionReplaceHistory(replace);
      replaceHistoryCursorRef.current = INITIAL_HISTORY_CURSOR;
    }
  };

  const runFindNext = () => {
    recordFind();
    onFindNext();
  };

  const runFindPrevious = () => {
    recordFind();
    onFindPrevious();
  };

  const runReplaceNext = () => {
    recordReplace();
    onReplaceNext();
  };

  const runReplaceAll = () => {
    recordReplace();
    onReplaceAll();
  };

  const handleFieldKeyDown = (
    field: "find" | "replace",
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    const action = resolveFindPanelKeyAction(
      field,
      {
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        isComposing: event.nativeEvent.isComposing,
        keyCode: event.keyCode,
      },
      { replaceOpen: showReplace, canReplace },
    );

    if (action.type === "none") return;

    event.preventDefault();
    event.stopPropagation();

    switch (action.type) {
      case "focus-replace":
        replaceInputRef.current?.focus({ preventScroll: true });
        replaceInputRef.current?.select();
        break;
      case "focus-find":
        findInputRef.current?.focus({ preventScroll: true });
        findInputRef.current?.select();
        break;
      case "open-find":
        onOpenFind();
        break;
      case "open-replace":
        onOpenReplace();
        break;
      case "find-next":
        runFindNext();
        break;
      case "find-previous":
        runFindPrevious();
        break;
      case "replace-next":
        runReplaceNext();
        break;
      case "replace-all":
        runReplaceAll();
        break;
      case "history-prev":
      case "history-next": {
        const direction = action.type === "history-prev" ? "prev" : "next";
        if (field === "find") {
          const result = navigateHistory(
            getSessionFindHistory(),
            findHistoryCursorRef.current,
            direction,
            query,
          );
          findHistoryCursorRef.current = result.cursor;
          if (result.changed) onQueryChange(result.value);
        } else {
          const result = navigateHistory(
            getSessionReplaceHistory(),
            replaceHistoryCursorRef.current,
            direction,
            replace,
          );
          replaceHistoryCursorRef.current = result.cursor;
          if (result.changed) onReplaceChange(result.value);
        }
        break;
      }
      case "toggle-case":
        onToggleCaseSensitive();
        break;
      case "toggle-word":
        onToggleWholeWord();
        break;
      case "toggle-regex":
        onToggleRegexp();
        break;
      case "close":
        onClose();
        break;
    }
  };

  const optionButtonClass = (active: boolean) =>
    cn(
      "inline-flex size-6 cursor-pointer items-center justify-center rounded-sm border border-transparent text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 [@media(pointer:coarse)]:size-10 [&_svg]:size-3.5",
      active && "border-ring/50 bg-accent text-accent-foreground",
    );

  return (
    <div
      ref={panelRef}
      className="absolute top-2 right-2 left-2 z-(--z-popover) flex max-w-[calc(100%-1rem)] flex-col gap-1.5 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-md @[480px]:right-4 @[480px]:left-auto @[480px]:w-[min(31rem,calc(100%-2rem))]"
      role="search"
      data-iori-view="editor-find"
      data-iori-replace-open={showReplace ? "true" : "false"}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (
          (event.ctrlKey || event.metaKey) &&
          !event.shiftKey &&
          !event.altKey
        ) {
          const lower = event.key.toLowerCase();
          if (lower === "f") {
            event.preventDefault();
            event.stopPropagation();
            onOpenFind();
          } else if (lower === "h") {
            event.preventDefault();
            event.stopPropagation();
            if (canReplace) onOpenReplace();
            else onOpenFind();
          }
        }
      }}
    >
      {/* Search row */}
      <div className="flex flex-col gap-1 [@media(pointer:coarse)]:@[480px]:flex-row [@media(pointer:coarse)]:@[480px]:items-center [@media(pointer:fine)]:@[360px]:flex-row [@media(pointer:fine)]:@[360px]:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {canReplace && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="flex-none [@media(pointer:coarse)]:size-10"
              aria-expanded={showReplace}
              aria-label={t("Toggle replace")}
              title={t("Toggle replace")}
              data-iori-action="editor-find-toggle-replace"
              onClick={onToggleReplaceOpen}
            >
              {showReplace ? <ChevronDown /> : <ChevronRight />}
            </Button>
          )}
          <div className="relative flex min-w-0 flex-1 items-center">
            <Input
              ref={findInputRef}
              type="text"
              value={query}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={t("Find")}
              aria-invalid={isRegexError || undefined}
              placeholder={t("Find")}
              data-iori-field="editor-find-query"
              className="h-7 min-w-0 flex-1 pr-21 text-xs text-popover-foreground [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:pr-33"
              onChange={(event) => {
                findHistoryCursorRef.current = INITIAL_HISTORY_CURSOR;
                onQueryChange(event.target.value);
              }}
              onKeyDown={(event) => handleFieldKeyDown("find", event)}
            />
            <div className="absolute right-0.5 flex items-center gap-0.5">
              <ItemButton
                kind="inline"
                aria-pressed={caseSensitive}
                aria-label={t("Case sensitive")}
                title={shortcutTitle(t, t("Case sensitive"), "Alt+C")}
                data-iori-action="editor-find-case"
                className={optionButtonClass(caseSensitive)}
                onClick={onToggleCaseSensitive}
              >
                <CaseSensitive aria-hidden="true" />
              </ItemButton>
              <ItemButton
                kind="inline"
                aria-pressed={wholeWord}
                aria-label={t("Match whole word")}
                title={shortcutTitle(t, t("Match whole word"), "Alt+W")}
                data-iori-action="editor-find-word"
                className={optionButtonClass(wholeWord)}
                onClick={onToggleWholeWord}
              >
                <WholeWord aria-hidden="true" />
              </ItemButton>
              <ItemButton
                kind="inline"
                aria-pressed={regexp}
                aria-label={t("Use regular expression")}
                title={shortcutTitle(t, t("Use regular expression"), "Alt+R")}
                data-iori-action="editor-find-regex"
                className={optionButtonClass(regexp)}
                onClick={onToggleRegexp}
              >
                <Regex aria-hidden="true" />
              </ItemButton>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1 [@media(pointer:coarse)]:@[480px]:flex-none [@media(pointer:coarse)]:@[480px]:justify-end [@media(pointer:fine)]:@[360px]:flex-none [@media(pointer:fine)]:@[360px]:justify-end">
          <span
            data-iori-part="editor-find-count"
            aria-live="polite"
            className={cn(
              "px-0.5 text-2xs whitespace-nowrap tabular-nums @[480px]:px-1",
              !countText && "hidden",
              isRegexError
                ? "text-status-failed-text"
                : "text-muted-foreground",
            )}
          >
            {countText}
          </span>
          <div className="ml-auto flex items-center gap-0.5 [@media(pointer:coarse)]:@[480px]:ml-0 [@media(pointer:fine)]:@[360px]:ml-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="[@media(pointer:coarse)]:size-10"
              aria-label={t("Previous match")}
              title={shortcutTitle(t, t("Previous match"), "Shift+Enter")}
              data-iori-action="editor-find-previous"
              disabled={!query || isRegexError}
              onClick={runFindPrevious}
            >
              <ArrowUp />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="[@media(pointer:coarse)]:size-10"
              aria-label={t("Next match")}
              title={shortcutTitle(t, t("Next match"), "Enter")}
              data-iori-action="editor-find-next"
              disabled={!query || isRegexError}
              onClick={runFindNext}
            >
              <ArrowDown />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="[@media(pointer:coarse)]:size-10"
              aria-label={t("Close")}
              title={t("Close")}
              data-iori-action="editor-find-close"
              onClick={onClose}
            >
              <X />
            </Button>
          </div>
        </div>
      </div>

      {/* Replace row */}
      {showReplace && (
        <div className="flex flex-col gap-1 [@media(pointer:coarse)]:@[480px]:flex-row [@media(pointer:coarse)]:@[480px]:items-center [@media(pointer:fine)]:@[360px]:flex-row [@media(pointer:fine)]:@[360px]:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <span
              className="w-7 flex-none [@media(pointer:coarse)]:w-10"
              aria-hidden="true"
            />
            <Input
              ref={replaceInputRef}
              type="text"
              value={replace}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label={t("editor.replace")}
              placeholder={t("editor.replace")}
              data-iori-field="editor-replace-query"
              className="h-7 min-w-0 flex-1 text-xs text-popover-foreground [@media(pointer:coarse)]:h-11"
              onChange={(event) => {
                replaceHistoryCursorRef.current = INITIAL_HISTORY_CURSOR;
                onReplaceChange(event.target.value);
              }}
              onKeyDown={(event) => handleFieldKeyDown("replace", event)}
            />
          </div>
          <div className="grid grid-cols-2 gap-1 [@media(pointer:coarse)]:@[480px]:flex [@media(pointer:coarse)]:@[480px]:flex-none [@media(pointer:coarse)]:@[480px]:items-center [@media(pointer:fine)]:@[360px]:flex [@media(pointer:fine)]:@[360px]:flex-none [@media(pointer:fine)]:@[360px]:items-center">
            <Button
              type="button"
              variant="outline"
              className="h-7 px-2 whitespace-nowrap @[480px]:px-2.5 [@media(pointer:coarse)]:min-h-10"
              data-iori-action="editor-replace-next"
              disabled={!query || isRegexError}
              onClick={runReplaceNext}
            >
              {t("editor.replace")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-7 px-2 whitespace-nowrap @[480px]:px-2.5 [@media(pointer:coarse)]:min-h-10"
              data-iori-action="editor-replace-all"
              disabled={!query || isRegexError}
              onClick={runReplaceAll}
            >
              {t("Replace all")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
