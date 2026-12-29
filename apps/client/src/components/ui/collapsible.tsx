import { useLayoutEffect, useRef } from "react"
import { ChevronRight } from "lucide-react"
import { cn } from "cn"
import { Collapsible as CollapsiblePrimitive } from "radix-ui"

function Collapsible({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.Root>) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />
}

function CollapsibleTrigger({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleTrigger>) {
  return (
    <CollapsiblePrimitive.CollapsibleTrigger
      data-slot="collapsible-trigger"
      {...props}
    />
  )
}

function CollapsibleContent({
  ...props
}: React.ComponentProps<typeof CollapsiblePrimitive.CollapsibleContent>) {
  return (
    <CollapsiblePrimitive.CollapsibleContent
      data-slot="collapsible-content"
      {...props}
    />
  )
}

// Radix temporarily disables transitions on Content while measuring it.
// Animate the parent grid so the mounted form keeps its values and height.
function PersistentCollapsibleContent({
  id,
  open,
  children,
  className,
}: {
  id?: string
  open: boolean
  children: React.ReactNode
  className?: string
}) {
  const grid = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = grid.current
    if (!node) return
    if (!open && node.contains(document.activeElement)) {
      node
        .closest('[data-slot="collapsible"]')
        ?.querySelector<HTMLElement>('[data-slot="collapsible-trigger"]')
        ?.focus({ preventScroll: true })
    }
    node.inert = !open
  }, [open])

  return (
    <div
      id={id}
      ref={grid}
      aria-hidden={!open}
      className={cn(
        "grid transition-[grid-template-rows] duration-150 motion-reduce:transition-none",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
      )}
    >
      <CollapsiblePrimitive.Content
        forceMount
        data-slot="persistent-collapsible-content"
        className="min-h-0 min-w-0 overflow-hidden"
      >
        <div className={className}>{children}</div>
      </CollapsiblePrimitive.Content>
    </div>
  )
}

function CollapsibleChevron({
  open,
  muted,
  className,
}: {
  open?: boolean
  muted?: boolean
  className?: string
}) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={cn(
        "size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none",
        open === undefined
          ? "[[aria-expanded=true]>&]:rotate-90"
          : open && "rotate-90",
        muted && "text-muted-foreground",
        className
      )}
    />
  )
}

export {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
  PersistentCollapsibleContent,
  CollapsibleChevron,
}
