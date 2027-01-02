import {
  Fragment,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import type {
  BoardAgent,
  ChildSummary,
  CliSummary,
  Difficulty,
  PlanTask,
  TerminalSummary,
} from "@iori/protocol";
import {
  GitBranch,
  History,
  MoreHorizontal,
  Square,
  Terminal,
} from "lucide-react";
import { cn } from "cn";
import { CliIconWithFallbackName } from "../../CliIcon.tsx";
import { samePath } from "../../host-path.ts";
import { RepeatedOutputLabel } from "../../RepeatedOutput.tsx";
import { isStalledCliStatus } from "../../CliStatus.tsx";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import { ItemButton } from "../../components/ui/item-button.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
import type { GitOpenOptions } from "../../workspace-panel.tsx";
import { ChangeAmount } from "../ChangeAmount.tsx";
import { TaskStatus } from "../history/TaskHistoryStatus.tsx";
import { isInteractiveChildTerminal } from "../history/history-state.ts";
import type { OpenTeamTerminal } from "../TaskHistory.tsx";
import { childFailure, difficultyKey, elapsedTime } from "../board-i18n.ts";
import { childStatus } from "../children.ts";
import { formatCapacityReasons } from "../usage-limits.ts";
import { useBoardActivity } from "../use-board-activity.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import {
  agentDuration,
  agentState,
  groupStatus,
  isEndedAgent,
  waitingDescription,
  type GroupedBoardAgent,
} from "./board-state.tsx";

type Execution = {
  model?: string;
  effort?: string;
  difficulty?: Difficulty;
};

/** Model names may wrap anywhere; the short values stay in one piece. */
export function ExecutionItems({
  model,
  effort,
  difficulty,
  t,
}: Execution & { t: (key: string) => string }) {
  const items = [
    model && { key: "model", text: model },
    effort && { key: "effort", text: effort, whole: true },
    difficulty && {
      key: "difficulty",
      text: t("Difficulty {difficulty}").replace(
        "{difficulty}",
        t(difficultyKey(difficulty)),
      ),
      whole: true,
    },
  ].filter((item) => !!item);
  return items.map((item, index) => (
    <Fragment key={item.key}>
      {index > 0 && "\u00a0· "}
      <span className={cn(item.whole && "whitespace-nowrap")}>{item.text}</span>
    </Fragment>
  ));
}

export function ExecutionLine({
  host,
  cli,
  cliName = cli?.name,
  t,
  ...execution
}: Execution & {
  host: string;
  cli?: CliSummary;
  cliName?: string;
  t: (key: string) => string;
}) {
  const items =
    execution.model || execution.effort || execution.difficulty ? (
      <ExecutionItems {...execution} t={t} />
    ) : undefined;
  if (!cli && !items) return null;
  return (
    <div className="mt-0.5 text-2xs text-muted-foreground wrap-anywhere">
      {cli ? (
        <CliIconWithFallbackName
          hostKey={host}
          cli={cli}
          name={cliName ?? cli.id}
          size={12}
        >
          {items}
        </CliIconWithFallbackName>
      ) : (
        items
      )}
    </div>
  );
}

