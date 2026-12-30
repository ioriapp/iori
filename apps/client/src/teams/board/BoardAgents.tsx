import { ItemButton } from "../../components/ui/item-button.tsx";
import { Fragment, useRef, useState } from "react";
import { creationOrder } from "@iori/protocol";
import type { BoardAgent, BoardData, TerminalSummary } from "@iori/protocol";
import { Terminal, Users } from "lucide-react";
import { cn } from "cn";
import { CliIcon } from "../../CliIcon.tsx";
import { RepeatedOutputLabel } from "../../RepeatedOutput.tsx";
import { isStalledCliStatus } from "../../CliStatus.tsx";
import { Button } from "../../components/ui/button.tsx";
import { TaskStatus, taskStatus } from "../history/TaskHistoryStatus.tsx";
import { isInteractiveChildTerminal } from "../history/history-state.ts";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/ui/collapsible.tsx";
import { ChangeAmount } from "../ChangeAmount.tsx";
import { TaskHistory, type OpenTeamTerminal } from "../TaskHistory.tsx";
import { Usage } from "../Usage.tsx";
import {
  childFailure,
  compactNumber,
  difficultyKey,
  elapsedTime,
  endedSummary,
} from "../board-i18n.ts";
import { childStatus } from "../children.ts";
import { formatCapacityReasons } from "../usage-limits.ts";
import { useBoardActivity } from "../use-board-activity.ts";
import {
  agentDuration,
  agentState,
  waitingDescription,
} from "./board-state.tsx";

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
        "min-h-4 w-full text-2xs leading-4 text-muted-foreground",
        agent.state === "waiting"
          ? "line-clamp-2 wrap-anywhere"
          : "block truncate",
      )}
    >
      {description}
    </span>
  );
}

