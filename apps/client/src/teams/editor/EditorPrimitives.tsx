import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  MoreHorizontal,
  Server,
  Trash2,
} from "lucide-react";
import { cn } from "cn";
import { childTeamText } from "@iori/protocol";
import { Button } from "../../components/ui/button.tsx";
import { Textarea } from "../../components/ui/textarea.tsx";
import { Label } from "../../components/ui/label.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import {
  ContextMenuItem,
  ContextMenuSeparator,
} from "../../components/ui/context-menu.tsx";
import { useI18n } from "../context.tsx";
import type { Role } from "../team-data.ts";
import type { ShortSelectOption } from "./types.ts";

export const wrappingSelectClass =
  "w-full min-w-0 min-h-8 whitespace-normal [overflow-wrap:anywhere] data-[size=default]:h-auto data-[size=sm]:h-auto *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:line-clamp-none mobile:min-h-10";

export function ShortSelect({
  label,
  labelClassName,
  value,
  options,
  onChange,
  disabled,
  size = "sm",
  className,
  "data-iori-field": field,
}: {
  disabled?: boolean;
  label: string;
  labelClassName?: string;
  value?: string;
  options: readonly string[] | readonly ShortSelectOption[];
  onChange: (value: string | undefined) => void;
  size?: "sm" | "default";
  className?: string;
  "data-iori-field"?: string;
}) {
  const { t } = useI18n();
  return (
    <Select
      value={value === undefined ? "unspecified" : `option:${value}`}
      onValueChange={(next) =>
        onChange(
          next === "unspecified" ? undefined : next.slice("option:".length),
        )
      }
    >
      <SelectTrigger
        size={size}
        aria-label={t(label)}
        data-iori-field={field}
        disabled={disabled}
        className={cn(
          wrappingSelectClass,
          "min-h-7 gap-1.5 px-2 text-xs",
          className,
        )}
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-1 @xl/execution:justify-start">
          {labelClassName && (
            <span className={labelClassName}>
              <span>{t(label)}</span>:
            </span>
          )}
          <SelectValue />
        </span>
      </SelectTrigger>
      <SelectContent
        position="popper"
        className="max-w-(--radix-select-content-available-width) [overflow-wrap:anywhere]"
      >
        <SelectItem value="unspecified">{t("Not specified")}</SelectItem>
        {options.map((option) => {
          const { value, label, description }: ShortSelectOption =
            typeof option === "string"
              ? { value: option, label: option }
              : option;
          return (
            <SelectItem
              value={`option:${value}`}
              key={value}
              title={description}
            >
              {label}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

export function Field({
  label,
  children,
  hint,
  hideLabel = false,
  className,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  hideLabel?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {(!hideLabel || hint) && (
        <div className="flex min-w-0 flex-col gap-0.5">
          <Label
            className={cn(
              "text-xs font-medium text-foreground",
              hideLabel && "sr-only",
            )}
          >
            {t(label)}
          </Label>
          {hint && (
            <p className="text-2xs leading-relaxed text-muted-foreground [word-break:auto-phrase]">
              {t(hint)}
            </p>
          )}
        </div>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function GrowingText({
  value,
  onChange,
  label,
  rows = 4,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  rows?: number;
  className?: string;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry!.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = "auto";
      const border = el.offsetHeight - el.clientHeight;
      el.style.height = `${Math.max(el.scrollHeight + border, rows * 22 + 16)}px`;
    }
  }, [value, rows, width]);
  return (
    <Textarea
      ref={ref}
      rows={rows}
      value={value}
      aria-label={t(label)}
      className={cn(
        "min-h-14 resize-y overflow-hidden leading-relaxed",
        className,
      )}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

// The menu can finish closing after a dialog or its model picker has taken focus.
export function keepDialogFocus(event: Event) {
  if (document.activeElement?.closest('[role="dialog"]'))
    event.preventDefault();
}

export function ActionsMenu({
  label,
  children,
  size = "icon-sm",
  triggerClassName,
}: {
  label: string;
  children: ReactNode;
  size?: "icon-sm" | "icon-touch" | "icon";
  triggerClassName?: string;
}) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={size}
          aria-label={t(label)}
          data-iori-action={
            label === "Team actions" ? "team-actions" : undefined
          }
          className={cn("shrink-0 text-muted-foreground", triggerClassName)}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onCloseAutoFocus={keepDialogFocus}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TeamMenuItems({
  context = false,
  isDefault,
  onOpen,
  onDuplicate,
  onReplaceModel,
  onCopy,
  onDelete,
  hidden,
  onHidden,
}: {
  context?: boolean;
  isDefault: boolean;
  onOpen?: () => void;
  onDuplicate: () => void;
  onReplaceModel: () => void;
  onCopy: () => void;
  onDelete: () => void;
  hidden: boolean;
  onHidden: () => void;
}) {
  const { t } = useI18n();
  const Item = context ? ContextMenuItem : DropdownMenuItem;
  const Separator = context ? ContextMenuSeparator : DropdownMenuSeparator;
  return (
    <>
      {onOpen && (
        <Item data-iori-action="team-open" onSelect={onOpen}>
          {t("Open")}
        </Item>
      )}
      <Item data-iori-action="team-duplicate" onSelect={onDuplicate}>
        <Copy className="size-3.5" aria-hidden="true" />
        {t("Duplicate")}
      </Item>
      <Item onSelect={onReplaceModel}>
        <ArrowLeftRight className="size-3.5" aria-hidden="true" />
        {t("Replace model")}
      </Item>
      <Item data-iori-action="team-copy" onSelect={onCopy}>
        <Server className="size-3.5" aria-hidden="true" />
        {t("Copy to another Host")}
      </Item>
      <Item data-iori-action="team-hidden-set" onSelect={onHidden}>
        {hidden ? (
          <Eye className="size-3.5" aria-hidden="true" />
        ) : (
          <EyeOff className="size-3.5" aria-hidden="true" />
        )}
        {t(
          hidden
            ? "Show in pickers"
            : isDefault
              ? "Hide from pickers and clear default"
              : "Hide from pickers",
        )}
      </Item>
      <Separator />
      <Item
        data-iori-action="team-delete"
        variant="destructive"
        onSelect={onDelete}
      >
        <Trash2 className="size-3.5" aria-hidden="true" />
        {t("Delete")}
      </Item>
    </>
  );
}

export function TextPreview({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  const { t } = useI18n();
  return (
    <Collapsible className={cn("min-w-0", className)}>
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="flex h-auto w-full justify-start gap-1.5 px-1 py-2 text-xs font-medium text-foreground [&[data-state=open]>svg]:rotate-90"
        >
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground transition-transform"
            aria-hidden="true"
          />
          <span>{t(title)}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1.5 rounded-md border border-border-subtle bg-terminal p-3 font-mono text-2xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] text-terminal-foreground">
          {children}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function ChildText({ value }: { value: Role }) {
  return <p className="m-0 whitespace-pre-wrap">{childTeamText(value)}</p>;
}

export function InlineAlertBanner({
  message,
  actionLabel,
  actionPending,
  onAction,
  tone = "error",
}: {
  message: string;
  actionLabel?: string;
  actionPending?: boolean;
  onAction?: () => void;
  tone?: "error" | "status";
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs [overflow-wrap:anywhere]",
        tone === "error"
          ? "border-status-failed-border bg-status-failed-bg/45 text-status-failed-text"
          : "border-border bg-sidebar/60 text-foreground",
      )}
    >
      <span className="min-w-0 flex-1">{message}</span>
      {actionLabel && onAction && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          pending={actionPending}
          onClick={onAction}
        >
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
