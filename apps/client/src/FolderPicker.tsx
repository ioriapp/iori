import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Folder, FolderPlus, TriangleAlert } from "lucide-react";
import {
  isValidFolderName,
  type CliProjectCandidate,
  type CliSummary,
  type FolderEntry,
  type HostInfo,
} from "@iori/protocol";
import { cn } from "cn";
import { isWindowsHostPath } from "./host-path.ts";
import { connection } from "./connection.ts";
import { CliIcon } from "./CliIcon.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { Spinner } from "./components/ui/spinner.tsx";
import { Kbd } from "./components/ui/kbd.tsx";
import { Button } from "./components/ui/button.tsx";
import { InputGroupInput } from "./components/ui/input-group.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "./components/ui/tabs.tsx";
import {
  Command,
  CommandInput,
  CommandInputGroup,
  CommandItem,
  CommandList,
} from "./components/ui/command.tsx";
import {
  Dialog,
  dialogScrollClass,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";

type FolderPickerProps = {
  purpose?: "open" | "select";
  t: (key: string) => string;
  hosts: HostInfo[];
  hostKey?: string;
  clis?: CliSummary[];
  onHostChange: (hostKey: string) => void;
  onClose: () => void;
  onOpen: (hostKey: string, path: string) => Promise<string | undefined>;
};

type FolderTab = "recent" | "browse";
const tabStorageKey = "iori.folderPickerTab";
const folderListClass =
  "min-h-5 max-h-none flex-1 border-y border-border [overflow-anchor:none] [@container(height<8.5rem)]:flex-none [@container(height<8.5rem)]:overflow-visible";

function savedTab(): FolderTab {
  try {
    return localStorage.getItem(tabStorageKey) === "browse"
      ? "browse"
      : "recent";
  } catch {
    return "recent";
  }
}

function splitPath(path: string, windows: boolean) {
  const end = windows
    ? Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))
    : path.lastIndexOf("/");
  return { parentPath: path.slice(0, end + 1), name: path.slice(end + 1) };
}

export function FolderPicker(props: FolderPickerProps) {
  return (
    <Dialog
      open={Boolean(props.hostKey)}
      onOpenChange={(value) => !value && props.onClose()}
    >
      {props.hostKey && (
        <FolderPickerContent
          key={props.hostKey}
          {...props}
          hostKey={props.hostKey}
        />
      )}
    </Dialog>
  );
}

function FolderClis({
  cliIds,
  clis,
  hostKey,
}: {
  cliIds: string[];
  clis: CliSummary[];
  hostKey: string;
}) {
  const folderClis = cliIds
    .map((id) => clis.find((cli) => cli.id === id))
    .filter((cli) => cli !== undefined);
  if (folderClis.length === 0) return null;

  const single = folderClis.length === 1;
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground",
        single && "max-w-1/3",
      )}
    >
      {folderClis.map((cli) => (
        <span
          key={cli.id}
          title={cli.name}
          className="flex min-w-0 items-center gap-1"
        >
          <CliIcon cli={cli} hostKey={hostKey} size={14} />
          <span className={single ? "truncate" : "sr-only"}>{cli.name}</span>
        </span>
      ))}
    </span>
  );
}

