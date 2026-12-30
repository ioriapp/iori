import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Users } from "lucide-react";
import type { BoardData, Changes, TerminalSummary } from "@iori/protocol";
import { samePath } from "../host-path.ts";
import { cn } from "cn";
import { connection } from "../connection.ts";
import { useClientWindowForeground } from "../window-presence.ts";
import { AsyncState, type AsyncViewMode } from "../components/AsyncState.tsx";
import { Button } from "../components/ui/button.tsx";
import { Tabs, TabsList, TabsTrigger } from "../components/ui/tabs.tsx";
import type { OpenTeamTerminal } from "./TaskHistory.tsx";
import { boardTranslator } from "./board-i18n.ts";
import { BoardAgents } from "./board/BoardAgents.tsx";
import {
  BoardAttention,
  type BoardAttentionItem,
} from "./board/BoardAttention.tsx";
import { BoardHeader } from "./board/BoardHeader.tsx";
import { BoardPlan } from "./board/BoardPlan.tsx";
import { waitingDescription } from "./board/board-state.tsx";

export { ChangeAmount } from "./ChangeAmount.tsx";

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
  onOpenGit: (cwd: string) => void;
  onEditTeam: (id: string, roleId?: string) => void;
  viewState?: unknown;
  onViewState: (value: unknown) => void;
}) {
  const t = boardTranslator(translate, language);
  const [data, setData] = useState<BoardData>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [section, setSection] = useState("plan");
  const [now, setNow] = useState(Date.now);
  const boardRef = useRef<HTMLDivElement>(null);
  const sectionScroll = useRef(new Map<string, number>());
  const sectionPicked = useRef(false);
  const sectionInitialized = useRef(false);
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

  useEffect(() => {
    const scope = `${host}\0${cwd}`;
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      sectionPicked.current = false;
      sectionInitialized.current = false;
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
    if (!sectionInitialized.current && !sectionPicked.current) {
      sectionInitialized.current = true;
      const hasTasks = current?.plan?.tasks.some(
        (task) => task.state !== "cancelled",
      );
      setSection(hasTasks ? "plan" : "agents");
    }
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
    sectionScroll.current.clear();
  }, [conversation?.id]);
  useLayoutEffect(() => {
    if (boardRef.current)
      boardRef.current.scrollTop = sectionScroll.current.get(section) ?? 0;
  }, [conversation?.id, section]);

  const activeParent = parents.find(
    (item) => item.teamConversation === conversation?.id,
  );
  const windowForeground = useClientWindowForeground();
  const completedParentId =
    visible &&
    windowForeground &&
    activeParent?.cliStatus?.state === "done" &&
    activeParent.cliStatus.outcome !== "failure"
      ? activeParent.id
      : undefined;
  useEffect(() => {
    if (!completedParentId) return;
    void connection
      .requestHost(host, "terminal.seen", { terminalId: completedParentId })
      .catch(() => {});
  }, [host, completedParentId, activeParent?.cliStatus?.since]);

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
  const planTasks = ["done", "in_progress", "pending"].flatMap(
    (state) =>
      conversation?.plan?.tasks.filter((task) => task.state === state) ?? [],
  );
  const completedTasks = planTasks.filter(
    (task) => task.state === "done",
  ).length;
  const turns = agents.flatMap<BoardAttentionItem>((agent) =>
    agent.cliStatus?.attention
      ? [
          {
            owner: "You",
            kind:
              agent.cliStatus.attention.kind === "question"
                ? "Question"
                : "Approval",
            agent,
            at: agent.cliStatus.since,
            detail: [
              agent.cliStatus.attention.tool,
              agent.cliStatus.attention.summary,
            ]
              .filter(Boolean)
              .join(": "),
          },
        ]
      : agent.waiting === "candidates" && agent.state === "waiting"
        ? [
            {
              owner: "You",
              kind: "No candidate",
              agent,
              at: agent.createdAt,
              detail: waitingDescription(
                agent,
                language,
                Object.fromEntries([
                  ...(data?.usage ?? []).map((entry) => [
                    entry.cli,
                    entry.name,
                  ]),
                  ...agents.flatMap((entry) =>
                    entry.cli ? [[entry.cli.id, entry.cli.name]] : [],
                  ),
                ]),
              ),
            },
          ]
        : [],
  );

  const measuredAgents = agents.filter((agent) => agent.tokens !== undefined);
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

  const paneClassName =
    "min-w-0 flex-col @3xl/tall-board:flex @3xl/tall-board:min-h-0 @3xl/tall-board:overflow-hidden";
  const content = (
    <>
      {failed && data !== undefined && (
        <div
          role="alert"
          className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-failed-border bg-status-failed-bg/35 px-3.5 py-2 text-xs text-foreground @3xl:mx-6"
        >
          <span>{t("Could not load Board")}</span>
          <Button type="button" variant="outline" onClick={handleRetry}>
            {t("Retry")}
          </Button>
        </div>
      )}

      <AsyncState
        mode={viewMode}
        t={t}
        className={cn(
          viewMode === "error" && "m-4 @3xl:m-6",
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
              host={host}
              parents={parents}
              conversations={data.conversations}
              conversation={conversation}
              teamName={teamName}
              agents={agents}
              completedTasks={completedTasks}
              totalTasks={planTasks.length}
              changeTotal={changeTotal}
              measuredAgents={measuredAgents}
              language={language}
              t={t}
              onSelectConversation={(id) => {
                if (id !== viewState) onViewState(id);
              }}
              onOpenConversation={onOpenTerminal}
              onEditTeam={(id) => onEditTeam(id)}
            />

            <BoardAttention
              items={turns}
              teamId={conversation.teamId}
              now={now}
              t={t}
              onOpenTerminal={onOpenTerminal}
              onEditTeam={onEditTeam}
            />

            <Tabs
              value={section}
              onValueChange={(value) => {
                sectionScroll.current.set(
                  section,
                  boardRef.current?.scrollTop ?? 0,
                );
                sectionPicked.current = true;
                setSection(value);
              }}
              className="sticky top-0 z-(--z-sticky) bg-background @xl:hidden"
            >
              <TabsList variant="line" aria-label="Board" className="w-full">
                <TabsTrigger value="plan" className="min-h-11">
                  Plan
                </TabsTrigger>
                <TabsTrigger value="agents" className="min-h-11">
                  Agents
                  <span className="tabular-nums">{agents.length}</span>
                </TabsTrigger>
              </TabsList>
            </Tabs>

            <div
              data-mobile-section={section}
              className="board-grid flex-1 @3xl:grid @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @3xl/tall-board:min-h-0 @3xl/tall-board:grid-rows-1"
            >
              <BoardPlan
                conversation={conversation}
                agents={agents}
                now={now}
                language={language}
                t={t}
                onOpenTerminal={onOpenTerminal}
                className={cn(
                  paneClassName,
                  "border-b border-border @3xl:border-b-0",
                  section === "agents" && "@max-xl:hidden",
                )}
              />
              <BoardAgents
                host={host}
                conversationId={conversation.id}
                terminals={terminals}
                agents={agents}
                roles={data.roles}
                usage={data.usage}
                now={now}
                language={language}
                t={t}
                // Task history may still link to the pre-handoff parent.
                onOpenTerminal={(id, screen) =>
                  onOpenTerminal(screen ? id : (activeParent?.id ?? id), screen)
                }
                onOpenGit={onOpenGit}
                className={cn(
                  paneClassName,
                  section === "plan" && "@max-xl:hidden",
                )}
              />
            </div>
          </>
        )}
      </AsyncState>
    </>
  );

  // Use the available panel height, including when the workspace is split vertically.
  return (
    <div className="@container-size h-full min-h-0">
      <div
        ref={boardRef}
        data-iori-view="board"
        className="flex h-full min-h-0 flex-col overflow-auto bg-background text-foreground [scrollbar-gutter:stable] [@container(min-height:600px)]:@container/tall-board @3xl:[@container(min-height:600px)]:overflow-hidden @3xl:[@container(min-height:600px)]:[scrollbar-gutter:auto]"
      >
        {content}
      </div>
    </div>
  );
}
