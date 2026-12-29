import { ItemButton } from "../../components/ui/item-button.tsx";
import type { BoardAgent } from "@iori/protocol";
import { StatusIndicator } from "../../components/StatusIndicator.tsx";
import { Button } from "../../components/ui/button.tsx";
import { elapsedTime } from "../board-i18n.ts";

export type BoardAttentionItem = {
  owner: "You";
  kind: "Approval" | "Question" | "No candidate";
  agent: BoardAgent;
  at?: number;
  detail: string;
};

export function BoardAttention({
  items,
  teamId,
  now,
  t,
  onOpenTerminal,
  onEditTeam,
}: {
  items: BoardAttentionItem[];
  teamId: string;
  now: number;
  t: (key: string) => string;
  onOpenTerminal: (terminalId: string) => void;
  onEditTeam: (teamId: string, roleId?: string) => void;
}) {
  if (items.length === 0) return null;

  return (
    <section
      aria-label="Attention"
      className="shrink-0 max-h-[30%] overflow-y-auto border-b border-border px-4 py-1.5 @3xl:px-6"
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 font-heading text-sm font-semibold text-status-waiting-text">
          <StatusIndicator status="waiting" t={t} showTitle={false} />
          Attention
          <span className="font-normal tabular-nums text-muted-foreground">
            {items.length}
          </span>
        </h2>
      </div>
      <div className="flex flex-col gap-1">
        {items.map((turn) => (
          <div
            key={turn.agent.id}
            data-iori-board-attention={turn.kind
              .toLowerCase()
              .replaceAll(" ", "-")}
            className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-status-waiting-border bg-status-waiting-bg/50 px-2 py-1 text-xs"
          >
            <span className="shrink-0 text-2xs font-medium text-status-waiting-text">
              {t(turn.owner)}
            </span>
            <ItemButton
              kind="row"
              onClick={() =>
                turn.kind === "No candidate"
                  ? onEditTeam(teamId, turn.agent.roleId)
                  : turn.agent.terminalId &&
                    onOpenTerminal(turn.agent.terminalId)
              }
              className="group flex-1 flex-col gap-0.5 rounded-xs [@media(pointer:coarse)]:min-h-10 [@media(pointer:coarse)]:justify-center"
            >
              <span className="text-xs text-foreground group-hover:underline group-hover:underline-offset-3 wrap-anywhere">
                <strong className="font-medium">{t(turn.kind)}</strong> ·{" "}
                {turn.agent.role} · {turn.agent.title}
              </span>
              {turn.detail && (
                <small className="text-2xs leading-snug text-muted-foreground wrap-anywhere">
                  {turn.detail}
                </small>
              )}
            </ItemButton>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {turn.kind === "No candidate" && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onEditTeam(teamId, turn.agent.roleId)}
                >
                  {t("Edit team")}
                </Button>
              )}
              {turn.at !== undefined && (
                <time className="text-2xs tabular-nums text-muted-foreground">
                  {elapsedTime(now - turn.at)}
                </time>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
