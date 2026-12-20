import { useEffect, useRef, useState } from "react";
import type { HostInfo } from "@iori/protocol";
import { CircleAlert, KeyRound, Plug, Unplug } from "lucide-react";
import type { ShellStatus } from "../CliLauncher.tsx";
import { Button } from "../components/ui/button.tsx";
import { Spinner } from "../components/ui/spinner.tsx";
import {
  connection,
  type ConnectionState,
  type HostConnectionPhase,
  type HostConnectionReason,
} from "../connection.ts";
import { native } from "../native.ts";
import { hostReconnectPaused } from "../updates/host-lifecycle.ts";
import type { HistorySyncState } from "./types.ts";

export type HostDataNotice = {
  host: HostInfo;
  source: "folders" | "terminals" | "both";
  workspaceName?: string;
  message: string;
  detail?: string;
  phase?: HostConnectionPhase;
  loading?: boolean;
  delayed?: boolean;
  action?: { label: string; run: () => void | Promise<unknown> };
};

export type HostDataState = {
  hosts: HostInfo[];
  connectedHosts: string[];
  loadedHistoryHosts: string[];
  hasConfirmedFullHistory: Record<string, boolean>;
  dataNotices: HostDataNotice[];
  checking?: { hostKey: string; path: string };
};

export function connectionDetail(reason: HostConnectionReason | undefined) {
  if (reason === "offline") return "Offline";
  if (reason === "timeout") return "The connection to the Host timed out.";
}