/** The row opens its history except over its other controls and records. */
function opensHistory(event: SyntheticEvent<HTMLElement>) {
  const { target, currentTarget } = event;
  // Menu events also bubble here through React from outside the row.
  if (!(target instanceof Element) || !currentTarget.contains(target))
    return false;
  const other = target.closest("button, a, [data-iori-separate-action]");
  return !other || other.hasAttribute("data-iori-history-trigger");
}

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
            <pre className="relative mt-1.5 max-h-60 overflow-auto font-mono text-2xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground">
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
  planTask,
  hasPlanTasks,
  highlighted = false,
  terminals,
  now,
  language,
  t,
  cliNames,
  onJumpPlanTask,
  onHighlightPlanTask,
  onHistory,
  onOpenTerminal,
  onOpenGit,
  onStopChild,
}: {
  host: string;
  parentCwd: string;
  group: GroupedBoardAgent;
  planTask?: PlanTask;
  hasPlanTasks?: boolean;
  highlighted?: boolean;
  terminals: TerminalSummary[];
  now: number;
  language: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  onJumpPlanTask?: (taskNumber: number) => void;
  onHighlightPlanTask?: (taskNumber: number | undefined) => void;
  onHistory: (agent: BoardAgent, trigger: HTMLButtonElement) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string, options?: GitOpenOptions) => void;
  onStopChild?: (child: ChildSummary) => void;
}) {
  const [historyHover, setHistoryHover] = useState(false);
  const historyTriggerRef = useRef<HTMLButtonElement>(null);
  const agent = group.primary;
  const ended = isEndedAgent(agent);
  const role = agent.role || t("Agent");
  const cliDisplayName =
    agent.cli?.name ?? (agent.cli?.id ? cliNames[agent.cli.id] : undefined);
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
  const hasChanges = Boolean(
    agent.changes &&
    (agent.changes.added !== undefined ||
      agent.changes.removed !== undefined ||
      agent.changes.files !== undefined),
  );
  const isSeparateWorktree = Boolean(
    agent.cwd && !samePath(agent.cwd, parentCwd),
  );
  const branchLabel =
    agent.branch ?? agent.cwd?.split(/[\\/]/u).at(-1) ?? undefined;
  const openDiff =
    agent.cwd && !agent.worktreeRemoved
      ? () =>
          onOpenGit(agent.cwd!, {
            scope: "branch",
            baseBranch: agent.baseCommit,
            label: branchLabel,
          })
      : agent.worktreeRemoved &&
          agent.baseCommit &&
          agent.headCommit &&
          agent.baseCommit !== agent.headCommit
        ? () =>
            onOpenGit(agent.repositoryMainPath ?? parentCwd, {
              commit: { hash: agent.headCommit!, parent: agent.baseCommit },
              label: agent.repositoryName,
            })
        : undefined;
  const statusForIcon = groupStatus(group);
  const taskLabel = planTask
    ? t("Task {number}").replace("{number}", String(planTask.number))
    : undefined;
  const showPlanTaskSubtitle = Boolean(
    planTask && agent.title.trim() !== planTask.title.trim(),
  );

  const openHistory = () => {
    setHistoryHover(false);
    if (historyTriggerRef.current) onHistory(agent, historyTriggerRef.current);
  };

  const changeNode =
    isSeparateWorktree && hasChanges ? (
      openDiff ? (
        <ItemButton
          kind="inline"
          data-iori-action="board-agent-diff"
          onClick={openDiff}
          className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-xs px-1 -mx-1 text-2xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [@media(pointer:coarse)]:min-h-10"
        >
          {branchLabel && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <GitBranch className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{branchLabel}</span>
            </span>
          )}
          <ChangeAmount changes={agent.changes!} language={language} />
        </ItemButton>
      ) : (
        <span
          data-iori-separate-action=""
          className="inline-flex max-w-full min-w-0 cursor-default items-center gap-1.5 text-2xs text-muted-foreground"
        >
          {branchLabel && <span className="truncate">{branchLabel}</span>}
          <ChangeAmount changes={agent.changes!} language={language} />
        </span>
      )
    ) : null;

  const stoppedReason =
    agent.state === "stopped" ? childStatus(agent).description : undefined;
  const endedItems: { key: string; node: ReactNode }[] = [];
  if (ended) {
    if (group.rejected) {
      endedItems.push({
        key: "outcome",
        node: (
          <span className="font-medium text-status-failed-text">
            {`Orchestrator: ${t("Rejected")}`}
          </span>
        ),
      });
    } else if (agent.state === "stopped") {
      endedItems.push({
        key: "outcome",
        node: (
          <span>
            {[t("Stopped"), stoppedReason ? t(stoppedReason) : undefined]
              .filter(Boolean)
              .join(" · ")}
          </span>
        ),
      });
    }
    if (changeNode) {
      endedItems.push({ key: "changes", node: changeNode });
    }
    if (revisionsText) {
      endedItems.push({
        key: "revisions",
        node: <span className="tabular-nums">{revisionsText}</span>,
      });
    }
  }

  return (
    <div
      data-iori-board-agent={agent.id}
      onPointerEnter={(event) => {
        if (
          event.pointerType === "mouse" &&
          globalThis.matchMedia?.("(hover: hover)").matches &&
          planTask
        ) {
          onHighlightPlanTask?.(planTask.number);
        }
      }}
      onPointerOver={(event) => {
        setHistoryHover(
          event.pointerType === "mouse" &&
            (globalThis.matchMedia?.("(hover: hover)").matches ?? false) &&
            opensHistory(event),
        );
      }}
      onPointerLeave={() => {
        setHistoryHover(false);
        if (planTask) onHighlightPlanTask?.(undefined);
      }}
      onClick={(event) => {
        // Dragging over text to select it also ends in a click on the row. A
        // click on a history button keeps the selection and still opens it.
        const selection = window.getSelection();
        if (
          selection &&
          !selection.isCollapsed &&
          selection.anchorNode &&
          event.currentTarget.contains(selection.anchorNode) &&
          !(event.target as Element).closest("[data-iori-history-trigger]")
        )
          return;
        if (opensHistory(event)) openHistory();
      }}
      onFocus={(event) => {
        if (
          planTask &&
          event.target instanceof HTMLElement &&
          event.target.matches(":focus-visible")
        ) {
          onHighlightPlanTask?.(planTask.number);
        }
      }}
      onBlur={(event) => {
        if (
          planTask &&
          !event.currentTarget.contains(event.relatedTarget as Node | null)
        ) {
          onHighlightPlanTask?.(undefined);
        }
      }}
      className={cn(
        "flex min-w-0 cursor-pointer items-start gap-2 rounded-xs px-1.5 py-2 transition-colors",
        highlighted ? "bg-accent/55" : historyHover && "bg-muted/70",
      )}
    >
      <span className="flex h-6 w-3.5 shrink-0 items-center justify-center mobile:h-touch pointer-coarse:h-touch">
        <TaskStatus t={t} iconOnly status={statusForIcon} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <ItemButton
            kind="row"
            ref={historyTriggerRef}
            title={t("Task history")}
            data-iori-history-trigger=""
            className="min-h-6 min-w-0 flex-1 items-center gap-1.5 rounded-xs text-left mobile:min-h-touch pointer-coarse:min-h-touch"
          >
            <strong className="min-w-0 truncate text-xs font-medium text-foreground">
              {role}
            </strong>
          </ItemButton>
          <div
            data-iori-separate-action=""
            className="flex min-h-6 shrink-0 cursor-default items-center gap-1 mobile:min-h-touch pointer-coarse:min-h-touch"
          >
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
                  onSelect={openHistory}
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

        <ExecutionLine
          host={host}
          cli={agent.cli}
          cliName={cliDisplayName}
          model={agent.model}
          effort={agent.effort}
          difficulty={agent.difficulty}
          t={t}
        />

        <div className="mt-1 flex min-w-0 flex-col items-start gap-1">
          {planTask && taskLabel && (
            <div className="flex max-w-full min-w-0 items-center gap-1.5">
              <ItemButton
                kind="inline"
                data-iori-action="board-agent-jump-task"
                data-iori-target-plan-task={planTask.number}
                title={`${taskLabel}: ${planTask.title}`}
                onClick={() => onJumpPlanTask?.(planTask.number)}
                className="group/jump inline-flex w-fit shrink-0 items-center rounded-xs mobile:-my-1.5 mobile:min-h-touch pointer-coarse:-my-1.5 pointer-coarse:min-h-touch"
              >
                <span className="shrink-0 rounded-xs bg-muted px-1.5 py-0.5 text-2xs leading-none font-medium tabular-nums text-foreground transition-colors group-hover/jump:bg-accent">
                  {taskLabel}
                </span>
              </ItemButton>
              {showPlanTaskSubtitle && (
                <span className="min-w-0 truncate text-2xs text-muted-foreground">
                  {planTask.title}
                </span>
              )}
            </div>
          )}
          {!planTask && hasPlanTasks && (
            <Badge
              variant="outline"
              className="font-normal text-muted-foreground"
            >
              {t("Other")}
            </Badge>
          )}
          <ItemButton
            kind="row"
            tabIndex={-1}
            title={t("Task history")}
            data-iori-history-trigger=""
            className="w-full min-w-0 flex-col items-start gap-0.5 rounded-xs text-left"
          >
            <span className="w-full text-sm leading-snug text-foreground wrap-anywhere">
              {agent.title}
            </span>
          </ItemButton>
        </div>

        {!ended && agent.state !== "failed" && (
          <div className="mt-0.5">
            <CurrentOperation
              agent={agent}
              language={language}
              now={now}
              t={t}
              cliNames={cliNames}
            />
          </div>
        )}

        {agent.state === "failed" && (
          <div data-iori-separate-action="" className="cursor-default">
            <AgentFailureDetail failure={agent.failure} t={t} />
          </div>
        )}

        {ended ? (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-muted-foreground empty:hidden">
            <RepeatedOutputLabel
              host={host}
              terminalId={agent.terminalId}
              t={t}
            />
            {endedItems.map((item) => (
              <Fragment key={item.key}>{item.node}</Fragment>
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
            {revisionsText && (
              <span className="tabular-nums">{revisionsText}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
