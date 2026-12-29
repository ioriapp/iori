import { ItemButton } from "../components/ui/item-button.tsx";
import { translator } from "../i18n.ts";
import { useRef, useState } from "react";
import { ChevronDown, Send } from "lucide-react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import { cn } from "../lib/utils.ts";

export type AgentTarget = {
  terminalId: string;
  worktreePath: string;
  label: string;
  isTeamParent: boolean;
  cliName?: string;
};

export type AgentTargetPickerProps = {
  targets: AgentTarget[];
  locale: string;
  label: string;
  actionId: string;
  disabled?: boolean;
  compact?: boolean;
  size?: "xs" | "default";
  variant?: "default" | "secondary" | "outline" | "ghost";
  className?: string;
  onLaunchCli?: () => void;
  onSend: (terminalId?: string) => void;
};

export function AgentTargetPicker({
  targets,
  locale,
  label,
  actionId,
  disabled = false,
  compact = false,
  size,
  variant = "outline",
  className,
  onLaunchCli,
  onSend,
}: AgentTargetPickerProps) {
  const t = translator(locale);
  const [open, setOpen] = useState(false);
  const skipCloseAutoFocus = useRef(false);

  if (targets.length === 1) {
    const only = targets[0]!;
    const name = [only.cliName, only.label].filter(Boolean).join(" · ");
    return (
      <Button
        type="button"
        size={compact ? "icon" : size}
        variant={variant}
        disabled={disabled}
        aria-label={compact ? label : undefined}
        title={name ? label + " · " + name : label}
        data-iori-action={actionId}
        className={cn("max-w-full", className)}
        onClick={() => onSend(only.terminalId)}
      >
        <Send aria-hidden="true" />
        {!compact && (
          <span className="truncate">
            {label}
            {name && " · " + name}
          </span>
        )}
      </Button>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) skipCloseAutoFocus.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          size={compact ? "icon" : size}
          variant={variant}
          disabled={targets.length > 0 && disabled}
          aria-label={compact ? label : undefined}
          title={compact ? label : undefined}
          data-iori-action={actionId}
          className={cn(className, compact && "gap-0.5")}
        >
          <Send aria-hidden="true" className={compact ? "size-3" : undefined} />
          {!compact && <span>{label}</span>}
          <ChevronDown
            aria-hidden="true"
            className={cn("opacity-70", compact && "size-2")}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-64 gap-1 p-1.5"
        onCloseAutoFocus={(event) => {
          if (!skipCloseAutoFocus.current) return;
          skipCloseAutoFocus.current = false;
          event.preventDefault();
        }}
      >
        <div className="px-2 py-1 text-2xs font-medium text-muted-foreground">
          {targets.length
            ? t("Select destination")
            : t("No destination CLI is available.")}
          {!targets.length && onLaunchCli && (
            <Button
              className="mt-2 w-full"
              onClick={() => {
                setOpen(false);
                onLaunchCli();
              }}
            >
              {t("Launch CLI")}
            </Button>
          )}
        </div>
        <div className="flex flex-col gap-0.5">
          {targets.map((target) => (
            <ItemButton
              kind="row"
              key={target.terminalId}
              data-iori-action="agent-target-option"
              data-terminal-id={target.terminalId}
              title={`${target.label}\n${target.worktreePath}`}
              className="w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-xs text-popover-foreground hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground [@media(pointer:coarse)]:min-h-11"
              onClick={() => {
                skipCloseAutoFocus.current = true;
                setOpen(false);
                onSend(target.terminalId);
              }}
            >
              <span className="min-w-0 truncate">{target.label}</span>
              {target.isTeamParent ? (
                <Badge variant="secondary">Orchestrator</Badge>
              ) : target.cliName ? (
                <Badge variant="outline">{target.cliName}</Badge>
              ) : null}
            </ItemButton>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
