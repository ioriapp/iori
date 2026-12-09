import { DEFAULT_FILES_EXCLUDE } from "@iori/protocol";

type Token =
  | { kind: "star" | "any" }
  | { kind: "literal"; value: string }
  | { kind: "class"; ranges: [string, string][]; negated: boolean };

const MAX_BRACE_EXPANSIONS = 64;

// Split only at commas at the same brace depth, outside character classes.
function braceChoice(pattern: string) {
  const stack: { start: number; commas: number[] }[] = [];
  let choice: { start: number; commas: number[]; end: number } | undefined;
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "[") inClass = true;
    if (ch === "]") inClass = false;
    if (inClass) continue;
    if (ch === "{") stack.push({ start: i, commas: [] });
    else if (ch === ",") stack.at(-1)?.commas.push(i);
    else if (ch === "}") {
      const group = stack.pop();
      if (group?.commas.length && (!choice || group.start < choice.start))
        choice = { ...group, end: i };
    }
  }
  // Expand the outer choice first. An unselected nested branch cannot
  // multiply the expansions of the selected branch.
  if (!choice) return;
  const { start, commas, end } = choice;
  const boundaries = [start, ...commas, end];
  return boundaries
    .slice(1)
    .map(
      (boundary, index) =>
        pattern.slice(0, start) +
        pattern.slice(boundaries[index]! + 1, boundary) +
        pattern.slice(end + 1),
    );
}

function expandBraces(pattern: string): string[] | undefined {
  const pending = [pattern];
  const result: string[] = [];
  while (pending.length) {
    const current = pending.pop()!;
    const choices = braceChoice(current);
    if (!choices) result.push(current);
    else {
      if (
        pending.length + result.length + choices.length >
        MAX_BRACE_EXPANSIONS
      )
        return undefined;
      pending.push(...choices);
    }
  }
  return result;
}

function tokens(segment: string): Token[] {
  const chars = [...segment];
  const result: Token[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (ch === "*") result.push({ kind: "star" });
    else if (ch === "?") result.push({ kind: "any" });
    else if (ch === "[") {
      const end = chars.indexOf("]", i + 1);
      const negated = chars[i + 1] === "!" || chars[i + 1] === "^";
      const start = i + (negated ? 2 : 1);
      if (end <= start) {
        result.push({ kind: "literal", value: ch });
        continue;
      }
      const ranges: [string, string][] = [];
      for (let j = start; j < end; j++) {
        const first = chars[j]!;
        if (chars[j + 1] === "-" && j + 2 < end) {
          ranges.push([first, chars[j + 2]!]);
          j += 2;
        } else ranges.push([first, first]);
      }
      result.push({ kind: "class", ranges, negated });
      i = end;
    } else result.push({ kind: "literal", value: ch });
  }
  return result;
}

type SegmentMatcher = (segment: string) => boolean;

function compileSegment(segment: string): SegmentMatcher {
  const pattern = tokens(segment);
  if (pattern.every((token) => token.kind === "literal"))
    return (name) => name === segment;
  // DP over pattern tokens and characters; no recursive wildcard backtracking.
  return (name) => {
    const chars = [...name];
    let previous = new Uint8Array(chars.length + 1);
    previous[0] = 1;
    for (const token of pattern) {
      const next = new Uint8Array(chars.length + 1);
      if (token.kind === "star") {
        next[0] = previous[0]!;
        for (let i = 1; i <= chars.length; i++)
          next[i] = previous[i]! | next[i - 1]!;
      } else {
        for (let i = 1; i <= chars.length; i++) {
          if (!previous[i - 1]) continue;
          const ch = chars[i - 1]!;
          if (
            token.kind === "any" ||
            (token.kind === "literal" && ch === token.value) ||
            (token.kind === "class" &&
              token.ranges.some(
                ([first, last]) => first <= ch && ch <= last,
              ) !== token.negated)
          )
            next[i] = 1;
        }
      }
      previous = next;
    }
    return previous[chars.length] === 1;
  };
}

function compilePath(pattern: string, literal = false) {
  const segments = pattern
    .split("/")
    .map((segment) =>
      literal
        ? (name: string) => name === segment
        : segment === "**"
          ? undefined
          : compileSegment(segment),
    );
  // The common literal and single-globstar patterns need no DP table.
  if (segments.every((segment) => segment !== undefined))
    return (parts: string[]) =>
      segments.length <= parts.length &&
      segments.every((segment, index) => segment!(parts[index]!));
  if (segments.length === 2 && segments[0] === undefined && segments[1]) {
    const match = segments[1];
    return (parts: string[]) => parts.some(match);
  }
  return (parts: string[]) => {
    // Pattern matches at any nonempty prefix of the relative path. A globstar
    // consumes zero or more complete segments.
    let previous = new Uint8Array(parts.length + 1);
    previous[0] = 1;
    for (const segment of segments) {
      const next = new Uint8Array(parts.length + 1);
      if (!segment) {
        next[0] = previous[0]!;
        for (let i = 1; i <= parts.length; i++)
          next[i] = previous[i]! | next[i - 1]!;
      } else {
        for (let i = 1; i <= parts.length; i++)
          if (previous[i - 1] && segment(parts[i - 1]!)) next[i] = 1;
      }
      previous = next;
    }
    return previous.subarray(1).includes(1);
  };
}

export function compileFilesExcludeMatcher(
  patterns: readonly string[],
  {
    caseSensitive = process.platform !== "win32" &&
      process.platform !== "darwin",
  }: { caseSensitive?: boolean } = {},
) {
  const normalize = (value: string) =>
    caseSensitive ? value : value.toLowerCase();
  const matchers = patterns.flatMap((raw) => {
    const pattern = normalize(raw.replace(/\/+$/u, ""));
    if (!pattern || pattern.startsWith("!")) return [];
    const choices = expandBraces(pattern);
    return choices
      ? choices.map((choice) => compilePath(choice))
      : [compilePath(pattern, true)];
  });
  function isExcludedPath(relativePath: string) {
    if (!relativePath) return false;
    const parts = normalize(relativePath).split("/");
    return matchers.some((match) => match(parts));
  }
  return {
    isExcludedPath,
    isExcludedEntry(parentRelativePath: string, name: string) {
      return isExcludedPath(
        parentRelativePath ? `${parentRelativePath}/${name}` : name,
      );
    },
  };
}

export type FilesExcludeMatcher = ReturnType<typeof compileFilesExcludeMatcher>;
export const defaultFilesExcludeMatcher = compileFilesExcludeMatcher(
  DEFAULT_FILES_EXCLUDE,
);
