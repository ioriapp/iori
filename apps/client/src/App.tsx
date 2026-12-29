import { closedAppMode, useUnifiedPush } from "./unified-push.ts";
import { ExternalEditorContext } from "./external-editor/menu-actions.tsx";
import {
  externalEditorStore,
  type ExternalEditorSettingsTarget,
} from "./external-editor/store.ts";
import { ExternalEditorDialog } from "./external-editor/ExternalEditorDialog.tsx";
import { UsagePreferences } from "./usage/preferences.tsx";
import { ClientInitialization } from "./ClientInitialization.tsx";
import { ConnectedHostUpdates } from "./updates/ConnectedHostUpdates.tsx";
import { MaintenanceClisContext } from "./updates/HostMaintenanceDetails.tsx";
import type { CliSummary, UsageWindowSelection } from "@iori/protocol";
import { NoticeStack } from "./components/flow/Toast.tsx";
import { notices } from "./notices.ts";
import {
  HostUninstallDialog,
  showUninstallNotice,
  type UninstallActions,
} from "./updates/HostUninstallDialog.tsx";
import {
  startUninstallFlows,
  uninstallFlow,
  useUninstallFlows,
} from "./updates/uninstall-flow.ts";
import type { UninstallFlow } from "./updates/uninstall-flow-types.ts";
import {
  HostSetupDialog,
  HostSetupChoices,
} from "./host-setup/HostSetupDialog.tsx";
import {
  hostNeedsUpdate,
  startHostMaintenance,
} from "./updates/host-controller.ts";
import { startUpdateChecks, useClientUpdate } from "./updates/controller.ts";
import { UpdateMark } from "./updates/UpdateSettings.tsx";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { Settings as SettingsIcon } from "lucide-react";
import { inviteFromText, type Invite } from "@iori/protocol";
import { connection } from "./connection.ts";
import { WindowChrome } from "./WindowChrome.tsx";
import { native, hasWindowChrome } from "./native.ts";
import { useWebPresence, WebNotifications } from "./notifications.ts";
import { webNotifications, webPush } from "./web-push.ts";
import { TerminalWaiting } from "./workspace/TerminalWaiting.tsx";
import { canUseWebQrScanner, webQrHttpsRequired } from "./web-qr-scanner.ts";
import { WebQrScannerDialog } from "./WebQrScannerDialog.tsx";
import { translator } from "./i18n.ts";
import { MobileList, type MobileListNavigation } from "./MobileListBack.tsx";
import { WorkspaceFrame, type LastWorkspaceTarget } from "./WorkspaceFrame.tsx";
import { pruneOrgKeysForHosts } from "./navigation/sidebar-organization.ts";
import { ReadingPanel } from "./reading/ReadingPanel.tsx";
import {
  DEFAULT_READING_VIEW_PREFERENCES,
  mergeReadingViewPreferences,
  readReadingViewPreferences,
  type ReadingViewPreferences,
} from "./reading/view-preferences.ts";
import { ReadingViewPreferencesProvider } from "./reading/view-preferences-context.tsx";
import {
  ErrorMessage,
  SettingsDialog,
  DEFAULT_SIDEBAR_WIDTH,
  type CloseSettings,
  type Preferences,
  type SettingsSection,
} from "./Settings.tsx";
import { scopeOf } from "./settings/SettingsNav.tsx";
import type { MobileWebUiPreselect } from "./settings/shared.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  CollapsibleChevron,
} from "./components/ui/collapsible.tsx";
import { Button } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import { normalizeTerminalAccessoryLayout } from "./terminal/terminal-accessory-layout.ts";
import { useSnippetSync } from "./snippets/use-snippets.ts";
import { useIsMobile } from "./hooks/use-mobile.ts";
import { useMobileWorkspaceSession } from "./hooks/use-mobile-workspace.ts";
import {
  OPEN_RADIX_LAYER_SELECTOR,
  useWebBack,
  WebBackDepth,
} from "./hooks/use-web-back.ts";
import { cn } from "cn";

const UI_FONT_MIN = 12;
const UI_FONT_MAX = 24;
const UI_FONT_DEFAULT = 16;

function clampUiFontSize(raw: number): number {
  if (!Number.isFinite(raw)) return UI_FONT_DEFAULT;
  return Math.min(UI_FONT_MAX, Math.max(UI_FONT_MIN, Math.round(raw)));
}

const defaultPreferences: Preferences = {
  notifyWaiting: true,
  notifyDone: true,
  notifyRepeatedOutput: false,
  backgroundConnection: false,
  notificationPrompted: false,
  closeToExit: false,
  receiveDevelopmentVersions: false,
  language: "system",
  theme: "system",
  fontSize: UI_FONT_DEFAULT,
  density: "standard",
  usageDisplay: "used",
  usageWindows: {},
  terminalFontSize: 14,
  terminalFontFamily: "",
  terminalRightClick: "menu",
  terminalLinkOpen: "click",
  showForgeStatus: true,
  doubleClickMaximize: true,
  middleClickPopout: false,
  popoutCloseBehavior: "return",
  readingView: DEFAULT_READING_VIEW_PREFERENCES,
  panelWidths: {},
  panelFullWidth: {},
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function entries<T>(value: unknown, keep: (item: unknown) => item is T) {
  return isObject(value)
    ? Object.fromEntries(Object.entries(value).filter(([, item]) => keep(item)))
    : {};
}

function readUsageWindows(
  value: unknown,
): Record<string, UsageWindowSelection> {
  if (!isObject(value)) return {};
  const result: Record<string, UsageWindowSelection> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!isObject(item)) continue;
    if (
      typeof item.minutes === "number" &&
      Number.isFinite(item.minutes) &&
      item.minutes > 0 &&
      (item.name === undefined || typeof item.name === "string")
    ) {
      result[key] = {
        minutes: item.minutes,
        ...(item.name ? { name: item.name } : {}),
      };
    }
  }
  return result;
}

// Saved settings are read leniently: a value of an unknown shape falls back to
// its default instead of reaching the screen.
function readPreferences(value: unknown): Preferences {
  if (!isObject(value)) return defaultPreferences;
  const isNumber = (item: unknown): item is number =>
    typeof item === "number" && Number.isFinite(item);
  const isBoolean = (item: unknown): item is boolean =>
    typeof item === "boolean";
  const stringArray = (item: unknown) =>
    Array.isArray(item) && item.every((entry) => typeof entry === "string")
      ? item
      : undefined;
  const target = value.lastWorkspaceTarget;
  const input = value.terminalInput;
  return {
    ...(Object.fromEntries(
      (
        [
          "notifyWaiting",
          "notifyDone",
          "notifyRepeatedOutput",
          "backgroundConnection",
          "notificationPrompted",
          "closeToExit",
          "receiveDevelopmentVersions",
        ] as const
      ).map((key) => [
        key,
        isBoolean(value[key]) ? value[key] : defaultPreferences[key],
      ]),
    ) as Pick<
      Preferences,
      | "notifyWaiting"
      | "notifyDone"
      | "notifyRepeatedOutput"
      | "backgroundConnection"
      | "notificationPrompted"
      | "closeToExit"
      | "receiveDevelopmentVersions"
    >),
    ...(typeof value.unifiedPushDistributor === "string" &&
    value.unifiedPushDistributor
      ? { unifiedPushDistributor: value.unifiedPushDistributor }
      : {}),
    ...(typeof value.externalEditor === "string" && value.externalEditor
      ? { externalEditor: value.externalEditor }
      : {}),
    language: ["system", "en", "ja"].includes(value.language as string)
      ? (value.language as Preferences["language"])
      : defaultPreferences.language,
    theme: ["system", "light", "dark"].includes(value.theme as string)
      ? (value.theme as Preferences["theme"])
      : defaultPreferences.theme,
    usageDisplay: value.usageDisplay === "remaining" ? "remaining" : "used",
    usageWindows: readUsageWindows(value.usageWindows),
    fontSize: isNumber(value.fontSize)
      ? clampUiFontSize(value.fontSize)
      : defaultPreferences.fontSize,
    density:
      value.density === "compact" || value.density === "comfortable"
        ? value.density
        : "standard",
    terminalFontFamily:
      typeof value.terminalFontFamily === "string"
        ? value.terminalFontFamily
        : defaultPreferences.terminalFontFamily,
    terminalFontSize: isNumber(value.terminalFontSize)
      ? value.terminalFontSize
      : defaultPreferences.terminalFontSize,
    terminalRightClick:
      value.terminalRightClick === "copyPaste" ? "copyPaste" : "menu",
    terminalLinkOpen:
      value.terminalLinkOpen === "ctrlClick" ? "ctrlClick" : "click",
    showForgeStatus: isBoolean(value.showForgeStatus)
      ? value.showForgeStatus
      : true,
    doubleClickMaximize: isBoolean(value.doubleClickMaximize)
      ? value.doubleClickMaximize
      : defaultPreferences.doubleClickMaximize,
    middleClickPopout: isBoolean(value.middleClickPopout)
      ? value.middleClickPopout
      : defaultPreferences.middleClickPopout,
    popoutCloseBehavior:
      value.popoutCloseBehavior === "close" ? "close" : "return",
    readingView: readReadingViewPreferences(value.readingView),
    hostOrder: value.hostOrder as string[] | undefined,
    snippetUsage: stringArray(value.snippetUsage),
    sidebarCollapsed: stringArray(value.sidebarCollapsed),
    sidebarPinned: stringArray(value.sidebarPinned),
    sidebarArchived: stringArray(value.sidebarArchived),
    sidebarWidth: isNumber(value.sidebarWidth)
      ? value.sidebarWidth
      : DEFAULT_SIDEBAR_WIDTH,
    panelWidths: entries(value.panelWidths, isNumber),
    panelFullWidth: entries(value.panelFullWidth, isBoolean),
    ...(isObject(target) &&
    ["hostKey", "workspacePath", "folderPath", "worktreePath"].every(
      (key) => typeof target[key] === "string",
    )
      ? { lastWorkspaceTarget: target as Preferences["lastWorkspaceTarget"] }
      : {}),
    ...(value.keyboard === undefined ? {} : { keyboard: value.keyboard }),
    ...(isObject(input) &&
    (isBoolean(input.desktopWidth) || isObject(input.terminals))
      ? {
          terminalInput: {
            desktopWidth: input.desktopWidth === true,
            terminals: input.terminals as NonNullable<
              Preferences["terminalInput"]
            >["terminals"],
          },
        }
      : {}),
  };
}

