import type { FilesSortOrder } from "@iori/protocol";

export type { FilesSortOrder };
export type GitListLayout = "flat" | "tree";

export type ReadingViewPreferences = {
  filesWrap: boolean;
  filesSortOrder: FilesSortOrder;
  gitSplitDiff: boolean;
  gitDiffWrap: boolean;
  gitListLayout: GitListLayout;
  ciLogWrap: boolean;
};

export const DEFAULT_READING_VIEW_PREFERENCES: ReadingViewPreferences = {
  filesWrap: false,
  filesSortOrder: "name",
  gitSplitDiff: false,
  gitDiffWrap: false,
  gitListLayout: "flat",
  ciLogWrap: false,
};

export function readReadingViewPreferences(
  value: unknown,
): ReadingViewPreferences {
  return {
    ...DEFAULT_READING_VIEW_PREFERENCES,
    ...readReadingViewPreferencesPatch(value),
  };
}

export function readReadingViewPreferencesPatch(
  value: unknown,
): Partial<ReadingViewPreferences> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const fields: Record<string, unknown> = { ...value };
  const patch: Partial<ReadingViewPreferences> = {};
  for (const key of [
    "filesWrap",
    "gitSplitDiff",
    "gitDiffWrap",
    "ciLogWrap",
  ] as const) {
    const field = fields[key];
    if (typeof field === "boolean") patch[key] = field;
  }
  const { filesSortOrder, gitListLayout } = fields;
  if (filesSortOrder === "name" || filesSortOrder === "modified")
    patch.filesSortOrder = filesSortOrder;
  if (gitListLayout === "flat" || gitListLayout === "tree")
    patch.gitListLayout = gitListLayout;
  return patch;
}

export function mergeReadingViewPreferences(
  current: ReadingViewPreferences,
  patch: Partial<ReadingViewPreferences>,
): ReadingViewPreferences {
  const changes = readReadingViewPreferencesPatch(patch);
  let key: keyof ReadingViewPreferences;
  for (key in changes) {
    if (current[key] !== changes[key]) return { ...current, ...changes };
  }
  return current;
}