function FolderPickerContent({
  t,
  hosts,
  hostKey,
  clis,
  onHostChange,
  onClose,
  onOpen,
  purpose = "open",
}: FolderPickerProps & { hostKey: string }) {
  const state = useSyncExternalStore(
    connection.subscribe,
    connection.getSnapshot,
  );
  const connectionFailure =
    "Could not connect to the Host. Check that the Host is running, then try again.";
  const browseFailure = () =>
    !connection.getSnapshot().connectedHosts.includes(hostKey)
      ? connectionFailure
      : "Could not browse Host folders. Retry.";
  const [connecting, setConnecting] = useState(false);
  const [input, setInput] = useState("");
  const [windows, setWindows] = useState(
    () => hosts.find((host) => host.publicKey === hostKey)?.os === "Windows",
  );
  const [ready, setReady] = useState(false);
  const [entries, setEntries] = useState<FolderEntry[]>([]);
  const [suggestions, setSuggestions] = useState<CliProjectCandidate[]>();
  const [fetchedClis, setFetchedClis] = useState<CliSummary[]>([]);
  const needsClis = !clis?.length;
  const resolvedClis = clis?.length ? clis : fetchedClis;
  const [tab, setTab] = useState<FolderTab>(savedTab);
  const [suggestionsError, setSuggestionsError] = useState("");
  const [suggestionsRetry, setSuggestionsRetry] = useState(0);
  const [search, setSearch] = useState("");
  const [recentError, setRecentError] = useState("");
  const [pendingCreate, setPendingCreate] = useState<{
    parentPath: string;
    name: string;
    path: string;
  }>();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchTerm = search.toLowerCase();
  const matchingFolders = suggestions?.filter(
    (folder) =>
      folder.name.toLowerCase().includes(searchTerm) ||
      folder.path.toLowerCase().includes(searchTerm),
  );
  const selectTab = (value: FolderTab) => {
    setTab(value);
    try {
      localStorage.setItem(tabStorageKey, value);
    } catch {
      // The current picker still works when local storage is unavailable.
    }
  };
  const [loadedPath, setLoadedPath] = useState<string>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const [retryLabel, setRetryLabel] = useState<"Retry" | "Reload">();
  const inputEdited = useRef(false);
  const homePath = useRef<string>(undefined);
  const [retry, setRetry] = useState(0);
  const [homeRetry, setHomeRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const separator = windows ? "\\" : "/";
  const withSeparator = (path: string) =>
    (windows ? /[\\/]$/u : /\/$/u).test(path) ? path : path + separator;
  const { parentPath: directory, name: rawQuery } = splitPath(input, windows);
  const query = rawQuery.toLowerCase();
  const candidates =
    loadedPath === directory
      ? entries
          .filter((entry) => entry.name.toLowerCase().includes(query))
          .sort(
            (a, b) =>
              (query.startsWith(".")
                ? 0
                : Number(a.name.startsWith(".")) -
                  Number(b.name.startsWith("."))) ||
              Number(b.name.toLowerCase().startsWith(query)) -
                Number(a.name.toLowerCase().startsWith(query)),
          )
      : [];
  const selectedPath = selected || candidates[0]?.path || "";
  const canCreateFolder =
    ready &&
    !connecting &&
    !busy &&
    !error &&
    Boolean(directory) &&
    loadedPath === directory &&
    isValidFolderName(rawQuery, windows) &&
    !entries.some((entry) =>
      windows ? entry.name.toLowerCase() === query : entry.name === rawQuery,
    );

  useEffect(() => {
    if (!needsClis) return;
    const controller = new AbortController();
    void connection
      .requestHost(hostKey, "cli.list", {}, undefined, controller.signal)
      .then((response) => {
        if (!controller.signal.aborted && response?.ok)
          setFetchedClis(response.result.clis);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [hostKey, needsClis]);

  useEffect(() => {
    const controller = new AbortController();
    void connection
      .requestHost(
        hostKey,
        "folders.suggestions",
        {},
        undefined,
        controller.signal,
      )
      .catch(() => undefined)
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response?.ok) setSuggestions(response.result.folders);
        else
          setSuggestionsError(
            connection.getSnapshot().connectedHosts.includes(hostKey)
              ? "Could not load folders. Retry."
              : connectionFailure,
          );
      });
    return () => controller.abort();
  }, [hostKey, suggestionsRetry]);

  useEffect(() => {
    let active = true;
    setReady(false);
    setConnecting(!connection.getSnapshot().connectedHosts.includes(hostKey));
    setRetryLabel(undefined);
    setError("");
    void connection
      .requestHost(hostKey, "folders.browse", {})
      .then((result) => {
        if (!active) return;
        if (!result?.ok) {
          setError(browseFailure());
          setRetryLabel("Retry");
          return;
        }
        const home = result.result.homePath;
        const isWindows = isWindowsHostPath(home);
        homePath.current = home.replace(isWindows ? /[\\/]+$/u : /\/+$/u, "");
        setWindows(isWindows);
        if (!inputEdited.current)
          setInput(homePath.current + (isWindows ? "\\" : "/"));
        setReady(true);
      })
      .catch(() => {
        if (active) {
          setError(browseFailure());
          setRetryLabel("Retry");
        }
      })
      .finally(() => {
        if (active) setConnecting(false);
      });
    return () => {
      active = false;
    };
  }, [hostKey, homeRetry]);

  useEffect(() => {
    if (ready) setError("");
  }, [hostKey, directory, ready]);

  useEffect(() => {
    let active = true;
    setLoadedPath(undefined);
    if (tab !== "browse" || !ready) return;
    setRetryLabel(undefined);
    if (!directory) {
      setBusy(false);
      return;
    }
    setBusy(true);
    setConnecting(!connection.getSnapshot().connectedHosts.includes(hostKey));
    void connection
      .requestHost(hostKey, "folders.browse", { path: directory })
      .then((result) => {
        if (!active) return;
        if (result?.ok) {
          setEntries(result.result.entries);
          setLoadedPath(directory);
        } else {
          const failure =
            (!connection.getSnapshot().connectedHosts.includes(hostKey)
              ? connectionFailure
              : result?.error.code) ?? "Could not browse Host folders. Retry.";
          setError(failure);
          setRetryLabel(
            ["path_not_found", "not_a_directory", "permission_denied"].includes(
              failure,
            )
              ? undefined
              : "Retry",
          );
        }
      })
      .catch(() => {
        if (active) {
          setError(browseFailure());
          setRetryLabel("Retry");
        }
      })
      .finally(() => {
        if (active) {
          setBusy(false);
          setConnecting(false);
        }
      });
    return () => {
      active = false;
    };
  }, [hostKey, directory, ready, retry, tab]);

  useEffect(() => {
    setSelected(candidates[0]?.path ?? "");
  }, [input, entries, loadedPath]);

  const descend = (path: string) => {
    inputEdited.current = true;
    setInput(withSeparator(path));
    inputRef.current?.focus();
  };
  const open = async (path: string, fromInput = false) => {
    if (opening) return;
    const showError = fromInput ? setError : setRecentError;
    setOpening(true);
    showError("");
    setRetryLabel(undefined);
    try {
      // Automations stores the chosen path without opening a workspace.
      let failure: string | undefined;
      if (fromInput && purpose === "select") {
        const target = await connection.requestHost(hostKey, "folders.browse", {
          path,
        });
        if (!target?.ok) failure = target?.error.code ?? browseFailure();
      }
      failure ??= await onOpen(hostKey, path);
      if (fromInput && failure === "path_not_found") {
        const { parentPath, name } = splitPath(path, windows);
        if (parentPath && isValidFolderName(name, windows)) {
          const parent = await connection.requestHost(
            hostKey,
            "folders.browse",
            { path: parentPath },
          );
          if (parent?.ok) {
            setError("");
            setPendingCreate({ parentPath, name, path });
            return;
          }
        }
      }
      if (failure) showError(failure);
    } catch {
      showError("Could not open this folder. Retry.");
    } finally {
      setOpening(false);
    }
  };
  const createAndOpen = async (parentPath: string, name: string) => {
    if (opening) return;
    setOpening(true);
    setError("");
    setRetryLabel(undefined);
    try {
      const created = await connection.requestHost(hostKey, "folders.create", {
        parentPath,
        name,
      });
      if (!created?.ok) {
        const failure = !connection
          .getSnapshot()
          .connectedHosts.includes(hostKey)
          ? connectionFailure
          : (created?.error.code ?? "Could not create the folder. Retry.");
        setError(
          failure === "permission_denied"
            ? "You do not have permission to create a folder here."
            : failure,
        );
        setRetryLabel(
          [
            "path_not_found",
            "not_a_directory",
            "permission_denied",
            "already_exists",
            "invalid_request",
          ].includes(failure)
            ? undefined
            : "Reload",
        );
        if (failure === "already_exists") setRetry((value) => value + 1);
        return;
      }
      const openFailed = await onOpen(hostKey, created.result.path).catch(
        () => true,
      );
      if (openFailed) {
        setError("The folder was created but could not be opened.");
        setRetryLabel("Reload");
      }
    } catch {
      setError("Could not create the folder. Retry.");
      setRetryLabel("Reload");
    } finally {
      setPendingCreate(undefined);
      setOpening(false);
    }
  };
  const openInput = () => {
    if (!input) return;
    // Preserve filesystem roots: '/' and 'C:\\' must not become empty or drive-relative.
    const trimmed = input.replace(windows ? /[\\/]+$/u : /\/+$/u, "");
    return open(
      !trimmed || (windows && /^[A-Za-z]:$/u.test(trimmed))
        ? trimmed + separator
        : trimmed,
      true,
    );
  };

  return (
    <DialogContent
      frame="work"
      data-iori-view="folder-picker"
      {...(tab === "recent" && { "aria-describedby": undefined })}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        const field =
          inputRef.current ??
          (!window.matchMedia("(pointer: coarse)").matches &&
            searchRef.current);
        (field || (event.target as HTMLElement)).focus();
      }}
      onEscapeKeyDown={(event) => {
        if (composing.current || event.isComposing) event.preventDefault();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {t(purpose === "select" ? "Choose folder" : "Add folder")}
        </DialogTitle>
      </DialogHeader>
      {hosts.length > 1 && (
        <div className="flex min-w-0 items-center justify-between gap-3 text-sm">
          <span>{t("Host")}</span>
          <Select value={hostKey} onValueChange={onHostChange}>
            <SelectTrigger
              className="min-w-0 flex-1 [&_[data-slot=select-value]]:min-w-0 [&_[data-slot=select-value]]:flex-1 [&_[data-slot=select-value]]:overflow-hidden"
              data-iori-host-key={hostKey}
              aria-label={t("Host")}
              title={hosts.find((host) => host.publicKey === hostKey)?.hostName}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="z-90 w-(--radix-select-trigger-width) min-w-0 max-w-[calc(100vw-1.5rem)] [&_[data-radix-select-viewport]]:w-full [&_[data-radix-select-viewport]]:min-w-0">
              {hosts.map((host) => (
                <SelectItem
                  key={host.publicKey}
                  className="min-w-0 pr-8 [@media(pointer:coarse)]:min-h-11 [&>span:last-child]:min-w-0 [&>span:last-child]:flex-1 [&>span:last-child]:overflow-hidden"
                  data-iori-host-key={host.publicKey}
                  value={host.publicKey}
                  title={host.hostName}
                >
                  <span className="flex w-full min-w-0 items-center gap-2">
                    <span
                      className={cn(
                        "inline-block size-2 shrink-0 rounded-full",
                        state.connectedHosts.includes(host.publicKey)
                          ? "bg-status-running"
                          : "bg-status-stopped",
                      )}
                      data-connected={state.connectedHosts.includes(
                        host.publicKey,
                      )}
                      role="img"
                      aria-label={t(
                        state.connectedHosts.includes(host.publicKey)
                          ? "Connected"
                          : "Disconnected",
                      )}
                    />
                    <span
                      className="min-w-0 flex-1 truncate text-left"
                      title={host.hostName}
                    >
                      {host.hostName}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {/* When tabs, input and one row cannot fit, let them scroll together. */}
      <div className="@container-size min-h-0 flex-1">
        <Tabs
          className="h-full [&_[data-slot=command-input-wrapper]]:p-0 [@container(height<8.5rem)]:overflow-y-auto [@container(height<8.5rem)]:[scrollbar-gutter:stable]"
          value={tab}
          onValueChange={(value) =>
            selectTab(value === "recent" ? "recent" : "browse")
          }
        >
          <TabsList
            variant="line"
            className="w-full shrink-0 justify-start"
            aria-label={t(
              purpose === "select" ? "Choose folder" : "Add folder",
            )}
          >
            <TabsTrigger
              className="mobile:min-h-touch pointer-coarse:min-h-touch"
              value="recent"
              data-iori-folder-tab="recent"
            >
              {t("Recent folders")}
            </TabsTrigger>
            <TabsTrigger
              className="mobile:min-h-touch pointer-coarse:min-h-touch"
              value="browse"
              data-iori-folder-tab="browse"
            >
              {t("Browse")}
            </TabsTrigger>
          </TabsList>
          <TabsContent
            value="recent"
            aria-label={t("Recent folders")}
            className="min-h-0 min-w-0 flex-col gap-2 data-[state=active]:flex"
          >
            <CommandInputGroup>
              <InputGroupInput
                ref={searchRef}
                type="search"
                aria-label={t("Search recent folders")}
                placeholder={t("Search recent folders")}
                value={search}
                className="h-full text-xs/relaxed"
                onChange={(event) => {
                  const value = event.target.value;
                  setRecentError("");
                  let path = value;
                  if (/^~[/\\]/u.test(value) && homePath.current !== undefined)
                    path = homePath.current + value.slice(1);
                  else if (!/^[/\\]|^[A-Za-z]:/u.test(value)) {
                    setSearch(value);
                    return;
                  }
                  inputEdited.current = true;
                  setInput(path);
                  setTab("browse");
                }}
              />
            </CommandInputGroup>
            <div
              className={cn(
                folderListClass,
                dialogScrollClass,
                "overflow-x-hidden",
              )}
              aria-busy={!suggestions && !suggestionsError}
            >
              {!suggestions && !suggestionsError && (
                <div
                  className="flex min-h-full items-center justify-center gap-2 px-3 py-6 text-sm text-muted-foreground"
                  role="status"
                >
                  <Spinner aria-hidden="true" />
                  {t("Loading")}
                </div>
              )}
              {(suggestionsError || matchingFolders?.length === 0) && (
                <div className="flex min-h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                  {suggestionsError ? (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center justify-center gap-2 px-2"
                    >
                      <p className="text-status-failed-text">
                        {t(suggestionsError)}
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => {
                          setSuggestionsError("");
                          setSuggestionsRetry((value) => value + 1);
                        }}
                      >
                        {t("Retry")}
                      </Button>
                    </div>
                  ) : (
                    searchTerm && <p>{t("No matching recent folders")}</p>
                  )}
                  <Button variant="outline" onClick={() => selectTab("browse")}>
                    {t("Browse folders")}
                  </Button>
                </div>
              )}
              {matchingFolders?.map((folder) => (
                <Button
                  type="button"
                  variant="ghost"
                  key={folder.path}
                  className="h-auto w-full min-w-0 justify-start gap-2 px-2 py-1 text-left font-normal [@media(pointer:coarse)]:min-h-11"
                  data-iori-suggested-folder={folder.path}
                  disabled={opening}
                  onClick={() => void open(folder.path)}
                >
                  <Folder
                    size={14}
                    aria-hidden="true"
                    className="text-muted-foreground"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-sm text-foreground">
                        {folder.name}
                      </span>
                      {purpose === "open" && folder.inSidebar && (
                        <Badge
                          variant="outline"
                          className="h-4 px-1 font-normal text-muted-foreground"
                        >
                          {t("folder.added")}
                        </Badge>
                      )}
                    </span>
                    <span
                      className="truncate text-2xs text-muted-foreground"
                      title={folder.path}
                    >
                      {folder.path}
                    </span>
                  </span>
                  <FolderClis
                    cliIds={folder.cliIds}
                    clis={resolvedClis}
                    hostKey={hostKey}
                  />
                </Button>
              ))}
            </div>
            {recentError && (
              <p
                role="alert"
                className="sticky bottom-0 m-0 bg-popover text-sm text-status-failed-text"
              >
                {t(recentError)}
              </p>
            )}
          </TabsContent>
          <TabsContent
            value="browse"
            aria-label={t("Browse")}
            className="min-h-0 min-w-0 flex-col data-[state=active]:flex"
          >
            <DialogDescription className="sr-only">
              {t("Type a path to find or create a folder.")}
            </DialogDescription>
            <Command
              className="min-h-0 min-w-0 gap-2 overflow-visible rounded-none p-0"
              shouldFilter={false}
              value={selectedPath}
              onValueChange={setSelected}
              onKeyDownCapture={(event) => {
                if (event.target !== inputRef.current) return;
                if (event.key === "Home" || event.key === "End") {
                  event.stopPropagation();
                  return;
                }
                if (event.key !== "Enter") return;
                event.stopPropagation();
                if (
                  composing.current ||
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229
                )
                  return;
                event.preventDefault();
                if (event.ctrlKey) void openInput();
                else if (
                  candidates.some((entry) => entry.path === selectedPath)
                )
                  descend(selectedPath);
              }}
            >
              <CommandInput
                ref={inputRef}
                autoFocus
                value={input}
                onValueChange={(value) => {
                  inputEdited.current = true;
                  setInput(value);
                  if (loadedPath === directory || error === "already_exists")
                    setError("");
                }}
                aria-label={t("Folder path")}
                data-iori-field="folder-path"
                onCompositionStart={() => {
                  composing.current = true;
                }}
                onCompositionEnd={() => {
                  composing.current = false;
                }}
              />
              <CommandList
                showScrollbar
                className={folderListClass}
                aria-busy={busy || connecting || (!ready && !error)}
              >
                {connecting ? (
                  <div
                    className="flex min-h-full items-center justify-center gap-2 px-3 py-6 text-sm text-muted-foreground"
                    role="status"
                  >
                    <Spinner aria-hidden="true" />
                    <span>{t("Connecting")}</span>
                  </div>
                ) : error && !pendingCreate ? (
                  <div
                    className={
                      error === connectionFailure
                        ? "flex min-h-full items-center justify-center px-3 py-6"
                        : "p-2"
                    }
                  >
                    <div
                      className={cn(
                        "grid w-full items-start gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/35 p-3 text-sm text-foreground",
                        error === connectionFailure &&
                          "grid-cols-[1rem_minmax(0,1fr)]",
                      )}
                      role="alert"
                    >
                      {error === connectionFailure && (
                        <TriangleAlert
                          className="mt-0.5 size-4 text-status-failed-text"
                          aria-hidden="true"
                        />
                      )}
                      <div className="grid min-w-0 gap-2">
                        <p
                          className={cn(
                            "m-0 wrap-anywhere",
                            error !== connectionFailure &&
                              "text-status-failed-text",
                          )}
                        >
                          {t(error)}
                        </p>
                        {retryLabel && (
                          <Button
                            variant="outline"
                            className="justify-self-start"
                            onClick={() => {
                              setError("");
                              if (ready) setRetry((value) => value + 1);
                              else setHomeRetry((value) => value + 1);
                            }}
                          >
                            {t(retryLabel)}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                ) : !ready || (busy && candidates.length === 0) ? (
                  <div
                    className="flex min-h-full items-center justify-center gap-2 px-3 py-6 text-sm text-muted-foreground"
                    role="status"
                  >
                    <Spinner aria-hidden="true" />
                    <span>{t("Loading")}</span>
                  </div>
                ) : !directory ? (
                  <p className="m-2 text-sm text-muted-foreground">
                    {t("Enter a folder path.")}
                  </p>
                ) : (
                  candidates.map((entry) => (
                    <CommandItem
                      key={entry.path}
                      value={entry.path}
                      title={entry.path}
                      className="flex h-8 w-full justify-start gap-2 px-2 text-sm font-normal [@media(pointer:coarse)]:min-h-11 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
                      data-iori-folder-path={entry.path}
                      onSelect={() => descend(entry.path)}
                    >
                      <Folder size={14} />
                      <span className="min-w-0 truncate">{entry.name}</span>
                    </CommandItem>
                  ))
                )}
                {canCreateFolder && (
                  <div
                    className={cn(
                      candidates.length > 0 && "border-t border-border-subtle",
                    )}
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-auto w-full min-w-0 justify-start gap-2 px-2 py-1 text-left [@media(pointer:coarse)]:min-h-11"
                      data-iori-action="folder-create"
                      data-iori-create-folder-name={rawQuery}
                      disabled={opening}
                      onClick={() => void createAndOpen(directory, rawQuery)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") event.stopPropagation();
                      }}
                    >
                      <FolderPlus
                        size={14}
                        aria-hidden="true"
                        className="text-muted-foreground"
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium text-foreground">
                          {t(
                            purpose === "select"
                              ? 'Create and use "{name}"'
                              : 'Create and add "{name}"',
                          ).replace("{name}", () => rawQuery)}
                        </span>
                        <span
                          className="truncate text-2xs text-muted-foreground"
                          title={directory + rawQuery}
                        >
                          {directory + rawQuery}
                        </span>
                      </span>
                    </Button>
                  </div>
                )}
                {!canCreateFolder &&
                  !busy &&
                  !connecting &&
                  !error &&
                  ready &&
                  directory &&
                  candidates.length === 0 && (
                    <p className="m-2 text-sm text-muted-foreground">
                      {t("No matching folders")}
                    </p>
                  )}
              </CommandList>
            </Command>
          </TabsContent>
        </Tabs>
      </div>
      <DialogFooter className="flex-row">
        <Button variant="outline" className="mr-auto" onClick={onClose}>
          {t("Cancel")}
        </Button>
        {tab === "browse" && (
          <Button
            disabled={!input}
            pending={opening}
            data-iori-action="folder-open"
            onClick={() => void openInput()}
          >
            {t(purpose === "select" ? "Use this folder" : "Add")}{" "}
            <Kbd className="[@media(pointer:coarse)]:hidden">Ctrl+Enter</Kbd>
          </Button>
        )}
      </DialogFooter>
      {pendingCreate && (
        <Dialog
          open
          onOpenChange={(next) =>
            !next && !opening && setPendingCreate(undefined)
          }
        >
          <DialogContent
            data-iori-view="folder-create-confirm"
            showCloseButton={false}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              confirmRef.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              inputRef.current?.focus();
            }}
            onKeyDownCapture={(event) => {
              if (event.key === "Enter" && event.repeat) {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("Create folder")}</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                {t(
                  purpose === "select"
                    ? 'Folder not found. Create and use "{name}"?'
                    : 'Folder not found. Create and add "{name}"?',
                ).replace("{name}", () => pendingCreate.name)}
              </DialogDescription>
            </DialogHeader>
            <p className="break-all font-mono text-xs">{pendingCreate.path}</p>
            <DialogFooter>
              <Button
                variant="outline"
                disabled={opening}
                onClick={() => setPendingCreate(undefined)}
              >
                {t("Cancel")}
              </Button>
              <Button
                ref={confirmRef}
                data-iori-action="folder-create-confirm"
                pending={opening}
                className="min-w-0"
                onClick={() =>
                  void createAndOpen(
                    pendingCreate.parentPath,
                    pendingCreate.name,
                  )
                }
              >
                <span className="truncate">
                  {t(
                    purpose === "select"
                      ? 'Create and use "{name}"'
                      : 'Create and add "{name}"',
                  ).replace("{name}", () => pendingCreate.name)}
                </span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </DialogContent>
  );
}
