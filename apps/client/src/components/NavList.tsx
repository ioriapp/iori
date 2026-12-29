import type { ComponentProps, ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { cn } from "cn";

// Keep both panes mounted so returning to the list preserves scroll and drafts.
// The first child renders NavList, followed by the detail pane.
export function MasterDetailLayout({
  mobileDetail,
  as: Root = "div",
  className,
  ...props
}: ComponentProps<"div"> & { mobileDetail: boolean; as?: "div" | "section" }) {
  return (
    <Root
      className={cn(
        "flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background",
        mobileDetail ? "mobile:[&>nav]:hidden" : "mobile:[&>nav+*]:hidden",
        className,
      )}
      {...props}
    />
  );
}

export function NavList({
  children,
  ...props
}: Omit<ComponentProps<"nav">, "className">) {
  return (
    <nav
      className="flex w-[min(14rem,32%)] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border bg-sidebar p-2.5 mobile:w-full mobile:border-r-0 mobile:bg-background mobile:px-4 mobile:pt-4 mobile:pb-12"
      {...props}
    >
      {children}
    </nav>
  );
}

export function NavListSection({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {title && (
        <div
          className="truncate px-2 py-1 text-2xs font-semibold text-muted-foreground"
          title={title}
        >
          {title}
        </div>
      )}
      {children}
    </div>
  );
}

// Single selection in settings and AI Agents/Teams, including its sidebar entry.
export const navSelection =
  "relative desktop:rounded-l-none desktop:bg-sidebar-accent desktop:text-foreground desktop:before:pointer-events-none desktop:before:absolute desktop:before:inset-y-0 desktop:before:left-0 desktop:before:w-0.5 desktop:before:bg-primary";

// Indent contents, keeping every row's background and menu on the same edges.
export const workTreeToggleWidth = "w-6 mobile:w-8 pointer-coarse:w-8";
export const workTreeToggleSpace = "pl-6 mobile:pl-8 pointer-coarse:pl-8";
// Git worktrees have one extra step (pl-2) before the toggle.
export const workSessionIndent =
  "pl-8 mobile:pl-10 pointer-coarse:pl-10 [.nav-plain-folder_&]:pl-6 mobile:[.nav-plain-folder_&]:pl-8 pointer-coarse:[.nav-plain-folder_&]:pl-8";

// The whole work row, including the menu, owns the background. Keep the
// button transparent so its own hover state cannot cover the current tab.
export const workTabSelection = "bg-primary/14 dark:bg-primary/22";
export const workRowButton =
  "hover:bg-transparent active:bg-transparent data-open:hover:bg-transparent";
// Extend the touch target into the left gutter, away from the name button.
export const workTreeToggle = cn(
  workTreeToggleWidth,
  "nav-worktree-toggle text-muted-foreground hover:text-foreground aria-expanded:bg-transparent aria-expanded:hover:bg-accent mobile:h-touch pointer-coarse:h-touch after:left-auto after:right-0 after:translate-x-0 after:-translate-y-1/2",
);
// Reserve a full touch column even in compact rows. Keep Button's vertical
// margins tied to row height, and leave the separate left toggle alone.
export const workActionColumns = cn(
  "mobile:[&_.button-target[data-size^=icon]:not(.nav-worktree-toggle)]:mx-0 mobile:[&_.button-target[data-size^=icon]:not(.nav-worktree-toggle)]:min-w-touch-lg",
  "pointer-coarse:[&_.button-target[data-size^=icon]:not(.nav-worktree-toggle)]:mx-0 pointer-coarse:[&_.button-target[data-size^=icon]:not(.nav-worktree-toggle)]:min-w-touch-lg",
);
export const workRowAction =
  "text-muted-foreground hover:text-foreground [@media(hover:hover)_and_(pointer:fine)]:opacity-0 mobile:opacity-100 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 data-[state=open]:opacity-100 [button[data-state=open]:not(.nav-worktree-toggle)~&]:opacity-100 has-[~button[data-state=open]]:opacity-100";
// On touch screens the menu spans both lines. Keep the time clear of its
// tap target and aligned even on rows with no available actions.
export const workRowMenu = cn(
  workRowAction,
  "absolute top-1 right-0 mobile:top-0 pointer-coarse:top-0",
);
export const workConversationButton =
  "w-full flex-col justify-center rounded-md py-1 pr-1.5 mobile:min-h-touch pointer-coarse:min-h-touch mobile:pr-1 text-sidebar-muted-foreground [&_.cli-icon]:shrink-0 [&_.cli-icon]:opacity-80 aria-[current=page]:[&_.cli-icon]:opacity-100";
export const workConversationTitle =
  "flex min-w-0 items-center gap-1 leading-snug desktop:min-h-row-dense desktop:pointer-coarse:min-h-0";
export const workTitleWithMenu =
  "pr-6 mobile:pr-touch-lg pointer-coarse:pr-touch-lg";
export const workConversationDetail =
  "nav-child-detail pl-4 flex min-w-0 items-center gap-1 desktop:gap-0.5 mobile:pr-touch-lg pointer-coarse:pr-touch-lg text-2xs leading-3 font-normal whitespace-nowrap text-sidebar-muted-foreground";
export const workElapsed =
  "ml-auto shrink-0 pl-1.5 text-2xs leading-3 tabular-nums";
export const workSingleLine =
  "min-h-row-dense mobile:min-h-touch pointer-coarse:min-h-touch";
// The parent title starts after its status (12px), team icon (16px) and two 4px gaps.
export const workChildIndent = cn(workSessionIndent, "[&>:first-child]:ml-9");

export function NavListItem({
  active = false,
  icon: Icon,
  label,
  description,
  trailing,
  children,
  nested,
  multiline,
  chevron,
  ...props
}: Omit<ComponentProps<"button">, "className"> & {
  active?: boolean;
  icon?: LucideIcon;
  label?: ReactNode;
  description?: ReactNode;
  trailing?: ReactNode;
  nested?: boolean;
  multiline?: boolean;
  chevron?: boolean;
}) {
  return (
    <button
      type="button"
      data-active={active || undefined}
      aria-current={active ? "page" : undefined}
      title={typeof label === "string" ? label : undefined}
      className={cn(
        "relative flex min-h-touch w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1 text-left text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 mobile:text-sm mobile:min-h-touch desktop:min-h-row desktop:pointer-coarse:min-h-touch",
        !description && !children && "desktop:py-1.5",
        multiline && "items-start py-2.5 font-normal",
        nested && "pl-8",
        active
          ? navSelection
          : "text-sidebar-foreground/85 [@media(hover:hover)]:hover:bg-sidebar-accent/70 [@media(hover:hover)]:hover:text-foreground",
      )}
      {...props}
    >
      {Icon && (
        <Icon
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground",
            active && "desktop:text-primary",
          )}
          aria-hidden="true"
        />
      )}
      {label != null && (
        <span className="min-w-0 flex-1 wrap-anywhere">
          {label}
          {description && (
            <span className="block text-2xs font-normal text-muted-foreground">
              {description}
            </span>
          )}
        </span>
      )}
      {children}
      {trailing !== undefined && trailing !== null && trailing !== false && (
        <span className="inline-flex min-w-4 shrink-0 items-center justify-center empty:hidden">
          {trailing}
        </span>
      )}
      {chevron !== false && (
        <ChevronRight
          className={cn(
            "ml-auto size-4 shrink-0 text-muted-foreground",
            chevron === undefined && "hidden mobile:block",
          )}
          aria-hidden="true"
        />
      )}
    </button>
  );
}
