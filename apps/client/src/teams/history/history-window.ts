import { useEffect, useEffectEvent, useRef, useState } from "react";
import { native } from "../../native.ts";
import { connection } from "../../connection.ts";
import { randomUuid } from "../../random-uuid.ts";
import { translator } from "../../i18n.ts";
import { notices } from "../../notices.ts";
import type { FilesAppearance } from "../../files-appearance.ts";
import type { CliSummary } from "@iori/protocol";
import type { Target } from "./history-state.ts";
import type { AgentStateKey } from "../board/board-state.tsx";
import type { taskStatus } from "./TaskHistoryStatus.tsx";

export const historyLabel = "popout-task-history";
type LiveStatus = AgentStateKey | "Rejected";
/** Delegations of the same Plan task that one Task history can switch between. */
export type Delegation = {
  taskId: string;
  childId?: string;
  parentTerminalId?: string;
  title?: string;
  label: string;
  cli?: CliSummary;
  status: ReturnType<typeof taskStatus> | LiveStatus;
};
export type DelegationTarget = Target & {
  plan?: number;
  liveStatus?: LiveStatus;
  delegations?: readonly Delegation[];
};
export type HistoryWindow = DelegationTarget &
  FilesAppearance & { id: string; connectionId?: string };
export type HistoryAction = "child" | "parent" | "return";

/** Keep the shown delegation here so that the dialog stays mounted on a switch. */
export function useDelegation(
  initial: DelegationTarget,
  onChange?: (taskId: string) => void,
) {
  const [target, setTarget] = useState(() => ({
    taskId: initial.taskId,
    childId: initial.childId,
    parentTerminalId: initial.parentTerminalId,
    title: initial.title,
  }));
  function selectDelegation(taskId: string) {
    const next = initial.delegations?.find((item) => item.taskId === taskId);
    if (!next || taskId === target.taskId) return;
    setTarget({
      taskId,
      childId: next.childId,
      parentTerminalId: next.parentTerminalId,
      title: next.title ?? initial.title,
    });
    onChange?.(taskId);
  }
  return { target, selectDelegation };
}

function setAttached(id: string, attached: boolean) {
  void native
    .popoutEmit(
      historyLabel,
      "native://main-to-popout",
      JSON.stringify({ kind: "history-attached", id, attached }),
    )
    .catch(() => {});
}
export function useHistoryWindow(
  target: DelegationTarget & {
    detached?: boolean;
    onClose: () => void;
    onSelectDelegation: (taskId: string) => void;
  },
  actions: { key: HistoryAction; run: () => void }[],
) {
  const [fullScreen, setFullScreen] = useState(false);
  const [popped, setPopped] = useState(false);
  const session = useRef<string | undefined>(undefined);
  const enteredFullScreen = useRef(false);
  const handle = useEffectEvent((raw: string) => {
    const id = session.current;
    if (!id) return;
    const message = JSON.parse(raw);
    if (message?.kind === "history-ready") {
      if (message.id === id) setAttached(id, true);
      else {
        session.current = undefined;
        target.onClose();
      }
      return;
    }
    if (message?.id !== id) return;
    if (message.kind === "history-delegation") {
      target.onSelectDelegation(message.taskId);
      return;
    }
    if (message.kind === "focus-main") {
      session.current = undefined;
      setPopped(false);
    } else if (message.kind === "open-terminal") {
      const action = actions.find((item) => item.key === message.action);
      if (!action) return;
      session.current = undefined;
      action.run();
    } else return;
    void native.popoutClose(historyLabel);
  });
  const closed = useEffectEvent((label: string) => {
    if (label === historyLabel && session.current) {
      session.current = undefined;
      target.onClose();
    }
  });
  useEffect(() => {
    if (target.detached || native.isWebRuntime) return;
    const stops = [
      native.onPopoutEvent("native://popout-to-main", (raw) => handle(raw)),
      native.onPopoutClosed((label) => closed(label)),
    ];
    return () => {
      if (session.current) setAttached(session.current, false);
      for (const stop of stops) void stop.then((fn) => fn());
    };
  }, [target.detached]);
  useEffect(() => {
    if (!fullScreen) return;
    const change = () => {
      if (!document.fullscreenElement) setFullScreen(false);
    };
    document.addEventListener("fullscreenchange", change);
    return () => {
      document.removeEventListener("fullscreenchange", change);
      if (
        enteredFullScreen.current &&
        document.fullscreenElement === document.documentElement
      )
        void document.exitFullscreen();
    };
  }, [fullScreen]);
  function openWindow() {
    if (native.isWebRuntime || connection.getSnapshot().initial?.mobile) {
      setFullScreen(true);
      enteredFullScreen.current = !document.fullscreenElement;
      if (enteredFullScreen.current)
        void document.documentElement.requestFullscreen?.().catch(() => {});
      return;
    }
    const {
      host,
      taskId,
      childId,
      parentTerminalId,
      title,
      plan,
      liveStatus,
      language,
      delegations,
    } = target;
    const t = translator(language);
    const root = document.documentElement;
    const id = randomUuid();
    session.current = id;
    const payload: HistoryWindow = {
      host,
      taskId,
      childId,
      parentTerminalId,
      title,
      plan,
      liveStatus,
      language,
      delegations,
      id,
      connectionId: connection.connectionIdOf(host),
      locale: language,
      theme: root.classList.contains("dark") ? "dark" : "light",
      uiFontSize: parseFloat(getComputedStyle(root).fontSize),
      density:
        root.dataset.ioriDensity === "compact"
          ? "compact"
          : root.dataset.ioriDensity === "comfortable"
            ? "comfortable"
            : "standard",
    };
    void native
      .popoutOpen(
        historyLabel,
        t("Task history") + " — iori",
        JSON.stringify(payload),
      )
      .then(() => {
        if (session.current === id) setPopped(true);
      })
      .catch(() => {
        session.current = undefined;
        notices.show({
          key: historyLabel,
          text: t("Could not load what this window should show."),
        });
      });
  }
  return {
    openWindow,
    popped,
    fullScreen,
    restoreWindow: () => setFullScreen(false),
  };
}
