import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BrowserPreviewAgentPermission,
  BrowserPreviewSource,
  BrowserPreviewStatus,
  RequestParamsByMethod,
  ResultByMethod,
} from "@iori/protocol";
import { connection } from "../connection.ts";

type PreviewMethod = Extract<keyof ResultByMethod, `browserPreview.${string}`>;
type Method = {
  [M in PreviewMethod]: ResultByMethod[M] extends
    BrowserPreviewStatus | { status: BrowserPreviewStatus }
    ? M
    : never;
}[PreviewMethod];
type Snapshot = {
  hostKey?: string;
  status?: BrowserPreviewStatus;
  pending?: Method;
  error?: string;
};
export type BrowserPreviewController = ReturnType<
  typeof useBrowserPreviewStatus
>;

export function useBrowserPreviewStatus(
  hostKey: string | undefined,
  hostConnected: boolean,
) {
  const connected = !!hostKey && hostConnected;
  const [snapshot, setSnapshot] = useState<Snapshot>({});
  const { status, pending, error } =
    snapshot.hostKey === hostKey ? snapshot : {};
  const sequence = useRef(0);

  const request = useCallback(
    async <M extends Method>(method: M, params: RequestParamsByMethod[M]) => {
      if (!hostKey || !hostConnected) return false;
      const id = ++sequence.current;
      setSnapshot((previous) => ({
        hostKey,
        status: previous.hostKey === hostKey ? previous.status : undefined,
        pending: method,
      }));
      const response = await connection
        .requestHost(hostKey, method, params)
        .catch(() => undefined);
      if (id !== sequence.current) return !!response?.ok;
      if (!response?.ok) {
        setSnapshot((previous) => ({
          ...previous,
          pending: undefined,
          error: response?.error.code ?? "",
        }));
        return false;
      }
      const result = response.result;
      setSnapshot({
        hostKey,
        status: "status" in result ? result.status : result,
      });
      return true;
    },
    [hostKey, hostConnected],
  );

  const refresh = useCallback(
    () => request("browserPreview.status", {}),
    [request],
  );
  useEffect(() => {
    if (!hostKey || !hostConnected) return;
    const unsubscribe = connection.subscribeHostEvents((key, event) => {
      if (key !== hostKey || event.type !== "browserPreview.changed") return;
      // 取得開始後に届いた進捗を古い応答で巻き戻さない。
      sequence.current++;
      setSnapshot({ hostKey, status: event.status });
    });
    void refresh();
    return () => {
      sequence.current++;
      unsubscribe();
    };
  }, [hostKey, hostConnected, refresh]);

  const probePorts = useCallback(
    async (worktreePath: string) => {
      if (!hostKey || !hostConnected) return;
      const response = await connection
        .requestHost(hostKey, "browserPreview.probePorts", { worktreePath })
        .catch(() => undefined);
      if (response?.ok) return response.result;
    },
    [hostKey, hostConnected],
  );

  return {
    hostKey,
    connected,
    status,
    loading: connected && !status && error === undefined,
    error: connected ? error : undefined,
    pending: connected ? pending : undefined,
    refresh,
    probePorts,
    install: (source: BrowserPreviewSource, browserPath?: string) =>
      request("browserPreview.install", { source, browserPath }),
    cancelInstall: () => request("browserPreview.cancelInstall", {}),
    uninstall: (force = false) =>
      request("browserPreview.uninstall", { force }),
    recheck: () => request("browserPreview.recheck", {}),
    setDefaultAgentPermission: (permission: BrowserPreviewAgentPermission) =>
      request("browserPreview.setDefaultAgentPermission", { permission }),
    setAllowNoSandbox: (allow: boolean) =>
      request("browserPreview.setAllowNoSandbox", { allow }),
    clearData: (worktreePath?: string) =>
      request("browserPreview.clearData", { worktreePath }),
  };
}
