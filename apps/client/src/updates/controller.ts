import { parseReleaseChannels } from "@iori/protocol";
import { connection } from "../connection.ts";
import { webUpdates, type WebUpdates } from "../web-session.ts";
import {
  effectiveHostChannel,
  localHostChannel,
  type Channels,
} from "./releases.ts";
import { useSyncExternalStore } from "react";
import { native } from "../native.ts";

export type UpdateOptions = {
  version: string;
  restartsAfterInstall: boolean;
  foregroundOnly: boolean;
  administratorApproval?: boolean;
};
export type Available = { version: string; notesUrl: string };
type State = {
  options?: UpdateOptions;
  available?: Available;
  checking: boolean;
  channels?: Channels;
  web?: WebUpdates;
  webHostKeys?: Record<string, string>;
  confirmationAvailable?: boolean;
  phase: "idle" | "downloading" | "ready" | "installing" | "permission";
  latest?: boolean;
  error?:
    | "source"
    | "verification"
    | "download"
    | "install"
    | "cancelled"
    | "appimagelocation";
  progress?: { received: number; total: number };
};
let state: State = {
  checking: false,
  phase: "idle",
};
const listeners = new Set<() => void>();
function change(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
export const useClientUpdate = () =>
  useSyncExternalStore(subscribe, () => state);
let checking: Promise<void> | undefined;
let explicitCheck = false;
let downloading: Promise<void> | undefined;
let receiveDevelopmentVersions = false;

function failure(error: unknown, fallback: State["error"]): State["error"] {
  return error === "source" ||
    error === "verification" ||
    error === "download" ||
    error === "install" ||
    error === "appimagelocation"
    ? error
    : fallback;
}

// Match the server identity when both endpoints expose it. Older Hosts
// report only the configured public origin in the connection snapshot.
const queried = new Map<string, string>();
function identifyWebHosts() {
  if (!state.web?.webPublicKey) return;
  const snapshot = connection.getSnapshot();
  for (const key of snapshot.connectedHosts) {
    const web = snapshot.observedHosts[key]?.coLocatedWebUi;
    const id = connection.connectionIdOf(key);
    if (
      !id ||
      !web?.installed ||
      web.publicUrl?.replace(/\/$/, "") !== location.origin ||
      queried.get(key) === id
    )
      continue;
    queried.set(key, id);
    void connection
      .requestHost(key, "webUi.status", {})
      .then((result) => {
        if (
          result?.ok &&
          result.result.webPublicKey &&
          connection.connectionIdOf(key) === id
        )
          change({
            webHostKeys: {
              ...state.webHostKeys,
              [key]: result.result.webPublicKey,
            },
          });
      })
      .catch(() => {
        /* Use the public origin if the server is unavailable. */
      });
  }
}
export function acceptWebStatus(web: WebUpdates) {
  change({ web, channels: web.channels, error: undefined });
  identifyWebHosts();
}
function wantsPrerelease(channels: Channels | undefined = state.channels) {
  const snapshot = connection.getSnapshot();
  return snapshot.connectedHosts.some((key) => {
    const host = snapshot.observedHosts[key];
    return (
      !!host &&
      effectiveHostChannel(host, channels, localHostChannel(key)) ===
        "prerelease"
    );
  });
}
function refreshUnknownCoLocatedWebUi() {
  const snapshot = connection.getSnapshot();
  for (const key of snapshot.connectedHosts) {
    const host = snapshot.observedHosts[key];
    if (!host?.coLocatedWebUi?.installed || host.coLocatedWebUi.version)
      continue;
    void connection
      .requestHost(key, "webUi.status", {})
      .then((result) => {
        if (!result?.ok) return;
        const { installed, running, version, publicUrl, controlError } =
          result.result;
        connection.updateHostInfo(key, {
          coLocatedWebUi: {
            installed,
            running,
            version: controlError ? undefined : version,
            publicUrl,
          },
        });
      })
      .catch(() => {
        /* Host or co-located WebUI is still unresponsive. */
      });
  }
}
export function checkUpdate(explicit = false): Promise<void> {
  // The downloaded Android package remains the active update until the
  // installer permission flow finishes, even if the channel changes.
  if (state.phase === "permission") return Promise.resolve();
  explicitCheck ||= explicit;
  if (checking) return checking;
  change({
    checking: true,
    ...(explicit ? { error: undefined } : {}),
  });
  const development = receiveDevelopmentVersions;
  const includePrerelease = wantsPrerelease();
  let receivedChannels = false;
  refreshUnknownCoLocatedWebUi();
  checking = (async () => {
    try {
      if (native.isProductWeb) {
        let web = await webUpdates.check(includePrerelease);
        acceptWebStatus(web);
        receivedChannels = true;
        if (!includePrerelease && wantsPrerelease(web.channels)) {
          web = await webUpdates.check(true);
          acceptWebStatus(web);
        }

        return;
      }
      if (!state.options?.foregroundOnly) {
        const requestedPre = development || includePrerelease;
        let parsed = parseReleaseChannels(
          await native.releaseChannels(requestedPre),
        );
        change({ channels: parsed });
        receivedChannels = true;
        if (!requestedPre && wantsPrerelease(parsed)) {
          parsed = parseReleaseChannels(await native.releaseChannels(true));
          change({ channels: parsed });
        }
      }
      if (!state.options) return;
      const available = await native.updateCheck(development);
      if (
        development !== receiveDevelopmentVersions ||
        state.phase === "permission"
      )
        return;
      if (
        available &&
        available.version !== state.available?.version &&
        !downloading
      )
        change({ phase: "idle" });
      change({
        available: available ?? undefined,
        latest: !available,
        error: undefined,
      });
    } catch (error) {
      if (development === receiveDevelopmentVersions)
        change({
          error: explicitCheck ? failure(error, "source") : undefined,
          latest: false,
          ...(state.phase !== "ready" && !downloading
            ? { available: undefined }
            : {}),
          ...(!receivedChannels ? { channels: undefined } : {}),
          ...(native.isProductWeb ? { web: undefined } : {}),
        });
    } finally {
      explicitCheck = false;
      checking = undefined;
      change({ checking: false });
      if (
        development !== receiveDevelopmentVersions ||
        (!includePrerelease && wantsPrerelease())
      )
        void checkUpdate(true);
    }
  })();
  return checking;
}
export function downloadUpdate(): Promise<void> {
  if (downloading) return downloading;
  if (state.phase === "ready") return Promise.resolve();
  change({
    phase: "downloading",
    progress: undefined,
    error: undefined,
  });
  const version = state.available?.version;
  const development = receiveDevelopmentVersions;
  downloading = native
    .updateDownload()
    .then(() => {
      if (development === receiveDevelopmentVersions)
        change({
          phase: state.available?.version === version ? "ready" : "idle",
        });
    })
    .catch((error: unknown) => {
      if (development === receiveDevelopmentVersions)
        change({ phase: "idle", error: failure(error, "download") });
    })
    .finally(() => {
      downloading = undefined;
    });
  return downloading;
}
export async function installUpdate(resume = false) {
  if (["installing", "downloading"].includes(state.phase)) return;
  change({ error: undefined });
  if (state.phase !== "ready" && state.phase !== "permission")
    await downloadUpdate();
  if (state.error || !["ready", "permission"].includes(state.phase)) return;
  change({
    phase: "installing",
    error: undefined,
    confirmationAvailable: false,
  });
  try {
    const result = await native.updateInstall(resume);
    if (result === "permission") change({ phase: "permission" });
    else if (result === "cancelled")
      change({ phase: "ready", error: "cancelled" });
    else if (result !== "installing")
      change({ phase: "ready", error: "install" });
  } catch (error) {
    change({ phase: "ready", error: failure(error, "install") });
  } finally {
    change({ confirmationAvailable: false });
  }
}

export async function resumeInstallation() {
  try {
    change({ error: undefined });
    await native.updateResumeInstallation();
  } catch (error) {
    change({ error: failure(error, "install") });
  }
}

// VS Code's ordinary update schedule checks hourly. No persisted check history.
const interval = 60 * 60 * 1000;
export function startUpdateChecks(development = false) {
  if (receiveDevelopmentVersions !== development) {
    receiveDevelopmentVersions = development;
    if (state.phase !== "permission")
      change({
        available: undefined,
        latest: undefined,
        phase: "idle",
        error: undefined,
        progress: undefined,
      });
  }
  let prerelease = wantsPrerelease();
  const unsubscribe = connection.subscribe(() => {
    if (native.isProductWeb) identifyWebHosts();
    const next = wantsPrerelease();
    if (next && !prerelease) {
      prerelease = next;
      void checkUpdate();
    }
    prerelease = next;
  });
  let disposed = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopForeground: (() => void) | undefined;
  let stopConfirmation: (() => void) | undefined;
  let stopProgress: (() => void) | undefined;
  let foreground = true;
  void (async () => {
    if (native.isProductWeb) {
      const current = await webUpdates.status().catch(() => undefined);
      if (disposed) return;
      if (current) acceptWebStatus(current);
      void checkUpdate();
      timer = setInterval(() => void checkUpdate(), interval);
      return;
    }
    const options = await native.updateOptions();
    if (disposed) return;
    if (!options) {
      void checkUpdate();
      timer = setInterval(() => void checkUpdate(), interval);
      return;
    }
    change({ options });
    stopProgress = await native.onUpdateProgress((progress) =>
      change({ progress }),
    );
    stopConfirmation = await native.onUpdateConfirmation((available) =>
      change({ confirmationAvailable: available }),
    );
    stopForeground = await native.onForeground((value) => {
      foreground = value;
      if (value && state.phase === "permission") void installUpdate(true);
    });
    if (disposed) {
      stopForeground();
      stopProgress();
      stopConfirmation();
      return;
    }
    void checkUpdate();
    timer = setInterval(() => {
      if (!options.foregroundOnly || foreground) void checkUpdate();
    }, interval);
  })().catch(() => {
    /* Unsupported development environments have no updater. */
  });
  return () => {
    unsubscribe();
    disposed = true;
    clearInterval(timer);
    stopForeground?.();
    stopProgress?.();
    stopConfirmation?.();
  };
}
