import { useSyncExternalStore } from "react";
import {
  compareVersions,
  type HostInfo,
  type UpdateChannel,
} from "@iori/protocol";
import type { WebUpdates } from "../web-session.ts";

export type Channels = WebUpdates["channels"];

// Local channel overrides for pre-0.1.207 Hosts that do not implement
// host.update.channel.set yet. Cleared once persisted after upgrade.
let localChannels: Record<string, UpdateChannel | undefined> = {};
const localListeners = new Set<() => void>();
function subscribeLocalChannels(listener: () => void) {
  localListeners.add(listener);
  return () => {
    localListeners.delete(listener);
  };
}
export function localHostChannel(key: string): UpdateChannel | undefined {
  return localChannels[key];
}
export function setLocalHostChannel(
  key: string,
  channel: UpdateChannel | undefined,
) {
  if (localChannels[key] === channel) return;
  localChannels = { ...localChannels };
  if (channel) localChannels[key] = channel;
  else delete localChannels[key];
  for (const listener of localListeners) listener();
}
export function useLocalHostChannels() {
  return useSyncExternalStore(subscribeLocalChannels, () => localChannels);
}
export function latestRelease(
  channels: Channels | undefined,
  channel: UpdateChannel,
) {
  const stable = channels?.stable;
  const dev = channels?.prerelease;
  return channel === "prerelease" &&
    dev &&
    (!stable || compareVersions(dev.version, stable.version) > 0)
    ? dev
    : stable;
}
export function effectiveHostChannel(
  host: HostInfo,
  channels?: Channels,
  override?: UpdateChannel,
): UpdateChannel {
  if (host.updateChannel) return host.updateChannel;
  if (override) return override;
  // Pre-0.1.207 Hosts do not report updateChannel or coLocatedWebUi. If such a
  // Host is already running a version newer than stable (e.g. 0.1.206 > 0.1.198),
  // follow prerelease so it can upgrade instead of getting stuck.
  if (
    host.coLocatedWebUi === undefined &&
    host.version &&
    channels?.stable?.version &&
    compareVersions(host.version, channels.stable.version) > 0
  )
    return "prerelease";
  return "stable";
}
export function hostRelease(
  host: HostInfo,
  channels?: Channels,
  override?: UpdateChannel,
) {
  const channel = effectiveHostChannel(host, channels, override);
  const latest = latestRelease(channels, channel);
  const web = host.coLocatedWebUi;
  const newer = (version?: string) =>
    !!(latest && version && compareVersions(version, latest.version) < 0);
  const updateHost = newer(host.version);
  const updateWeb = !!web?.installed && newer(web.version);
  return {
    channel,
    latest,
    updateHost,
    updateWeb,
    available: updateHost || updateWeb,
  };
}
