import { useLayoutEffect, useRef, useState, type Ref } from "react";
import { Ellipsis, Plus } from "lucide-react";
import { extractSnippetPlaceholders } from "@iori/protocol";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogBody,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "../components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../components/ui/dropdown-menu.tsx";
import { Input } from "../components/ui/input.tsx";
import { connection } from "../connection.ts";
import { TerminalWaiting } from "../workspace/TerminalWaiting.tsx";
import {
  visibleSnippets,
  snippetKey,
  type SnippetEntry,
  type SnippetHost,
} from "./snippets-model.ts";

type Props = {
  searchRef: Ref<HTMLInputElement>;
  onReturnFocus: (event: Event) => void;
  hosts: SnippetHost[];
  activeHost: string;
  usage: string[];
  query: string;
  onQuery: (value: string) => void;
  selection?: string;
  onSelection: (value: string) => void;
  draft?: string;
  mobile: boolean;
  error?: string;
  onEdit: (hostKey: string, entry?: SnippetEntry, draft?: string) => void;
  onSelect: (entry: SnippetEntry) => void;
  t: (key: string) => string;
};

export function SnippetList({
  searchRef,
  onReturnFocus,
  hosts,
  activeHost,
  usage,
  query,
  onQuery,
  selection,
  onSelection,
  draft,
  mobile,
  error,
  onEdit,
  onSelect,
  t,
}: Props) {
  const selected = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ row: HTMLElement; top: number }>(null);
  const [interacted, setInteracted] = useState(false);
  const [deleting, setDeleting] = useState<SnippetEntry>();
  const rows = visibleSnippets(hosts, activeHost, usage, query);
  const index = Math.max(
    0,
    rows.findIndex((row) => snippetKey(row) === selection),
  );
  const activeKey = rows[index] && snippetKey(rows[index]);
  const rememberRow = (row: HTMLElement) => {
    anchor.current = { row, top: row.offsetTop };
  };
  useLayoutEffect(() => {
    // Only an untouched list follows the first item as Hosts finish loading.
    if (interacted && activeKey && !selection) onSelection(activeKey);
  }, [interacted, activeKey, selection, onSelection]);
  useLayoutEffect(() => {
    const row = selected.current;
    const list = row?.parentElement;
    if (!row || !list) return;
    row.scrollIntoView({ block: "nearest" });
    rememberRow(row);
    return () => {
      anchor.current = null;
    };
  }, [activeKey, query]);
  useLayoutEffect(() => {
    const previous = anchor.current;
    const list = previous?.row.parentElement;
    if (!previous || !list) return;
    const delta = previous.row.offsetTop - previous.top;
    if (delta > 0) list.scrollTop += delta;
    rememberRow(previous.row);
  }, [index, rows.length]);
  const writable = hosts.filter((host) => host.connected);
  const destination = writable.length
    ? (hosts.find((host) => host.hostKey === activeHost) ?? writable[0])
    : undefined;
  const loading = hosts.some((host) => host.loading);
  const empty =
    !rows.length &&
    !loading &&
    !query.trim() &&
    !hosts.some((host) => host.error);
  const hostMap = new Map(hosts.map((host) => [host.hostKey, host]));
  const deletionHost = deleting && hostMap.get(deleting.hostKey);
  if (deleting && !deletionHost) setDeleting(undefined);
  return (
    <>
      <DialogHeader>
        <DialogTitle
          aria-label={t("Snippets")}
          className="flex min-h-8 min-w-0 items-center gap-2 pointer-coarse:min-h-11"
        >
          <span className="mr-auto">{t("Snippets")}</span>
          {draft && (
            <Button
              variant="ghost"
              size="sm"
              className="h-auto shrink whitespace-normal"
              disabled={!destination}
              onClick={() =>
                destination && onEdit(destination.hostKey, undefined, draft)
              }
            >
              {t("Create from draft…")}
            </Button>
          )}
          {!empty && (
            <Button
              variant="ghost"
              size="icon"
              disabled={!destination}
              title={t("New snippet…")}
              aria-label={t("New snippet…")}
              onClick={() => destination && onEdit(destination.hostKey)}
            >
              <Plus />
            </Button>
          )}
        </DialogTitle>
      </DialogHeader>
      <Input
        ref={searchRef}
        type="search"
        aria-label={t("Search snippets…")}
        placeholder={t("Search snippets…")}
        className="shrink-0 mobile:h-11"
        autoFocus={!mobile}
        autoComplete="off"
        value={query}
        onChange={(event) => {
          setInteracted(true);
          onQuery(event.target.value);
        }}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.keyCode === 229 ||
            !rows.length
          )
            return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const next =
              (index + (event.key === "ArrowDown" ? 1 : -1) + rows.length) %
              rows.length;
            onSelection(snippetKey(rows[next]!));
          } else if (event.key === "Enter") {
            event.preventDefault();
            onSelect(rows[index]!);
          }
        }}
      />
      {error && (
        <p role="alert" className="text-status-failed-text">
          {error}
        </p>
      )}
      <DialogBody
        className="relative grid-cols-1 content-start gap-1 [overflow-anchor:none]"
        onPointerMove={interacted ? undefined : () => setInteracted(true)}
        onPointerDown={() => setInteracted(true)}
        onFocus={() => setInteracted(true)}
        onScroll={({ currentTarget: list }) => {
          setInteracted(true);
          // Track the first visible row even when the selection is offscreen.
          const top = list.scrollTop;
          let row = anchor.current?.row ?? selected.current;
          if (row?.parentElement !== list) return;
          while (
            row.offsetTop > top &&
            row.previousElementSibling instanceof HTMLElement
          )
            row = row.previousElementSibling;
          while (
            row.offsetTop + row.offsetHeight <= top &&
            row.nextElementSibling instanceof HTMLElement
          )
            row = row.nextElementSibling;
          rememberRow(row);
        }}
      >
        {hosts.map(
          (host) =>
            host.error && (
              <div
                key={host.hostKey}
                role="alert"
                className="flex items-center gap-2 text-xs text-status-failed-text"
              >
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {host.name} · {t(host.error)}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!host.connected}
                  onClick={() => void connection.reloadSnippets(host.hostKey)}
                >
                  {t("Retry")}
                </Button>
              </div>
            ),
        )}
        {!rows.length &&
          (loading ? (
            <TerminalWaiting t={t} />
          ) : query.trim() ? (
            <div className="flex items-center justify-center gap-2 py-4 text-muted-foreground">
              {t("No matches")}
              <Button variant="outline" onClick={() => onQuery("")}>
                {t("Clear")}
              </Button>
            </div>
          ) : (
            empty && (
              <Button
                className="my-4 justify-self-center"
                variant="outline"
                disabled={!destination}
                onClick={() => destination && onEdit(destination.hostKey)}
              >
                <Plus />
                {t("New snippet…")}
              </Button>
            )
          ))}
        {rows.map((row, i) => {
          const { hostKey, snippet } = row;
          const host = hostMap.get(hostKey)!;
          const names = extractSnippetPlaceholders(
            snippet.body,
            snippet.placeholders,
          );
          return (
            <div
              key={snippetKey(row)}
              ref={i === index ? selected : undefined}
              className="flex min-w-0 items-center gap-1 border-b border-border-subtle last:border-b-0"
            >
              <Button
                variant="ghost"
                className="grid h-auto min-w-0 flex-1 grid-cols-1 justify-stretch gap-1 px-2 py-2 text-left aria-[current=true]:bg-primary/15"
                aria-current={i === index}
                aria-label={
                  hostKey === activeHost
                    ? snippet.name
                    : snippet.name + " · " + host.name
                }
                title={snippet.name}
                onClick={() => onSelect(row)}
              >
                <span className="flex min-w-0 items-center gap-1">
                  <MiddleEllipsis
                    text={snippet.name}
                    className="min-w-0 flex-1 truncate text-sm"
                  />
                  {(hostKey !== activeHost || !host.connected) && (
                    <Badge
                      variant="secondary"
                      className="max-w-[30%]"
                      title={host.name}
                    >
                      <span className="truncate">
                        {host.connected
                          ? host.name
                          : t("Disconnected") + " · " + host.name}
                      </span>
                    </Badge>
                  )}
                  {!!names.length && (
                    <span
                      className="flex max-w-[35%] gap-1 overflow-hidden"
                      title={names.join(", ")}
                    >
                      {names.map((name) => (
                        <Badge
                          variant="outline"
                          className="max-w-full"
                          key={name}
                        >
                          <span className="truncate">{name}</span>
                        </Badge>
                      ))}
                    </span>
                  )}
                </span>
                <span className="truncate font-normal text-muted-foreground">
                  {snippet.body.split(/\r|\n/u, 1)[0]}
                </span>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("More actions")}
                    disabled={!host.connected}
                  >
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    className="mobile:min-h-11"
                    onSelect={() => {
                      onSelection(snippetKey(row));
                      onEdit(hostKey, row);
                    }}
                  >
                    {t("Edit")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="mobile:min-h-11"
                    variant="destructive"
                    onSelect={() => setDeleting(row)}
                  >
                    {t("Delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        })}
      </DialogBody>
      {deleting && deletionHost && (
        <DeleteSnippet
          onReturnFocus={onReturnFocus}
          entry={deleting}
          connected={deletionHost.connected}
          onClose={() => setDeleting(undefined)}
          t={t}
        />
      )}
    </>
  );
}

function DeleteSnippet({
  onReturnFocus,
  entry,
  connected,
  onClose,
  t,
}: {
  onReturnFocus: Props["onReturnFocus"];
  entry: SnippetEntry;
  connected: boolean;
  onClose: () => void;
  t: Props["t"];
}) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { hostKey, snippet } = entry;
  const remove = async () => {
    setPending(true);
    setFailed(false);
    const result = await connection
      .deleteSnippet(hostKey, snippet.id)
      .catch(() => undefined);
    if (result?.ok) onClose();
    else {
      setPending(false);
      setFailed(true);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent onCloseAutoFocus={onReturnFocus}>
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            {t("Delete {name}?").replace("{name}", () => snippet.name)}
          </DialogTitle>
          <DialogDescription>
            {t(
              "It will also be removed from other devices connected to this Host.",
            )}
          </DialogDescription>
        </DialogHeader>
        {failed && (
          <p
            role="alert"
            className="text-status-failed-text [overflow-wrap:anywhere]"
          >
            {t("Could not delete {name}").replace("{name}", () => snippet.name)}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button
            variant="destructive"
            disabled={!connected}
            pending={pending}
            onClick={() => void remove()}
          >
            {t("Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
