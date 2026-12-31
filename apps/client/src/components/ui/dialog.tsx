"use client"

import * as React from "react"
import { cn } from "cn"
import { useUiTranslation } from "../use-ui-translation.ts"
import { Dialog as DialogPrimitive } from "radix-ui"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"
import "./dialog-full-screen.css"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn("fixed inset-0 z-(--z-modal) bg-scrim", className)}
      {...props}
    />
  )
}

const workFrame = {
  "work-compact": "h-94",
  work: "h-140",
  "work-tall": "h-175",
  "work-wide": "h-175 w-[min(60rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] sm:max-w-240",
}

function captureDialogOpener(dialog?: HTMLElement | null): HTMLElement | null {
  if (typeof document === "undefined") return null
  const active = document.activeElement
  if (
    !(active instanceof HTMLElement) ||
    active === document.body ||
    active === document.documentElement ||
    dialog?.contains(active)
  ) {
    return null
  }
  if (active.closest('[role="menu"]')) {
    const trigger = document.querySelector<HTMLElement>(
      '[aria-haspopup="menu"][aria-expanded="true"], [aria-haspopup="menu"][data-state="open"]'
    )
    if (trigger) return trigger
  }
  return active
}

function restoreDialogFocus(opener: HTMLElement | null) {
  if (typeof document === "undefined") return
  // Another dialog or interactive control already holds focus.
  const current = document.activeElement
  if (current && current !== document.body && current !== document.documentElement) {
    return
  }
  if (
    opener &&
    opener.isConnected &&
    !opener.matches(":disabled") &&
    opener.getClientRects().length > 0 &&
    getComputedStyle(opener).visibility !== "hidden"
  ) {
    opener.focus({ preventScroll: true })
    return
  }
  const fallback =
    document.querySelector<HTMLElement>(
      '[data-iori-view="settings"] [role="tab"][aria-selected="true"]'
    ) ??
    document.querySelector<HTMLElement>(
      '[data-iori-view="settings"] h2, [data-iori-view="settings"] button:not(:disabled)'
    )
  fallback?.focus({ preventScroll: true })
}

function DialogUnmountFocusGuard({
  openerRef,
  closedNormallyRef,
}: {
  openerRef: React.RefObject<HTMLElement | null>
  closedNormallyRef: React.RefObject<boolean>
}) {
  if (openerRef.current === null) {
    openerRef.current = captureDialogOpener()
  }
  React.useEffect(() => {
    closedNormallyRef.current = false
    return () => {
      const opener = openerRef.current
      openerRef.current = null
      requestAnimationFrame(() => {
        if (closedNormallyRef.current) return
        restoreDialogFocus(opener)
      })
    }
  }, [openerRef, closedNormallyRef])
  return null
}

