import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ArrowLeft, History, MoreHorizontal, Plus } from "lucide-react";
import { cn } from "cn";
import {
  automationDateTime,
  automationDateTimeAt,
  type Automation,
  type AutomationDefinition,
  type AutomationList,
  type AutomationReceived,
  type Candidate,
  type Team,
} from "@iori/protocol";
import { pickerClis } from "../cli-list.ts";
import { FolderPicker } from "../FolderPicker.tsx";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { ErrorMessage } from "../Settings.tsx";
import {
  FlatPageHeader,
  FlatSection,
  FlatSettingRow,
} from "../components/SectionLayout.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { Input } from "../components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { connection } from "../connection.ts";
import { ForgeFailure } from "../forge/ForgeFailure.tsx";
import { useIsMobile } from "../hooks/use-mobile.ts";
import { native } from "../native.ts";
import type { OpenTeamTerminal } from "./TaskHistory.tsx";
import { useI18n } from "./context.tsx";
import { pickerTeams } from "./team-data.ts";
import { AutomationDialogs } from "./automations/AutomationDialogs.tsx";
import { AutomationHistorySection } from "./automations/AutomationHistorySection.tsx";
import { AutomationListView } from "./automations/AutomationListView.tsx";
import {
  SAVE_ERRORS,
  editableAutomation,
  missingFieldError,
  type AutomationDraft,
  type HistoryState,
  type WebhookScope,
} from "./automations/types.ts";

