import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { parseResponse } from "@iori/protocol";
import { readFolderHistory } from "./workspace/folder-history.ts";
import { ChevronDown } from "lucide-react";
import { Button } from "./components/ui/button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover.tsx";
import {
  FilesPane,
  missingWorkspaceMessage,
  WebFilesTabContext,
  type FilesViewState,
} from "./files/FilesPane.tsx";
import { FileTransferDialogs } from "./files/FileUploads.tsx";
import { QuickOpenDialog } from "./files/QuickOpenDialog.tsx";
import { fileTransfers } from "./files/transfers.ts";
import { useIsMobile } from "./hooks/use-mobile.ts";
import {
  OPEN_RADIX_LAYER_SELECTOR,
  useWebBack,
  WebBackDepth,
} from "./hooks/use-web-back.ts";
import { useWebViewport } from "./hooks/use-web-viewport.ts";
import { translator } from "./i18n.ts";
import { MiddleEllipsis } from "./MiddleEllipsis.tsx";
import { native } from "./native.ts";
import {
  PopoutConnection,
  missingHostMessage,
  useAppearance,
  useFilesShortcuts,
} from "./PopoutFilesApp.tsx";
import { randomUuid } from "./random-uuid.ts";
import { joinHostPath } from "./reading/local-file-manager.ts";
import {
  nativeReadingPositions,
  positionKey,
  type ReadingPositions,
} from "./reading/positions.ts";
import { ReadingError } from "./reading/ReadingError.tsx";
import { ReadingLoading } from "./reading/ReadingStates.tsx";
import { createReadingTransport } from "./reading/transport.ts";
import { mergeReadingViewPreferences } from "./reading/view-preferences.ts";
import { ReadingViewPreferencesProvider } from "./reading/view-preferences-context.tsx";
import {
  filesTabTitle,
  matchesFilesWorkspace,
  readFilesTab,
  saveFilesTab,
  type WebFilesTab,
} from "./web-files-tab.ts";
import { currentWebBrowserId } from "./web-session.ts";
import {
  basename,
  type FileOpenRequest,
  type WorkspaceSearchRequest,
} from "./workspace-panel.tsx";

/** This component mounts only after WebRegistrationGate authenticated this tab. */
export function WebFilesTabApp({ id }: { id: string | null }) {
  const [tab] = useState(() => {
    try {
      return readFilesTab(sessionStorage, id, currentWebBrowserId());
    } catch {
      return null;
    }
  });
  const locale = tab?.locale ?? navigator.language;
  const t = translator(locale);
  useAppearance(tab ?? { theme: "system", uiFontSize: 16, locale });
  const isMobile = useIsMobile();
  useWebViewport(isMobile);

  return (
    <main
      className="fixed inset-x-0 top-[var(--iori-viewport-top,0px)] flex h-[var(--iori-viewport-height,100dvh)] min-w-0 flex-col overflow-hidden bg-background text-foreground"
      data-iori-view="web-files-tab"
    >
      {tab ? (
        <WebFilesView initial={tab} isMobile={isMobile} />
      ) : (
        <ReadingError
          centered
          retryLabel={t("Reload")}
          onRetry={() => location.reload()}
        >
          {t("Could not restore this tab. Open Files again in iori.")}
        </ReadingError>
      )}
    </main>
  );
}

