import { useState, type ReactNode } from "react";
import { cn } from "cn";
import { MiddleEllipsis } from "../MiddleEllipsis.tsx";
import { Button } from "../components/ui/button.tsx";
import { StatusDot } from "../components/StatusDot.tsx";
import { registerLowerBand } from "../components/flow/lower-band-inset.ts";
import { hostReconnectPaused } from "../updates/host-lifecycle.ts";
import { connection } from "../connection.ts";
import { connectionDetail } from "./HostDataNotices.tsx";
import type { WorkspaceFrameProps } from "./types.ts";

type ConnectionProps = Pick<
  WorkspaceFrameProps,
  "state" | "t" | "showConnection" | "disconnectedSeconds" | "staleNote"
>;

function ReconnectButton({
  hostKey,
  label,
}: {
  hostKey: string;
  label: string;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Button
      variant="outline"
      pending={pending}
      data-iori-action="reconnect"
      onClick={() => {
        setPending(true);
        void connection.waitForHost(hostKey).finally(() => setPending(false));
      }}
    >
      {label}
    </Button>
  );
}

export function ConnectionNotice({
  state,
  t,
  showConnection,
  disconnectedSeconds,
  staleNote,
  mobile = false,
}: ConnectionProps & { mobile?: boolean }) {
  const key = state.host?.publicKey;
  const phase = key && state.hostConnectionPhase[key];
  if (
    !showConnection ||
    !key ||
    (phase !== "reconnecting" && phase !== "disconnected") ||
    hostReconnectPaused(key) ||
    (phase === "reconnecting" && disconnectedSeconds < 5)
  )
    return null;
  const label = t(phase === "reconnecting" ? "Reconnecting…" : "Disconnected");
  const detail = connectionDetail(state.hostConnectionReason[key]);
  return (
    <div
      role="status"
      data-iori-state="disconnected"
      className={cn(
        "flex min-w-max items-center gap-1.5",
        mobile &&
          "min-w-0 shrink-0 gap-2 border-b border-border bg-sidebar px-2 text-xs text-muted-foreground",
      )}
    >
      <StatusDot state="stopped" aria-label={label} />
      <div
        className={cn(
          "min-w-0",
          mobile ? "flex-1 wrap-anywhere" : "flex gap-2",
        )}
      >
        <span className="shrink-0">{label}</span>
        {state.host && (state.initial?.hosts.length ?? 0) > 1 && (
          <span
            className={mobile ? "block" : "min-w-0 max-w-48"}
            title={state.host.hostName}
          >
            <MiddleEllipsis
              text={state.host.hostName}
              className="block overflow-hidden whitespace-nowrap"
            />
          </span>
        )}
        {detail && (
          <span
            className={mobile ? "block text-2xs" : "truncate"}
            title={t(detail)}
          >
            {t(detail)}
          </span>
        )}
        {staleNote && (
          <span
            className={mobile ? "block text-2xs" : "truncate"}
            title={staleNote}
          >
            {staleNote}
          </span>
        )}
      </div>
      <ReconnectButton key={key} hostKey={key} label={t("Reconnect")} />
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
      className="status-bar relative flex h-5.5 min-w-0 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border bg-sidebar pr-0.5 pl-2 text-xs font-normal whitespace-nowrap text-muted-foreground lg:gap-3 [&_[data-slot=button]]:h-4.5 [&_[data-slot=button]]:px-1.5 [&_[data-slot=button]]:text-xs [&_[data-slot=button]]:font-normal [&_[data-slot=button]]:text-muted-foreground"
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
