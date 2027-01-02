import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TaskContentData } from "@iori/protocol";
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  ExternalLink,
  Maximize2,
  Minimize2,
  type LucideIcon,
} from "lucide-react";
import { cn } from "cn";
import { CliIcon } from "../../CliIcon.tsx";
import { MasterDetailLayout } from "../../components/NavList.tsx";
import { AsyncState } from "../../components/AsyncState.tsx";
import { translator } from "../../i18n.ts";
import { useIsMobile } from "../../hooks/use-mobile.ts";
import { useWebBackDepth } from "../../hooks/use-web-back.ts";
import { difficultyKey, timeOf } from "../board-i18n.ts";
import { useRecordedModelLabel } from "../context.tsx";
import type { HistoryProps } from "../TaskHistory.tsx";
import { Timeline } from "./TaskHistoryTimeline.tsx";
import { Reader, type Position } from "./TaskHistoryReader.tsx";
import { TaskStatus, taskStatus } from "./TaskHistoryStatus.tsx";
import {
  agentName,
  kindLabel,
  isInteractiveChildTerminal,
  pendingLabel,
  loadHistory,
  errorKey,
  type HistoryData,
  type HistoryRequest,
} from "./history-state.ts";
import { useHistoryWindow, type HistoryAction } from "./history-window.ts";
import { Badge } from "../../components/ui/badge.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../../components/ui/tooltip.tsx";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "../../components/ui/dialog.tsx";
const sizeKey = "iori.task-history.maximized";
function WindowButton({
  label,
  icon: Icon,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          onClick={onClick}
        >
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

type View = { fileId?: string; quote?: boolean };

export function TaskHistoryDialog(
  props: HistoryProps & {
    request: HistoryRequest;
    connected: boolean;
    revision: number;
    detached?: boolean;
    attached?: boolean;
    onSelectDelegation: (taskId: string) => void;
    forwardAction?: (action: HistoryAction) => void;
  },
) {
  const {
    host,
    taskId,
    childId,
    parentTerminalId,
    language,
    onOpenTerminal,
    onClose,
    trigger,
    onRestoreFocus,
    request,
    connected,
    revision,
    detached,
  } = props;
  const t = translator(language);
  const modelLabel = useRecordedModelLabel();
  const mobile = useIsMobile();
  const [wide, setWide] = useState(() => innerWidth > 1024);
  useLayoutEffect(() => {
    const resize = () => setWide(innerWidth > 1024);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const split = wide && !mobile;
  const [maximized, setMaximized] = useState(() => {
    try {
      return localStorage.getItem(sizeKey) === "true";
    } catch {
      return false;
    }
  });
  const [retry, setRetry] = useState(0);
  const [failure, setFailure] = useState<string>();
  const [state, setState] = useState<{ data: HistoryData; unread: string[] }>();
  const data = state?.data;
  const entries = data?.entries ?? [];
  const [selected, setSelected] = useState<string>();
  const navigating = useRef(false);
  const index = Math.max(
    0,
    entries.findIndex((entry) => entry.eventId === selected),
  );
  const entry = entries[index];
  const [detail, setDetail] = useState(false);
  const [positions] = useState(() => new Map<string, Position>());
  const pages = useMemo(() => new Map<string, TaskContentData>(), [revision]);
  const [views] = useState(() => new Map<string, View>());
  const [view, setView] = useState<View>({});
  const reader = useRef<{ closeFind: () => boolean }>(null);
  const returnFile = useRef<string | undefined>(undefined);
  // Nothing of the previous delegation may stay while the next one loads.
  const [shownTaskId, setShownTaskId] = useState(taskId);
  const [switching, setSwitching] = useState(false);
  if (shownTaskId !== taskId) {
    setShownTaskId(taskId);
    setSwitching(switching || !!entry);
    setState(undefined);
    setFailure(undefined);
    setSelected(undefined);
    setDetail(false);
    setView({});
  }
  const delegation = props.delegations?.find((item) => item.taskId === taskId);
  const file = entry?.attachments.find(
    (item) => item.attachmentId === view.fileId,
  );
  const quote = !!view.quote;
  const key = JSON.stringify([
    taskId,
    entry?.eventId,
    file?.attachmentId,
    quote,
  ]);
  const task = data?.task;
  const planNumber = task?.plan ?? props.plan;
  const title = task?.title ?? props.title;
  const liveStatus = delegation?.status ?? props.liveStatus;
  const taskStatusValue =
    task?.status || task?.decision ? taskStatus(task) : undefined;
  const headerStatus =
    liveStatus === "Finished" && taskStatusValue === "Accepted"
      ? "Accepted"
      : (liveStatus ?? taskStatusValue);
  const person = data?.participants.find((p) => p.childId === entry?.childId);
  const multipleParticipants = (data?.participants.length ?? 0) > 1;
  const agent = agentName(person, t, multipleParticipants);
  const difficulty =
    task?.difficulty ??
    (data?.legacyBodies
      ? entries.find((item) => item.difficulty)?.difficulty
      : undefined);
  const entryCandidateSource = person?.candidate ?? entry?.candidate;
  const entryCliName =
    entryCandidateSource?.cliName ||
    person?.cli?.name ||
    entryCandidateSource?.cli;
  const entryCandidate = entryCandidateSource
    ? [entryCliName, modelLabel(entryCandidateSource)]
        .filter(Boolean)
        .join(" · ")
    : undefined;
  const pending = entry && pendingLabel(entry, t);
  const entryMeta = entry && (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground wrap-anywhere">
      <strong className="font-semibold text-foreground">
        {kindLabel(entry, t)}
      </strong>
      {entry.decision && <TaskStatus status={taskStatus(entry)} t={t} />}
      {entry.sender === "child"
        ? agent + " → Orchestrator"
        : "Orchestrator → " + agent}
      {entry.at !== undefined && (
        <time className="tabular-nums">{timeOf(entry.at, language)}</time>
      )}
      {pending && <Badge variant="waiting">{pending}</Badge>}
    </div>
  );
  const previous = useRef<HTMLButtonElement>(null);
  const fileBack = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    setFailure(undefined);
    void loadHistory(
      request,
      { host, taskId, childId, parentTerminalId, language, title: props.title },
      controller.signal,
    )
      .then((next) => {
        if (controller.signal.aborted) return;
        setState((old) => {
          const ids = new Set(old?.data.entries.map((item) => item.eventId));
          const remaining = new Set(next.entries.map((entry) => entry.eventId));
          const unread = old
            ? [
                ...old.unread.filter((id) => remaining.has(id)),
                ...next.entries
                  .filter(
                    (item) =>
                      item.kind !== "decision" && !ids.has(item.eventId),
                  )
                  .map((item) => item.eventId),
              ]
            : [];
          return { data: next, unread };
        });
        setSelected((id) =>
          next.entries.some((e) => e.eventId === id)
            ? id
            : next.entries[0]?.eventId,
        );
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setFailure(errorKey(error));
        setSwitching(false);
      });
    return () => controller.abort();
  }, [
    request,
    host,
    taskId,
    childId,
    parentTerminalId,
    language,
    props.title,
    connected,
    revision,
    retry,
  ]);
  const error = connected
    ? failure
    : "Not connected to this Host. History will reload automatically after reconnecting.";
  // The panes stay in place, without content, while another delegation loads.
  const placeholder = switching && !data && !error;
  function closeFile() {
    returnFile.current = file?.attachmentId;
    setView({ quote });
  }
  const viewKey = (eventId: string) => JSON.stringify([taskId, eventId]);
  function select(next: number) {
    if (entry) views.set(viewKey(entry.eventId), view);
    const id = entries[next]!.eventId;
    show(id, views.get(viewKey(id)) ?? {});
  }
  // A row of the message list opens the message itself, not its attachment.
  function openMessage(next: number) {
    if (entry) views.set(viewKey(entry.eventId), { quote });
    const id = entries[next]!.eventId;
    show(id, { quote: views.get(viewKey(id))?.quote });
  }
  function show(id: string, view: View) {
    setSelected(id);
    setDetail(true);
    setView(view);
    setState((old) =>
      old && old.unread.includes(id) ? { ...old, unread: [] } : old,
    );
  }
  useLayoutEffect(() => {
    if (file) fileBack.current?.focus({ preventScroll: true });
  }, [file?.attachmentId]);
  useLayoutEffect(() => {
    if (detail && !split) previous.current?.focus({ preventScroll: true });
  }, [detail, split]);
  const actions: { key: HistoryAction; label: string; run: () => void }[] = [];
  const child = data?.participants.find(
    (p) => p.childId === data.finalScreenChildId,
  );
  if (child?.terminalId && (child.isLiveTerminal || child.hasFinalScreen)) {
    const id = child.terminalId;
    const activeTerminal =
      child.isLiveTerminal &&
      isInteractiveChildTerminal(child.state, child.terminalState);
    actions.push({
      key: "child",
      label: t(
        activeTerminal
          ? "Open {agent}’s Terminal"
          : "Open {agent}’s Terminal (read-only)",
      ).replace("{agent}", () => agentName(child, t, multipleParticipants)),
      run: () => {
        navigating.current = true;
        onClose();
        onOpenTerminal(id, { archived: !child.isLiveTerminal });
      },
    });
  }
  if (data?.parentTerminalId) {
    const id = data.parentTerminalId;
    actions.push({
      key: "parent",
      label: t("Open orchestrator conversation"),
      run: () => {
        navigating.current = true;
        onClose();
        onOpenTerminal(id);
      },
    });
  }
  if (detached && !props.attached) actions.length = 0;
  const { openWindow, fullScreen, restoreWindow, popped } = useHistoryWindow(
    props,
    actions,
  );
  useWebBackDepth(popped ? 0 : Number(!split && detail) + Number(!!file));
  function close() {
    if (fullScreen) restoreWindow();
    onClose();
  }
  function runAction(action: (typeof actions)[number]) {
    if (props.forwardAction) props.forwardAction(action.key);
    else action.run();
  }
  // The last delegation's actions keep their place while the next one loads.
  const lastActions = useRef(actions);
  useLayoutEffect(() => {
    if (!placeholder) lastActions.current = actions;
  });
  const footerActions = placeholder ? lastActions.current : actions;
  const unread = state?.unread ?? [];
  const dialog = useRef<HTMLDivElement>(null);
  const ready = !!entry;
  useLayoutEffect(() => {
    if (!ready || !split || dialog.current !== document.activeElement) return;
    dialog.current
      ?.querySelector<HTMLElement>("nav [aria-current]")
      ?.focus({ preventScroll: true });
  }, [ready, split]);
  if (popped) return null;
  return (
    <Dialog
      open
      onOpenChange={(opened) => {
        if (!opened) close();
      }}
    >
      <DialogContent
        ref={dialog}
        data-iori-view="task-history"
        frame="work-wide"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          if (e.target instanceof HTMLElement) {
            const active = split
              ? e.target.querySelector<HTMLElement>("nav [aria-current]")
              : null;
            (active ?? e.target).focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={(e) => {
          if (navigating.current) {
            e.preventDefault();
            return;
          }
          if (trigger?.isConnected) {
            e.preventDefault();
            trigger.focus({ preventScroll: true });
          } else if (onRestoreFocus?.()) {
            e.preventDefault();
          }
        }}
        onEscapeKeyDown={(e) => {
          // App dispatches a non-bubbling Escape on document for OS / browser Back.
          const back = e.target === document && !e.bubbles;
          if (!back && reader.current?.closeFind()) {
            e.preventDefault();
          } else if (file) {
            e.preventDefault();
            closeFile();
          } else if (back && !split && detail) {
            e.preventDefault();
            setDetail(false);
          }
        }}
        className={cn(
          "h-[min(90dvh,840px)] w-[min(90vw,1200px)] max-w-none gap-0 p-0 sm:max-w-none",
          !mobile &&
            (detached || fullScreen
              ? "h-(--dialog-space) max-h-none! w-screen rounded-none border-0"
              : maximized
                ? "h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)]"
                : !split && "max-w-[min(90vw,57.6rem)]!"),
        )}
      >
        <DialogHeader className="gap-1 border-b border-border py-3 pr-14 pl-5 mobile:mx-4 mobile:p-0 mobile:pb-2">
          <div className="flex items-center gap-x-2 mobile:min-h-11 mobile:items-start mobile:pr-10">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 mobile:min-h-11">
              <DialogTitle>{t("Task history")}</DialogTitle>
              {headerStatus && <TaskStatus t={t} status={headerStatus} />}
              {difficulty && (
                <span className="text-xs text-muted-foreground">
                  {t("Difficulty {difficulty}").replace(
                    "{difficulty}",
                    t(difficultyKey(difficulty)),
                  )}
                </span>
              )}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1 mobile:min-h-11">
              {mobile ? (
                (footerActions.length > 0 ||
                  (detached && props.attached) ||
                  fullScreen) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={
                          placeholder &&
                          !(detached && props.attached) &&
                          !fullScreen
                        }
                        aria-label={t("More actions")}
                      >
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {(fullScreen || (detached && props.attached)) && (
                        <DropdownMenuItem
                          onSelect={
                            fullScreen
                              ? restoreWindow
                              : () => props.forwardAction?.("return")
                          }
                        >
                          {t("Return to main window")}
                        </DropdownMenuItem>
                      )}
                      {footerActions.map((action) => (
                        <DropdownMenuItem
                          key={action.key}
                          disabled={placeholder}
                          className="min-h-touch"
                          onSelect={() => runAction(action)}
                        >
                          {action.label}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )
              ) : detached || fullScreen ? (
                (!detached || props.attached) && (
                  <Button
                    variant="ghost"
                    onClick={
                      fullScreen
                        ? restoreWindow
                        : () => props.forwardAction?.("return")
                    }
                  >
                    <ArrowLeft />
                    {t("Return to main window")}
                  </Button>
                )
              ) : (
                <TooltipProvider>
                  <WindowButton
                    label={t(maximized ? "Unmaximize" : "Maximize")}
                    icon={maximized ? Minimize2 : Maximize2}
                    onClick={() => {
                      setMaximized(!maximized);
                      try {
                        localStorage.setItem(sizeKey, String(!maximized));
                      } catch {
                        /* Storage unavailable. */
                      }
                    }}
                  />
                  <WindowButton
                    label={t("Open in a separate window")}
                    icon={ExternalLink}
                    onClick={openWindow}
                  />
                </TooltipProvider>
              )}
            </div>
          </div>
          <DialogDescription className="flex max-h-[15dvh] flex-wrap items-baseline gap-x-3 gap-y-1 overflow-y-auto text-xs wrap-anywhere">
            <span className="text-sm font-medium wrap-anywhere text-foreground">
              {planNumber !== undefined &&
                t("Task {number}").replace("{number}", String(planNumber)) +
                  " · "}
              {title}
            </span>
            {(split || !detail) && task?.reason && <span>{task.reason}</span>}
          </DialogDescription>
          {props.delegations && props.delegations.length > 1 && delegation && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-iori-action="task-history-delegation-switcher"
                  className="-ml-1.5 max-w-full gap-1.5 self-start px-1.5 text-xs font-medium text-foreground hover:bg-accent"
                >
                  {delegation.cli && (
                    <CliIcon hostKey={host} cli={delegation.cli} size={14} />
                  )}
                  <span className="truncate">{delegation.label}</span>
                  <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-w-[min(90vw,28rem)]"
              >
                <DropdownMenuRadioGroup
                  value={taskId}
                  onValueChange={props.onSelectDelegation}
                >
                  {props.delegations.map((item) => (
                    <DropdownMenuRadioItem
                      key={item.taskId}
                      value={item.taskId}
                      className="mobile:min-h-touch pointer-coarse:min-h-touch"
                    >
                      {item.cli && (
                        <CliIcon hostKey={host} cli={item.cli} size={14} />
                      )}
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {item.label}
                      </span>
                      <TaskStatus status={item.status} t={t} />
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </DialogHeader>
        <div className="relative flex min-h-0 flex-1">
          <AsyncState
            className="flex-1"
            t={t}
            mode={
              ready || placeholder
                ? "ready"
                : error
                  ? "error"
                  : data
                    ? "empty"
                    : "loading"
            }
            emptyTitle={t("There is no history.")}
            errorTitle={t(error ?? "Could not load history")}
            onRetry={connected ? () => setRetry((v) => v + 1) : undefined}
          >
            {(ready || placeholder) && (
              <MasterDetailLayout
                mobileDetail={detail}
                className={cn(
                  "[&>nav]:[scrollbar-gutter:stable] [&>nav>div]:shrink-0",
                  split
                    ? "[&>nav]:w-76"
                    : detail
                      ? "[&>nav]:hidden"
                      : "[&>nav]:w-full",
                )}
              >
                <Timeline
                  data={data}
                  host={host}
                  t={t}
                  language={language}
                  index={index}
                  detail={detail}
                  select={openMessage}
                  split={split}
                />
                {(split || detail) && (
                  <section className="flex min-w-0 flex-1 flex-col">
                    <div className="flex shrink-0 flex-col gap-y-1 px-4 pt-2 text-xs mobile:px-3">
                      <div className="flex min-h-6 min-w-0 flex-wrap items-start gap-x-3 gap-y-1 mobile:items-center mobile:gap-x-1">
                        {file ? (
                          <div className="flex min-h-6 min-w-0 flex-1 items-center gap-2 mobile:w-full mobile:flex-none">
                            <Button
                              ref={fileBack}
                              size="xs"
                              variant="ghost"
                              className="shrink-0"
                              onClick={closeFile}
                            >
                              <ArrowLeft />
                              {t("Back to message")}
                            </Button>
                            <strong title={file.name} className="truncate">
                              {file.title || file.name}
                            </strong>
                            {file.title && file.title !== file.name && (
                              <span className="truncate text-2xs text-muted-foreground">
                                {file.name}
                              </span>
                            )}
                          </div>
                        ) : !split ? (
                          <Button
                            size="xs"
                            variant="ghost"
                            ref={previous}
                            onClick={() => setDetail(false)}
                          >
                            <ArrowLeft />
                            {t("Message list")}
                          </Button>
                        ) : (
                          <div className="flex min-h-6 min-w-0 flex-1 items-center">
                            {entryMeta}
                          </div>
                        )}
                        {file && mobile && (
                          <div className="min-w-0 flex-1 text-2xs">
                            {entryMeta}
                          </div>
                        )}
                        <div className="ml-auto flex min-h-6 shrink-0 items-center gap-1 text-xs tabular-nums text-muted-foreground">
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={!index}
                            onClick={() => select(index - 1)}
                          >
                            <ChevronLeft />
                            {t("Previous")}
                          </Button>
                          {entry && `${index + 1} / ${entries.length}`}
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={index >= entries.length - 1}
                            onClick={() => select(index + 1)}
                          >
                            {t("Next")}
                            <ChevronRight />
                          </Button>
                        </div>
                      </div>
                      {((!split && !file) || (file && !mobile)) && (
                        <div className="min-w-0 mobile:pb-1">
                          {entryMeta}
                          {!split && detail && !file && entryCandidate && (
                            <div
                              title={entryCandidate}
                              className="mt-0.5 block truncate text-2xs leading-snug text-muted-foreground"
                            >
                              {entryCandidate}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    {entry?.hasQuotedSection && !file && (
                      <Tabs
                        className="mx-4 mt-1 min-w-0"
                        value={quote ? "quote" : "body"}
                        onValueChange={(value) =>
                          setView({ quote: value === "quote" })
                        }
                      >
                        <TabsList
                          variant="line"
                          className="max-w-full [&>button]:whitespace-normal"
                        >
                          <TabsTrigger value="body">
                            {t("Current instructions")}
                          </TabsTrigger>
                          <TabsTrigger value="quote">
                            {t("Quote from previous agent")}
                          </TabsTrigger>
                        </TabsList>
                      </Tabs>
                    )}
                    <Reader
                      ref={reader}
                      split={split}
                      returnFile={returnFile}
                      positionKey={key}
                      positions={positions}
                      pages={pages}
                      connected={connected}
                      entry={entry}
                      file={file}
                      request={request}
                      taskId={taskId}
                      language={language}
                      t={t}
                      legacyBody={
                        entry && data?.legacyBodies?.get(entry.eventId)
                      }
                      openFile={(item) => {
                        setDetail(true);
                        setView({ quote, fileId: item.attachmentId });
                      }}
                      quote={quote}
                    />
                  </section>
                )}
              </MasterDetailLayout>
            )}
          </AsyncState>
        </div>
        {ready && error && (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-center gap-2 border-t border-border px-4 py-2 text-xs"
          >
            {t(error)}
            {connected && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setRetry((v) => v + 1)}
              >
                {t("Retry")}
              </Button>
            )}
          </div>
        )}
        {unread.length > 0 && (
          <div
            role="status"
            className="flex shrink-0 justify-center border-t border-border py-2"
          >
            <Button
              onClick={() =>
                select(entries.findIndex((item) => item.eventId === unread[0]))
              }
            >
              {t(
                unread.length === 1 ? "1 new message" : "{count} new messages",
              ).replace("{count}", String(unread.length))}
            </Button>
          </div>
        )}
        {!mobile && footerActions.length > 0 && (
          <DialogFooter className="border-t border-border px-5 py-3 desktop:flex-row desktop:flex-wrap desktop:justify-end">
            {footerActions.map((action) => (
              <Button
                key={action.key}
                disabled={placeholder}
                variant="outline"
                className="h-auto min-h-7 max-w-full whitespace-normal wrap-anywhere"
                onClick={() => runAction(action)}
              >
                {action.label}
              </Button>
            ))}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