// Keep one clock per Host as connection, cache and list responses arrive
// independently. Expanding a Host must not restart its clock.
function useProgressDelay(notices: HostDataNotice[], state: ConnectionState) {
  const previouslyConnected = useRef(new Set<string>());
  const timers = useRef(new Map<string, { delay: number; id: number }>());
  const [visible, setVisible] = useState(new Map<string, number>());
  const waiting = new Map<string, number>();
  for (const notice of notices) {
    const key = notice.host.publicKey;
    if (notice.loading) waiting.set(key, 400);
    if (notice.phase === "reconnecting" && previouslyConnected.current.has(key))
      waiting.set(key, 5000);
  }
  useEffect(() => {
    for (const key of state.connectedHosts)
      previouslyConnected.current.add(key);
    for (const key of previouslyConnected.current) {
      if (
        !state.hostConnectionPhase[key] ||
        state.hostConnectionPhase[key] === "revoked"
      )
        previouslyConnected.current.delete(key);
    }
    for (const [key, timer] of timers.current) {
      if (waiting.get(key) === timer.delay) continue;
      window.clearTimeout(timer.id);
      timers.current.delete(key);
      setVisible((current) => {
        if (!current.has(key)) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    }
    for (const [key, delay] of waiting) {
      if (timers.current.has(key)) continue;
      const id = window.setTimeout(() => {
        setVisible((current) => new Map(current).set(key, delay));
      }, delay);
      timers.current.set(key, { delay, id });
    }
  });
  useEffect(
    () => () => {
      for (const timer of timers.current.values())
        window.clearTimeout(timer.id);
      timers.current.clear();
    },
    [],
  );
  for (const notice of notices) {
    const key = notice.host.publicKey;
    // For the selected Host, the existing connection bar owns recovery
    // after a disconnect. First attempts have no disconnect timestamp.
    const inBar =
      notice.phase === "reconnecting" &&
      state.host?.publicKey === key &&
      state.disconnectedAt !== undefined;
    notice.delayed =
      inBar ||
      ((notice.loading || notice.phase === "reconnecting") &&
        waiting.get(key) !== undefined &&
        waiting.get(key) !== visible.get(key));
  }
}

export function useHostDataNotices({
  hosts,
  state,
  historySyncState,
  hasConfirmedFullHistory,
  hasPreviousList,
  onRetryHistory,
  terminalStatus,
  onRetryTerminals,
  onRegisterAgain,
  failedCheck,
}: {
  hosts: HostInfo[];
  state: ConnectionState;
  historySyncState: Record<string, HistorySyncState>;
  hasConfirmedFullHistory: Record<string, boolean>;
  hasPreviousList: (hostKey: string) => boolean;
  onRetryHistory: (hostKey: string) => void | Promise<void>;
  terminalStatus: Record<string, ShellStatus>;
  onRetryTerminals: (hostKey: string) => Promise<void>;
  onRegisterAgain: () => void;
  failedCheck?: { hostKey: string; name: string; retry: () => Promise<void> };
}) {
  const notices: HostDataNotice[] = [];
  for (const host of hosts) {
    const key = host.publicKey;
    const phase = state.hostConnectionPhase[key] ?? "connecting";
    const reason = state.hostConnectionReason[key];
    if (phase === "revoked") {
      notices.push({
        host,
        source: "both",
        phase,
        message: native.isProductWeb
          ? "This iori-web server’s registration with {host} was revoked."
          : "This device’s registration with {host} was revoked.",
        action: { label: "Register again", run: onRegisterAgain },
      });
      continue;
    }
    if (phase !== "connected") {
      notices.push({
        host,
        source: "both",
        phase,
        message:
          phase === "connecting"
            ? "Connecting"
            : phase === "reconnecting"
              ? "Reconnecting…"
              : "Disconnected",
        detail: connectionDetail(reason),
        loading: phase === "connecting",
        action:
          phase === "connecting" || hostReconnectPaused(key)
            ? undefined
            : {
                label: "Reconnect",
                run: () => connection.waitForHost(key),
              },
      });
      continue;
    }
    const sync = historySyncState[key];
    if (sync === "error") {
      notices.push({
        host,
        source: "folders",
        message: "Could not load workspaces.",
        detail: hasPreviousList(key) ? "Showing the previous list." : undefined,
        action: {
          label: "Retry",
          run: () => onRetryHistory(key),
        },
      });
    } else if (!hasConfirmedFullHistory[key]) {
      notices.push({
        host,
        source: "folders",
        message:
          sync === "cached" || sync === "reloading"
            ? "Reloading list"
            : "Loading workspaces",
        loading: true,
      });
    }
    if (terminalStatus[key] === "error") {
      notices.push({
        host,
        source: "terminals",
        message: "Could not load terminals.",
        action: { label: "Retry", run: () => onRetryTerminals(key) },
      });
    } else if (
      hasConfirmedFullHistory[key] &&
      terminalStatus[key] !== "loaded"
    ) {
      notices.push({
        host,
        source: "terminals",
        message: "Loading terminals",
        loading: true,
      });
    }
  }
  // A failed selection has its own retry. Reloading the list or reconnecting
  // must never replay the user's previous navigation.
  if (failedCheck) {
    const host = hosts.find(
      ({ publicKey }) => publicKey === failedCheck.hostKey,
    );
    if (
      host &&
      state.hostConnectionPhase[host.publicKey] !== "revoked" &&
      !hasConfirmedFullHistory[host.publicKey]
    )
      notices.push({
        host,
        source: "folders",
        workspaceName: failedCheck.name,
        message: "Failed",
        action: { label: "Retry", run: failedCheck.retry },
      });
  }
  useProgressDelay(notices, state);
  return notices;
}

function messageText(
  { host, message }: HostDataNotice,
  t: (key: string) => string,
) {
  return t(message).replace("{host}", () => host.hostName);
}

export function HostIndicator({
  notice,
  t,
}: {
  notice?: HostDataNotice;
  t: (key: string) => string;
}) {
  const disconnected = notice?.phase === "reconnecting" && notice.delayed;
  const label = !notice
    ? t("Connected")
    : disconnected
      ? t("Disconnected")
      : messageText(notice, t);
  const Icon =
    notice?.phase === "revoked"
      ? KeyRound
      : notice?.phase === "connecting"
        ? Plug
        : notice?.phase
          ? Unplug
          : notice?.loading
            ? Spinner
            : CircleAlert;
  return (
    <span
      className="nav-connected-mark inline-flex size-3.5 shrink-0 items-center justify-center"
      role="img"
      aria-label={label}
      aria-hidden={notice?.loading && notice.delayed}
      title={label}
      data-connected={notice?.source !== "both"}
    >
      {notice ? (
        !(notice.delayed && notice.loading) && (
          <Icon
            aria-hidden="true"
            className={
              notice.loading || disconnected
                ? "size-3.5"
                : "size-3.5 text-status-failed-text"
            }
          />
        )
      ) : (
        <span className="size-1.5 rounded-full bg-status-running" />
      )}
    </span>
  );
}

function Notice({
  notice,
  showName,
  t,
}: {
  notice: HostDataNotice;
  showName: boolean;
  t: (key: string) => string;
}) {
  const [pending, setPending] = useState(false);
  const { host, detail, action, loading } = notice;
  if (notice.delayed && !pending) return null;
  const failed = notice.phase === "revoked" || (!notice.phase && !loading);
  return (
    <div
      className="my-1 flex min-w-0 flex-wrap items-center gap-2 py-1 text-xs text-muted-foreground"
      role={failed ? "alert" : "status"}
    >
      {(loading || notice.phase === "reconnecting") && (
        <Spinner aria-hidden="true" className="size-3.5 shrink-0" />
      )}
      <span className="min-w-0 flex-[1_1_8rem] [overflow-wrap:anywhere]">
        <span className={failed ? "text-status-failed-text" : undefined}>
          {showName && notice.phase !== "revoked" && `${host.hostName} · `}
          {notice.workspaceName && `${notice.workspaceName} · `}
          {messageText(notice, t)}
        </span>
        {detail && <span className="block">{t(detail)}</span>}
      </span>
      {action && (
        <Button
          variant="outline"
          size="xs"
          pending={pending}
          className="shrink-0 mobile:min-h-[40px] pointer-coarse:min-h-[40px]"
          onClick={() => {
            setPending(true);
            void Promise.resolve(action.run()).finally(() => setPending(false));
          }}
        >
          {t(action.label)}
        </Button>
      )}
    </div>
  );
}

export function HostDataNotices({
  notices,
  showName = true,
  t,
}: {
  notices: HostDataNotice[];
  showName?: boolean;
  t: (key: string) => string;
}) {
  return notices.map((notice) => (
    <Notice
      key={`${notice.host.publicKey}:${notice.workspaceName ? "check" : notice.source}`}
      notice={notice}
      showName={showName}
      t={t}
    />
  ));
}
