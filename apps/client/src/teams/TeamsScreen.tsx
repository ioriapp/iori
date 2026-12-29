import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { useCliModels } from "./use-cli-models.ts";
import type {
  HostInfo,
  Team,
  TeamList,
  UsageMappingRule,
} from "@iori/protocol";
import { CliIconHost } from "../CliIcon.tsx";
import { useCliList } from "../cli-list.ts";
import { AsyncState } from "../components/AsyncState.tsx";
import { FlatPageHeader } from "../components/SectionLayout.tsx";
import { MobileListBack } from "../MobileListBack.tsx";
import { connection } from "../connection.ts";
import { native } from "../native.ts";
import type { OpenTeamTerminal } from "./TaskHistory.tsx";
import { TeamEditor, type LeaveGuard, type TeamsPage } from "./TeamEditor.tsx";
import { requestTeamsList } from "./teams-list-cache.ts";
import { TeamContext } from "./context.tsx";

export function TeamsScreen({
  host,
  active,
  t,
  language,
  registerGuard,
  registerBack,
  onBack,
  onOpenTerminal,
  onOpenIntegrations,
  onOpenWorkspaceSettings,
  onClisChanged,
  initialPage,
  requestedTeam,
  onRequestedTeamOpened,
  entry,
}: {
  host: HostInfo;
  active: boolean;
  t: (key: string) => string;
  language: string;
  registerGuard: (guard: LeaveGuard) => void;
  registerBack: (back: () => boolean) => void;
  onBack?: () => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenIntegrations?: (hostKey: string) => void;
  onOpenWorkspaceSettings?: (hostKey: string, workspacePath: string) => void;
  onClisChanged: (hostKey: string) => void;
  initialPage?: TeamsPage;
  requestedTeam?: { teamId: string; roleId?: string; nonce: number };
  onRequestedTeamOpened: () => void;
  entry: number;
}) {
  const {
    list,
    all,
    usageSources,
    error: cliListError,
    reload,
    reloadAfterChange,
    loading: loadingClis,
    applyHidden,
    applyUsageMappings,
  } = useCliList(host.publicKey);
  useEffect(() => {
    if (active) void reload();
  }, [active, entry, reload]);

  const names = useRef<Record<string, string>>({});
  for (const cli of list.clis) names.current[cli.id] = cli.name;

  const [initial, setInitial] = useState<TeamList>();
  const [drafts, setDrafts] = useState<Record<string, Team>>({});
  const [failed, setFailed] = useState(false);
  const { catalogs, loadingModels, loadModels } = useCliModels(
    host.publicKey,
    list.clis,
    active,
  );

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [stored, result] = await Promise.all([
        native.loadView<Record<string, Team>>(`teams:${host.publicKey}:drafts`),
        requestTeamsList(host.publicKey),
      ]);
      if (result?.ok) {
        setDrafts(stored ?? {});
        setInitial(result.result);
        setFailed(false);
      } else setFailed(true);
    } catch {
      setFailed(true);
    }
  }, [host.publicKey]);

  useEffect(() => {
    if (active && !initial) void load();
  }, [active, initial, load]);

  const refreshUsage = useCallback(() => {
    void reload(true);
  }, [reload]);

  const saveUsageMappings = useCallback(
    async (cliId: string, mappings: UsageMappingRule[]) => {
      try {
        const response = await connection.requestHost(
          host.publicKey,
          "cli.usage.mappings.set",
          { cliId, mappings },
        );
        if (!response?.ok) return false;
        applyUsageMappings(cliId, mappings);
        return true;
      } catch {
        return false;
      }
    },
    [applyUsageMappings, host.publicKey],
  );

  const reloadClis = async () => {
    await reload();
    onClisChanged(host.publicKey);
  };

  const changed = async () => {
    await reloadAfterChange();
    for (const cli of list.clis) void loadModels(cli.id);
    onClisChanged(host.publicKey);
  };

  return (
    <div
      className={cn(
        "team-surface min-h-0 min-w-0 flex-1 bg-background",
        active ? "flex" : "hidden",
      )}
      hidden={!active}
      data-iori-teams-host={host.publicKey}
    >
      {initial ? (
        <CliIconHost.Provider value={host.publicKey}>
          <TeamContext.Provider
            value={{
              t,
              language,
              clis: list.clis,
              catalogs,
              loadingClis,
              cliListError,
              reloadClis,
              retryModels: loadModels,
              usageClis: initial.usageClis,
              usageSources,
              saveUsageMappings,
              loadingModels,
              hostName: host.hostName,
              cliNames: {
                ...initial.cliNames,
                ...Object.fromEntries(
                  Object.values(drafts)
                    .flatMap((team) => [
                      team.parent,
                      ...team.roles.flatMap((role) =>
                        Object.values(role.candidates).flat(),
                      ),
                    ])
                    .filter((candidate) => candidate.cliName)
                    .map((candidate) => [candidate.cli, candidate.cliName!]),
                ),
                ...names.current,
              },
            }}
          >
            <TeamEditor
              onBack={onBack}
              onOpenTerminal={onOpenTerminal}
              onOpenIntegrations={onOpenIntegrations}
              onOpenWorkspaceSettings={onOpenWorkspaceSettings}
              host={host.publicKey}
              active={active}
              initial={initial}
              initialPage={initialPage}
              requestedTeam={requestedTeam}
              onRequestedTeamOpened={onRequestedTeamOpened}
              entry={entry}
              initialDrafts={drafts}
              registerGuard={registerGuard}
              registerBack={registerBack}
              onClisChanged={changed}
              onCliHiddenChanged={applyHidden}
              onAgentsOpened={refreshUsage}
              onRetryModels={loadModels}
              cliListError={cliListError}
              onRetryClis={reloadClis}
              loadingClis={loadingClis}
              allClis={all.clis}
              orderable={all.orderable}
              failedDefinitions={all.failed ?? []}
            />
          </TeamContext.Provider>
        </CliIconHost.Provider>
      ) : (
        <div className="mx-auto flex w-full max-w-240 flex-col gap-5 px-6 py-5 mobile:px-4 mobile:py-3">
          <div className="hidden mobile:flex">
            <MobileListBack t={t} />
          </div>
          <FlatPageHeader title={t("AI Agents/Teams")} bordered={false} />
          <AsyncState
            mode={failed ? "error" : "loading"}
            t={t}
            emptyTitle=""
            errorTitle={t("Could not load teams. Retry.")}
            onRetry={() => void load()}
          >
            {null}
          </AsyncState>
        </div>
      )}
    </div>
  );
}
