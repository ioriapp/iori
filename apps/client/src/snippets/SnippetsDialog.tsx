import { useRef, useState } from "react";
import { extractSnippetPlaceholders } from "@iori/protocol";
import { Dialog, DialogContent } from "../components/ui/dialog.tsx";
import { SnippetEditorForm } from "./SnippetEditorForm.tsx";
import { SnippetList } from "./SnippetList.tsx";
import { SnippetValues } from "./SnippetValues.tsx";
import {
  recordSnippetUse,
  snippetKey,
  type SnippetEntry,
  type SnippetHost,
} from "./snippets-model.ts";
import type { SnippetTarget } from "./use-snippets.ts";

type View =
  | { kind: "list" }
  | { kind: "edit"; hostKey: string; entry?: SnippetEntry; draft?: string }
  | { kind: "values"; hostKey: string; entry: SnippetEntry; names: string[] };

export function SnippetsDialog({
  hosts,
  target,
  usage,
  onUsageChange,
  onClose,
  mobile,
  t,
}: {
  hosts: SnippetHost[];
  target: SnippetTarget;
  usage: string[];
  onUsageChange: (usage: string[]) => void;
  onClose: () => void;
  mobile: boolean;
  t: (key: string) => string;
}) {
  const [view, setView] = useState<View>({ kind: "list" });
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<string>();
  const [error, setError] = useState<string>();
  const requestClose = useRef<() => void>(null);
  const composing = useRef(false);
  const dialog = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const focusList = (event: Event) => {
    event.preventDefault();
    (mobile ? dialog.current : search.current)?.focus({ preventScroll: true });
  };
  const list = (saved?: SnippetEntry) => {
    if (saved) {
      setQuery("");
      setSelection(snippetKey(saved));
    }
    setError(undefined);
    setView({ kind: "list" });
  };
  // Losing registration also discards any open editor or expansion of this Host.
  if (
    view.kind !== "list" &&
    view.entry &&
    !hosts.some((h) => h.hostKey === view.hostKey)
  )
    list();

  const insert = (entry: SnippetEntry, text: string) => {
    if (!target.insert(text)) {
      setError(
        t("Input could not be sent. Check the connection before continuing."),
      );
      return;
    }
    onUsageChange(recordSnippetUse(usage, entry));
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (requestClose.current) requestClose.current();
        else onClose();
      }}
    >
      <DialogContent
        ref={dialog}
        aria-describedby={undefined}
        className="dialog-full-screen gap-3 overflow-hidden pt-3 sm:max-w-xl desktop:top-[calc(var(--iori-viewport-top,0px)+min(8dvh,4rem))]! desktop:max-h-[calc(var(--iori-viewport-height,100dvh)-min(8dvh,4rem)-1rem)]! desktop:translate-y-0 [&>[data-slot=dialog-close]]:size-8"
        onOpenAutoFocus={focusList}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          target.focus();
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onBlur={() => {
          composing.current = false;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onEscapeKeyDown={(event) => {
          if (composing.current || event.isComposing || event.keyCode === 229)
            event.preventDefault();
        }}
      >
        {view.kind === "list" ? (
          <SnippetList
            searchRef={search}
            onReturnFocus={focusList}
            hosts={hosts}
            activeHost={target.hostKey}
            usage={usage}
            query={query}
            selection={selection}
            error={error}
            onQuery={(value) => {
              setQuery(value);
              setSelection(undefined);
              setError(undefined);
            }}
            onSelection={setSelection}
            draft={target.draft()}
            mobile={mobile}
            t={t}
            onEdit={(hostKey, entry, draft) => {
              setError(undefined);
              setView({ kind: "edit", hostKey, entry, draft });
            }}
            onSelect={(entry) => {
              setSelection(snippetKey(entry));
              const { body, placeholders } = entry.snippet;
              const names = extractSnippetPlaceholders(body, placeholders);
              if (!names.length) insert(entry, body);
              else {
                setError(undefined);
                setView({
                  kind: "values",
                  hostKey: entry.hostKey,
                  entry,
                  names,
                });
              }
            }}
          />
        ) : view.kind === "edit" ? (
          <SnippetEditorForm
            hosts={hosts}
            initialHost={view.hostKey}
            entry={view.entry}
            draft={view.draft}
            t={t}
            requestClose={requestClose}
            onClose={onClose}
            onBack={list}
          />
        ) : (
          <SnippetValues
            snippet={view.entry.snippet}
            names={view.names}
            error={error}
            t={t}
            onBack={list}
            onCancel={onClose}
            onInsert={(text) => insert(view.entry, text)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
