import { useEffect, useState } from "react";
import { cn } from "cn";
import type { CliStatus, TerminalRunCommand } from "@iori/protocol";
import { StatusDot } from "./components/StatusDot.tsx";
import { elapsedTime } from "./teams/board-i18n.ts";

import {
  cliSessionStatus,
  commandStatus,
  isStalledCliStatus,
  statusPresentation,
  type SessionStatus,
} from "./terminal/session-status.ts";
export { isStalledCliStatus };

export function useTick(active: boolean, key?: unknown) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, key]);
  return now;
}

export function stalledDescription(
  status: CliStatus | undefined,
  t: (key: string) => string,
  now: number,
) {
  if (!isStalledCliStatus(status)) return undefined;
  return `${t("Not responding")} · ${elapsedTime(now - status.stalledSince)}`;
}

export function withStalledDescription(
  label: string,
  status: CliStatus | undefined,
  t: (key: string) => string,
  now: number,
) {
  const stalled = stalledDescription(status, t, now);
  return stalled ? `${label} · ${stalled}` : label;
}

export function CliStateDot({
  status,
  t,
}: {
  status?: CliStatus;
  t: (key: string) => string;
}) {
  return status ? (
    <SessionStateDot status={cliSessionStatus(status)} t={t} />
  ) : null;
}
export function SessionStateDot({
  status,
  t,
}: {
  status: SessionStatus;
  t: (key: string) => string;
}) {
  const { dot, wordKey } = statusPresentation[status];
  return (
    <StatusDot state={dot} animated={status === "running"} label={t(wordKey)} />
  );
}

export function RunCommandStateDot({
  runCommand,
  t,
}: {
  runCommand?: TerminalRunCommand;
  t: (key: string) => string;
}) {
  return runCommand ? (
    <SessionStateDot status={commandStatus(runCommand)} t={t} />
  ) : null;
}

export function CliElapsed({
  status,
  className,
}: {
  status?: CliStatus;
  className?: string;
}) {
  const now = useTick(Boolean(status), status?.since);
  if (!status) return null;
  return (
    <time
      className={cn(
        "cli-elapsed shrink-0 self-center text-xs tabular-nums text-muted-foreground",
        className,
      )}
      title={new Date(status.since).toLocaleString(
        document.documentElement.lang,
      )}
    >
      {elapsedTime(now - status.since)}
    </time>
  );
}
