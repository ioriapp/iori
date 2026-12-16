import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AlertTriangle } from "lucide-react";
import { cn } from "cn";
import {
  cliRepeatedOutputNotificationId,
  createCliNotification,
  type CliNotificationTarget,
  type FolderHistoryItem,
  type HostInfo,
  type TerminalListResult,
} from "@iori/protocol";
import { native } from "./native.ts";
import { notices } from "./notices.ts";
import { isClientWindowForeground } from "./window-presence.ts";
import { connection } from "./connection.ts";
import { webPush } from "./web-push.ts";
import type { NotificationPreferences } from "./notifications.ts";

type Repetition = {
  since: number;
  target: CliNotificationTarget;
  acknowledge?: () => void;
};
const empty: ReadonlyMap<string, Repetition> = new Map();
export const RepeatedOutputContext = createContext(empty);

const keyOf = (host: string, id: string) => JSON.stringify([host, id]);

export function RepeatedOutputLabel({
  host,
  terminalId,
  t,
  className,
  showOrchestrator,
}: {
  host: string;
  terminalId?: string;
  t: (key: string) => string;
  className?: string;
  showOrchestrator?: boolean;
}) {
  const repetitions = useContext(RepeatedOutputContext);
  const item = terminalId
    ? repetitions.get(keyOf(host, terminalId))
    : undefined;
  if (!item) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-2xs leading-normal font-normal",
        item.acknowledge ? "text-status-waiting-text" : "text-muted-foreground",
        className,
      )}
      data-iori-state="repeated-output"
    >
      {showOrchestrator && (
        <span className="mr-1 text-muted-foreground">
          {t("Orchestrator")} · {t("Running")}
        </span>
      )}
      <span
        role="img"
        aria-label={t("Repeated output")}
        className="inline-flex items-center gap-1"
      >
        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
        {t("Repeated output")}
      </span>
    </span>
  );
}

export function useSeeRepeatedOutput(
  host: string,
  terminalId: string,
  visible: boolean,
) {
  const acknowledge = useContext(RepeatedOutputContext).get(
    keyOf(host, terminalId),
  )?.acknowledge;
  useEffect(() => {
    if (visible) acknowledge?.();
  }, [acknowledge, visible]);
}

export function terminalDisplayed(hostKey: string, terminalId: string) {
  return (
    isClientWindowForeground() &&
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-iori-view="terminal"][data-iori-displayed="true"]',
      ),
    ].some(
      (pane) =>
        pane.dataset.ioriTerminalId === terminalId &&
        pane.dataset.ioriHostKey === hostKey,
    )
  );
}

function dismiss({ target }: Repetition) {
  notices.dismiss("repeat:" + keyOf(target.hostKey, target.terminalId));
  void native
    .clearRepeatedOutput(
      target.hostKey,
      cliRepeatedOutputNotificationId(target),
    )
    .catch(() => {});
}

// Acknowledgement is local to the device and independent of Attention and completion.
export function useRepeatedOutput(
  hosts: HostInfo[],
  lists: Record<string, TerminalListResult>,
  connectedHosts: string[],
  folders: { host: HostInfo; folder: FolderHistoryItem }[],
  preferences: NotificationPreferences | undefined,
  t: (key: string) => string,
  open: (target: CliNotificationTarget) => void,
) {
  const current = useRef(new Map<string, Repetition>());
  const initialized = useRef(new Set<string>());
  const [repetitions, setRepetitions] = useState(current.current);
  const openRef = useRef(open);
  openRef.current = open;
  const webEnabled = useSyncExternalStore(
    webPush.subscribe,
    webPush.notifyRepeatedOutput,
  );
  const enabled = native.isProductWeb
    ? webEnabled
    : preferences?.notifyRepeatedOutput;
  useEffect(() => {
    if (enabled === undefined) return;
    const next = new Map<string, Repetition>();
    for (const host of hosts) {
      const hostKey = host.publicKey;
      const list = lists[hostKey];
      if (!list) continue;
      const initial = !initialized.current.has(hostKey);
      initialized.current.add(hostKey);
      for (const terminal of list.terminals) {
        const status = terminal.cliStatus;
        if (
          !terminal.cli ||
          status?.state !== "active" ||
          status.repeatingSince === undefined
        )
          continue;
        const key = keyOf(hostKey, terminal.id);
        const previous = current.current.get(key);
        if (
          previous?.since === status.repeatingSince &&
          (enabled || !previous.acknowledge)
        ) {
          next.set(key, previous);
          continue;
        }
        if (previous) dismiss(previous);
        const target = { hostKey, terminalId: terminal.id };
        const item: Repetition = { target, since: status.repeatingSince };
        next.set(key, item);
        // Keep a disabled or already seen episode quiet if the switch is
        // toggled while another device keeps the Host monitoring this CLI.
        if (!enabled || terminalDisplayed(hostKey, terminal.id)) continue;
        const acknowledge = () => {
          if (current.current.get(key) !== item) return;
          dismiss(item);
          current.current = new Map(current.current).set(key, {
            ...item,
            acknowledge: undefined,
          });
          setRepetitions(current.current);
        };
        item.acknowledge = acknowledge;
        if (initial || !connectedHosts.includes(hostKey)) continue;
        const notification = createCliNotification(
          hostKey,
          terminal,
          folders
            .filter((entry) => entry.host.publicKey === hostKey)
            .map((entry) => entry.folder),
          t,
        )!;
        if (isClientWindowForeground()) {
          notices.show({
            key: "repeat:" + key,
            title: notification.title,
            text: notification.body,
            persistent: true,
            action: {
              label: t("Open conversation"),
              run: () => openRef.current(target),
            },
            onClose: acknowledge,
          });
        } else if (!native.isProductWeb) {
          void native
            .notificationPermission()
            .then((permission) => {
              if (
                permission === "granted" &&
                current.current.get(key) === item &&
                connection.getSnapshot().connectedHosts.includes(hostKey)
              )
                return native.notify({ ...notification, repeatedOutput: true });
            })
            .catch(() => {});
        }
      }
    }
    for (const [key, item] of current.current)
      if (!next.has(key)) dismiss(item);
    if (
      current.current.size !== next.size ||
      [...next].some(([key, item]) => item !== current.current.get(key))
    ) {
      current.current = next;
      setRepetitions(next);
    }
  }, [enabled, hosts, lists, connectedHosts, folders, t]);
  return enabled ? repetitions : empty;
}
