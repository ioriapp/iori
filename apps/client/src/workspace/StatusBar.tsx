import type { ReactNode } from "react";
import { cn } from "cn";
import { Button } from "../components/ui/button.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { registerLowerBand } from "../components/flow/lower-band-inset.ts";
import { connection } from "../connection.ts";
import type { WorkspaceFrameProps } from "./types.ts";

type ConnectionProps = Pick<
  WorkspaceFrameProps,
  "state" | "t" | "showConnection" | "disconnectedSeconds" | "staleNote"
>;

export function ConnectionNotice({
  state,
  t,
  showConnection,
  disconnectedSeconds,
  staleNote,
  mobile = false,
}: ConnectionProps & { mobile?: boolean }) {
  const reconnecting =
    !state.connected && !state.revoked && disconnectedSeconds >= 5;
  if (!showConnection || (!reconnecting && !staleNote)) return null;
  return (
    <div
      role="status"
      data-iori-state="disconnected"
      className={cn(
        "flex min-w-0 items-center gap-1.5",
        mobile &&
          "shrink-0 gap-2 border-b border-border bg-sidebar px-2 text-xs text-muted-foreground",
      )}
    >
      <StatusDot state="stopped" aria-label={t("Reconnecting…")} />
      <div
        className={cn(
          "min-w-0",
          mobile ? "flex-1 [overflow-wrap:anywhere]" : "flex gap-2",
        )}
      >
        <span>{t("Reconnecting…")}</span>
        {staleNote && (
          <span
            className={mobile ? "block text-2xs" : "truncate"}
            title={staleNote}
          >
            {staleNote}
          </span>
        )}
      </div>
      <Button
        variant="ghost"
        size="sm"
        className={mobile ? "min-h-[44px] min-w-[44px]" : undefined}
        data-iori-action="reconnect"
        onClick={() => void connection.reconnect()}
      >
        {t("Reconnect")}
      </Button>
    </div>
  );
}

export function StatusBar({
  usage,
  accessory,
  ...props
}: ConnectionProps & { usage: ReactNode; accessory?: ReactNode }) {
  const { showConnection, state, t } = props;
  return (
    <div
      ref={registerLowerBand}
      className="status-bar relative flex h-[1.375rem] min-w-0 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border bg-sidebar pr-0.5 pl-2 text-xs font-normal whitespace-nowrap text-muted-foreground lg:gap-3 [&_[data-slot=button]]:h-[1.125rem] [&_[data-slot=button]]:px-1.5 [&_[data-slot=button]]:text-xs [&_[data-slot=button]]:font-normal [&_[data-slot=button]]:text-muted-foreground"
    >
      {showConnection && state.host && state.connected && (
        <span
          className="inline-flex shrink-0 items-center gap-1.5"
          data-iori-state="connected"
        >
          <StatusDot
            state="active"
            animated={false}
            aria-label={t("Connected")}
          />
          {t("Connected")}
        </span>
      )}
      <ConnectionNotice {...props} />
      {usage}
      {accessory}
    </div>
  );
}
