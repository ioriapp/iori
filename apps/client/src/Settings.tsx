import type { ExternalEditorSettingsTarget } from "./external-editor/store.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowLeft, FolderGit2, X } from "lucide-react";
import type { FolderHistoryItem } from "@iori/protocol";
import { cn } from "cn";
import { connection } from "./connection.ts";
import { readFolderHistory } from "./workspace/folder-history.ts";
import { native } from "./native.ts";
import { basename } from "./workspace-panel.tsx";
import { MobileListBack } from "./MobileListBack.tsx";
import { useIsMobile } from "./hooks/use-mobile.ts";
import { useWebBackDepth } from "./hooks/use-web-back.ts";
import { AsyncState } from "./components/AsyncState.tsx";
import { Connecting } from "./components/flow/Notice.tsx";
import { PageBody, PageHeader } from "./components/page-layout.tsx";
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
import type { SettingsEditor } from "./settings-save.ts";
import { RepositoryGitSettings } from "./GitSettings.tsx";
import { WorkspaceCommandsSettings } from "./WorkspaceCommandsSettings.tsx";
import { WorkspaceFilesSettings } from "./WorkspaceFilesSettings.tsx";
import {
  HostBrowserPreviewSettings,
  defaultBrowserPreviewStrings,
} from "./preview/index.ts";
import { IntegrationsSettings } from "./IntegrationsSettings.tsx";
import { KeyboardSettings } from "./KeyboardSettings.tsx";
import type { TerminalAccessoryLayout } from "./terminal/terminal-accessory-layout.ts";
import type { UnifiedPushSettingsState } from "./unified-push.ts";
import type { UninstallActions } from "./updates/HostUninstallDialog.tsx";
import { HostVersionSettings } from "./updates/HostVersionSettings.tsx";
import { useUninstallFlow } from "./updates/uninstall-flow.ts";
import { ConnectionSettings } from "./settings/ConnectionSettings.tsx";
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
  type WorkspaceOption,
} from "./settings/SettingsNav.tsx";
import {
  DEFAULT_SIDEBAR_WIDTH,
  ErrorMessage,
  InstantSavedStatus,
  SettingsDirtyContext,
  type Preferences,
  type SettingsSection,
} from "./settings/shared.tsx";

export { DEFAULT_SIDEBAR_WIDTH, ErrorMessage };
export type { Preferences, SettingsSection };
export type CloseSettings = (
  afterClose?: () => void,
  onCancel?: () => void,
) => void;

