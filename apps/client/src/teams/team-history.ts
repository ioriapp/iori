import type { ModelRef, TeamHistory, TeamHistorySummary } from "@iori/protocol";
export type { TeamHistory, TeamHistorySummary } from "@iori/protocol";
type Translate = (text: string) => string;
type HistoryEntry = TeamHistory | TeamHistorySummary;
function changeSummary(
  entry: HistoryEntry,
  t: Translate,
  previous?: TeamHistory,
) {
  if (entry.restoredFrom !== undefined)
    return t("Restored version {version}").replace(
      "{version}",
      String(entry.restoredFrom),
    );
  if (entry.replacedModel) {
    const { from, to, count } = entry.replacedModel;
    const label = ({ cli, cliName, model }: ModelRef) =>
      `${cliName || cli} › ${model || t("Default")}`;
    return t("Replaced model: {from} → {to} ({count})")
      .replace("{count}", String(count))
      .replace(/\{from\}|\{to\}/gu, (key) =>
        label(key === "{from}" ? from : to),
      );
  }
  if (!entry.changes) return t(entry.summary);
  // The Host records orchestrator changes before role changes. Both can be
  // named "Parent" and share the Instructions field.
  const team = "team" in entry ? entry.team : undefined;
  let parentInstructions =
    entry.parentInstructionChanged ??
    (previous && team
      ? previous.team.instruction !== team.instruction
      : !team?.roles.some((role) => role.name === "Parent"));
  const parts = entry.changes.map((change) => {
    const roleName = !change.name && change.action !== "changed";
    const orchestrator =
      change.name === "Parent" &&
      ([
        "Execution settings",
        "Allow parent input to children",
        "Check on working children",
        "Remind children waiting on background commands",
      ].includes(change.item) ||
        (change.item === "Instructions" && parentInstructions));
    if (orchestrator && change.item === "Instructions")
      parentInstructions = false;
    const itemLabel = roleName
      ? change.item
      : change.item === "Allow parent input to children"
        ? t("Allow orchestrator input to children")
        : t(change.item);
    const item = change.name
      ? t("{name}’s {item}").replace(/\{name\}|\{item\}/gu, (key) =>
          key === "{item}"
            ? itemLabel
            : orchestrator
              ? t("Orchestrator")
              : change.name!,
        )
      : itemLabel;
    return t(
      {
        added: "Added {item}",
        removed: "Removed {item}",
        changed: "Changed {item}",
      }[change.action],
    ).replace("{item}", () => item);
  });
  if (parts.length > 3)
    return [
      ...parts.slice(0, 3),
      t(parts.length === 4 ? "1 more change" : "{count} more changes").replace(
        "{count}",
        String(parts.length - 3),
      ),
    ].join(t(" · "));
  return parts.join(t(" · "));
}

export function historySummary(
  entry: HistoryEntry,
  t: Translate,
  previous?: TeamHistory,
) {
  const summary = changeSummary(entry, t, previous);
  return entry.overwrote === undefined
    ? summary
    : [
        t("Overwrote version {version}").replace(
          "{version}",
          String(entry.overwrote),
        ),
        summary,
      ]
        .filter(Boolean)
        .join(t(" · "));
}
