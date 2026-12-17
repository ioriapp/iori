import { useState } from "react";
import type { HostInfo } from "@iori/protocol";
import type { ShellStatus } from "../CliLauncher.tsx";
import { Button } from "../components/ui/button.tsx";

export type HostDataNotice = {
  host: HostInfo;
  source: "folders" | "terminals" | "both";
  message: string;
  retry?: () => Promise<void>;
};

export type HostDataState = {
  hosts: HostInfo[];
  connectedHosts: string[];
  loadedHistoryHosts: string[];
  historyError: Record<string, string>;
  onRetryHistory: (hostKey: string) => void | Promise<void>;
  terminalStatus?: Record<string, ShellStatus>;
  onRetryTerminals?: (hostKey: string) => Promise<void>;
};

export function hostDataNotices({
  hosts,
  connectedHosts,
  loadedHistoryHosts,
  historyError,
  onRetryHistory,
  terminalStatus,
  onRetryTerminals,
}: HostDataState) {
  const notices: HostDataNotice[] = [];
  for (const host of hosts) {
    const key = host.publicKey;
    if (!connectedHosts.includes(key)) {
      notices.push({ host, source: "both", message: "Disconnected" });
      continue;
    }
    const foldersLoading =
      !historyError[key] && !loadedHistoryHosts.includes(key);
    const terminalsLoading =
      terminalStatus &&
      (!terminalStatus[key] || terminalStatus[key] === "loading");
    if (foldersLoading || terminalsLoading) {
      notices.push({
        host,
        source:
          foldersLoading && terminalsLoading
            ? "both"
            : foldersLoading
              ? "folders"
              : "terminals",
        message: "Loading",
      });
    }
    if (historyError[key])
      notices.push({
        host,
        source: "folders",
        message: historyError[key],
        retry: async () => onRetryHistory(key),
      });
    if (terminalStatus?.[key] === "error" && onRetryTerminals)
      notices.push({
        host,
        source: "terminals",
        message: "Could not load terminals.",
        retry: () => onRetryTerminals(key),
      });
  }
  return notices;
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
  const { host, message, retry } = notice;
  return (
    <div
      className="my-1 flex min-w-0 items-center justify-between gap-2 py-1 text-xs text-muted-foreground"
      role={retry ? "alert" : "status"}
    >
      <span
        className={
          retry
            ? "text-status-failed-text [overflow-wrap:anywhere]"
            : "[overflow-wrap:anywhere]"
        }
      >
        {showName && `${host.hostName} · `}
        {t(message)}
      </span>
      {retry && (
        <Button
          variant="outline"
          size="xs"
          pending={pending}
          className="[@media(pointer:coarse)]:min-h-10"
          onClick={() => {
            setPending(true);
            void retry().finally(() => setPending(false));
          }}
        >
          {t("Retry")}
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
      key={`${notice.host.publicKey}:${notice.source}`}
      notice={notice}
      showName={showName}
      t={t}
    />
  ));
}
