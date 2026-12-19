import { useRef, useState } from "react";
import { cn } from "cn";
import { Folder, FolderPlus, GitBranch } from "lucide-react";
import type { OpenWorktree } from "./MobileHome.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./components/ui/command.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "./components/ui/sheet.tsx";
import { worktreeOrgKey } from "./navigation/sidebar-organization.ts";
import { basename, worktreeLabel } from "./workspace-panel.tsx";
import {
  HostDataNotices,
  type HostDataNotice,
} from "./workspace/HostDataNotices.tsx";

type LocationPickerProps = {
  worktrees: OpenWorktree[];
  pinnedKeys: ReadonlySet<string>;
  recentWorktreeKeys?: readonly string[];
  onSelectWorktree: (item: OpenWorktree) => void;
  t: (key: string) => string;
};

function LocationPicker({
  worktrees,
  pinnedKeys,
  recentWorktreeKeys = [],
  onSelectWorktree,
  t,
}: LocationPickerProps) {
  const [query, setQuery] = useState("");
  const tokens = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  const remaining = new Map<string, OpenWorktree>();
  for (const item of worktrees) {
    const { host, folder, worktree } = item;
    if (tokens.length) {
      const search = [
        host.hostName,
        folder.workspacePath,
        worktree.branch,
        worktree.path,
      ]
        .join(" ")
        .toLocaleLowerCase();
      if (!tokens.every((token) => search.includes(token))) continue;
    }
    remaining.set(
      worktreeOrgKey(host.publicKey, folder.workspacePath, worktree.path),
      item,
    );
  }

  // Each location appears once. Recent keys are supplied newest first.
  function take(keys: Iterable<string>) {
    const group = new Map<string, OpenWorktree>();
    for (const key of keys) {
      const item = remaining.get(key);
      if (!item) continue;
      group.set(key, item);
      remaining.delete(key);
    }
    return group;
  }
  const groups = [
    { label: t("Pinned"), items: take(pinnedKeys) },
    { label: t("Recent"), items: take(recentWorktreeKeys) },
    { label: t("Folders and worktrees"), items: remaining },
  ].filter(({ items }) => items.size > 0);

  return (
    <Command
      label={t("Search")}
      shouldFilter={false}
      className="min-h-0 flex-1 rounded-none px-2 pt-0 [&_[data-slot=input-group]]:min-h-[46px]"
    >
      <CommandInput
        aria-label={t("Search")}
        placeholder={t("Search")}
        value={query}
        onValueChange={setQuery}
        className="min-h-[44px] text-base"
      />
      <CommandList
        showScrollbar
        className="mt-2 min-h-0 max-h-none flex-1 overscroll-contain"
      >
        {groups.length === 0 && (
          <p
            role="status"
            className="px-4 py-6 text-center text-sm text-muted-foreground"
          >
            {t("No matches")}
          </p>
        )}
        {groups.map(({ label, items }) => (
          <CommandGroup key={label} heading={label}>
            {Array.from(items, ([key, item]) => {
              const { host, folder, worktree } = item;
              const Icon = folder.kind === "git" ? GitBranch : Folder;
              const title = [
                basename(folder.workspacePath),
                folder.kind === "git" &&
                  worktreeLabel(
                    worktree.branch,
                    worktree.path,
                    folder.workspacePath,
                  ),
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <CommandItem
                  key={key}
                  value={key}
                  showCheck={false}
                  onSelect={() => onSelectWorktree(item)}
                  className="min-h-[44px] min-w-0 items-start gap-2 py-2"
                >
                  <Icon
                    className="mt-1 size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="block text-sm font-medium">{title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {host.hostName} ·{" "}
                      <span className="font-mono">{worktree.path}</span>
                    </span>
                  </span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}

// Home may skip this step for a single location. Returning here from the
// launcher must still allow the user to pick a different folder.
export function MobileStartSheet({
  open,
  onOpenChange,
  disconnected,
  onSelectWorktree,
  onAddFolder,
  t,
  ...locations
}: LocationPickerProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disconnected: HostDataNotice[];
  onAddFolder?: () => void;
}) {
  const opener = useRef<HTMLElement | null>(null);
  const openAfterPicker = useRef<() => void>(undefined);
  const composing = useRef(false);
  const empty = locations.worktrees.length === 0;
  const proceed = (next: () => void) => {
    // A rapid Back must reopen a fresh sheet, not the one still animating
    // out behind the launcher with its overlay already removed.
    openAfterPicker.current = next;
    onOpenChange(false);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        aria-describedby={undefined}
        className={cn(
          "min-w-0 overflow-y-auto rounded-t-lg",
          !empty &&
            "data-[side=bottom]:h-[85dvh] short-landscape:data-[side=bottom]:h-dvh",
        )}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const active = document.activeElement;
          opener.current = active instanceof HTMLElement ? active : null;
          composing.current = false;
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const next = openAfterPicker.current;
          openAfterPicker.current = undefined;
          if (next) next();
          else opener.current?.focus({ preventScroll: true });
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onEscapeKeyDown={(event) => {
          if (composing.current || event.isComposing || event.keyCode === 229)
            event.preventDefault();
        }}
      >
        <SheetHeader className="shrink-0 px-4 py-3 short-landscape:py-1">
          <SheetTitle className="text-base font-semibold">
            {t("Select a location")}
          </SheetTitle>
          <HostDataNotices notices={disconnected} t={t} />
        </SheetHeader>
        {empty ? (
          !disconnected.length && (
            <p className="px-4 pb-4 text-sm text-muted-foreground">
              {t("No folders or worktrees yet.")}
            </p>
          )
        ) : (
          <LocationPicker
            {...locations}
            t={t}
            onSelectWorktree={(item) => proceed(() => onSelectWorktree(item))}
          />
        )}
        <SheetFooter className="shrink-0 border-t border-border px-4 py-3 short-landscape:flex-row short-landscape:flex-wrap short-landscape:justify-end short-landscape:py-1">
          {onAddFolder && (
            <Button
              type="button"
              size="touch"
              variant={empty ? "default" : "outline"}
              className="min-h-[44px] whitespace-normal"
              onClick={() => proceed(onAddFolder)}
            >
              <FolderPlus aria-hidden="true" />
              {t("Add folder")}
            </Button>
          )}
          <SheetClose asChild>
            <Button
              type="button"
              size="touch"
              variant="ghost"
              className="min-h-[44px]"
            >
              {t("Cancel")}
            </Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
