import { Kbd } from "./kbd"
import * as React from "react"
import { Command as CommandPrimitive } from "cmdk"
import { cn } from "cn"
import { useUiTranslation } from "../use-ui-translation.ts"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  dialogScrollClass,
} from "./dialog.tsx"
import {
  InputGroup,
  InputGroupAddon,
} from "./input-group.tsx"
import { SearchIcon, CheckIcon } from "lucide-react"

function Command({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        "flex size-full flex-col overflow-hidden rounded-xl bg-popover p-1 text-popover-foreground",
        className
      )}
      {...props}
    />
  )
}

function CommandDialog({
  title = "Command Palette",
  description = "Search for a command to run...",
  children,
  className,
  showCloseButton = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  ...props
}: React.ComponentProps<typeof Dialog> &
  Pick<
    React.ComponentProps<typeof DialogContent>,
    | "onOpenAutoFocus"
    | "onCloseAutoFocus"
    | "onEscapeKeyDown"
    | "onInteractOutside"
  > & {
    title?: string
    description?: string
    className?: string
    showCloseButton?: boolean
  }) {
  return (
    <Dialog {...props}>
      <DialogContent
        data-command-dialog=""
        className={cn(
          "top-[calc(var(--dialog-start)+var(--dialog-space)/3)] max-h-[calc(var(--dialog-space)*2/3-1rem)] translate-y-0 overflow-hidden rounded-xl! p-0",
          className
        )}
        showCloseButton={showCloseButton}
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={onEscapeKeyDown}
        onInteractOutside={onInteractOutside}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function CommandInputGroup({
  children,
  endAction,
}: {
  children: React.ReactNode
  endAction?: React.ReactNode
}) {
  return (
    <div data-slot="command-input-wrapper" className="shrink-0 p-1 pb-0">
      <InputGroup className="h-8! bg-input/20 dark:bg-input/30">
        {children}
        <InputGroupAddon>
          <SearchIcon className="size-3.5 shrink-0 opacity-50" />
        </InputGroupAddon>
        {endAction && (
          <InputGroupAddon align="inline-end">{endAction}</InputGroupAddon>
        )}
      </InputGroup>
    </div>
  )
}

function CommandInput({
  className,
  endAction,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input> & {
  endAction?: React.ReactNode
}) {
  return (
    <CommandInputGroup endAction={endAction}>
      <CommandPrimitive.Input
        data-slot="input-group-control"
        className={cn(
          "h-full w-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-2 py-1 text-xs/relaxed shadow-none outline-none disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        {...props}
      />
    </CommandInputGroup>
  )
}

function CommandList({
  className,
  showScrollbar = true,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.List> & {
  showScrollbar?: boolean
}) {
  const t = useUiTranslation()
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      label={props["aria-label"] ?? t("Suggestions")}
      className={cn(
        "max-h-72 scroll-py-1 overflow-x-hidden overflow-y-auto outline-none",
        showScrollbar ? dialogScrollClass : "no-scrollbar",
        className
      )}
      {...props}
    />
  )
}

function CommandEmpty({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  return (
    <CommandPrimitive.Empty
      data-slot="command-empty"
      className={cn("py-6 text-center text-xs/relaxed", className)}
      {...props}
    />
  )
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "overflow-hidden p-1 text-foreground **:[[cmdk-group-heading]]:px-2.5 **:[[cmdk-group-heading]]:py-1.5 **:[[cmdk-group-heading]]:text-xs **:[[cmdk-group-heading]]:font-medium **:[[cmdk-group-heading]]:text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

function CommandSeparator({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="command-separator"
      className={cn("-mx-1 my-1 h-px bg-border/50", className)}
      {...props}
    />
  )
}

function CommandItem({
  className,
  children,
  showCheck = true,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Item> & {
  showCheck?: boolean
}) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "group/command-item relative flex min-h-7 cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 text-xs/relaxed outline-hidden select-none in-data-[slot=dialog-content]:rounded-md data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-selected:bg-primary/15 data-selected:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5 data-selected:*:[svg]:text-foreground",
        className
      )}
      {...props}
    >
      {children}
      {showCheck && (
        <CheckIcon className="ml-auto opacity-0 [[data-slot=command-shortcut]~&]:hidden group-data-[checked=true]/command-item:opacity-100" />
      )}
    </CommandPrimitive.Item>
  )
}

function CommandShortcut({
  className,
  ...props
}: React.ComponentProps<typeof Kbd>) {
  return (
    <Kbd
      data-slot="command-shortcut"
      className={cn(
        "ml-auto tracking-widest",
        className
      )}
      {...props}
    />
  )
}

export {
  Command,
  CommandDialog,
  CommandInput,
  CommandInputGroup,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
}
