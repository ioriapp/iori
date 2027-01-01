import {
  workTabSelection,
  workChildIndent,
  workSingleLine,
  workConversationButton,
  workConversationTitle,
  workConversationDetail,
  workTitleWithMenu,
  workElapsed,
  workRowMenu,
} from "../components/NavList.tsx";
import {
  EditorFolderMenu,
  useExternalEditorActions,
} from "../external-editor/menu-actions.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import { creationOrder, worktreeOrder } from "@iori/protocol";
import { useEffect, useState } from "react";
import type { DragEvent } from "react";
import { GitBranch, MoreHorizontal, Square } from "lucide-react";
import type { ChildSummary, Worktree } from "@iori/protocol";
import { cn } from "cn";
import { hostPathKey } from "../host-path.ts";
import { ItemButton } from "../components/ui/item-button.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleChevron,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/ui/collapsible.tsx";
import { SidebarMenuButton } from "../components/ui/sidebar.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "../components/ui/dropdown-menu.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { CliIcon } from "../CliIcon.tsx";
import { RepeatedOutputLabel } from "../RepeatedOutput.tsx";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import {
  childRank,
  childStatus,
  visibleChildrenWhenCollapsed,
} from "./children.ts";
import { formatCapacityReasons } from "./usage-limits.ts";
import { isStalledCliStatus, useTick } from "../CliStatus.tsx";
import { childFailure, elapsedTime, endedSummary } from "./board-i18n.ts";

export type ChildRowProps = {
  hostKey: string;
  isRemoving?: (path: string) => boolean;
  openBoardIfMissing?: boolean;
  children: ChildSummary[];
  activeTerminalId?: string;
  t: (key: string) => string;
  onOpen: (child: ChildSummary) => void;
  onStop: (child: ChildSummary) => void;
  onBranch: (child: ChildSummary) => void;
  onDrag: (
    child: ChildSummary,
  ) => (event: DragEvent<HTMLButtonElement>) => void;
  dragViews: boolean;
  errors: Record<string, string>;
  branches: Record<string, Worktree>;
};

