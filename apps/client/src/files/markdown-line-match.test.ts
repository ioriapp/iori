import assert from "node:assert/strict";
import { test } from "node:test";
import { matchMarkdownLines } from "./markdown-line-match.ts";

const blocks = [
  { index: 0, startLine: 1, endLine: 1 },
  { index: 1, startLine: 3, endLine: 5 },
  { index: 2, startLine: 8, endLine: 11 },
  { index: 3, startLine: 13, endLine: 13 },
];

test("a single line within a paragraph matches the entire block", () => {
  assert.deepEqual(matchMarkdownLines(blocks, { line: 4 }), [1]);
});

test("a range includes blocks touching its first or last line", () => {
  assert.deepEqual(matchMarkdownLines(blocks, { line: 5, endLine: 8 }), [1, 2]);
});

test("only the innermost matching blocks are highlighted in a quote or table", () => {
  const nested = [
    { index: 0, startLine: 1, endLine: 5 },
    { index: 1, startLine: 1, endLine: 2, parentIndex: 0 },
    { index: 2, startLine: 1, endLine: 2, parentIndex: 1 },
    { index: 3, startLine: 4, endLine: 5, parentIndex: 0 },
    { index: 4, startLine: 7, endLine: 9 },
    { index: 5, startLine: 7, endLine: 7, parentIndex: 4 },
    { index: 6, startLine: 9, endLine: 9, parentIndex: 4 },
  ];
  assert.deepEqual(
    matchMarkdownLines(nested, { line: 2, endLine: 7 }),
    [2, 3, 5],
  );
  assert.deepEqual(matchMarkdownLines(nested, { line: 8 }), [4]);
});

test("blank and hidden comment lines fall forward to the next block", () => {
  assert.deepEqual(matchMarkdownLines(blocks, { line: 6, endLine: 7 }), [2]);
});

test("a line past the end selects the last available block", () => {
  assert.deepEqual(matchMarkdownLines(blocks, { line: 30 }), [3]);
  assert.deepEqual(matchMarkdownLines([], { line: 30 }), []);
});
