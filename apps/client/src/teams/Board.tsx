import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Users } from "lucide-react";
import type {
  BoardData,
  Changes,
  ChildSummary,
  ForgeStatus,
  HostInfo,
  TerminalSummary,
} from "@iori/protocol";
import { samePath } from "../host-path.ts";
import { cn } from "cn";
import { connection } from "../connection.ts";
import { forgeMark } from "../forge-status.ts";
import { useClientWindowForeground } from "../window-presence.ts";
import {
  WorkspaceViewServicesContext,
  type GitOpenOptions,
} from "../workspace-panel.tsx";
import { AsyncState, type AsyncViewMode } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button.tsx";
import type { OpenTeamTerminal } from "./TaskHistory.tsx";
import { boardTranslator } from "./board-i18n.ts";
import {
  BoardAttention,
  type BoardAttentionRequest,
} from "./board/BoardAttention.tsx";
import { BoardHeader, BoardStickyHeader } from "./board/BoardHeader.tsx";
import { BoardList, useKeptScroll } from "./board/BoardList.tsx";
import {
  partitionBoardPlan,
  waitingDescription,
} from "./board/board-state.tsx";

export { ChangeAmount } from "./ChangeAmount.tsx";

export const BoardHostContext = createContext<{
  onOpenCi?: (section: "pr" | "ci") => void;
}>({});

function selectedConversation(data: BoardData, viewState: unknown) {
  return (
    data.conversations.find((item) => item.id === viewState) ??
    data.conversations.find((item) => item.id === data.defaultConversation)
  );
}

