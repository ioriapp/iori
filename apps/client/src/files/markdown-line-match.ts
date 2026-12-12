type MarkdownBlock = {
  index: number;
  startLine: number;
  endLine: number;
  parentIndex?: number;
};

/** Blocks arrive in document order, with a parent before its descendants. */
export function matchMarkdownLines(
  blocks: readonly MarkdownBlock[],
  { line, endLine }: { line: number; endLine?: number },
): number[] {
  const targetEnd = Math.max(line, endLine ?? line);
  const matches: number[] = [];
  const ancestors = new Set<number>();
  // Visit children first so even deeply nested matches suppress each ancestor once.
  for (let i = blocks.length - 1; i >= 0; i--) {
    const { index, startLine, endLine, parentIndex } = blocks[i]!;
    if (!ancestors.has(index)) {
      if (startLine > targetEnd || endLine < line) continue;
      matches.push(index);
    }
    if (parentIndex !== undefined) ancestors.add(parentIndex);
  }
  if (matches.length) return matches.reverse();
  const next = blocks.find((block) => block.startLine >= line) ?? blocks.at(-1);
  return next ? [next.index] : [];
}
