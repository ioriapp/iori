import type { Candidate, HostInfo } from "@iori/protocol";
import { CliIconHost } from "../CliIcon.tsx";
import { useCliList } from "../cli-list.ts";
import { Button } from "../components/ui/button.tsx";
import { TeamContext } from "./context.tsx";
import { ExecutionHeading, ExecutionRow } from "./editor/CandidateControls.tsx";
import {
  hasEffortOption,
  hasServiceTierOption,
  modelError,
} from "./editor/types.ts";
import { useCliModels } from "./use-cli-models.ts";

export function HandoffSettings({
  host,
  item,
  cliChanged,
  onChange,
  language,
  t,
}: {
  host: HostInfo;
  item: Candidate;
  cliChanged: boolean;
  onChange: (changes: Partial<Candidate>) => void;
  language: string;
  t: (key: string) => string;
}) {
  const { list, pickers, loading, error, reload } = useCliList(host.publicKey);
  const { catalogs, loadingModels, loadModels } = useCliModels(
    host.publicKey,
    list.clis,
    true,
  );
  const catalog = catalogs[item.cli];
  const columns = {
    parent: true,
    showEffort:
      hasEffortOption(item, catalogs, list.clis) &&
      Boolean(
        item.effort ||
        catalog?.models.find((model) => model.name === item.model)?.efforts
          .length,
      ),
    showServiceTier: hasServiceTierOption(item, catalogs),
    showPermissions: Boolean(catalog?.permissions.length),
  };
  return (
    <CliIconHost.Provider value={host.publicKey}>
      <TeamContext.Provider
        value={{
          t,
          language,
          clis: list.clis,
          catalogs,
          loadingClis: loading,
          cliListError: error,
          reloadClis: reload,
          retryModels: loadModels,
          loadingModels,
          cliNames: { [item.cli]: item.cliName ?? item.cli },
          hostName: host.hostName,
        }}
      >
        <div className="@container/orchestrator min-w-0 border-y border-border">
          {loading && !list.clis.length ? (
            <p className="py-2 text-xs text-muted-foreground" role="status">
              {t("Loading")}
            </p>
          ) : (
            !error && (
              <>
                <ExecutionHeading {...columns} />
                <ExecutionRow
                  {...columns}
                  item={item}
                  onChange={onChange}
                  availableModels={Object.fromEntries(
                    pickers.clis.map(({ id }) => [
                      id,
                      catalogs[id]?.models.map((model) => model.name) ?? [],
                    ]),
                  )}
                  available={list.clis.map(({ id }) => id)}
                  recent={[]}
                  limits={{}}
                  onLimits={() => {}}
                />
                {cliChanged && columns.showPermissions && (
                  <p className="pb-2">
                    {t(
                      "If you don’t specify permissions, the CLI’s settings apply.",
                    )}
                  </p>
                )}
                {!columns.showPermissions && loadingModels[item.cli] && (
                  <p className="pb-2" role="status">
                    {t("Loading permission options")}
                  </p>
                )}
              </>
            )
          )}
          {(error ||
            catalog?.requestFailed ||
            (catalog?.error && catalog.error !== "unsupported")) && (
            <div
              className="flex items-center gap-2 py-2 text-xs text-status-failed-text"
              role="alert"
            >
              {t(error ? "Could not load CLIs. Retry." : modelError(catalog))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                pending={error ? loading : loadingModels[item.cli]}
                onClick={() => void (error ? reload() : loadModels(item.cli))}
              >
                {t("Retry")}
              </Button>
            </div>
          )}
        </div>
      </TeamContext.Provider>
    </CliIconHost.Provider>
  );
}
