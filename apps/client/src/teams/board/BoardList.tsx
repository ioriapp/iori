import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  BoardAgent,
  BoardConversation,
  ChildSummary,
  TerminalSummary,
} from "@iori/protocol";
import { cn } from "cn";
import { TaskHistory, type OpenTeamTerminal } from "../TaskHistory.tsx";
import { BoardAgents } from "./BoardAgents.tsx";
import { BoardPlan } from "./BoardPlan.tsx";
import type { Delegation } from "../history/history-window.ts";
import {
  groupAgentsByTask,
  groupStatus,
  isActiveAgentsGroup,
  labelDelegations,
  partitionBoardPlan,
  sortActiveAgentGroups,
} from "./board-state.tsx";

export function BoardList({
  host,
  parentCwd,
  conversation,
  activeParent,
  terminals,
  agents,
  cliNames,
  hasPlan,
  isTwoColumn,
  now,
  language,
  t,
  onOpenConversation,
  onOpenTerminal,
  onOpenGit,
  onStopChild,
}: {
  host: string;
  parentCwd: string;
  conversation: BoardConversation;
  activeParent?: TerminalSummary;
  terminals: TerminalSummary[];
  agents: BoardAgent[];
  cliNames: Readonly<Record<string, string>>;
  hasPlan: boolean;
  isTwoColumn: boolean;
  now: number;
  language: string;
  t: (key: string) => string;
  onOpenConversation: (terminalId: string) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string) => void;
  onStopChild?: (child: ChildSummary) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const planScrollRef = useRef<HTMLDivElement>(null);
  const initialScrolledRef = useRef(false);
  const userScrolledRef = useRef(false);
  const highlightTimerRef = useRef<number>(undefined);

  // Only a highlight that starts in Plan also lights up the matching agents.
  const [planOriginTask, setPlanOriginTask] = useState<number>();
  const [agentsOriginTask, setAgentsOriginTask] = useState<number>();
  const [jumpedTask, setJumpedTask] = useState<number>();
  const jumpingRef = useRef(false);
  const [pendingJumpTask, setPendingJumpTask] = useState<number>();
  const [recentlyStoppedTaskIds, setRecentlyStoppedTaskIds] = useState<
    Set<string>
  >(() => new Set());
  const [showCompleted, setShowCompleted] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [history, setHistory] = useState<{
    agent: BoardAgent;
    trigger: HTMLButtonElement;
    openId: number;
  }>();

  const plan = conversation.plan;
  const partitions = partitionBoardPlan(plan, agents);
  const allGroups = groupAgentsByTask(agents);
  const activeGroups = sortActiveAgentGroups(
    allGroups.filter((group) =>
      isActiveAgentsGroup(
        group,
        partitions.taskByNumber,
        recentlyStoppedTaskIds,
      ),
    ),
    partitions.taskOrder,
  );
  const activeGroupTaskIds = new Set(activeGroups.map((group) => group.taskId));
  const endedGroups = allGroups.filter(
    (group) => !activeGroupTaskIds.has(group.taskId),
  );
  const [showFinished, setShowFinished] = useState(activeGroups.length === 0);
  const highlightedPlanTask = jumpedTask ?? planOriginTask ?? agentsOriginTask;

  // Initial scroll in 2-column mode: once per conversation, bring the first
  // in_progress task (plus 1-2 preceding rows) into view if it sits below the fold,
  // snapping to a task row top boundary so the first visible row is never half-clipped.
  // Also re-snap if the scroll pane resizes before the user scrolls (e.g. sidebar animation
  // clamping scrollTop between row boundaries). Never runs on data/polling updates.
  const firstInProgressNumber = partitions.inProgressTasks[0]?.number;
  useLayoutEffect(() => {
    if (!hasPlan || !isTwoColumn || !partitions.hasPlanTasks) return;
    const scrollEl = planScrollRef.current;
    if (!scrollEl) return;

    const snapInitialScroll = () => {
      if (userScrolledRef.current || scrollEl.clientHeight === 0) return;
      const maxScroll = Math.max(
        0,
        scrollEl.scrollHeight - scrollEl.clientHeight,
      );
      if (maxScroll === 0 || firstInProgressNumber === undefined) {
        scrollEl.scrollTop = 0;
        return;
      }
      const taskEl = scrollEl.querySelector<HTMLElement>(
        `[data-iori-plan-task="${firstInProgressNumber}"]`,
      );
      if (!taskEl) return;
      const scrollRect = scrollEl.getBoundingClientRect();
      const taskRect = taskEl.getBoundingClientRect();
      if (!initialScrolledRef.current && taskRect.bottom <= scrollRect.bottom) {
        return;
      }
      if (scrollEl.scrollTop === 0 && taskRect.bottom <= scrollRect.bottom) {
        return;
      }

      const rows = Array.from(
        scrollEl.querySelectorAll<HTMLElement>("[data-iori-plan-task]"),
      );
      const rowTop = (el: HTMLElement) =>
        el.getBoundingClientRect().top - scrollRect.top + scrollEl.scrollTop;

      const prevOne = taskEl.previousElementSibling as HTMLElement | null;
      const prevTwo = prevOne?.previousElementSibling as HTMLElement | null;
      const anchorEl = prevTwo ?? prevOne ?? taskEl;
      const rawTop = Math.min(maxScroll, Math.max(0, rowTop(anchorEl)));
      const taskBottom = taskRect.bottom - scrollRect.top + scrollEl.scrollTop;
      const minAllowedTop = Math.max(0, taskBottom - scrollEl.clientHeight);

      const snappedDown = rows
        .map((el) => rowTop(el))
        .filter((top) => top >= minAllowedTop && top <= rawTop)
        .at(-1);
      const snappedUp = rows
        .map((el) => rowTop(el))
        .find((top) => top >= minAllowedTop && top <= maxScroll);
      const targetTop = snappedDown ?? snappedUp ?? maxScroll;
      scrollEl.scrollTop = Math.min(maxScroll, Math.max(0, targetTop));
    };

    if (!initialScrolledRef.current && scrollEl.clientHeight > 0) {
      snapInitialScroll();
      initialScrolledRef.current = true;
    }

    const markUserScrolled = () => {
      userScrolledRef.current = true;
      observer.disconnect();
    };
    const observer = new ResizeObserver(() => {
      if (!userScrolledRef.current) snapInitialScroll();
    });
    if (!userScrolledRef.current) {
      observer.observe(scrollEl);
      scrollEl.addEventListener("wheel", markUserScrolled, { passive: true });
      scrollEl.addEventListener("touchstart", markUserScrolled, {
        passive: true,
      });
      scrollEl.addEventListener("pointerdown", markUserScrolled, {
        passive: true,
      });
      scrollEl.addEventListener("keydown", markUserScrolled);
    }
    return () => {
      observer.disconnect();
      scrollEl.removeEventListener("wheel", markUserScrolled);
      scrollEl.removeEventListener("touchstart", markUserScrolled);
      scrollEl.removeEventListener("pointerdown", markUserScrolled);
      scrollEl.removeEventListener("keydown", markUserScrolled);
    };
  }, [hasPlan, isTwoColumn, partitions.hasPlanTasks, firstInProgressNumber]);

  useEffect(() => {
    return () => window.clearTimeout(highlightTimerRef.current);
  }, []);

  const handleJumpPlanTask = useCallback(
    (taskNumber: number) => {
      const task = partitions.taskByNumber.get(taskNumber);
      if (!task) return;
      userScrolledRef.current = true;
      if (task.state === "done" && !isTwoColumn && !showCompleted) {
        setShowCompleted(true);
      }
      if (task.state === "cancelled" && !showCancelled) {
        setShowCancelled(true);
      }
      setPendingJumpTask(taskNumber);
    },
    [partitions.taskByNumber, isTwoColumn, showCompleted, showCancelled],
  );

  useEffect(() => {
    if (pendingJumpTask === undefined) return;
    const taskNumber = pendingJumpTask;
    const frame = window.requestAnimationFrame(() => {
      const target = planScrollRef.current?.querySelector<HTMLElement>(
        `[data-iori-plan-task="${taskNumber}"]`,
      );
      if (!target) {
        setPendingJumpTask(undefined);
        return;
      }
      const prefersReduced =
        globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
        false;
      target.scrollIntoView({
        block: "nearest",
        behavior: prefersReduced ? "auto" : "smooth",
      });
      jumpingRef.current = true;
      target
        .querySelector<HTMLButtonElement>("button")
        ?.focus({ preventScroll: true });
      jumpingRef.current = false;
      setJumpedTask(taskNumber);
      window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(
        () => setJumpedTask(undefined),
        1800,
      );
      setPendingJumpTask(undefined);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingJumpTask, showCompleted, showCancelled]);

  const handleStopChild = useCallback(
    (child: ChildSummary, taskId: string) => {
      setRecentlyStoppedTaskIds((current) => {
        if (current.has(taskId)) return current;
        const next = new Set(current);
        next.add(taskId);
        return next;
      });
      onStopChild?.(child);
    },
    [onStopChild],
  );

  const openHistory = useCallback(
    (agent: BoardAgent, trigger: HTMLButtonElement) => {
      setHistory({ agent, trigger, openId: performance.now() });
    },
    [],
  );

  // A jump from Agents moves the keyboard focus into Plan, but the highlight
  // still started in Agents.
  const highlightFromPlan = useCallback((taskNumber: number | undefined) => {
    if (!jumpingRef.current) {
      setPlanOriginTask(taskNumber);
      if (taskNumber !== undefined) {
        window.clearTimeout(highlightTimerRef.current);
        setJumpedTask(undefined);
      }
    }
  }, []);

  const historyGroups = groupAgentsByTask(
    (history?.agent.plan !== undefined &&
      partitions.agentsByPlan.get(history.agent.plan)) ||
      [],
  );
  const historyGroup = history
    ? (allGroups.find((group) => group.taskId === history.agent.task) ??
      groupAgentsByTask([history.agent])[0])
    : undefined;
  const historyDelegations =
    historyGroups.length > 1
      ? labelDelegations(historyGroups, cliNames, t).map(
          ({ group, label }): Delegation => {
            const { taskId, primary } = group;
            return {
              taskId,
              childId: primary.id,
              parentTerminalId: primary.parentTerminalId,
              title: primary.title,
              label,
              cli: primary.cli,
              status: groupStatus(group),
            };
          },
        )
      : undefined;
  const historyLiveStatus = historyGroup
    ? groupStatus(historyGroup)
    : undefined;

  const stopProp = onStopChild ? handleStopChild : undefined;

  return (
    <>
      <div
        ref={containerRef}
        data-iori-board-main=""
        className={cn(
          "flex flex-1 flex-col",
          hasPlan
            ? "[@container(min-width:45rem)]:grid [@container(min-width:45rem)]:grid-cols-[minmax(0,3fr)_minmax(22rem,2fr)] [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden"
            : "mx-auto w-full max-w-240",
        )}
      >
        {hasPlan && (
          <BoardPlan
            scrollRef={planScrollRef}
            plan={plan}
            partitions={partitions}
            activeGroupTaskIds={activeGroupTaskIds}
            host={host}
            language={language}
            t={t}
            cliNames={cliNames}
            isTwoColumn={isTwoColumn}
            highlightedPlanTask={highlightedPlanTask}
            showCompleted={showCompleted}
            showCancelled={showCancelled}
            showActivity={showActivity}
            className="order-2 border-t border-border [@container(min-width:45rem)]:order-1 [@container(min-width:45rem)]:border-t-0 [@container(min-width:45rem)]:border-r [@container(min-width:45rem)]:border-border [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden"
            onToggleCompleted={setShowCompleted}
            onToggleCancelled={setShowCancelled}
            onToggleActivity={setShowActivity}
            onHighlightPlanTask={highlightFromPlan}
            onHistory={openHistory}
          />
        )}

        <BoardAgents
          host={host}
          parentCwd={parentCwd}
          conversation={conversation}
          activeParent={activeParent}
          hasPlan={hasPlan}
          partitions={partitions}
          activeGroups={activeGroups}
          endedGroups={endedGroups}
          terminals={terminals}
          now={now}
          language={language}
          t={t}
          cliNames={cliNames}
          highlightedAgentsTask={planOriginTask}
          showFinished={showFinished}
          className={cn(
            hasPlan &&
              "order-1 [@container(min-width:45rem)]:order-2 [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden",
          )}
          onToggleFinished={setShowFinished}
          onOpenConversation={onOpenConversation}
          onJumpPlanTask={handleJumpPlanTask}
          onHighlightPlanTask={setAgentsOriginTask}
          onHistory={openHistory}
          onOpenTerminal={onOpenTerminal}
          onOpenGit={onOpenGit}
          onStopChild={stopProp}
        />
      </div>

      {history && history.agent.conversation === conversation.id && (
        <TaskHistory
          key={history.openId}
          host={host}
          taskId={history.agent.task}
          childId={history.agent.id}
          parentTerminalId={history.agent.parentTerminalId}
          title={history.agent.title}
          trigger={history.trigger}
          onRestoreFocus={() => {
            const root = containerRef.current;
            if (!root) return false;
            const agentButton = root.querySelector<HTMLButtonElement>(
              `[data-iori-board-agent="${CSS.escape(history.agent.id)}"] button`,
            );
            if (agentButton) {
              agentButton.focus({ preventScroll: true });
              agentButton.scrollIntoView({ block: "nearest" });
              return true;
            }
            const planTaskButton =
              history.agent.plan !== undefined
                ? root.querySelector<HTMLButtonElement>(
                    `[data-iori-plan-task="${history.agent.plan}"] button`,
                  )
                : null;
            const fallback =
              planTaskButton ??
              root.querySelector<HTMLButtonElement>(
                '[data-iori-action="board-completed-tasks"], [data-iori-action="board-cancelled"], [data-iori-action="board-finished"]',
              );
            if (!fallback) return false;
            fallback.focus({ preventScroll: true });
            fallback.scrollIntoView({ block: "nearest" });
            return true;
          }}
          delegations={historyDelegations}
          plan={history.agent.plan}
          liveStatus={historyLiveStatus}
          onDelegationChange={(taskId) => {
            const agent = historyGroups.find(
              (group) => group.taskId === taskId,
            )?.primary;
            if (agent) setHistory({ ...history, agent });
          }}
          language={language}
          onClose={() => setHistory(undefined)}
          onOpenTerminal={(id, screen) =>
            onOpenTerminal(id, screen && { ...screen, child: history.agent })
          }
        />
      )}
    </>
  );
}
