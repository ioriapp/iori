import type { ComponentProps } from "react"
import { cn } from "cn"

// Keep the browser's picker, keyboard controls and native form events.
export function NativeSelect({
  compact,
  className,
  ...props
}: ComponentProps<"select"> & { compact?: boolean }) {
  return (
    <select
      data-size={compact ? "xs" : "default"}
      className={cn(
        "target-spacing min-w-0 border border-input text-xs text-foreground disabled:opacity-60",
        compact
          ? "h-6 rounded-sm bg-background px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          : "h-7 rounded-md bg-card px-2 focus-visible:outline-2 focus-visible:outline-ring dark:bg-input/25",
        className
      )}
      {...props}
    />
  )
}

export function Radio({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  return <input type="radio" className={cn("size-4 shrink-0 accent-primary scheme-light dark:scheme-dark", className)} {...props} />
}
