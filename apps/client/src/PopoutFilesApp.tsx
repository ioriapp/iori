import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { responseSchema } from "@iori/protocol";
import { flushSync } from "react-dom";
import { SquareArrowOutDownLeft } from "lucide-react";
import { cn } from "cn";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import type { FilesAppearance } from "./files-appearance.ts";
import { FilesPane, type FilesFlush } from "./files/FilesPane.tsx";
import { QuickOpenDialog } from "./files/QuickOpenDialog.tsx";
import { FileTransferDialogs } from "./files/FileUploads.tsx";
import { fileTransfers } from "./files/transfers.ts";
import type { AgentTarget } from "./forge/AgentTargetPicker.tsx";
import { GitPane } from "./git/GitPane.tsx";
import { translator } from "./i18n.ts";
import {
  hasWindowChrome,
  native,
  type ClientOs,
  type HostInfo,
} from "./native.ts";
import { randomUuid } from "./random-uuid.ts";
import {
  MAIN_WINDOW_LABEL,
  POPOUT_FILES_LABEL,
  POPOUT_FILES_STATE_VIEW_KEY,
  parseMainToPopoutMessage,
  parsePopoutFilesPayload,
  samePopoutTarget,
  type PopoutCloseBehavior,
  type PopoutFilesPayload,
  type PopoutToMainMessage,
  type SavedPopoutFilesState,
} from "./popout-files.ts";
import { revealInFileManagerLabelKey } from "./reading/local-file-manager.ts";
import {
  DEFAULT_READING_VIEW_PREFERENCES,
  mergeReadingViewPreferences,
  type ReadingViewPreferences,
} from "./reading/view-preferences.ts";
import { ExternalEditorContext } from "./external-editor/menu-actions.tsx";
import { externalEditorStore } from "./external-editor/store.ts";
import { ExternalEditorDialog } from "./external-editor/ExternalEditorDialog.tsx";
import { ReadingViewPreferencesProvider } from "./reading/view-preferences-context.tsx";
import {
  createReadingTransport,
  type HostConnections,
} from "./reading/transport.ts";
import type {
  DiffOpenRequest,
  FileHistoryRequest,
  FileOpenRequest,
  GitOpenRequest,
  OpenFile,
  WorkspaceSearchRequest,
  WorktreeChoice,
} from "./workspace-panel.tsx";
import { WindowChrome } from "./WindowChrome.tsx";

const noop = () => undefined;

export const missingHostMessage =
  "This Host is no longer in the Host list. Open iori to check your Hosts.";

const destroyWindow = () =>
  native
    .destroyCurrentWindow()
    .catch(() => native.popoutClose(POPOUT_FILES_LABEL));

const send = (message: PopoutToMainMessage) =>
  native
    .popoutEmit(
      MAIN_WINDOW_LABEL,
      "native://popout-to-main",
      JSON.stringify(message),
    )
    .catch(noop);

/**
 * One Host's connection in a window that does not run the shell's connection
 * controller. The Client process keeps one connection per Host for all its
 * windows: this one starts from the main window's, asks for the Host's
 * connection again when that one is lost, and never closes it, because the main
 * window may be using it.
 */
