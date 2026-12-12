import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_READING_VIEW_PREFERENCES,
  mergeReadingViewPreferences,
  readReadingViewPreferences,
  readReadingViewPreferencesPatch,
} from "./view-preferences.ts";

test("missing and invalid reading preferences use the default for each field", () => {
  const defaults = {
    filesWrap: false,
    filesSortOrder: "name",
    gitSplitDiff: false,
    gitDiffWrap: false,
    gitListLayout: "flat",
    ciLogWrap: false,
  };
  for (const value of [undefined, null, "on", [], {}])
    assert.deepEqual(readReadingViewPreferences(value), defaults);
  assert.deepEqual(
    readReadingViewPreferences({
      filesWrap: "true",
      filesSortOrder: "size",
      gitSplitDiff: true,
      gitListLayout: "list",
      ciLogWrap: 1,
      extra: true,
    }),
    { ...defaults, gitSplitDiff: true },
  );
});

test("a patch keeps only recognized preferences with valid values, including false", () => {
  assert.deepEqual(
    readReadingViewPreferencesPatch({
      filesWrap: true,
      filesSortOrder: "modified",
      gitSplitDiff: false,
      gitDiffWrap: 1,
      gitListLayout: "tree",
      ciLogWrap: null,
      extra: true,
    }),
    {
      filesWrap: true,
      filesSortOrder: "modified",
      gitSplitDiff: false,
      gitListLayout: "tree",
    },
  );
});

test("successive patches keep unrelated changes and reuse unchanged preferences", () => {
  const current = mergeReadingViewPreferences(
    DEFAULT_READING_VIEW_PREFERENCES,
    {
      gitDiffWrap: true,
      ciLogWrap: true,
    },
  );
  const patch = { filesWrap: true, ciLogWrap: undefined, extra: true };
  const next = mergeReadingViewPreferences(current, patch);
  assert.deepEqual(next, {
    ...DEFAULT_READING_VIEW_PREFERENCES,
    filesWrap: true,
    gitDiffWrap: true,
    ciLogWrap: true,
  });
  assert.equal(current.filesWrap, false);
  assert.equal(mergeReadingViewPreferences(next, patch), next);
  assert.equal(mergeReadingViewPreferences(next, {}), next);
});
