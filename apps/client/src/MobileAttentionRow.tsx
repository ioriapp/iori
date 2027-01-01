import { ItemButton } from "./components/ui/item-button.tsx";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ArrowRight, CircleAlert } from "lucide-react";
import { CliIcon } from "./CliIcon.tsx";
import { cn } from "cn";
import { MiddleEllipsis } from "./MiddleEllipsis.tsx";
import { NameEllipsis } from "./reading/PathEllipsis.tsx";
import { CliElapsed, CliStateDot } from "./CliStatus.tsx";
import { Button } from "./components/ui/button.tsx";
import { connection } from "./connection.ts";
import {
  isUnseenFailure,
  type HeldApproval,
  type MobileAttentionItem,
} from "./mobile-attention.ts";
import type { CliApproval, TerminalApprovalResponse } from "@iori/protocol";

function offsetTopWithin(element: HTMLElement, ancestor: HTMLElement): number {
  const layoutTop = (node: HTMLElement) => {
    let y = 0;
    let current: HTMLElement | null = node;
    while (current) {
      y += current.offsetTop;
      current =
        current.offsetParent instanceof HTMLElement
          ? current.offsetParent
          : null;
    }
    return y;
  };
  return layoutTop(element) - layoutTop(ancestor);
}

export function MobileAttentionRow({
  item,
  started,
  approval,
  approvalPosition,
  connected,
  state,
  decision,
  retain,
  onOpen,
  t,
}: {
  item: MobileAttentionItem;
  started?: string;
  approval?: CliApproval;
  approvalPosition?: number;
  connected: boolean;
  state: HeldApproval["state"] | "unanswered";
  decision?: "allow" | "deny";
  retain: (
    decision: "allow" | "deny",
  ) => (result?: TerminalApprovalResponse) => void;
  onOpen: () => void;
  t: (key: string) => string;
}) {
  const { host, terminal } = item;
  const detail = item.blockedChild ? undefined : terminal.cliStatus?.attention;
  const card = useRef<HTMLElement>(null);
  const [height, setHeight] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hiddenLines, setHiddenLines] = useState(0);
  const code = useRef<HTMLElement>(null);
  const sending = useRef(false);
  const actions = useRef<HTMLDivElement>(null);
  const previous = useRef<{ index: number; top: number }>(undefined);
  const pressed = useRef<HTMLButtonElement>(null);
  const [guarded, setGuarded] = useState(false);
  const timer = useRef<number>(undefined);
  const disabled = !connected || !!decision || guarded;

  // Child data can move this row's controls without changing the order.
  // Measure relative to the section so scrolling alone never blocks a tap.
  const measurePosition = useCallback(() => {
    const buttons = actions.current;
    const section = card.current?.parentElement;
    if (!buttons || !section || approvalPosition === undefined) {
      previous.current = undefined;
      pressed.current = null;
      return;
    }
    const top = offsetTopWithin(buttons, section);
    const last = previous.current;
    previous.current = { index: approvalPosition, top };
    if (!last || (last.index <= approvalPosition && last.top === top)) return;
    // A long press may end after the guard has expired.
    pressed.current = null;
    setGuarded(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setGuarded(false), 800);
  }, [approvalPosition]);
  useLayoutEffect(measurePosition);
  // Expanding a command above can shift the row without rendering it again.
  useLayoutEffect(() => {
    const section = card.current?.parentElement;
    if (!section || approvalPosition === undefined) return;
    const observer = new ResizeObserver(measurePosition);
    observer.observe(section);
    return () => observer.disconnect();
  }, [approvalPosition, measurePosition]);
  useLayoutEffect(() => () => window.clearTimeout(timer.current), []);

  function approvalButton(choice: "allow" | "deny") {
    return {
      disabled,
      pending: decision === choice,
      onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
        pressed.current = event.currentTarget;
      },
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
        // Keyboard and assistive clicks do not require a pointer press.
        if (event.detail && pressed.current !== event.currentTarget) return;
        pressed.current = null;
        void respond(choice);
      },
    };
  }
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
  async function respond(decision: "allow" | "deny") {
    if (disabled || !approval || sending.current) return;
    sending.current = true;
    const finish = retain(decision);
    setHeight(card.current?.getBoundingClientRect().height);
    setFailed(false);
    try {
      const response = await connection.requestHost(
        host.publicKey,
        "terminal.approval.respond",
        { terminalId: terminal.id, approvalId: approval.id, decision },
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
  const tool = approval?.tool ?? detail?.tool;
  const unseenFailure = !item.blockedChild && isUnseenFailure(terminal);
  const label = t(
    unseenFailure
      ? "Failed"
      : item.blockedChild
        ? "No available candidate"
        : detail?.kind === "question"
          ? "Question"
          : "Approval",
  );
  return (
    <article
      ref={card}
      style={{ minHeight: height }}
      className={cn(
        "mb-2.5 rounded-md border p-3 text-sm",
        connected
          ? unseenFailure
            ? "border-status-failed-border bg-status-failed-bg"
            : "border-status-waiting-border bg-status-waiting-bg"
          : "border-border bg-muted/40 text-muted-foreground opacity-70",
      )}
      data-iori-attention-terminal={terminal.id}
      onClick={(event) => {
        if (
          resolved ||
          (event.target instanceof Element &&
            event.target.closest(
              "button, .mobile-approval-actions, .mobile-approval-error",
            ))
        )
          return;
        if (window.getSelection()?.isCollapsed === false) return;
        onOpen();
      }}
    >
      <ItemButton
        kind="row"
        className="w-full flex-col gap-1.5"
        onClick={onOpen}
      >
        <span className="flex w-full min-w-0 items-center gap-1">
          {item.blockedChild ? (
            <CircleAlert
              aria-hidden="true"
              className="size-4 text-status-waiting-text"
            />
          ) : (
            <CliStateDot status={terminal.cliStatus} t={t} />
          )}
          <strong
            className={cn(
              "min-w-0 font-semibold wrap-anywhere",
              unseenFailure
                ? "text-status-failed-text"
                : "text-status-waiting-text",
            )}
          >
            {tool ? `${tool} · ${label}` : label}
          </strong>
          {!item.blockedChild && <CliElapsed status={terminal.cliStatus} />}
          <ArrowRight className="ml-auto size-4 shrink-0" aria-hidden="true" />
        </span>
        {(!item.childTitle || item.parentTitle) && (
          <MiddleEllipsis
            text={item.parentTitle ?? item.title}
            twoLines
            className="w-full font-semibold leading-normal"
          />
        )}
        {started && (
          <span className="text-xs text-muted-foreground">{started}</span>
        )}
        {item.childTitle && (
          <MiddleEllipsis
            text={[item.role, item.childTitle].filter(Boolean).join(" · ")}
            twoLines
            className="w-full font-medium leading-normal"
          />
        )}
        <span className="flex w-full min-w-0 items-center gap-1 text-xs text-muted-foreground [&_.cli-icon]:shrink-0">
          {!connected && (
            <span className="shrink-0">{t("Disconnected")} ·</span>
          )}
          {!item.blockedChild && terminal.cli && (
            <>
              <CliIcon hostKey={host.publicKey} cli={terminal.cli} size={13} />
              <span
                className="max-w-28 shrink-0 truncate"
                title={terminal.cli.name}
              >
                {terminal.cli.name}
              </span>
              <span className="shrink-0" aria-hidden="true">
                ·
              </span>
            </>
          )}
          <NameEllipsis text={host.hostName} />
          <span className="shrink-0" aria-hidden="true">
            ·
          </span>
          <NameEllipsis text={item.location} />
          {item.locationDetail && (
            <>
              <span className="shrink-0" aria-hidden="true">
                ·
              </span>
              <NameEllipsis text={item.locationDetail} />
            </>
          )}
        </span>
        {unseenFailure && terminal.cliStatus?.failure && (
          <span className="max-w-full whitespace-pre-wrap wrap-anywhere text-xs text-foreground/85">
            {terminal.cliStatus.failure}
          </span>
        )}
        {!inline && detail?.summary && (
          <span className="max-w-full whitespace-pre-wrap wrap-anywhere">
            {detail.summary}
          </span>
        )}
        {unavailable && (
          <span role="status">
            {t("Open the CLI screen to check the approval status.")}
          </span>
        )}
      </ItemButton>
      {command !== undefined && (
        <div className="mt-3 overflow-hidden rounded-md border border-border bg-background p-2 text-xs select-text">
          <code
            ref={code}
            className={cn(
              "block font-mono leading-[1.6] whitespace-pre-wrap wrap-anywhere",
              !expanded && "max-h-[9.6em] overflow-hidden",
            )}
          >
            {command}
          </code>
        </div>
      )}
      {failed && (
        <p
          className="mobile-approval-error mt-3 flex items-start gap-2 text-xs leading-relaxed"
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
          className="mt-2.5 flex min-h-touch items-center justify-end font-medium"
        >
          {t(decision === "allow" ? "Allowed" : "Denied")}
        </div>
      )}
      {inline && !resolved && (
        <div
          ref={actions}
          className="mobile-approval-actions mt-2.5 flex flex-wrap items-center justify-end gap-1.5 @min-[23rem]:gap-3"
        >
          {!expanded && hiddenLines > 0 && (
            <Button
              type="button"
              variant="ghost"
              className="h-auto min-h-11 min-w-0 flex-1 justify-start px-0 text-left whitespace-normal text-link wrap-anywhere"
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
            className="min-w-16 px-2 @min-[23rem]:min-w-22"
            {...approvalButton("allow")}
          >
            {t("approval.allow")}
          </Button>
          <Button
            type="button"
            className="min-w-16 px-2 @min-[23rem]:min-w-22"
            variant="outline"
            {...approvalButton("deny")}
          >
            {t("Deny")}
          </Button>
        </div>
      )}
    </article>
  );
}
