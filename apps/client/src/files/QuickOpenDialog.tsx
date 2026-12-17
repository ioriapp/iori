import { useEffect, useState } from "react";
import { FileCode } from "lucide-react";
import type { FileEntry } from "@iori/protocol";
import { translator } from "../i18n.ts";
import { useReadingConnected } from "../reading/useConnectionRetry.ts";
import { ReadingLoading } from "../reading/ReadingStates.tsx";
import { ReadingError } from "../reading/ReadingError.tsx";
import { FileName } from "../reading/PathEllipsis.tsx";
import { parentOf } from "./tree-anchor.ts";
import { connection } from "../connection.ts";
import {
  isAbort,
  ReadConnectionLost,
  searchErrorCopy,
  type ReadingTransport,
} from "../reading/transport.ts";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "../components/ui/command";

const isOpenableFile = (entry: FileEntry) =>
  entry.kind === "file" ||
  (entry.kind === "symlink" &&
    entry.targetKind === "file" &&
    entry.symlinkTarget === "inside_root");

export type QuickOpenDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transport: ReadingTransport;
  hostKey?: string;
  root: string;
  locale: string;
  onSelect: (path: string) => void;
};

export function QuickOpenDialog({
  open,
  onOpenChange,
  transport,
  hostKey,
  root,
  locale,
  onSelect,
}: QuickOpenDialogProps) {
  const t = translator(locale);
  const connected = useReadingConnected(transport);
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [refreshRevision, setRefreshRevision] = useState(0);

  useEffect(() => {
    if (!open) return;
    const stop = connection.subscribeHostEvents((eventHostKey, event) => {
      if (event.type !== "workspace.files.changed") return;
      const activeHostKey = hostKey ?? connection.getSnapshot().host?.publicKey;
      if (!activeHostKey || eventHostKey !== activeHostKey) return;
      setRefreshRevision((value) => value + 1);
    });
    return () => {
      stop();
    };
  }, [open, hostKey]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setEntries([]);
      setLoading(true);
      setError(undefined);
      return;
    }
    if (!connected) return;
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    void (async () => {
      try {
        const result = await transport.request(
          "files.find",
          { root, query, start: 0, count: 50 },
          controller.signal,
        );
        if (!controller.signal.aborted) setEntries(result.entries);
      } catch (cause) {
        if (controller.signal.aborted || isAbort(cause)) return;
        if (query === "" && !(cause instanceof ReadConnectionLost)) {
          try {
            const list = await transport.request(
              "files.list",
              { root, path: "", start: 0, count: 50 },
              controller.signal,
            );
            if (controller.signal.aborted) return;
            const files = list.entries.filter(isOpenableFile);
            if (files.length) {
              setEntries(files);
              return;
            }
          } catch (fallbackCause) {
            if (controller.signal.aborted || isAbort(fallbackCause)) return;
            setError(searchErrorCopy(fallbackCause, locale));
            return;
          }
        }
        setError(searchErrorCopy(cause, locale));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [open, connected, transport, root, query, locale, refreshRevision]);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("Go to file")}
      description={t("Type a file name to open…")}
      className="mobile:inset-x-3 mobile:top-[calc(var(--iori-viewport-top,0px)+1.5rem)] mobile:flex mobile:max-h-[calc(var(--iori-viewport-height,100dvh)-3rem)] mobile:w-auto mobile:max-w-none mobile:translate-x-0 mobile:flex-col mobile:gap-0"
    >
      <Command
        shouldFilter={false}
        data-iori-view="quick-open"
        className="mobile:min-h-0 mobile:flex-1"
      >
        <CommandInput
          value={query}
          onValueChange={(value) => {
            if (value === query) return;
            setQuery(value);
            setLoading(true);
            setEntries([]);
            setError(undefined);
          }}
          placeholder={t("Type a file name to open…")}
          data-iori-field="quick-open-input"
        />
        <CommandList className="mobile:min-h-0 mobile:max-h-none mobile:flex-1">
          {!connected ? (
            <p
              role="status"
              className="px-3 py-4 text-center text-xs text-muted-foreground"
            >
              {t("Disconnected")}
            </p>
          ) : error ? (
            <ReadingError
              retryLabel={t("Retry")}
              onRetry={() => setRefreshRevision((value) => value + 1)}
            >
              {error}
            </ReadingError>
          ) : loading && entries.length === 0 ? (
            <ReadingLoading compact label={t("Loading")} />
          ) : entries.length === 0 ? (
            <CommandEmpty>
              {t(query ? "No matches" : "No files to display")}
            </CommandEmpty>
          ) : null}
          {entries.map((entry) => {
            const parent = parentOf(entry.path);
            return (
              <CommandItem
                key={entry.path}
                disabled={!connected}
                value={entry.path}
                title={entry.path}
                data-iori-file={entry.path}
                className="[@media(pointer:coarse)]:min-h-10"
                onSelect={() => {
                  onSelect(entry.path);
                  onOpenChange(false);
                }}
              >
                <FileCode className="size-3.5 shrink-0 text-muted-foreground" />
                <FileName
                  className="font-medium text-foreground"
                  name={entry.name}
                  parent={parent}
                />
              </CommandItem>
            );
          })}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