function DialogContent({
  className,
  children,
  frame = "confirm",
  showCloseButton = true,
  closeDisabled = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onCompositionStartCapture,
  onCompositionEndCapture,
  onBlurCapture,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  frame?: "confirm" | keyof typeof workFrame
  showCloseButton?: boolean
  closeDisabled?: boolean
}) {
  const t = useUiTranslation()
  const composing = React.useRef(false)
  const openerRef = React.useRef<HTMLElement | null>(null)
  const closedNormallyRef = React.useRef(false)
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        onCloseAutoFocus={(event) => {
          closedNormallyRef.current = true
          const opener = openerRef.current
          openerRef.current = null
          onCloseAutoFocus?.(event)
          if (event.defaultPrevented) return
          queueMicrotask(() => restoreDialogFocus(opener))
        }}
        onCompositionStartCapture={(event) => {
          composing.current = true
          onCompositionStartCapture?.(event)
        }}
        onCompositionEndCapture={(event) => {
          composing.current = false
          onCompositionEndCapture?.(event)
        }}
        onBlurCapture={(event) => {
          composing.current = false
          onBlurCapture?.(event)
        }}
        onEscapeKeyDown={(event) => {
          if (composing.current || event.isComposing || event.keyCode === 229) {
            event.preventDefault()
            return
          }
          onEscapeKeyDown?.(event)
        }}
        onOpenAutoFocus={(event) => {
          composing.current = false
          closedNormallyRef.current = false
          const dialog = event.target as HTMLElement
          openerRef.current ??= captureDialogOpener(dialog)
          onOpenAutoFocus?.(event)
          if (event.defaultPrevented) return
          const buttons = dialog.querySelectorAll<HTMLButtonElement>(
            '[data-slot="dialog-footer"] button:not(:disabled)'
          )
          const input = dialog.querySelector(
            'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea, [contenteditable="true"]'
          )
          const first = Array.from(
            dialog.querySelectorAll<HTMLElement>(
              "button, input, textarea, select, [tabindex]"
            )
          ).find(
            (element) =>
              element.tabIndex >= 0 &&
              !element.matches(":disabled") &&
              element.getClientRects().length > 0 &&
              getComputedStyle(element).visibility !== "hidden"
          )
          if (!input && buttons.length > 1) {
            event.preventDefault()
            buttons[0].focus({ preventScroll: true })
          } else if (!input || first?.matches('[data-slot="dialog-close"]')) {
            event.preventDefault()
            dialog.focus({ preventScroll: true })
          }
        }}
        data-slot="dialog-content"
        data-dialog-frame={frame === "confirm" ? undefined : frame}
        tabIndex={-1}
        className={cn(
          "fixed top-1/2 left-1/2 z-(--z-modal) grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border border-border bg-popover p-5 text-sm text-popover-foreground shadow-lg outline-none focus-visible:outline-none sm:max-w-md has-data-[slot=dialog-body]:flex has-data-[slot=dialog-body]:flex-col",
          frame !== "confirm" &&
            "dialog-full-screen flex w-[min(35rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden shadow-md sm:max-w-140 short-landscape:gap-2 short-landscape:py-2",
          frame !== "confirm" && workFrame[frame],
          className
        )}
        {...props}
      >
        <DialogUnmountFocusGuard
          openerRef={openerRef}
          closedNormallyRef={closedNormallyRef}
        />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              disabled={closeDisabled}
              className="absolute top-3 right-3"
              size="icon"
            >
              <XIcon />
              <span className="sr-only">{t("Close")}</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5 pr-8", className)}
      {...props}
    />
  )
}

const dialogScrollClass = "overflow-y-auto [scrollbar-gutter:stable]"

// Between the header and footer of a tall dialog, only this part scrolls.
function DialogBody({
  className,
  onScroll,
  ...props
}: React.ComponentProps<"div">) {
  const [body, setBody] = React.useState<HTMLDivElement | null>(null)
  const syncScrollable = React.useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    const content = element.closest<HTMLElement>('[data-slot="dialog-content"]')
    if (!content) return
    const canScroll =
      element.scrollHeight > element.clientHeight &&
      element.scrollTop + element.clientHeight < element.scrollHeight - 1
    content.toggleAttribute("data-body-scrollable", canScroll)
  }, [])

  React.useEffect(() => {
    if (!body) return
    const content = body.closest<HTMLElement>('[data-slot="dialog-content"]')
    const resize = new ResizeObserver(() => syncScrollable(body))
    // A fixed body can overflow when only its fields grow or are replaced.
    const observeFields = () => {
      resize.disconnect()
      resize.observe(body)
      for (const child of body.children) resize.observe(child)
      syncScrollable(body)
    }
    observeFields()
    const changes = new MutationObserver(observeFields)
    changes.observe(body, { childList: true })
    return () => {
      changes.disconnect()
      resize.disconnect()
      content?.removeAttribute("data-body-scrollable")
    }
  }, [body, syncScrollable])

  return (
    <div
      ref={setBody}
      data-slot="dialog-body"
      onScroll={(event) => {
        onScroll?.(event)
        syncScrollable(event.currentTarget)
      }}
      className={cn("-mx-5 grid min-h-0 gap-4 px-5", dialogScrollClass, className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  const t = useUiTranslation()
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 md:flex-row md:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">{t("Close")}</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base font-semibold text-foreground",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "[word-break:auto-phrase] text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  dialogScrollClass,
}
