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

// Tree rows with their own sorting, dragging and context menus share the
// selection treatment without nesting another interactive control.
export const navSelection =
  "relative desktop:rounded-l-none desktop:bg-sidebar-accent desktop:text-foreground desktop:before:pointer-events-none desktop:before:absolute desktop:before:inset-y-0 desktop:before:left-0 desktop:before:w-0.5 desktop:before:bg-primary";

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
        "relative flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1 text-left text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 mobile:text-sm mobile:min-h-touch-lg desktop:min-h-0 desktop:pointer-coarse:min-h-touch",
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
