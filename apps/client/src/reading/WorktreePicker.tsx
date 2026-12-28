import { ItemButton } from "../components/ui/item-button.tsx";
import { Fragment } from "react";
import { worktreeOrder } from "@iori/protocol";
import { cn } from "cn";
import { ChevronDown, GitBranch } from "lucide-react";
import { NameEllipsis } from "./PathEllipsis.tsx";
import { Button } from "../components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";

export type WorktreeChoice = {
  path: string;
  label: string;
  primary?: boolean;
  createdAt?: number;
};

/** The list's top: the shown worktree, and the opened folder's others to switch to. */
export function WorktreePicker({
  label,
  root,
  worktrees,
  onSelect,
  field,
  labelClassName,
}: {
  label: string;
  root: string;
  worktrees: WorktreeChoice[];
  onSelect?: (path: string) => void;
  field: string;
  labelClassName?: string;
}) {
  const sorted = [...worktrees].sort(worktreeOrder);
  const separated = sorted.length > 1 && sorted.some((w) => w.primary);
  const name = (
    <>
      <GitBranch
        className="size-3.5 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <NameEllipsis
        text={label}
        className={cn("reading-worktree-label flex-1", labelClassName)}
      />
    </>
  );
  const title = label === root ? root : `${label}\n${root}`;
  if (sorted.length < 2) {
    return (
      <Popover>
        <PopoverTrigger asChild>
          <ItemButton
            kind="inline"
            className="reading-worktree inline-flex h-7 max-w-full shrink cursor-default items-center gap-1.5 overflow-hidden px-2 text-left text-xs font-medium text-foreground select-none focus-visible:outline-1 focus-visible:outline-ring [@media(pointer:coarse)]:min-h-11"
            aria-label={label}
            title={title}
            data-iori-field={field}
          >
            {name}
          </ItemButton>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={label}
          className="max-w-[calc(100vw-1rem)] gap-1 wrap-anywhere"
        >
          <span className="font-medium">{label}</span>
          {root !== label && (
            <span className="text-muted-foreground">{root}</span>
          )}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="reading-worktree h-7 max-w-full min-w-0 shrink gap-1.5 overflow-hidden px-2 text-xs font-medium text-foreground [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
          title={title}
          aria-label={label}
          data-iori-field={field}
        >
          {name}
          <ChevronDown
            className="size-3 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={root} onValueChange={onSelect}>
          {sorted.map((worktree) => (
            <Fragment key={worktree.path}>
              <DropdownMenuRadioItem
                value={worktree.path}
                title={`${worktree.label}\n${worktree.path}`}
                data-iori-worktree-choice={worktree.path}
                className="data-[state=checked]:bg-accent data-[state=checked]:font-medium [@media(pointer:coarse)]:min-h-11"
              >
                <NameEllipsis text={worktree.label} className="flex-1" />
              </DropdownMenuRadioItem>
              {separated && worktree.primary ? <DropdownMenuSeparator /> : null}
            </Fragment>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
