import { createContext, useContext } from "react";
import type {
  CliSummary,
  CliUsageSourceInfo,
  RecordedCandidate,
  UsageMappingRule,
} from "@iori/protocol";
import type { ModelCatalog } from "./use-cli-models.ts";
import { CliIcon as Icon } from "../CliIcon.tsx";
import { optionEntriesSummary, serviceTierLabel } from "./editor/types.ts";
export const TeamContext = createContext<{
  t: (key: string) => string;
  language: string;
  clis: CliSummary[];
  catalogs: Record<string, ModelCatalog>;
  loadingClis?: boolean;
  cliListError?: boolean;
  reloadClis?: () => void;
  retryModels?: (cli: string) => void;
  usageClis?: string[];
  usageSources: CliUsageSourceInfo[];
  saveUsageMappings?: (
    cliId: string,
    mappings: UsageMappingRule[],
  ) => Promise<boolean>;
  loadingModels: Record<string, boolean>;
  hostName: string;
  cliNames: Record<string, string>;
}>({
  t: (key) => key,
  language: "en",
  clis: [],
  catalogs: {},
  usageSources: [],
  loadingModels: {},
  cliNames: {},
  hostName: "",
});
export const useI18n = () => useContext(TeamContext);
export function CliIcon({ name, size }: { name: string; size: number }) {
  const { clis } = useI18n();
  return (
    <Icon
      cli={clis.find((c) => c.id === name) ?? { id: name, name }}
      size={size}
    />
  );
}
export function useCliName() {
  const { clis, cliNames } = useI18n();
  return (id: string) =>
    clis.find((c) => c.id === id)?.name ?? cliNames[id] ?? "";
}
export function useModelLabel() {
  const { catalogs } = useI18n();
  return (cli: string, model: string) =>
    catalogs[cli]?.models.find((entry) => entry.name === model)?.label || model;
}

export function useRecordedModelLabel() {
  const { catalogs, t } = useI18n();
  return (item: RecordedCandidate) =>
    [
      item.model,
      item.effort,
      serviceTierLabel(item, catalogs),
      ...optionEntriesSummary(item, catalogs, t).map(
        ({ label, valueLabel }) => `${label} ${valueLabel}`,
      ),
    ]
      .filter(Boolean)
      .join(" · ");
}
