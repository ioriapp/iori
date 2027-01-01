import { useEffect, useState } from "react";
import { cn } from "cn";
import type { TerminalApprovalResponse } from "@iori/protocol";
import { MobileAttentionRow } from "./MobileAttentionRow.tsx";
import {
  approvalFor,
  attentionRows,
  conversationStartLabel,
  sameApproval,
  type HeldApproval,
  type MobileAttentionItem,
} from "./mobile-attention.ts";

export function useMobileAttention(
  requests: MobileAttentionItem[],
  visible: boolean,
) {
  const [held, setHeld] = useState<HeldApproval[]>([]);
  function retain(
    item: MobileAttentionItem,
    decision: HeldApproval["decision"],
  ) {
    // Keep the row mounted if the Terminal update arrives before the reply.
    setHeld((rows) => [...rows, { item, decision, state: "sending" }]);
    return (result?: TerminalApprovalResponse) =>
      setHeld((rows) =>
        result
          ? rows.map((row) =>
              row.item === item
                ? {
                    ...row,
                    state:
                      result.status === "sent" ? "resolved" : "unavailable",
                  }
                : row,
            )
          : rows.filter((row) => row.item !== item),
      );
  }
  const { rows, unanswered, dismissible } = attentionRows(requests, held);
  useEffect(() => {
    if (!held.length) return;
    const next = held.filter(
      (row) =>
        row.state !== "dismissed" ||
        requests.some((item) => sameApproval(row.item, item)),
    );
    if (next.length !== held.length) setHeld(next);
  }, [held, requests]);

  const toDismiss = visible
    ? dismissible
    : held.filter(
        (row) => row.state === "resolved" || row.state === "unavailable",
      );
  const dismissCount = toDismiss.length;
  useEffect(() => {
    if (!dismissCount) return;
    // Only a successful response can suppress a lingering Host update.
    const dismiss = () =>
      setHeld((current) =>
        current === held
          ? current.flatMap<HeldApproval>((row) => {
              if (!toDismiss.includes(row)) return row;
              return row.state === "unavailable"
                ? []
                : { ...row, state: "dismissed" };
            })
          : current,
      );
    if (!visible) {
      dismiss();
      return;
    }
    const timer = window.setTimeout(dismiss, 1500);
    return () => window.clearTimeout(timer);
  }, [held, dismissCount, visible]);
  return { rows, unanswered, retain, visible };
}

export function MobileAttentionSection({
  attention: { rows, unanswered, retain, visible },
  connectedHosts,
  onOpen,
  popover = false,
  t,
}: {
  attention: ReturnType<typeof useMobileAttention>;
  connectedHosts: readonly string[];
  onOpen: (item: MobileAttentionItem) => void;
  popover?: boolean;
  t: (key: string) => string;
}) {
  if (!rows.length) return null;
  let approvalCount = 0;
  return (
    <section
      aria-label={t("Attention")}
      className={cn("@container shrink-0 px-3", popover && "pb-0.5")}
    >
      <div
        className={cn(
          "flex items-center gap-2",
          popover ? "min-h-8 pb-1.5" : "min-h-10",
        )}
      >
        <h2
          className={cn(
            "font-heading font-semibold",
            popover ? "text-sm" : "text-base",
          )}
        >
          {t("Attention")}
        </h2>
        <span className="text-xs tabular-nums text-muted-foreground">
          {unanswered.length}
        </span>
      </div>
      {rows.map(({ item, state, decision }) => {
        const approval = approvalFor(item);
        // Local replies keep their slot until there are no approvals below.
        const position = approvalCount;
        if (
          !item.blockedChild &&
          item.terminal.cliStatus?.attention?.kind === "approval"
        )
          approvalCount++;
        return (
          <MobileAttentionRow
            key={`${item.host.publicKey}:${item.terminal.id}:${item.blockedChild?.id ?? approval?.id ?? item.terminal.cliStatus?.since}`}
            item={item}
            approvalPosition={
              visible && state === "unanswered" && approval
                ? position
                : undefined
            }
            state={state}
            decision={decision}
            retain={(choice) => retain(item, choice)}
            started={conversationStartLabel(item.parentStartedAt, t)}
            approval={approval?.canRespond ? approval : undefined}
            connected={connectedHosts.includes(item.host.publicKey)}
            onOpen={() => onOpen(item)}
            t={t}
          />
        );
      })}
    </section>
  );
}