function Elapsed({
  child,
  current,
}: {
  child: ChildSummary;
  current: boolean;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!child.startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [child.startedAt]);
  if (child.elapsedMs === undefined && child.startedAt === undefined)
    return null;
  const seconds = Math.floor(
    ((child.elapsedMs ?? 0) +
      (child.startedAt ? Math.max(0, now - child.startedAt) : 0)) /
      1000,
  );
  return (
    <time
      className={cn(
        "cli-elapsed",
        workElapsed,
        current ? "text-muted-foreground" : "text-sidebar-muted-foreground",
      )}
    >
      {seconds < 60
        ? `${seconds}s`
        : seconds < 3600
          ? `${Math.floor(seconds / 60)}m`
          : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`}
    </time>
  );
}

export function isEndedChild(child: ChildSummary) {
  return child.state === "finished" || child.state === "stopped";
}

export type ChildRowsProps = ChildRowProps & {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Whether all children under the Board row are expanded (defaults to true). */
  childrenExpanded?: boolean;
};

const childHeading = cn(
  workChildIndent,
  workSingleLine,
  "h-auto py-0 w-full items-center rounded-md justify-start gap-1 pr-2 text-xs font-normal text-sidebar-muted-foreground",
);

export function ChildRows(props: ChildRowsProps) {
  const {
    children,
    t,
    onOpen,
    onStop,
    onBranch,
    onDrag,
    dragViews,
    activeTerminalId,
    errors,
    branches,
    expanded,
    onExpandedChange,
    childrenExpanded = true,
  } = props;
  const editorActions = useExternalEditorActions(props.hostKey, t);
  const now = useTick(
    children.some((child) => isStalledCliStatus(child.cliStatus)),
  );
  const ended: ChildSummary[] = [];
  const live: ChildSummary[] = [];
  const cliNames = new Map<string, string>();
  for (const child of children) {
    if (child.cli) cliNames.set(child.cli.id, child.cli.name);
    (isEndedChild(child) ? ended : live).push(child);
  }
  const cliName = (id: string) => cliNames.get(id) ?? id;

  const row = (child: ChildSummary) => {
    const removing = props.isRemoving?.(
      child.worktreeRemoved ? child.parentCwd : (child.cwd ?? child.parentCwd),
    );
    const status = childStatus(child);
    const translatedStatusLabel = t(status.label);
    const statusDescription =
      child.state === "waiting" &&
      child.waiting === "capacity" &&
      child.capacityReasons?.length
        ? formatCapacityReasons(child.capacityReasons, t, cliName)
        : status.description
          ? t(status.description)
          : undefined;
    const elapsed =
      status.stalledSince !== undefined
        ? elapsedTime(now - status.stalledSince)
        : undefined;
    const reason =
      child.state === "failed"
        ? childFailure(child.failure, t)
        : child.state === "stopped"
          ? undefined
          : child.reason;
    const statusDetail = [elapsed, statusDescription, reason]
      .filter(Boolean)
      .join(" · ");
    const isCurrent = Boolean(
      child.terminalId && child.terminalId === activeTerminalId,
    );
    const isEnded = isEndedChild(child);

    return (
      <div
        key={child.id}
        className={cn(
          "nav-child",
          removing && "removal-disabled pointer-events-none opacity-50",
        )}
        inert={removing || undefined}
        data-iori-child-id={child.id}
        data-iori-child-state={child.state}
      >
        <div
          className={cn(
            "nav-child-line group/row relative flex items-center rounded-md text-compact",
            isCurrent
              ? workTabSelection
              : !removing && "hover:bg-sidebar-accent/60",
          )}
        >
          <ItemButton
            kind="row"
            className={cn(
              workChildIndent,
              workConversationButton,
              isCurrent && "font-semibold text-foreground",
            )}
            aria-current={isCurrent ? "page" : undefined}
            title={[
              child.role,
              child.title,
              child.cli?.name,
              child.model,
              translatedStatusLabel,
              elapsed,
              statusDescription,
              reason,
            ]
              .filter(Boolean)
              .join(" · ")}
            disabled={
              removing || (!child.terminalId && !props.openBoardIfMissing)
            }
            draggable={!removing && dragViews && !!child.terminalId}
            onDragStart={onDrag(child)}
            onClick={() => onOpen(child)}
          >
            <span className="nav-child-button nav-child-copy flex min-w-0 flex-col">
              <span
                className={cn(
                  "nav-child-title",
                  workConversationTitle,
                  !isEnded && !removing && workTitleWithMenu,
                )}
              >
                <StatusDot
                  state={status.state}
                  animated={status.state === "active"}
                  t={t}
                  label={translatedStatusLabel}
                />
                <MiddleEllipsis
                  text={child.title}
                  twoLines
                  className={cn(
                    "nav-child-task min-w-0 flex-1",
                    isCurrent ? "text-foreground" : "text-foreground/75",
                  )}
                />
              </span>
              <span
                className={cn(
                  workConversationDetail,
                  "gap-0.5",
                  isCurrent && "text-muted-foreground",
                )}
              >
                {child.cli && (
                  <CliIcon hostKey={props.hostKey} cli={child.cli} size={12} />
                )}
                {/* Wrap the model out of view if even "· g…" cannot fit. */}
                <span className="flex h-lh min-w-0 flex-wrap overflow-hidden">
                  <span className="nav-child-role max-w-full shrink-0 truncate">
                    {child.role}
                  </span>
                  {(child.model || child.cli) && (
                    <span className="nav-child-model min-w-0 grow basis-7 truncate">
                      <span className="mx-0.5" aria-hidden="true">
                        ·
                      </span>
                      {child.model || child.cli?.name}
                    </span>
                  )}
                </span>
                <span aria-hidden="true">·</span>
                <span className="nav-child-state shrink-0">
                  {translatedStatusLabel}
                </span>
                {statusDetail && (
                  <span className="@container min-w-0 flex-1">
                    <span className="block truncate @max-[4ch]:invisible">
                      {" · "}
                      {statusDetail}
                    </span>
                  </span>
                )}
                <Elapsed child={child} current={isCurrent} />
              </span>
              <RepeatedOutputLabel
                host={props.hostKey}
                terminalId={child.terminalId}
                t={t}
                className="pl-4"
              />
            </span>
          </ItemButton>
          {!removing && !isEnded && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className={cn("nav-child-menu", workRowMenu)}
                  aria-label={`${t("Child actions")} ${child.title}`}
                  data-iori-action="child-menu"
                >
                  <MoreHorizontal className="size-3.5" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  data-iori-action="child-stop"
                  onSelect={() => onStop(child)}
                >
                  <Square className="size-3.5" aria-hidden="true" />
                  {t("Stop child")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {errors[child.id] && (
          <p
            className="nav-inline-error mx-3 my-1 text-xs text-status-failed-text"
            role="alert"
          >
            {t(errors[child.id])}
          </p>
        )}
      </div>
    );
  };

  const grouped = (items: ChildSummary[]) => {
    const groups = new Map<string, ChildSummary[]>();
    for (const child of [...items].sort(creationOrder)) {
      const path = child.worktreeRemoved
        ? child.parentCwd
        : (child.cwd ?? child.parentCwd);
      let group = groups.get(path);
      if (!group) groups.set(path, (group = []));
      group.push(child);
    }
    return [...groups]
      .map(([path, own]) => {
        const tree = branches[hostPathKey(path)];
        const branch =
          tree?.branch ?? own[0].branch ?? path.split(/[\\/]/u).at(-1);
        return {
          path,
          own,
          branch,
          primary: tree?.primary,
          createdAt: tree?.createdAt,
          label: `${own[0].repositoryName ?? ""} ${branch}`,
        };
      })
      .sort(worktreeOrder)
      .map(({ path, own, branch }) => {
        const removing = props.isRemoving?.(path);
        const label = `${own[0].repositoryName ? `${own[0].repositoryName} › ` : ""}${branch}`;
        const pendingLabel = removing
          ? t("Deleting {name}").replace("{name}", () => label)
          : undefined;
        return (
          <div key={path}>
            {path !== own[0].parentCwd && (
              <div
                role="group"
                title={pendingLabel}
                aria-label={pendingLabel}
                data-iori-worktree-removing={removing ? "true" : undefined}
              >
                <EditorFolderMenu
                  actions={removing ? [] : editorActions(path, "folder")}
                >
                  <SidebarMenuButton
                    disabled={removing}
                    className={cn(
                      "nav-child-branch",
                      childHeading,
                      removing &&
                        "is-deleting pointer-events-none cursor-default text-muted-foreground opacity-100",
                    )}
                    onClick={() => onBranch(own[0])}
                    title={removing ? undefined : path}
                  >
                    {removing ? (
                      <Spinner aria-hidden="true" />
                    ) : (
                      <GitBranch
                        className="size-3 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <MiddleEllipsis
                      className="nav-child-branch-name min-w-0 flex-1 overflow-hidden text-left whitespace-nowrap"
                      text={label}
                    />
                  </SidebarMenuButton>
                </EditorFolderMenu>
              </div>
            )}
            {own
              .sort(
                (a, b) => childRank(a) - childRank(b) || creationOrder(a, b),
              )
              .map(row)}
          </div>
        );
      });
  };

  if (children.length === 0) return null;

  if (!childrenExpanded) {
    const visible = visibleChildrenWhenCollapsed(children, activeTerminalId);
    if (visible.length === 0) return null;
    return <div className="nav-children">{grouped(visible)}</div>;
  }

  return (
    <div className="nav-children">
      {grouped(live)}
      {ended.length > 0 && (
        <Collapsible open={expanded} onOpenChange={onExpandedChange}>
          <CollapsibleTrigger asChild>
            <SidebarMenuButton
              className={cn("nav-children-toggle", childHeading)}
              disabled={ended.every((child) =>
                props.isRemoving?.(
                  child.worktreeRemoved
                    ? child.parentCwd
                    : (child.cwd ?? child.parentCwd),
                ),
              )}
              data-iori-action="children-ended"
              aria-expanded={expanded}
            >
              <CollapsibleChevron open={expanded} />
              <span>{endedSummary(ended, t)}</span>
            </SidebarMenuButton>
          </CollapsibleTrigger>
          <CollapsibleContent>{grouped(ended)}</CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}
