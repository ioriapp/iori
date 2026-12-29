import type { CandidateSummary, RecordsData } from "@iori/protocol";

// Allow for the ten English columns (~615px), padding and a scrollbar.
// The second pane needs at least 340px, including its own scrollbar.
export function recordsLayout(width: number) {
  return width >= 1024 ? "split" : width >= 680 ? "table" : "cards";
}

type RecordsResult = {
  query: string;
  teams: RecordsData["teams"];
  data?: RecordsData;
  failed: boolean;
};

export function recordsResult(
  query: string,
  previous?: RecordsResult,
  response?: RecordsData | "failed",
): RecordsResult {
  // Team and version options are unfiltered. Only the tasks belong to the query.
  const data =
    response && response !== "failed"
      ? response
      : previous?.query === query
        ? previous.data
        : undefined;
  return {
    query,
    teams: data?.teams ?? previous?.teams ?? [],
    data,
    failed: response === "failed",
  };
}

export type RecordsSelection = {
  key: string;
  detailOpen: boolean;
  expanded?: string;
};

export function reconcileSelection(
  selected: RecordsSelection | undefined,
  keys: string[],
  split: boolean,
): RecordsSelection | undefined {
  if (!selected || !keys.includes(selected.key))
    return split && keys.length
      ? { key: keys[0]!, detailOpen: false }
      : undefined;
  // A standalone detail is entered only by clicking in the single-pane view.
  return split && selected.detailOpen
    ? { ...selected, detailOpen: false }
    : selected;
}

export function firstAcceptance(row: CandidateSummary) {
  return row.decided
    ? `${row.firstAccepted}/${row.decided} · ${Math.round((row.firstAccepted / row.decided) * 100)}%`
    : undefined;
}

// Connected circles form a single choice, in the original candidate order.
export function groupPoints<T>(
  rows: T[],
  position: (row: T) => { x: number; y: number },
  radius: (row: T) => number,
) {
  const points = rows.map((row) => ({ ...position(row), radius: radius(row) }));
  const groups: T[][] = [];
  const seen = new Set<number>();
  for (const start of rows.keys()) {
    if (seen.has(start)) continue;
    const indices = [start];
    seen.add(start);
    for (const index of indices) {
      const point = points[index]!;
      points.forEach((other, i) => {
        if (
          !seen.has(i) &&
          Math.hypot(point.x - other.x, point.y - other.y) <
            point.radius + other.radius
        ) {
          seen.add(i);
          indices.push(i);
        }
      });
    }
    groups.push(indices.sort((a, b) => a - b).map((index) => rows[index]!));
  }
  return groups;
}
