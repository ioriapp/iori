import type { EditorState } from "@codemirror/state";
import type { SearchQuery } from "@codemirror/search";

export const MAX_FIND_HISTORY = 50;
export const MAX_SEARCH_MATCH_COUNT = 1000;

export type HistoryCursor = {
  /** -1 while editing the current draft; 0 is the most recent history entry. */
  index: number;
  draft: string;
};

export const INITIAL_HISTORY_CURSOR: HistoryCursor = {
  index: -1,
  draft: "",
};

/**
 * Adds a non-empty entry to the front of a session history list,
 * deduplicating older occurrences and capping the list length.
 */
export function pushHistory(
  entries: readonly string[],
  value: string,
  limit = MAX_FIND_HISTORY,
): string[] {
  if (value === "" || limit <= 0) return [...entries];
  return [value, ...entries.filter((item) => item !== value)].slice(0, limit);
}

/**
 * Steps through inline search/replace history with ArrowUp ("prev") and
 * ArrowDown ("next"), preserving and restoring the user's unsaved draft.
 */
export function navigateHistory(
  entries: readonly string[],
  cursor: HistoryCursor,
  direction: "prev" | "next",
  currentValue: string,
): { value: string; cursor: HistoryCursor; changed: boolean } {
  if (direction === "prev") {
    if (entries.length === 0) {
      return { value: currentValue, cursor, changed: false };
    }
    if (cursor.index < 0) {
      return {
        value: entries[0]!,
        cursor: { index: 0, draft: currentValue },
        changed: true,
      };
    }
    const nextIndex = Math.min(cursor.index + 1, entries.length - 1);
    if (nextIndex === cursor.index) {
      return { value: entries[cursor.index]!, cursor, changed: false };
    }
    return {
      value: entries[nextIndex]!,
      cursor: { index: nextIndex, draft: cursor.draft },
      changed: true,
    };
  }

  // direction === "next"
  if (cursor.index < 0) {
    return { value: currentValue, cursor, changed: false };
  }
  if (cursor.index === 0) {
    return {
      value: cursor.draft,
      cursor: INITIAL_HISTORY_CURSOR,
      changed: true,
    };
  }
  const nextIndex = cursor.index - 1;
  return {
    value: entries[nextIndex]!,
    cursor: { index: nextIndex, draft: cursor.draft },
    changed: true,
  };
}

let sessionFindHistory: string[] = [];
let sessionReplaceHistory: string[] = [];

export function getSessionFindHistory(): readonly string[] {
  return sessionFindHistory;
}

export function pushSessionFindHistory(value: string): readonly string[] {
  sessionFindHistory = pushHistory(sessionFindHistory, value);
  return sessionFindHistory;
}

export function getSessionReplaceHistory(): readonly string[] {
  return sessionReplaceHistory;
}

export function pushSessionReplaceHistory(value: string): readonly string[] {
  sessionReplaceHistory = pushHistory(sessionReplaceHistory, value);
  return sessionReplaceHistory;
}

export function resetSessionFindHistories(): void {
  sessionFindHistory = [];
  sessionReplaceHistory = [];
}

export type SearchMatchSummary =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "ok"; total: number; capped: boolean; current: number };

/**
 * Counts matches for a CodeMirror SearchQuery up to `limit` and determines
 * the 1-based index of the match matching or containing the main selection.
 */
export function computeSearchMatchSummary(
  state: EditorState,
  query: SearchQuery,
  limit = MAX_SEARCH_MATCH_COUNT,
): SearchMatchSummary {
  if (!query.search) return { kind: "empty" };
  if (!query.valid) return { kind: "invalid" };

  const selection = state.selection.main;
  let total = 0;
  let capped = false;
  let exactMatch = 0;
  let overlappingMatch = 0;

  try {
    const cursor = query.getCursor(state);
    for (let step = cursor.next(); !step.done; step = cursor.next()) {
      total += 1;
      if (total > limit) {
        total = limit;
        capped = true;
        break;
      }
      const { from, to } = step.value;
      if (exactMatch === 0 && from === selection.from && to === selection.to) {
        exactMatch = total;
      } else if (
        overlappingMatch === 0 &&
        selection.from >= from &&
        selection.to <= to
      ) {
        overlappingMatch = total;
      }
    }
  } catch {
    return { kind: "invalid" };
  }

  return {
    kind: "ok",
    total,
    capped,
    current: exactMatch || overlappingMatch,
  };
}

