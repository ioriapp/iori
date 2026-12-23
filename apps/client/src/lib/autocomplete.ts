export function autocompleteMatches(
  candidates: readonly string[],
  query: string,
) {
  const normalizedQuery = query.trim().toLowerCase();
  const matches = candidates.filter((name) =>
    name.toLowerCase().includes(normalizedQuery),
  );
  const onlyExactMatch =
    matches.length === 1 && matches[0].toLowerCase() === normalizedQuery;
  return { matches, shouldShow: matches.length > 0 && !onlyExactMatch };
}
