import { MasterDetailLayout } from "./components/NavList.tsx";
import type { ExternalEditorSettingsTarget } from "./external-editor/store.ts";
import {
  useMemo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowLeft, ChevronDown, X } from "lucide-react";
import type { HostInfo } from "./native.ts";
import { Tabs, TabsContent } from "./components/ui/tabs.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
} from "./components/ui/dropdown-menu.tsx";
import { HostBulkUpdateDialog } from "./updates/ConnectedHostUpdates.tsx";
import { UpdateMark } from "./updates/UpdateSettings.tsx";
import {
  canUpdateHost,
  hostNeedsUpdate,
  sendingMaintenance,
  useHostOperations,
} from "./updates/host-controller.ts";
import { cn } from "cn";
import { connection } from "./connection.ts";
import { readFolderHistory } from "./workspace/folder-history.ts";
import { native } from "./native.ts";
import { basename } from "./workspace-panel.tsx";
import { MobileListBack } from "./MobileListBack.tsx";
import { useIsMobile } from "./hooks/use-mobile.ts";
import { useWebBackDepth } from "./hooks/use-web-back.ts";
import { AsyncState } from "./components/AsyncState.tsx";

import {
  PageBody,
  PageHeader,
  SettingsChapter,
  SettingsSnapshots,
} from "./components/page-layout.tsx";
import { UnsavedChangesDialog } from "./components/UnsavedChangesDialog.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import {
  dirtySettings,
  type SettingsEditor,
  type RegisterSettingsEditor,
} from "./settings-save.ts";
import { RepositoryGitSettings } from "./GitSettings.tsx";
import { WorkspaceCommandsSettings } from "./WorkspaceCommandsSettings.tsx";
import { WorkspaceFilesSettings } from "./WorkspaceFilesSettings.tsx";
import {
  HostBrowserPreviewSettings,
  defaultBrowserPreviewStrings,
} from "./preview/index.ts";
import { IntegrationsSettings } from "./IntegrationsSettings.tsx";
import { HostStorageSettings } from "./settings/HostStorageSettings.tsx";
import { KeyboardSettings } from "./KeyboardSettings.tsx";
import type { TerminalAccessoryLayout } from "./terminal/terminal-accessory-layout.ts";
import type { UnifiedPushSettingsState } from "./unified-push.ts";
import type { UninstallActions } from "./updates/HostUninstallDialog.tsx";
import {
  HostVersionSettings,
  type HeaderUpdate,
} from "./updates/HostVersionSettings.tsx";
import { useUninstallFlow } from "./updates/uninstall-flow.ts";
import {
  ConnectionSettings,
  RemoveHost,
} from "./settings/ConnectionSettings.tsx";
import { DevicesSettings } from "./settings/DevicesSettings.tsx";
import { MobileWebUiSettings } from "./settings/MobileWebUiSettings.tsx";
import { useWebSetupStatus } from "./settings/web-setup/status.ts";
import { WebBrowsersSettings } from "./settings/WebBrowsersSettings.tsx";
import { DisplaySettings } from "./settings/DisplaySettings.tsx";
import { GeneralSettings } from "./settings/GeneralSettings.tsx";
import { NotificationsSettings } from "./settings/NotificationsSettings.tsx";
import { WebPushSettings } from "./WebPushSettings.tsx";
import {
  SettingsNav,
  hostSections,
  SettingsTabs,
  settingsHosts,
  sectionTitles,
  scopeOf,
  workspaceSections,
  hostStatus,
  type Repositories,
} from "./settings/SettingsNav.tsx";
import {
  DEFAULT_SIDEBAR_WIDTH,
  ErrorMessage,
  InstantSavedStatus,
  SettingsDirtyContext,
  type MobileWebUiPreselect,
  type KnownHostTarget,
  type Preferences,
  type SettingsSection,
} from "./settings/shared.tsx";

export { DEFAULT_SIDEBAR_WIDTH, ErrorMessage };
export type { Preferences, SettingsSection };
export type CloseSettings = (
  afterClose?: () => void,
  onCancel?: () => void,
) => void;