export function formatMatchSummary(
  summary: SearchMatchSummary,
  labels: { noMatches: string; invalidRegex: string },
): string {
  if (summary.kind === "empty") return "";
  if (summary.kind === "invalid") return labels.invalidRegex;
  if (summary.total === 0) return labels.noMatches;
  const totalLabel = summary.capped
    ? `${summary.total}+`
    : String(summary.total);
  const currentLabel = summary.current > 0 ? String(summary.current) : "?";
  return `${currentLabel} / ${totalLabel}`;
}

export type FindPanelKeyEvent = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

export type FindPanelKeyAction =
  | { type: "none" }
  | { type: "focus-find" }
  | { type: "focus-replace" }
  | { type: "open-find" }
  | { type: "open-replace" }
  | { type: "find-next" }
  | { type: "find-previous" }
  | { type: "replace-next" }
  | { type: "replace-all" }
  | { type: "history-prev" }
  | { type: "history-next" }
  | { type: "toggle-case" }
  | { type: "toggle-word" }
  | { type: "toggle-regex" }
  | { type: "close" };

/**
 * Resolves keyboard shortcuts inside EditorFindPanel so Tab moves directly
 * between find and replace inputs when replace is expanded, IME composition is
 * never hijacked, and standard editor find/replace shortcuts work consistently.
 */
export function resolveFindPanelKeyAction(
  field: "find" | "replace",
  event: FindPanelKeyEvent,
  options: { replaceOpen: boolean; canReplace: boolean },
): FindPanelKeyAction {
  const composing = Boolean(event.isComposing) || event.keyCode === 229;
  const key = event.key;
  const lower = key.toLowerCase();

  if (key === "Escape") return { type: "close" };

  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) {
    if (lower === "f") return { type: "open-find" };
    if (lower === "h") {
      return options.canReplace
        ? { type: "open-replace" }
        : { type: "open-find" };
    }
  }

  if (event.altKey && !event.ctrlKey && !event.metaKey) {
    if (lower === "c") return { type: "toggle-case" };
    if (lower === "w") return { type: "toggle-word" };
    if (lower === "r") return { type: "toggle-regex" };
  }

  if (key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (
      field === "find" &&
      !event.shiftKey &&
      options.replaceOpen &&
      options.canReplace
    ) {
      return { type: "focus-replace" };
    }
    if (field === "replace" && event.shiftKey) {
      return { type: "focus-find" };
    }
    return { type: "none" };
  }

  if (composing) {
    return { type: "none" };
  }

  if (key === "Enter") {
    if (field === "find") {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return { type: "none" };
      }
      return event.shiftKey ? { type: "find-previous" } : { type: "find-next" };
    }
    // field === "replace"
    if ((event.ctrlKey || event.metaKey) && event.altKey) {
      return { type: "replace-all" };
    }
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      return { type: "replace-next" };
    }
    return { type: "none" };
  }

  if (
    (key === "ArrowUp" || key === "ArrowDown") &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    return key === "ArrowUp"
      ? { type: "history-prev" }
      : { type: "history-next" };
  }

  return { type: "none" };
}

/**
 * Computes the vertical scroll offset after the top clearance changes from
 * `prevSpace` to `nextSpace`. At the very top (`scrollTop <= 0`) the offset
 * stays at 0 so the first line shifts downward clear of the overlay; while
 * scrolled down (`scrollTop > 0`) it shifts by the delta to keep visible lines
 * anchored in place.
 */
export function adjustScrollTopForTopSpace(
  scrollTop: number,
  prevSpace: number,
  nextSpace: number,
): number {
  const prev = Math.max(0, prevSpace);
  const next = Math.max(0, nextSpace);
  if (scrollTop <= 0 || prev === next) return Math.max(0, scrollTop);
  return Math.max(0, scrollTop + (next - prev));
}
