import type { ModelRef, TeamHistory } from "@iori/protocol";
export type { TeamHistory } from "@iori/protocol";
type Translate = (text: string) => string;
type HistoryEntry = Pick<
  TeamHistory,
  "summary" | "changes" | "restoredFrom" | "overwrote" | "replacedModel"
>;
function changeSummary(entry: HistoryEntry, t: Translate) {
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
  const parts = entry.changes.map((change) => {
    const itemLabel =
      change.item === "Allow parent input to children"
        ? t("Allow orchestrator input to children")
        : t(change.item);
    const item = change.name
      ? t("{name}’s {item}")
          .replace(
            "{name}",
            change.name === "Parent" ? t("Orchestrator") : change.name,
          )
          .replace("{item}", itemLabel)
      : itemLabel;
    return t(
      {
        added: "Added {item}",
        removed: "Removed {item}",
        changed: "Changed {item}",
      }[change.action],
    ).replace("{item}", item);
  });
  if (parts.length > 3)
    return [
      ...parts.slice(0, 3),
      t("{count} more changes").replace("{count}", String(parts.length - 3)),
    ].join(t(" · "));
  return parts.join(t(" · "));
}

export function historySummary(entry: HistoryEntry, t: Translate) {
  const summary = changeSummary(entry, t);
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
