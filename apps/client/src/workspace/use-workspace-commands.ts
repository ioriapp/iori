import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceCommand } from "@iori/protocol";
import { connection } from "../connection.ts";
import { hostPathKey } from "../host-path.ts";

export type CommandsStatus = "loading" | "loaded" | "error";

const EMPTY_COMMANDS: WorkspaceCommand[] = [];
const commandKey = (hostKey: string, path: string) =>
  JSON.stringify([hostKey, hostPathKey(path)]);

export function useWorkspaceCommands(
  hostKey: string,
  workspacePath: string | undefined,
  connected: boolean,
) {
  const [cache, setCache] = useState(
    () => new Map<string, { hostKey: string; commands: WorkspaceCommand[] }>(),
  );
  const [failedKey, setFailedKey] = useState<string>();
  const revisionRef = useRef(0);
  const scopeKey =
    hostKey && workspacePath ? commandKey(hostKey, workspacePath) : "";

  const reload = useCallback(async () => {
    if (!scopeKey || !workspacePath) return;
    const revision = ++revisionRef.current;
    const response = await connection
      .requestHost(hostKey, "workspace.commands.get", { path: workspacePath })
      .catch(() => undefined);
    if (revision !== revisionRef.current) return;
    if (!response?.ok) {
      setFailedKey(scopeKey);
      return;
    }
    setCache((current) =>
      new Map(current).set(scopeKey, {
        hostKey,
        commands: response.result.commands,
      }),
    );
    setFailedKey(undefined);
  }, [hostKey, workspacePath, scopeKey]);

  useEffect(() => {
    setFailedKey(undefined);
    if (!connected) return;
    void reload();
    return () => {
      revisionRef.current++;
    };
  }, [connected, reload]);

  useEffect(() => {
    const unsubscribe = connection.subscribeHostEvents(
      (eventHostKey, event) => {
        if (event.type !== "workspace.commands.changed") return;
        const key = commandKey(eventHostKey, event.workspacePath);
        if (key === scopeKey) {
          revisionRef.current++;
          setFailedKey(undefined);
        }
        // Keep previously visited workspaces current while another is selected.
        setCache((current) =>
          key === scopeKey || current.has(key)
            ? new Map(current).set(key, {
                hostKey: eventHostKey,
                commands: event.settings.commands,
              })
            : current,
        );
      },
    );
    return () => {
      unsubscribe();
    };
  }, [scopeKey]);

  useEffect(() => {
    let previous = connection.getSnapshot();
    return connection.subscribe(() => {
      const state = connection.getSnapshot();
      if (
        previous.initial?.hosts === state.initial?.hosts &&
        previous.hostConnectionPhase === state.hostConnectionPhase
      )
        return;
      previous = state;
      const registered = new Set(
        state.initial?.hosts
          .map((host) => host.publicKey)
          .filter((key) => !connection.isRevoked(key)),
      );
      setCache((current) => {
        let next = current;
        for (const [key, entry] of current) {
          if (registered.has(entry.hostKey)) continue;
          if (next === current) next = new Map(current);
          next.delete(key);
        }
        return next;
      });
    });
  }, []);

  const cached = cache.get(scopeKey);
  const status: CommandsStatus =
    failedKey === scopeKey
      ? "error"
      : !scopeKey || cached
        ? "loaded"
        : "loading";
  return { commands: cached?.commands ?? EMPTY_COMMANDS, status, reload };
}
