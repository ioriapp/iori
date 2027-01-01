import { Fragment, useRef, useState, type ReactNode } from "react";
import type { BoardAgent, ChildSummary, TerminalSummary } from "@iori/protocol";
import {
  GitBranch,
  History,
  MoreHorizontal,
  Square,
  Terminal,
} from "lucide-react";
import { cn } from "cn";
import { CliIcon } from "../../CliIcon.tsx";
import { samePath } from "../../host-path.ts";
import { RepeatedOutputLabel } from "../../RepeatedOutput.tsx";
import { isStalledCliStatus } from "../../CliStatus.tsx";
import { Button } from "../../components/ui/button.tsx";
import { ItemButton } from "../../components/ui/item-button.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { ChangeAmount } from "../ChangeAmount.tsx";
import { TaskStatus } from "../history/TaskHistoryStatus.tsx";
import { isInteractiveChildTerminal } from "../history/history-state.ts";
import type { OpenTeamTerminal } from "../TaskHistory.tsx";
import {
  childFailure,
  compactNumber,
  difficultyKey,
  elapsedTime,
} from "../board-i18n.ts";
import { childStatus } from "../children.ts";
import { formatCapacityReasons } from "../usage-limits.ts";
import { useBoardActivity } from "../use-board-activity.ts";
import {
  agentDuration,
  agentState,
  isEndedAgent,
  waitingDescription,
  type GroupedBoardAgent,
} from "./board-state.tsx";

export function AgentFailureDetail({
  failure,
  t,
  className,
}: {
  failure?: string;
  t: (key: string) => string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const text = childFailure(failure, t)?.trim() ?? "";
  const lines = text ? text.split(/\r?\n/u) : [];
  const summary = lines[0] ?? "";
  const expandable = lines.length > 1 || summary.length > 120;

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <div
        className={cn(
          "mt-1.5 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-2.5 py-1.5 text-xs",
          className,
        )}
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <p
            title={summary || t("Failed")}
            className="min-w-0 flex-1 truncate text-status-failed-text"
          >
            <span className="font-medium">{t("Failed")}</span>
            {summary && <span className="text-foreground"> · {summary}</span>}
          </p>
          {expandable && (
            <CollapsibleTrigger asChild>
              <ItemButton
                kind="inline"
                className="relative inline-flex shrink-0 items-center gap-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground [@media(pointer:coarse)]:min-h-10"
              >
                <CollapsibleChevron open={open} className="size-3" />
                {t(open ? "Show less" : "Show all")}
              </ItemButton>
            </CollapsibleTrigger>
          )}
        </div>
        {expandable && (
          <CollapsibleContent className="overflow-hidden">
            <pre className="relative mt-1.5 max-h-60 overflow-auto border-t border-status-failed-border/60 pt-1.5 font-mono text-2xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground">
              {text}
            </pre>
          </CollapsibleContent>
        )}
      </div>
    </Collapsible>
  );
}

function CurrentOperation({
  agent,
  language,
  now,
  t,
  cliNames,
}: {
  agent: BoardAgent;
  language: string;
  now: number;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
}) {
  const state = agentState(agent);
  const activity = useBoardActivity(
    state === "Running" && agent.cliStatus?.state === "active",
    agent.cliStatus?.activity,
    ["Approval", "Question"].includes(state),
  );
  const label =
    activity?.kind === "tool"
      ? [activity.tool, activity.summary].filter(Boolean).join(" ") || t(state)
      : t(state);
  const stalledElapsed =
    state === "Not responding" && isStalledCliStatus(agent.cliStatus)
      ? elapsedTime(now - agent.cliStatus.stalledSince)
      : undefined;
  const detail =
    agent.state === "waiting"
      ? agent.waiting === "capacity"
        ? agent.capacityReasons?.length
          ? formatCapacityReasons(
              agent.capacityReasons,
              t,
              (id) => cliNames[id] ?? id,
            )
          : `${t("Capacity")} (${agent.role})`
        : waitingDescription(agent, language, cliNames)
      : agent.state === "reported"
        ? t("Awaiting orchestrator decision")
        : agent.state === "question"
          ? t("Awaiting the orchestrator's answer")
          : agent.state === "stopped"
            ? t(childStatus(agent).description ?? "")
            : undefined;
  const description = [label, stalledElapsed, detail]
    .filter(Boolean)
    .join(" · ");

  return (
    <span
      title={description}
      className={cn(
        "min-h-4 w-full text-xs leading-4 text-muted-foreground",
        agent.state === "waiting"
          ? "line-clamp-2 wrap-anywhere"
          : "block truncate",
      )}
    >
      {description}
    </span>
  );
}