// Only the fields edited in this tab may overwrite a newer saved value.
// In particular, changing input mode and changing a draft are independent.
type PreferenceChange = { path: string[]; value: unknown };

function preferenceChanges(current: Preferences, change: Partial<Preferences>) {
  const result: PreferenceChange[] = [];
  const fields = (path: string[], before: unknown, after: unknown) => {
    if (before === after) return;
    const old = isObject(before) ? before : {};
    const next = isObject(after) ? after : {};
    for (const key of Object.keys({ ...old, ...next })) {
      if (old[key] !== next[key])
        result.push({ path: [...path, key], value: next[key] });
    }
  };
  for (const [key, value] of Object.entries(change)) {
    if (key === "terminalInput" && change.terminalInput) {
      const old = current.terminalInput;
      const next = change.terminalInput;
      if ((old?.desktopWidth ?? false) !== next.desktopWidth)
        result.push({ path: [key, "desktopWidth"], value: next.desktopWidth });
      for (const host of Object.keys({
        ...old?.terminals,
        ...next.terminals,
      })) {
        const previous = old?.terminals?.[host];
        const updated = next.terminals?.[host];
        if (previous === updated) continue;
        for (const id of Object.keys({ ...previous, ...updated })) {
          const path = [key, "terminals", host, id];
          if (!updated?.[id]) result.push({ path, value: undefined });
          else fields(path, previous?.[id], updated[id]);
        }
      }
    } else if (
      ["readingView", "panelWidths", "panelFullWidth", "usageWindows"].includes(
        key,
      )
    ) {
      fields([key], current[key as keyof Preferences], value);
    } else result.push({ path: [key], value });
  }
  return result;
}

function applyPreferences(base: Preferences, changes: PreferenceChange[]) {
  const result = { ...base };
  for (const { path, value } of changes) {
    let target: Record<string, unknown> = result;
    for (const key of path.slice(0, -1)) {
      const current = target[key];
      const copy = isObject(current) ? { ...current } : {};
      target[key] = copy;
      target = copy;
    }
    const key = path[path.length - 1];
    if (value === undefined) delete target[key];
    else target[key] = value;
  }
  return readPreferences(result);
}

export default function App() {
  const maintenanceClis = useRef<
    () => Record<string, Record<string, CliSummary>>
  >(() => ({}));
  const onMaintenanceClisReader = useCallback(
    (read: () => Record<string, Record<string, CliSummary>>) => {
      maintenanceClis.current = read;
    },
    [],
  );
  const readMaintenanceClis = useCallback(() => maintenanceClis.current(), []);
  return (
    <MaintenanceClisContext.Provider value={readMaintenanceClis}>
      <AppContent onMaintenanceClisReader={onMaintenanceClisReader} />
    </MaintenanceClisContext.Provider>
  );
}

function dismissOpenRadixLayer(isMobile: boolean): boolean {
  const layers = document.querySelectorAll(OPEN_RADIX_LAYER_SELECTOR);
  const top = layers[layers.length - 1];
  if (!top || (isMobile && top.matches('[data-iori-view="settings"]')))
    return false;
  // bubbles: false keeps window-level Escape handlers (such as workspace maximize)
  // from firing while still reaching Radix's capture listener on document.
  document.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: false,
      cancelable: true,
    }),
  );
  return true;
}

