import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ChildSummary } from "@iori/protocol";
import { connection } from "../connection.ts";
import { TaskHistoryDialog } from "./history/TaskHistoryDialog.tsx";
import {
  shouldRefreshTaskHistory,
  type HistoryRequest,
} from "./history/history-state.ts";
import {
  useDelegation,
  type DelegationTarget,
} from "./history/history-window.ts";

export type OpenTeamTerminal = (
  id: string,
  childScreen?: { archived?: boolean; child?: ChildSummary },
) => void;
export type HistoryProps = DelegationTarget & {
  onDelegationChange?: (taskId: string) => void;
  trigger?: HTMLElement;
  onRestoreFocus?: () => boolean;
  onClose: () => void;
  onOpenTerminal: OpenTeamTerminal;
};
export function TaskHistory(props: HistoryProps) {
  const { host } = props;
  const { target, selectDelegation } = useDelegation(
    props,
    props.onDelegationChange,
  );
  const { taskId } = target;
  const request = useMemo<HistoryRequest>(
    () => (method, params, signal) =>
      connection.requestHost(host, method, params, undefined, signal),
    [host],
  );
  const connected = useSyncExternalStore(connection.subscribe, () =>
    connection.getSnapshot().connectedHosts.includes(host),
  );
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const stop = connection.subscribeHostEvents((key, event) => {
      if (key === host && shouldRefreshTaskHistory(event, taskId))
        setRevision((value) => value + 1);
    });
    return () => {
      stop();
    };
  }, [host, taskId]);
  return (
    <TaskHistoryDialog
      key={host}
      {...props}
      {...target}
      onSelectDelegation={selectDelegation}
      request={request}
      connected={connected}
      revision={revision}
    />
  );
}
