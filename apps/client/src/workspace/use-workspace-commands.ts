import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceCommand } from "@iori/protocol";
import { connection } from "../connection.ts";
import { samePath } from "../host-path.ts";

export type CommandsStatus = "loading" | "loaded" | "error";

const EMPTY_COMMANDS: WorkspaceCommand[] = [];

export function useWorkspaceCommands(
  hostKey: string,
  workspacePath: string | undefined,
  connected: boolean,
) {
  const [state, setState] = useState<{
    key: string;
    commands: WorkspaceCommand[];
    status: CommandsStatus;
  }>({ key: "", commands: [], status: "loading" });
  const revisionRef = useRef(0);
  const scopeKey =
    hostKey && workspacePath ? `${hostKey}:${workspacePath}` : "";

  const reload = useCallback(async () => {
    if (!hostKey || !workspacePath) return;
    const targetKey = `${hostKey}:${workspacePath}`;
    const revision = ++revisionRef.current;
    try {
      const response = await connection.requestHost(
        hostKey,
        "workspace.commands.get",
        { path: workspacePath },
      );
      if (revision !== revisionRef.current) return;
      if (!response?.ok) {
        setState((current) => ({
          key: targetKey,
          commands: current.key === targetKey ? current.commands : [],
          status: "error",
        }));
        return;
      }
      setState({
        key: targetKey,
        commands: response.result.commands,
        status: "loaded",
      });
    } catch {
      if (revision === revisionRef.current) {
        setState((current) => ({
          key: targetKey,
          commands: current.key === targetKey ? current.commands : [],
          status: "error",
        }));
      }
    }
  }, [hostKey, workspacePath]);

  useEffect(() => {
    if (!hostKey || !workspacePath || !connected) return;
    void reload();
  }, [hostKey, workspacePath, connected, reload]);

  useEffect(() => {
    if (!hostKey || !workspacePath) return;
    const targetKey = `${hostKey}:${workspacePath}`;
    const unsubscribe = connection.subscribeHostEvents(
      (eventHostKey, event) => {
        if (eventHostKey !== hostKey) return;
        if (
          event.type === "workspace.commands.changed" &&
          samePath(event.workspacePath, workspacePath)
        ) {
          revisionRef.current++;
          setState({
            key: targetKey,
            commands: event.settings.commands,
            status: "loaded",
          });
        }
      },
    );
    return () => {
      unsubscribe();
    };
  }, [hostKey, workspacePath]);

  if (!scopeKey) {
    return {
      commands: EMPTY_COMMANDS,
      status: "loaded" as CommandsStatus,
      reload,
    };
  }

  return {
    commands: state.key === scopeKey ? state.commands : EMPTY_COMMANDS,
    status: state.key === scopeKey ? state.status : ("loading" as const),
    reload,
  };
}