function useFilesConnection(tabRef: RefObject<WebFilesTab>) {
  const targetKey = tabRef.current.hostKey;
  const [connections] = useState(() => new PopoutConnection());
  const {
    connectedHosts: [hostKey],
    error: connectionError,
  } = useSyncExternalStore(connections.subscribe, connections.getSnapshot);
  const connectionId = hostKey && connections.connectionIdOf(hostKey);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let disposed = false;
    const stop = connections.start();
    fileTransfers.setConnections(connections);
    void Promise.all([
      native.initial(),
      native.loadView<string[]>("forgotten-hosts"),
    ])
      .then(([initial, forgotten]) => {
        if (disposed) return;
        const host = initial.hosts.find((item) => item.publicKey === targetKey);
        if (!host || forgotten?.includes(targetKey)) {
          setError(missingHostMessage);
          return;
        }
        connections.attach(host);
      })
      .catch(() => {
        if (!disposed) setError("Could not read this.");
      });
    return () => {
      disposed = true;
      stop();
    };
  }, [connections, targetKey]);

  // Resolve the original workspace on this tab's connection. Keep the pane
  // mounted during a reconnect so that edits and transfers remain live.
  useEffect(() => {
    if (!connectionId) return;
    let disposed = false;
    void readFolderHistory(async (params) => {
      const json = await native.request(
        connectionId,
        JSON.stringify({
          kind: "request",
          method: "folders.history",
          operationId: randomUuid(),
          params,
        }),
      );
      return parseResponse("folders.history", JSON.parse(json));
    }, tabRef.current.workspacePath)
      .then((response) => {
        if (disposed) return;
        if (!response) throw new Error();
        if (!response.ok) {
          setError(
            response.error.code === "not_registered"
              ? "not_registered"
              : response.error.code === "path_not_found"
                ? "path_not_found"
                : "Could not read this.",
          );
          return;
        }
        const { folders } = response.result;
        if (!matchesFilesWorkspace(tabRef.current, hostKey, folders)) {
          setError(missingWorkspaceMessage);
          return;
        }
        setError(undefined);
        setReady(true);
      })
      .catch(() => {
        if (!disposed && connections.connectionIdOf(hostKey) === connectionId)
          setError("Could not read this.");
      });
    return () => {
      disposed = true;
    };
  }, [connectionId, connections, hostKey, tabRef]);

  return { connections, ready, error: connectionError ?? error };
}

function WebFilesView({
  initial,
  isMobile,
}: {
  initial: WebFilesTab;
  isMobile: boolean;
}) {
  const [tab, setTab] = useState(initial);
  const { hostKey, root, standalone, externalFolder, locale, id } = tab;
  const tabRef = useRef(initial);
  const { connections, ready, error } = useFilesConnection(tabRef);
  const t = translator(locale);
  const transport = useMemo(
    () => createReadingTransport(hostKey, connections),
    [hostKey, connections],
  );
  const views = useRef(new Map<string, FilesViewState>());
  const save = useCallback((patch: Partial<WebFilesTab>) => {
    const next = { ...tabRef.current, ...patch };
    tabRef.current = next;
    setTab(next);
    try {
      saveFilesTab(sessionStorage, next);
    } catch {
      // A browser can disable storage after the tab has opened.
    }
  }, []);
  const positions = useMemo<ReadingPositions>(
    () => ({
      async load(key) {
        return (
          tabRef.current.positions[key] ?? nativeReadingPositions.load(key)
        );
      },
      async save(key, value) {
        const state = tabRef.current;
        save({ positions: { ...state.positions, [key]: value } });
      },
    }),
    [save],
  );
  const saveView = (view: FilesViewState) => {
    views.current.set(root, view);
    if (root !== tabRef.current.root) return;
    const keys = new Set(
      view.tabs.map((path) => positionKey(hostKey, root, path)),
    );
    save({
      view,
      positions: Object.fromEntries(
        Object.entries(tabRef.current.positions).filter(([key]) =>
          keys.has(key),
        ),
      ),
    });
  };
  const [openRequest, setOpenRequest] = useState<FileOpenRequest>();
  const [searchRequest, setSearchRequest] = useState<WorkspaceSearchRequest>();
  const sequence = useRef(0);
  const navigate = useCallback(
    (path?: string) => {
      const request = { id: ++sequence.current, tabId: id };
      if (path === undefined) setSearchRequest(request);
      else setOpenRequest({ ...request, path });
    },
    [id],
  );
  const { quickOpen, setQuickOpen } = useFilesShortcuts(
    ready && !standalone && error !== missingWorkspaceMessage,
    navigate,
  );
  const backToTree = useRef<() => boolean>(undefined);
  const back = useRef(() => {
    if (!document.querySelector(OPEN_RADIX_LAYER_SELECTOR))
      return backToTree.current?.() ?? false;
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        cancelable: true,
      }),
    );
    return true;
  });
  const depth = useWebBack(
    isMobile,
    !ready && !error && tab.view.detailOpen && !standalone,
    false,
    back,
  );

  const title = filesTabTitle(tab);
  useEffect(() => {
    document.title = title;
    return () => {
      document.title = "iori";
    };
  }, [title]);

  const failure = error && (
    <ReadingError
      centered={!ready}
      retryLabel={t("Reload")}
      onRetry={() => location.reload()}
    >
      {t(error)}
    </ReadingError>
  );
  if (!ready) return failure || <ReadingLoading label={t("Loading")} />;
  return (
    <WebBackDepth.Provider value={depth}>
      <ReadingViewPreferencesProvider
        value={tab.readingView}
        onChange={(patch) =>
          save({
            readingView: mergeReadingViewPreferences(tab.readingView, patch),
          })
        }
      >
        <FilesTabHeader tab={tab} />
        {error !== missingWorkspaceMessage && failure}
        <WebFilesTabContext.Provider
          value={{ source: tab, missing: error === missingWorkspaceMessage }}
        >
          <FilesPane
            hostLabel={tab.hostLabel}
            transport={transport}
            hostKey={hostKey}
            root={root}
            label={tab.label}
            standalone={standalone}
            externalFolder={externalFolder}
            worktrees={standalone || externalFolder ? [] : tab.worktrees}
            onSelectWorktree={(path) => {
              const choice = tab.worktrees.find((item) => item.path === path);
              if (!choice || choice.path === root) return;
              save({
                root: path,
                label: choice.label,
                view: views.current.get(path) ?? {
                  tabs: [],
                  expanded: [],
                  listOpen: true,
                  detailOpen: false,
                },
              });
            }}
            locale={locale}
            viewState={tab.view}
            onViewState={saveView}
            positions={positions}
            onBackHandler={(handler) => {
              backToTree.current = handler;
            }}
            openRequest={openRequest}
            onFileOpened={() => setOpenRequest(undefined)}
            searchRequest={searchRequest}
            onSearchRequestShown={() => setSearchRequest(undefined)}
          />
        </WebFilesTabContext.Provider>
        {!standalone && (
          <QuickOpenDialog
            open={quickOpen}
            onOpenChange={setQuickOpen}
            root={root}
            hostKey={hostKey}
            transport={transport}
            locale={locale}
            onSelect={navigate}
          />
        )}
        <FileTransferDialogs />
      </ReadingViewPreferencesProvider>
    </WebBackDepth.Provider>
  );
}

