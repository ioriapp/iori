import { useEffect, useState, type ReactNode } from "react";
import type { FolderHistoryItem, HostInfo, Worktree } from "@iori/protocol";
import { cn } from "cn";
import {
  ChevronRight,
  FileCode,
  Folder,
  GitBranch,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Plus,
  Search,
  Terminal,
} from "lucide-react";
import type { AttentionItem } from "./attention.ts";
import { CliIcon } from "./CliIcon.tsx";
import { CliElapsed } from "./CliStatus.tsx";
import { StatusDot, type AgentStatus } from "./components/StatusDot.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "./components/ui/sheet.tsx";
import { SidebarTrigger } from "./components/ui/sidebar.tsx";
import { MiddleEllipsis } from "./MiddleEllipsis.tsx";
import { MobileAttentionRow } from "./MobileAttentionRow.tsx";
import { MobileStartSheet } from "./MobileStartSheet.tsx";
import {
  attentionOrder,
  buildMobileHomeModel,
  type MobileHomeActiveChild,
  type MobileHomeAttentionItem,
  type MobileHomeBoardCounts,
  type MobileHomeModelInput,
  type MobileHomeRunningTeam,
  type MobileHomeSessionItem,
} from "./mobile-home-model.ts";
import { worktreeOrgKey } from "./navigation/sidebar-organization.ts";
import { NameEllipsis } from "./reading/PathEllipsis.tsx";
import { basename, worktreeLabel } from "./workspace-panel.tsx";
import {
  HostDataNotices,
  type HostDataNotice,
} from "./workspace/HostDataNotices.tsx";

export type OpenWorktree = {
  host: HostInfo;
  folder: FolderHistoryItem;
  worktree: Worktree;
};

type Actions = {
  t: (key: string) => string;
  onBoard: (item: OpenWorktree, conversation: string) => void;
  onAttention: (item: AttentionItem) => void;
  onChild: (host: HostInfo, terminalId: string) => void;
  onView: (item: MobileHomeSessionItem, kind: "files" | "git") => void;
  onStart: (item: OpenWorktree, backToLocations?: () => void) => void;
};

type HomeProps = Actions &
  MobileHomeModelInput & {
    usage?: ReactNode;
    emptyFolders?: ReactNode;
    dataNotices: HostDataNotice[];
    recentWorktreeKeys: string[];
    onAddFolder: () => void;
    onOpen: (item: OpenWorktree) => void;
    onQuickOpen: () => void;
  };

const rowClass =
  "min-h-11 min-w-0 text-left focus-visible:outline-2 focus-visible:outline-ring [@media(hover:hover)]:hover:bg-accent";
const titleClass = "min-w-0 flex-1 text-sm leading-normal";
const states: Record<
  MobileHomeSessionItem["parentState"],
  [AgentStatus, string]
> = {
  running: ["active", "Running"],
  starting: ["active", "Starting"],
  failed: ["failed", "Failed"],
  stalled: ["waiting", "Not responding"],
  done: ["done", "Done"],
  idle: ["stopped", "Idle"],
  waiting: ["stopped", "Waiting"],
  stopped: ["stopped", "Stopped"],
};

function locationKey({ host, folder, worktree }: OpenWorktree) {
  return worktreeOrgKey(host.publicKey, folder.workspacePath, worktree.path);
}

function sessionKey({ host, terminal }: AttentionItem) {
  return `${host.publicKey}:${terminal.id}`;
}

function approvalFor(item: MobileHomeAttentionItem) {
  const detail = item.terminal.cliStatus?.attention;
  return detail?.kind === "approval" ? detail.approval : undefined;
}

type AttentionRow = { item: MobileHomeAttentionItem; resolved: boolean };

function rowOrder(a: AttentionRow, b: AttentionRow) {
  return attentionOrder(a.item, b.item);
}

export function conversationStartLabel(
  at: number | undefined,
  t: Actions["t"],
) {
  if (at === undefined) return;
  return t("Started {time}").replace(
    "{time}",
    new Date(at).toLocaleString(document.documentElement.lang),
  );
}

