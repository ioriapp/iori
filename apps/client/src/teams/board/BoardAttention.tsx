import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { CircleAlert } from "lucide-react";
import type {
  BoardAgent,
  CliApproval,
  TerminalApprovalResponse,
} from "@iori/protocol";
import { cn } from "cn";
import { connection } from "../../connection.ts";
import { StatusIndicator } from "../../components/StatusIndicator.tsx";
import { Button } from "../../components/ui/button.tsx";
import { ItemButton } from "../../components/ui/item-button.tsx";
import { useMobileAttention } from "../../MobileAttentionSection.tsx";
import {
  approvalFor,
  type HeldApproval,
  type MobileAttentionItem,
} from "../../mobile-attention.ts";
import { elapsedTime } from "../board-i18n.ts";

export type BoardAttentionRequest = {
  item: MobileAttentionItem;
  owner: "You";
  kind: "Approval" | "Question" | "No candidate";
  role: string;
  agent?: BoardAgent;
  at?: number;
  detail: string;
};

function attentionRequestKey(item: MobileAttentionItem) {
  if (item.blockedChild) return `child:${item.blockedChild.id}`;
  const attention = item.terminal.cliStatus?.attention;
  const approval =
    attention?.kind === "approval" ? attention.approval?.id : undefined;
  return approval
    ? `terminal:${item.terminal.id}:approval:${approval}`
    : `terminal:${item.terminal.id}`;
}

function BoardAttentionRow({
  host,
  request,
  approval,
  approvalPosition,
  connected,
  state,
  decision,
  teamId,
  now,
  retain,
  onOpenTerminal,
  onEditTeam,
  t,
}: {
  host: string;
  request: BoardAttentionRequest;
  approval?: CliApproval;
  approvalPosition?: number;
  connected: boolean;
  state: HeldApproval["state"] | "unanswered";
  decision?: "allow" | "deny";
  teamId: string;
  now: number;
  retain: (
    decision: "allow" | "deny",
  ) => (result?: TerminalApprovalResponse) => void;
  onOpenTerminal: (terminalId: string) => void;
  onEditTeam: (teamId: string, roleId?: string) => void;
  t: (key: string) => string;
}) {
  const { item } = request;
  const card = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const code = useRef<HTMLElement>(null);
  const previous = useRef<{ index: number; top: number }>(undefined);
  const pressed = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);
  const timer = useRef<number>(undefined);
  const [height, setHeight] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hiddenLines, setHiddenLines] = useState(0);
  const [guarded, setGuarded] = useState(false);
  const disabled = !connected || Boolean(decision) || guarded;

  // Match MobileAttentionRow: block accidental taps for 800ms after a shift or reorder.
  const measurePosition = useCallback(() => {
    const buttons = actions.current;
    const section = card.current?.parentElement;
    if (!buttons || !section || approvalPosition === undefined) {
      previous.current = undefined;
      pressed.current = null;
      return;
    }
    const top =
      buttons.getBoundingClientRect().top - section.getBoundingClientRect().top;
    const last = previous.current;
    previous.current = { index: approvalPosition, top };
    if (!last || (last.index <= approvalPosition && last.top === top)) return;
    pressed.current = null;
    setGuarded(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setGuarded(false), 800);
  }, [approvalPosition]);
  useLayoutEffect(measurePosition);
  useLayoutEffect(() => {
    const section = card.current?.parentElement;
    if (!section || approvalPosition === undefined) return;
    const observer = new ResizeObserver(measurePosition);
    observer.observe(section);
    return () => observer.disconnect();
  }, [approvalPosition, measurePosition]);
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);

  const unavailable = state === "unavailable";
  const resolved = state === "resolved";
  const inline = approval && !unavailable;
  const command = inline
    ? (approval.command ??
      approval.paths?.join("\n") ??
      approval.resources?.join("\n"))
    : undefined;

  useLayoutEffect(() => {
    const element = code.current;
    if (!element) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(
        getComputedStyle(element).lineHeight,
      );
      setHiddenLines(
        Math.max(0, Math.round(element.scrollHeight / lineHeight) - 6),
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [command]);

  useEffect(() => {
    if (connected) setFailed(false);
  }, [connected]);

  async function respond(choice: "allow" | "deny") {
    if (disabled || !approval || sending.current) return;
    sending.current = true;
    const finish = retain(choice);
    setHeight(card.current?.getBoundingClientRect().height);
    setFailed(false);
    try {
      const response = await connection.requestHost(
        host,
        "terminal.approval.respond",
        {
          terminalId: item.terminal.id,
          approvalId: approval.id,
          decision: choice,
        },
      );
      if (!response?.ok) throw new Error("approval_send_failed");
      finish(response.result);
    } catch {
      finish();
      sending.current = false;
      setHeight(undefined);
      setFailed(true);
    }
  }

  function approvalButton(choice: "allow" | "deny") {
    return {
      disabled,
      pending: decision === choice,
      onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
        pressed.current = event.currentTarget;
      },
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
        if (event.detail && pressed.current !== event.currentTarget) return;
        pressed.current = null;
        void respond(choice);
      },
    };
  }

  const openTarget = () => {
    if (resolved) return;
    if (request.kind === "No candidate")
      onEditTeam(teamId, request.agent?.roleId);
    else onOpenTerminal(item.terminal.id);
  };

  return (
    <div
      ref={card}
      style={
        height !== undefined
          ? ({ "--attention-min-h": `${height}px` } as CSSProperties)
          : undefined
      }
      data-iori-board-attention={request.kind
        .toLowerCase()
        .replaceAll(" ", "-")}
      className={cn(
        "rounded-md border px-3 py-2 text-xs",
        height !== undefined && "min-h-(--attention-min-h)",
        connected
          ? "border-status-waiting-border bg-status-waiting-bg/50"
          : "border-border bg-muted/40 text-muted-foreground opacity-70",
      )}
    >
      <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
        <span className="shrink-0 text-2xs font-medium text-status-waiting-text">
          {t(request.owner)}
        </span>
        <ItemButton
          kind="row"
          onClick={openTarget}
          className="group min-w-0 flex-1 flex-col gap-0.5 rounded-xs text-left [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:justify-center"
        >
          <span className="text-xs text-foreground group-hover:underline group-hover:underline-offset-3 wrap-anywhere">
            <strong className="font-medium">{t(request.kind)}</strong> ·{" "}
            {request.role} · {item.title}
          </span>
          {!inline && request.detail && (
            <small className="text-2xs leading-snug text-muted-foreground wrap-anywhere">
              {request.detail}
            </small>
          )}
          {unavailable && (
            <small role="status" className="text-2xs text-status-waiting-text">
              {t("Open the CLI screen to check the approval status.")}
            </small>
          )}
        </ItemButton>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {request.kind === "No candidate" && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onEditTeam(teamId, request.agent?.roleId)}
            >
              {t("Edit team")}
            </Button>
          )}
          {request.at !== undefined && (
            <time className="text-2xs tabular-nums text-muted-foreground">
              {elapsedTime(now - request.at)}
            </time>
          )}
        </div>
      </div>

      {command !== undefined && (
        <div className="mt-2 overflow-hidden rounded-md border border-border bg-background p-2 text-xs select-text">
          <code
            ref={code}
            className={cn(
              "block font-mono leading-relaxed whitespace-pre-wrap wrap-anywhere",
              !expanded && "max-h-[9.6em] overflow-hidden",
            )}
          >
            {command}
          </code>
        </div>
      )}

      {failed && (
        <p
          className="mt-2 flex items-start gap-2 text-xs leading-relaxed"
          role="alert"
        >
          <CircleAlert
            className="mt-0.5 size-4 shrink-0 text-status-failed-text"
            aria-hidden="true"
          />
          <span>
            {t("Could not send. Check the connection and try again.")}
          </span>
        </p>
      )}

      {resolved && (
        <div
          role="status"
          className="mt-2 flex min-h-8 items-center justify-end font-medium text-foreground"
        >
          {t(decision === "allow" ? "Allowed" : "Denied")}
        </div>
      )}

      {inline && !resolved && (
        <div
          ref={actions}
          className="mt-2 flex flex-wrap items-center justify-end gap-2"
        >
          {!expanded && hiddenLines > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="mr-auto text-link"
              onClick={() => setExpanded(true)}
            >
              {t("Show all ({N} more lines)").replace(
                "{N}",
                String(hiddenLines),
              )}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            data-iori-action="board-approval-allow"
            {...approvalButton("allow")}
          >
            {t("approval.allow")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-iori-action="board-approval-deny"
            {...approvalButton("deny")}
          >
            {t("Deny")}
          </Button>
        </div>
      )}
    </div>
  );
}

