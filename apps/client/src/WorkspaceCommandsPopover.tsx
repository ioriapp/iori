import { useEffect, useRef, useState } from "react";
import { Check, Copy, Play } from "lucide-react";
import type { TerminalSummary, WorkspaceCommand } from "@iori/protocol";
import { Button } from "./components/ui/button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover.tsx";
import { StatusDot } from "./components/StatusDot.tsx";
import { native } from "./native.ts";

export type WorkspaceCommandsPopoverProps = {
  commands: WorkspaceCommand[];
  commandTerminals: TerminalSummary[];
  assignedPort?: number;
  onRunCommand: (command: WorkspaceCommand) => void;
  onRestartCommand: (
    terminalId: string,
    report: (error: string) => void,
  ) => void;
  onStopCommand: (terminalId: string, report: (error: string) => void) => void;
  onShowTab: (terminal: TerminalSummary) => void;
  onEditCommands: () => void;
  t: (key: string) => string;
};

function formatPortRange(port: number) {
  return `IORI_PORT: ${port}–${port + 9}`;
}

export function WorkspaceCommandsPopover({
  commands,
  commandTerminals,
  assignedPort,
  onRunCommand,
  onRestartCommand,
  onStopCommand,
  onShowTab,
  onEditCommands,
  t,
}: WorkspaceCommandsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [commandError, setCommandError] = useState("");
  const [copyError, setCopyError] = useState<string>();
  const copiedTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimer.current !== null)
        window.clearTimeout(copiedTimer.current);
    };
  }, []);

  if (commands.length === 0 && commandTerminals.length === 0) return null;

  const runningTerminals = commandTerminals.filter(
    (terminal) => terminal.runCommand?.state === "running",
  );
  const runningCount = runningTerminals.length;
  const triggerLabel =
    runningCount > 0
      ? t("Commands ({count})").replace("{count}", String(runningCount))
      : t("Commands");

  const copyPort = async (port: number) => {
    setCopyError(undefined);
    try {
      await native.clipboardWrite(String(port));
      setCopied(true);
      if (copiedTimer.current !== null)
        window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopyError(t("Could not copy the port."));
    }
  };

  const orphanTerminals = commandTerminals.filter(
    (terminal) =>
      terminal.runCommand &&
      !commands.some(
        (command) => command.id === terminal.runCommand!.commandId,
      ),
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setCommandError("");
        setCopyError(undefined);
        if (!next) setCopied(false);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-[1.125rem] gap-1.5 rounded-sm px-1.5 text-[length:inherit] font-normal text-muted-foreground aria-expanded:border-primary/55 aria-expanded:bg-primary/6"
          data-iori-action="workspace-commands-popover"
          aria-label={triggerLabel}
          title={triggerLabel}
        >
          {runningCount > 0 ? (
            <StatusDot state="active" t={t} aria-hidden="true" />
          ) : (
            <Play size={14} aria-hidden="true" />
          )}
          <span>{triggerLabel}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[25rem] max-w-[calc(100vw-1.25rem)] gap-0 overflow-hidden rounded-lg border border-border bg-popover p-0 text-xs shadow-md motion-reduce:animate-none"
        side="top"
        align="end"
        collisionPadding={10}
        sideOffset={10}
        data-iori-view="workspace-commands-popover"
      >
        {assignedPort !== undefined && (
          <div className="border-b border-border-subtle px-3 py-2">
            <button
              type="button"
              data-iori-action="copy-iori-port"
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 py-1 text-left font-mono text-xs text-foreground transition-colors hover:bg-accent [font-variant-ligatures:none]"
              aria-label={`${t("Copy IORI_PORT")} ${assignedPort}`}
              title={t("Copy IORI_PORT")}
              onClick={() => void copyPort(assignedPort)}
            >
              <span className="min-w-0 truncate tabular-nums">
                {formatPortRange(assignedPort)}
              </span>
              {copied ? (
                <Check
                  className="size-3.5 shrink-0 text-status-running-text"
                  aria-hidden="true"
                />
              ) : (
                <Copy
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              )}
            </button>
            {copyError && (
              <p
                className="mt-1 mb-0 px-1.5 text-xs text-status-failed-text"
                role="alert"
              >
                {copyError}
              </p>
            )}
          </div>
        )}
        <div className="max-h-[min(24rem,calc(100vh-10rem))] overflow-y-auto p-1.5">
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {commands.map((command) => {
              const running = runningTerminals.find(
                (terminal) => terminal.runCommand?.commandId === command.id,
              );
              const exited =
                !running &&
                commandTerminals.find(
                  (terminal) =>
                    terminal.runCommand?.commandId === command.id &&
                    terminal.runCommand.state === "exited",
                );
              if (running) {
                return (
                  <li
                    key={command.id}
                    className="flex min-w-0 items-center gap-1 rounded-md"
                    data-iori-command-row={command.id}
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 min-w-0 flex-1 justify-start gap-2 px-2 text-xs font-normal hover:bg-accent"
                      data-iori-command-id={command.id}
                      onClick={() => {
                        setOpen(false);
                        onShowTab(running);
                      }}
                    >
                      <StatusDot state="active" t={t} />
                      <span className="min-w-0 flex-1 truncate text-left">
                        {command.name}
                      </span>
                      <span className="shrink-0 text-2xs text-muted-foreground">
                        {t("Show tab")}
                      </span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-7 shrink-0 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground"
                      data-iori-action="workspace-command-restart"
                      data-iori-command-id={command.id}
                      onClick={() =>
                        onRestartCommand(running.id, setCommandError)
                      }
                    >
                      {t("command.restart")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-7 shrink-0 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground"
                      data-iori-action="workspace-command-stop"
                      data-iori-command-id={command.id}
                      onClick={() => onStopCommand(running.id, setCommandError)}
                    >
                      {t("Stop")}
                    </Button>
                  </li>
                );
              }
              return (
                <li
                  key={command.id}
                  className="flex min-w-0 items-center"
                  data-iori-command-row={command.id}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 w-full min-w-0 justify-start gap-2 px-2 text-xs font-normal hover:bg-accent"
                    title={command.command}
                    data-iori-command-id={command.id}
                    onClick={() => {
                      setOpen(false);
                      onRunCommand(command);
                    }}
                  >
                    <Play
                      size={14}
                      className="shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate text-left">
                      {command.name}
                    </span>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {t(exited ? "Rerun" : "command.run")}
                    </span>
                  </Button>
                </li>
              );
            })}
            {orphanTerminals.map((terminal) => {
              const run = terminal.runCommand!;
              const running = run.state === "running";
              return (
                <li
                  key={terminal.id}
                  className="flex min-w-0 items-center gap-1 rounded-md"
                  data-iori-command-row={run.commandId}
                >
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 min-w-0 flex-1 justify-start gap-2 px-2 text-xs font-normal hover:bg-accent"
                    onClick={() => {
                      setOpen(false);
                      onShowTab(terminal);
                    }}
                  >
                    <StatusDot
                      state={running ? "active" : "stopped"}
                      animated={running}
                      t={t}
                    />
                    <span className="min-w-0 flex-1 truncate text-left">
                      {run.name}
                    </span>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {t("Show tab")}
                    </span>
                  </Button>
                  {running ? (
                    <>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-7 shrink-0 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground"
                        data-iori-action="workspace-command-restart"
                        onClick={() =>
                          onRestartCommand(terminal.id, setCommandError)
                        }
                      >
                        {t("command.restart")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-7 shrink-0 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground"
                        data-iori-action="workspace-command-stop"
                        onClick={() =>
                          onStopCommand(terminal.id, setCommandError)
                        }
                      >
                        {t("Stop")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="h-7 shrink-0 px-1.5 text-2xs font-normal text-muted-foreground hover:text-foreground"
                      data-iori-action="workspace-command-rerun"
                      onClick={() =>
                        onRestartCommand(terminal.id, setCommandError)
                      }
                    >
                      {t("Rerun")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
        {commandError && (
          <p
            role="alert"
            className="m-0 px-3 py-1.5 text-xs text-status-failed-text"
          >
            {t(commandError)}
          </p>
        )}
        <div className="border-t border-border-subtle p-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-full justify-start px-2 text-xs font-normal text-muted-foreground hover:text-foreground"
            data-iori-action="edit-workspace-commands"
            onClick={() => {
              setOpen(false);
              onEditCommands();
            }}
          >
            {t("Edit commands…")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