function Section({
  title,
  count,
  children,
  attention,
}: {
  title: string;
  count: number | string;
  children: ReactNode;
  attention?: boolean;
}) {
  if (!count) return null;
  return (
    <section aria-label={title} className="mt-1 first:mt-0">
      <div
        className={cn(
          "flex min-h-13 flex-wrap items-center gap-x-2 pt-1.5",
          !attention && "border-b border-border",
        )}
      >
        <h2 className="font-heading text-base font-semibold">{title}</h2>
        <span className="text-xs tabular-nums text-muted-foreground">
          {count}
        </span>
      </div>
      {children}
    </section>
  );
}

function Location({
  item,
  t,
}: {
  item: MobileHomeSessionItem;
  t: Actions["t"];
}) {
  const detail = item.locationDetail;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
      {item.disconnected && <span>{t("Disconnected")} ·</span>}
      <NameEllipsis
        text={[item.hostName, item.location].filter(Boolean).join(" · ")}
      />
      {detail && (
        <span
          className="inline-flex min-w-0 max-w-full items-center gap-0.5"
          title={detail}
        >
          <GitBranch className="size-3 shrink-0" aria-hidden="true" />
          <NameEllipsis
            className="max-w-[8em]"
            text={
              detail.match(/^(?:iori\/)?worktree-.*?([0-9a-f]{8})$/iu)?.[1] ??
              detail
            }
          />
        </span>
      )}
    </span>
  );
}

