import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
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
import type { GitOpenOptions } from "../../workspace-panel.tsx";
import type { Delegation } from "../history/history-window.ts";
import {
  groupAgentsByTask,
  groupStatus,
  isActiveAgentsGroup,
  labelDelegations,
  partitionBoardPlan,
  sortActiveAgentGroups,
} from "./board-state.tsx";

/** Hiding a tab loses its scroll position, so it is put back when shown. */
export function useKeptScroll(
  ref: RefObject<HTMLElement | null>,
  visible: boolean,
  conversationId: string | undefined,
) {
  const top = useRef(0);
  useLayoutEffect(() => {
    top.current = 0;
  }, [conversationId]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!visible || !element) return;
    // Showing the tab replays the opening of every open section. Its rows
    // would move the position while they grow, so they are at full height first.
    for (const animation of element.getAnimations({ subtree: true }))
      if (Number.isFinite(animation.effect?.getComputedTiming().endTime))
        animation.finish();
    element.scrollTop = top.current;
    const save = () => {
      if (element.clientHeight > 0) top.current = element.scrollTop;
    };
    element.addEventListener("scroll", save, { passive: true });
    return () => element.removeEventListener("scroll", save);
  }, [ref, visible]);
}

export function BoardList({
  host,
  visible,
  parentCwd,
  conversation,
  activeParent,
  terminals,
  agents,
  cliNames,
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
  visible: boolean;
  parentCwd: string;
  conversation: BoardConversation;
  activeParent?: TerminalSummary;
  terminals: TerminalSummary[];
  agents: BoardAgent[];
  cliNames: Readonly<Record<string, string>>;
  isTwoColumn: boolean;
  now: number;
  language: string;
  t: (key: string) => string;
  onOpenConversation: (terminalId: string) => void;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string, options?: GitOpenOptions) => void;
  onStopChild?: (child: ChildSummary) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const planScrollRef = useRef<HTMLDivElement>(null);
  const agentsScrollRef = useRef<HTMLDivElement>(null);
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
  const [showFinished, setShowFinished] = useState(false);
  const [history, setHistory] = useState<{
    agent: BoardAgent;
    trigger: HTMLButtonElement;
    openId: number;
  }>();

  // Switching conversations keeps the columns mounted, so drop everything that
  // belongs to the previous one before its first render.
  const [shownConversation, setShownConversation] = useState(conversation.id);
  if (shownConversation !== conversation.id) {
    setShownConversation(conversation.id);
    setPlanOriginTask(undefined);
    setAgentsOriginTask(undefined);
    setJumpedTask(undefined);
    setPendingJumpTask(undefined);
    setRecentlyStoppedTaskIds(new Set());
    setShowCompleted(false);
    setShowCancelled(false);
    setShowActivity(false);
    setShowFinished(false);
    setHistory(undefined);
  }
  const conversationIdRef = useRef(conversation.id);
  // Runs before the initial scroll below, which relies on these resets.
  useLayoutEffect(() => {
    conversationIdRef.current = conversation.id;
    window.clearTimeout(highlightTimerRef.current);
    jumpingRef.current = false;
    initialScrolledRef.current = false;
    userScrolledRef.current = false;
    if (planScrollRef.current) planScrollRef.current.scrollTop = 0;
    if (agentsScrollRef.current) agentsScrollRef.current.scrollTop = 0;
  }, [conversation.id]);
  useKeptScroll(planScrollRef, visible, conversation.id);
  useKeptScroll(agentsScrollRef, visible, conversation.id);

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
  const highlightedPlanTask = jumpedTask ?? planOriginTask ?? agentsOriginTask;

  // Initial scroll in 2-column mode: once per conversation, bring the first
  // in_progress task (plus 1-2 preceding rows) into view if it sits below the fold,
  // snapping to a task row top boundary so the first visible row is never half-clipped.
  // Also re-snap if the scroll pane resizes before the user scrolls (e.g. sidebar animation
  // clamping scrollTop between row boundaries). Never runs on data/polling updates.
  const firstInProgressNumber = partitions.inProgressTasks[0]?.number;
  useLayoutEffect(() => {
    if (!isTwoColumn || !partitions.hasPlanTasks) return;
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
  }, [
    conversation.id,
    isTwoColumn,
    partitions.hasPlanTasks,
    firstInProgressNumber,
  ]);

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

  // A layout effect, so a conversation switch cancels the frame before it runs.
  useLayoutEffect(() => {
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
        className="flex flex-1 flex-col [@container(min-width:45rem)]:grid [@container(min-width:45rem)]:grid-cols-[minmax(0,3fr)_minmax(22rem,2fr)] [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden"
      >
        <BoardPlan
          conversationId={conversation.id}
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
          className={cn(
            "order-2 border-t border-border [@container(min-width:45rem)]:order-1 [@container(min-width:45rem)]:border-t-0 [@container(min-width:45rem)]:border-r [@container(min-width:45rem)]:border-border [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden",
            !partitions.hasPlanTasks &&
              !plan?.activity.length &&
              "hidden [@container(min-width:45rem)]:flex",
          )}
          onToggleCompleted={setShowCompleted}
          onToggleCancelled={setShowCancelled}
          onToggleActivity={setShowActivity}
          onHighlightPlanTask={highlightFromPlan}
          onHistory={openHistory}
        />

        <BoardAgents
          scrollRef={agentsScrollRef}
          host={host}
          parentCwd={parentCwd}
          conversation={conversation}
          activeParent={activeParent}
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
          className="order-1 [@container(min-width:45rem)]:order-2 [@container(min-width:45rem)]:[@container(min-height:600px)]:min-h-0 [@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden"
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
            // Closed by a switch: the rows now belong to another conversation.
            if (
              !root ||
              conversationIdRef.current !== history.agent.conversation
            )
              return false;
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
