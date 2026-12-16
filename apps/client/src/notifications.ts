import { createContext, useContext, useEffect, useRef, useState } from "react";
import type {
  HostInfo,
  TerminalListResult,
  CliNotificationTarget,
  FolderHistoryItem,
  ChildSummary,
} from "@iori/protocol";
import { native } from "./native.ts";
import { webNotifications } from "./web-push.ts";
import { connection } from "./connection.ts";
import { isClientWindowForeground } from "./window-presence.ts";
import { terminalDisplayed, useRepeatedOutput } from "./RepeatedOutput.tsx";
import {
  parseCliNotificationTarget,
  cliNotificationId,
  notificationPreview,
  createCliNotification,
} from "@iori/protocol";
import { isLiveChildUpdate, isPartialChildList } from "./teams/children.ts";

type DisplayedTarget = {
  hostKey: string;
  terminalId?: string;
  teamId?: string;
};
export const WebNotifications = createContext<{
  setTarget?: (target?: DisplayedTarget) => void;
  open: (action: () => void) => void;
}>({ open: (action) => action() });

export function useWebPresenceTarget({
  hostKey,
  terminalId,
  teamId,
}: DisplayedTarget) {
  const { setTarget } = useContext(WebNotifications);
  useEffect(() => {
    if (!setTarget || !hostKey || (!terminalId && !teamId)) return;
    setTarget({ hostKey, terminalId, teamId });
    return () => setTarget();
  }, [hostKey, terminalId, teamId, setTarget]);
}

