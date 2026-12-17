import { useState } from "react";
import { Check, ChevronDown, Files, X } from "lucide-react";
import { cn } from "cn";
import { Button } from "../components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "../components/ui/popover";
import { translator } from "../i18n.ts";
import { joinHostPath } from "../reading/local-file-manager.ts";
import type { MenuAction } from "../reading/PathMenu.tsx";

/** The same file switcher is available on both sides of a narrow view. */
export function OpenFiles({
  fromTree,
  root,
  tabs,
  active,
  dirty,
  locale,
  onSelect,
  onClose,
  bulkActions,
}: {
  fromTree?: boolean;
  root: string;
  tabs: string[];
  active?: string;
  dirty?: boolean;
  locale: string;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  bulkActions: MenuAction[];
}) {
  const t = translator(locale);
  const [open, setOpen] = useState(false);
  const label = t("Open files");
  if (!tabs.length) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={
            fromTree
              ? "h-11 w-full justify-start gap-2 rounded-none border-t-border px-3"
              : "h-full min-w-11 rounded-none border-l-border text-muted-foreground group-data-[narrow=true]/split:min-h-11 mobile:min-h-11 [@media(pointer:coarse)]:min-h-11"
          }
          title={label}
          aria-label={fromTree ? undefined : label}
        >
          {fromTree && (
            <>
              <Files aria-hidden="true" />
              {label}
              <span className="ml-auto text-muted-foreground tabular-nums">
                {tabs.length.toLocaleString(locale)}
              </span>
            </>
          )}
          {!fromTree && (
            <span className="hidden @[36rem]/file-tabs:inline">{label}</span>
          )}
          <ChevronDown className="size-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={fromTree ? "start" : "end"}
        side={fromTree ? "top" : "bottom"}
        aria-label={label}
        className="w-[min(28rem,calc(100vw-1rem))] gap-1 p-1"
      >
        <PopoverTitle className="px-2 py-1.5 text-xs">{label}</PopoverTitle>
        {tabs.map((path) => {
          const selected = path === active;
          const unsaved = selected && dirty;
          return (
            <div
              key={path}
              className={cn(
                "flex items-center rounded-md",
                selected && "bg-accent text-accent-foreground",
              )}
            >
              <button
                type="button"
                className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-1 focus-visible:outline-ring"
                aria-current={selected || undefined}
                onClick={() => {
                  setOpen(false);
                  onSelect(path);
                }}
              >
                <Check
                  aria-hidden="true"
                  className={cn("size-3.5 shrink-0", !selected && "invisible")}
                />
                <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {joinHostPath(root, path)}
                  {unsaved && (
                    <span className="block font-medium">
                      {t("Unsaved changes")}
                    </span>
                  )}
                </span>
              </button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="h-10 w-11 text-muted-foreground hover:text-foreground"
                aria-label={t("Close {value1}").replace("{value1}", () => path)}
                title={t("Close")}
                onClick={() => {
                  if (unsaved || tabs.length === 1) setOpen(false);
                  onClose(path);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
          );
        })}
        {tabs.length > 1 && (
          <div className="grid grid-cols-2 gap-1 border-t border-border pt-1">
            {bulkActions.map((item) => (
              <Button
                key={item.action}
                size="sm"
                variant="ghost"
                className="h-auto min-h-10 whitespace-normal"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  void item.run();
                }}
              >
                {item.label}
              </Button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
