import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { SquareArrowOutDownLeft } from "lucide-react";
import { cn } from "cn";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import {
  FilesPane,
  type FilesFlush,
  type FilesViewState,
} from "./files/FilesPane.tsx";
import { FileTransferDialogs } from "./files/FileUploads.tsx";
import { fileTransfers } from "./files/transfers.ts";
import { translator } from "./i18n.ts";
import {
  hasWindowChrome,
  native,
  type ClientOs,
  type HostInfo,
} from "./native.ts";
import {
  MAIN_WINDOW_LABEL,
  POPOUT_FILES_LABEL,
  POPOUT_FILES_STATE_VIEW_KEY,
  parseMainToPopoutMessage,
  parsePopoutFilesPayload,
  type PopoutCloseBehavior,
  type PopoutFilesPayload,
  type PopoutToMainMessage,
  type SavedPopoutFilesState,
} from "./popout-files.ts";
import { revealInFileManagerLabelKey } from "./reading/local-file-manager.ts";
import {
  createReadingTransport,
  type HostConnections,
} from "./reading/transport.ts";
import type {
  FileOpenRequest,
  WorkspaceSearchRequest,
  WorktreeChoice,
} from "./workspace-panel.tsx";
import { WindowChrome } from "./WindowChrome.tsx";

const noop = () => undefined;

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
 * controller. It starts from the main window's connection, which the Client
 * process shares, and opens a connection of its own, to this Host only, when
 * that one is lost.
 */
class PopoutConnection implements HostConnections {
  #host?: HostInfo;
  #connectionId?: string;
  /** A connection this window opened itself, and so closes itself. */
  #owned?: string;
  #snapshot: { connectedHosts: string[] } = { connectedHosts: [] };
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

