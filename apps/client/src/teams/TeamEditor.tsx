import { MasterDetailLayout } from "../components/NavList.tsx";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import {
  applyModelReplacementToTeam,
  nameOrder,
  type CliDefinitionFailure,
  type CliSummary,
  type ModelRef,
  type TeamDefinition,
  type TeamList,
  type TeamRecord as SavedRecord,
  type TeamSettings,
} from "@iori/protocol";
import { pickerClis } from "../cli-list.ts";
import { connection } from "../connection.ts";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { useIsMobile } from "../hooks/use-mobile.ts";
import { useWebBackDepth } from "../hooks/use-web-back.ts";
import { native } from "../native.ts";
import { useWebPresenceTarget } from "../notifications.ts";
import { randomUuid } from "../random-uuid.ts";
import type { SettingsEditor } from "../settings-save.ts";
import { Button } from "../components/ui/button.tsx";
import { DropdownMenuItem } from "../components/ui/dropdown-menu.tsx";
import { ArrowLeft } from "lucide-react";
import { AgentSettings } from "./AgentSettings.tsx";
import { AgentsPage } from "./AgentsPage.tsx";
import { Automations } from "./Automations.tsx";
import { Records, type RecordsSnapshot } from "./Records.tsx";
import type { OpenTeamTerminal } from "./TaskHistory.tsx";
import { useCliName, useI18n } from "./context.tsx";
import {
  candidate,
  clone,
  role,
  type Candidate,
  type Difficulty,
  type Role,
  type Team,
} from "./team-data.ts";
import { requestTeamsList } from "./teams-list-cache.ts";
import { AdminSidebar } from "./editor/AdminSidebar.tsx";
import { ExecutionRow } from "./editor/CandidateControls.tsx";
import {
  ActionsMenu,
  InlineAlertBanner,
  TeamMenuItems,
  TextPreview,
} from "./editor/EditorPrimitives.tsx";
import { ModelReplaceDialog } from "./editor/ModelReplaceDialog.tsx";
import { OrchestratorSection } from "./editor/OrchestratorSection.tsx";
import { RoleEditorSection } from "./editor/RoleEditorSection.tsx";
import {
  TeamDetailHeader,
  TeamSaveStatus,
} from "./editor/TeamDetailHeader.tsx";
import {
  CopyToHostDialog,
  ChangeConfirmDialog,
  LeaveConfirmDialog,
  NewTeamDialog,
  SaveConflictDialog,
  TeamHistorySheet,
} from "./editor/TeamDialogs.tsx";
import { TeamOverviewSection } from "./editor/TeamOverviewSection.tsx";
import { TeamsListView } from "./editor/TeamsListView.tsx";
import {
  hasServiceTierOption,
  isTeamDirty,
  modelError,
  modelErrorKey,
  type ConfirmationState,
  type EditableHostTeams,
  type EditableTeamRecord,
  type LeaveGuard,
  type SaveConflictState,
  type Selection,
  type WorkingAction,
} from "./editor/types.ts";

export type TeamsPage = Exclude<Selection["page"], "team">;
export { modelError, type LeaveGuard } from "./editor/types.ts";

function draftsFromTeams(teams: EditableTeamRecord[]): Record<string, Team> {
  return Object.fromEntries(
    teams.filter(isTeamDirty).map((record) => [record.saved.id, record.draft]),
  );
}

function teamsWithDrafts(
  records: TeamList["teams"],
  pending: EditableTeamRecord[],
): EditableTeamRecord[] {
  const drafts = new Map(pending.map((record) => [record.saved.id, record]));
  const teams: EditableTeamRecord[] = records.map((record) => {
    const draft = drafts.get(record.saved.id)?.draft ?? clone(record.saved);
    drafts.delete(record.saved.id);
    return { ...record, draft };
  });
  // A deleted team's local draft stays editable until it is saved as new or discarded.
  for (const record of drafts.values())
    teams.push({ ...record, deleted: true });
  return teams;
}