function AgentFailureDetail({
  failure,
  t,
}: {
  failure?: string;
  t: (key: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const text = childFailure(failure, t)?.trim() ?? "";
  const lines = text ? text.split(/\r?\n/u) : [];
  const summary = lines[0] ?? "";
  const expandable = lines.length > 1 || summary.length > 120;

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <div className="mt-1.5 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-2.5 py-1.5 text-xs">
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

function BoardAgentRow({
  host,
  agent,
  terminals,
  now,
  language,
  t,
  cliNames,
  onHistory,
  onOpenTerminal,
  onOpenGit,
}: {
  host: string;
  agent: BoardAgent;
  terminals: TerminalSummary[];
  now: number;
  language: string;
  t: (key: string) => string;
  cliNames: Readonly<Record<string, string>>;
  onHistory: (agent: BoardAgent, trigger: HTMLButtonElement) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
}) {
  const state = agentState(agent);
  const role = agent.role || t("Agent");
  const terminal = agent.terminalId
    ? terminals.find((item) => item.id === agent.terminalId)
    : undefined;
  const hasFinalScreen =
    agent.finalScreenAvailable ?? agent.state === "finished";
  const canOpenTerminal = Boolean(
    agent.terminalId && (terminal || hasFinalScreen),
  );
  const isInteractiveTerminal =
    Boolean(terminal) &&
    isInteractiveChildTerminal(agent.state, terminal?.state);
  const terminalLabel = t(
    isInteractiveTerminal
      ? "Open {agent}’s Terminal"
      : "Open {agent}’s Terminal (read-only)",
  ).replace("{agent}", () => role);

  const durationText = agentDuration(agent, now);
  const taskNumber =
    agent.plan === undefined
      ? undefined
      : t("Task {number}").replace("{number}", String(agent.plan));
  const difficultyText = agent.difficulty
    ? t("Difficulty {difficulty}").replace(
        "{difficulty}",
        t(difficultyKey(agent.difficulty)),
      )
    : undefined;
  const revisionsText =
    agent.revisions > 0
      ? t("Revisions {count}").replace("{count}", String(agent.revisions))
      : undefined;
  const orchestratorDecision = agent.decision
    ? agent.decision === "accept"
      ? "Accepted"
      : "Rejected"
    : undefined;
  const metaParts = [
    agent.model,
    agent.effort,
    taskNumber,
    difficultyText,
  ].filter(Boolean);

  return (
    <div
      data-iori-board-agent={agent.id}
      className="flex min-w-0 items-start gap-2.5 py-2"
    >
      <span className="flex h-6 w-3.5 shrink-0 items-center justify-center mobile:h-touch pointer-coarse:h-touch">
        <TaskStatus
          t={t}
          iconOnly
          status={agent.decision ? taskStatus(agent) : state}
        />
      </span>
      <div className="relative min-w-0 flex-1">
        <ItemButton
          kind="row"
          title={t("Task history")}
          onClick={(e) => onHistory(agent, e.currentTarget)}
          className="group w-full flex-col gap-0.5 rounded-xs after:absolute after:-inset-y-2 after:right-0 after:-left-6"
        >
          <span
            className={cn(
              "flex min-h-6 w-full min-w-0 items-center justify-between gap-2 mobile:min-h-touch pointer-coarse:min-h-touch",
              canOpenTerminal &&
                "pr-8 mobile:pr-[calc(var(--spacing-touch)+0.25rem)] pointer-coarse:pr-[calc(var(--spacing-touch)+0.25rem)]",
            )}
          >
            <strong className="truncate text-xs font-medium text-foreground">
              {role}
            </strong>
            {durationText && (
              <time className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                {durationText}
              </time>
            )}
          </span>
          <span className="w-full text-sm text-foreground group-hover:underline group-hover:underline-offset-3 wrap-anywhere">
            {agent.title}
          </span>
          {agent.state !== "failed" && (
            <CurrentOperation
              agent={agent}
              language={language}
              now={now}
              t={t}
              cliNames={cliNames}
            />
          )}
        </ItemButton>
        {canOpenTerminal && (
          <Button
            variant="outline"
            size="icon-xs"
            className="absolute top-0 right-0 shrink-0"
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

        {agent.state === "failed" && (
          <AgentFailureDetail failure={agent.failure} t={t} />
        )}

        <div className="mt-1.5 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-2xs tabular-nums wrap-anywhere text-muted-foreground">
          <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <RepeatedOutputLabel
              host={host}
              terminalId={agent.terminalId}
              t={t}
            />
            {agent.cli && (
              <span className="inline-flex min-w-0 items-center gap-1 text-foreground/85">
                <CliIcon cli={agent.cli} size={12} hostKey={host} />
                <span>{agent.cli.name}</span>
              </span>
            )}
            {metaParts.map((part, index) => (
              <Fragment key={`${part}-${index}`}>
                {(agent.cli || index > 0) && <span aria-hidden="true">·</span>}
                <span className="min-w-0 wrap-anywhere">{part}</span>
              </Fragment>
            ))}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            {agent.changes && (
              <ChangeAmount
                changes={agent.changes}
                language={language}
                className={
                  agent.cwd && !agent.worktreeRemoved
                    ? "relative mobile:min-h-10 mobile:min-w-10 pointer-coarse:min-h-10 pointer-coarse:min-w-10"
                    : undefined
                }
                onClick={
                  agent.cwd && !agent.worktreeRemoved
                    ? () => onOpenGit(agent.cwd!)
                    : undefined
                }
              />
            )}
            {agent.tokens && (
              <span data-iori-agent-tokens="known">
                {t("{count} tokens").replace(
                  "{count}",
                  compactNumber(agent.tokens.input + agent.tokens.output),
                )}
              </span>
            )}
            {(orchestratorDecision || revisionsText) && (
              <span>
                {orchestratorDecision && (
                  <>
                    Orchestrator: {t(orchestratorDecision)}
                    {revisionsText && " · "}
                  </>
                )}
                {revisionsText}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function BoardAgents({
  host,
  conversationId,
  terminals,
  agents,
  roles,
  usage,
  now,
  language,
  t,
  className,
  onOpenTerminal,
  onOpenGit,
}: {
  host: string;
  conversationId: string;
  terminals: TerminalSummary[];
  agents: BoardAgent[];
  roles: BoardData["roles"];
  usage: BoardData["usage"];
  now: number;
  language: string;
  t: (key: string) => string;
  className?: string;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
}) {
  const section = useRef<HTMLElement>(null);
  const [showFinished, setShowFinished] = useState(false);
  const [history, setHistory] = useState<{
    agent: BoardAgent;
    trigger: HTMLButtonElement;
    openId: number;
  }>();
  const openHistory = (agent: BoardAgent, trigger: HTMLButtonElement) =>
    setHistory({ agent, trigger, openId: performance.now() });
  const ended = agents
    .filter((agent) => ["finished", "stopped"].includes(agent.state))
    .sort(creationOrder);
  const current = agents
    .filter((agent) => !ended.includes(agent))
    .sort(creationOrder);
  const conversationRoles = roles.filter(
    (role) => role.conversation === conversationId,
  );
  const cliNames: Record<string, string> = {};
  for (const entry of usage) cliNames[entry.cli] = entry.name;
  for (const agent of agents) {
    if (agent.cli) cliNames[agent.cli.id] = agent.cli.name;
  }
  const waitingUsageWindows = new Map<
    string,
    NonNullable<
      NonNullable<BoardAgent["waitingReasons"]>[number]["usageWindow"]
    >[]
  >();
  for (const agent of agents) {
    if (agent.state !== "waiting") continue;
    for (const reason of agent.waitingReasons ?? []) {
      if (reason.reason !== "usage" || !reason.usageWindow) continue;
      const targetCli = reason.usageCli ?? reason.cli;
      if (!targetCli) continue;
      const list = waitingUsageWindows.get(targetCli) ?? [];
      if (
        !list.some(
          (w) =>
            w.minutes === reason.usageWindow!.minutes &&
            (w.name ?? "") === (reason.usageWindow!.name ?? ""),
        )
      ) {
        list.push(reason.usageWindow);
      }
      waitingUsageWindows.set(targetCli, list);
    }
  }

  const content = (
    <>
      {(conversationRoles.length > 0 || usage.length > 0) && (
        <div className="mb-2 space-y-1.5 border-b border-border pb-2.5 text-xs tabular-nums text-muted-foreground">
          {conversationRoles.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {conversationRoles.map((role) => (
                <span key={role.name}>
                  {role.name}{" "}
                  <strong className="font-medium text-foreground">
                    {role.used}
                    {role.limit && `/${role.limit}`}
                  </strong>
                  {role.waiting > 0 &&
                    ` · ${t("{count} Waiting").replace("{count}", String(role.waiting))}`}
                </span>
              ))}
            </div>
          )}
          {usage.map((entry) => {
            const windows = waitingUsageWindows.get(entry.cli);
            return (
              <div key={entry.cli}>
                <Usage
                  compact
                  cliId={entry.cli}
                  usage={entry.usage}
                  name={t("Usage for {name}").replace(
                    "{name}",
                    () => entry.name,
                  )}
                  highlight={
                    windows?.length ? { windows, warning: true } : undefined
                  }
                />
              </div>
            );
          })}
        </div>
      )}

      {!agents.length && (
        <p className="py-4 text-xs text-muted-foreground">
          {t("No agents yet")}
        </p>
      )}

      {current.length > 0 && (
        <div className="divide-y divide-border">
          {current.map((agent) => (
            <BoardAgentRow
              key={agent.id}
              host={host}
              agent={agent}
              terminals={terminals}
              now={now}
              language={language}
              t={t}
              cliNames={cliNames}
              onHistory={openHistory}
              onOpenTerminal={onOpenTerminal}
              onOpenGit={onOpenGit}
            />
          ))}
        </div>
      )}

      {ended.length > 0 && (
        <Collapsible open={showFinished} onOpenChange={setShowFinished}>
          <CollapsibleTrigger asChild>
            <ItemButton
              kind="row"
              data-iori-action="board-finished"
              aria-expanded={showFinished}
              className={cn(
                "w-full items-center gap-1.5 py-2.5 text-xs text-muted-foreground hover:text-foreground [@media(pointer:coarse)]:min-h-11",
                current.length > 0 && "mt-1 border-t border-border",
              )}
            >
              <CollapsibleChevron open={showFinished} />
              {endedSummary(ended, t)}
            </ItemButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="divide-y divide-border-subtle border-t border-border-subtle">
              {ended.map((agent) => (
                <BoardAgentRow
                  key={agent.id}
                  host={host}
                  agent={agent}
                  terminals={terminals}
                  now={now}
                  language={language}
                  t={t}
                  cliNames={cliNames}
                  onHistory={openHistory}
                  onOpenTerminal={onOpenTerminal}
                  onOpenGit={onOpenGit}
                />
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </>
  );

  return (
    <section ref={section} className={cn("pt-3", className)}>
      <header className="mb-3 hidden shrink-0 items-center justify-between gap-2 px-4 @xl:flex @3xl:px-6">
        <h2 className="flex items-center gap-2 font-heading text-sm font-semibold text-foreground">
          <Users
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          Agents
        </h2>
        <span className="text-xs tabular-nums text-muted-foreground">
          {agents.length}
        </span>
      </header>
      <div className="min-h-0 flex-1 px-4 pb-3 @3xl:px-6 @3xl/tall-board:overflow-y-auto @3xl/tall-board:[scrollbar-gutter:stable]">
        {content}
        {history && history.agent.conversation === conversationId && (
          <TaskHistory
            key={history.openId}
            host={host}
            taskId={history.agent.task}
            childId={history.agent.id}
            parentTerminalId={history.agent.parentTerminalId}
            title={history.agent.title}
            trigger={history.trigger}
            onRestoreFocus={() => {
              const target =
                section.current?.querySelector<HTMLButtonElement>(
                  `[data-iori-board-agent="${CSS.escape(history.agent.id)}"] button`,
                ) ??
                section.current?.querySelector<HTMLButtonElement>(
                  '[data-iori-action="board-finished"]',
                );
              if (!target) return false;
              target.focus({ preventScroll: true });
              target.scrollIntoView({ block: "nearest" });
              return true;
            }}
            language={language}
            onClose={() => setHistory(undefined)}
            onOpenTerminal={(id, screen) =>
              onOpenTerminal(id, screen && { ...screen, child: history.agent })
            }
          />
        )}
      </div>
    </section>
  );
}