function workspaceOptions(items: FolderHistoryItem[]): WorkspaceOption[] {
  const counts = new Map<string, number>();
  for (const { workspacePath } of items) {
    const name = basename(workspacePath);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return items.map(({ workspacePath, kind }) => {
    const name = basename(workspacePath);
    const parent = workspacePath.slice(0, workspacePath.lastIndexOf(name));
    const label =
      counts.get(name) === 1 || !parent ? name : `${name} · ${parent}`;
    return { workspacePath, kind, label };
  });
}

export function SettingsDialog({
  uninstallActions,
  onUninstallClose,
  onOpenTerminal,
  repositoryPath,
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
  disconnectedSeconds,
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
  onRepositoryChange: (path: string) => void;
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
  disconnectedSeconds: number;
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
      const dirty = [...editors.current].filter((editor) => editor());
      for (const editor of dirty) {
        const ok = editor.save ? await editor.save() : true;
        if (!ok) {
          finishLeave(false);
          return;
        }
      }
      finishLeave(true);
    } catch (error) {
      finishLeave(false);
      throw error;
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
  const [mobileDetail, setMobileDetail] = useState(initialDetail);
  useWebBackDepth(Number(open && mobileDetail));
  const childBack = useRef<(() => void) | undefined>(undefined);
  const setChildBack = useCallback((back?: () => void) => {
    childBack.current = back;
  }, []);

  useEffect(() => {
    if (open) setMobileDetail(initialDetail);
  }, [open, initialDetail]);

  useEffect(() => {
    if (!open) return;
    onNestedBack(() => {
      if (pendingLeave.current) finishLeave(false);
      else if (childBack.current) childBack.current();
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
  ]);

  const host = state.host
    ? (state.observedHosts[state.host.publicKey] ?? state.host)
    : undefined;
  const uninstall = useUninstallFlow(host?.publicKey ?? "");

  const [repositories, setRepositories] = useState<{
    hostKey: string;
    items: WorkspaceOption[];
  }>();
  const [repositoriesError, setRepositoriesError] = useState<string>();
  const repositoryReads = useRef(0);

  const loadRepositories = useCallback(async () => {
    const hostKey = host?.publicKey;
    if (!hostKey) return;
    const revision = ++repositoryReads.current;
    try {
      const response = await readFolderHistory((params) =>
        connection.requestHost(hostKey, "folders.history", params),
      );
      if (revision !== repositoryReads.current) return;
      if (!response?.ok) throw new Error();
      const unique = new Map(
        response.result.folders
          .filter((folder) => folder.inSidebar)
          .map((folder) => [folder.workspacePath, folder]),
      );
      setRepositories({
        hostKey,
        items: workspaceOptions(
          [...unique.values()].sort(
            (a, b) =>
              (a.sidebarPosition ?? Infinity) - (b.sidebarPosition ?? Infinity),
          ),
        ),
      });
      setRepositoriesError((previous) =>
        previous === hostKey ? undefined : previous,
      );
    } catch {
      if (revision === repositoryReads.current) setRepositoriesError(hostKey);
    }
  }, [host?.publicKey]);

  useEffect(() => {
    if (!open) return;
    void loadRepositories();
    const stop = connection.subscribeHostEvents((key, event) => {
      if (key === host?.publicKey && event.type === "folders.changed")
        void loadRepositories();
    });
    return () => {
      repositoryReads.current++;
      stop();
    };
  }, [open, host?.publicKey, loadRepositories]);

  const repositoryItems =
    repositories?.hostKey === host?.publicKey
      ? (repositories?.items ?? [])
      : [];
  const repository =
    repositoryItems.find((item) => item.workspacePath === repositoryPath) ??
    repositoryItems[0];

  const webSetup = useWebSetupStatus(open && !mobileInput);
  const webSetupSupported = !mobileInput && !native.isProductWeb;
  const defaultSection = native.isProductWeb ? "display" : "general";
  const current =
    (section === "mobileWebUi" && !webSetupSupported) ||
    (section === "keyboard" && !mobileInput) ||
    (section === "browsers" && !native.isProductWeb) ||
    (native.isProductWeb && section === "general") ||
    (!host &&
      ![
        "general",
        "notifications",
        "display",
        "keyboard",
        "browsers",
        "mobileWebUi",
      ].includes(section))
      ? defaultSection
      : section;

  const onSectionChange = (next: SettingsSection) => {
    const select = () => {
      setInstantSaved(false);
      changeSection(next);
      setMobileDetail(true);
    };
    if (next !== current) leave(select);
    else select();
  };

  const contentRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [current, host?.publicKey]);

  const focusEditorSettings = useCallback(() => {
    if (
      !editorSettings ||
      editorSettings.section !== current ||
      (editorSettings.section === "connection" &&
        editorSettings.hostKey !== host?.publicKey)
    )
      return;
    const section = contentRef.current?.querySelector<HTMLElement>(
      `#${editorSettings.focus}`,
    );
    section?.scrollIntoView({ block: "start" });
    section?.focus({ preventScroll: true });
    return !!section;
  }, [current, editorSettings, host?.publicKey]);
  useLayoutEffect(() => {
    if (open) focusEditorSettings();
  }, [open, focusEditorSettings]);
  const hostSection = hostSections.find((item) => item.id === current);
  const title =
    current === "commands"
      ? t("Commands")
      : current === "files"
        ? t("settings.files")
        : current === "git"
          ? "Git"
          : current === "general"
            ? t("General")
            : current === "notifications"
              ? t("Notifications")
              : current === "display"
                ? t("Display")
                : current === "keyboard"
                  ? t("Keyboard")
                  : current === "browsers"
                    ? t("Browsers")
                    : current === "mobileWebUi"
                      ? t("Mobile and WebUI")
                      : t(hostSection?.title ?? "");
  const isDeviceSection = [
    "display",
    "mobileWebUi",
    "general",
    "notifications",
    "keyboard",
  ].includes(current);
  const targetName = hostSection
    ? host?.hostName
    : isDeviceSection || current === "browsers"
      ? undefined
      : (repository?.label ?? t("Workspace"));
  const target = targetName && (
    <span className="[overflow-wrap:anywhere]">
      {targetName}
      {current === "version" &&
        host &&
        !state.connectedHosts.includes(host.publicKey) && (
          <>
            {" "}
            · <Connecting t={t} />
          </>
        )}
    </span>
  );

  const repositoriesMode =
    host && repositoriesError === host.publicKey
      ? "error"
      : !host || repositories?.hostKey !== host.publicKey
        ? "loading"
        : !repository
          ? "empty"
          : "ready";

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
          if (focusEditorSettings()) event.preventDefault();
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
                className="hidden shrink-0 mobile:inline-flex mobile:size-11"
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
              <span className="mr-auto hidden min-w-0 font-heading text-sm font-medium text-foreground [overflow-wrap:anywhere] mobile:block">
                {mobileDetail ? title : t("Settings")}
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
              size="icon-sm"
              className="shrink-0 mobile:size-11"
              aria-label={t("Close")}
              title={t("Close")}
              data-iori-action="settings-close"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        {/* 2-pane body split by 1px vertical hairline on desktop; list/detail switch on mobile */}
        <SettingsDirtyContext.Provider value={reportDirty}>
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <SettingsNav
              current={current}
              webSetupSupported={webSetupSupported}
              mobileInput={mobileInput}
              mobileDetail={mobileDetail}
              host={host}
              state={state}
              preferences={preferences}
              repository={repository}
              repositoryItems={repositoryItems}
              hasUnsavedChanges={hasUnsavedChanges}
              onSectionChange={onSectionChange}
              onRegisterNewHost={onRegisterNewHost}
              onRepositoryChange={onRepositoryChange}
              onLeave={leave}
              t={t}
            />
            <section
              ref={contentRef}
              className={cn(
                "min-w-0 flex-1 overflow-y-auto bg-background px-8 pt-6 pb-14 mobile:px-4 mobile:pt-2 mobile:pb-12",
                "[&_.field-control]:flex-wrap mobile:[&_.field-copy]:min-w-[min(8rem,100%)] [&_.section-save>div]:max-w-full",
                !mobileDetail && "mobile:hidden",
              )}
            >
              <PageBody>
                {current !== "mobileWebUi" && (
                  <PageHeader
                    title={title}
                    className="mobile:hidden"
                    actions={
                      isDeviceSection ? (
                        <InstantSavedStatus visible={instantSaved} t={t} />
                      ) : undefined
                    }
                    description={target}
                  />
                )}
                <div className="hidden pb-2 text-xs text-muted-foreground mobile:block">
                  {target ?? t("This device")}
                </div>

                {current === "general" && (
                  <GeneralSettings
                    canCloseToExit={Boolean(state.initial?.canCloseToExit)}
                    preferences={preferences}
                    onPreferencesChange={onPreferencesChange}
                    preferenceError={preferenceError}
                    t={t}
                  />
                )}

                {current === "version" && host && (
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
                    onClientUpdate={() => onSectionChange("general")}
                    onNestedBack={setChildBack}
                    disconnectedSeconds={disconnectedSeconds}
                  />
                )}

                {current === "notifications" && native.isProductWeb && (
                  <WebPushSettings t={t} onSaved={flashInstantSaved} />
                )}
                {current === "notifications" && !native.isProductWeb && (
                  <NotificationsSettings
                    preferences={preferences}
                    mobile={Boolean(state.initial?.mobile)}
                    unifiedPush={unifiedPush}
                    notificationError={notificationError}
                    notificationPermissionGranted={
                      notificationPermissionGranted
                    }
                    onPreferencesChange={onPreferencesChange}
                    onClearPreferenceField={() => setPreferenceField(undefined)}
                    onNotificationPermission={onNotificationPermission}
                    preferenceError={preferenceError}
                    t={t}
                  />
                )}

                {current === "keyboard" && (
                  <KeyboardSettings
                    t={t}
                    layout={accessoryLayout}
                    onChange={(keyboard) => onPreferencesChange({ keyboard })}
                  />
                )}

                {current === "display" && (
                  <DisplaySettings
                    preferences={preferences}
                    isNativeMobile={mobileInput}
                    isNarrowViewport={isMobile}
                    canPopout={
                      !native.isProductWeb && Boolean(state.initial?.canPopout)
                    }
                    onPreferencesChange={onPreferencesChange}
                    onTerminalFontSave={async (terminalFontFamily) => {
                      setPreferenceField("terminalFontFamily");
                      return changePreferences({ terminalFontFamily });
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
                        size="sm"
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

                {current === "connection" && host && (
                  <ConnectionSettings
                    defaultEditorId={preferences.externalEditor}
                    host={host}
                    state={state}
                    disconnectedSeconds={disconnectedSeconds}
                    onDefaultShellChange={onDefaultShellChange}
                    registerEditor={registerEditor}
                    onNestedBack={setChildBack}
                    t={t}
                  />
                )}

                {current === "browserPreview" && host && (
                  <HostBrowserPreviewSettings
                    key={host.publicKey}
                    hostKey={host.publicKey}
                    hostName={host.hostName}
                    hostConnected={state.connectedHosts.includes(
                      host.publicKey,
                    )}
                    strings={defaultBrowserPreviewStrings(language)}
                  />
                )}

                {current === "integrations" && host && (
                  <IntegrationsSettings
                    key={host.publicKey}
                    hostKey={host.publicKey}
                    t={t}
                    language={language}
                    registerEditor={registerEditor}
                    onNestedBack={setChildBack}
                  />
                )}

                {(current === "commands" ||
                  current === "files" ||
                  current === "git") &&
                  host && (
                    <div
                      data-iori-state={
                        repositoriesMode === "empty"
                          ? "no-workspaces"
                          : undefined
                      }
                    >
                      <AsyncState
                        mode={repositoriesMode}
                        t={t}
                        compact
                        emptyIcon={
                          <FolderGit2 className="size-4" aria-hidden="true" />
                        }
                        emptyTitle={t("No workspaces are open on this Host.")}
                        emptyDescription={t(
                          "Open a folder with Add folder in the sidebar.",
                        )}
                        errorTitle={t("Could not load workspaces. Try again.")}
                        retryLabel={t("Retry")}
                        onRetry={() => void loadRepositories()}
                      >
                        {current === "commands" && repository && (
                          <WorkspaceCommandsSettings
                            key={`${host.publicKey}:${repository.workspacePath}`}
                            hostKey={host.publicKey}
                            path={repository.workspacePath}
                            registerEditor={registerEditor}
                            t={t}
                          />
                        )}
                        {current === "files" && repository && (
                          <WorkspaceFilesSettings
                            key={`${host.publicKey}:${repository.workspacePath}`}
                            hostKey={host.publicKey}
                            path={repository.workspacePath}
                            registerEditor={registerEditor}
                            t={t}
                          />
                        )}
                        {current === "git" && repository?.kind === "folder" && (
                          <p
                            className="m-0 border-t border-border py-4 text-sm text-muted-foreground"
                            data-iori-state="workspace-not-git"
                          >
                            {t(
                              "This workspace is not a Git repository, so there are no Git settings.",
                            )}
                          </p>
                        )}
                        {current === "git" && repository?.kind === "git" && (
                          <RepositoryGitSettings
                            key={`${host.publicKey}:${repository.workspacePath}`}
                            hostKey={host.publicKey}
                            path={repository.workspacePath}
                            registerEditor={registerEditor}
                            t={t}
                          />
                        )}
                      </AsyncState>
                    </div>
                  )}

                {current === "mobileWebUi" && !webSetup.status && (
                  <>
                    <PageHeader title={t("Mobile and WebUI")} />
                    <AsyncState
                      mode={webSetup.failed ? "error" : "loading"}
                      t={t}
                      emptyTitle=""
                      errorTitle={t("Could not check the WebUI status.")}
                      onRetry={() => void webSetup.refresh()}
                    >
                      {null}
                    </AsyncState>
                  </>
                )}
                {current === "mobileWebUi" && webSetup.status && (
                  <MobileWebUiSettings
                    status={webSetup.status}
                    localDevices={
                      state.connected &&
                      state.host?.publicKey ===
                        webSetup.status.localHost?.publicKey
                        ? state.devices
                        : undefined
                    }
                    refresh={webSetup.refresh}
                    failed={webSetup.failed}
                    language={language}
                    t={t}
                    mac={state.initial?.clientOs === "macos"}
                    onNestedBack={setChildBack}
                    onInviteFromHost={
                      host ? () => onSectionChange("devices") : undefined
                    }
                    onOpenDevices={
                      state.initial?.hosts.some(
                        (item) =>
                          item.publicKey ===
                          webSetup.status?.localHost?.publicKey,
                      )
                        ? (key) => {
                            if (host?.publicKey !== key)
                              void connection.selectHost(key);
                            onSectionChange("devices");
                          }
                        : undefined
                    }
                  />
                )}
                {native.isProductWeb && current === "browsers" && (
                  <WebBrowsersSettings
                    t={t}
                    language={language}
                    onNestedBack={setChildBack}
                  />
                )}

                {current === "devices" && host && (
                  <DevicesSettings
                    onOpenMobileWebUi={
                      webSetupSupported
                        ? () => onSectionChange("mobileWebUi")
                        : undefined
                    }
                    key={host.publicKey}
                    t={t}
                    language={language}
                    onNestedBack={setChildBack}
                  />
                )}
              </PageBody>
            </section>
          </div>
        </SettingsDirtyContext.Provider>

        <UnsavedChangesDialog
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
