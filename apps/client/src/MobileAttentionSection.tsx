import { useEffect, useState } from "react";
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
    return (sent: boolean) =>
      setHeld((rows) =>
        sent
          ? rows.map((row) =>
              row.item === item ? { ...row, state: "resolved" } : row,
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

  const dismissCount = dismissible.length;
  useEffect(() => {
    const resolved = held.filter((row) => row.state === "resolved");
    if (visible ? !dismissCount : !resolved.length) return;
    // Retain only a marker while the Host is still reporting the same wait.
    const dismiss = () =>
      setHeld((current) =>
        current === held
          ? current.map((row) =>
              row.state === "resolved" &&
              (!visible || dismissible.includes(row))
                ? { ...row, state: "dismissed" }
                : row,
            )
          : current,
      );
    if (!visible) {
      dismiss();
      return;
    }
    const timer = window.setTimeout(dismiss, 1500);
    return () => window.clearTimeout(timer);
  }, [held, dismissCount, visible]);
  return { rows, unanswered, retain };
}

export function MobileAttentionSection({
  attention: { rows, unanswered, retain },
  connectedHosts,
  onOpen,
  t,
}: {
  attention: ReturnType<typeof useMobileAttention>;
  connectedHosts: readonly string[];
  onOpen: (item: MobileAttentionItem) => void;
  t: (key: string) => string;
}) {
  if (!rows.length) return null;
  return (
    <section aria-label={t("Attention")} className="@container shrink-0 px-3">
      <div className="flex min-h-10 items-center gap-2">
        <h2 className="font-heading text-base font-semibold">
          {t("Attention")}
        </h2>
        <span className="text-xs tabular-nums text-muted-foreground">
          {unanswered.length}
        </span>
      </div>
      {rows.map(({ item, state, decision }) => {
        const approval = approvalFor(item);
        return (
          <MobileAttentionRow
            key={`${item.host.publicKey}:${item.terminal.id}:${approval?.id ?? ""}`}
            item={item}
            resolved={state === "resolved"}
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
