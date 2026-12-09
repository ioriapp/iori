import type { ScrollAnchor, ScrollRequest } from "../reading/VirtualRows.tsx";

export const parentOf = (path: string) => {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
};

export type TreeTarget = { index: number; paths: string[] };
export type TreeAnchor = TreeTarget & { offsetInRow: number };

export function captureTarget(
  index: number,
  path: string | undefined,
  siblingIndex: number | undefined,
  siblingAt: (index: number) => string | undefined,
): TreeTarget {
  return {
    index,
    paths: path
      ? [
          path,
          siblingIndex === undefined ? undefined : siblingAt(siblingIndex - 1),
          siblingIndex === undefined ? undefined : siblingAt(siblingIndex + 1),
          parentOf(path),
        ].filter((candidate): candidate is string => Boolean(candidate))
      : [],
  };
}

export function captureAnchor(
  anchor: ScrollAnchor,
  target: TreeTarget,
): TreeAnchor | undefined {
  if (anchor.logicalTop <= 0) return undefined;
  return { ...target, offsetInRow: anchor.offsetInRow };
}

export function resolveTarget(
  target: TreeTarget,
  rowOf: (path: string) => number | undefined,
  total: number,
): number {
  for (const path of target.paths) {
    const row = rowOf(path);
    if (row !== undefined && row >= 0 && row < total) return row;
  }
  return Math.max(0, Math.min(total - 1, target.index));
}

export function restoreScroll(
  anchor: TreeAnchor,
  rowOf: (path: string) => number | undefined,
  total: number,
  rowHeight: number,
  key: number,
): ScrollRequest {
  return {
    index: resolveTarget(anchor, rowOf, total),
    align: "start",
    offsetInRow: Math.max(
      0,
      anchor.offsetInRow < rowHeight ? anchor.offsetInRow : rowHeight - 1,
    ),
    key,
  };
}

/** Resolve an entry's row in the flattened tree, including preceding expanded subtrees. */
export function treeRowOf(
  path: string,
  positions: ReadonlyMap<string, number>,
  childrenOf: (parent: string) => readonly (readonly [number, string])[],
  size: (path: string) => number,
): number | undefined {
  let row = 0;
  let parent = "";
  for (const part of path.split("/")) {
    const child = parent ? `${parent}/${part}` : part;
    const position = positions.get(child);
    if (position === undefined) return undefined;
    const children = childrenOf(parent);
    row += position;
    for (const [index, sibling] of children)
      if (index < position) row += size(sibling);
    if (child === path) return row;
    if (!children.some(([, sibling]) => sibling === child)) return undefined;
    row += 1;
    parent = child;
  }
  return undefined;
}

export function isCurrentGeneration(
  captured: number,
  current: number,
): boolean {
  return captured === current;
}
