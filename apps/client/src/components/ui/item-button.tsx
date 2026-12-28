import type { ComponentProps } from "react"
import { cn } from "cn"

// In-place actions inherit the surrounding text and surface. The focus ring
// stays inside the hit area, including in clipped and virtualized lists.
export function ItemButton({
  kind,
  className,
  ...props
}: ComponentProps<"button"> & { kind: "row" | "inline" | "tab" }) {
  return (
    <button
      type="button"
      className={cn(
        "min-w-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 disabled:cursor-not-allowed",
        kind === "row" && "flex text-left transition-colors",
        kind === "tab" && "inline-flex items-center justify-center text-xs font-medium transition-colors",
        kind === "inline" && "rounded-xs",
        className
      )}
      {...props}
    />
  )
}