export function useWebPresence(ready: boolean, settingsOpen: boolean) {
  const [target, setTarget] = useState<DisplayedTarget>();
  const displayed = settingsOpen ? undefined : target;
  useEffect(() => {
    if (!ready) return;
    let lastVisible: boolean | undefined;
    const send = (visible: boolean) => {
      if (lastVisible === visible) return;
      lastVisible = visible;
      void native
        .webPresence(visible ? { visible, ...displayed } : { visible })
        .catch(() => {});
    };
    const sync = () =>
      send(document.visibilityState === "visible" && document.hasFocus());
    const hide = () => send(false);
    const stop = native.onWebReconnected(() => {
      lastVisible = undefined;
      sync();
    });
    window.addEventListener("focus", sync);
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      void stop.then((unlisten) => unlisten());
      window.removeEventListener("focus", sync);
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [ready, displayed]);
  return ready ? setTarget : undefined;
}

export type NotificationPreferences = {
  notifyWaiting: boolean;
  notifyDone: boolean;
  notifyRepeatedOutput: boolean;
  backgroundConnection: boolean;
};

/** Observe hook states, never terminal text. Mark a displayed or disabled event
 * as handled too, so hiding a pane or enabling a switch cannot replay it. */
export function useCliNotifications(
  hosts: HostInfo[],
  lists: Record<string, TerminalListResult>,
  childrenByHost: Record<string, ChildSummary[]>,
  connectedHosts: string[],
  folders: { host: HostInfo; folder: FolderHistoryItem }[],
  preferences: NotificationPreferences | undefined,
  t: (key: string) => string,
  open: (target: CliNotificationTarget, signal?: AbortSignal) => Promise<void>,
) {
  const handled = useRef(new Map<string, string>());
  const firstChildren = useRef(new Set<string>());
  const seedingChildren = useRef(new Set<string>());
  const firstLists = useRef(new Set<string>());
  const [loaded, setLoaded] = useState(false);
  const [targets, setTargets] = useState<CliNotificationTarget[]>([]);
  // Only a cold launch has no screen to keep visible during the lookup.
  const [openingNotification, setOpeningNotification] = useState(
    webNotifications.pending,
  );
  const saveQueue = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    void native
      .loadView<unknown>("notification-seen")
      .then((saved) => {
        if (!active) return;
        if (saved && typeof saved === "object" && !Array.isArray(saved))
          for (const [key, value] of Object.entries(saved))
            if (typeof value === "string") handled.current.set(key, value);
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    const release = () => {
      if (!webNotifications.pending()) setOpeningNotification(false);
    };
    void native
      .onNotification((value) => {
        if (native.isProductWeb) {
          void webNotifications
            .open(value, async (target, signal) => {
              const actions = ["pointerdown", "keydown", "popstate"];
              const cancel = () => webNotifications.cancel();
              signal.addEventListener("abort", release, { once: true });
              for (const action of actions)
                window.addEventListener(action, cancel, {
                  capture: true,
                  signal,
                });
              try {
                await openRef.current(target, signal);
              } finally {
                for (const action of actions)
                  window.removeEventListener(action, cancel, true);
              }
            })
            .then(release);
          return;
        }
        const target = parseCliNotificationTarget(value);
        if (target) setTargets((current) => [...current, target]);
      })
      .then((listener) => {
        if (disposed) listener();
        else stop = listener;
        release();
      })
      .catch(() => {
        webNotifications.cancel();
        release();
      });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  useEffect(() => {
    if (!connection.getSnapshot().initial || !targets.length) return;
    const waiting: CliNotificationTarget[] = [];
    for (const target of targets) {
      if (!hosts.some((host) => host.publicKey === target.hostKey)) continue;
      if (!connectedHosts.includes(target.hostKey)) {
        waiting.push(target);
        continue;
      }
      void openRef.current(target).catch(() => {});
    }
    if (waiting.length !== targets.length) setTargets(waiting);
  }, [targets, hosts, connectedHosts]);
  useEffect(() => {
    if (!preferences || !loaded || !connection.getSnapshot().initial) return;
    let changed = false;
    const prefixes = hosts.map(
      (host) => JSON.stringify([host.publicKey]).slice(0, -1) + ",",
    );
    for (const key of handled.current.keys())
      if (!prefixes.some((prefix) => key.startsWith(prefix))) {
        handled.current.delete(key);
        changed = true;
      }
    for (const host of hosts) {
      if (!connectedHosts.includes(host.publicKey)) continue;
      const list = lists[host.publicKey];
      const children = childrenByHost[host.publicKey];
      if (!list) continue;
      const prefix = JSON.stringify([host.publicKey]).slice(0, -1) + ",";
      const seed =
        !firstLists.current.has(host.publicKey) &&
        ![...handled.current.keys()].some((key) => key.startsWith(prefix));
      firstLists.current.add(host.publicKey);
      const childPrefix =
        JSON.stringify([host.publicKey, "child"]).slice(0, -1) + ",";
      if (
        children !== undefined &&
        !firstChildren.current.has(host.publicKey)
      ) {
        firstChildren.current.add(host.publicKey);
        if (
          ![...handled.current.keys()].some((key) =>
            key.startsWith(childPrefix),
          )
        )
          seedingChildren.current.add(host.publicKey);
      }
      // The first list of each conversation may arrive separately; children
      // already there stay quiet until every conversation has reported.
      const childSeed = seedingChildren.current.has(host.publicKey);
      if (children !== undefined && !isPartialChildList(children))
        seedingChildren.current.delete(host.publicKey);
      const live = new Set([
        ...list.terminals.map((terminal) =>
          JSON.stringify([host.publicKey, terminal.id]),
        ),
        ...(children ?? []).map((child) =>
          JSON.stringify([host.publicKey, "child", child.id]),
        ),
      ]);
      for (const key of handled.current.keys())
        if (
          key.startsWith(prefix) &&
          !live.has(key) &&
          (children !== undefined || !key.startsWith(childPrefix))
        ) {
          handled.current.delete(key);
          changed = true;
        }
      for (const child of children ?? []) {
        if (!child.notified) continue;
        const key = JSON.stringify([host.publicKey, "child", child.id]);
        if (handled.current.has(key)) continue;
        handled.current.set(key, "candidate");
        changed = true;
        if (
          (childSeed && !isLiveChildUpdate(children!, child.id)) ||
          !preferences.notifyWaiting ||
          child.state !== "waiting" ||
          child.waiting !== "candidates"
        )
          continue;
        const clientState = connection.getSnapshot();
        if (
          clientState.initial?.mobile &&
          !clientState.foreground &&
          !preferences.backgroundConnection
        )
          continue;
        const displayed = [
          ...document.querySelectorAll<HTMLElement>(
            `.team-surface:not([hidden]) .team-save-header[data-iori-team-id]`,
          ),
        ].some(
          (element) =>
            element.dataset.ioriTeamId === child.teamId &&
            !!element.closest(`[data-iori-teams-host="${host.publicKey}"]`),
        );
        if (clientState.foreground && displayed && isClientWindowForeground())
          continue;
        const target = {
          hostKey: host.publicKey,
          terminalId: child.id,
          teamId: child.teamId,
        };
        void native
          .notificationPermission()
          .then((permission) => {
            if (
              permission !== "granted" ||
              !connection.getSnapshot().connectedHosts.includes(host.publicKey)
            )
              return;
            return native.notify({
              id: cliNotificationId(target),
              title: notificationPreview(
                `${child.role} · ${child.title} - ${t("No available candidate")}`,
              ),
              body: t("Set candidates in the team editor."),
              target,
            });
          })
          .catch(() => {});
      }
      for (const terminal of list.terminals) {
        const status = terminal.cliStatus;
        if (!terminal.cli || !status) continue;
        const key = JSON.stringify([host.publicKey, terminal.id]);
        const event = JSON.stringify([
          status.state,
          status.since,
          status.attention,
          ...(status.waitingSince === undefined ? [] : [status.waitingSince]),
        ]);
        const previous = handled.current.get(key);
        if (previous === event) continue;
        handled.current.set(key, event);
        changed = true;
        // A new approval/question inside one continuous wait must not alert
        // again. Keep the first OS notification; the UI still gets each event.
        // Record working/idle states too, so the next wait can alert again.
        const previousWaitingSince: unknown = previous?.startsWith(
          '["waiting",',
        )
          ? JSON.parse(previous)[3]
          : undefined;
        if (
          seed ||
          !["waiting", "done"].includes(status.state) ||
          (status.state === "waiting" &&
            previous?.startsWith('["waiting",') &&
            (status.waitingSince === undefined ||
              previousWaitingSince === status.waitingSince))
        )
          continue;
        if (
          status.state === "waiting"
            ? !preferences.notifyWaiting
            : !preferences.notifyDone
        )
          continue;
        const clientState = connection.getSnapshot();
        if (
          clientState.initial?.mobile &&
          !clientState.foreground &&
          !preferences.backgroundConnection
        )
          continue;
        if (terminalDisplayed(host.publicKey, terminal.id)) continue;
        const notification = createCliNotification(
          host.publicKey,
          terminal,
          folders
            .filter((entry) => entry.host.publicKey === host.publicKey)
            .map((entry) => entry.folder),
          t,
        )!;
        void native
          .notificationPermission()
          .then((permission) => {
            if (
              permission !== "granted" ||
              !connection.getSnapshot().connectedHosts.includes(host.publicKey)
            )
              return;
            return native.notify(notification);
          })
          .catch(() => {
            /* OS permission/settings are recovered in Notifications. */
          });
      }
    }
    if (changed) {
      const saved = Object.fromEntries(handled.current);
      saveQueue.current = saveQueue.current
        .catch(() => {})
        .then(() => native.saveView("notification-seen", saved));
      void saveQueue.current.catch(() => {});
    }
  }, [
    hosts,
    lists,
    childrenByHost,
    connectedHosts,
    folders,
    preferences,
    t,
    loaded,
  ]);
  const repeatedOutput = useRepeatedOutput(
    hosts,
    lists,
    connectedHosts,
    folders,
    preferences,
    t,
    (target) => void open(target).catch(() => {}),
  );
  return { repeatedOutput, openingNotification };
}
