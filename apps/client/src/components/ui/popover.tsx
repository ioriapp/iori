import * as React from "react"
import { windowCollisionPadding } from "./window-collision-padding"
import { cn } from "cn"
import { Popover as PopoverPrimitive } from "radix-ui"

// Same wait as VS Code's workbench.hover.delay.
const HOVER_POPOVER_DELAY_MS = /Mac/.test(navigator.platform) ? 1500 : 500

/**
 * Opens one of several popovers on mouse hover, and pins it once activated.
 * After a pinned popover closes, hover stays off until the pointer leaves.
 */
function useHoverPopover({
  triggerSelector,
  contentSelector,
  keepOpen,
  onClose,
}: {
  triggerSelector: string
  contentSelector: string
  /** Ignore pointer leave, for example while a nested menu is open. */
  keepOpen: boolean
  onClose: () => void
}) {
  const [opened, setOpened] = React.useState<string | null>(null)
  const [pinned, setPinned] = React.useState(false)
  const [takeFocus, setTakeFocus] = React.useState(false)
  const suppressed = React.useRef<string | null>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  React.useEffect(() => () => clearTimeout(timer.current), [])

  const cancelHover = () => clearTimeout(timer.current)
  const close = () => {
    cancelHover()
    if (pinned && opened) suppressed.current = opened
    setOpened(null)
    setPinned(false)
    setTakeFocus(false)
    onClose()
  }
  const open = (key: string) => {
    cancelHover()
    setPinned(true)
    setTakeFocus(true)
    setOpened(key)
  }
  const pin = () => {
    cancelHover()
    setPinned(true)
  }
  const leavesTo = (related: EventTarget | null, selector: string) =>
    !pinned &&
    !keepOpen &&
    !(related instanceof Element && related.closest(selector))

  return {
    takeFocus,
    pin,
    popoverProps: (key: string) => ({
      open: opened === key,
      onOpenChange: (value: boolean) => (value ? open(key) : close()),
    }),
    triggerProps: (key: string) => ({
      onPointerEnter: (event: React.PointerEvent) => {
        if (event.pointerType !== "mouse") return
        if (pinned || suppressed.current === key) return
        cancelHover()
        timer.current = setTimeout(() => setOpened(key), HOVER_POPOVER_DELAY_MS)
      },
      onPointerLeave: (event: React.PointerEvent) => {
        if (suppressed.current === key) suppressed.current = null
        cancelHover()
        if (leavesTo(event.relatedTarget, contentSelector)) setOpened(null)
      },
      onClick: (event: React.MouseEvent) => {
        event.preventDefault()
        if (pinned && opened === key) close()
        else open(key)
      },
    }),
    contentProps: {
      onPointerEnter: cancelHover,
      onPointerLeave: (event: React.PointerEvent) => {
        if (leavesTo(event.relatedTarget, triggerSelector)) close()
      },
    },
  }
}

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  collisionPadding,
  onCloseAutoFocus,
  align = "center",
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-(--z-toast) flex max-h-(--radix-popover-content-available-height) w-72 origin-(--radix-popover-content-transform-origin) flex-col gap-3 overflow-y-auto rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground shadow-md outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (event.defaultPrevented) return

          const activeElement = document.activeElement
          if (
            activeElement &&
            activeElement !== document.body &&
            !(
              event.target instanceof Node && event.target.contains(activeElement)
            )
          ) {
            event.preventDefault()
          }
        }}
        collisionPadding={windowCollisionPadding(collisionPadding)}
      />
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

function PopoverHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="popover-header"
      className={cn("flex flex-col gap-1 text-xs", className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return (
    <div
      data-slot="popover-title"
      className={cn("text-sm font-medium", className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="popover-description"
      className={cn("text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  useHoverPopover,
}