function MoreActions({
  item,
  actions,
}: {
  item: MobileHomeSessionItem;
  actions: Actions;
}) {
  const { t, onAttention, onBoard, onStart, onView } = actions;
  const { conversationId, worktree, terminal } = item;
  const options = [
    {
      icon: Terminal,
      label: terminal.cli ? t("Conversation") : t("Terminal"),
      open: () => onAttention(item),
    },
    ...(conversationId
      ? [
          {
            icon: LayoutDashboard,
            label: "Board",
            open: () => onBoard(worktree, conversationId),
          },
        ]
      : []),
    { icon: FileCode, label: t("Files"), open: () => onView(item, "files") },
    ...(worktree.folder.kind === "git"
      ? [{ icon: GitBranch, label: "Git", open: () => onView(item, "git") }]
      : []),
    { icon: Plus, label: t("Start"), open: () => onStart(worktree) },
  ];
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-touch"
          className="-mr-2 min-h-[44px] min-w-[44px] text-muted-foreground"
          aria-label={t("More actions")}
        >
          <MoreHorizontal className="size-4.5" aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[90dvh] overflow-y-auto rounded-t-lg"
      >
        <SheetHeader className="shrink-0 gap-2 border-b border-border py-4 pr-14 pl-4 select-text [overflow-wrap:anywhere]">
          <SheetTitle className="text-base font-semibold whitespace-pre-wrap">
            {item.title}
          </SheetTitle>
          <SheetDescription>
            {item.parentStartedAt !== undefined && (
              <span className="block">
                {conversationStartLabel(item.parentStartedAt, t)}
              </span>
            )}
            {item.host.hostName} · {item.location}
            <span className="block font-mono">{worktree.worktree.path}</span>
          </SheetDescription>
        </SheetHeader>
        <div className="divide-y divide-border-subtle px-4">
          {options.map(({ icon: Icon, label, open }) => (
            <SheetClose key={label} asChild>
              <button
                type="button"
                className={cn(
                  rowClass,
                  "flex w-full items-center gap-3 py-3 text-sm",
                )}
                onClick={open}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
                <ChevronRight className="ml-auto size-4" aria-hidden="true" />
              </button>
            </SheetClose>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function BoardButton({
  item,
  counts,
  actions,
}: {
  item: MobileHomeSessionItem;
  counts?: MobileHomeBoardCounts;
  actions: Actions;
}) {
  const { t, onBoard } = actions;
  const { conversationId } = item;
  if (!conversationId) return null;
  return (
    <button
      type="button"
      aria-label={[
        "Board",
        item.parentTitle ?? item.title,
        conversationStartLabel(item.parentStartedAt, t),
      ]
        .filter(Boolean)
        .join(" · ")}
      className={cn(
        rowClass,
        "max-w-full shrink-0 text-xs font-medium",
        !counts && "text-muted-foreground",
      )}
      onClick={() => onBoard(item.worktree, conversationId)}
    >
      <span
        className={cn(
          "inline-flex max-w-full flex-wrap items-center gap-x-1",
          counts && "rounded-md border border-border px-1.5 py-1.5",
        )}
      >
        Board
        {counts && counts.runningCount > 0 && (
          <span>
            · {t("Running")} {counts.runningCount}
          </span>
        )}
        {counts && counts.failedCount > 0 && (
          <span className="text-status-failed-text">
            · {t("Failed")} {counts.failedCount}
          </span>
        )}
        {counts && counts.doneCount > 0 && (
          <span>
            · {t("Done")} {counts.doneCount}
          </span>
        )}
        <ChevronRight className="size-3.5" aria-hidden="true" />
      </span>
    </button>
  );
}

function ChildRows({
  parent,
  items,
  actions,
}: {
  parent: MobileHomeSessionItem;
  items: MobileHomeActiveChild[];
  actions: Actions;
}) {
  const { t, onChild, onBoard } = actions;
  const { conversationId } = parent;
  if (!conversationId || !items.length) return null;
  return (
    <div className="mb-1.5 ml-4 divide-y divide-border-subtle border-l border-border pl-2 @min-[23rem]:ml-5.5 @min-[23rem]:pl-3">
      {items.map(
        ({ child, role, title, terminalId, state, elapsedSinceMs }) => {
          const [dot, label] = states[state];
          return (
            <button
              type="button"
              key={child.id}
              className={cn(
                rowClass,
                "flex w-full items-center gap-2 py-1.5 text-xs",
              )}
              data-iori-running-terminal={terminalId}
              onClick={() =>
                terminalId
                  ? onChild(parent.host, terminalId)
                  : onBoard(parent.worktree, conversationId)
              }
            >
              <StatusDot state={dot} label={t(label)} />
              {role && (
                <NameEllipsis
                  text={role}
                  className="max-w-1/3 font-medium text-muted-foreground"
                />
              )}
              <MiddleEllipsis text={title} twoLines className={titleClass} />
              <CliElapsed status={{ state: "active", since: elapsedSinceMs }} />
            </button>
          );
        },
      )}
    </div>
  );
}

function RunningTeam({
  team,
  actions,
}: {
  team: MobileHomeRunningTeam;
  actions: Actions;
}) {
  const { parent, boardCounts, activeChildren } = team;
  const { t, onAttention } = actions;
  const title = (
    <>
      <span className="flex h-5.5 w-3.5 shrink-0 items-center justify-center">
        <StatusDot state="active" t={t} />
      </span>
      <MiddleEllipsis text={parent.title} twoLines className={titleClass} />
    </>
  );
  const titleRow =
    "flex min-h-11 min-w-0 flex-1 items-start gap-2 py-1.5 font-semibold";
  const meta = (
    <>
      <Location item={parent} t={t} />
      <CliElapsed status={{ state: "active", since: parent.elapsedSinceMs }} />
    </>
  );
  const metaRow =
    "flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-1.5 text-xs text-muted-foreground";
  return (
    <article
      className={cn(
        "border-b border-border pt-1",
        parent.disconnected && "text-muted-foreground",
      )}
      data-iori-running-worktree={parent.worktree.worktree.path}
    >
      <div className="flex items-start gap-2">
        {parent.parentInAttention ? (
          <h3 className={titleRow}>{title}</h3>
        ) : (
          <button
            type="button"
            className={cn(rowClass, titleRow)}
            data-iori-running-terminal={parent.terminal.id}
            onClick={() => onAttention(parent)}
          >
            {title}
          </button>
        )}
        <MoreActions item={parent} actions={actions} />
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 pl-1 @min-[23rem]:pl-5.5">
        <BoardButton item={parent} counts={boardCounts} actions={actions} />
        {parent.parentInAttention ? (
          <div className={metaRow}>{meta}</div>
        ) : (
          <button
            type="button"
            className={cn(rowClass, metaRow)}
            onClick={() => onAttention(parent)}
          >
            {meta}
          </button>
        )}
        {parent.parentStartedAt !== undefined && (
          <span className="basis-full pb-1 text-xs text-muted-foreground">
            {conversationStartLabel(parent.parentStartedAt, t)}
          </span>
        )}
      </div>
      <ChildRows parent={parent} actions={actions} items={activeChildren} />
    </article>
  );
}

function SessionRow({
  item,
  actions,
  running = false,
}: {
  item: MobileHomeSessionItem;
  actions: Actions;
  running?: boolean;
}) {
  const { t, onAttention } = actions;
  const { terminal, conversationId, reason } = item;
  const state = reason ?? item.parentState;
  const [dot, label] = states[state];
  return (
    <article
      className={cn(
        "border-b border-border-subtle last:border-border",
        item.disconnected && "text-muted-foreground",
      )}
      data-iori-running-worktree={
        running ? item.worktree.worktree.path : undefined
      }
    >
      <div className="flex min-h-17 items-center gap-2">
        <button
          type="button"
          className={cn(
            rowClass,
            "flex flex-1 items-start gap-2 self-stretch py-2.5",
          )}
          data-iori-running-terminal={running ? terminal.id : undefined}
          onClick={() =>
            conversationId &&
            item.child &&
            terminal.id !== item.child.terminalId
              ? actions.onBoard(item.worktree, conversationId)
              : onAttention(item)
          }
        >
          <span className="flex h-5.5 w-3.5 shrink-0 items-center justify-center">
            <StatusDot state={dot} label={t(label)} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            {item.parentTitle && (
              <MiddleEllipsis
                text={item.parentTitle}
                twoLines
                className="text-sm font-semibold leading-normal"
              />
            )}
            <MiddleEllipsis
              text={[item.role, item.title].filter(Boolean).join(" · ")}
              twoLines
              className={cn(
                "text-sm leading-normal",
                running && "font-semibold",
                reason === "done" && "font-bold",
              )}
            />
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              {!conversationId && terminal.cli && (
                <span className="inline-flex min-w-0 items-center gap-1">
                  <CliIcon
                    hostKey={item.host.publicKey}
                    cli={terminal.cli}
                    size={13}
                  />
                  <NameEllipsis text={terminal.cli.name} /> ·
                </span>
              )}
              <Location item={item} t={t} />
              <span
                className={cn(
                  "shrink-0",
                  state === "failed" && "text-status-failed-text",
                  state === "stalled" && "text-status-waiting-text",
                  running && "text-status-running-text",
                )}
              >
                · {t(label)}
              </span>
              {conversationId && (
                <span className="ml-auto">
                  <CliElapsed
                    status={{ state: "idle", since: item.elapsedSinceMs }}
                  />
                </span>
              )}
              {item.parentStartedAt !== undefined && (
                <span className="basis-full">
                  {conversationStartLabel(item.parentStartedAt, t)}
                </span>
              )}
            </span>
          </span>
          {!conversationId && (
            <CliElapsed
              status={{ state: "idle", since: item.elapsedSinceMs }}
            />
          )}
        </button>
        <BoardButton item={item} actions={actions} />
        {(running || (conversationId && reason && !item.child)) && (
          <MoreActions item={item} actions={actions} />
        )}
      </div>
    </article>
  );
}

export function MobileHome({
  usage,
  emptyFolders,
  dataNotices,
  recentWorktreeKeys,
  onAddFolder,
  onOpen,
  onQuickOpen,
  hosts,
  worktrees,
  connectedHosts,
  terminalLists,
  childrenByHost,
  attention,
  archivedKeys,
  pinnedKeys = new Set(),
  ...actions
}: HomeProps) {
  const { t, onStart, onAttention } = actions;
  const [selectLocation, setSelectLocation] = useState(false);
  const [held, setHeld] = useState<AttentionRow[]>([]);
  // A terminal update can remove the request before the reply arrives. Keep
  // the same row mounted so a second tap can't answer the next request.
  function retain(item: MobileHomeAttentionItem) {
    setHeld((rows) => [...rows, { item, resolved: false }].sort(rowOrder));
    return (sent: boolean) =>
      setHeld((rows) =>
        sent
          ? rows.map((row) =>
              row.item === item ? { item, resolved: true } : row,
            )
          : rows.filter((row) => row.item !== item),
      );
  }
  const model = buildMobileHomeModel({
    hosts,
    connectedHosts,
    worktrees,
    terminalLists,
    childrenByHost,
    attention,
    archivedKeys,
    pinnedKeys,
    shellLabel: t("Terminal"),
  });
  // The Host removes the approval id before the CLI leaves the waiting state.
  // A different id (or a question) is a new request on the same terminal.
  const live = model.attention.filter((item) => {
    const detail = item.terminal.cliStatus?.attention;
    if (detail?.kind !== "approval") return true;
    const id = detail.approval?.id;
    return !held.some(
      (row) =>
        sessionKey(row.item) === sessionKey(item) &&
        (!id || approvalFor(row.item)?.id === id),
    );
  });
  const lastApproval = live
    .filter((item) => item.terminal.cliStatus?.attention?.kind === "approval")
    .at(-1);
  // Never collapse a row above an unanswered or in-flight approval. Once the
  // last one is settled, dismiss the trailing confirmations together.
  let keepCount = 0;
  held.forEach(({ item, resolved }, index) => {
    if (!resolved || (lastApproval && attentionOrder(item, lastApproval) <= 0))
      keepCount = index + 1;
  });
  useEffect(() => {
    if (keepCount === held.length) return;
    const timer = window.setTimeout(() => {
      setHeld((rows) => (rows === held ? rows.slice(0, keepCount) : rows));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [held, keepCount]);
  const attentionRows = [
    ...held,
    ...live.map((item) => ({ item, resolved: false })),
  ].sort(rowOrder);
  const { runningTeams, runningStandalone } = model.summaryCounts;
  const runningCount = [
    runningTeams &&
      t(runningTeams === 1 ? "1 team" : "{count} teams").replace(
        "{count}",
        String(runningTeams),
      ),
    runningStandalone &&
      t(
        runningStandalone === 1 ? "1 conversation" : "{count} conversations",
      ).replace("{count}", String(runningStandalone)),
  ]
    .filter(Boolean)
    .join(" · ");
  const disconnected = new Set(
    model.disconnectedHosts.map((host) => host.publicKey),
  );
  const locations = worktrees.filter(
    (item) =>
      !disconnected.has(item.host.publicKey) &&
      !item.worktree.removing &&
      !archivedKeys?.has(locationKey(item)),
  );
  const loading = new Set(
    dataNotices
      .filter(({ message }) => message === "Loading")
      .map(({ host }) => host.publicKey),
  );
  const folders = locations.filter(({ host }) => !loading.has(host.publicKey));
  const showFolders =
    !attentionRows.length &&
    !model.toCheck.length &&
    !model.running.length &&
    !model.recent.length;
  return (
    <div
      className="mobile-home @container flex h-full min-h-0 w-full flex-col bg-background text-foreground"
      data-iori-view="mobile-home"
    >
      <header className="flex min-h-13 shrink-0 items-center gap-1 border-b border-border px-1.5">
        <SidebarTrigger
          className="relative size-11 min-h-[44px] min-w-[44px]"
          title={t("Open sidebar")}
          data-iori-action="sidebar-toggle"
          aria-label={t("Open sidebar")}
        >
          <Menu className="size-5" aria-hidden="true" />
          {model.attention.length > 0 && (
            <span className="absolute top-0 right-0 min-w-4 rounded-sm bg-status-waiting px-1 text-2xs leading-4 font-semibold text-background">
              {model.attention.length}
            </span>
          )}
        </SidebarTrigger>
        <h1 className="min-w-0 flex-1 font-heading text-lg font-semibold">
          {t("Home")}
        </h1>
        {usage}
        <Button
          type="button"
          variant="ghost"
          size="icon-touch"
          aria-label={t("Quick Open")}
          title={t("Quick Open")}
          data-iori-action="quick-open-all"
          onClick={onQuickOpen}
        >
          <Search className="size-5" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-touch"
          aria-label={t("Start")}
          title={t("Start")}
          onClick={() =>
            locations.length === 1
              ? onStart(locations[0])
              : setSelectLocation(true)
          }
        >
          <Plus className="size-5" aria-hidden="true" />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 @min-[23rem]:px-4">
        <HostDataNotices notices={dataNotices} t={t} />
        {emptyFolders}
        <Section title={t("Attention")} count={attentionRows.length} attention>
          {attentionRows.map(({ item, resolved }) => {
            const approval = approvalFor(item);
            return (
              <MobileAttentionRow
                key={`${sessionKey(item)}:${approval?.id ?? ""}`}
                item={item}
                resolved={resolved}
                retain={() => retain(item)}
                started={conversationStartLabel(item.parentStartedAt, t)}
                approval={approval?.canRespond ? approval : undefined}
                connected={!disconnected.has(item.host.publicKey)}
                onOpen={() => onAttention(item)}
                t={t}
              />
            );
          })}
        </Section>
        <Section title={t("To check")} count={model.toCheck.length}>
          {model.toCheck.map((item) => (
            <SessionRow
              key={`${sessionKey(item)}:${item.child?.id ?? ""}`}
              item={item}
              actions={actions}
            />
          ))}
        </Section>
        <Section title={t("Running")} count={runningCount}>
          {model.running.map((item) =>
            item.kind === "team" ? (
              <RunningTeam
                key={sessionKey(item.parent)}
                team={item}
                actions={actions}
              />
            ) : (
              <SessionRow
                key={sessionKey(item)}
                item={item}
                actions={actions}
                running
              />
            ),
          )}
        </Section>
        <Section title={t("Recent")} count={model.recent.length}>
          {model.recent.map((item) => (
            <SessionRow key={sessionKey(item)} item={item} actions={actions} />
          ))}
        </Section>
        {showFolders && !emptyFolders && (
          <Section title={t("Folders and worktrees")} count={folders.length}>
            {folders.map((item) => (
              <div
                className="flex items-center gap-2 border-b border-border-subtle py-2"
                key={locationKey(item)}
              >
                <button
                  type="button"
                  className={cn(rowClass, "flex flex-1 items-center gap-2")}
                  data-iori-home-worktree-path={item.worktree.path}
                  onClick={() => onOpen(item)}
                >
                  <Folder className="size-4 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <strong className="text-sm font-semibold">
                      {basename(item.folder.workspacePath)}
                    </strong>
                    <span className="block text-xs text-muted-foreground">
                      {[
                        item.host.hostName,
                        item.folder.kind === "git" &&
                          worktreeLabel(
                            item.worktree.branch,
                            item.worktree.path,
                            item.folder.workspacePath,
                          ),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </button>
                <Button
                  type="button"
                  size="touch"
                  variant="outline"
                  onClick={() => onStart(item)}
                >
                  {t("Start")}
                </Button>
              </div>
            ))}
          </Section>
        )}
      </div>
      <MobileStartSheet
        open={selectLocation}
        onOpenChange={setSelectLocation}
        worktrees={locations}
        disconnected={dataNotices.filter(
          ({ message }) => message === "Disconnected",
        )}
        pinnedKeys={pinnedKeys}
        recentWorktreeKeys={recentWorktreeKeys}
        onSelectWorktree={(item) =>
          onStart(item, () => setSelectLocation(true))
        }
        onAddFolder={onAddFolder}
        t={t}
      />
    </div>
  );
}