function useWorkspaces(enabled: boolean, hosts: HostInfo[]) {
  const [repositories, setRepositories] = useState<Repositories>({});
  const reads = useRef(new Map<string, symbol>());
  const keys = JSON.stringify(hosts.map((item) => item.publicKey));
  const load = useCallback(async (key: string) => {
    const revision = Symbol();
    reads.current.set(key, revision);
    setRepositories((previous) => ({
      ...previous,
      [key]: { items: previous[key]?.items },
    }));
    try {
      const response = await readFolderHistory((params) =>
        connection.requestHost(key, "folders.history", params),
      );
      if (!response?.ok || response.result.partial)
        throw new Error("folders.history");
      if (reads.current.get(key) !== revision) return;
      const unique = new Map(
        response.result.folders
          .filter((item) => item.inSidebar)
          .map((item) => [item.workspacePath, item]),
      );
      const items = [...unique.values()]
        .sort(
          (a, b) =>
            (a.sidebarPosition ?? Infinity) - (b.sidebarPosition ?? Infinity),
        )
        .map(({ workspacePath, kind }) => ({
          workspacePath,
          kind,
          label: basename(workspacePath),
        }));
      setRepositories((previous) => ({ ...previous, [key]: { items } }));
    } catch {
      if (reads.current.get(key) === revision)
        setRepositories((previous) => ({
          ...previous,
          [key]: { items: previous[key]?.items, failed: true },
        }));
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const registrations = new Set<string>(JSON.parse(keys));
    for (const key of registrations) void load(key);
    const stop = connection.subscribeHostEvents((key, event) => {
      if (
        registrations.has(key) &&
        (event.type === "folders.changed" || event.type === "snapshot")
      )
        void load(key);
    });
    return () => {
      stop();
      reads.current.clear();
    };
  }, [enabled, keys, load]);
  return { repositories, load };
}

function jumpTo(
  container: HTMLElement | null,
  chapter: string,
  anchor?: string,
) {
  const target = anchor
    ? container?.querySelector<HTMLElement>(anchor)
    : container?.querySelector<HTMLElement>(
        '[data-chapter="' + chapter + '"] > h2',
      );
  if (!target) return false;
  if (target.tabIndex < 0) target.tabIndex = -1;
  target.scrollIntoView({ block: "start" });
  target.focus({ preventScroll: true });
  return true;
}

function useSectionBack() {
  const callbacks = useRef(new Map<string, () => void>());
  const register = useMemo(() => {
    const handlers = new Map<string, (back?: () => void) => void>();
    return (name: string) => {
      if (!handlers.has(name))
        handlers.set(name, (back) => {
          if (back) callbacks.current.set(name, back);
          else callbacks.current.delete(name);
        });
      return handlers.get(name)!;
    };
  }, []);
  return { callbacks, register };
}

export function SettingsDialog(
  props: React.ComponentProps<typeof SettingsContent>,
) {
  return (
    <SettingsSnapshots>
      <SettingsContent {...props} />
    </SettingsSnapshots>
  );
}

function SettingsContent({
  uninstallActions,
  onUninstallClose,
  onOpenTerminal,
  repositoryPath: selectedPath,
  onRepositoryChange,
  state,
  open,
  editorSettings,
  section,
  initialDetail = false,
  onOpenChange,
  onCloseHandler,
  onSectionChange: changeSection,
  preferences,
  preferencesError,
  onPreferencesChange: changePreferences,
  onRetryPreferences,
  language,
  t,
  onRegisterNewHost,
  onNestedBack,
  selectedHostKey,
  onHostChange,
  mobileWebUiPreselect: initialWebUiPreselect,
  accessoryLayout,
  onDefaultShellChange,
  onNotificationPermission,
  notificationError,
  notificationPermissionGranted = false,
  unifiedPush,
}: {
  uninstallActions: UninstallActions;
  onUninstallClose: () => void;
  repositoryPath?: string;
  onRepositoryChange: (path?: string) => void;
  state: ReturnType<typeof connection.getSnapshot>;
  onOpenTerminal: (hostKey: string, terminalId: string) => void;
  open: boolean;
  editorSettings?: ExternalEditorSettingsTarget;
  section: SettingsSection;
  initialDetail?: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseHandler: (close?: CloseSettings) => void;
  onSectionChange: (section: SettingsSection) => void;
  preferences: Preferences;
  preferencesError?: "load" | "save";
  onPreferencesChange: (
    change: Partial<Preferences>,
  ) => Promise<boolean> | void;
  onRetryPreferences: () => void;
  language: string;
  t: (key: string) => string;
  onRegisterNewHost: () => void;
  onNestedBack: (close?: () => void) => void;
  selectedHostKey?: string;
  onHostChange: (key?: string) => void;
  mobileWebUiPreselect?: MobileWebUiPreselect;
  accessoryLayout: TerminalAccessoryLayout;
  /** The Host's default shell changed; views listing its Terminals read again. */
  onDefaultShellChange: (hostKey: string) => void;
  onNotificationPermission: () => void;
  notificationError?: boolean;
  notificationPermissionGranted?: boolean;
  unifiedPush?: UnifiedPushSettingsState;
}) {
  const [preferenceField, setPreferenceField] = useState<string>();
  const [instantSaved, setInstantSaved] = useState(false);
  const instantSavedTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (instantSavedTimer.current !== null)
        window.clearTimeout(instantSavedTimer.current);
    };
  }, []);

  useEffect(() => {
    if (preferencesError) setInstantSaved(false);
  }, [preferencesError]);

  const flashInstantSaved = useCallback(() => {
    setInstantSaved(true);
    if (instantSavedTimer.current !== null)
      window.clearTimeout(instantSavedTimer.current);
    instantSavedTimer.current = window.setTimeout(() => {
      setInstantSaved(false);
    }, 2500);
  }, []);

  const onPreferencesChange = (change: Partial<Preferences>) => {
    setPreferenceField(Object.keys(change)[0]);
    const result = changePreferences(change);
    if (result && typeof result.then === "function") {
      void result.then((ok) => {
        if (ok !== false) flashInstantSaved();
      });
    } else {
      flashInstantSaved();
    }
  };

  const preferenceError = (field: string) =>
    preferencesError === "save" && preferenceField === field ? (
      <ErrorMessage
        message={t("Could not save settings. Choose it again to retry.")}
      />
    ) : null;

  const contentRef = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    setContent(node);
  }, []);
  const editors = useRef(new Set<SettingsEditor>());
  const [dirtyEditors, setDirtyEditors] = useState<Set<string>>(
    () => new Set(),
  );
  const reportDirty = useCallback((editorId: string, dirty: boolean) => {
    setDirtyEditors((current) => {
      const has = current.has(editorId);
      if (has === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(editorId);
      else next.delete(editorId);
      return next;
    });
  }, []);
  const hasUnsavedChanges = dirtyEditors.size > 0;

  const [confirmLeave, setConfirmLeave] = useState(false);
  // A second notification can replace the destination while saving.
  const pendingLeave = useRef<
    | {
        action: () => void;
        onCancel?: () => void;
      }
    | undefined
  >(undefined);
  const [leaveSaving, setLeaveSaving] = useState(false);

  const registerEditor = useCallback((editor: SettingsEditor) => {
    editors.current.add(editor);
    return () => {
      editors.current.delete(editor);
    };
  }, []);

  const registerFor =
    (chapter: SettingsSection): RegisterSettingsEditor =>
    (editor) =>
      registerEditor(Object.assign(editor, { chapter }));
  const leave = useCallback((action: () => void, onCancel?: () => void) => {
    if (
      pendingLeave.current ||
      [...editors.current].some((isDirty) => isDirty())
    ) {
      pendingLeave.current = { action, onCancel };
      setConfirmLeave(true);
    } else action();
  }, []);

  const finishLeave = useCallback((navigate: boolean) => {
    const request = pendingLeave.current;
    pendingLeave.current = undefined;
    setConfirmLeave(false);
    if (navigate) request?.action();
    else request?.onCancel?.();
  }, []);

  const handleSaveAndLeave = async () => {
    if (!pendingLeave.current || leaveSaving) return;
    setLeaveSaving(true);
    try {
      for (const editor of dirtySettings(editors.current)) {
        const ok = editor.save ? await editor.save().catch(() => false) : true;
        if (!ok) {
          finishLeave(false);
          requestAnimationFrame(() =>
            jumpTo(contentRef.current, editor.chapter ?? "", editor.anchor),
          );
          return;
        }
      }
      finishLeave(true);
    } finally {
      setLeaveSaving(false);
    }
  };

  const handleDiscardAndLeave = () => {
    for (const editor of editors.current) editor.discard?.();
    finishLeave(true);
  };

  useLayoutEffect(() => {
    onCloseHandler((afterClose, onCancel) => {
      leave(() => {
        onOpenChange(false);
        afterClose?.();
      }, onCancel);
    });
    return () => onCloseHandler();
  }, [leave, onCloseHandler, onOpenChange]);

  const isMobile = useIsMobile();
  const mobileInput = native.isWebRuntime
    ? isMobile
    : Boolean(state.initial?.mobile);
  const webSetupSupported = !native.isProductWeb && !mobileInput;
  const defaultSection = native.isProductWeb ? "display" : "general";
  const current =
    (section === "keyboard" && !mobileInput) ||
    (section === "general" && native.isProductWeb)
      ? defaultSection
      : section;
  const scope = scopeOf(current);
  const isDeviceSection = scope === "device";
  const [mobileDetail, setMobileDetail] = useState(
    initialDetail && scope !== "web",
  );
  const details = !isMobile || mobileDetail;
  const [batch, setBatch] = useState<{
    hosts: HostInfo[];
    trigger: HTMLButtonElement;
  }>();
  const { callbacks, register: backFor } = useSectionBack();
  useWebBackDepth(Number(open && mobileDetail && isMobile));
  useEffect(() => {
    if (!open) return;
    onNestedBack(() => {
      const child = [...callbacks.current.values()].at(-1);
      if (pendingLeave.current) {
        if (!leaveSaving) finishLeave(false);
      } else if (batch) setBatch(undefined);
      else if (child) child();
      else if (isMobile && mobileDetail) leave(() => setMobileDetail(false));
      else leave(() => onOpenChange(false));
    });
    return () => onNestedBack(undefined);
  }, [
    open,
    onNestedBack,
    finishLeave,
    isMobile,
    mobileDetail,
    leave,
    onOpenChange,
    callbacks,
    batch,
    leaveSaving,
  ]);

  const hosts = useMemo(
    () => settingsHosts(state, preferences.hostOrder),
    [state.initial?.hosts, preferences.hostOrder],
  );
  const activeKey = state.host?.publicKey ?? hosts[0]?.publicKey;
  const { repositories, load } = useWorkspaces(
    open && scope === "workspace",
    hosts,
  );
  const [returned, setReturned] = useState(false);
  const defaultWorkspace = () => {
    const active = preferences.lastWorkspaceTarget;
    if (active && active.hostKey === activeKey) {
      const group = repositories[activeKey];
      if (!group?.items && !group?.failed) return;
      if (
        group.items?.some((item) => item.workspacePath === active.workspacePath)
      )
        return active;
    }
    for (const { publicKey: key } of hosts) {
      const group = repositories[key];
      if (!group?.items && !group?.failed) return;
      const first = group.items?.[0];
      if (first) return { hostKey: key, workspacePath: first.workspacePath };
    }
  };
  const initialWorkspace =
    open && details && scope === "workspace" && !selectedPath && !returned
      ? defaultWorkspace()
      : undefined;
  const initialKey = initialWorkspace?.hostKey;
  const initialPath = initialWorkspace?.workspacePath;
  const repositoryPath = selectedPath ?? initialPath;
  // Pin the resolved target so removal cannot silently select another folder.
  useLayoutEffect(() => {
    if (!initialKey || !initialPath) return;
    onHostChange(initialKey);
    onRepositoryChange(initialPath);
  }, [initialKey, initialPath, onHostChange, onRepositoryChange]);

  const host = hosts.find(
    (item) => item.publicKey === (initialKey ?? selectedHostKey),
  );
  useEffect(() => {
    if (open && scope === "host" && !selectedHostKey && hosts.length)
      onHostChange(activeKey);
  }, [open, scope, selectedHostKey, hosts, activeKey, onHostChange]);
  const hostKey = host?.publicKey;
  const operations = useHostOperations();
  const candidates = hosts.filter((item) => canUpdateHost(item.publicKey));
  const uninstall = useUninstallFlow(hostKey ?? "");
  const webSetup = useWebSetupStatus(open && webSetupSupported);
  const localHostKey = webSetup.status?.localHost?.publicKey;
  const knownHosts: KnownHostTarget[] = hosts.map(
    ({ publicKey, hostName, sshDestination }) => ({
      publicKey,
      hostName,
      sshDestination,
    }),
  );
  const [mobileWebUiPreselect, setMobileWebUiPreselect] = useState(
    initialWebUiPreselect,
  );
  const entry = hostKey ? repositories[hostKey] : undefined;
  const repository = entry?.items?.find(
    (item) => item.workspacePath === repositoryPath,
  );

  const choose = (
    next: SettingsSection,
    key?: string,
    path?: string,
    detail = true,
  ) => {
    const same =
      scopeOf(next) === scope &&
      (isDeviceSection || key === selectedHostKey) &&
      path === repositoryPath &&
      (!isDeviceSection || current === next);
    const select = () => {
      setDirect(false);
      setInstantSaved(false);
      setReturned(false);
      if (next === "mobileWebUi" && key && host) {
        setMobileWebUiPreselect({
          hostPublicKey: key,
          hostName: host.hostName,
          sshDestination: host.sshDestination,
        });
      }
      if (key !== undefined) onHostChange(key);
      onRepositoryChange(path);
      changeSection(next);
      setMobileDetail(detail && scopeOf(next) !== "web");
    };
    if (same) select();
    else leave(select);
  };
  const changeScope = (value: string) => {
    if (value === scope) return;
    if (value === "device") choose(defaultSection, undefined, undefined, false);
    if (value === "host") choose("connection", activeKey, undefined, false);
    if (value === "workspace") choose("commands", undefined, undefined, false);
    if (value === "web")
      choose(
        native.isProductWeb ? "browsers" : "mobileWebUi",
        undefined,
        undefined,
        false,
      );
  };
  const title = t(sectionTitles[current]);
  const chapters =
    scope === "host"
      ? hostSections
      : workspaceSections.filter(
          (id) =>
            id !== "git" || repository?.kind === "git" || current === "git",
        );
  const [headerUpdate, setHeaderUpdate] = useState<HeaderUpdate>();
  const openUpdate = useRef<((trigger: HTMLButtonElement) => void) | null>(
    null,
  );
  const [overflow, setOverflow] = useState(false);
  const [direct, setDirect] = useState(initialDetail || !!editorSettings);
  const hasChapters =
    scope === "host" ? !!host : scope === "workspace" && !!repository;
  const focusTarget = useCallback(() => {
    if (!details) return false;
    if (
      editorSettings &&
      editorSettings.section === current &&
      (editorSettings.section !== "connection" ||
        editorSettings.hostKey === hostKey) &&
      jumpTo(contentRef.current, current, "#" + editorSettings.focus)
    )
      return true;
    return hasChapters && jumpTo(contentRef.current, current);
  }, [current, hostKey, editorSettings, details, hasChapters]);
  useLayoutEffect(() => {
    if (!open || !details) return;
    const container = content;
    if (!container) return;
    container.scrollTop = 0;
    if (
      direct ||
      (hasChapters && current !== "connection" && current !== "commands")
    )
      focusTarget();
    if (!hasChapters) return;
    const check = () => {
      const overflows = container.scrollHeight > container.clientHeight;
      // Keep Contents while a shorter placeholder stands in for a list.
      if (!overflows && container.querySelector("[data-settings-loading]"))
        return;
      setOverflow(overflows);
    };
    check();
    const size = new ResizeObserver(check);
    // Removing the last placeholder may leave the page exactly the same size.
    for (const placeholder of container.querySelectorAll(
      "[data-settings-loading]",
    ))
      size.observe(placeholder);
    size.observe(container);
    if (container.firstElementChild) size.observe(container.firstElementChild);
    return () => size.disconnect();
  }, [
    open,
    details,
    hostKey,
    repositoryPath,
    hasChapters,
    content,
    current,
    direct,
    focusTarget,
  ]);

  const targetName =
    scope === "host"
      ? host?.hostName
      : scope === "workspace" && host && repository
        ? host.hostName + " › " + repository.label
        : undefined;
  const targetTitle =
    scope === "workspace" && host && repository ? (
      <span className="flex min-w-0 items-baseline gap-1" title={targetName}>
        <span className="min-w-0 truncate">{host.hostName}</span>
        <span className="shrink-0"> › </span>
        <span className="max-w-3/4 shrink-0 truncate">{repository.label}</span>
      </span>
    ) : (
      targetName
    );
  const dirty = dirtySettings(editors.current);
  const pendingChapters = new Set(dirty.map((editor) => editor.chapter));
  const needsUpdate =
    !!hostKey && hostNeedsUpdate(state.observedHosts[hostKey]);
  const mark = (id: SettingsSection) => (
    <>
      {pendingChapters.has(id) && (
        <span
          className="size-2 shrink-0 rounded-full bg-status-waiting"
          aria-label={t("Unsaved changes")}
        />
      )}
      {id === "version" && <UpdateMark t={t} available={needsUpdate} />}
    </>
  );
  const chapterToFocus = useRef<SettingsSection | undefined>(undefined);
  const toc = overflow && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">
          {t("Contents")}
          <ChevronDown />
          {scope === "host" && mark("version")}
          {hasUnsavedChanges && (
            <span
              className="size-2 shrink-0 rounded-full bg-status-waiting"
              aria-label={t("Unsaved changes")}
            />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const chapter = chapterToFocus.current;
          if (!chapter) return;
          chapterToFocus.current = undefined;
          event.preventDefault();
          jumpTo(contentRef.current, chapter);
        }}
      >
        {chapters.map((id) => (
          <DropdownMenuItem
            key={id}
            onSelect={() => {
              chapterToFocus.current = id;
            }}
          >
            {t(sectionTitles[id])}
            {mark(id)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const disconnectedAt = hostKey
    ? connection.disconnectedAtOf(hostKey)
    : undefined;
  const onAdd = () => leave(onRegisterNewHost);
  const hostBody = host && (
    <>
      <SettingsChapter data-chapter="connection" title={t("Connection")}>
        <ConnectionSettings
          key={host.publicKey}
          defaultEditorId={preferences.externalEditor}
          host={host}
          state={state}
          onDefaultShellChange={onDefaultShellChange}
          registerEditor={registerFor("connection")}
          t={t}
        />
      </SettingsChapter>
      <SettingsChapter data-chapter="devices" title={t("Devices")}>
        <DevicesSettings
          key={host.publicKey}
          hostKey={host.publicKey}
          t={t}
          language={language}
          onNestedBack={backFor("devices")}
          onOpenMobileWebUi={
            webSetupSupported
              ? () => choose("mobileWebUi", host.publicKey)
              : undefined
          }
        />
      </SettingsChapter>
      <SettingsChapter data-chapter="integrations" title={t("Integrations")}>
        <IntegrationsSettings
          hostKey={host.publicKey}
          t={t}
          language={language}
          registerEditor={registerFor("integrations")}
          onNestedBack={backFor("integrations")}
        />
      </SettingsChapter>
      <SettingsChapter data-chapter="browserPreview" title={t("Web Preview")}>
        <HostBrowserPreviewSettings
          hostKey={host.publicKey}
          hostName={host.hostName}
          hostConnected={state.connectedHosts.includes(host.publicKey)}
          strings={defaultBrowserPreviewStrings(language)}
        />
      </SettingsChapter>
      <SettingsChapter data-chapter="storage" title={t("Storage")}>
        <HostStorageSettings
          key={host.publicKey}
          host={host.publicKey}
          hostName={host.hostName}
          connected={state.connectedHosts.includes(host.publicKey)}
          t={t}
          language={language}
        />
      </SettingsChapter>
      <SettingsChapter
        data-chapter="version"
        title={
          <span className="inline-flex items-center gap-2">
            {t("Version")}
            {mark("version")}
          </span>
        }
      >
        <HostVersionSettings
          key={host.publicKey}
          host={host}
          mobile={mobileInput}
          onOpenTerminal={onOpenTerminal}
          t={t}
          uninstall={{
            flow: open ? uninstall : undefined,
            actions: uninstallActions,
            onClose: onUninstallClose,
          }}
          onClientUpdate={() => choose("general")}
          onNestedBack={backFor("version")}
          updateRef={openUpdate}
          onHeaderUpdate={setHeaderUpdate}
          onLeave={leave}
          disconnectedSeconds={
            disconnectedAt ? (Date.now() - disconnectedAt) / 1000 : 0
          }
        />
      </SettingsChapter>
      <RemoveHost
        key={host.publicKey}
        host={host}
        onNestedBack={backFor("remove")}
        t={t}
        onLeave={leave}
        onRemoved={() => {
          onHostChange(
            settingsHosts(connection.getSnapshot(), preferences.hostOrder)[0]
              ?.publicKey,
          );
          setMobileDetail(false);
        }}
      />
    </>
  );
  const workspaceBody =
    host && repository ? (
      <>
        <SettingsChapter data-chapter="commands" title={t("Commands")}>
          <WorkspaceCommandsSettings
            isGit={repository.kind === "git"}
            hostKey={host.publicKey}
            path={repository.workspacePath}
            registerEditor={registerFor("commands")}
            t={t}
          />
        </SettingsChapter>
        <SettingsChapter data-chapter="files" title={t("settings.files")}>
          <WorkspaceFilesSettings
            hostKey={host.publicKey}
            path={repository.workspacePath}
            registerEditor={registerFor("files")}
            t={t}
          />
        </SettingsChapter>
        {repository.kind === "git" ? (
          <SettingsChapter data-chapter="git" title="Git">
            <RepositoryGitSettings
              hostKey={host.publicKey}
              path={repository.workspacePath}
              registerEditor={registerFor("git")}
              t={t}
            />
          </SettingsChapter>
        ) : (
          current === "git" && (
            <SettingsChapter data-chapter="git" title="Git">
              <p
                className="m-0 text-sm text-muted-foreground"
                data-iori-state="workspace-not-git"
              >
                {t(
                  "This workspace is not a Git repository, so there are no Git settings.",
                )}
              </p>
            </SettingsChapter>
          )
        )}
      </>
    ) : (
      repositoryPath && (
        <AsyncState
          mode={
            !host || entry?.items
              ? "empty"
              : entry?.failed
                ? "error"
                : "loading"
          }
          t={t}
          emptyTitle={t("This workspace is no longer available.")}
          emptyActionLabel={t("Back to list")}
          onEmptyAction={() => {
            setReturned(true);
            onRepositoryChange(undefined);
            setMobileDetail(false);
          }}
          errorTitle={t("Could not load workspaces. Try again.")}
          onRetry={() => hostKey && void load(hostKey)}
        >
          {null}
        </AsyncState>
      )
    );
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) onOpenChange(true);
        else void leave(() => onOpenChange(false));
      }}
    >
      <DialogContent
        className={cn(
          "dialog-full-screen flex flex-col gap-0 overflow-hidden p-0 outline-none",
          "h-[min(51.25rem,calc(100dvh-4rem))] max-h-none w-[min(60rem,calc(100vw-1.75rem))] max-w-[calc(100vw-1.75rem)] sm:max-w-[min(60rem,calc(100vw-1.75rem))]",
          "rounded-lg border border-border bg-popover shadow-lg",
          "mobile:bg-background",
        )}
        onOpenAutoFocus={(event) => {
          if (direct && focusTarget()) event.preventDefault();
        }}
        data-iori-view="settings"
        showCloseButton={false}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{t("Settings")}</DialogTitle>
          <DialogDescription>{t("Client and Host settings")}</DialogDescription>
        </DialogHeader>

        {/* Top bar: desktop modal header + mobile location bar with back & close */}
        <div
          className={cn(
            "flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-border bg-popover px-4 py-2.5",
            "mobile:min-h-14 mobile:gap-1 mobile:bg-background mobile:px-2 mobile:py-2",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 mobile:gap-1">
            {!mobileDetail && (
              <MobileListBack
                t={t}
                leave={(back) =>
                  leave(() => {
                    onOpenChange(false);
                    back();
                  })
                }
              />
            )}
            {mobileDetail && (
              <Button
                variant="ghost"
                size="icon"
                className="hidden shrink-0 mobile:inline-flex"
                aria-label={t("Back to the settings list")}
                title={t("Back to the settings list")}
                data-iori-action="settings-back"
                onClick={() => leave(() => setMobileDetail(false))}
              >
                <ArrowLeft className="size-4" aria-hidden="true" />
              </Button>
            )}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-heading text-sm font-semibold text-foreground mobile:hidden">
                {t("Settings")}
              </span>
              <span className="mr-auto hidden min-w-0 truncate font-heading text-sm font-medium text-foreground mobile:block">
                {mobileDetail
                  ? isDeviceSection
                    ? title
                    : (targetTitle ?? t("Settings"))
                  : t("Settings")}
              </span>
              {hasUnsavedChanges && (
                <Badge
                  variant="waiting"
                  className="h-auto max-w-full whitespace-normal"
                >
                  {t("Unsaved changes")}
                </Badge>
              )}
              {mobileDetail && isDeviceSection && instantSaved && (
                <span className="hidden mobile:inline-flex">
                  <InstantSavedStatus visible={instantSaved} t={t} />
                </span>
              )}
            </div>
          </div>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon"
              className="shrink-0"
              aria-label={t("Close")}
              title={t("Close")}
              data-iori-action="settings-close"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <Tabs
          value={scope}
          onValueChange={changeScope}
          className="min-h-0 min-w-0 flex-1 gap-0"
          activationMode="manual"
        >
          <SettingsTabs
            scope={scope}
            hasUpdate={hosts.some((item) =>
              hostNeedsUpdate(state.observedHosts[item.publicKey]),
            )}
            t={t}
          />
          <TabsContent value={scope} className="flex min-h-0 min-w-0 flex-1">
            <SettingsDirtyContext.Provider value={reportDirty}>
              {scope === "web" ? (
                current === "mobileWebUi" ? (
                  <MobileWebUiSettings
                    knownHosts={knownHosts}
                    mobile={isMobile}
                    preselect={mobileWebUiPreselect}
                    onConsumePreselect={() =>
                      setMobileWebUiPreselect(undefined)
                    }
                    status={webSetup.status}
                    localDevices={
                      localHostKey
                        ? connection.devicesOf(localHostKey).devices
                        : undefined
                    }
                    refresh={webSetup.refresh}
                    failed={webSetup.failed}
                    language={language}
                    t={t}
                    clientOs={state.initial?.clientOs}
                    onNestedBack={backFor("web")}
                    onInviteFromHost={
                      hosts.length
                        ? () =>
                            choose("devices", hostKey ?? hosts[0]?.publicKey)
                        : undefined
                    }
                    onOpenDevices={(key) => choose("devices", key)}
                  />
                ) : (
                  <section className="min-w-0 flex-1 overflow-y-auto bg-background px-8 pt-6 pb-14 mobile:px-4">
                    <PageBody>
                      <WebBrowsersSettings
                        t={t}
                        language={language}
                        onNestedBack={backFor("web")}
                      />
                    </PageBody>
                  </section>
                )
              ) : scope === "host" && !hosts.length ? (
                <div className="grid flex-1 place-items-center">
                  <Button onClick={onAdd} data-iori-action="register-new-host">
                    {t("Add iori Host")}
                  </Button>
                </div>
              ) : (
                <MasterDetailLayout mobileDetail={mobileDetail}>
                  <SettingsNav
                    returned={returned}
                    current={current}
                    mobileInput={mobileInput}
                    hosts={hosts}
                    hostKey={hostKey}
                    state={state}
                    repositoryPath={repositoryPath}
                    repositories={repositories}
                    hasUnsavedChanges={hasUnsavedChanges}
                    onSelect={choose}
                    onRegisterNewHost={onAdd}
                    onRetry={(key) => void load(key)}
                    updateCount={candidates.length}
                    onBulkUpdate={(event) =>
                      setBatch({
                        hosts: candidates,
                        trigger: event.currentTarget,
                      })
                    }
                    t={t}
                  />
                  <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
                    {details && hasChapters && host && (
                      <div className="shrink-0 border-b border-border px-8 pt-3 mobile:px-4">
                        <PageHeader
                          title={targetTitle}
                          description={
                            scope === "host" ? (
                              <span
                                data-iori-row="connection-status"
                                data-iori-state={
                                  state.hostConnectionPhase[host.publicKey]
                                }
                              >
                                {t(hostStatus(state, host.publicKey))}
                              </span>
                            ) : (
                              <span
                                className="line-clamp-2 wrap-anywhere"
                                title={repository?.workspacePath}
                              >
                                {repository?.workspacePath}
                              </span>
                            )
                          }
                          actions={
                            <>
                              {scope === "host" &&
                                (state.connectedHosts.includes(host.publicKey)
                                  ? needsUpdate &&
                                    host.maintenanceAvailable !== false && (
                                      <Button
                                        pending={headerUpdate?.pending}
                                        disabled={sendingMaintenance(
                                          host.publicKey,
                                          operations[host.publicKey],
                                        )}
                                        onClick={(event) =>
                                          openUpdate.current?.(
                                            event.currentTarget,
                                          )
                                        }
                                      >
                                        {t("Update")}
                                      </Button>
                                    )
                                  : !connection.isRevoked(host.publicKey) && (
                                      <Button
                                        variant="outline"
                                        data-iori-action="reconnect"
                                        onClick={() =>
                                          void connection.waitForHost(
                                            host.publicKey,
                                          )
                                        }
                                      >
                                        {t("Reconnect")}
                                      </Button>
                                    ))}
                              {toc}
                            </>
                          }
                        />
                        {headerUpdate && !headerUpdate.pending && (
                          <ErrorMessage message={headerUpdate.error} />
                        )}
                      </div>
                    )}
                    <div
                      ref={attachContent}
                      className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 pt-6 pb-14 mobile:px-4 mobile:pt-4 mobile:pb-12 [&_.field-control]:flex-wrap mobile:[&_.field-copy]:min-w-[min(8rem,100%)] [&_.section-save>div]:max-w-full"
                    >
                      <PageBody>
                        {isDeviceSection && (
                          <PageHeader
                            title={title}
                            className="mobile:hidden"
                            actions={
                              <InstantSavedStatus
                                visible={instantSaved}
                                t={t}
                              />
                            }
                          />
                        )}
                        {scope === "host" && details && hostBody}
                        {scope === "workspace" && details && workspaceBody}
                        {current === "general" && (
                          <GeneralSettings
                            canCloseToExit={Boolean(
                              state.initial?.canCloseToExit,
                            )}
                            preferences={preferences}
                            onPreferencesChange={onPreferencesChange}
                            preferenceError={preferenceError}
                            t={t}
                          />
                        )}

                        {current === "notifications" && native.isProductWeb && (
                          <WebPushSettings t={t} onSaved={flashInstantSaved} />
                        )}
                        {current === "notifications" &&
                          !native.isProductWeb && (
                            <NotificationsSettings
                              preferences={preferences}
                              mobile={Boolean(state.initial?.mobile)}
                              unifiedPush={unifiedPush}
                              notificationError={notificationError}
                              notificationPermissionGranted={
                                notificationPermissionGranted
                              }
                              onPreferencesChange={onPreferencesChange}
                              onClearPreferenceField={() =>
                                setPreferenceField(undefined)
                              }
                              onNotificationPermission={
                                onNotificationPermission
                              }
                              preferenceError={preferenceError}
                              t={t}
                            />
                          )}

                        {current === "keyboard" && (
                          <KeyboardSettings
                            t={t}
                            layout={accessoryLayout}
                            onChange={(keyboard) =>
                              onPreferencesChange({ keyboard })
                            }
                          />
                        )}

                        {current === "display" && (
                          <DisplaySettings
                            preferences={preferences}
                            isNativeMobile={mobileInput}
                            isNarrowViewport={isMobile}
                            canPopout={
                              !native.isProductWeb &&
                              Boolean(state.initial?.canPopout)
                            }
                            onPreferencesChange={onPreferencesChange}
                            onTerminalFontSave={async (terminalFontFamily) => {
                              setPreferenceField("terminalFontFamily");
                              return changePreferences({
                                terminalFontFamily,
                              });
                            }}
                            preferenceError={preferenceError}
                            registerEditor={registerEditor}
                            t={t}
                          />
                        )}

                        {preferencesError &&
                          (preferencesError === "load" ||
                            current === "keyboard" ||
                            !preferenceField) &&
                          isDeviceSection && (
                            <div
                              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-4 py-3 text-xs text-status-failed-text"
                              role="alert"
                            >
                              <p className="m-0 text-foreground">
                                {t(
                                  preferencesError === "load"
                                    ? "Could not load settings. Retry."
                                    : "Could not save settings. Retry saving.",
                                )}
                              </p>
                              <Button
                                variant="outline"
                                onClick={onRetryPreferences}
                                data-iori-action="preferences-retry"
                              >
                                {t(
                                  preferencesError === "load"
                                    ? "Retry"
                                    : "Retry saving",
                                )}
                              </Button>
                            </div>
                          )}
                      </PageBody>
                    </div>
                  </section>
                </MasterDetailLayout>
              )}
            </SettingsDirtyContext.Provider>
          </TabsContent>
        </Tabs>
        {batch && (
          <HostBulkUpdateDialog
            hosts={batch.hosts}
            trigger={batch.trigger}
            dismiss={() => setBatch(undefined)}
            t={t}
            onOpenTerminal={onOpenTerminal}
          />
        )}
        <UnsavedChangesDialog
          filePath={[
            targetName,
            ...dirty.map((editor) =>
              t(editor.label ?? sectionTitles[editor.chapter ?? current]),
            ),
          ]
            .filter(Boolean)
            .join("\n")}
          saveLabel={dirty.length > 1 ? t("Save all") : t("Save")}
          open={confirmLeave}
          saving={leaveSaving}
          view="settings-discard-confirmation"
          t={t}
          onCancel={() => finishLeave(false)}
          onDiscard={handleDiscardAndLeave}
          onSave={() => void handleSaveAndLeave()}
        />
      </DialogContent>
    </Dialog>
  );
}