export class PopoutConnection implements HostConnections {
  #host?: HostInfo;
  #connectionId?: string;
  #snapshot: { connectedHosts: string[]; error?: string } = {
    connectedHosts: [],
  };
  readonly #listeners = new Set<() => void>();
  #retry?: ReturnType<typeof setTimeout>;
  #backoff = 1000;
  /** Counts hosts attached, so that a late answer for an earlier one is dropped. */
  #attachment = 0;

  getSnapshot = () => this.#snapshot;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  connectionIdOf = (hostKey: string) =>
    hostKey === this.#host?.publicKey ? this.#connectionId : undefined;

  /** Follows disconnections until the returned function is called. */
  start() {
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void native
      .onDisconnected(({ connectionId, reason }) => {
        if (connectionId !== this.#connectionId) return;
        this.#lost(reason);
      })
      .then((stop) => {
        if (stopped) stop();
        else unlisten = stop;
      })
      .catch(noop);
    return () => {
      stopped = true;
      unlisten?.();
      this.detach();
    };
  }

  attach(host: HostInfo, connectionId = "") {
    this.detach();
    this.#host = host;
    const attachment = this.#attachment;
    if (!connectionId) {
      void this.#reconnect(attachment);
      return;
    }
    this.#set(connectionId);
    // The connection may have ended before this window listened for that.
    void native
      .request(
        connectionId,
        JSON.stringify({
          kind: "request",
          method: "host.info",
          operationId: randomUuid(),
          params: {},
        }),
      )
      .then((json) => {
        if (
          attachment !== this.#attachment ||
          this.#connectionId !== connectionId
        )
          return;
        const response = responseSchema.parse(JSON.parse(json));
        if (!response.ok && response.error.code === "not_registered")
          this.#lost(response.error.code);
      })
      .catch(() => {
        if (
          attachment === this.#attachment &&
          this.#connectionId === connectionId
        )
          this.#lost("unreachable");
      });
  }

  detach() {
    this.#attachment++;
    clearTimeout(this.#retry);
    this.#retry = undefined;
    this.#host = undefined;
    this.#connectionId = undefined;
    this.#backoff = 1000;
    this.#publish();
  }

  #set(connectionId: string) {
    this.#connectionId = connectionId;
    this.#publish();
  }

  #publish(error?: string) {
    this.#snapshot = {
      error,
      connectedHosts:
        this.#host && this.#connectionId ? [this.#host.publicKey] : [],
    };
    for (const listener of [...this.#listeners]) listener();
  }

  #lost(reason: string) {
    this.#connectionId = undefined;
    this.#publish(reason === "not_registered" ? reason : undefined);
    // A Host that no longer registers this device is not retried.
    if (reason !== "not_registered") void this.#reconnect(this.#attachment);
  }

  async #reconnect(attachment: number) {
    const host = this.#host;
    if (!host || attachment !== this.#attachment) return;
    try {
      const { connectionId } = await native.connect(host);
      if (attachment !== this.#attachment) return;
      this.#backoff = 1000;
      this.#set(connectionId);
    } catch (error) {
      if (attachment !== this.#attachment) return;
      if (
        error === "not_registered" ||
        (error instanceof Error && error.message === "not_registered")
      ) {
        this.#lost("not_registered");
        return;
      }
      this.#publish(
        "Could not connect to the Host. Check that the Host is running, then try again.",
      );
      const delay = Math.min(
        10000,
        this.#backoff * (0.8 + Math.random() * 0.4),
      );
      this.#backoff = Math.min(10000, this.#backoff * 1.6);
      this.#retry = setTimeout(() => {
        this.#retry = undefined;
        void this.#reconnect(attachment);
      }, delay);
    }
  }
}

/** The View shown now, from the payload and what the main window has sent since. */
type Session = {
  /** Tells one shown tab from the next, even for the same Host and folder. */
  id: number;
  payload: PopoutFilesPayload;
  clientOs?: ClientOs;
  worktrees: WorktreeChoice[];
  openRequest?: FileOpenRequest;
  searchRequest?: WorkspaceSearchRequest;
  agentTargets: AgentTarget[];
  fileHistoryRequest?: FileHistoryRequest;
  diffOpenRequest?: DiffOpenRequest;
  gitOpenRequest?: GitOpenRequest;
};
type RequestName =
  | "openRequest"
  | "searchRequest"
  | "fileHistoryRequest"
  | "diffOpenRequest"
  | "gitOpenRequest";
/** undefined while loading; "unavailable" when there is nothing usable to show. */
type Shown = Session | "unavailable" | "missingHost" | undefined;