function FilesTabHeader({ tab }: { tab: WebFilesTab }) {
  const {
    hostLabel,
    root,
    worktreePath,
    standalone,
    externalFolder,
    view,
    worktrees,
  } = tab;
  const worktree = standalone || externalFolder ? worktreePath : root;
  const branch =
    worktrees.find((item) => item.path === worktree)?.label ??
    basename(worktree);
  const target =
    standalone?.absolutePath ??
    (view.active ? joinHostPath(root, view.active) : root);
  const name = basename(target);
  return (
    <header
      className="flex flex-none border-b border-border bg-sidebar"
      data-iori-part="files-tab-header"
    >
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            className="h-auto min-h-11 w-full min-w-0 justify-start gap-2 rounded-none px-3 py-1 text-left text-xs md:min-h-9 md:py-0 [@media(pointer:coarse)]:min-h-11"
          >
            <span className="grid min-w-0 flex-1 md:contents">
              <MiddleEllipsis
                text={name}
                className="min-w-0 overflow-hidden font-medium"
              />
              <span className="flex min-w-0 items-center gap-1 text-muted-foreground md:contents">
                {branch !== name && (
                  <>
                    <MiddleEllipsis
                      text={branch}
                      className="min-w-0 overflow-hidden"
                    />
                    <span aria-hidden="true" className="md:hidden">
                      ·
                    </span>
                  </>
                )}
                <MiddleEllipsis
                  text={hostLabel}
                  className="min-w-0 overflow-hidden"
                />
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className="ml-auto size-3.5 shrink-0"
            />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-fit max-w-[min(36rem,calc(100vw-1rem))] gap-1 [overflow-wrap:anywhere]"
        >
          <span>{target}</span>
          {target !== worktree && <span>{worktree}</span>}
          <span className="text-muted-foreground">{hostLabel}</span>
        </PopoverContent>
      </Popover>
    </header>
  );
}