export function TeamEditor({
  host,
  active,
  registerGuard,
  initial,
  onBack,
  onOpenTerminal,
  onOpenIntegrations,
  onOpenWorkspaceSettings,
  onClisChanged,
  onCliHiddenChanged,
  onAgentsOpened,
  onRetryModels,
  initialPage,
  requestedTeam,
  onRequestedTeamOpened,
  entry,
  initialDrafts,
  registerBack,
  cliListError,
  onRetryClis,
  loadingClis,
  allClis,
  orderable,
  failedDefinitions,
}: {
  host: string;
  active: boolean;
  registerGuard: (guard: LeaveGuard) => void;
  initial: TeamList;
  onBack?: () => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenIntegrations?: (hostKey: string) => void;
  onOpenWorkspaceSettings?: (hostKey: string, workspacePath: string) => void;
  onClisChanged: () => Promise<void>;
  onCliHiddenChanged: (cliId: string, hidden: boolean) => void;
  onAgentsOpened: () => void;
  onRetryModels: (id: string) => void;
  initialPage?: TeamsPage;
  requestedTeam?: { teamId: string; roleId?: string; nonce: number };
  onRequestedTeamOpened: () => void;
  entry: number;
  initialDrafts: Record<string, Team>;
  registerBack: (back: () => boolean) => void;
  cliListError: boolean;
  onRetryClis: () => void;
  loadingClis?: boolean;
  /** The CLIs with the user's definitions that this Host does not find. */
  allClis: CliSummary[];
  orderable?: true;
  failedDefinitions: CliDefinitionFailure[];
}) {
  const { t, language, clis, catalogs, loadingModels } = useI18n();
  const cliName = useCliName();
  const templates = initial.templates;
  const [recordsSnapshot, setRecordsSnapshot] = useState<RecordsSnapshot>();

  const [hosts, setHosts] = useState<Record<string, EditableHostTeams>>(() => ({
    [host]: {
      ...initial,
      teams: teamsWithDrafts(
        initial.teams,
        Object.values(initialDrafts).map((draft) => ({
          saved: draft,
          draft,
        })),
      ),
    },
  }));
  const [draftError, setDraftError] = useState(false);
  const draftQueue = useRef(Promise.resolve());
  const savedDrafts = useRef(initialDrafts);
  const hostsRef = useRef(hosts);
  hostsRef.current = hosts;
  const drafts = draftsFromTeams(hosts[host].teams);
  const draftKey = JSON.stringify(drafts);
  const flushDrafts = (nextDrafts: Record<string, Team> = drafts) => {
    draftQueue.current = draftQueue.current.then(async () => {
      try {
        const previous = savedDrafts.current;
        const changes = Object.keys({ ...previous, ...nextDrafts })
          .filter(
            (key) =>
              JSON.stringify(previous[key]) !== JSON.stringify(nextDrafts[key]),
          )
          .map((key) => ({ path: [key], value: nextDrafts[key] }));
        if (changes.length)
          await native.saveView(
            `teams:${host}:drafts`,
            native.isWebRuntime ? { changes } : nextDrafts,
          );
        savedDrafts.current = nextDrafts;
        setDraftError(false);
      } catch {
        setDraftError(true);
      }
    });
    return draftQueue.current;
  };
  useEffect(() => {
    void flushDrafts();
  }, [draftKey, host]);

  const [workingOn, setWorkingOn] = useState<WorkingAction>();
  const working = workingOn !== undefined;
  const settingsQueue = useRef(Promise.resolve(true));
  const [settingsError, setSettingsError] = useState<
    "defaultTeam" | "limits"
  >();
  const [remoteSettings, setRemoteSettings] = useState<TeamSettings>({
    defaultTeam: initial.defaultTeam,
    limits: initial.limits,
  });
  const settingsRef = useRef(remoteSettings);
  settingsRef.current = remoteSettings;
  const confirmedSettings = useRef(remoteSettings);
  const [loadError, setLoadError] = useState(false);

  const updateHost = (fn: (value: EditableHostTeams) => EditableHostTeams) =>
    setHosts((current) => ({ ...current, [host]: fn(current[host]) }));

  const reload = async (forReplacement = false) => {
    try {
      const response = await requestTeamsList(host);
      if (!response?.ok) throw new Error();
      setLoadError(false);
      // Rolling back a settings change must never replace teams or local drafts.
      const { defaultTeam, limits } = response.result;
      const settings = { defaultTeam, limits };
      setRemoteSettings(settings);
      confirmedSettings.current = settings;
      updateHost((current) => ({
        ...response.result,
        teams: teamsWithDrafts(
          response.result.teams,
          current.teams.filter(isTeamDirty),
        ),
      }));
      if (forReplacement && selection.page === "team" && !dirty) {
        const saved = response.result.teams.find(
          (r) => r.saved.id === selection.teamId,
        )?.saved;
        if (!saved) setSelection({ page: "teams" });
        else if (
          !["parent", "overview"].includes(selection.detail) &&
          !saved.roles.some((role) => role.id === selection.detail)
        )
          setSelection({ ...selection, detail: "overview" });
      }
      return true;
    } catch {
      if (!forReplacement) setLoadError(true);
      return false;
    }
  };

  useEffect(() => {
    let connected = connection.getSnapshot().connectedHosts.includes(host);
    return connection.subscribe(() => {
      const next = connection.getSnapshot().connectedHosts.includes(host);
      if (next && !connected && active) void reload();
      connected = next;
    });
  }, [host, active]);

  const putRecord = (record: SavedRecord, preserveDraft = false) =>
    updateHost((current) => {
      const previous = current.teams.find(
        (team) => team.saved.id === record.saved.id,
      );
      // A memo response can arrive after restoring or deleting the team.
      if (
        preserveDraft &&
        (!previous || previous.saved.version > record.saved.version)
      )
        return current;
      const updated = {
        ...previous,
        ...record,
        draft: preserveDraft && previous ? previous.draft : clone(record.saved),
      };
      return {
        ...current,
        teams: previous
          ? current.teams.map((team) => (team === previous ? updated : team))
          : [...current.teams, updated],
      };
    });

  const saveSettings = ({ defaultTeam, limits }: TeamSettings) => {
    const previous = settingsRef.current;
    const next = { defaultTeam, limits };
    const field =
      defaultTeam !== previous.defaultTeam ? "defaultTeam" : "limits";
    const patch =
      field === "defaultTeam"
        ? { defaultTeam }
        : {
            limits: Object.fromEntries(
              Object.keys({ ...previous.limits, ...limits })
                .filter((key) => previous.limits[key] !== limits[key])
                .map((key) => [key, limits[key] ?? null]),
            ),
          };
    settingsRef.current = next;
    setRemoteSettings(next);
    updateHost((d) => ({ ...d, ...next }));
    settingsQueue.current = settingsQueue.current.then(async () => {
      try {
        const response = await connection.requestHost(host, "teams.settings", {
          patch,
        });
        if (!response?.ok) throw new Error();
        confirmedSettings.current = response.result;
        setSettingsError(undefined);
        if (settingsRef.current === next) {
          settingsRef.current = response.result;
          setRemoteSettings(response.result);
          updateHost((d) => ({ ...d, ...response.result }));
        }
        return true;
      } catch {
        setSettingsError(field);
        if (settingsRef.current === next) {
          settingsRef.current = confirmedSettings.current;
          setRemoteSettings(confirmedSettings.current);
          updateHost((d) => ({ ...d, ...confirmedSettings.current }));
        }
        return false;
      }
    });
    return settingsQueue.current;
  };

  const isMobile = useIsMobile();
  // State variable names preserved for verification/ui-states preview tooling.
  const [selection, setSelection] = useState<Selection>({
    page: initialPage ?? "agents",
  });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [mobileDetail, setMobileDetail] = useState(false);
  const mobileBack = useRef<HTMLButtonElement>(null);
  const closeRecord = useRef<(() => void) | undefined>(undefined);
  useWebBackDepth(Number(active && mobileDetail));
  const [candidateSearchOpen, setCandidateSearchOpen] = useState(false);
  const [addedCandidateId, setAddedCandidateId] = useState<string>();
  const [difficulty, setDifficulty] = useState<Difficulty>("medium");
  const [newTeamOpen, setNewTeamOpen] = useState(false);
  const [teamSource, setTeamSource] = useState("template:development");
  const [newParent, setNewParent] = useState(() =>
    candidate(pickerClis(clis)[0]?.id ?? "", ""),
  );

  const agentsVisible =
    active && selection.page === "agents" && (!isMobile || mobileDetail);
  useEffect(() => {
    if (agentsVisible) onAgentsOpened();
  }, [agentsVisible, onAgentsOpened]);

  useEffect(
    () =>
      registerBack(() => {
        if (!mobileDetail) return false;
        setMobileDetail(false);
        return true;
      }),
    [mobileDetail, registerBack],
  );

  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmingDefinition, setConfirmingDefinition] = useState(false);
  const pendingLeave = useRef<{
    action: () => void;
    onCancel?: () => void;
  } | null>(null);
  const finishLeave = (navigate: boolean) => {
    const request = pendingLeave.current;
    pendingLeave.current = null;
    setConfirmLeave(false);
    if (navigate) request?.action();
    else request?.onCancel?.();
  };
  const [confirmation, setConfirmation] = useState<ConfirmationState | null>(
    null,
  );
  const [confirmationError, setConfirmationError] = useState("");
  const [confirmationWorking, setConfirmationWorking] = useState(false);
  useEffect(() => setConfirmationError(""), [confirmation]);

  const openNewTeam = () => {
    setDialogError("");
    if (
      teamSource.startsWith("existing:") &&
      !savedTeams.some(({ saved }) => teamSource === `existing:${saved.id}`)
    )
      setTeamSource("template:development");
    const cli = pickerClis(clis)[0];
    setNewParent(candidate(cli?.id ?? "", "", cli?.name));
    setNewTeamOpen(true);
  };

  const [copyTeam, setCopyTeam] = useState<Team | null>(null);
  const [replacement, setReplacement] = useState<{
    contextTeamId?: string;
    initialSource?: ModelRef;
  }>();
  const [copyHost, setCopyHost] = useState("");
  const [historyTeamId, setHistoryTeamId] = useState<string>();
  const [agentExpanded, setAgentExpanded] = useState<Record<string, boolean>>(
    {},
  );
  const [saveConflict, setSaveConflict] = useState<SaveConflictState | null>(
    null,
  );
  const [conflictError, setConflictError] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const [saveMessage, setSaveMessage] = useState("");
  const [message, setMessage] = useState("");
  const draftReplacementMessage = (count: number) =>
    count === 1
      ? t("Replaced 1 place in the draft.")
      : t("Replaced {count} places in the draft.").replace(
          "{count}",
          String(count),
        );
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastHost = useRef(host);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const data: EditableHostTeams = {
    ...hosts[host],
    teams: [...hosts[host].teams].sort((a, b) => nameOrder(a.saved, b.saved)),
  };
  const savedTeams = data.teams.filter((record) => !record.deleted);
  const selectedRecord =
    selection.page === "team"
      ? data.teams.find((r) => r.draft.id === selection.teamId)
      : undefined;
  const team = selectedRecord?.draft;
  useEffect(() => {
    if (!active || historyTeamId !== team?.id) setHistoryTeamId(undefined);
  }, [active, historyTeamId, team?.id]);
  useWebPresenceTarget({
    hostKey: host,
    teamId: active && (!isMobile || mobileDetail) ? team?.id : undefined,
  });
  const recentModels = team
    ? Array.from(
        new Map(
          [
            team.parent,
            ...team.roles.flatMap((r) => Object.values(r.candidates).flat()),
          ].map((c) => [
            JSON.stringify([c.cli, c.model]),
            { cli: c.cli, model: c.model },
          ]),
        ).values(),
      )
    : [];
  const selectedRole =
    team && selection.page === "team"
      ? team.roles.find((r) => r.id === selection.detail)
      : undefined;
  const dirty = isTeamDirty(selectedRecord);

  const availableModels = Object.fromEntries(
    Object.entries(catalogs).map(([id, catalog]) => [
      id,
      catalog.models.map((model) => model.name),
    ]),
  );
  const selectableModels = Object.fromEntries(
    pickerClis(clis).map((cli) => [cli.id, availableModels[cli.id] ?? []]),
  );
  const availableClis = clis.map((c) => c.id);

  const locale =
    language.toLowerCase().startsWith("ja") ||
    (language === "system" && navigator.language.startsWith("ja"))
      ? "ja-JP"
      : "en-US";
  const formatDate = (value: string) =>
    new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));

  const updateTeamDraft = (
    teamId: string,
    fn: (draft: Team, saved: Team) => Team,
  ) =>
    updateHost((d) => ({
      ...d,
      teams: d.teams.map((r) =>
        r.draft.id === teamId ? { ...r, draft: fn(r.draft, r.saved) } : r,
      ),
    }));

  const editTeam = (fn: (value: Team) => Team) => {
    if (!team) return;
    updateTeamDraft(team.id, fn);
    setSaveMessage("");
  };

  const editRole = (changes: Partial<Role>) =>
    editTeam((value) => ({
      ...value,
      roles: value.roles.map((r) =>
        r.id === selectedRole?.id ? { ...r, ...changes } : r,
      ),
    }));

  const forgetTeam = (id: string) =>
    updateHost((d) => ({
      ...d,
      defaultTeam: d.defaultTeam === id ? "" : d.defaultTeam,
      teams: d.teams.filter((r) => r.saved.id !== id),
    }));

  const discardChanges = (record = selectedRecord) => {
    if (record?.deleted) {
      forgetTeam(record.saved.id);
      if (record === selectedRecord) setSelection({ page: "teams" });
    } else if (record) {
      if (
        selection.page === "team" &&
        selection.teamId === record.saved.id &&
        !["overview", "parent"].includes(selection.detail) &&
        !record.saved.roles.some((r) => r.id === selection.detail)
      )
        setSelection({
          page: "team",
          teamId: record.saved.id,
          detail: "overview",
        });
      updateTeamDraft(record.saved.id, (_draft, saved) => clone(saved));
    }
    setSaveMessage("");
    setMessage("");
  };

  const editors = useRef(new Set<SettingsEditor>());
  const registerEditor = useCallback((editor: SettingsEditor) => {
    editors.current.add(editor);
    return () => {
      editors.current.delete(editor);
    };
  }, []);

  const saveEditors = async () => {
    setWorkingOn("save");
    try {
      for (const editor of [...editors.current]) {
        if (editor() && !(await editor.save?.())) return false;
      }
      return true;
    } catch {
      setMessage(t("Could not save CLI settings. Retry."));
      return false;
    } finally {
      setWorkingOn(undefined);
    }
  };

  const guard: LeaveGuard = (action, onCancel) => {
    if (
      pendingLeave.current ||
      dirty ||
      [...editors.current].some((checkDirty) => checkDirty())
    ) {
      // During a save conflict, keep the conflict dialog and update only its destination.
      const previous = pendingLeave.current;
      if (!previous) setConfirmLeave(true);
      pendingLeave.current = { action, onCancel };
      previous?.onCancel?.();
    } else action();
  };

  useEffect(() => {
    registerGuard(guard);
  }, [dirty, selectedRecord, registerGuard]);

  useEffect(() => {
    if (host !== lastHost.current) {
      setSelection({ page: "teams" });
      setMobileDetail(false);
      setSaveMessage("");
      setMessage("");
      lastHost.current = host;
    }
  }, [host]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [selection, mobileDetail, active]);

  const go = (next: Selection, detail = true) => {
    const change = () => {
      setSelection(next);
      setAddedCandidateId(undefined);
      setMobileDetail(detail);
      setSaveMessage("");
      setMessage("");
    };
    if (
      (selection.page === "agents" && next.page !== "agents") ||
      (selection.page === "team" &&
        (next.page !== "team" || next.teamId !== selection.teamId))
    )
      guard(change);
    else change();
  };

  const cancelConflict = () => {
    if (working) return;
    setSaveConflict(null);
    setConflictError(false);
    finishLeave(false);
  };

  const finishConflict = (navigate = true) => {
    setSaveConflict(null);
    setConflictError(false);
    finishLeave(navigate && !confirmLeave);
  };

  const save = async (
    record = selectedRecord,
    baseVersion = record?.draft.version,
    editedFrom?: number,
  ) => {
    const currentTeam = record?.draft;
    if (!currentTeam || !isTeamDirty(record)) return false;
    const submitted = clone(currentTeam);
    if (!currentTeam.name.trim()) {
      setSaveMessage("Could not save: enter a team name.");
      return false;
    }
    if (currentTeam.roles.some((r) => !r.name.trim())) {
      setSaveMessage("Could not save: enter a name for each role.");
      return false;
    }
    if (
      new Set(currentTeam.roles.map((role) => role.name.trim())).size !==
      currentTeam.roles.length
    ) {
      setSaveMessage("Enter a different name for each role.");
      return false;
    }
    setWorkingOn("save");
    setConflictError(false);
    try {
      const response = await connection.requestHost(host, "teams.save", {
        includeHistory: false,
        teamId: currentTeam.id,
        definition: submitted,
        baseVersion,
        ...(editedFrom === undefined ? {} : { editedFrom }),
      });
      const result = response?.ok ? response.result : undefined;
      const saved =
        result && "conflict" in result
          ? result.conflict === "changed" &&
            JSON.stringify({
              ...result.current.saved,
              version: submitted.version,
              updated: submitted.updated,
            }) === JSON.stringify(submitted)
            ? result.current
            : undefined
          : result;
      if (result && "conflict" in result && !saved) {
        setSaveConflict({
          current: result.conflict === "changed" ? result.current : null,
          latestHistory:
            result.conflict === "changed" ? result.latestHistory : undefined,
          editedFrom: editedFrom ?? submitted.version,
        });
        return "conflict";
      }
      if (saved) {
        const updateEntry = (entry: EditableTeamRecord) =>
          entry.saved.id === submitted.id
            ? {
                ...entry,
                ...saved,
                draft:
                  JSON.stringify(entry.draft) === JSON.stringify(submitted)
                    ? clone(saved.saved)
                    : {
                        ...entry.draft,
                        version: saved.saved.version,
                        updated: saved.saved.updated,
                      },
              }
            : entry;
        const nextTeams = hostsRef.current[host].teams.map(updateEntry);
        setHosts((current) => ({
          ...current,
          [host]: {
            ...current[host],
            teams: current[host].teams.map(updateEntry),
          },
        }));
        setSaveMessage("Team saved");
        setMessage("");
        await flushDrafts(draftsFromTeams(nextTeams));
        return true;
      } else if (editedFrom !== undefined) setConflictError(true);
      else
        setSaveMessage(
          response && connection.getSnapshot().connectedHosts.includes(host)
            ? "Could not save team. Check the values and retry."
            : "Could not connect to the Host. Check the connection, then try again.",
        );
    } catch {
      if (editedFrom !== undefined) setConflictError(true);
      else setSaveMessage("Could not save team. Reconnect and retry.");
    } finally {
      setWorkingOn(undefined);
    }
    return false;
  };

  const openTeam = (id: string, detail = "overview") => {
    setExpanded((e) => ({ ...e, [id]: true }));
    go({ page: "team", teamId: id, detail });
  };

  const create = async (source: {
    template?: string;
    parent?: Candidate;
    language?: "en" | "ja";
    sourceId?: string;
    definition?: TeamDefinition;
    name?: string;
  }) => {
    setWorkingOn("create");
    setDialogError("");
    try {
      const response = await connection.requestHost(host, "teams.create", {
        ...source,
        includeHistory: false,
      });
      if (!response?.ok) throw new Error();
      putRecord(response.result);
      setNewTeamOpen(false);
      openTeam(response.result.saved.id);
    } catch {
      if (newTeamOpen) setDialogError("Could not create team. Retry.");
      else setMessage(t("Could not create team. Retry."));
    } finally {
      setWorkingOn(undefined);
    }
  };

  const addNewTeam = () => {
    const [kind, id] = teamSource.split(":");
    void create(
      kind === "template"
        ? {
            template: id,
            language: locale === "ja-JP" ? "ja" : "en",
            parent: newParent,
          }
        : {
            sourceId: id,
            name: `${data.teams.find((r) => r.saved.id === id)?.saved.name} — ${t("Duplicate")}`,
          },
    );
  };

  const duplicate = (source: Team) =>
    guard(() => {
      void create({
        sourceId: source.id,
        name: `${source.name} — ${t("Duplicate")}`,
      });
    });

  const deleteTeam = async (id: string) => {
    setConfirmationError("");
    try {
      const response = await connection.requestHost(host, "teams.delete", {
        teamId: id,
      });
      if (!response?.ok) throw new Error();
      forgetTeam(id);
      if (selection.page === "team" && selection.teamId === id) {
        setSelection({ page: "teams" });
        setMobileDetail(true);
      }
      return true;
    } catch {
      setConfirmationError("Could not delete team. Retry.");
      return false;
    }
  };

  const setTeamHidden = async (teamId: string, hidden: boolean) => {
    try {
      const response = await connection.requestHost(host, "teams.hidden.set", {
        teamId,
        hidden,
      });
      if (!response?.ok) {
        setMessage(t("Could not change picker visibility. Retry."));
        return;
      }
      await reload();
    } catch {
      setMessage(t("Could not change picker visibility. Retry."));
    }
  };

  const teamMenu = (source: Team, context = false, includeOpen = true) => (
    <TeamMenuItems
      context={context}
      isDefault={data.defaultTeam === source.id}
      hidden={!!data.teams.find((r) => r.saved.id === source.id)?.hidden}
      onHidden={() =>
        void setTeamHidden(
          source.id,
          !data.teams.find((r) => r.saved.id === source.id)?.hidden,
        )
      }
      onOpen={includeOpen ? () => openTeam(source.id) : undefined}
      onDuplicate={() => duplicate(source)}
      onReplaceModel={() => setReplacement({ contextTeamId: source.id })}
      onCopy={() => {
        setDialogError("");
        setCopyHost(
          connection
            .getSnapshot()
            .initial?.hosts.find((h) => h.publicKey !== host)?.publicKey ?? "",
        );
        setCopyTeam(source);
      }}
      onDelete={() =>
        setConfirmation({
          title: "Delete team?",
          text: [
            source.name,
            "—",
            t(
              "Team history, memos and the draft on this device will also be deleted.",
            ),
            data.defaultTeam === source.id &&
              t("This team will no longer be the default."),
            t("Started conversations and records will remain."),
          ]
            .filter(Boolean)
            .join(" "),
          action: () => deleteTeam(source.id),
        })
      }
    />
  );

  const restore = async (version: number) => {
    if (!team) return;
    setWorkingOn("restore");
    setDialogError("");
    try {
      const response = await connection.requestHost(host, "teams.restore", {
        teamId: team.id,
        version,
        includeHistory: false,
      });
      if (response?.ok) {
        putRecord(response.result);
        setHistoryTeamId(undefined);
        setSelection({ page: "team", teamId: team.id, detail: "overview" });
        setSaveMessage("Team saved");
        setMessage("");
      } else setDialogError("Could not restore version. Retry.");
    } catch {
      setDialogError("Could not restore version. Reconnect and retry.");
    } finally {
      setWorkingOn(undefined);
    }
  };

  const copyToHost = async () => {
    if (!copyTeam || !copyHost) return;
    setWorkingOn("copy");
    setDialogError("");
    try {
      const response = await connection.requestHost(copyHost, "teams.create", {
        definition: copyTeam,
        includeHistory: false,
      });
      if (response?.ok) {
        setMessage(
          t("Copied to {host}").replace(
            "{host}",
            () =>
              connection
                .getSnapshot()
                .initial?.hosts.find((h) => h.publicKey === copyHost)
                ?.hostName ?? "",
          ),
        );
        setCopyTeam(null);
      } else setDialogError("Could not copy team. Retry.");
    } catch {
      setDialogError("Could not copy team. Retry.");
    } finally {
      setWorkingOn(undefined);
    }
  };

  const addRole = (teamId: string) => {
    const fresh = role(
      t("New role"),
      t("Purpose\nScope\nCompletion criteria\nConstraints"),
      t(
        "Changes\nVerification results\nRemaining issues\nQuestions to orchestrator",
      ),
    );
    updateTeamDraft(teamId, (draft) => ({
      ...draft,
      roles: [...draft.roles, fresh],
    }));
    setExpanded((e) => ({ ...e, [teamId]: true }));
    go({ page: "team", teamId, detail: fresh.id });
  };

  const selectTeamDetail = (teamId: string, detail: string) => {
    setExpanded((e) => ({ ...e, [teamId]: true }));
    setSelection({ page: "team", teamId, detail });
    setMobileDetail(true);
    setSaveMessage("");
  };

  const roleAction = (teamId: string, action: () => void) => {
    if (selection.page === "team" && selection.teamId !== teamId) guard(action);
    else action();
  };

  const roleMenu = (r: Role, teamId: string) => (
    <ActionsMenu label="Role actions">
      <DropdownMenuItem
        onSelect={() =>
          roleAction(teamId, () => {
            selectTeamDetail(teamId, r.id);
            requestAnimationFrame(() => {
              const field = document.querySelector<HTMLInputElement>(
                ".team-role-content input",
              );
              field?.focus();
              field?.select();
            });
          })
        }
      >
        {t("Rename")}
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() =>
          roleAction(teamId, () => {
            const fresh = clone(r);
            fresh.id = randomUuid();
            fresh.name += ` — ${t("Duplicate")}`;
            Object.values(fresh.candidates)
              .flat()
              .forEach((c) => {
                c.id = randomUuid();
              });
            updateTeamDraft(teamId, (draft) => ({
              ...draft,
              roles: [...draft.roles, fresh],
            }));
            selectTeamDetail(teamId, fresh.id);
          })
        }
      >
        {t("Duplicate")}
      </DropdownMenuItem>
      <DropdownMenuItem
        variant="destructive"
        onSelect={() =>
          roleAction(teamId, () => {
            selectTeamDetail(teamId, r.id);
            setConfirmation({
              title: "Delete role?",
              text: `${r.name} — ${t("This role will be removed from the draft. The change takes effect when you save the team.")}`,
              action: () => {
                updateTeamDraft(teamId, (draft) => ({
                  ...draft,
                  roles: draft.roles.filter((v) => v.id !== r.id),
                }));
                selectTeamDetail(teamId, "overview");
              },
            });
          })
        }
      >
        {t("Delete")}
      </DropdownMenuItem>
    </ActionsMenu>
  );

  const onLimits = (cli: string) =>
    guard(() => {
      setAgentExpanded((e) => ({ ...e, [cli]: true }));
      setSelection({ page: "agents" });
      setMobileDetail(true);
      requestAnimationFrame(() =>
        document
          .getElementById(`team-agent-${cli}`)
          ?.scrollIntoView({ block: "start" }),
      );
    });

  const actualDifficulty: Difficulty = selectedRole?.split
    ? difficulty
    : "medium";
  const candidateRows = selectedRole?.candidates[actualDifficulty] ?? [];

  const editCandidate = (id: string, changes: Partial<Candidate>) =>
    editRole({
      candidates: {
        ...selectedRole!.candidates,
        [actualDifficulty]: candidateRows.map((c) =>
          c.id === id ? { ...c, ...changes } : c,
        ),
      },
    });

  const stepCandidate = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (!selectedRole || target < 0 || target >= candidateRows.length) return;
    editRole({
      candidates: {
        ...selectedRole.candidates,
        [actualDifficulty]: arrayMove(candidateRows, index, target),
      },
    });
  };

  const addCandidate = (cli: string, model: string) => {
    const added = candidate(cli, model, cliName(cli));
    setAddedCandidateId(added.id);
    editRole({
      candidates: {
        ...selectedRole!.candidates,
        [actualDifficulty]: [...candidateRows, added],
      },
    });
  };

  const renderExecution = (
    item: Candidate,
    showServiceTier: boolean,
    showOptions?: boolean,
    index?: number,
    total?: number,
  ) => (
    <ExecutionRow
      key={item.id}
      item={item}
      index={index}
      total={total}
      parent={index === undefined}
      initiallyExpanded={item.id === addedCandidateId}
      showServiceTier={showServiceTier}
      showOptions={showOptions}
      onReplaceModel={() => {
        if (team)
          setReplacement({
            contextTeamId: team.id,
            initialSource: {
              cli: item.cli,
              cliName: item.cliName,
              model: item.model,
            },
          });
      }}
      onChange={(changes) =>
        index === undefined
          ? editTeam((value) => ({
              ...value,
              parent: { ...value.parent, ...changes },
            }))
          : editCandidate(item.id, changes)
      }
      onStep={
        index !== undefined
          ? (direction) => stepCandidate(index, direction)
          : undefined
      }
      onRemove={() =>
        editRole({
          candidates: {
            ...selectedRole!.candidates,
            [actualDifficulty]: candidateRows.filter((c) => c.id !== item.id),
          },
        })
      }
      onCopyLevel={(level) =>
        editRole({
          candidates: {
            ...selectedRole!.candidates,
            [level]: [
              ...selectedRole!.candidates[level],
              { ...clone(item), id: randomUuid() },
            ],
          },
        })
      }
      onCopyRole={(id) =>
        editTeam((value) => ({
          ...value,
          roles: value.roles.map((r) =>
            r.id === id
              ? {
                  ...r,
                  candidates: {
                    ...r.candidates,
                    [actualDifficulty]: [
                      ...r.candidates[actualDifficulty],
                      { ...clone(item), id: randomUuid() },
                    ],
                  },
                }
              : r,
          ),
        }))
      }
      roles={team?.roles.filter((r) => r.id !== selectedRole?.id)}
      availableModels={selectableModels}
      recent={recentModels}
      limits={data.limits}
      available={availableClis}
      onLimits={onLimits}
    />
  );

  useEffect(() => {
    if (active) {
      void reload();
      setSelection({ page: initialPage ?? "agents" });
      setMobileDetail(initialPage !== undefined && initialPage !== "teams");
    }
  }, [active, initialPage, entry]);

  useEffect(() => {
    if (active && requestedTeam) {
      openTeam(requestedTeam.teamId, requestedTeam.roleId ?? "overview");
      onRequestedTeamOpened();
    }
  }, [active, requestedTeam]);

  const withTreeTeam = (
    record: EditableTeamRecord,
    detail: string,
    action: () => void,
  ) => {
    if (selectedRecord?.draft.id === record.draft.id) action();
    else
      guard(() => {
        setSelection({ page: "team", teamId: record.draft.id, detail });
        setMessage("");
        setSaveMessage("");
        action();
      });
  };

  const undo = (record: EditableTeamRecord) => {
    if (!record.deleted) {
      setConfirmation({
        title: "Discard changes?",
        text: record.draft.name || record.saved.name,
        action: () => discardChanges(record),
      });
      return;
    }
    // Undo would delete the only remaining copy. Offer the same recovery as Save.
    withTreeTeam(record, "overview", () => {
      setConflictError(false);
      setSaveConflict({ current: null, editedFrom: record.draft.version });
    });
  };

  const moveRole = (
    record: EditableTeamRecord,
    id: string,
    targetId: string,
  ) => {
    if (id === targetId) return;
    withTreeTeam(record, id, () => {
      updateTeamDraft(record.draft.id, (draft) => {
        const from = draft.roles.findIndex((r) => r.id === id);
        const to = draft.roles.findIndex((r) => r.id === targetId);
        if (from < 0 || to < 0) return draft;
        return { ...draft, roles: arrayMove(draft.roles, from, to) };
      });
      setSaveMessage("");
    });
  };

  const detailTitle =
    selection.page === "team"
      ? selection.detail === "parent"
        ? t("Orchestrator")
        : selection.detail === "overview"
          ? t("Team overview")
          : (selectedRole?.name ?? team?.name ?? "")
      : t(
          selection.page === "agents"
            ? "AI Agents"
            : selection.page === "automations"
              ? "Automations"
              : selection.page === "records"
                ? "Records"
                : "Teams",
        );

  return (
    <MasterDetailLayout
      as="section"
      mobileDetail={mobileDetail}
      className="h-full"
      aria-label={t("AI Agents/Teams")}
      data-active={active}
      data-iori-view="teams-editor"
    >
      <AdminSidebar
        selection={selection}
        teams={data.teams}
        expanded={expanded}
        onExpandedChange={(teamId, yes) =>
          setExpanded((current) => ({ ...current, [teamId]: yes }))
        }
        isMobile={isMobile}
        mobileDetail={mobileDetail}
        sensors={sensors}
        onBack={onBack}
        onNavigate={(next) => go(next)}
        onNewTeam={() => guard(openNewTeam)}
        onOpenTeam={openTeam}
        onAddRole={(teamId) => {
          if (selection.page === "team" && selection.teamId !== teamId)
            guard(() => addRole(teamId));
          else addRole(teamId);
        }}
        onMoveRole={moveRole}
        renderTeamMenu={(source, context) => teamMenu(source, context)}
        renderRoleMenu={roleMenu}
        renderMobileSaveBar={(record) => (
          <>
            <div className="mr-auto min-w-0">
              <TeamSaveStatus
                dirty={true}
                saveMessage={record === selectedRecord ? saveMessage : ""}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={working}
              onClick={() => undo(record)}
            >
              {t("Discard changes")}
            </Button>
            <Button
              type="button"
              disabled={working}
              pending={workingOn === "save" && record === selectedRecord}
              className="team-save-button"
              data-iori-action="team-save"
              onClick={() =>
                withTreeTeam(record, "overview", () => void save(record))
              }
            >
              {t("Save")}
            </Button>
          </>
        )}
      />

      {/* Right Main Surface */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
        <div className="hidden min-h-12 shrink-0 items-center gap-1.5 border-b border-border bg-background px-1.5 mobile:flex short-landscape:min-h-touch-lg">
          {!(team && selection.page === "team" && selectedRecord) && (
            <Button
              variant="ghost"
              size="icon"
              ref={mobileBack}
              aria-label={t("Back")}
              onClick={() => {
                if (closeRecord.current) closeRecord.current();
                else setMobileDetail(false);
              }}
            >
              <ArrowLeft className="size-5" aria-hidden="true" />
            </Button>
          )}
          <h1 className="flex min-w-0 flex-1 items-center gap-1 font-heading text-sm font-medium whitespace-nowrap text-foreground">
            {team && (
              <>
                <MiddleEllipsis
                  text={team.name}
                  className="min-w-0 max-w-1/2 overflow-hidden"
                />
                <span className="text-muted-foreground">›</span>
              </>
            )}
            <MiddleEllipsis
              text={detailTitle}
              className="min-w-0 flex-1 overflow-hidden"
            />
          </h1>
        </div>

        {/* Sticky Team Editor Header */}
        {team && selection.page === "team" && selectedRecord && (
          <TeamDetailHeader
            record={selectedRecord}
            detailTitle={detailTitle}
            dirty={dirty}
            working={working}
            workingOn={workingOn}
            saveMessage={saveMessage}
            isMobile={isMobile}
            onBack={() => {
              if (isMobile) setMobileDetail(false);
              else openTeam(team.id, "overview");
            }}
            onOpenHistory={() => {
              setDialogError("");
              setHistoryTeamId(team.id);
            }}
            onUndo={() => undo(selectedRecord)}
            onSave={() => void save(selectedRecord)}
            renderTeamMenu={() => teamMenu(selectedRecord.saved, false, false)}
          />
        )}

        {/* Inline Status / Error Banners */}
        {(draftError || loadError || message) && (
          <div className="mx-auto flex w-full max-w-240 shrink-0 flex-col gap-2 px-6 pt-3 mobile:px-4">
            {draftError && (
              <InlineAlertBanner
                message={t(
                  "Could not keep the team draft on this device. Retry saving the draft.",
                )}
                actionLabel={t("Retry saving")}
                onAction={() => void flushDrafts()}
              />
            )}
            {loadError && (
              <InlineAlertBanner
                message={t("Could not load teams. Retry.")}
                actionLabel={t("Retry")}
                onAction={() => void reload()}
              />
            )}
            {message && <InlineAlertBanner message={message} tone="status" />}
          </div>
        )}

        {/* Scrollable Workspace Area */}
        <div
          ref={scrollRef}
          className={
            selection.page === "records"
              ? "min-h-0 flex-1 overflow-hidden"
              : "min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
          }
        >
          {selection.page === "teams" && (
            <TeamsListView
              teams={data.teams}
              defaultTeam={data.defaultTeam}
              settingsError={settingsError}
              onDefaultTeamChange={(defaultTeam) =>
                saveSettings({
                  limits: settingsRef.current.limits,
                  defaultTeam,
                })
              }
              onNewTeam={openNewTeam}
              onReplaceModel={() => setReplacement({})}
              onOpenTeam={(id) => openTeam(id)}
              formatDate={formatDate}
              renderTeamMenu={(source) => teamMenu(source)}
            />
          )}

          {team &&
            selection.page === "team" &&
            selection.detail === "overview" && (
              <TeamOverviewSection team={team} onEditTeam={editTeam} />
            )}

          {team &&
            selection.page === "team" &&
            selection.detail === "parent" && (
              <OrchestratorSection
                team={team}
                sensors={sensors}
                onEditTeam={editTeam}
                renderParentExecution={(showServiceTier) =>
                  renderExecution(team.parent, showServiceTier)
                }
              />
            )}

          {team && selectedRole && (
            <RoleEditorSection
              team={team}
              role={selectedRole}
              difficulty={difficulty}
              onDifficultyChange={(next) => {
                setAddedCandidateId(undefined);
                setDifficulty(next);
              }}
              candidateSearchOpen={candidateSearchOpen}
              onCandidateSearchOpenChange={setCandidateSearchOpen}
              selectableModels={selectableModels}
              recentModels={recentModels}
              sensors={sensors}
              onEditRole={editRole}
              onAddCandidate={addCandidate}
              renderCandidateRow={renderExecution}
            />
          )}

          <Automations
            host={host}
            onOpenIntegrations={onOpenIntegrations}
            onOpenWorkspaceSettings={onOpenWorkspaceSettings}
            active={active && selection.page === "automations"}
            teams={savedTeams.map((r) => ({ ...r.saved, hidden: r.hidden }))}
            defaultTeam={data.defaultTeam}
            onOpenTerminal={onOpenTerminal}
            registerBack={(back) =>
              registerBack(() => {
                if (back()) return true;
                if (mobileDetail) {
                  setMobileDetail(false);
                  return true;
                }
                return false;
              })
            }
            renderCandidate={(item, onChange) => {
              const showServiceTier = hasServiceTierOption(item, catalogs);
              return (
                <div className="min-w-0 border-y border-border">
                  <DndContext sensors={sensors}>
                    <ExecutionRow
                      item={item}
                      parent
                      showServiceTier={showServiceTier}
                      onChange={onChange}
                      availableModels={selectableModels}
                      recent={[]}
                      limits={data.limits}
                      available={clis.map((cli) => cli.id)}
                      onLimits={onLimits}
                    />
                  </DndContext>
                </div>
              );
            }}
          />

          {selection.page === "records" && (
            <Records
              mobileBack={isMobile ? mobileBack : undefined}
              closeRecord={closeRecord}
              snapshot={recordsSnapshot}
              onLoaded={setRecordsSnapshot}
              host={host}
              active={active}
              t={t}
              language={language}
              onOpenTerminal={onOpenTerminal}
              registerBack={(back) =>
                registerBack(() => {
                  if (back()) return true;
                  if (mobileDetail) {
                    setMobileDetail(false);
                    return true;
                  }
                  return false;
                })
              }
            />
          )}

          {selection.page === "agents" && (
            <AgentsPage
              host={host}
              clis={allClis}
              orderable={orderable}
              failed={failedDefinitions}
              listError={cliListError}
              onRetryList={onRetryClis}
              loading={loadingClis}
              onChanged={onClisChanged}
              onHiddenChanged={onCliHiddenChanged}
              expanded={agentExpanded}
              onExpandedChange={(id, yes) =>
                setAgentExpanded((e) => ({ ...e, [id]: yes }))
              }
              registerEditor={registerEditor}
              onConfirmOpenChange={setConfirmingDefinition}
              renderModelError={(cli) =>
                (catalogs[cli.id]?.error ||
                  catalogs[cli.id]?.requestFailed) && (
                  <div
                    key={modelErrorKey(catalogs[cli.id])}
                    className="team-model-error flex flex-col items-start gap-2 px-4 py-3 text-sm text-status-failed-text wrap-anywhere md:pl-11"
                    role="alert"
                  >
                    <p>{t(modelError(catalogs[cli.id]))}</p>
                    {catalogs[cli.id]?.errorDetail && (
                      <>
                        {catalogs[cli.id].errorDetail
                          ?.split(/\r?\n/u)
                          .find((line) =>
                            /^\s*(?:error|fatal)\b/iu.test(line),
                          ) && (
                          <p
                            className="max-w-full font-mono text-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground"
                            data-iori-model-error-summary
                          >
                            {catalogs[cli.id].errorDetail
                              ?.split(/\r?\n/u)
                              .find((line) =>
                                /^\s*(?:error|fatal)\b/iu.test(line),
                              )}
                          </p>
                        )}
                        <TextPreview title="Details" className="mt-1">
                          <span data-iori-model-error-output>
                            {catalogs[cli.id].errorDetail}
                          </span>
                        </TextPreview>
                      </>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      pending={loadingModels[cli.id]}
                      data-iori-action="retry-models"
                      onClick={() => onRetryModels(cli.id)}
                    >
                      {t("Retry")}
                    </Button>
                  </div>
                )
              }
              renderSettings={(cli) => (
                <AgentSettings
                  host={host}
                  initialArguments={cli.startupArguments}
                  onSaved={() => void onClisChanged()}
                  cli={cli.id}
                  models={availableModels[cli.id] ?? []}
                  defaultUsageMappings={cli.defaultUsageMappings}
                  usageMappings={cli.usageMappings}
                  supportsOwnUsage={
                    cli.supportsUsage ??
                    initial.usageClis?.includes(cli.id) ??
                    false
                  }
                  limits={data.limits}
                  getLimits={() => settingsRef.current.limits}
                  registerEditor={registerEditor}
                  onSaveFailed={() =>
                    setAgentExpanded((e) => ({ ...e, [cli.id]: true }))
                  }
                  onChange={(limits) =>
                    saveSettings({
                      defaultTeam: settingsRef.current.defaultTeam,
                      limits,
                    })
                  }
                />
              )}
            />
          )}
        </div>
      </div>

      {/* Dialogs & Sheets */}
      {replacement && (
        <ModelReplaceDialog
          {...replacement}
          host={host}
          data={data}
          availableModels={selectableModels}
          onClose={() => setReplacement(undefined)}
          onReloadTeams={() => reload(true)}
          onApplyDraft={(draft, count) => {
            const apply = () => {
              updateTeamDraft(draft.id, () => draft);
              if (team?.id !== draft.id) selectTeamDetail(draft.id, "overview");
              setMobileDetail(true);
              setSaveMessage("");
              setMessage(draftReplacementMessage(count));
              setReplacement(undefined);
            };
            if (team?.id === draft.id) apply();
            else guard(apply);
          }}
          onSaved={(result, plan, selectedIds, count) => {
            const { teams = [], settings } = result ?? {};
            const saved = new Map(teams.map((r) => [r.saved.id, r]));
            const groups = new Map(
              plan.teams
                .filter((group) =>
                  group.items.some((item) => selectedIds.has(item.id)),
                )
                .map((group) => [group.teamId, group]),
            );
            updateHost((current) => ({
              ...current,
              ...settings,
              teams: current.teams.map((record) => {
                const group = groups.get(record.saved.id);
                if (!group) return record;
                const next = saved.get(record.saved.id);
                if (next && !isTeamDirty(record))
                  return { ...record, ...next, draft: clone(next.saved) };
                const { definition } = applyModelReplacementToTeam(
                  record.draft,
                  group,
                  selectedIds,
                );
                // A draft already behind the saved team still needs the normal save conflict.
                const advance =
                  next && record.draft.version === record.saved.version;
                return {
                  ...record,
                  ...next,
                  draft: {
                    ...record.draft,
                    ...definition,
                    ...(advance && {
                      version: next.saved.version,
                      updated: next.saved.updated,
                    }),
                  },
                };
              }),
            }));
            if (settings) {
              confirmedSettings.current = settings;
              setRemoteSettings(settings);
            }
            setMobileDetail(true);
            if (team && groups.has(team.id)) setSaveMessage("");
            const copyRequested =
              !!plan.limitCopy && selectedIds.has(plan.limitCopy.id);
            const draftCount = selectedIds.size - count - Number(copyRequested);
            const replaced =
              count === 1
                ? t("Replaced 1 place and saved.")
                : t("Replaced {count} places and saved.").replace(
                    "{count}",
                    String(count),
                  );
            const copied = t(
              settings
                ? "Limit copied and saved."
                : "The target model already has a limit. The limit was not copied.",
            );
            setMessage(
              [
                count > 0 && replaced,
                draftCount > 0 && draftReplacementMessage(draftCount),
                copyRequested && copied,
              ]
                .filter(Boolean)
                .join(" "),
            );
            setReplacement(undefined);
          }}
        />
      )}
      <SaveConflictDialog
        kind="team"
        saveConflict={saveConflict}
        conflictError={conflictError}
        working={working}
        formatDate={formatDate}
        onCancel={cancelConflict}
        onReload={() => {
          const current = saveConflict?.current;
          if (!current) return;
          putRecord(current);
          if (
            selection.page === "team" &&
            !["overview", "parent"].includes(selection.detail) &&
            !current.saved.roles.some((r) => r.id === selection.detail)
          )
            setSelection({
              page: "team",
              teamId: current.saved.id,
              detail: "overview",
            });
          setSaveMessage("");
          finishConflict();
        }}
        onOverwrite={async () => {
          if (!saveConflict?.current) return;
          const saved = await save(
            selectedRecord,
            saveConflict.current.saved.version,
            saveConflict.editedFrom,
          );
          if (saved === true) finishConflict();
        }}
        onDiscardDeleted={() => {
          if (!team) return;
          forgetTeam(team.id);
          setSelection({ page: "teams" });
          setMobileDetail(true);
          setSaveMessage("");
          finishConflict(false);
        }}
        onSaveAsNew={async () => {
          if (!team) return;
          setWorkingOn("create");
          setConflictError(false);
          try {
            const response = await connection.requestHost(
              host,
              "teams.create",
              { definition: clone(team), includeHistory: false },
            );
            if (!response?.ok) {
              setConflictError(true);
              return;
            }
            forgetTeam(team.id);
            putRecord(response.result);
            setExpanded((e) => ({
              ...e,
              [response.result.saved.id]: true,
            }));
            setSelection({
              page: "team",
              teamId: response.result.saved.id,
              detail: "overview",
            });
            setMobileDetail(true);
            setSaveMessage("");
            finishConflict(false);
          } catch {
            setConflictError(true);
          } finally {
            setWorkingOn(undefined);
          }
        }}
      />

      <LeaveConfirmDialog
        open={confirmLeave && !confirmingDefinition}
        dirty={dirty}
        saving={workingOn === "save"}
        onCancel={() => finishLeave(false)}
        onDiscard={() => {
          discardChanges();
          for (const editor of editors.current) editor.discard?.();
          finishLeave(true);
        }}
        onSave={() => {
          void (async () => {
            const saved = dirty ? await save() : await saveEditors();
            if (saved === "conflict") {
              setConfirmLeave(false);
              return;
            }
            if (!saved && !dirty) setMobileDetail(true);
            finishLeave(!!saved);
          })();
        }}
      />

      <ChangeConfirmDialog
        confirmation={confirmation}
        error={confirmationError}
        working={confirmationWorking}
        onClose={() => {
          setConfirmation(null);
          setConfirmationError("");
        }}
        onConfirm={async () => {
          setConfirmationWorking(true);
          try {
            const success = await confirmation?.action();
            if (success !== false) setConfirmation(null);
          } finally {
            setConfirmationWorking(false);
          }
        }}
      />

      <NewTeamDialog
        open={newTeamOpen}
        error={dialogError}
        onOpenChange={setNewTeamOpen}
        templates={templates}
        teams={savedTeams}
        teamSource={teamSource}
        onTeamSourceChange={(source) => {
          setDialogError("");
          setTeamSource(source);
        }}
        newParent={newParent}
        onNewParentChange={(changes) =>
          setNewParent((value) => ({ ...value, ...changes }))
        }
        selectableModels={selectableModels}
        availableClis={availableClis}
        sensors={sensors}
        working={working}
        creating={workingOn === "create"}
        onLimits={onLimits}
        onCreate={addNewTeam}
      />

      <CopyToHostDialog
        host={host}
        error={dialogError}
        copyTeam={copyTeam}
        copyHost={copyHost}
        working={working}
        copying={workingOn === "copy"}
        onCopyHostChange={(nextHost) => {
          setDialogError("");
          setCopyHost(nextHost);
        }}
        onClose={() => setCopyTeam(null)}
        onCopy={copyToHost}
      />

      <TeamHistorySheet
        host={host}
        teams={hosts[host].teams}
        open={active && !!team && historyTeamId === team.id}
        error={dialogError}
        onClose={() => setHistoryTeamId(undefined)}
        record={selectedRecord}
        onSelectVersion={() => setDialogError("")}
        formatDate={formatDate}
        working={working}
        restoring={workingOn === "restore"}
        onSaveMemo={async (version, memo) => {
          if (!selectedRecord) return;
          try {
            const response = await connection.requestHost(host, "teams.memo", {
              teamId: selectedRecord.saved.id,
              version,
              memo,
              includeHistory: false,
            });
            if (!response?.ok) return;
            const { updatedHistory, ...record } = response.result;
            putRecord(record, true);
            return (
              updatedHistory ??
              record.history?.find(
                (entry) => entry.team.version === version,
              ) ?? { memo }
            );
          } catch {
            return;
          }
        }}
        onRestore={(version) =>
          guard(() => {
            void restore(version);
          })
        }
      />
    </MasterDetailLayout>
  );
}