export function useAppearance({
  theme,
  uiFontSize,
  locale,
  density = "standard",
}: FilesAppearance) {
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle(
      "dark",
      theme === "dark" || (theme !== "light" && systemDark),
    );
    root.lang = locale.toLowerCase().startsWith("ja") ? "ja" : "en";
    root.style.fontSize = `${uiFontSize}px`;
    root.dataset.ioriDensity = density;
  }, [theme, uiFontSize, locale, density, systemDark]);
}

/** The window a View moves to: the View itself, and the way back to the main window. */
export function PopoutFilesApp() {
  const [shown, setShown] = useState<Shown>();
  const [appearance, setAppearance] = useState<FilesAppearance>(() => ({
    theme: "system",
    uiFontSize: 16,
    density: "standard",
    locale: navigator.language,
  }));
  const [defaultEditorId, setDefaultEditorId] = useState<string>();
  const editorSave = useRef<
    { id: number; finish: (ok: boolean) => void } | undefined
  >(undefined);
  const insertions = useRef(new Map<string, (ok: boolean) => void>());
  const sendComments = (scopeKey: string, text: string, terminalId?: string) =>
    new Promise<boolean>((finish) => {
      const id = randomUuid();
      insertions.current.set(id, finish);
      void native
        .popoutEmit(
          MAIN_WINDOW_LABEL,
          "native://popout-to-main",
          JSON.stringify({
            kind: "send-text-to-terminal",
            id,
            scopeKey,
            text,
            terminalId,
          } satisfies PopoutToMainMessage),
        )
        .catch(() => {
          insertions.current.delete(id);
          finish(false);
        });
    });
  const editorSequence = useRef(0);
  const saveDefault = (editorId: string) =>
    new Promise<boolean>((finish) => {
      const id = ++editorSequence.current;
      editorSave.current = { id, finish };
      void native
        .popoutEmit(
          MAIN_WINDOW_LABEL,
          "native://popout-to-main",
          JSON.stringify({
            kind: "external-editor-default",
            editorId,
            id,
          } satisfies PopoutToMainMessage),
        )
        .catch(() => finish(false));
    });
  useEffect(
    () =>
      externalEditorStore.setOpenSettings(
        (target) => void send({ kind: "external-editor-settings", target }),
      ),
    [],
  );
  useEffect(
    () =>
      externalEditorStore.onDestinationSaved(
        (hostKey) =>
          void send({ kind: "external-editor-ssh-changed", hostKey }),
      ),
    [],
  );
  const [readingView, setReadingView] = useState(
    DEFAULT_READING_VIEW_PREFERENCES,
  );
  const changeReadingViewPreferences = useCallback(
    (patch: Partial<ReadingViewPreferences>) => {
      setReadingView((current) => mergeReadingViewPreferences(current, patch));
      void send({ kind: "reading-view-preferences", patch });
    },
    [],
  );
  const [closing, setClosing] = useState(false);
  // Local requests use a different sequence from those arriving from the main window.
  const localSequence = useRef(0);
  const navigateFiles = useCallback((path?: string) => {
    const id = --localSequence.current;
    setShown((current) => {
      if (typeof current !== "object") return current;
      const { tabId } = current.payload;
      return path === undefined
        ? { ...current, searchRequest: { tabId, id } }
        : { ...current, openRequest: { tabId, id, path } };
    });
  }, []);
  const [stopPrompt, setStopPrompt] = useState<{
    answer: (stop: boolean) => void;
  }>();
  const [connections] = useState(() => new PopoutConnection());
  const { error: connectionError } = useSyncExternalStore(
    connections.subscribe,
    connections.getSnapshot,
  );
  const transferState = useSyncExternalStore(fileTransfers.subscribe, () =>
    fileTransfers.isSavingZip()
      ? "saving"
      : fileTransfers.hasActive()
        ? "active"
        : "idle",
  );
  const savingZip = transferState === "saving";
  useEffect(() => {
    if (transferState !== "idle" || !stopPrompt) return;
    stopPrompt.answer(false);
    setStopPrompt(undefined);
  }, [stopPrompt, transferState]);
  useAppearance(appearance);
  const t = translator(appearance.locale);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const flushRef = useRef<FilesFlush | undefined>(undefined);
  const registerFlush = useCallback((flush: FilesFlush | undefined) => {
    flushRef.current = flush;
  }, []);
  const viewStateRef = useRef<unknown>(undefined);
  const closeBehaviorRef = useRef<PopoutCloseBehavior>("return");
  const sessions = useRef(0);
  /** The session whose View state is still reported; 0 once it has been given back. */
  const live = useRef(0);
  const leaving = useRef(false);

  const show = async (payload: PopoutFilesPayload) => {
    const id = ++sessions.current;
    setReadingView(payload.readingView ?? DEFAULT_READING_VIEW_PREFERENCES);
    setAppearance({
      theme: payload.theme,
      uiFontSize: payload.uiFontSize,
      density: payload.density,
      locale: payload.locale,
    });
    const [initial, forgotten] = await Promise.all([
      native.initial(),
      native.loadView<string[]>("forgotten-hosts"),
    ]).catch(() => [undefined, undefined] as const);
    if (id !== sessions.current) return;
    const host = initial?.hosts.find(
      (item) => item.publicKey === payload.hostKey,
    );
    if (!initial || !host || forgotten?.includes(payload.hostKey)) {
      connections.detach();
      setShown(initial ? "missingHost" : "unavailable");
      return;
    }
    externalEditorStore.closeDialog();
    void externalEditorStore.initialize(initial.clientOs);
    if (!payload.isLocalHost)
      void externalEditorStore.loadHostSshDestination(payload.hostKey, true);
    setDefaultEditorId(payload.externalEditor);
    live.current = id;
    viewStateRef.current = payload.initialViewState;
    closeBehaviorRef.current = payload.closeBehavior ?? "return";
    connections.attach(host, payload.connectionId);
    flushSync(() =>
      setShown({
        id,
        payload,
        clientOs: initial.clientOs,
        worktrees: payload.worktrees,
        openRequest: payload.openRequest,
        agentTargets: payload.agentTargets ?? [],
        fileHistoryRequest: payload.fileHistoryRequest,
        diffOpenRequest: payload.diffOpenRequest,
        gitOpenRequest: payload.gitOpenRequest,
      }),
    );
    await send({ kind: "shown", payload });
  };

  const reportViewState = useCallback((id: number, state: unknown) => {
    const current = shownRef.current;
    if (id !== live.current || typeof current !== "object") return;
    const { scopeKey, tabId, panelId } = current.payload;
    viewStateRef.current = state;
    const saved: SavedPopoutFilesState = {
      scopeKey,
      tabId,
      panelId,
      state,
      updatedAt: Date.now(),
    };
    void native.saveView(POPOUT_FILES_STATE_VIEW_KEY, saved).catch(noop);
    void send({ kind: "view-state", scopeKey, tabId, panelId, state });
  }, []);

  /**
   * Gives the shown View back to the main window: saves what is pending, asks
   * before dropping file transfers, and tells the main window where it left
   * off. True when there is nothing left here to keep, so the window may close;
   * false when it stays as it is.
   */
  const leave = async (closeTab: boolean) => {
    const current = shownRef.current;
    if (typeof current !== "object" || live.current === 0) return true;
    if (leaving.current) return false;
    leaving.current = true;
    try {
      const flushed = flushRef.current
        ? await flushRef.current()
        : { ok: true, viewState: viewStateRef.current };
      if (!flushed.ok) {
        void native.popoutFocus(POPOUT_FILES_LABEL).catch(noop);
        return false;
      }
      if (fileTransfers.hasActive()) {
        void native.popoutFocus(POPOUT_FILES_LABEL).catch(noop);
        const stop = await new Promise<boolean>((answer) =>
          setStopPrompt({ answer }),
        );
        if (!stop || fileTransfers.isSavingZip()) return false;
        fileTransfers.cancelAll();
      }
      live.current = 0;
      for (const finish of insertions.current.values()) finish(false);
      insertions.current.clear();
      const { scopeKey, tabId, panelId } = current.payload;
      const saved: SavedPopoutFilesState = {
        scopeKey,
        tabId,
        panelId,
        state: flushed.viewState,
        updatedAt: Date.now(),
      };
      await native.saveView(POPOUT_FILES_STATE_VIEW_KEY, saved).catch(noop);
      await send({
        kind: "returning",
        scopeKey,
        tabId,
        panelId,
        state: flushed.viewState,
        ...(closeTab ? { closeTab } : {}),
      });
      return true;
    } finally {
      leaving.current = false;
    }
  };

  // The View unmounts first, so that its watches on the shared connection end.
  const release = () => {
    flushSync(() => setClosing(true));
    connections.detach();
  };

  const closeWindow = async (closeTab: boolean) => {
    if (!(await leave(closeTab))) return;
    release();
    await destroyWindow();
  };

  const onMain = (raw: string) => {
    const message = parseMainToPopoutMessage(raw);
    if (!message) return;
    if (message.kind === "terminal-text-result") {
      insertions.current.get(message.id)?.(message.ok);
      insertions.current.delete(message.id);
      return;
    }
    if (message.kind === "external-editor-saved") {
      if (editorSave.current?.id === message.id) {
        editorSave.current.finish(message.ok);
        editorSave.current = undefined;
      }
      return;
    }
    if (message.kind === "external-editor-ssh-changed") {
      void externalEditorStore.loadHostSshDestination(message.hostKey, true);
      return;
    }
    if (message.kind === "preferences") {
      setDefaultEditorId(message.externalEditor);
      const current = shownRef.current;
      if (
        typeof current === "object" &&
        current.payload.hostKey === message.hostKey
      ) {
        const { isLocalHost, hostOs, installerSshDestination } = message;
        // An absent Host has been removed in the main window.
        void externalEditorStore.initialize(
          isLocalHost === undefined ? undefined : current.clientOs,
        );
        if (isLocalHost === false)
          void externalEditorStore.loadHostSshDestination(message.hostKey);
        setShown((session) =>
          typeof session === "object" && session.id === current.id
            ? {
                ...session,
                payload: {
                  ...session.payload,
                  isLocalHost,
                  hostOs,
                  installerSshDestination,
                },
              }
            : session,
        );
      }
      if (message.readingView) setReadingView(message.readingView);
      if (message.closeBehavior) {
        closeBehaviorRef.current = message.closeBehavior;
      }
      setAppearance({
        theme: message.theme,
        uiFontSize: message.uiFontSize,
        density: message.density,
        locale: message.locale,
      });
      return;
    }
    if (message.kind === "return-to-main" || message.kind === "close-tab") {
      const current = shownRef.current;
      if (
        typeof current === "object" &&
        live.current === current.id &&
        samePopoutTarget(current.payload, message)
      )
        void closeWindow(message.kind === "close-tab");
      return;
    }
    setShown((current) => {
      if (typeof current !== "object") return current;
      if (message.kind === "worktrees")
        return { ...current, worktrees: message.worktrees };
      if (message.kind === "agent-targets")
        return { ...current, agentTargets: message.agentTargets };
      if (message.request.tabId !== current.payload.tabId) return current;
      if (message.kind === "workspace-search")
        return { ...current, searchRequest: message.request };
      if (message.kind === "file-history")
        return { ...current, fileHistoryRequest: message.request };
      if (message.kind === "open-diff")
        return { ...current, diffOpenRequest: message.request };
      if (message.kind === "open-git")
        return { ...current, gitOpenRequest: message.request };
      return { ...current, openRequest: message.request };
    });
  };

  // A request the View has handled is not handed to it again.
  const requestShown = (name: RequestName, id: number) =>
    setShown((current) =>
      typeof current === "object" && current[name]?.id === id
        ? { ...current, [name]: undefined }
        : current,
    );

  // Another View moves to this window: the shown one goes back first.
  const onPayload = async (raw: string) => {
    const next = parsePopoutFilesPayload(raw);
    if (!next) return;
    const current = shownRef.current;
    if (typeof current === "object") {
      if (samePopoutTarget(next, current.payload)) return;
      if (!(await leave(false))) return;
    }
    await show(next);
  };

  // The window closing by itself: it stays unless the View was given back.
  const closeRequested = async () => {
    if (!(await leave(closeBehaviorRef.current === "close"))) return false;
    release();
    return true;
  };

  const handlers = useRef({ onMain, onPayload, closeRequested, show });
  handlers.current = { onMain, onPayload, closeRequested, show };
  useEffect(() => {
    fileTransfers.setConnections(connections);
    let disposed = false;
    const stops: (() => void)[] = [connections.start()];
    const keep = (stop: () => void) => {
      if (disposed) stop();
      else stops.push(stop);
    };
    void (async () => {
      // Listen first, so that no View sent to this window is missed.
      await Promise.all([
        native
          .onPopoutEvent("native://main-to-popout", (raw) =>
            handlers.current.onMain(raw),
          )
          .then(keep),
        native
          .onPopoutEvent(
            "native://popout-payload",
            (raw) => void handlers.current.onPayload(raw),
          )
          .then(keep),
        native
          .onCurrentWindowCloseRequested(() =>
            handlers.current.closeRequested(),
          )
          .then(keep),
      ]);
      const payload = parsePopoutFilesPayload(
        await native.popoutGetPayload(POPOUT_FILES_LABEL),
      );
      if (disposed || sessions.current !== 0) return;
      if (payload) await handlers.current.show(payload);
      else setShown("unavailable");
    })().catch(() => {
      if (!disposed) setShown("unavailable");
    });
    return () => {
      disposed = true;
      for (const stop of stops.splice(0)) stop();
    };
  }, [connections]);

  return (
    <div
      className={cn(
        "relative flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground",
        hasWindowChrome && "has-window-chrome",
      )}
      data-iori-view="popout-files"
    >
      <WindowChrome t={t} />
      {typeof shown === "object" && !closing && (
        <ExternalEditorContext.Provider
          value={{
            hosts: new Map([[shown.payload.hostKey, shown.payload]]),
            defaultEditorId,
          }}
        >
          <ExternalEditorDialog t={t} onDefaultEditorChange={saveDefault} />
          <ReadingViewPreferencesProvider
            value={readingView}
            onChange={changeReadingViewPreferences}
          >
            <header
              className={cn(
                "relative z-1 flex h-[var(--window-caption-height,35px)] flex-none items-center gap-2 border-b border-border bg-sidebar pl-3",
                hasWindowChrome
                  ? "pr-[var(--window-controls-width,138px)]"
                  : "pr-1.5",
              )}
              data-tauri-drag-region={hasWindowChrome ? true : undefined}
              data-iori-part="popout-header"
            >
              <span
                className="flex min-w-0 flex-1 items-baseline gap-2 text-xs"
                title={`${shown.payload.hostLabel} · ${shown.payload.label}`}
                data-tauri-drag-region={hasWindowChrome ? true : undefined}
              >
                <span className="pointer-events-none min-w-0 truncate font-medium text-foreground">
                  {shown.payload.label}
                </span>
                <span className="pointer-events-none min-w-0 truncate text-muted-foreground">
                  {shown.payload.hostLabel}
                </span>
              </span>
              <Button
                variant="ghost"
                className="h-7 flex-none gap-1.5 px-2 text-xs"
                data-iori-action="popout-return-to-main"
                onClick={() => void closeWindow(false)}
              >
                <SquareArrowOutDownLeft aria-hidden="true" />
                {t("Move to Main Window")}
              </Button>
            </header>
            {connectionError && (
              <p
                className="border-b border-status-failed-border bg-status-failed-bg/35 px-3 py-1.5 text-xs"
                role="alert"
              >
                {t(connectionError)}
              </p>
            )}
            <div className="flex min-h-0 flex-1 flex-col">
              <PopoutFilesView
                key={shown.id}
                session={shown}
                locale={appearance.locale}
                connections={connections}
                viewState={viewStateRef.current}
                onViewState={reportViewState}
                registerFlush={registerFlush}
                sendComments={sendComments}
                onRequestShown={requestShown}
                onNavigateFiles={navigateFiles}
              />
            </div>
            <FileTransferDialogs />
          </ReadingViewPreferencesProvider>
        </ExternalEditorContext.Provider>
      )}
      {(shown === "unavailable" || shown === "missingHost") && (
        <main className="grid min-h-0 flex-1 place-items-center p-6">
          <div className="grid justify-items-center gap-3 text-center">
            <p className="m-0 text-sm text-muted-foreground">
              {t(
                shown === "missingHost"
                  ? missingHostMessage
                  : "Could not load what this window should show.",
              )}
            </p>
            <Button variant="outline" onClick={() => void destroyWindow()}>
              {t("Close")}
            </Button>
          </div>
        </main>
      )}
      <Dialog
        open={Boolean(stopPrompt)}
        onOpenChange={(open) => {
          if (open) return;
          stopPrompt?.answer(false);
          setStopPrompt(undefined);
        }}
      >
        <DialogContent frame="work-compact" data-iori-dialog="popout-transfers">
          <DialogHeader>
            <DialogTitle>
              {t(savingZip ? "Saving the ZIP file" : "Cancel file transfers?")}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            <DialogDescription>
              {t(
                savingZip
                  ? "Saving cannot be canceled. Wait for the ZIP file to finish saving, then close this window."
                  : "Files are still being transferred. Leaving this window cancels the transfers.",
              )}
            </DialogDescription>
          </DialogBody>
          <DialogFooter>
            <Button
              variant="outline"
              data-iori-action="popout-transfers-keep"
              onClick={() => {
                stopPrompt?.answer(false);
                setStopPrompt(undefined);
              }}
            >
              {t(savingZip ? "Close" : "Keep Transferring")}
            </Button>
            {!savingZip && (
              <Button
                variant="destructive"
                data-iori-action="popout-transfers-cancel"
                onClick={() => {
                  stopPrompt?.answer(true);
                  setStopPrompt(undefined);
                }}
              >
                {t("Cancel Transfers")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function useFilesShortcuts(
  enabled: boolean,
  onNavigateFiles: (path?: string) => void,
) {
  const [quickOpen, setQuickOpen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.altKey ||
        !(event.ctrlKey || event.metaKey)
      )
        return;
      const key = event.key.toLowerCase();
      if (key === "p" && !event.shiftKey) {
        event.preventDefault();
        setQuickOpen(true);
      } else if (key === "f" && event.shiftKey) {
        event.preventDefault();
        onNavigateFiles();
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [enabled, onNavigateFiles]);
  return { quickOpen, setQuickOpen };
}

function PopoutFilesView({
  session,
  locale,
  connections,
  viewState,
  onViewState,
  registerFlush,
  sendComments,
  onRequestShown,
  onNavigateFiles,
}: {
  session: Session;
  locale: string;
  connections: HostConnections;
  viewState: unknown;
  onViewState: (id: number, state: unknown) => void;
  sendComments: (
    scopeKey: string,
    text: string,
    terminalId?: string,
  ) => Promise<boolean>;
  registerFlush: (flush: FilesFlush | undefined) => void;
  onRequestShown: (name: RequestName, id: number) => void;
  onNavigateFiles: (path?: string) => void;
}) {
  const { payload, clientOs } = session;
  const { scopeKey, hostKey, worktreePath } = payload;
  const viewKind = payload.viewKind ?? "files";
  const transport = useMemo(
    () => createReadingTransport(hostKey, connections),
    [hostKey, connections],
  );
  const revealInFileManager = useMemo(
    () =>
      payload.revealInFileManager && clientOs
        ? {
            labelKey: revealInFileManagerLabelKey(clientOs),
            open: native.revealInFileManager,
          }
        : undefined,
    [payload.revealInFileManager, clientOs],
  );
  const { quickOpen, setQuickOpen } = useFilesShortcuts(
    viewKind === "files",
    onNavigateFiles,
  );

  const selectWorktree = (path: string) =>
    void send({ kind: "select-worktree", scopeKey, path });
  const openFileInMain = (file: OpenFile, standalone?: boolean) =>
    void send({ kind: "open-file-in-main", scopeKey, file, standalone });
  if (viewKind === "git")
    return (
      <GitPane
        registerFlush={registerFlush}
        transport={transport}
        hostKey={hostKey}
        root={payload.cwd}
        label={payload.label}
        worktrees={session.worktrees}
        onSelectWorktree={selectWorktree}
        locale={locale}
        visible
        viewState={payload.initialViewState}
        onViewState={(state) => onViewState(session.id, state)}
        fileHistoryRequest={session.fileHistoryRequest}
        onFileHistoryShown={(id) => onRequestShown("fileHistoryRequest", id)}
        diffOpenRequest={session.diffOpenRequest}
        onDiffOpened={(id) => onRequestShown("diffOpenRequest", id)}
        gitOpenRequest={session.gitOpenRequest}
        onGitOpened={(id) => onRequestShown("gitOpenRequest", id)}
        onOpenFile={openFileInMain}
        agentTargets={session.agentTargets}
        onSendTextToTerminal={
          session.agentTargets.length > 0
            ? (text, terminalId) => sendComments(scopeKey, text, terminalId)
            : undefined
        }
      />
    );
  const standalone = viewKind === "file" ? payload.file : undefined;
  const external = payload.externalFolder;
  return (
    <>
      <FilesPane
        hostLabel={payload.hostLabel}
        transport={transport}
        hostKey={hostKey}
        root={payload.file?.root ?? payload.cwd}
        label={payload.label}
        standalone={standalone}
        externalFolder={external}
        onOpenFile={standalone ? openFileInMain : undefined}
        worktrees={external || standalone ? [] : session.worktrees}
        onSelectWorktree={selectWorktree}
        locale={locale}
        viewState={viewState}
        onViewState={(state) => onViewState(session.id, state)}
        registerFlush={registerFlush}
        revealInFileManager={revealInFileManager}
        openRequest={session.openRequest}
        onFileOpened={(id) => onRequestShown("openRequest", id)}
        searchRequest={standalone ? undefined : session.searchRequest}
        onSearchRequestShown={
          standalone ? undefined : (id) => onRequestShown("searchRequest", id)
        }
        onFileHistory={
          external || standalone
            ? undefined
            : (absolutePath) =>
                void send({
                  kind: "file-history",
                  scopeKey,
                  worktreePath,
                  absolutePath,
                })
        }
        onOpenDiff={
          external || standalone
            ? undefined
            : (path) =>
                void send({ kind: "open-diff", scopeKey, worktreePath, path })
        }
        onSendPathToTerminal={(absolutePath) =>
          void send({
            kind: "send-path-to-terminal",
            scopeKey,
            worktreePath,
            absolutePath,
          })
        }
        onOpenTerminalInFolder={
          standalone
            ? undefined
            : (absolutePath) =>
                void send({
                  kind: "open-terminal-in-folder",
                  scopeKey,
                  worktreePath,
                  absolutePath,
                })
        }
      />
      {viewKind === "files" && (
        <QuickOpenDialog
          open={quickOpen}
          onOpenChange={setQuickOpen}
          root={payload.cwd}
          hostKey={hostKey}
          transport={transport}
          locale={locale}
          onSelect={onNavigateFiles}
        />
      )}
    </>
  );
}
