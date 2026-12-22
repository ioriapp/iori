import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { connection } from "../connection.ts";
import type { ConnectionState } from "../connection.ts";
import type { HostInfo } from "@iori/protocol";
import type { SnippetHost } from "./snippets-model.ts";

export type SnippetTarget = {
  hostKey: string;
  terminalId: string;
  draft: () => string | undefined;
  insert: (text: string) => boolean;
  focus: () => void;
};

export const SnippetActions = createContext<{
  register: (target: SnippetTarget) => () => void;
  open: (hostKey: string, terminalId: string) => void;
  openKeyboardSettings: () => void;
} | null>(null);

export function useSnippetSync(connectedHosts: string[]) {
  useEffect(() => {
    for (const key of connectedHosts) {
      const cache = connection.snippetsOf(key);
      if (!cache || cache.stale) void connection.reloadSnippets(key);
    }
  }, [connectedHosts]);
}

export function useSnippets(
  openKeyboardSettings: () => void,
  state: ConnectionState,
) {
  const [targets, setTargets] = useState(
    () => new Map<string, SnippetTarget>(),
  );
  const [target, setTarget] = useState<SnippetTarget>();
  if (
    target &&
    (!state.initial?.hosts.some((host) => host.publicKey === target.hostKey) ||
      state.hostConnectionPhase[target.hostKey] === "revoked")
  )
    setTarget(undefined);
  const register = useCallback((current: SnippetTarget) => {
    const key = `${current.hostKey}:${current.terminalId}`;
    setTargets((previous) => new Map(previous).set(key, current));
    return () => {
      setTargets((previous) => {
        if (previous.get(key) !== current) return previous;
        const next = new Map(previous);
        next.delete(key);
        return next;
      });
    };
  }, []);
  const actions = useMemo(
    () => ({
      register,
      open(hostKey: string, terminalId: string) {
        const current = targets.get(`${hostKey}:${terminalId}`);
        if (current) setTarget(current);
      },
      openKeyboardSettings,
    }),
    [register, targets, openKeyboardSettings],
  );
  return {
    actions,
    target,
    canOpen: (hostKey: string, terminalId: string) =>
      targets.has(`${hostKey}:${terminalId}`),
    close: () => setTarget(undefined),
  };
}

export function snippetHosts(
  hosts: HostInfo[],
  state: ConnectionState,
): SnippetHost[] {
  return hosts.flatMap(({ publicKey: hostKey, hostName }) => {
    const cache = connection.snippetsOf(hostKey);
    if (state.hostConnectionPhase[hostKey] === "revoked" || cache?.unsupported)
      return [];
    return [
      {
        hostKey,
        name: state.observedHosts[hostKey]?.hostName ?? hostName,
        connected: state.connectedHosts.includes(hostKey),
        snippets: cache?.snippets ?? [],
        loading: cache?.loading,
        error: cache?.error,
      },
    ];
  });
}
