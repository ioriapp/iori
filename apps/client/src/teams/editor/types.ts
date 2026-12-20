import type {
  Candidate,
  CliModels,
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
  if (!item.model) return [];
  return (
    catalogs[item.cli]?.models.find((model) => model.name === item.model)
      ?.serviceTiers ?? []
  );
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
