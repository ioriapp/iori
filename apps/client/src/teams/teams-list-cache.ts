import type { ResultByMethod, TeamList } from "@iori/protocol";
import { connection, type HostResponse } from "../connection.ts";

export type TeamsListResponse = HostResponse<TeamList>;
type Automations = ResultByMethod["automation.list"];

// Share a read only while it is running. A save can detach it sooner.
export class SharedList<T> {
  private current?: Promise<HostResponse<T>>;
  invalidate() {
    this.current = undefined;
  }
  read(load: () => Promise<HostResponse<T>>, publish: (value: T) => void) {
    if (this.current) return this.current;
    const pending: Promise<HostResponse<T>> = load()
      .then((response) => {
        if (this.current !== pending) return this.current;
        if (response?.ok) publish(response.result);
        return response;
      })
      .finally(() => {
        if (this.current === pending) this.invalidate();
      });
    this.current = pending;
    return pending;
  }
}

function subscriptions<T>(
  read: (key: string) => Promise<HostResponse<T>>,
  cache?: Map<string, T>,
) {
  const listeners = new Map<string, Set<(value: T) => void>>();
  return {
    subscribe(hostKey: string, listener: (value: T) => void) {
      let set = listeners.get(hostKey);
      if (!set) {
        set = new Set();
        listeners.set(hostKey, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(hostKey);
      };
    },
    publish(hostKey: string, value: T) {
      cache?.set(hostKey, value);
      for (const listener of listeners.get(hostKey) ?? []) listener(value);
    },
    refresh(hostKey: string) {
      if (listeners.has(hostKey)) void read(hostKey).catch(() => undefined);
      else cache?.delete(hostKey);
    },
  };
}

export function requestTeamsList(hostKey: string): Promise<TeamsListResponse> {
  return connection.requestHost(hostKey, "teams.list", {
    includeHistory: false,
  });
}
export function requestAutomationList(hostKey: string) {
  return connection.requestHost(hostKey, "automation.list", {});
}
// SharedList publishes only current responses, including refreshes after edits.
const cachedTeams = new Map<string, TeamList>();
export function getCachedTeamsList(hostKey: string) {
  return cachedTeams.get(hostKey);
}
export function clearCachedTeamsList(hostKey: string) {
  cachedTeams.delete(hostKey);
}
export const teamLists = subscriptions(requestTeamsList, cachedTeams);
export const automationLists = subscriptions<Automations>(
  requestAutomationList,
);
export const subscribeTeamsList = teamLists.subscribe;
export const subscribeAutomationList = automationLists.subscribe;