export function BoardAttention({
  host,
  connected,
  visible,
  requests,
  teamId,
  hasPlan,
  now,
  t,
  onOpenTerminal,
  onEditTeam,
}: {
  host: string;
  connected: boolean;
  visible: boolean;
  requests: BoardAttentionRequest[];
  teamId: string;
  hasPlan?: boolean;
  now: number;
  t: (key: string) => string;
  onOpenTerminal: (terminalId: string) => void;
  onEditTeam: (teamId: string, roleId?: string) => void;
}) {
  const mobileItems = requests.map((request) => request.item);
  const { rows, unanswered, retain } = useMobileAttention(mobileItems, visible);
  const knownRequests = useRef(new Map<string, BoardAttentionRequest>());
  for (const request of requests)
    knownRequests.current.set(attentionRequestKey(request.item), request);
  const visibleKeys = new Set(
    rows.map(({ item }) => attentionRequestKey(item)),
  );
  for (const key of knownRequests.current.keys())
    if (!visibleKeys.has(key)) knownRequests.current.delete(key);
  const requestByItem = knownRequests.current;

  if (rows.length === 0) return null;

  let approvalCount = 0;
  return (
    <section
      aria-label="Attention"
      className="shrink-0 max-h-64 overflow-y-auto border-b border-border px-4 py-2 @3xl:px-6"
    >
      <div className={cn("w-full", !hasPlan && "mx-auto max-w-240")}>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 font-heading text-sm font-semibold text-status-waiting-text">
            <StatusIndicator status="waiting" t={t} showTitle={false} />
            Attention
            <span className="font-normal tabular-nums text-muted-foreground">
              {unanswered.length}
            </span>
          </h2>
        </div>
        <div className="flex flex-col gap-1.5">
          {rows.map(({ item, state, decision }) => {
            const key = attentionRequestKey(item);
            const request = requestByItem.get(key);
            if (!request) return null;
            const approval = approvalFor(item);
            const position = approvalCount;
            if (
              !item.blockedChild &&
              item.terminal.cliStatus?.attention?.kind === "approval"
            )
              approvalCount++;
            return (
              <BoardAttentionRow
                key={`${item.terminal.id}:${item.blockedChild?.id ?? approval?.id ?? item.terminal.cliStatus?.since ?? request.kind}`}
                host={host}
                request={request}
                approval={approval?.canRespond ? approval : undefined}
                approvalPosition={
                  visible && state === "unanswered" && approval
                    ? position
                    : undefined
                }
                connected={connected}
                state={state}
                decision={decision}
                teamId={teamId}
                now={now}
                retain={(choice) => retain(item, choice)}
                onOpenTerminal={onOpenTerminal}
                onEditTeam={onEditTeam}
                t={t}
              />
            );
          })}
        </div>
      </div>
    </section>
  );
}