function AppContent({
  onMaintenanceClisReader,
}: {
  onMaintenanceClisReader: (
    read: () => Record<string, Record<string, CliSummary>>,
  ) => void;
}) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  useSnippetSync(state.connectedHosts);
  const uninstallFlows = useUninstallFlows();
  const [uninstallDetail, setUninstallDetail] = useState<UninstallFlow>();
  const notifiedUninstalls = useRef(
    new Map<string, { signature: string; phase: string }>(),
  );
  const [setupOpen, setSetupOpen] = useState(false);
  const [addHostChoiceOpen, setAddHostChoiceOpen] = useState(false);
  const [setupStarted, setSetupStarted] = useState(false);
  const openSetup = () => {
    setAddHostChoiceOpen(false);
    setSetupStarted(true);
    setSetupOpen(true);
  };
  const [invitationEntry, setInvitationEntry] = useState(false);
  const [input, setInput] = useState("");
  const [invite, setInvite] = useState<Invite>();
  const [nameDraft, setNameDraft] = useState<string>();
  const [updateRegistration, setUpdateRegistration] = useState(false);
  const [adding, setAdding] = useState(false);
  const [discardAddHost, setDiscardAddHost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inputError, setInputError] = useState<string>();
  useEffect(startHostMaintenance, []);
  useEffect(startUninstallFlows, []);
  const clientUpdate = useClientUpdate();
  const [mobileList, setMobileList] = useState<MobileListNavigation>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const notification = useSyncExternalStore(
    webNotifications.subscribe,
    webNotifications.target,
  );
  const setWebPresence = useWebPresence(
    native.isProductWeb && !!state.initial,
    settingsOpen || !!notification,
  );
  const [editorSettings, setEditorSettings] =
    useState<ExternalEditorSettingsTarget>();
  useEffect(() => {
    if (!settingsOpen) setEditorSettings(undefined);
  }, [settingsOpen]);
  const [settingsInitialDetail, setSettingsInitialDetail] = useState(false);
  const [selectedHostKey, setSelectedHostKey] = useState<string>();
  const [mobileWebUiPreselect, setMobileWebUiPreselect] =
    useState<MobileWebUiPreselect>();
  const [settingsRequest, setSettingsRequest] = useState(0);
  const [settingsRepository, setSettingsRepository] = useState<string>();
  const [terminalToOpen, setTerminalToOpen] = useState<{
    hostKey: string;
    terminalId: string;
    nonce: number;
  }>();
  const [clisRevision, setClisRevision] = useState(0);
  const [defaultShellChange, setDefaultShellChange] = useState<{
    hostKey: string;
    revision: number;
  }>();
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>("general");
  const [preferences, setPreferences] =
    useState<Preferences>(defaultPreferences);
  const savedPreferences = useRef(preferences);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const preferencesReady = useRef(false);
  const pendingPreferences = useRef(new Map<string, PreferenceChange>());
  const failedEditorChoice = useRef<PreferenceChange | undefined>(undefined);
  const rolledBack = useRef(false);
  const preferencesQueue = useRef<Promise<void>>(Promise.resolve());
  const attemptedSidebarCleanups = useRef(new Set<string>());
  const [preferencesError, setPreferencesError] = useState<"load" | "save">();
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const clientOs = state.initial?.clientOs;
  const registeredHosts = state.initial?.hosts;
  useEffect(() => {
    void externalEditorStore.initialize(clientOs);
    for (const host of registeredHosts ?? []) {
      if (host.publicKey !== state.localHostKey)
        void externalEditorStore.loadHostSshDestination(host.publicKey);
    }
  }, [clientOs, registeredHosts, state.localHostKey]);
  const editorHosts = useMemo(
    () =>
      new Map(
        (registeredHosts ?? []).map((host) => {
          const observed = state.observedHosts[host.publicKey];
          return [
            host.publicKey,
            {
              hostLabel: observed?.hostName ?? host.hostName,
              hostOs: observed?.os ?? host.os,
              installerSshDestination:
                host.sshDestination ?? observed?.sshDestination,
              isLocalHost:
                state.localHostKey !== undefined &&
                state.localHostKey === host.publicKey,
            },
          ];
        }),
      ),
    [registeredHosts, state.observedHosts, state.localHostKey],
  );
  const nativePreferencesLoaded = preferencesLoaded && !native.isProductWeb;
  useEffect(() => {
    if (nativePreferencesLoaded)
      return startUpdateChecks(preferences.receiveDevelopmentVersions ?? false);
  }, [nativePreferencesLoaded, preferences.receiveDevelopmentVersions]);
  const accessoryLayout = useMemo(
    () => normalizeTerminalAccessoryLayout(preferences.keyboard),
    [preferences.keyboard],
  );
  const terminalInput = preferences.terminalInput ?? {
    desktopWidth: false,
  };
  const [now, setNow] = useState(Date.now());
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const workspaceBackRef = useRef<() => boolean>(() => false);
  const nestedBackRef = useRef<(() => void) | undefined>(undefined);
  const settingsCloseRef = useRef<CloseSettings | undefined>(undefined);
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const inviteRef = useRef(invite);
  inviteRef.current = invite;
  const addingRef = useRef(adding);
  addingRef.current = adding;
  const stateRef = useRef(state);
  stateRef.current = state;
  const backHandlerRef = useRef<() => boolean>(() => false);
  const backToInvitation = () => {
    setInvite(undefined);
    setNameDraft(undefined);
    setUpdateRegistration(false);
    setInputError(undefined);
    connection.clearError();
  };
  const clearAddHost = () => {
    setAdding(false);
    setDiscardAddHost(false);
    setInput("");
    backToInvitation();
  };
  const requestCloseAddHost = () => {
    if (busy) return;
    if (input.trim() || invite) {
      setDiscardAddHost(true);
      return;
    }
    clearAddHost();
  };
  const languagePreference = preferences.language;
  const language =
    languagePreference === "system"
      ? (state.initial?.language ?? navigator.language)
      : languagePreference;
  const t = useMemo(() => translator(language), [language]);
  useEffect(() => {
    if (native.isProductWeb && preferencesLoaded)
      void webPush.setLanguage(
        language.toLowerCase().startsWith("ja") ? "ja" : "en",
      );
  }, [language, preferencesLoaded]);
  const notifyUninstall = (flow: UninstallFlow) => {
    const signature = JSON.stringify([flow.operationId, flow.phase]);
    if (notifiedUninstalls.current.get(flow.hostKey)?.signature === signature)
      return;
    notifiedUninstalls.current.set(flow.hostKey, {
      signature,
      phase: flow.phase.type,
    });
    showUninstallNotice(
      flow,
      t,
      (result) => {
        const live = uninstallFlow.getSnapshot()[result.hostKey];
        if (live) void uninstallFlow.open(result.hostKey);
        else setUninstallDetail(result);
      },
      (result) => {
        const live = uninstallFlow.getSnapshot()[result.hostKey];
        if (
          result.phase.type === "sshLost" &&
          live?.phase.type === "sshLost" &&
          live.operationId === result.operationId
        ) {
          const removal = connection.getSnapshot().removals[result.hostKey];
          if (removal)
            void connection
              .setRemoval(result.hostKey, {
                ...removal,
                sshLostNoticeDismissed: true,
              })
              .catch(() => {});
        }
        if (
          result.phase.type === "failed" &&
          live?.phase.type === "failed" &&
          live.operationId === result.operationId
        )
          uninstallFlow.dismiss(result.hostKey);
      },
    );
  };
  const uninstallActions: UninstallActions = {
    ...uninstallFlow,
    close: (key) => {
      const flow = uninstallFlow.getSnapshot()[key] ?? uninstallDetail;
      if (flow && ["done", "failed", "sshLost"].includes(flow.phase.type)) {
        if (
          flow.phase.type === "done" &&
          scopeOf(settingsSection) === "host" &&
          selectedHostKey === key
        )
          setSettingsOpen(false);
        uninstallFlow.dismiss(key);
      } else uninstallFlow.close(key);
      setUninstallDetail(undefined);
    },
    retry: async (key) => {
      setUninstallDetail(undefined);
      if (uninstallFlow.getSnapshot()[key]) await uninstallFlow.retry(key);
      else await uninstallFlow.open(key);
    },
  };
  useEffect(() => {
    for (const flow of uninstallFlows) {
      const phase = flow.phase;
      if (
        notifiedUninstalls.current.get(flow.hostKey)?.phase === "sshPrompt" &&
        (phase.type !== "sshPrompt" || !flow.closed)
      )
        notices.dismiss(flow.hostKey);
      if (
        !["done", "failed", "sshLost", "sshPrompt"].includes(phase.type) ||
        (phase.type === "sshPrompt" && !flow.closed)
      )
        notifiedUninstalls.current.delete(flow.hostKey);
      const normal =
        phase.type === "done" &&
        !["tokensRemaining", "filesRemaining"].includes(phase.outcome.type);
      if (
        normal ||
        (flow.closed &&
          ["done", "failed", "sshLost", "sshPrompt"].includes(phase.type) &&
          !(
            phase.type === "sshLost" &&
            state.removals[flow.hostKey]?.sshLostNoticeDismissed
          ))
      ) {
        notifyUninstall(flow);
        if (
          phase.type === "done" &&
          scopeOf(settingsSection) === "host" &&
          selectedHostKey === flow.hostKey
        )
          setSettingsOpen(false);
        if (normal) uninstallFlow.close(flow.hostKey);
      }
    }
  }, [uninstallFlows, t, state.removals, settingsSection, selectedHostKey]);
  const detailFlow = uninstallDetail
    ? (uninstallFlows.find(
        (flow) => flow.hostKey === uninstallDetail.hostKey,
      ) ?? uninstallDetail)
    : undefined;
  const standaloneUninstalls = uninstallFlows.filter(
    (flow) =>
      !flow.closed &&
      !(
        settingsOpen &&
        scopeOf(settingsSection) === "host" &&
        selectedHostKey === flow.hostKey &&
        state.initial?.hosts.some((host) => host.publicKey === flow.hostKey)
      ),
  );
  if (
    detailFlow &&
    !standaloneUninstalls.some((flow) => flow.hostKey === detailFlow.hostKey)
  )
    standaloneUninstalls.push(detailFlow);
  const resolvedTheme =
    preferences.theme === "system"
      ? systemDark
        ? "dark"
        : "light"
      : preferences.theme;

  const savePreferences = useCallback((changes: PreferenceChange[] = []) => {
    const pending = pendingPreferences.current;
    // An editor choice belongs to this request. Never retry it as part of a later edit.
    const editorChoice = changes.find(
      (change) => change.path[0] === "externalEditor",
    );
    for (const change of changes)
      if (change !== editorChoice)
        pending.set(JSON.stringify(change.path), change);
    if (!preferencesReady.current) return Promise.resolve(false);
    let saved = true;
    preferencesQueue.current = preferencesQueue.current.then(async () => {
      if (pending !== pendingPreferences.current) {
        saved = false;
        return;
      }
      if (!pending.size && !editorChoice) return;
      const batch = [...pending.values()];
      if (editorChoice) batch.push(editorChoice);
      const next = applyPreferences(savedPreferences.current, batch);
      try {
        await native.saveClientPreferences(
          native.isWebRuntime ? { changes: batch } : next,
        );
        if (pending !== pendingPreferences.current) return;
        savedPreferences.current = next;
        for (const change of batch) {
          const key = JSON.stringify(change.path);
          if (pending.get(key) === change) pending.delete(key);
        }
        if (!pending.size && rolledBack.current) {
          rolledBack.current = false;
          preferencesRef.current = next;
          setPreferences(next);
        }
        failedEditorChoice.current = undefined;
        setPreferencesError(undefined);
      } catch {
        if (pending !== pendingPreferences.current) return;
        saved = false;
        // Keep this choice only for an explicit retry of this failed save.
        failedEditorChoice.current = editorChoice;
        rolledBack.current = true;
        // Keep the edits for retry even when controls roll back. The current
        // draft must also remain available when its pane is reopened.
        const restored = {
          ...savedPreferences.current,
          terminalInput: preferencesRef.current.terminalInput,
        };
        preferencesRef.current = restored;
        setPreferences(restored);
        setPreferencesError("save");
      }
    });
    return preferencesQueue.current.then(() => saved);
  }, []);

  const changePreferences = useCallback(
    (change: Partial<Preferences>, automatic = false) => {
      if ("externalEditor" in change && !preferencesReady.current)
        return Promise.resolve(false);
      if (automatic) {
        const cleanup = JSON.stringify([
          preferencesRef.current.sidebarCollapsed,
          change.sidebarCollapsed,
          preferencesRef.current.sidebarPinned,
          change.sidebarPinned,
          preferencesRef.current.sidebarArchived,
          change.sidebarArchived,
          preferencesRef.current.snippetUsage,
          change.snippetUsage,
        ]);
        if (attemptedSidebarCleanups.current.has(cleanup)) return;
        attemptedSidebarCleanups.current.add(cleanup);
      } else if (
        change.sidebarCollapsed ||
        change.sidebarPinned ||
        change.sidebarArchived ||
        change.snippetUsage
      ) {
        attemptedSidebarCleanups.current.clear();
      }
      const normalizedChange =
        change.fontSize === undefined
          ? change
          : { ...change, fontSize: clampUiFontSize(change.fontSize) };
      const changes = preferenceChanges(
        preferencesRef.current,
        normalizedChange,
      );
      const next = { ...preferencesRef.current, ...normalizedChange };
      preferencesRef.current = next;
      setPreferences(next);
      return savePreferences(changes);
    },
    [savePreferences],
  );

  const saveDefault = useCallback(
    async (externalEditor: string) => {
      return (await changePreferences({ externalEditor })) === true;
    },
    [changePreferences],
  );
  const editorContext = useMemo(
    () => ({
      hosts: editorHosts,
      defaultEditorId: preferences.externalEditor,
      saveDefault,
    }),
    [editorHosts, preferences.externalEditor, saveDefault],
  );
  const changeReadingViewPreferences = useCallback(
    (patch: Partial<ReadingViewPreferences>) => {
      const current =
        preferencesRef.current.readingView ?? DEFAULT_READING_VIEW_PREFERENCES;
      const next = mergeReadingViewPreferences(current, patch);
      if (next !== current) changePreferences({ readingView: next });
    },
    [changePreferences],
  );

  // Removing the last Host also unmounts the sidebar, so discard its keys here.
  useEffect(() => {
    if (!preferencesLoaded || !state.initial) return;
    const hostKeys = state.initial.hosts.map(({ publicKey }) => publicKey);
    const nextChange: Partial<Preferences> = {};
    if (preferences.snippetUsage?.length) {
      const valid = hostKeys.filter(
        (key) => state.hostConnectionPhase[key] !== "revoked",
      );
      const snippetUsage = preferences.snippetUsage.filter((id) =>
        valid.some((key) => id.startsWith(`${key}:`)),
      );
      if (snippetUsage.length !== preferences.snippetUsage.length)
        nextChange.snippetUsage = snippetUsage;
    }
    if (preferences.sidebarCollapsed?.length) {
      const sidebarCollapsed = preferences.sidebarCollapsed.filter((id) =>
        hostKeys.some(
          (publicKey) =>
            id === `host:${publicKey}` ||
            id.startsWith(`repo:${publicKey}:`) ||
            id.startsWith(`worktree:${publicKey}:`),
        ),
      );
      if (sidebarCollapsed.length !== preferences.sidebarCollapsed.length)
        nextChange.sidebarCollapsed = sidebarCollapsed;
    }
    if (preferences.sidebarPinned?.length) {
      const sidebarPinned = pruneOrgKeysForHosts(
        preferences.sidebarPinned,
        hostKeys,
      );
      if (sidebarPinned.length !== preferences.sidebarPinned.length)
        nextChange.sidebarPinned = sidebarPinned;
    }
    if (preferences.sidebarArchived?.length) {
      const sidebarArchived = pruneOrgKeysForHosts(
        preferences.sidebarArchived,
        hostKeys,
      );
      if (sidebarArchived.length !== preferences.sidebarArchived.length)
        nextChange.sidebarArchived = sidebarArchived;
    }
    if (Object.keys(nextChange).length > 0) changePreferences(nextChange, true);
  }, [
    preferencesLoaded,
    state.initial,
    state.hostConnectionPhase,
    preferences.snippetUsage,
    preferences.sidebarCollapsed,
    preferences.sidebarPinned,
    preferences.sidebarArchived,
    changePreferences,
  ]);

  const changeTerminalFontSize = useCallback(
    (size: number, save: boolean) => {
      const next = { ...preferencesRef.current, terminalFontSize: size };
      preferencesRef.current = next;
      setPreferences(next);
      if (save)
        void savePreferences([{ path: ["terminalFontSize"], value: size }]);
    },
    [savePreferences],
  );

  const loadPreferences = useCallback(async () => {
    try {
      const stored = await native.loadClientPreferences<unknown>();
      if (preferencesReady.current) return;
      savedPreferences.current = readPreferences(stored);
      const pending = [...pendingPreferences.current.values()];
      const next = pending.length
        ? applyPreferences(savedPreferences.current, pending)
        : savedPreferences.current;
      preferencesRef.current = next;
      setPreferences(next);
      preferencesReady.current = true;
      setPreferencesError(undefined);
      if (pending.length) void savePreferences();
    } catch {
      setPreferencesError("load");
    } finally {
      // Terminals start with the defaults when the settings cannot be read.
      setPreferencesLoaded(true);
    }
  }, [savePreferences]);

  useEffect(() => {
    void connection.initialize();
    const visible = () =>
      connection.setForeground(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", visible);
    const focused = () => connection.setForeground(true);
    window.addEventListener("focus", focused);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", focused);
    };
  }, []);

  useEffect(() => {
    void loadPreferences();
  }, [loadPreferences]);

  const systemLanguage = state.initial?.language ?? navigator.language;
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const isMobile = useIsMobile();
  const mobileSession = useMobileWorkspaceSession(isMobile, state);
  const isMobileDevice =
    isMobile || (!native.isWebRuntime && Boolean(state.initial?.mobile));

  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolvedTheme === "dark");
    document.documentElement.lang = (preferences.language === "system"
      ? systemLanguage
      : preferences.language
    )
      .toLowerCase()
      .startsWith("ja")
      ? "ja"
      : "en";
    document.documentElement.style.fontSize = `${clampUiFontSize(preferences.fontSize)}px`;
    document.documentElement.dataset.ioriDensity =
      preferences.density ?? "standard";
  }, [
    resolvedTheme,
    preferences.language,
    preferences.fontSize,
    preferences.density,
    systemLanguage,
  ]);

  useEffect(() => {
    if (isMobileDevice) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const current = clampUiFontSize(preferencesRef.current.fontSize);
      let next: number | undefined;
      if (
        event.key === "+" ||
        event.key === "=" ||
        event.code === "NumpadAdd"
      ) {
        next = clampUiFontSize(current + 1);
      } else if (
        (!event.shiftKey && event.key === "-") ||
        event.code === "NumpadSubtract"
      ) {
        next = clampUiFontSize(current - 1);
      } else if (
        !event.shiftKey &&
        (event.key === "0" || event.code === "Numpad0")
      ) {
        next = UI_FONT_DEFAULT;
      }
      if (next === undefined) return;
      event.preventDefault();
      if (next !== current) {
        void changePreferences({ fontSize: next });
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isMobileDevice, changePreferences]);

  useEffect(() => {
    if (!state.disconnectedAt || state.connected || state.revoked) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state.disconnectedAt, state.connected, state.revoked]);

  const disconnectedSeconds = state.disconnectedAt
    ? Math.max(0, (now - state.disconnectedAt) / 1000)
    : 0;
  const disconnectedMinutes = Math.floor(disconnectedSeconds / 60);
  const staleNote =
    state.disconnectedAt !== undefined &&
    !state.connected &&
    !state.revoked &&
    disconnectedSeconds >= 60
      ? t(
          disconnectedMinutes === 1
            ? "Showing content from {n} minute ago"
            : "Showing content from {n} minutes ago",
        ).replace("{n}", String(disconnectedMinutes))
      : undefined;

  const setWorkspaceBack = useCallback((handler: () => boolean) => {
    workspaceBackRef.current = handler;
  }, []);
  const setNestedBack = useCallback((close?: () => void) => {
    nestedBackRef.current = close;
  }, []);
  const setSettingsClose = useCallback((close?: CloseSettings) => {
    settingsCloseRef.current = close;
  }, []);
  useEffect(
    () =>
      externalEditorStore.setOpenSettings((target) => {
        const show = () => {
          setSettingsRequest((value) => value + 1);
          setSelectedHostKey(
            target.section === "connection" ? target.hostKey : undefined,
          );
          setMobileWebUiPreselect(undefined);
          setSettingsRepository(undefined);
          setSettingsInitialDetail(true);
          setSettingsSection(target.section);
          setEditorSettings(target);
          setSettingsOpen(true);
        };
        // A popout can request a different section while a draft is open.
        if (settingsOpenRef.current && settingsCloseRef.current)
          settingsCloseRef.current(show);
        else show();
      }),
    [],
  );
  const notificationActions = useMemo(
    () => ({
      setTarget: setWebPresence,
      open(action: () => void, onCancel?: () => void) {
        if (
          native.isWebRuntime &&
          settingsOpenRef.current &&
          settingsCloseRef.current
        )
          settingsCloseRef.current(action, onCancel);
        else action();
      },
    }),
    [setWebPresence],
  );
  const mobileWeb = native.isWebRuntime && isMobile;
  useLayoutEffect(() => {
    if (!notification) return;
    if (
      state.hostConnectionPhase[notification.hostKey] === "revoked" ||
      (!state.initial && state.error)
    ) {
      webNotifications.cancel();
      return;
    }
    const cancel = (event: Event) => {
      // Radix renders the unsaved changes prompt above the loading surface.
      if (!webNotifications.pending() || webNotifications.confirming()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      webNotifications.cancel();
    };
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("keydown", cancel, true);
    if (!mobileWeb) window.addEventListener("popstate", cancel, true);
    return () => {
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("keydown", cancel, true);
      window.removeEventListener("popstate", cancel, true);
    };
  }, [
    notification,
    state.hostConnectionPhase,
    state.initial,
    state.error,
    mobileWeb,
  ]);
  const webDepth = useWebBack(
    isMobile,
    Boolean(mobileSession.pending),
    Boolean(invite && !state.host),
    backHandlerRef,
  );
  backHandlerRef.current = () => {
    if (webNotifications.pending() && !webNotifications.confirming()) {
      webNotifications.cancel();
      return true;
    }
    if (dismissOpenRadixLayer(isMobile)) return true;
    if (nestedBackRef.current) {
      nestedBackRef.current();
      return true;
    }
    if (discardAddHost) {
      setDiscardAddHost(false);
      return true;
    }
    if (settingsOpenRef.current) {
      settingsCloseRef.current?.();
      return true;
    }
    if (addingRef.current && stateRef.current.host) {
      requestCloseAddHost();
      return true;
    }
    if (inviteRef.current) {
      if (!busy) backToInvitation();
      return true;
    }
    if (mobileWeb && mobileSession.pending) mobileSession.clear();
    return workspaceBackRef.current();
  };
  useEffect(() => {
    // On mobile Web, Alt+Left already navigates the browser history.
    if (mobileWeb) return;
    let active = true;
    let dispose: (() => void) | undefined;
    void native
      .onBack(() => backHandlerRef.current())
      .then((stop) => {
        if (active) dispose = stop;
        else stop();
      })
      .catch(() => undefined);
    return () => {
      active = false;
      dispose?.();
    };
  }, [mobileWeb]);

  const confirmInvite = async (invitation: Invite) => {
    setInputError(undefined);
    connection.clearError();
    if (native.isProductWeb) {
      setBusy(true);
      try {
        await connection.refreshHosts();
      } catch {
        setInputError("Could not load the list of Hosts. Try again.");
        return;
      } finally {
        setBusy(false);
      }
    }
    setInvite(invitation);
    setNameDraft(undefined);
    setUpdateRegistration(false);
  };
  const parse = (value: string) => {
    try {
      void confirmInvite(inviteFromText(value));
    } catch {
      setInputError("Check the invitation and paste it again.");
    }
  };

  const scanNative = async () => {
    setBusy(true);
    setInputError(undefined);
    try {
      const value = await native.scan();
      setInput(value);
      parse(value);
    } catch (error) {
      if (!String(error).includes("QR scanning was cancelled"))
        setInputError(
          "Could not read the QR code. Paste the invitation instead.",
        );
    } finally {
      setBusy(false);
    }
  };

  const retryPreferences = () => {
    if (preferencesError === "save") {
      const editor = failedEditorChoice.current;
      void savePreferences(editor ? [editor] : []);
      return;
    }
    void loadPreferences();
  };

  const unifiedPush = useUnifiedPush(
    nativePreferencesLoaded,
    state,
    preferences,
    changePreferences,
    language,
  );
  const [notificationDialog, setNotificationDialog] = useState(false);
  const [notificationError, setNotificationError] = useState(false);
  const [notificationPermissionGranted, setNotificationPermissionGranted] =
    useState(false);
  const notificationPermissionRevision = useRef(0);
  const mobileNotifications = !native.isProductWeb && state.initial?.mobile;
  const refreshNotificationPermission = useCallback(() => {
    if (!mobileNotifications) return;
    const revision = ++notificationPermissionRevision.current;
    void native
      .notificationPermission()
      .then((permission) => {
        if (revision === notificationPermissionRevision.current)
          setNotificationPermissionGranted(permission === "granted");
      })
      .catch(() => {
        if (revision === notificationPermissionRevision.current)
          setNotificationPermissionGranted(false);
      });
  }, [mobileNotifications]);
  useEffect(() => {
    if (!mobileNotifications) return;
    refreshNotificationPermission();
    let active = true;
    let stop: (() => void) | undefined;
    void native
      .onForeground((foreground) => {
        if (foreground) refreshNotificationPermission();
      })
      .then((unlisten) => {
        if (active) stop = unlisten;
        else unlisten();
      })
      .catch(() => {});
    return () => {
      active = false;
      stop?.();
    };
  }, [mobileNotifications, refreshNotificationPermission]);
  useEffect(() => {
    if (settingsOpen && settingsSection === "notifications")
      refreshNotificationPermission();
  }, [settingsOpen, settingsSection, refreshNotificationPermission]);
  const requestNotificationPermission = async () => {
    if (native.isProductWeb) return;
    try {
      const permission = await native.notificationPermission();
      setNotificationPermissionGranted(permission === "granted");
      if (permission === "granted") return;
      if (mobileNotifications) setNotificationDialog(true);
      else await native.requestNotificationPermission();
    } catch {
      setNotificationError(true);
    }
  };
  useEffect(() => {
    if (
      preferencesLoaded &&
      mobileNotifications &&
      state.connected &&
      !settingsOpen &&
      !adding &&
      !preferences.notificationPrompted &&
      (preferences.notifyWaiting ||
        preferences.notifyDone ||
        preferences.notifyRepeatedOutput)
    )
      void native
        .notificationPermission()
        .then((permission) => {
          if (permission === "granted")
            changePreferences({ notificationPrompted: true });
          else setNotificationDialog(true);
        })
        .catch(() => setNotificationError(true));
  }, [
    preferencesLoaded,
    mobileNotifications,
    state.connected,
    settingsOpen,
    adding,
    preferences.notificationPrompted,
    preferences.notifyWaiting,
    preferences.notifyDone,
    preferences.notifyRepeatedOutput,
  ]);
  useEffect(() => {
    if (!nativePreferencesLoaded || !state.initial) return;
    if (!state.initial.mobile) {
      connection.setBackgroundConnection(true);
      return;
    }
    let active = true;
    void native
      .notificationPermission()
      .then((permission) => {
        if (!active) return;
        const enabled =
          closedAppMode(preferences) === "background" &&
          permission === "granted";
        connection.setBackgroundConnection(enabled);
        return native.backgroundConnection(
          enabled,
          t("Connected in the background"),
          t("iori receives notifications from connected Hosts."),
        );
      })
      .catch(() => {
        if (active) setNotificationError(true);
      });
    return () => {
      active = false;
    };
  }, [
    nativePreferencesLoaded,
    preferences.backgroundConnection,
    preferences.unifiedPushDistributor,
    state.initial?.mobile,
    t,
  ]);
  useEffect(() => {
    if (nativePreferencesLoaded)
      void native.clientOptions(preferences.closeToExit, t("Open"), t("Exit"));
  }, [nativePreferencesLoaded, preferences.closeToExit, t]);
  const allowNotifications = async (background: boolean) => {
    try {
      const permission = await native.requestNotificationPermission();
      setNotificationPermissionGranted(permission === "granted");
      if (background)
        unifiedPush.choose(permission === "granted" ? "background" : "none");
      changePreferences({
        notificationPrompted: true,
        ...(!background ? { backgroundConnection: false } : {}),
      });
      setNotificationDialog(false);
      setNotificationError(false);
    } catch {
      setNotificationError(true);
    }
  };

  const onSettings = (
    section?: SettingsSection,
    hostKey?: string,
    path?: string,
    preselect?: MobileWebUiPreselect,
  ) => {
    const show = () => {
      setSettingsRequest((value) => value + 1);
      setEditorSettings(undefined);
      setSelectedHostKey(hostKey);
      setSettingsRepository(path);
      setMobileWebUiPreselect(preselect);
      setSettingsInitialDetail(section !== undefined);
      setSettingsSection(
        section ?? (native.isProductWeb ? "display" : "general"),
      );
      setSettingsOpen(true);
    };
    if (settingsOpenRef.current && settingsCloseRef.current)
      settingsCloseRef.current(show);
    else show();
  };
  const saveLastWorkspaceTarget = useCallback(
    (lastWorkspaceTarget: LastWorkspaceTarget) => {
      changePreferences({ lastWorkspaceTarget });
    },
    [changePreferences],
  );
  const setUsageWindow = useCallback(
    (cliId: string, selected?: UsageWindowSelection) => {
      const next = { ...preferencesRef.current.usageWindows };
      if (selected === undefined) delete next[cliId];
      else next[cliId] = selected;
      changePreferences({ usageWindows: next });
    },
    [changePreferences],
  );
  const usagePreferences = useMemo(
    () => ({
      display: preferences.usageDisplay ?? "used",
      windows: preferences.usageWindows ?? {},
      setWindow: setUsageWindow,
    }),
    [preferences.usageDisplay, preferences.usageWindows, setUsageWindow],
  );
  const onlyHostRevoked = state.revoked && state.initial?.hosts.length === 1;
  const firstRun = !state.host || (onlyHostRevoked && adding);
  const canSetupHost = state.initial?.canSetupHost === true;
  const showingInvitationInput = !invite && (!canSetupHost || invitationEntry);
  const registerNewHost = () => {
    setSettingsOpen(false);
    setInput("");
    backToInvitation();
    if (canSetupHost) setAddHostChoiceOpen(true);
    else setAdding(true);
  };
  const canScanQr = native.isWebRuntime
    ? canUseWebQrScanner()
    : state.initial?.canScanQr;
  const scanButton = (
    <Button
      type="button"
      variant="outline"
      disabled={busy}
      data-iori-action="scan-qr"
      onClick={native.isWebRuntime ? undefined : scanNative}
    >
      {t("Scan QR code")}
    </Button>
  );
  const qrScanner =
    canScanQr &&
    (native.isWebRuntime ? (
      <WebQrScannerDialog
        t={t}
        onInvite={(value, invitation) => {
          setInput(value);
          void confirmInvite(invitation);
        }}
      >
        {scanButton}
      </WebQrScannerDialog>
    ) : (
      scanButton
    ));
  const invitationField = (
    <>
      <label className="m-0 grid gap-2 text-sm font-medium text-foreground mobile:short-landscape:gap-1">
        <span>
          {t(native.isProductWeb ? "Host invitation code" : "Invitation")}
        </span>
        <Textarea
          className="min-h-20.5 resize-y font-mono text-xs [font-variant-ligatures:none] mobile:short-landscape:field-sizing-fixed"
          data-iori-field="invitation"
          required
          rows={4}
          autoCapitalize="none"
          spellCheck={false}
          value={input}
          readOnly={busy}
          onChange={(event) => {
            setInput(event.target.value);
            setInputError(undefined);
          }}
        />
      </label>
      {native.isWebRuntime && !window.isSecureContext && (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {t(webQrHttpsRequired)}
        </p>
      )}
      <ErrorMessage message={inputError ? t(inputError) : undefined} />
      <ErrorMessage message={state.error ? t(state.error) : undefined} />
    </>
  );
  const existingHost = invite && connection.registeredHost(invite);
  const selected =
    existingHost && existingHost.publicKey === state.host?.publicKey;
  const registrationView = existingHost
    ? "already-registered-host"
    : invite
      ? "confirm-registration"
      : "first-run";
  const registrationTitle = t(
    existingHost
      ? "This Host is already registered"
      : invite
        ? "Confirm registration"
        : "Connect to a Host",
  );
  const registrationDescription = existingHost ? (
    t(
      native.isProductWeb
        ? "This iori-web server is already registered with this Host and shared by all browsers. To use iori from another browser, invite it from Settings → Browsers. Continue only if you want to update the Host address or device name."
        : "This device is already registered with this Host. You don't need to register again unless its address or this device's name changed.",
    )
  ) : invite ? null : (
    <>
      {t(
        "Run iori-host invite on the Host or choose Settings → Host → the target Host → Devices → Invite a new device on a registered device.",
      )}{" "}
      {t(
        canScanQr
          ? "Scan the QR code or paste the invitation code."
          : "Paste the invitation code below.",
      )}
      {native.isProductWeb && (
        <span className="block">
          {t(
            "You can also choose Mobile and WebUI → Add this Host in the PC app.",
          )}
        </span>
      )}
    </>
  );
  // A newly shared Host's device list can arrive after the invitation.
  // Use its name until the user edits it, never a guessed replacement.
  const name =
    nameDraft ??
    (existingHost
      ? connection.registeredDeviceName(existingHost.publicKey)
      : state.initial?.deviceName) ??
    "";
  const registrationNameField = invite && (
    <div className="m-0 grid gap-2 text-sm font-medium text-foreground">
      <label htmlFor="registration-device-name">
        {t(native.isProductWeb ? "iori-web device name" : "This device’s name")}
      </label>
      <Input
        id="registration-device-name"
        className="h-9"
        data-iori-field="device-name"
        aria-describedby={
          native.isProductWeb ? "web-device-name-help" : undefined
        }
        required
        value={name}
        readOnly={busy}
        onChange={(event) => {
          setNameDraft(event.target.value);
          if (state.error) connection.clearError();
        }}
      />
      {native.isProductWeb && (
        <p
          id="web-device-name-help"
          className="m-0 text-xs leading-relaxed font-normal text-muted-foreground"
        >
          {t(
            "Name for this iori-web shown in the Host’s device list. Shared across all registered browsers.",
          )}
        </p>
      )}
    </div>
  );

  const RegistrationBody = firstRun ? Fragment : DialogBody;
  const RegistrationActions = firstRun ? "div" : DialogFooter;
  const registrationHelp = !firstRun && registrationDescription && (
    <DialogDescription>{registrationDescription}</DialogDescription>
  );
  const cancelRegistration = adding && state.host && !existingHost && (
    <Button
      type="button"
      variant={firstRun ? "ghost" : "outline"}
      className={firstRun ? undefined : "mr-auto"}
      disabled={busy}
      data-iori-action="cancel-add-host"
      onClick={firstRun ? clearAddHost : requestCloseAddHost}
    >
      {t("Cancel")}
    </Button>
  );
  const registrationForm = (
    <form
      className={cn(
        firstRun ? "grid min-w-0 gap-3.5" : "contents",
        !invite && "mobile:short-landscape:gap-2",
        firstRun &&
          !invite &&
          "border-t border-border pt-4 mobile:short-landscape:pt-2",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        if (!invite) {
          parse(input);
          return;
        }
        if (existingHost && !updateRegistration) return;
        setBusy(true);
        void connection
          .pair(invite, name)
          .then((ok) => {
            if (ok) {
              clearAddHost();
              if (firstRun) setSettingsOpen(false);
            }
          })
          .finally(() => setBusy(false));
      }}
    >
      {!invite ? (
        <>
          <RegistrationBody>
            {registrationHelp}
            {invitationField}
          </RegistrationBody>
          <RegistrationActions className="mt-1.5 flex flex-row flex-wrap items-center gap-2 mobile:short-landscape:mt-0">
            {!firstRun && cancelRegistration}
            {qrScanner}
            {canSetupHost && (
              <Button
                type="button"
                variant="outline"
                data-iori-action="back"
                disabled={busy}
                onClick={() => {
                  if (firstRun) setInvitationEntry(false);
                  else {
                    setAdding(false);
                    setAddHostChoiceOpen(true);
                  }
                  backToInvitation();
                }}
              >
                {t("Back")}
              </Button>
            )}
            <Button
              pending={busy && native.isProductWeb}
              disabled={busy}
              data-iori-action="continue"
            >
              {t("Continue")}
            </Button>
            {firstRun && cancelRegistration}
          </RegistrationActions>
        </>
      ) : (
        <>
          <RegistrationBody>
            {registrationHelp}
            <dl className="m-0 grid gap-3 divide-y divide-border-subtle border-y border-border py-3 text-sm">
              <div className="grid grid-cols-[6.25rem_minmax(0,1fr)] gap-3">
                <dt className="text-muted-foreground">{t("Host")}</dt>
                <dd
                  className="m-0 min-w-0 font-mono text-xs text-foreground [font-variant-ligatures:none] wrap-anywhere"
                  data-iori-value="host-name"
                >
                  {invite.hostName}
                </dd>
              </div>
              <div className="grid grid-cols-[6.25rem_minmax(0,1fr)] gap-3 pt-3">
                <dt className="text-muted-foreground">{t("Address")}</dt>
                <dd className="m-0 min-w-0 font-mono text-xs text-foreground [font-variant-ligatures:none] wrap-anywhere">
                  {invite.addresses.map((address) => (
                    <span className="block" key={address}>
                      {address}
                    </span>
                  ))}
                </dd>
              </div>
            </dl>
            <Collapsible
              open={!existingHost || updateRegistration}
              onOpenChange={(next) => {
                connection.clearError();
                setUpdateRegistration(next);
              }}
              className="grid gap-4"
            >
              {existingHost && (
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto min-h-8 max-w-full justify-self-start whitespace-normal"
                    disabled={busy}
                    data-iori-action="toggle-update-registration"
                  >
                    <CollapsibleChevron />
                    {t("Update address or device name")}
                  </Button>
                </CollapsibleTrigger>
              )}
              <CollapsibleContent inert={!!existingHost && !updateRegistration}>
                <div className={firstRun ? "grid gap-3.5" : "grid gap-4"}>
                  {registrationNameField}
                  <ErrorMessage
                    message={state.error ? t(state.error) : undefined}
                  />
                  {existingHost && (
                    <Button
                      type="submit"
                      variant="outline"
                      className="justify-self-start"
                      data-iori-action="update-registration"
                      pending={busy}
                    >
                      {t("Update registration")}
                    </Button>
                  )}
                </div>
              </CollapsibleContent>
            </Collapsible>
          </RegistrationBody>
          <RegistrationActions className="mt-1.5 flex flex-row flex-wrap items-center gap-2">
            {!firstRun && cancelRegistration}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              data-iori-action="back"
              onClick={backToInvitation}
            >
              {t("Back")}
            </Button>
            {firstRun && cancelRegistration}
            {existingHost ? (
              <Button
                type="button"
                disabled={busy}
                data-iori-action="open-existing-host"
                onClick={() => {
                  if (!selected)
                    void connection.selectHost(existingHost.publicKey);
                  clearAddHost();
                }}
              >
                {t(selected ? "Close" : "Open this Host")}
              </Button>
            ) : (
              <Button pending={busy} data-iori-action="register">
                {t("Register")}
              </Button>
            )}
          </RegistrationActions>
        </>
      )}
    </form>
  );

  const content = (
    <div
      inert={!!notification}
      className={cn(
        "w-full overflow-hidden bg-background text-foreground",
        notification && "invisible",
        native.isProductWeb
          ? "relative h-full min-h-0"
          : native.isWebRuntime
            ? "iori-web-viewport fixed"
            : "relative h-dvh",
        hasWindowChrome && "has-window-chrome",
      )}
    >
      <WindowChrome t={t} />
      <NoticeStack t={t} />
      {standaloneUninstalls.map((flow) => (
        <HostUninstallDialog
          key={flow.hostKey}
          flow={flow}
          actions={uninstallActions}
          connected={state.connectedHosts.includes(flow.hostKey)}
          t={t}
          onClose={() => setUninstallDetail(undefined)}
          onOpenTerminal={(hostKey, terminalId) => {
            setSettingsOpen(false);
            setTerminalToOpen({ hostKey, terminalId, nonce: Date.now() });
          }}
        />
      ))}
      {!state.initial ? (
        <ClientInitialization
          error={state.error}
          t={t}
          onRetry={connection.initialize}
          onReset={async () => {
            preferencesReady.current = false;
            pendingPreferences.current = new Map();
            failedEditorChoice.current = undefined;
            rolledBack.current = false;
            savedPreferences.current = defaultPreferences;
            preferencesRef.current = defaultPreferences;
            setPreferences(defaultPreferences);
            await connection.initialize();
            await loadPreferences();
          }}
        />
      ) : firstRun ? (
        <main
          className={cn(
            "onboarding-screen grid h-full w-full place-items-center overflow-auto p-6 max-[700px]:items-start max-[700px]:p-4.5 in-[.has-window-chrome]:pt-(--window-caption-height)",
            showingInvitationInput && "mobile:short-landscape:py-2",
          )}
        >
          <section
            className={cn(
              "grid w-full max-w-130 gap-4 py-6 max-[700px]:my-auto max-[700px]:py-4",
              showingInvitationInput &&
                "mobile:short-landscape:gap-2 mobile:short-landscape:py-0",
            )}
            data-iori-view={registrationView}
          >
            <span className="w-fit font-heading text-lg font-semibold tracking-tight text-foreground">
              iori
            </span>
            <h1 className="m-0 font-heading text-xl font-semibold text-foreground">
              {registrationTitle}
            </h1>
            {canSetupHost && !invitationEntry && !invite ? (
              <HostSetupChoices
                t={t}
                onLocal={openSetup}
                onInvitation={() => setInvitationEntry(true)}
              />
            ) : (
              <>
                {registrationDescription && (
                  <p className="m-0 text-sm leading-relaxed text-muted-foreground wrap-anywhere">
                    {registrationDescription}
                  </p>
                )}
                {registrationForm}
              </>
            )}
          </section>
        </main>
      ) : onlyHostRevoked ? (
        <main
          className="onboarding-screen grid h-full w-full place-items-center overflow-auto p-6 max-[700px]:items-start max-[700px]:p-4.5 in-[.has-window-chrome]:pt-(--window-caption-height)"
          data-iori-view="revoked"
        >
          <section className="grid w-full max-w-130 gap-4 py-6 max-[700px]:my-auto max-[700px]:py-4">
            <span className="w-fit font-heading text-lg font-semibold tracking-tight text-foreground">
              iori
            </span>
            <h1 className="m-0 font-heading text-xl font-semibold text-foreground wrap-anywhere">
              {t(
                native.isProductWeb
                  ? "This iori-web server’s registration with {host} was revoked."
                  : "This device’s registration with {host} was revoked.",
              ).replace("{host}", () => state.host!.hostName)}
            </h1>
            <p className="m-0 text-sm leading-relaxed text-muted-foreground wrap-anywhere">
              {t("Get a new invitation and register again.")}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                data-iori-action="register-again"
                onClick={() => {
                  backToInvitation();
                  setAdding(true);
                }}
              >
                {t("Register again")}
              </Button>
            </div>
          </section>
        </main>
      ) : (
        <WorkspaceFrame
          mobileSession={mobileSession}
          settingsOpen={settingsOpen}
          onMobileListChange={setMobileList}
          onRegisterNewHost={registerNewHost}
          onRegisterAgain={() => {
            setInput("");
            backToInvitation();
            setAdding(true);
          }}
          onMaintenanceClisReader={onMaintenanceClisReader}
          colorScheme={resolvedTheme}
          onOpenBrowserPreviewSettings={(hostKey) => {
            onSettings("browserPreview", hostKey);
          }}
          onOpenIntegrations={(hostKey) => {
            onSettings("integrations", hostKey);
          }}
          onOpenWorkspaceSettings={(
            hostKey,
            workspacePath,
            section = "git",
          ) => {
            onSettings(section, hostKey, workspacePath);
          }}
          terminalToOpen={terminalToOpen}
          state={state}
          t={t}
          showConnection={!adding}
          disconnectedSeconds={disconnectedSeconds}
          staleNote={staleNote}
          onSettings={(hostKey, repositoryPath, section) => {
            if (hostKey && repositoryPath) {
              onSettings(section ?? "commands", hostKey, repositoryPath);
            } else if (hostKey) {
              onSettings(
                hostNeedsUpdate(state.observedHosts[hostKey])
                  ? "version"
                  : "connection",
                hostKey,
              );
            } else onSettings();
          }}
          language={language}
          theme={preferences.theme}
          uiFontSize={clampUiFontSize(preferences.fontSize)}
          density={preferences.density ?? "standard"}
          onClisChanged={() => setClisRevision((value) => value + 1)}
          clisRevision={clisRevision}
          onBackHandler={setWorkspaceBack}
          renderPanel={(props) => (
            <ReadingPanel
              {...props}
              locale={language}
              onOpenIntegrations={(hostKey) => {
                onSettings("integrations", hostKey);
              }}
              onOpenWorkspaceSettings={(hostKey, workspacePath) => {
                onSettings("git", hostKey, workspacePath);
              }}
            />
          )}
          notificationPreferences={
            nativePreferencesLoaded ? preferences : undefined
          }
          showForgeStatus={preferences.showForgeStatus !== false}
          doubleClickMaximize={preferences.doubleClickMaximize}
          middleClickPopout={preferences.middleClickPopout}
          popoutCloseBehavior={preferences.popoutCloseBehavior}
          readingViewPreferences={preferences.readingView}
          onReadingViewPreferencesChange={changeReadingViewPreferences}
          panelWidths={preferences.panelWidths}
          panelFullWidth={preferences.panelFullWidth}
          onPanelWidthsChange={(panelWidths) =>
            changePreferences({ panelWidths })
          }
          onPanelFullWidthChange={(panelFullWidth) =>
            changePreferences({ panelFullWidth })
          }
          snippetUsage={preferences.snippetUsage}
          onSnippetUsageChange={(snippetUsage) =>
            changePreferences({ snippetUsage })
          }
          onOpenKeyboardSettings={() => onSettings("keyboard")}
          hostOrder={preferences.hostOrder}
          onReorderHosts={(hostOrder) => changePreferences({ hostOrder })}
          sidebarWidth={preferences.sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH}
          onSidebarWidthChange={(sidebarWidth) =>
            changePreferences({ sidebarWidth })
          }
          sidebarCollapsed={preferences.sidebarCollapsed}
          onSidebarCollapsedChange={(sidebarCollapsed, automatic) =>
            changePreferences({ sidebarCollapsed }, automatic)
          }
          sidebarPinned={preferences.sidebarPinned}
          onSidebarPinnedChange={(sidebarPinned, automatic) =>
            changePreferences({ sidebarPinned }, automatic)
          }
          sidebarArchived={preferences.sidebarArchived}
          onSidebarArchivedChange={(sidebarArchived, automatic) =>
            changePreferences({ sidebarArchived }, automatic)
          }
          lastWorkspaceTarget={preferences.lastWorkspaceTarget}
          onLastWorkspaceTargetChange={saveLastWorkspaceTarget}
          terminalFontSize={preferences.terminalFontSize}
          terminalFontFamily={preferences.terminalFontFamily}
          onTerminalFontSize={changeTerminalFontSize}
          terminalRightClick={preferences.terminalRightClick}
          terminalLinkOpen={preferences.terminalLinkOpen}
          accessoryLayout={accessoryLayout}
          defaultShellChange={defaultShellChange}
          inputPreferences={preferencesLoaded ? terminalInput : undefined}
          onInputPreferences={(update) => {
            const current = preferencesRef.current.terminalInput ?? {
              desktopWidth: false,
            };
            const next = update(current);
            if (next !== current) changePreferences({ terminalInput: next });
          }}
        />
      )}
      {state.host && adding && !onlyHostRevoked && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) requestCloseAddHost();
          }}
        >
          <DialogContent
            frame="work"
            {...(!registrationDescription && { "aria-describedby": undefined })}
            data-iori-view={registrationView}
            showCloseButton={false}
          >
            <DialogHeader>
              <DialogTitle>{registrationTitle}</DialogTitle>
            </DialogHeader>
            {registrationForm}
          </DialogContent>
        </Dialog>
      )}
      <Dialog open={discardAddHost} onOpenChange={setDiscardAddHost}>
        <DialogContent
          className="w-[min(32.5rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] sm:max-w-130"
          data-iori-view="discard-add-host-confirmation"
        >
          <DialogHeader>
            <DialogTitle>{t("Discard invitation input?")}</DialogTitle>
            <DialogDescription>
              {t("Your invitation input will be cleared.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              autoFocus
              data-iori-action="keep-add-host"
              onClick={() => setDiscardAddHost(false)}
            >
              {t("Keep editing")}
            </Button>
            <Button
              variant="destructive"
              data-iori-action="discard-add-host"
              onClick={clearAddHost}
            >
              {t("Discard")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {(!state.host || onlyHostRevoked) && (
        <Button
          className="app-settings-trigger absolute top-3 right-3 z-(--z-popover) border border-border bg-card in-[.has-window-chrome]:top-[calc(var(--window-caption-height)+0.75rem)]"
          variant="ghost"
          size="icon"
          data-iori-action="settings-open"
          aria-label={t("Settings")}
          title={t("Settings")}
          onClick={() => onSettings()}
        >
          <span className="relative inline-flex">
            <SettingsIcon aria-hidden="true" />
            <UpdateMark
              corner
              t={t}
              available={
                Boolean(clientUpdate.available) ||
                Object.values(state.observedHosts).some(hostNeedsUpdate)
              }
            />
          </span>
        </Button>
      )}
      <Dialog
        open={notificationDialog}
        onOpenChange={(open) => {
          if (!open) changePreferences({ notificationPrompted: true });
          setNotificationDialog(open);
        }}
      >
        <DialogContent data-iori-view="notification-permission">
          <DialogHeader>
            <DialogTitle>{t("Receive notifications")}</DialogTitle>
            <DialogDescription>
              {t(
                "To receive notifications while the app is in the background, keep the connection active. This shows one persistent notification and uses battery.",
              )}
            </DialogDescription>
          </DialogHeader>
          {/* The main action comes last: right on a PC, first on a phone. */}
          <DialogFooter>
            <Button
              variant="outline"
              data-iori-action="notifications-allow-foreground"
              onClick={() => void allowNotifications(false)}
            >
              {t("Allow only while using the app")}
            </Button>
            <Button
              data-iori-action="notifications-allow-background"
              onClick={() => void allowNotifications(true)}
            >
              {t("Allow and keep connected")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={addHostChoiceOpen} onOpenChange={setAddHostChoiceOpen}>
        <DialogContent
          className="w-[min(32.5rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] sm:max-w-130"
          data-iori-view="host-choices"
        >
          <DialogHeader>
            <DialogTitle>{t("Add iori Host")}</DialogTitle>
          </DialogHeader>
          <HostSetupChoices
            t={t}
            onLocal={openSetup}
            onInvitation={() => {
              setAddHostChoiceOpen(false);
              setAdding(true);
              setInvitationEntry(true);
            }}
          />
        </DialogContent>
      </Dialog>
      {setupStarted && state.initial && (
        <HostSetupDialog
          open={setupOpen}
          onOpenMobileWebUi={(target) =>
            onSettings("mobileWebUi", target.hostPublicKey, undefined, target)
          }
          deviceName={state.initial.deviceName}
          t={t}
          onClose={(background = false) => {
            setSetupOpen(false);
            if (!background) setSetupStarted(false);
          }}
          onCompleted={() => {
            setSetupOpen(false);
            setSetupStarted(false);
          }}
          onInvitation={() => {
            setSetupOpen(false);
            setSetupStarted(false);
            setSettingsOpen(false);
            setAdding(true);
            setInvitationEntry(true);
          }}
          onOpenWindowsSettings={
            navigator.userAgent.includes("Windows")
              ? () => void native.openWindowsOptionalFeatures()
              : undefined
          }
        />
      )}
      <ConnectedHostUpdates
        t={t}
        onOpenTerminal={(hostKey, terminalId) => {
          const show = () =>
            setTerminalToOpen({ hostKey, terminalId, nonce: Date.now() });
          if (settingsOpenRef.current && settingsCloseRef.current)
            settingsCloseRef.current(show);
          else show();
        }}
      />
      <ExternalEditorDialog t={t} onDefaultEditorChange={saveDefault} />
      <SettingsDialog
        key={settingsRequest}
        selectedHostKey={selectedHostKey}
        onHostChange={setSelectedHostKey}
        mobileWebUiPreselect={mobileWebUiPreselect}
        editorSettings={editorSettings}
        uninstallActions={uninstallActions}
        onUninstallClose={() => setUninstallDetail(undefined)}
        repositoryPath={settingsRepository}
        onRepositoryChange={setSettingsRepository}
        onOpenTerminal={(hostKey, terminalId) => {
          const show = () =>
            setTerminalToOpen({ hostKey, terminalId, nonce: Date.now() });
          if (settingsOpenRef.current && settingsCloseRef.current)
            settingsCloseRef.current(show);
          else show();
        }}
        state={state}
        open={settingsOpen}
        section={settingsSection}
        initialDetail={settingsInitialDetail}
        onOpenChange={setSettingsOpen}
        onCloseHandler={setSettingsClose}
        notificationError={notificationError}
        notificationPermissionGranted={notificationPermissionGranted}
        unifiedPush={unifiedPush}
        onNotificationPermission={() => {
          setNotificationError(false);
          void requestNotificationPermission();
        }}
        onSectionChange={setSettingsSection}
        preferences={preferences}
        preferencesError={preferencesError}
        onPreferencesChange={changePreferences}
        accessoryLayout={accessoryLayout}
        onDefaultShellChange={(hostKey) =>
          setDefaultShellChange((current) => ({
            hostKey,
            revision: (current?.revision ?? 0) + 1,
          }))
        }
        onRetryPreferences={retryPreferences}
        language={language}
        t={t}
        onNestedBack={setNestedBack}
        onRegisterNewHost={registerNewHost}
      />
      {state.storageError && !setupOpen && (
        <div
          className="fixed right-4 bottom-4 z-(--z-toast) flex max-w-[min(35rem,calc(100vw-2rem))] items-center gap-3 rounded-lg border border-border bg-popover px-3 py-2.5 text-sm shadow-md max-[700px]:right-2 max-[700px]:bottom-2 max-[700px]:flex-col max-[700px]:items-start max-[700px]:gap-2"
          role="alert"
        >
          <span>{t("Could not save the registration. Retry saving.")}</span>
          <Button
            variant="outline"
            data-iori-action="retry-save"
            onClick={() => void connection.retrySave()}
          >
            {t("Retry saving")}
          </Button>
        </div>
      )}
    </div>
  );
  return (
    <ExternalEditorContext.Provider value={editorContext}>
      <UsagePreferences.Provider value={usagePreferences}>
        <ReadingViewPreferencesProvider
          value={preferences.readingView}
          onChange={changeReadingViewPreferences}
        >
          <WebBackDepth.Provider value={webDepth}>
            <WebNotifications.Provider value={notificationActions}>
              <MobileList.Provider value={mobileList}>
                {content}
              </MobileList.Provider>
              {notification &&
                createPortal(
                  <div className="pointer-events-auto fixed inset-0 z-(--z-modal) flex bg-background">
                    <TerminalWaiting t={t} immediate />
                  </div>,
                  document.body,
                )}
            </WebNotifications.Provider>
          </WebBackDepth.Provider>
        </ReadingViewPreferencesProvider>
      </UsagePreferences.Provider>
    </ExternalEditorContext.Provider>
  );
}
