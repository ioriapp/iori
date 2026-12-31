import {
  compareVersions,
  hostUpdateChannel,
  type HostInfo,
  type UpdateChannel,
} from "@iori/protocol";
import type { WebUpdates } from "../web-session.ts";

export type Channels = WebUpdates["channels"];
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
export function hostRelease(host: HostInfo, channels?: Channels) {
  const latest = latestRelease(channels, hostUpdateChannel(host));
  const web = host.coLocatedWebUi;
  const newer = (version?: string) =>
    !!(latest && version && compareVersions(version, latest.version) < 0);
  const updateHost = newer(host.version);
  const updateWeb = !!web?.installed && newer(web.version);
  return { latest, updateHost, updateWeb, available: updateHost || updateWeb };
}