function Choice({
  label,
  value,
  options,
  change,
  field,
  selectedLabel,
}: {
  field?: string;
  selectedLabel?: string;
  label: string;
  value: string;
  options: [string, string][];
  change: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger
        aria-label={label}
        data-iori-field={field}
        className="min-h-9 w-full min-w-0 whitespace-normal [overflow-wrap:anywhere] data-[size=default]:h-auto *:data-[slot=select-value]:line-clamp-none *:data-[slot=select-value]:min-w-0"
      >
        <SelectValue>{selectedLabel}</SelectValue>
      </SelectTrigger>
      <SelectContent className="w-(--radix-select-trigger-width) min-w-0 max-w-(--radix-select-content-available-width) [&_[data-radix-select-viewport]]:min-w-0">
        {options.map(([id, name]) => (
          <SelectItem
            key={id}
            value={id}
            data-iori-automation-option={field ? id : undefined}
            className="whitespace-normal [overflow-wrap:anywhere] [&>span:last-child]:min-w-0"
          >
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const STACKED_FIELDS = new Set([
  "Name",
  "Instructions",
  "Folder",
  "Days",
  "URL",
  "Token",
  "Label",
  "curl example",
]);

export function Automations({
  host,
  active,
  teams,
  defaultTeam,
  renderCandidate,
  onOpenTerminal,
  onOpenIntegrations,
  onOpenWorkspaceSettings,
  registerBack,
}: {
  host: string;
  active: boolean;
  teams: (Team & { hidden?: boolean })[];
  defaultTeam: string;
  renderCandidate: (
    candidate: Candidate,
    change: (changes: Partial<Candidate>) => void,
  ) => ReactNode;
  onOpenTerminal: OpenTeamTerminal;
  onOpenIntegrations?: (hostKey: string) => void;
  onOpenWorkspaceSettings?: (hostKey: string, workspacePath: string) => void;
  registerBack: (back: () => boolean) => void;
}) {
  const { t, language, clis } = useI18n();
  const selectableTeams = pickerTeams(teams);
  const selectableClis = pickerClis(clis);

  const pageRef = useRef<HTMLDivElement>(null);
  const mobile = useIsMobile();
  const [data, setData] = useState<AutomationList>();
  const [listError, setListError] = useState(false);
  const savedDefinitions = useRef(new Map<string, Automation>());
  const [draft, setDraft] = useState<Automation>();
  const [historyState, setHistoryState] = useState<HistoryState>({
    status: "idle",
    runs: [],
  });
  const historyRequestRef = useRef(0);
  const historySection = useRef<HTMLElement>(null);
  const [error, setError] = useState("");
  const [retryEnabled, setRetryEnabled] = useState<() => void>();
  const [workingOn, setWorkingOn] = useState<
    "save" | "run" | "delete" | "enabled" | "regenerate"
  >();
  const working = workingOn !== undefined;
  const [saved, setSaved] = useState(false);
  const [runError, setRunError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regenerateError, setRegenerateError] = useState("");
  const [received, setReceived] = useState<AutomationReceived>();
  const [receivedError, setReceivedError] = useState<string>();
  const [copyState, setCopyState] = useState<
    Record<string, "copied" | "error">
  >({});
  const [folderPicker, setFolderPicker] = useState(false);
  const drafts = useRef<Record<string, AutomationDraft>>({});
  const [draftRetry, setDraftRetry] = useState(0);
  const [loadedDraft, setLoadedDraft] = useState(false);
  const [onceInput, setOnceInput] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await connection.requestHost(host, "automation.list", {});
      if (result?.ok) {
        const previous = savedDefinitions.current;
        setDraft((current) => {
          if (
            !current?.id ||
            (JSON.stringify(current) !==
              JSON.stringify(previous.get(current.id)) &&
              JSON.stringify(current) !==
                JSON.stringify(drafts.current[current.id]?.saved))
          )
            return current;
          const value = result.result.automations.find(
            (a) => a.id === current.id,
          );
          return value ? editableAutomation(value) : undefined;
        });
        savedDefinitions.current = new Map(
          result.result.automations.map((a) => [a.id, editableAutomation(a)]),
        );
        setData(result.result);
        setListError(false);
        setError((current) =>
          current === "Could not load Automations. Retry." ? "" : current,
        );
      } else {
        setListError(true);
        setError("Could not load Automations. Retry.");
      }
    } catch {
      setListError(true);
      setError("Could not load Automations. Retry.");
    }
  }, [host]);

  const loadHistory = useCallback(
    async (id: string) => {
      const requestId = ++historyRequestRef.current;
      if (!id) {
        setHistoryState({ status: "idle", runs: [] });
        return;
      }
      setHistoryState((current) => ({
        status: "loading",
        runs: current.runs,
      }));
      try {
        const result = await connection.requestHost(
          host,
          "automation.history",
          { id },
        );
        if (historyRequestRef.current !== requestId) return;
        if (result?.ok) {
          setHistoryState({ status: "ready", runs: result.result.runs });
        } else {
          setHistoryState((current) => ({
            status: "error",
            runs: current.runs,
            message: "Could not load automation history. Retry.",
          }));
        }
      } catch {
        if (historyRequestRef.current !== requestId) return;
        setHistoryState((current) => ({
          status: "error",
          runs: current.runs,
          message: "Could not load automation history. Retry.",
        }));
      }
    },
    [host],
  );

  useEffect(() => {
    if (!active) return;
    void load();
    const unsubscribe = connection.subscribeHostEvents((key, event) => {
      if (key !== host) return;
      if (event.type === "automation.changed" || event.type === "snapshot") {
        void load();
        if (draft?.id) void loadHistory(draft.id);
      }
    });
    return () => {
      unsubscribe();
    };
  }, [active, host, load, loadHistory, draft?.id]);

  useEffect(() => {
    let alive = true;
    void native
      .loadView<{ drafts: Record<string, AutomationDraft>; selected?: string }>(
        `automations:${host}:draft`,
      )
      .then((stored) => {
        if (!alive) return;
        if (stored) {
          drafts.current = stored.drafts;
          const selected =
            stored.selected === undefined
              ? undefined
              : stored.drafts[stored.selected];
          if (selected) {
            setDraft((current) => current ?? selected.draft);
            setOnceInput((current) => current || selected.onceInput);
          }
        }
        setLoadedDraft(true);
      })
      .catch(() => {
        if (alive)
          setError("Could not restore this device's automation drafts. Retry.");
      });
    return () => {
      alive = false;
    };
  }, [host, draftRetry]);

  useEffect(() => {
    if (!loadedDraft) return;
    if (draft) {
      drafts.current[draft.id] = {
        draft,
        onceInput,
        saved: savedDefinitions.current.get(draft.id),
      };
    }
    void native
      .saveView(`automations:${host}:draft`, {
        drafts: structuredClone(drafts.current),
        selected: draft?.id,
      })
      .catch(() => {
        setError(
          "Could not save this draft on this device. Save the automation or copy its instructions.",
        );
      });
  }, [draft, onceInput, loadedDraft, host, data]);

  useEffect(() => {
    if (draft?.id) void loadHistory(draft.id);
    else setHistoryState({ status: "idle", runs: [] });
  }, [draft?.id, loadHistory]);

  useEffect(() => {
    if (active)
      registerBack(() => {
        if (!draft) return false;
        setDraft(undefined);
        return true;
      });
  }, [active, draft, registerBack]);

  useEffect(() => {
    setDraft((current) => {
      if (!current || current.id) return current;
      if (current.target.kind === "cli" && !current.target.candidate.cli) {
        const cli = selectableClis[0]?.id;
        if (!cli) return current;
        return {
          ...current,
          target: {
            kind: "cli",
            candidate: { ...current.target.candidate, cli },
          },
        };
      }
      if (current.target.kind === "team" && !current.target.teamId) {
        const teamId =
          selectableTeams.find((team) => team.id === defaultTeam)?.id ??
          selectableTeams[0]?.id;
        if (!teamId) return current;
        return {
          ...current,
          target: { kind: "team", teamId },
        };
      }
      return current;
    });
  }, [
    draft?.id,
    draft?.target.kind,
    selectableClis,
    selectableTeams,
    defaultTeam,
  ]);

  if (!active) return null;

  const zone = data?.timeZone;
  const formatDate = (at: number) =>
    new Intl.DateTimeFormat(language, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: zone,
    }).format(at);

  const clearEditedError = (changes: Partial<AutomationDefinition>) => {
    setSaved(false);
    setRunError("");
    const field = SAVE_ERRORS.get(error);
    if (field && (field === "any" || field in changes)) setError("");
  };

  const edit = (changes: Partial<AutomationDefinition>) => {
    clearEditedError(changes);
    setDraft((old) => (old ? { ...old, ...changes } : old));
  };

  const open = (automation: Automation, restore = true) => {
    const cached = restore ? drafts.current[automation.id] : undefined;
    const pending =
      cached &&
      (!cached.saved ||
        JSON.stringify(cached.draft) !== JSON.stringify(cached.saved) ||
        (cached.draft.schedule.kind === "once" &&
          zone &&
          cached.onceInput !==
            automationDateTime(cached.draft.schedule.at, zone)))
        ? cached
        : undefined;
    setDraft(structuredClone(pending?.draft ?? editableAutomation(automation)));
    if (automation.id !== draft?.id)
      setHistoryState(
        automation.id
          ? { status: "loading", runs: [] }
          : { status: "idle", runs: [] },
      );
    setCopyState({});
    setError("");
    setRunError("");
    setSaved(false);
    setOnceInput(
      pending?.onceInput ??
        (automation.schedule.kind === "once" && zone
          ? automationDateTime(automation.schedule.at, zone)
          : ""),
    );
  };

  const create = () =>
    open({
      id: "",
      name: "",
      instruction: "",
      cwd: "",
      target: {
        kind: "cli",
        candidate: {
          id: "automation",
          cli: selectableClis[0]?.id ?? "",
          model: "",
          tools: [],
          minimum: "",
        },
      },
      schedule: { kind: "manual" },
      enabled: true,
      missed: "latest",
    });

  const save = async (action: "save" | "run" = "save") => {
    if (!draft || !zone) return;
    if (!draftChanged) return draft;
    setRunError("");
    const missing = missingFieldError(draft);
    if (missing) {
      setError(missing);
      return;
    }
    setWorkingOn(action);
    setError("");
    try {
      const {
        id,
        nextAt: _nextAt,
        webhookToken: _token,
        ...definition
      } = draft;
      if (definition.schedule.kind === "once")
        definition.schedule = {
          kind: "once",
          at: automationDateTimeAt(onceInput, zone),
        };
      const result = await connection.requestHost(host, "automation.save", {
        ...(id ? { id } : {}),
        definition,
      });
      if (result?.ok) {
        delete drafts.current[draft.id];
        savedDefinitions.current.set(
          result.result.automation.id,
          editableAutomation(result.result.automation),
        );
        open(result.result.automation, false);
        await load();
        setSaved(true);
        return result.result.automation;
      } else
        setError("Could not save the automation. Check its fields and retry.");
    } catch {
      setError("Could not save the automation. Check its fields and retry.");
    } finally {
      setWorkingOn(undefined);
    }
  };

  const run = async () => {
    if (!draft?.id) return;
    const current = await save("run");
    if (!current) return;
    setWorkingOn("run");
    setError("");
    setRunError("");
    const unconfirmed = draftChanged
      ? "The automation was saved, but the run could not be confirmed. Check History."
      : "Could not confirm the run. Check History.";
    try {
      const result = await connection.requestHost(host, "automation.run", {
        id: current.id,
      });
      if (!result) setRunError(unconfirmed);
      else if (!result.ok || result.result.run.launchError)
        setRunError(
          draftChanged
            ? "The automation was saved but could not run. Check History and try again."
            : result.ok
              ? result.result.run.launchError!
              : "Could not run the automation. Retry.",
        );
      else if (!result.result.run.terminalId) setRunError(unconfirmed);
      await loadHistory(draft.id);
      await load();
    } catch {
      setRunError(unconfirmed);
    } finally {
      setWorkingOn(undefined);
    }
  };

  const remove = async () => {
    if (!draft?.id) return;
    setWorkingOn("delete");
    setDeleteFailed(false);
    try {
      const result = await connection.requestHost(host, "automation.delete", {
        id: draft.id,
      });
      if (result?.ok) {
        setDeleting(false);
        delete drafts.current[draft.id];
        setDraft(undefined);
        await load();
      } else setDeleteFailed(true);
    } catch {
      setDeleteFailed(true);
    } finally {
      setWorkingOn(undefined);
    }
  };

  const toggleEnabled = async (enabled: boolean, targetId = draft?.id) => {
    if (!targetId) return;
    const stored = savedDefinitions.current.get(targetId);
    if (!stored) return;
    setWorkingOn("enabled");
    setError("");
    setRetryEnabled(undefined);
    try {
      const {
        id,
        nextAt: _nextAt,
        webhookToken: _token,
        ...definition
      } = stored;
      const response = await connection.requestHost(host, "automation.save", {
        id,
        definition: { ...definition, enabled },
      });
      if (!response?.ok) throw new Error();
      savedDefinitions.current.set(
        id,
        editableAutomation(response.result.automation),
      );
      setDraft((current) =>
        current?.id === id
          ? { ...current, enabled, nextAt: response.result.automation.nextAt }
          : current,
      );
      await load();
    } catch {
      setError("Could not change the automation. Retry.");
      setRetryEnabled(() => () => void toggleEnabled(enabled, targetId));
    } finally {
      setWorkingOn(undefined);
    }
  };

  const regenerateToken = async () => {
    if (!draft?.id) return;
    setWorkingOn("regenerate");
    setRegenerateError("");
    try {
      const result = await connection.requestHost(
        host,
        "automation.regenerateToken",
        { id: draft.id },
      );
      if (!result?.ok) throw new Error();
      setData(
        (current) =>
          current && {
            ...current,
            automations: current.automations.map((value) =>
              value.id === draft.id
                ? {
                    ...value,
                    webhookToken: result.result.automation.webhookToken,
                  }
                : value,
            ),
          },
      );
      setRegenerating(false);
      setCopyState({});
      await load();
    } catch {
      setRegenerateError("The Host could not complete this operation. Retry.");
    } finally {
      setWorkingOn(undefined);
    }
  };

  const showReceived = async (id: string) => {
    setReceivedError((failed) => (failed === id ? undefined : failed));
    try {
      const result = await connection.requestHost(host, "automation.received", {
        id,
      });
      if (!result?.ok) throw new Error();
      setReceived(result.result.received);
    } catch {
      setReceivedError(id);
    }
  };

  const copy = (key: string, value: string) => {
    void native.clipboardWrite(value).then(
      () => setCopyState((state) => ({ ...state, [key]: "copied" })),
      () => setCopyState((state) => ({ ...state, [key]: "error" })),
    );
  };

  const copyButton = (key: string, value: string) => (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-iori-action={`automation-copy-webhook-${key}`}
        className="h-auto min-h-7 max-w-full whitespace-normal"
        onClick={() => copy(key, value)}
      >
        {t(
          key === "curl"
            ? "Copy curl command including token"
            : copyState[key] === "copied"
              ? "Copied"
              : "Copy",
        )}
      </Button>
      {key === "curl" && copyState[key] === "copied" && (
        <span role="status" className="text-xs text-muted-foreground">
          {t("Copied")}
        </span>
      )}
      {copyState[key] === "error" && (
        <ErrorMessage
          message={t("Could not copy. Check clipboard access and try again.")}
        />
      )}
    </div>
  );

  const storedAutomation = data?.automations.find(
    (value) => value.id === draft?.id,
  );
  const listener = data?.webhook;
  const directAddresses =
    connection
      .getSnapshot()
      .initial?.hosts.find((value) => value.publicKey === host)?.addresses ??
    [];
  const directHosts = directAddresses.map((address) =>
    address.startsWith("[")
      ? address.slice(1, address.indexOf("]"))
      : address.slice(0, address.lastIndexOf(":")),
  );
  const address =
    draft?.webhook?.scope === "local"
      ? "127.0.0.1"
      : (directHosts.find((value) => listener?.addresses.includes(value)) ??
        listener?.addresses[0]);
  const url =
    address && listener && draft?.id
      ? `http://${address.includes(":") ? `[${address}]` : address}:${listener.port}/hooks/${draft.id}`
      : undefined;
  const token = storedAutomation?.webhookToken;
  const curl = (value: string) =>
    `curl -X POST -H "Authorization: Bearer ${value}" -H "Content-Type: application/json" -d '{"message":"hello"}' ${url}`;

  const saveError = SAVE_ERRORS.has(error);
  const savedDefinition = draft && savedDefinitions.current.get(draft.id);
  const draftChanged =
    draft &&
    (JSON.stringify(draft) !== JSON.stringify(savedDefinition) ||
      (draft.schedule.kind === "once" &&
        zone &&
        (savedDefinition?.schedule.kind !== "once" ||
          onceInput !==
            automationDateTime(savedDefinition.schedule.at, zone))));

  const field = (
    label: string,
    children: ReactNode,
    description?: ReactNode,
  ) => {
    const stacked = STACKED_FIELDS.has(label);
    return (
      <FlatSettingRow
        stacked={stacked}
        label={t(label)}
        description={description}
        className={cn(
          !stacked &&
            !description &&
            "grid grid-cols-1 @md/automation:grid-cols-2",
        )}
      >
        {children}
      </FlatSettingRow>
    );
  };

  const jumpToHistory = () => {
    const section = historySection.current;
    if (!section) return;
    section.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    section.focus({ preventScroll: true });
  };

  const showTopError =
    error &&
    !saveError &&
    !(!draft && !data && error === "Could not load Automations. Retry.");
  const timeZone = zone && (
    <span data-iori-automation-timezone>
      {t("Host time zone")}: {zone}
    </span>
  );
  const status =
    saveError || runError ? (
      <span
        role="alert"
        className="text-xs font-medium text-status-failed-text [overflow-wrap:anywhere] mobile:order-last mobile:basis-full"
      >
        {t(saveError ? error : runError)}
      </span>
    ) : draftChanged || saved ? (
      <Badge
        variant={draftChanged ? "waiting" : "neutral"}
        role="status"
        className="mobile:h-auto mobile:shrink mobile:whitespace-normal"
      >
        {t(draftChanged ? "Unsaved changes" : "Settings saved")}
      </Badge>
    ) : null;

  return (
    <div
      ref={pageRef}
      className={cn(
        "@container/automation mx-auto flex w-full max-w-[960px] flex-col gap-6 px-6 py-5 max-md:px-4",
        draft ? "mobile:px-4 mobile:pt-0" : "max-md:py-4",
      )}
      data-iori-view="automations"
    >
      {!draft ? (
        <FlatPageHeader
          title={t("Automations")}
          bordered={false}
          className="pb-0 [&>div>div:first-child]:min-w-16 [&>div>div:last-child]:max-w-full"
          description={timeZone}
          actions={
            <Button
              type="button"
              size="sm"
              onClick={create}
              data-iori-action="automation-new"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              {t("New automation")}
            </Button>
          }
        />
      ) : (
        <>
          <header className="-mx-2 -mb-3 flex flex-wrap items-center gap-1.5 mobile:sticky mobile:top-0 mobile:z-(--z-sticky) mobile:-mx-4 mobile:border-b mobile:border-border mobile:bg-background mobile:px-2 mobile:py-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setDraft(undefined)}
              data-iori-action="automation-back"
              className="px-2 text-muted-foreground hover:text-foreground mobile:h-11 mobile:@max-md/automation:w-11"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span className="mobile:@max-md/automation:sr-only">
                {t("Automations")}
              </span>
            </Button>
            {mobile && status}
            <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
              {draft.id && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="@max-md/automation:size-11 @max-md/automation:p-0"
                  aria-label={t("History")}
                  title={t("History")}
                  onClick={jumpToHistory}
                >
                  <History className="size-4" aria-hidden="true" />
                  <span className="hidden @md/automation:inline">
                    {t("History")}
                  </span>
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                className="mobile:h-10 mobile:px-4 mobile:text-sm"
                disabled={!data || working || !draftChanged}
                pending={workingOn === "save"}
                data-iori-action="automation-save"
                onClick={() => void save()}
              >
                {t("Save")}
              </Button>
              {draft.id && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("Automation actions")}
                      data-iori-action="automation-actions"
                      className="mobile:size-11"
                    >
                      <MoreHorizontal className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      variant="destructive"
                      data-iori-action="automation-delete"
                      onSelect={() => {
                        setDeleteFailed(false);
                        setDeleting(true);
                      }}
                    >
                      {t("Delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </header>
          <div className="flex min-w-0 flex-col gap-3 border-b border-border pb-4">
            <div className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
              <h1 className="font-heading text-lg font-semibold text-balance text-foreground">
                {draft.name || t("New automation")}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground empty:hidden">
                {timeZone}
                {!mobile && status}
              </div>
            </div>
            {draft.id && (
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label className="inline-flex cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground mobile:min-h-10">
                    <span>{t("Enabled")}</span>
                    <Switch
                      aria-label={t("Enabled")}
                      aria-describedby="automation-enabled-hint"
                      data-iori-action="automation-enabled"
                      checked={savedDefinition?.enabled ?? draft.enabled}
                      disabled={working}
                      onCheckedChange={(enabled) => void toggleEnabled(enabled)}
                    />
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="ml-auto h-auto min-h-7 max-w-full px-3 py-1 whitespace-normal mobile:min-h-10"
                    onClick={() => void run()}
                    disabled={working}
                    pending={workingOn === "run"}
                    data-iori-action="automation-run"
                  >
                    {t(draftChanged ? "Save and run now" : "Run now")}
                  </Button>
                </div>
                <p
                  id="automation-enabled-hint"
                  className="text-xs text-muted-foreground"
                >
                  {t(
                    "Changes to Enabled take effect immediately. You can run the automation manually even when it’s disabled.",
                  )}
                </p>
              </div>
            )}
          </div>
        </>
      )}

      {showTopError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/45 px-3 py-2 text-xs text-status-failed-text"
        >
          <span>{t(error)}</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              if (
                error === "Could not change the automation. Retry." &&
                retryEnabled
              ) {
                retryEnabled();
                return;
              }
              if (
                error ===
                "Could not restore this device's automation drafts. Retry."
              )
                setDraftRetry((value) => value + 1);
              void load();
              if (draft?.id) void loadHistory(draft.id);
            }}
          >
            {t("Retry")}
          </Button>
        </div>
      )}

      {!draft ? (
        <AutomationListView
          data={data}
          listError={listError}
          formatDate={formatDate}
          onOpen={(automation) => {
            pageRef.current?.scrollIntoView({ block: "start" });
            open(automation);
            void load();
          }}
          onRetry={() => void load()}
        />
      ) : (
        <div className="flex flex-col gap-6 mobile:[&_[data-iori-view=automation-history]]:scroll-mt-16">
          <FlatSection title={t("Content")} onSave={() => void save()}>
            {field(
              "Name",
              <Input
                aria-label={t("Name")}
                data-iori-field="automation-name"
                value={draft.name}
                onChange={(e) => edit({ name: e.target.value })}
              />,
            )}
            {field(
              "Instructions",
              <Textarea
                aria-label={t("Instructions")}
                data-iori-field="automation-instruction"
                rows={6}
                value={draft.instruction}
                onChange={(e) => edit({ instruction: e.target.value })}
              />,
            )}
            {field(
              "Folder",
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                <div className="relative min-w-0 flex-[1_1_8rem] font-mono text-xs">
                  <Input
                    aria-label={t("Folder")}
                    data-iori-field="automation-folder"
                    className="peer text-xs transition-none not-focus:text-transparent"
                    title={draft.cwd}
                    value={draft.cwd}
                    onChange={(e) => edit({ cwd: e.target.value })}
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-3 top-1/2 -translate-y-1/2 peer-focus:invisible"
                  >
                    <MiddleEllipsis
                      text={draft.cwd}
                      className="block overflow-hidden whitespace-pre"
                    />
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-iori-action="automation-folder-choose"
                  onClick={() => setFolderPicker(true)}
                >
                  {t("Choose folder")}
                </Button>
              </div>,
            )}
          </FlatSection>

          <FlatSection title={t("Run")} onSave={() => void save()}>
            {field(
              "Type",
              <Choice
                label={t("Type")}
                field="automation-target"
                value={draft.target.kind}
                options={[
                  ["cli", t("Single CLI")],
                  ["team", t("Team")],
                ]}
                change={(kind) =>
                  edit({
                    target:
                      kind === "team"
                        ? {
                            kind: "team",
                            teamId:
                              selectableTeams.find(
                                (team) => team.id === defaultTeam,
                              )?.id ??
                              selectableTeams[0]?.id ??
                              "",
                          }
                        : {
                            kind: "cli",
                            candidate: {
                              id: "automation",
                              cli: selectableClis[0]?.id ?? "",
                              model: "",
                              tools: [],
                              minimum: "",
                            },
                          },
                  })
                }
              />,
            )}
            {draft.target.kind === "team" ? (
              field(
                "Team",
                <Choice
                  label={t("Team")}
                  value={draft.target.teamId}
                  options={selectableTeams.map((team) => [team.id, team.name])}
                  selectedLabel={
                    teams.find(
                      (team) =>
                        draft.target.kind === "team" &&
                        team.id === draft.target.teamId,
                    )?.name
                  }
                  change={(teamId) =>
                    edit({ target: { kind: "team", teamId } })
                  }
                />,
              )
            ) : (
              <div className="w-full min-w-0 py-2">
                {renderCandidate(draft.target.candidate, (changes) => {
                  if (draft.target.kind === "cli")
                    edit({
                      target: {
                        ...draft.target,
                        candidate: { ...draft.target.candidate, ...changes },
                      },
                    });
                })}
              </div>
            )}
          </FlatSection>

          <FlatSection title={t("Schedule")} onSave={() => void save()}>
            {field(
              "Schedule",
              <Choice
                label={t("Schedule")}
                field="automation-schedule"
                value={draft.schedule.kind}
                options={[
                  ["manual", t("Manual only")],
                  ["once", t("Once")],
                  ["daily", t("Daily")],
                  ["weekly", t("Every week")],
                ]}
                change={(kind) =>
                  edit({
                    schedule:
                      kind === "manual"
                        ? { kind }
                        : kind === "once"
                          ? { kind, at: Date.now() }
                          : kind === "weekly"
                            ? { kind, time: "09:00", days: [1] }
                            : { kind: "daily", time: "09:00" },
                  })
                }
              />,
            )}
            {draft.schedule.kind === "once" &&
              field(
                "Date and time",
                <Input
                  type="datetime-local"
                  aria-label={t("Date and time")}
                  data-iori-field="automation-once"
                  value={onceInput}
                  onChange={(e) => {
                    setOnceInput(e.target.value);
                    clearEditedError({ schedule: draft.schedule });
                  }}
                />,
              )}
            {(draft.schedule.kind === "daily" ||
              draft.schedule.kind === "weekly") &&
              field(
                "Time",
                <Input
                  type="time"
                  aria-label={t("Time")}
                  value={draft.schedule.time}
                  onChange={(e) => {
                    if (
                      draft.schedule.kind === "daily" ||
                      draft.schedule.kind === "weekly"
                    )
                      edit({
                        schedule: { ...draft.schedule, time: e.target.value },
                      });
                  }}
                />,
              )}
            {draft.schedule.kind === "weekly" &&
              field(
                "Days",
                <div
                  lang={language}
                  className={cn(
                    "grid auto-rows-fr grid-cols-4 gap-1.5",
                    language.startsWith("ja")
                      ? "@sm/automation:grid-cols-7"
                      : "@2xl/automation:grid-cols-7",
                  )}
                >
                  {[
                    "Sunday",
                    "Monday",
                    "Tuesday",
                    "Wednesday",
                    "Thursday",
                    "Friday",
                    "Saturday",
                  ].map((day, index) => (
                    <Button
                      key={day}
                      type="button"
                      size="sm"
                      className="h-auto min-h-8 min-w-0 px-1 py-1 hyphens-auto whitespace-normal [overflow-wrap:anywhere] mobile:min-h-10"
                      variant={
                        draft.schedule.kind === "weekly" &&
                        draft.schedule.days.includes(index)
                          ? "secondary"
                          : "outline"
                      }
                      aria-pressed={
                        draft.schedule.kind === "weekly" &&
                        draft.schedule.days.includes(index)
                      }
                      onClick={() => {
                        if (draft.schedule.kind === "weekly")
                          edit({
                            schedule: {
                              ...draft.schedule,
                              days: draft.schedule.days.includes(index)
                                ? draft.schedule.days.filter((d) => d !== index)
                                : [...draft.schedule.days, index],
                            },
                          });
                      }}
                    >
                      {t(day)}
                    </Button>
                  ))}
                </div>,
              )}
            {field(
              "Missed schedules",
              <Choice
                label={t("Missed schedules")}
                value={draft.missed}
                options={[
                  ["latest", t("Run only the latest")],
                  ["skip", t("Record only")],
                ]}
                change={(missed) =>
                  edit({ missed: missed as "latest" | "skip" })
                }
              />,
            )}
          </FlatSection>

          <FlatSection title={t("Webhook")} onSave={() => void save()}>
            {field(
              "Run from webhook",
              <Switch
                aria-label={t("Run from webhook")}
                data-iori-field="automation-webhook"
                checked={!!draft.webhook}
                onCheckedChange={(enabled) =>
                  edit({
                    webhook: enabled ? { scope: "lan" } : undefined,
                  })
                }
              />,
              t(
                "If the CLI permission skips approvals, the agent can run commands without approval after reading what was received.",
              ),
            )}
            {draft.webhook && listener?.error === "port" && (
              <div className="py-3">
                <ErrorMessage
                  message={t(
                    "Webhooks are not being accepted because port {port} could not be opened.",
                  ).replace("{port}", String(listener.port))}
                />
              </div>
            )}
            {draft.webhook && (
              <>
                {field(
                  "Accept from",
                  <Choice
                    label={t("Accept from")}
                    field="automation-webhook-scope"
                    value={draft.webhook.scope}
                    selectedLabel={t(
                      draft.webhook.scope === "lan"
                        ? "LAN and VPN"
                        : "This Host only",
                    )}
                    options={
                      [
                        ["lan", t("LAN and VPN")],
                        ["local", t("This Host only")],
                      ] satisfies [WebhookScope, string][]
                    }
                    change={(scope) =>
                      edit({ webhook: { scope: scope as "lan" | "local" } })
                    }
                  />,
                )}
                {token ? (
                  <>
                    {url &&
                      field(
                        "URL",
                        <div className="flex min-w-0 flex-col gap-2">
                          <code className="block min-w-0 overflow-x-auto rounded-md border border-border-subtle bg-terminal p-2.5 font-mono text-2xs whitespace-pre-wrap [overflow-wrap:anywhere] text-terminal-foreground">
                            {url}
                          </code>
                          {copyButton("url", url)}
                        </div>,
                      )}
                    {field(
                      "Token",
                      <div className="flex min-w-0 flex-col gap-2">
                        <code className="block min-w-0 rounded-md border border-border-subtle bg-terminal p-2.5 font-mono text-2xs text-terminal-foreground">
                          ••••••••
                        </code>
                        <div className="flex flex-wrap items-start gap-2">
                          {copyButton("token", token)}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-iori-action="automation-regenerate-webhook-token"
                            onClick={() => {
                              setRegenerateError("");
                              setRegenerating(true);
                            }}
                          >
                            {t("Regenerate token")}
                          </Button>
                        </div>
                      </div>,
                    )}
                    {url &&
                      field(
                        "curl example",
                        <div className="flex min-w-0 flex-col gap-2">
                          <code className="block min-w-0 overflow-x-auto rounded-md border border-border-subtle bg-terminal p-2.5 font-mono text-2xs whitespace-pre-wrap [overflow-wrap:anywhere] text-terminal-foreground">
                            {curl("••••••••")}
                          </code>
                          {copyButton("curl", curl(token))}
                        </div>,
                      )}
                  </>
                ) : (
                  <div className="py-3">
                    <p className="m-0 text-xs text-muted-foreground">
                      {t("Save to create the URL and token.")}
                    </p>
                  </div>
                )}
              </>
            )}
          </FlatSection>

          <FlatSection title={t("Issue")} onSave={() => void save()}>
            {field(
              "Run from issues",
              <Switch
                aria-label={t("Run from issues")}
                data-iori-field="automation-issue"
                checked={!!draft.issue}
                onCheckedChange={(enabled) =>
                  edit({
                    issue: enabled ? { label: "agent-ready" } : undefined,
                  })
                }
              />,
              t(
                "Runs one open issue at a time, only for labels added by this Host’s account after the automation is enabled. Creates a worktree for each issue or reuses one with the same name.",
              ),
            )}
            {draft.issue &&
              (storedAutomation?.issueError === "no-forge" ||
                storedAutomation?.issueError === "no-remote") && (
                <div className="py-3" data-iori-automation-issue-error>
                  <ErrorMessage
                    message={t(
                      storedAutomation.issueError === "no-remote"
                        ? "This folder's repository has no remote."
                        : "This folder's repository has no known forge.",
                    )}
                  />
                </div>
              )}
            {draft.issue &&
              storedAutomation?.issueError &&
              storedAutomation.issueError !== "no-forge" &&
              storedAutomation.issueError !== "no-remote" && (
                <div className="py-3" data-iori-automation-issue-error>
                  <ForgeFailure
                    subject={t(
                      "Could not read the issues for this automation.",
                    )}
                    failure={storedAutomation.issueError}
                    locale={language}
                    recovery={{
                      onRetry: () => void load(),
                      onOpenIntegrations:
                        onOpenIntegrations && (() => onOpenIntegrations(host)),
                      onOpenWorkspaceSettings:
                        onOpenWorkspaceSettings &&
                        (() => onOpenWorkspaceSettings(host, draft.cwd)),
                    }}
                    state="automation-issue-error"
                    retryAction="automation-issue-retry"
                    form="line"
                  />
                </div>
              )}
            {draft.issue &&
              field(
                "Label",
                <Input
                  aria-label={t("Label")}
                  data-iori-field="automation-issue-label"
                  value={draft.issue.label}
                  onChange={(e) => edit({ issue: { label: e.target.value } })}
                />,
              )}
          </FlatSection>

          {draft.id && (
            <AutomationHistorySection
              ref={historySection}
              historyState={historyState}
              receivedError={receivedError}
              formatDate={formatDate}
              onRetryHistory={() => void loadHistory(draft.id)}
              onShowReceived={(id) => void showReceived(id)}
              onOpenTerminal={onOpenTerminal}
            />
          )}
        </div>
      )}

      {folderPicker && (
        <FolderPicker
          t={t}
          purpose="select"
          hosts={Object.values(connection.getSnapshot().observedHosts).filter(
            (h) => h.publicKey === host,
          )}
          hostKey={host}
          onHostChange={() => {}}
          onClose={() => setFolderPicker(false)}
          onOpen={async (_host, path) => {
            edit({ cwd: path });
            setFolderPicker(false);
            return undefined;
          }}
        />
      )}

      <AutomationDialogs
        savedName={
          savedDefinition?.name ??
          (draft && drafts.current[draft.id]?.saved?.name)
        }
        working={working}
        regenerating={regenerating}
        regeneratingPending={workingOn === "regenerate"}
        regenerateError={regenerateError}
        onRegenerateOpenChange={(next) => {
          setRegenerating(next);
          if (!next) setRegenerateError("");
        }}
        onRegenerate={() => void regenerateToken()}
        received={received}
        onCloseReceived={() => setReceived(undefined)}
        deleting={deleting}
        deleteFailed={deleteFailed}
        deletingPending={workingOn === "delete"}
        onDeletingChange={setDeleting}
        onDelete={() => void remove()}
        formatDate={formatDate}
      />
    </div>
  );
}
