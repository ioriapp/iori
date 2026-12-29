import * as React from "react"
import { cn } from "cn"
import { Progress as ProgressPrimitive } from "radix-ui"

function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  const percent = typeof value === "number" ? Math.min(100, Math.max(0, value)) : null
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      value={percent}
      className={cn(
        "relative flex h-1 w-full items-center overflow-x-hidden rounded-md bg-muted",
        className
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full shrink-0 bg-primary data-[state=indeterminate]:w-1/3 motion-safe:data-[state=indeterminate]:animate-[progress-slide_1.5s_linear_-375ms_infinite] motion-reduce:animate-none"
        style={percent === null ? undefined : { transform: `translateX(-${100 - percent}%)` }}
      />
    </ProgressPrimitive.Root>
  )
}

export { Progress }