export function BoardAgentRow({
  host,
  parentCwd,
  group,
  nested,
  terminals,
  now,
  language,
  t,
  cliNames,
  onHistory,
  onOpenTerminal,
  onOpenGit,
  onStopChild,
}: {
  host: string;
  parentCwd: string;
  group: GroupedBoardAgent;
  nested?: boolean;
  terminals: TerminalSummary[];
  now: number;
  language: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  onHistory: (agent: BoardAgent, trigger: HTMLButtonElement) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
  onStopChild?: (child: ChildSummary) => void;
}) {
  const [historyHover, setHistoryHover] = useState(false);
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const agent = group.primary;
  const state = agentState(agent);
  const ended = isEndedAgent(agent);
  const role = agent.role || t("Agent");
  const cliDisplayName =
    agent.cli?.name ?? (agent.cli?.id ? cliNames[agent.cli.id] : undefined);
  const difficultyText = agent.difficulty
    ? t("Difficulty {difficulty}").replace(
        "{difficulty}",
        t(difficultyKey(agent.difficulty)),
      )
    : undefined;
  const terminal = agent.terminalId
    ? terminals.find((item) => item.id === agent.terminalId)
    : undefined;
  const hasFinalScreen =
    agent.finalScreenAvailable ?? agent.state === "finished";
  const canOpenTerminal = Boolean(
    agent.terminalId && (terminal || hasFinalScreen),
  );
  const canStop = Boolean(onStopChild && !ended && agent.state !== "failed");
  const isInteractiveTerminal =
    Boolean(terminal) &&
    isInteractiveChildTerminal(agent.state, terminal?.state);
  const terminalLabel = t(
    isInteractiveTerminal
      ? "Open {agent}’s Terminal"
      : "Open {agent}’s Terminal (read-only)",
  ).replace("{agent}", () => role);
  const durationText = agentDuration(agent, now);
  const revisionsText =
    group.revisions > 0
      ? t("Revisions {count}").replace("{count}", String(group.revisions))
      : undefined;
  const tokensText = agent.tokens
    ? t("{count} tokens").replace(
        "{count}",
        compactNumber(agent.tokens.input + agent.tokens.output),
      )
    : undefined;
  const hasChanges = Boolean(
    agent.changes &&
    (agent.changes.added !== undefined ||
      agent.changes.removed !== undefined ||
      agent.changes.files !== undefined),
  );
  const isSeparateWorktree = Boolean(
    agent.cwd && !samePath(agent.cwd, parentCwd),
  );
  const canOpenDiff = Boolean(agent.cwd && !agent.worktreeRemoved);
  const branchLabel =
    agent.branch ?? agent.cwd?.split(/[\\/]/u).at(-1) ?? undefined;
  const statusForIcon = group.rejected ? "Rejected" : state;

  const metaParts: { key: string; node: ReactNode }[] = [];
  if (agent.cli || cliDisplayName) {
    metaParts.push({
      key: "cli",
      node: (
        <span className="inline-flex min-w-0 items-center gap-1 text-2xs text-muted-foreground">
          {agent.cli && <CliIcon hostKey={host} cli={agent.cli} size={12} />}
          {cliDisplayName && <span className="truncate">{cliDisplayName}</span>}
        </span>
      ),
    });
  }
  if (agent.model) {
    metaParts.push({
      key: "model",
      node: (
        <span className="min-w-0 text-2xs text-muted-foreground wrap-anywhere">
          {agent.model}
        </span>
      ),
    });
  }
  if (agent.effort) {
    metaParts.push({
      key: "effort",
      node: (
        <span className="shrink-0 text-2xs text-muted-foreground">
          {agent.effort}
        </span>
      ),
    });
  }
  if (difficultyText) {
    metaParts.push({
      key: "difficulty",
      node: (
        <span className="shrink-0 text-2xs text-muted-foreground">
          {difficultyText}
        </span>
      ),
    });
  }

  const changeNode = hasChanges ? (
    canOpenDiff ? (
      <ItemButton
        kind="inline"
        data-iori-action="board-agent-diff"
        onClick={() => onOpenGit(agent.cwd!)}
        className="inline-flex min-w-0 items-center gap-1.5 rounded-xs px-1 -mx-1 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:min-h-10"
      >
        {isSeparateWorktree && branchLabel && (
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{branchLabel}</span>
          </span>
        )}
        <ChangeAmount changes={agent.changes!} language={language} />
      </ItemButton>
    ) : (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
        {isSeparateWorktree && branchLabel && (
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{branchLabel}</span>
          </span>
        )}
        <ChangeAmount changes={agent.changes!} language={language} />
      </span>
    )
  ) : null;

  const stoppedReason =
    agent.state === "stopped" ? childStatus(agent).description : undefined;
  const endedItems: { key: string; node: ReactNode }[] = [
    {
      key: "outcome",
      node: agent.decision ? (
        <span
          className={cn(
            group.rejected && "font-medium text-status-failed-text",
          )}
        >
          {`Orchestrator: ${t(agent.decision === "accept" ? "Accepted" : "Rejected")}`}
        </span>
      ) : (
        <span>
          {[t(state), stoppedReason ? t(stoppedReason) : undefined]
            .filter(Boolean)
            .join(" · ")}
        </span>
      ),
    },
  ];
  if (revisionsText) {
    endedItems.push({
      key: "revisions",
      node: <span className="tabular-nums">{revisionsText}</span>,
    });
  }
  if (changeNode) {
    endedItems.push({ key: "changes", node: changeNode });
  }
  if (tokensText) {
    endedItems.push({
      key: "tokens",
      node: <span className="tabular-nums">{tokensText}</span>,
    });
  }

  return (
    <div
      data-iori-board-agent={agent.id}
      className={cn(
        "flex min-w-0 items-start gap-2 py-2",
        nested ? "pl-5 pr-1" : "px-1",
      )}
    >
      <span className="flex h-6 w-3.5 shrink-0 items-center justify-center mobile:h-touch pointer-coarse:h-touch">
        <TaskStatus t={t} iconOnly status={statusForIcon} />
      </span>
      <div className="group/agent min-w-0 flex-1">
        <div className="flex min-w-0 items-start gap-2">
          <ItemButton
            kind="row"
            ref={historyTriggerRef}
            title={t("Task history")}
            onPointerEnter={(event) => {
              if (
                event.pointerType === "mouse" &&
                globalThis.matchMedia?.("(hover: hover)").matches
              )
                setHistoryHover(true);
            }}
            onPointerLeave={() => setHistoryHover(false)}
            onClick={(event) => {
              setHistoryHover(false);
              onHistory(agent, event.currentTarget);
            }}
            className="min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-xs text-left mobile:min-h-touch pointer-coarse:min-h-touch"
          >
            <strong
              className={cn(
                "max-w-full truncate text-xs font-medium text-foreground",
                historyHover && "underline underline-offset-3",
              )}
            >
              {role}
            </strong>
            {metaParts.map((part) => (
              <Fragment key={part.key}>
                <span
                  aria-hidden="true"
                  className="text-2xs text-muted-foreground/60"
                >
                  ·
                </span>
                {part.node}
              </Fragment>
            ))}
          </ItemButton>
          <div className="flex min-h-6 shrink-0 items-center gap-1 mobile:min-h-touch pointer-coarse:min-h-touch">
            {durationText && (
              <time className="text-2xs tabular-nums text-muted-foreground">
                {durationText}
              </time>
            )}
            {canOpenTerminal && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="text-muted-foreground hover:text-foreground"
                data-iori-action="board-agent-terminal"
                aria-label={terminalLabel}
                title={terminalLabel}
                onClick={() =>
                  onOpenTerminal(agent.terminalId!, {
                    archived: !terminal,
                    child: agent,
                  })
                }
              >
                <Terminal aria-hidden="true" />
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="text-muted-foreground hover:text-foreground"
                  data-iori-action="board-agent-menu"
                  aria-label={`${t("Child actions")} ${agent.title}`}
                >
                  <MoreHorizontal className="size-3.5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-iori-action="board-agent-history"
                  onSelect={() => {
                    if (historyTriggerRef.current)
                      onHistory(agent, historyTriggerRef.current);
                  }}
                >
                  <History className="size-3.5" aria-hidden="true" />
                  {t("Task history")}
                </DropdownMenuItem>
                {canOpenTerminal && (
                  <DropdownMenuItem
                    data-iori-action="board-agent-open-terminal"
                    onSelect={() =>
                      onOpenTerminal(agent.terminalId!, {
                        archived: !terminal,
                        child: agent,
                      })
                    }
                  >
                    <Terminal className="size-3.5" aria-hidden="true" />
                    {terminalLabel}
                  </DropdownMenuItem>
                )}
                {canStop && (
                  <DropdownMenuItem
                    data-iori-action="board-agent-stop"
                    onSelect={() => onStopChild?.(agent)}
                  >
                    <Square className="size-3.5" aria-hidden="true" />
                    {t("Stop child")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <ItemButton
          kind="row"
          tabIndex={-1}
          onPointerEnter={(event) => {
            if (
              event.pointerType === "mouse" &&
              globalThis.matchMedia?.("(hover: hover)").matches
            )
              setHistoryHover(true);
          }}
          onPointerLeave={() => setHistoryHover(false)}
          onClick={(event) => {
            setHistoryHover(false);
            onHistory(agent, historyTriggerRef.current ?? event.currentTarget);
          }}
          className="mt-0.5 w-full flex-col items-start gap-0.5 rounded-xs text-left"
        >
          <span
            className={cn(
              "w-full text-sm text-foreground wrap-anywhere",
              historyHover && "underline underline-offset-3",
            )}
          >
            {agent.title}
          </span>
          {!ended && agent.state !== "failed" && (
            <CurrentOperation
              agent={agent}
              language={language}
              now={now}
              t={t}
              cliNames={cliNames}
            />
          )}
        </ItemButton>

        {agent.state === "failed" && (
          <AgentFailureDetail failure={agent.failure} t={t} />
        )}

        {ended ? (
          <div
            onPointerEnter={(event) => {
              if (
                event.pointerType === "mouse" &&
                globalThis.matchMedia?.("(hover: hover)").matches
              )
                setHistoryHover(true);
            }}
            onPointerLeave={() => setHistoryHover(false)}
            onClick={(event) => {
              if ((event.target as Element).closest("button,a")) return;
              setHistoryHover(false);
              if (historyTriggerRef.current)
                onHistory(agent, historyTriggerRef.current);
            }}
            className="mt-1 flex min-w-0 cursor-pointer flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-muted-foreground"
          >
            <RepeatedOutputLabel
              host={host}
              terminalId={agent.terminalId}
              t={t}
            />
            {endedItems.map((item, index) => (
              <Fragment key={item.key}>
                {index > 0 && (
                  <span aria-hidden="true" className="text-muted-foreground/60">
                    ·
                  </span>
                )}
                {item.node}
              </Fragment>
            ))}
          </div>
        ) : (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-muted-foreground empty:hidden">
            <RepeatedOutputLabel
              host={host}
              terminalId={agent.terminalId}
              t={t}
            />
            {changeNode}
            {tokensText && <span className="tabular-nums">{tokensText}</span>}
            {revisionsText && (
              <span className="tabular-nums">{revisionsText}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