export function Board({
  host,
  terminals,
  cwd,
  visible,
  t: translate,
  language,
  onOpenTerminal,
  onOpenGit,
  onOpenCi,
  onStopChild,
  onEditTeam,
  viewState,
  onViewState,
}: {
  host: string;
  terminals: TerminalSummary[];
  cwd: string;
  visible: boolean;
  t: (key: string) => string;
  language: string;
  onOpenTerminal: OpenTeamTerminal;
  onOpenGit: (cwd: string, options?: GitOpenOptions) => void;
  onOpenCi?: (section: "pr" | "ci") => void;
  onStopChild?: (child: ChildSummary) => void;
  onEditTeam: (id: string, roleId?: string) => void;
  viewState?: unknown;
  onViewState: (value: unknown) => void;
}) {
  const t = boardTranslator(translate, language);
  const viewServices = useContext(WorkspaceViewServicesContext);
  const boardHost = useContext(BoardHostContext);
  const connected = useSyncExternalStore(connection.subscribe, () =>
    connection.getSnapshot().connectedHosts.includes(host),
  );
  const [data, setData] = useState<BoardData>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [forgeStatus, setForgeStatus] = useState<ForgeStatus | undefined>(() =>
    forgeMark(host, cwd),
  );
  const [isTwoColumn, setIsTwoColumn] = useState(
    () => typeof window !== "undefined" && window.innerWidth >= 1080,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const [stickyVisible, setStickyVisible] = useState(false);
  const scopeRef = useRef(`${host}\0${cwd}`);
  const loadRef = useRef<(() => Promise<void>) | undefined>(undefined);
  const parents = terminals.filter(
    (item) =>
      item.teamConversation &&
      !item.teamChild &&
      !item.teamPreviousParent &&
      samePath(item.worktreePath ?? item.cwd, cwd),
  );
  const parentIds = JSON.stringify(parents.map((item) => item.id));

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // A hidden Board has no width; it keeps its layout until it is shown.
    const update = (width: number) => {
      if (width > 0) setIsTwoColumn(width >= 720);
    };
    update(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) update(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setForgeStatus(forgeMark(host, cwd));
    const unsubscribe = connection.subscribeHostEvents((eventHost, event) => {
      if (eventHost !== host || event.type !== "forge.changed") return;
      if (samePath(event.path, cwd)) setForgeStatus(event.status);
    });
    return () => {
      unsubscribe();
    };
  }, [host, cwd]);

  useEffect(() => {
    const scope = `${host}\0${cwd}`;
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      setData(undefined);
      setFailed(false);
      setLoading(true);
    }
  }, [host, cwd]);

  // A retained tab can have stale data when opened for a different parent.
  // Only publish a fallback after checking the latest selection on a fresh load.
  const onBoardLoaded = useEffectEvent((board: BoardData) => {
    const current = selectedConversation(board, viewState);
    if (current && current.id !== viewState) onViewState(current.id);
    setData(board);
  });

  useEffect(() => {
    if (!visible) return;
    let active = true;
    let fetching = false;
    let refreshPending = false;
    const load = async () => {
      if (fetching) {
        refreshPending = true;
        return;
      }
      fetching = true;
      try {
        const result = await connection.requestHost(host, "teams.board", {
          cwd,
        });
        if (!active) return;
        if (result?.ok) {
          onBoardLoaded(result.result);
          setFailed(false);
          setLoading(false);
          setNow(Date.now());
        } else {
          setFailed(true);
          setLoading(false);
        }
      } catch {
        if (active) {
          setFailed(true);
          setLoading(false);
        }
      } finally {
        fetching = false;
        if (active && refreshPending) {
          refreshPending = false;
          void load();
        }
      }
    };
    loadRef.current = load;
    const unsubscribe = connection.subscribeHostEvents((eventHost, event) => {
      if (eventHost !== host) return;
      if (
        event.type === "teams.child.updated" ||
        event.type === "teams.children" ||
        event.type === "teams.children.removed" ||
        event.type === "team.handedOff" ||
        event.type === "snapshot"
      ) {
        void load();
        return;
      }
      if (event.type !== "terminal.updated") return;
      if (fetching) refreshPending = true;
      setNow(Date.now());
      setData(
        (current) =>
          current && {
            ...current,
            agents: current.agents.map((agent) =>
              agent.terminalId === event.terminal.id
                ? { ...agent, cliStatus: event.terminal.cliStatus }
                : agent,
            ),
          },
      );
    });
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      active = false;
      loadRef.current = undefined;
      unsubscribe();
      clearInterval(timer);
    };
  }, [host, cwd, visible, parentIds]);

  const handleRetry = useCallback(() => {
    setFailed(false);
    setLoading(true);
    void loadRef.current?.();
  }, []);

  const conversation = data && selectedConversation(data, viewState);
  useLayoutEffect(() => {
    if (boardRef.current) boardRef.current.scrollTop = 0;
    setStickyVisible(false);
  }, [conversation?.id]);
  useKeptScroll(boardRef, visible, conversation?.id);

  const hasConversation = Boolean(conversation);
  useEffect(() => {
    const root = boardRef.current;
    const target = headerRef.current;
    if (!root || !target || !hasConversation || !visible) {
      setStickyVisible(false);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const rootTop =
          entry.rootBounds?.top ?? root.getBoundingClientRect().top;
        setStickyVisible(
          !entry.isIntersecting &&
            entry.boundingClientRect.bottom <= rootTop + 1,
        );
      },
      { root, threshold: 0 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [conversation?.id, hasConversation, visible]);

  const activeParent = parents.find(
    (item) => item.teamConversation === conversation?.id,
  );
  const windowForeground = useClientWindowForeground();
  const seenParentId =
    visible &&
    windowForeground &&
    activeParent?.cliStatus?.state === "done" &&
    (activeParent.cliStatus.outcome !== "failure" ||
      activeParent.cliStatus.seen === false)
      ? activeParent.id
      : undefined;
  useEffect(() => {
    if (!seenParentId) return;
    void connection
      .requestHost(host, "terminal.seen", { terminalId: seenParentId })
      .catch(() => {});
  }, [
    host,
    seenParentId,
    activeParent?.cliStatus?.since,
    activeParent?.cliStatus?.outcome,
    activeParent?.cliStatus?.seen,
  ]);

  const teamId = conversation?.teamId;
  // Board names can be conversation titles. Prefer the explicit Team name.
  const knownName = activeParent?.teamName || conversation?.name;
  const [team, setTeam] = useState<{
    host: string;
    id: string;
    name: string;
  }>();

  useEffect(() => {
    if (!visible || !teamId || knownName) return;
    let active = true;
    void connection
      .requestHost(host, "teams.read", { teamId })
      .then((result) => {
        if (active) {
          setTeam(
            result?.ok
              ? { host, id: teamId, name: result.result.saved.name }
              : undefined,
          );
        }
      })
      .catch(() => {
        if (active) setTeam(undefined);
      });
    return () => {
      active = false;
    };
  }, [host, teamId, visible, knownName]);

  const teamName =
    knownName || (team?.host === host && team.id === teamId ? team.name : "");
  const agents =
    data?.agents.filter((agent) => agent.conversation === conversation?.id) ??
    [];
  const partitions = partitionBoardPlan(conversation?.plan, agents);

  const cliNames: Record<string, string> = {};
  for (const entry of data?.usage ?? []) cliNames[entry.cli] = entry.name;
  for (const agent of agents) {
    if (agent.cli) cliNames[agent.cli.id] = agent.cli.name;
  }

  const hostInfo: HostInfo = { publicKey: host, hostName: "", addresses: [] };
  const terminalById = new Map(terminals.map((item) => [item.id, item]));
  const attentionRequests: BoardAttentionRequest[] = [];

  if (activeParent?.cliStatus?.attention) {
    const detail = activeParent.cliStatus.attention;
    const title =
      conversation?.plan?.goal ||
      activeParent.teamGoal ||
      conversation?.name ||
      activeParent.title ||
      t("Conversation");
    attentionRequests.push({
      item: {
        host: hostInfo,
        terminal: activeParent,
        title,
        location: "",
      },
      owner: "You",
      kind: detail.kind === "question" ? "Question" : "Approval",
      role: "Orchestrator",
      at: activeParent.cliStatus.waitingSince ?? activeParent.cliStatus.since,
      detail: [detail.tool, detail.summary].filter(Boolean).join(": "),
    });
  }

  for (const agent of agents) {
    const liveTerminal = agent.terminalId
      ? terminalById.get(agent.terminalId)
      : undefined;
    const attention =
      liveTerminal?.cliStatus?.attention ?? agent.cliStatus?.attention;
    if (attention) {
      const terminalForAttention: TerminalSummary = liveTerminal ?? {
        id: agent.terminalId ?? agent.id,
        title: agent.title,
        cwd: agent.cwd ?? cwd,
        shell: "",
        state: "running",
        createdAt: agent.createdAt,
        cols: 0,
        rows: 0,
        lastDesktopSize: { cols: 0, rows: 0 },
        cliStatus: agent.cliStatus,
      };
      const effectiveTerminal =
        liveTerminal?.cliStatus?.attention || !agent.cliStatus
          ? terminalForAttention
          : { ...terminalForAttention, cliStatus: agent.cliStatus };
      attentionRequests.push({
        item: {
          host: hostInfo,
          terminal: effectiveTerminal,
          title: agent.title,
          role: agent.role,
          childTitle: agent.title,
          location: "",
        },
        owner: "You",
        kind: attention.kind === "question" ? "Question" : "Approval",
        role: agent.role || t("Agent"),
        agent,
        at:
          effectiveTerminal.cliStatus?.waitingSince ??
          effectiveTerminal.cliStatus?.since,
        detail: [attention.tool, attention.summary].filter(Boolean).join(": "),
      });
    } else if (agent.waiting === "candidates" && agent.state === "waiting") {
      const fallbackParent: TerminalSummary = activeParent ?? {
        id: conversation?.terminalId ?? agent.id,
        title: agent.title,
        cwd,
        shell: "",
        state: "running",
        createdAt: agent.createdAt,
        cols: 0,
        rows: 0,
        lastDesktopSize: { cols: 0, rows: 0 },
      };
      attentionRequests.push({
        item: {
          host: hostInfo,
          terminal: fallbackParent,
          blockedChild: agent,
          title: agent.title,
          role: agent.role,
          childTitle: agent.title,
          location: "",
        },
        owner: "You",
        kind: "No candidate",
        role: agent.role || t("Agent"),
        agent,
        at: agent.createdAt,
        detail: waitingDescription(agent, language, cliNames),
      });
    }
  }

  // One worktree's diff shows the total only when all of it is in that worktree.
  const changesInParentWorktree = agents.every(
    (agent) => !agent.changes || !agent.cwd || samePath(agent.cwd, cwd),
  );
  const uniqueChanges = [
    ...new Map(
      agents
        .filter((agent) => agent.changes)
        .map((agent) => [agent.cwd, agent.changes!]),
    ).values(),
  ];
  const changeTotal = uniqueChanges.length
    ? uniqueChanges.reduce<Changes>((sum, value) => {
        for (const key of ["added", "removed", "files"] as const) {
          if (value[key] !== undefined) sum[key] = (sum[key] ?? 0) + value[key];
        }
        return sum;
      }, {})
    : undefined;

  const openPr = onOpenCi
    ? () => onOpenCi("pr")
    : viewServices?.openPr
      ? () => viewServices.openPr?.(cwd)
      : undefined;
  const openCi = onOpenCi
    ? () => onOpenCi("ci")
    : boardHost.onOpenCi
      ? () => boardHost.onOpenCi!("ci")
      : undefined;

  const viewMode: AsyncViewMode =
    data === undefined
      ? failed
        ? "error"
        : loading
          ? "loading"
          : "empty"
      : conversation === undefined
        ? "empty"
        : "ready";

  const content = (
    <>
      {failed && data !== undefined && (
        <div className="w-full px-4 pt-3 @3xl:px-6">
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-3.5 py-2 text-xs text-foreground"
          >
            <span>{t("Could not load Board")}</span>
            <Button type="button" variant="outline" onClick={handleRetry}>
              {t("Retry")}
            </Button>
          </div>
        </div>
      )}

      <AsyncState
        mode={viewMode}
        t={t}
        className={cn(
          viewMode === "error" &&
            "mx-auto my-4 w-[calc(100%-2rem)] max-w-240 @3xl:my-6 @3xl:w-[calc(100%-3rem)]",
          viewMode !== "error" && "border-t-0",
        )}
        emptyIcon={<Users className="size-4" aria-hidden="true" />}
        emptyTitle={t("No team conversation")}
        errorTitle={t("Could not load Board")}
        onRetry={handleRetry}
      >
        {conversation && data && (
          <>
            <BoardHeader
              headerRef={headerRef}
              host={host}
              parents={parents}
              activeParent={activeParent}
              conversations={data.conversations}
              conversation={conversation}
              teamName={teamName}
              completedTasks={partitions.completedPlanTasks}
              totalTasks={partitions.totalActivePlanTasks}
              cancelledTasks={partitions.cancelledPlanTasks}
              changeTotal={changeTotal}
              forgeStatus={forgeStatus}
              now={now}
              language={language}
              t={t}
              onSelectConversation={(id) => {
                if (id !== viewState) onViewState(id);
              }}
              onOpenConversation={onOpenTerminal}
              onOpenChanges={
                changesInParentWorktree
                  ? () => onOpenGit(cwd, { scope: "branch" })
                  : undefined
              }
              onOpenPr={openPr}
              onOpenCi={openCi}
              onEditTeam={(id) => onEditTeam(id)}
            />

            <BoardAttention
              host={host}
              connected={connected}
              visible={visible}
              requests={attentionRequests}
              teamId={conversation.teamId}
              now={now}
              t={t}
              onOpenTerminal={onOpenTerminal}
              onEditTeam={onEditTeam}
            />

            <BoardList
              host={host}
              visible={visible}
              parentCwd={cwd}
              conversation={conversation}
              activeParent={activeParent}
              terminals={terminals}
              agents={agents}
              cliNames={cliNames}
              isTwoColumn={isTwoColumn}
              now={now}
              language={language}
              t={t}
              onOpenConversation={onOpenTerminal}
              // Task history may still link to the pre-handoff parent.
              onOpenTerminal={(id, screen) =>
                onOpenTerminal(screen ? id : (activeParent?.id ?? id), screen)
              }
              onOpenGit={onOpenGit}
              onStopChild={onStopChild}
            />
          </>
        )}
      </AsyncState>
    </>
  );

  return (
    <div ref={containerRef} className="@container-size h-full min-h-0">
      <div
        ref={boardRef}
        data-iori-view="board"
        className={cn(
          "flex h-full min-h-0 flex-col overflow-auto bg-background text-foreground [scrollbar-gutter:stable]",
          hasConversation &&
            "[@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden [@container(min-width:45rem)]:[@container(min-height:600px)]:[scrollbar-gutter:auto]",
        )}
      >
        {conversation && data && (
          <div className="sticky top-0 z-(--z-sticky) h-0 w-full shrink-0 overflow-visible mobile:hidden">
            <BoardStickyHeader
              visible={stickyVisible}
              conversation={conversation}
              activeParent={activeParent}
              teamName={teamName}
              completedTasks={partitions.completedPlanTasks}
              totalTasks={partitions.totalActivePlanTasks}
              t={t}
              onOpenConversation={onOpenTerminal}
            />
          </div>
        )}
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col [&_:is(a,button,input,select,textarea,[tabindex])]:scroll-mt-12 mobile:[&_:is(a,button,input,select,textarea,[tabindex])]:scroll-mt-0",
            hasConversation &&
              "[@container(min-width:45rem)]:[@container(min-height:600px)]:overflow-hidden",
          )}
        >
          {content}
        </div>
      </div>
    </div>
  );
}