  attach(host: HostInfo, connectionId: string) {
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
          operationId: crypto.randomUUID(),
          params: {},
        }),
      )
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
    if (this.#owned) void native.disconnect(this.#owned).catch(noop);
    this.#owned = undefined;
    this.#host = undefined;
    this.#connectionId = undefined;
    this.#backoff = 1000;
    this.#publish();
  }

  #set(connectionId: string) {
    this.#connectionId = connectionId;
    this.#publish();
  }

  #publish() {
    this.#snapshot = {
      connectedHosts:
        this.#host && this.#connectionId ? [this.#host.publicKey] : [],
    };
    for (const listener of [...this.#listeners]) listener();
  }

  #lost(reason: string) {
    if (this.#owned === this.#connectionId) this.#owned = undefined;
    this.#connectionId = undefined;
    this.#publish();
    // A Host that no longer registers this device is not retried.
    if (reason !== "not_registered") void this.#reconnect(this.#attachment);
  }

  async #reconnect(attachment: number) {
    const host = this.#host;
    if (!host || attachment !== this.#attachment) return;
    try {
      const { connectionId } = await native.connect(host);
      if (attachment !== this.#attachment) {
        void native.disconnect(connectionId).catch(noop);
        return;
      }
      this.#owned = connectionId;
      this.#backoff = 1000;
      this.#set(connectionId);
    } catch {
      if (attachment !== this.#attachment) return;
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

type Appearance = { theme: string; uiFontSize: number; locale: string };

/** The Files View shown now, from the payload and what the main window has sent since. */
type Session = {
  /** Tells one shown tab from the next, even for the same Host and folder. */
  id: number;
  payload: PopoutFilesPayload;
  clientOs?: ClientOs;
  worktrees: WorktreeChoice[];
  openRequest?: FileOpenRequest;
  searchRequest?: WorkspaceSearchRequest;
};
/** undefined while loading; "unavailable" when there is nothing usable to show. */
type Shown = Session | "unavailable" | undefined;

function useAppearance({ theme, uiFontSize, locale }: Appearance) {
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
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle(
      "dark",
      theme === "dark" || (theme !== "light" && systemDark),
    );
    root.lang = locale.toLowerCase().startsWith("ja") ? "ja" : "en";
    root.style.fontSize = `${uiFontSize}px`;
  }, [theme, uiFontSize, locale, systemDark]);
}

/** The window a Files View moves to: the View itself, and the way back to the main window. */
export function PopoutFilesApp() {
  const [shown, setShown] = useState<Shown>();
  const [appearance, setAppearance] = useState<Appearance>(() => ({
    theme: "system",
    uiFontSize: 16,
    locale: navigator.language,
  }));
  const [closing, setClosing] = useState(false);
  const [stopPrompt, setStopPrompt] = useState<{
    answer: (stop: boolean) => void;
  }>();
  const [connections] = useState(() => new PopoutConnection());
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
    const initial = await native.initial().catch(() => undefined);
    if (id !== sessions.current) return;
    const host = initial?.hosts.find(
      (item) => item.publicKey === payload.hostKey,
    );
    if (!initial || !host) {
      connections.detach();
      setShown("unavailable");
      return;
    }
    live.current = id;
    viewStateRef.current = payload.initialViewState;
    closeBehaviorRef.current = payload.closeBehavior ?? "return";
    connections.attach(host, payload.connectionId);
    setAppearance({
      theme: payload.theme,
      uiFontSize: payload.uiFontSize,
      locale: payload.locale,
    });
    setShown({
      id,
      payload,
      clientOs: initial.clientOs,
      worktrees: payload.worktrees,
      openRequest: payload.openRequest,
    });
  };

  const reportViewState = useCallback((id: number, state: FilesViewState) => {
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
        if (!stop) return false;
        fileTransfers.cancelAll();
      }
      live.current = 0;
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
    if (message.kind === "preferences") {
      if (message.closeBehavior) {
        closeBehaviorRef.current = message.closeBehavior;
      }
      setAppearance({
        theme: message.theme,
        uiFontSize: message.uiFontSize,
        locale: message.locale,
      });
      return;
    }
    if (message.kind === "return-to-main" || message.kind === "close-tab") {
      void closeWindow(message.kind === "close-tab");
      return;
    }
    setShown((current) => {
      if (typeof current !== "object") return current;
      if (message.kind === "worktrees")
        return { ...current, worktrees: message.worktrees };
      if (message.request.tabId !== current.payload.tabId) return current;
      if (message.kind === "workspace-search")
        return { ...current, searchRequest: message.request };
      return { ...current, openRequest: message.request };
    });
  };

  // Another Files View moves to this window: the shown one goes back first.
  const onPayload = async (raw: string) => {
    const next = parsePopoutFilesPayload(raw);
    if (!next) return;
    const current = shownRef.current;
    if (typeof current === "object") {
      const { scopeKey, tabId, panelId } = current.payload;
      if (
        next.scopeKey === scopeKey &&
        next.tabId === tabId &&
        next.panelId === panelId
      )
        return;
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
      // Listen first, so that no Files View sent to this window is missed.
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
      if (disposed) return;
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
        <>
          <header
            className={cn(
              "relative z-[1] flex h-[var(--window-caption-height,35px)] flex-none items-center gap-2 border-b border-border bg-sidebar pl-3",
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
              size="sm"
              className="h-7 flex-none gap-1.5 px-2 text-xs"
              data-iori-action="popout-return-to-main"
              onClick={() => void closeWindow(false)}
            >
              <SquareArrowOutDownLeft aria-hidden="true" />
              {t("Move to Main Window")}
            </Button>
          </header>
          <div className="flex min-h-0 flex-1 flex-col">
            <PopoutFilesView
              key={shown.id}
              session={shown}
              locale={appearance.locale}
              connections={connections}
              viewState={viewStateRef.current}
              onViewState={reportViewState}
              registerFlush={registerFlush}
              onFileOpened={(id) =>
                setShown((current) =>
                  typeof current === "object" && current.openRequest?.id === id
                    ? { ...current, openRequest: undefined }
                    : current,
                )
              }
              onSearchRequestShown={(id) =>
                setShown((current) =>
                  typeof current === "object" &&
                  current.searchRequest?.id === id
                    ? { ...current, searchRequest: undefined }
                    : current,
                )
              }
            />
          </div>
          <FileTransferDialogs />
        </>
      )}
      {shown === "unavailable" && (
        <main className="grid min-h-0 flex-1 place-items-center p-6">
          <div className="grid justify-items-center gap-3 text-center">
            <p className="m-0 text-sm text-muted-foreground">
              {t("Could not load what this window should show.")}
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
        <DialogContent data-iori-dialog="popout-transfers">
          <DialogHeader>
            <DialogTitle>{t("Cancel file transfers?")}</DialogTitle>
            <DialogDescription>
              {t(
                "Files are still being transferred. Leaving this window cancels the transfers.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              data-iori-action="popout-transfers-keep"
              onClick={() => {
                stopPrompt?.answer(false);
                setStopPrompt(undefined);
              }}
            >
              {t("Keep Transferring")}
            </Button>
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
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PopoutFilesView({
  session,
  locale,
  connections,
  viewState,
  onViewState,
  registerFlush,
  onFileOpened,
  onSearchRequestShown,
}: {
  session: Session;
  locale: string;
  connections: HostConnections;
  viewState: unknown;
  onViewState: (id: number, state: FilesViewState) => void;
  registerFlush: (flush: FilesFlush | undefined) => void;
  onFileOpened: (id: number) => void;
  onSearchRequestShown: (id: number) => void;
}) {
  const { payload, clientOs } = session;
  const { scopeKey, hostKey, worktreePath } = payload;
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
  const external = payload.externalFolder;
  return (
    <FilesPane
      transport={transport}
      hostKey={hostKey}
      root={payload.file?.root ?? payload.cwd}
      label={payload.label}
      worktrees={external ? [] : session.worktrees}
      onSelectWorktree={(path) =>
        void send({ kind: "select-worktree", scopeKey, path })
      }
      locale={locale}
      viewState={viewState}
      onViewState={(state) => onViewState(session.id, state)}
      registerFlush={registerFlush}
      revealInFileManager={revealInFileManager}
      openRequest={session.openRequest}
      onFileOpened={onFileOpened}
      searchRequest={session.searchRequest}
      onSearchRequestShown={onSearchRequestShown}
      onFileHistory={
        external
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
        external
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
      onOpenTerminalInFolder={(absolutePath) =>
        void send({
          kind: "open-terminal-in-folder",
          scopeKey,
          worktreePath,
          absolutePath,
        })
      }
    />
  );
}
