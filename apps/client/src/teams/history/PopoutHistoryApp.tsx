import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { eventSchema, parseResponse } from "@iori/protocol";
import { native } from "../../native.ts";
import { WindowChrome } from "../../WindowChrome.tsx";
import {
  PopoutConnection,
  useAppearance,
  missingHostMessage,
} from "../../PopoutFilesApp.tsx";
import { randomUuid } from "../../random-uuid.ts";
import { translator } from "../../i18n.ts";
import { AsyncState } from "../../components/AsyncState.tsx";
import { NoticeStack } from "../../components/flow/Toast.tsx";
import { TaskHistoryDialog } from "./TaskHistoryDialog.tsx";
import {
  historyLabel,
  useDelegation,
  type HistoryWindow,
} from "./history-window.ts";
import {
  shouldRefreshTaskHistory,
  type HistoryRequest,
} from "./history-state.ts";

export function PopoutHistoryApp() {
  const [payload, setPayload] = useState<HistoryWindow>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const locale = payload?.language ?? navigator.language;
  useAppearance(payload ?? { theme: "system", locale, uiFontSize: 16 });
  const t = translator(locale);
  useEffect(() => {
    let disposed = false;
    let received = false;
    function show(raw: string | null) {
      if (disposed) return;
      try {
        const next = raw && JSON.parse(raw);
        if (!next?.host || !next.taskId || !next.id) throw new Error();
        setPayload(next);
        setError(undefined);
      } catch {
        setError("Could not load what this window should show.");
      }
    }
    const stop = native.onPopoutEvent("native://popout-payload", (raw) => {
      received = true;
      show(raw);
    });
    void stop
      .then(() => native.popoutGetPayload(historyLabel))
      .then((raw) => {
        if (!received) show(raw);
      })
      .catch(() => show(null));
    return () => {
      disposed = true;
      void stop.then((fn) => fn());
    };
  }, [retry]);
  return (
    <>
      <WindowChrome t={t} />
      <AsyncState
        mode={error ? "error" : payload ? "ready" : "loading"}
        t={t}
        errorTitle={t(error ?? "Could not load.")}
        emptyTitle=""
        onRetry={() => setRetry((n) => n + 1)}
      >
        {payload && <HistoryWindowView key={payload.id} payload={payload} />}
      </AsyncState>
      <NoticeStack t={t} />
    </>
  );
}

function HistoryWindowView({ payload }: { payload: HistoryWindow }) {
  const [connections] = useState(() => new PopoutConnection());
  const { host } = payload;
  // The main window opens Terminals for this window, so it follows the switch.
  const { target, selectDelegation } = useDelegation(payload, (taskId) => {
    void native
      .popoutEmit(
        "main",
        "native://popout-to-main",
        JSON.stringify({ kind: "history-delegation", id: payload.id, taskId }),
      )
      .catch(() => setAttached(false));
  });
  const { taskId } = target;
  const [attached, setAttached] = useState(false);
  useEffect(() => {
    let disposed = false;
    const stop = native.onPopoutEvent("native://main-to-popout", (raw) => {
      const message = JSON.parse(raw);
      if (
        !disposed &&
        message?.kind === "history-attached" &&
        message.id === payload.id
      )
        setAttached(message.attached === true);
    });
    void stop
      .then(() => {
        if (!disposed)
          return native.popoutEmit(
            "main",
            "native://popout-to-main",
            JSON.stringify({ kind: "history-ready", id: payload.id }),
          );
      })
      .catch(() => setAttached(false));
    return () => {
      disposed = true;
      void stop.then((fn) => fn());
    };
  }, [payload.id]);
  const state = useSyncExternalStore(
    connections.subscribe,
    connections.getSnapshot,
  );
  const connectionId = connections.connectionIdOf(host);
  const [revision, setRevision] = useState(0);
  const [failure, setFailure] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let disposed = false;
    const stop = connections.start();
    setFailure(undefined);
    void Promise.all([
      native.initial(),
      native.loadView<string[]>("forgotten-hosts"),
    ])
      .then(([initial, forgotten]) => {
        if (disposed) return;
        const item = initial.hosts.find((h) => h.publicKey === host);
        if (!item || forgotten?.includes(host)) {
          setFailure(missingHostMessage);
          return;
        }
        connections.attach(item, payload.connectionId);
        setReady(true);
      })
      .catch(() => {
        if (!disposed) setFailure("Could not load.");
      });
    return () => {
      disposed = true;
      stop();
    };
  }, [connections, host, payload.connectionId, retry]);
  const request = useMemo<HistoryRequest>(
    () => async (method, params, signal) => {
      const id = connections.connectionIdOf(host);
      if (!id) return;
      const operationId = randomUuid();
      const cancel = () =>
        void native.cancelStream(operationId).catch(() => {});
      signal?.throwIfAborted();
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        const raw = await native.request(
          id,
          JSON.stringify({ kind: "request", operationId, method, params }),
          operationId,
        );
        signal?.throwIfAborted();
        if (id !== connections.connectionIdOf(host)) return;
        return parseResponse(method, JSON.parse(raw));
      } finally {
        signal?.removeEventListener("abort", cancel);
      }
    },
    [connections, host],
  );
  useEffect(() => {
    if (!connectionId) return;
    let disposed = false;
    const id = randomUuid();
    const stop = native.onStream((frame) => {
      if (
        disposed ||
        frame.connectionId !== connectionId ||
        frame.subscriptionId !== id
      )
        return;
      const event = eventSchema.parse(JSON.parse(frame.json));
      if (shouldRefreshTaskHistory(event, taskId)) setRevision((n) => n + 1);
    });
    void stop
      .then(() => {
        if (!disposed)
          return native.subscribe(
            connectionId,
            JSON.stringify({
              kind: "subscribe",
              operationId: id,
              method: "events",
              params: {},
            }),
            id,
          );
      })
      .catch(() => {
        if (!disposed) setFailure("Could not load.");
      });
    return () => {
      disposed = true;
      void stop.then((fn) => fn());
      void native.cancelStream(id).catch(() => {});
    };
  }, [connectionId, taskId, retry]);
  const t = translator(payload.language);
  const error = failure ?? state.error;
  function close() {
    void native.popoutClose(historyLabel);
  }
  return (
    <AsyncState
      mode={error ? "error" : ready ? "ready" : "loading"}
      t={t}
      errorTitle={t(error ?? "Could not load.")}
      emptyTitle=""
      onRetry={() => setRetry((n) => n + 1)}
    >
      <TaskHistoryDialog
        {...payload}
        {...target}
        onSelectDelegation={selectDelegation}
        detached
        request={request}
        revision={revision}
        connected={!!connectionId}
        onClose={close}
        onOpenTerminal={() => {}}
        attached={attached}
        forwardAction={(action) => {
          void native
            .popoutEmit(
              "main",
              "native://popout-to-main",
              JSON.stringify({
                kind: action === "return" ? "focus-main" : "open-terminal",
                id: payload.id,
                action,
              }),
            )
            .catch(() => setAttached(false));
        }}
      />
    </AsyncState>
  );
}
