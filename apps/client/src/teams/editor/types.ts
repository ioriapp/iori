import {
  candidateServiceTiers,
  normalizeCandidateOptions,
} from "@iori/protocol";
import type {
  Candidate,
  CliModels,
  CliOptionField,
  CliSummary,
  Difficulty,
  RecordedCandidate,
  TeamRecord as SavedRecord,
  TeamHistorySummary,
} from "@iori/protocol";
import type { HostTeams, TeamRecord } from "../team-data.ts";
import type { ModelCatalog } from "../use-cli-models.ts";

export type Selection =
  | { page: "agents" | "teams" | "records" | "automations" }
  | { page: "team"; teamId: string; detail: "overview" | "parent" | string };

export type EditableTeamRecord = TeamRecord & {
  conversationCount?: number;
  deleted?: boolean;
};

export type EditableHostTeams = Omit<HostTeams, "teams"> & {
  teams: EditableTeamRecord[];
};

export type LeaveGuard = (action: () => void, onCancel?: () => void) => void;

export type WorkingAction = "save" | "create" | "restore" | "copy";

export type SaveConflictState = {
  current: SavedRecord | null;
  latestHistory?: TeamHistorySummary;
  editedFrom: number;
};

export type ConfirmationState = {
  title: string;
  text: string;
  action: () => void | Promise<boolean>;
};

export const DIFFICULTY_LEVELS: Difficulty[] = ["high", "medium", "low"];

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function isTeamDirty(record?: EditableTeamRecord): boolean {
  return (
    !!record &&
    (record.deleted ||
      JSON.stringify(record.saved) !== JSON.stringify(record.draft))
  );
}

export function modelError({ error, requestFailed }: ModelCatalog): string {
  if (requestFailed)
    return "Could not load the model list. Check the connection to the Host and try again.";
  return error === "unsupported"
    ? "This CLI does not expose a model list. Team editing can continue."
    : error === "not_found"
      ? "CLI not found on this Host. Install it and retry."
      : error === "invalid_output"
        ? "Could not read the model list returned by this CLI. Retry."
        : "The model list command failed. Check this CLI on the Host and retry.";
}

export function permissionStatus(
  catalog: ModelCatalog | undefined,
  loading?: boolean,
) {
  if (catalog?.permissions.length) return;
  if (loading || !catalog) return "Loading permission options";
  if (
    catalog.requestFailed ||
    (catalog.error && catalog.error !== "unsupported")
  )
    return "Could not load permission options.";
}

const modelErrorKeys = new WeakMap<object, number>();
let nextModelErrorKey = 0;

export function modelErrorKey(catalog: object): number {
  const existing = modelErrorKeys.get(catalog);
  if (existing !== undefined) return existing;
  const key = nextModelErrorKey++;
  modelErrorKeys.set(catalog, key);
  return key;
}

export function hasEffortOption(
  item: Candidate,
  catalogs: Record<string, CliModels>,
  clis: CliSummary[],
): boolean {
  const usageCli = clis.find((cli) => cli.id === item.cli);
  const model = catalogs[item.cli]?.models.find(
    (entry) => entry.name === item.model,
  );
  return (
    usageCli?.launchEffort !== false && (!model || model.efforts.length > 0)
  );
}

export type ShortSelectOption = {
  value: string;
  label: string;
  description?: string;
};

function modelServiceTiers(
  item: RecordedCandidate,
  catalogs: Record<string, CliModels>,
) {
  return candidateServiceTiers(item.model ?? "", catalogs[item.cli]);
}

export function serviceTierOptions(
  item: Candidate,
  catalogs: Record<string, CliModels>,
): ShortSelectOption[] {
  const options: ShortSelectOption[] = modelServiceTiers(item, catalogs).map(
    ({ id, name, description }) => ({
      value: id,
      label: name,
      description,
    }),
  );
  if (
    item.serviceTier !== undefined &&
    !options.some(({ value }) => value === item.serviceTier)
  )
    options.push({ value: item.serviceTier, label: item.serviceTier });
  return options;
}

export function hasServiceTierOption(
  item: Candidate,
  catalogs: Record<string, CliModels>,
): boolean {
  return serviceTierOptions(item, catalogs).length > 0;
}

export function serviceTierLabel(
  item: RecordedCandidate,
  catalogs: Record<string, CliModels>,
) {
  if (item.serviceTier === undefined) return undefined;
  return (
    modelServiceTiers(item, catalogs).find(({ id }) => id === item.serviceTier)
      ?.name ?? (item.serviceTier === "default" ? "Standard" : item.serviceTier)
  );
}

export function candidateOptionFields(
  item: RecordedCandidate,
  catalogs: Record<string, CliModels>,
): CliOptionField[] {
  const fields = catalogs[item.cli]?.options ?? [];
  if (!item.options) return fields;
  const known = new Set(fields.map(({ key }) => key));
  return [
    ...fields,
    ...Object.keys(item.options)
      .sort()
      .filter((key) => !known.has(key))
      .map((key) => ({ key, label: key, values: [] })),
  ];
}

export function hasOptionControls(
  item: Candidate,
  catalogs: Record<string, CliModels>,
): boolean {
  return candidateOptionFields(item, catalogs).length > 0;
}

export function optionChoices(
  field: CliOptionField,
  value: string | undefined,
  translate: (text: string) => string,
): ShortSelectOption[] {
  const choices: ShortSelectOption[] = field.values.map(
    ({ id, label, description }) => ({
      value: id,
      label: translate(label),
      description,
    }),
  );
  if (value !== undefined && !choices.some((choice) => choice.value === value))
    choices.push({ value, label: translate(value) });
  return choices;
}

export function candidateOptionValue(item: RecordedCandidate, key: string) {
  return item.options && Object.hasOwn(item.options, key)
    ? item.options[key]
    : undefined;
}

export function optionEntriesSummary(
  item: RecordedCandidate,
  catalogs: Record<string, CliModels>,
  translate: (text: string) => string,
) {
  if (!item.options) return [];
  return candidateOptionFields(item, catalogs).flatMap((field) => {
    const value = candidateOptionValue(item, field.key);
    if (value === undefined) return [];
    const choice = field.values.find(({ id }) => id === value);
    return [
      {
        key: field.key,
        label: translate(field.label),
        valueLabel: translate(choice?.label ?? value),
      },
    ];
  });
}

export function formatOptionsButtonSummary(
  entries: ReturnType<typeof optionEntriesSummary>,
  t: (text: string) => string,
) {
  const [first, ...rest] = entries;
  if (!first) return t("Not specified");
  const text = `${first.label} ${first.valueLabel}`;
  return rest.length
    ? t("{first} · +{count} more").replace(/\{first\}|\{count\}/gu, (key) =>
        key === "{first}" ? text : String(rest.length),
      )
    : text;
}

export function updateCandidateOption(
  current: Record<string, string> | undefined,
  key: string,
  value: string | undefined,
) {
  if (value !== undefined)
    return normalizeCandidateOptions({ ...current, [key]: value });
  const next = { ...current };
  delete next[key];
  return normalizeCandidateOptions(next);
}
