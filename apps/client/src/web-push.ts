import {
  parseCliNotificationTarget,
  type CliNotificationTarget,
} from "@iori/protocol";
import { startupTiming } from "./startup-timing.ts";
import {
  webPushApi,
  type WebPushConfig,
  type WebPushPreferences,
} from "./web-session.ts";

export function decodeVapidKey(key: string) {
  return Uint8Array.from(
    atob(key.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
}

export function readWebNotification() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const value = fragment.get("notify");
  if (value === null) return;
  fragment.delete("notify");
  history.replaceState(
    history.state,
    "",
    location.pathname + location.search + (fragment.size ? "#" + fragment : ""),
  );
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return;
  try {
    return parseCliNotificationTarget(
      JSON.parse(atob(value.replaceAll("-", "+").replaceAll("_", "/"))),
    );
  } catch {
    return;
  }
}

type NotificationClick = {
  id?: string;
  target: CliNotificationTarget;
  phase: "prepared" | "queued" | "resolving" | "confirming" | "opening";
  controller: AbortController;
  changing?: boolean;
  focused?: (success: boolean) => void;
  opened?: (success: boolean) => void;
};
let click: NotificationClick | undefined;
const listeners = new Set<() => void>();

function replaceClick(next?: NotificationClick, success = false) {
  const previous = click;
  click = next;
  previous?.focused?.(false);
  previous?.opened?.(success);
  if (next && startupTiming) {
    startupTiming.begin();
    if (next.phase === "prepared")
      next.focused = startupTiming.measure("notification.focus");
    next.opened = startupTiming.measure("notification.open");
  }
  previous?.controller.abort();
  for (const listener of listeners) listener();
}

// A click may arrive before React mounts. Taking it from the platform queue
// and resolving the destination are separate steps.
export const webNotifications = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  pending: () => Boolean(click),
  target: () => click?.target,
  confirming: () => click?.phase === "confirming",
  prepare(value: unknown, id: unknown) {
    const target = parseCliNotificationTarget(value);
    if (!target || typeof id !== "string") return;
    replaceClick({
      target,
      id,
      phase: "prepared",
      controller: new AbortController(),
    });
  },
  queue(value: unknown, id?: unknown) {
    if (id !== undefined) {
      // A late focus result must not reopen a cancelled or superseded click.
      if (click?.id !== id || click.phase !== "prepared") return;
      click.focused?.(true);
      click.focused = undefined;
      click.phase = "queued";
      return;
    }
    const target = parseCliNotificationTarget(value);
    if (target)
      replaceClick({
        target,
        phase: "queued",
        controller: new AbortController(),
      });
  },
  take() {
    if (click?.phase !== "queued") return [];
    click.phase = "resolving";
    return [click.target];
  },
  // Only restart a read. A folder open may already have changed Host state.
  markChange(signal: AbortSignal) {
    if (click?.controller.signal === signal) click.changing = true;
  },
  deferLookup() {
    if (click?.phase !== "resolving" || click.changing) return;
    replaceClick({
      id: click.id,
      target: { ...click.target },
      phase: "queued",
      controller: new AbortController(),
    });
  },
  cancel(id?: string) {
    if (click && (id === undefined || click.id === id)) replaceClick();
  },
  // A leave guard and layout activation can outlive the lookup itself.
  advance(signal: AbortSignal, phase: "confirming" | "opening") {
    if (click?.controller.signal === signal) click.phase = phase;
  },
  finish(signal: AbortSignal, success = false) {
    if (click?.controller.signal === signal) replaceClick(undefined, success);
  },
  async open(
    target: CliNotificationTarget,
    navigate: (
      target: CliNotificationTarget,
      signal: AbortSignal,
    ) => Promise<void>,
  ) {
    const current = click;
    if (!current || current.target !== target) return;
    try {
      await navigate(target, current.controller.signal);
    } catch {
      // A failed lookup leaves the existing screen in place.
      if (click === current) replaceClick();
    } finally {
      if (click === current && current.phase === "resolving") replaceClick();
    }
  },
};

type BrowserSubscription = Pick<PushSubscription, "endpoint"> & {
  options?: Pick<PushSubscriptionOptions, "applicationServerKey">;
};

function matchesVapidKey(subscription: BrowserSubscription, key: Uint8Array) {
  const previous = subscription.options?.applicationServerKey;
  // Some browsers don't expose the key. subscribe() still checks it.
  return (
    !previous ||
    (previous.byteLength === key.byteLength &&
      new Uint8Array(previous).every((byte, i) => byte === key[i]))
  );
}

export async function matchesWebPush(
  config: WebPushConfig,
  subscription: BrowserSubscription | null,
) {
  if (!config.enabled || !config.endpointHash || !subscription) return false;
  if (!matchesVapidKey(subscription, decodeVapidKey(config.vapidPublicKey)))
    return false;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(subscription.endpoint),
  );
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return config.endpointHash === hash;
}

export function webPushUnavailable() {
  if (!window.isSecureContext) return "insecure";
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone;
  if (
    !standalone &&
    typeof PushManager === "undefined" &&
    (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))
  )
    return "homeScreen";
  if (
    typeof Notification === "undefined" ||
    !navigator.serviceWorker ||
    typeof PushManager === "undefined"
  )
    return "unsupported";
  if (Notification.permission === "denied")
    return standalone ? "deviceDenied" : "denied";
}

let worker: Promise<ServiceWorkerRegistration> | undefined;
export function registerWebWorker() {
  return (worker ??= navigator.serviceWorker
    .register("./sw.js")
    .then((registration) =>
      registration.active ? registration : navigator.serviceWorker.ready,
    )
    .catch((error) => {
      worker = undefined;
      throw error;
    }));
}

type Language = WebPushPreferences["language"];
type Choice = Exclude<keyof WebPushPreferences, "language">;
export type WebPushOperation =
  | { kind: "check" | "subscribe" | "unsubscribe" | "language" }
  | { kind: Choice; checked: boolean };

type PushState = {
  config?: WebPushConfig;
  blocked?: ReturnType<typeof webPushUnavailable>;
  pending: WebPushOperation["kind"][];
  failed?: WebPushOperation;
};

export function createWebPush() {
  let state: PushState = { pending: [] };
  let language: Language | undefined;
  let manager: PushManager;
  let subscription: PushSubscription | null;
  let denied = false;
  const listeners = new Set<() => void>();
  function update(change: Partial<PushState>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }

  async function check() {
    const blocked = webPushUnavailable();
    if (blocked) {
      if (blocked === "denied" || blocked === "deviceDenied") denied = true;
      update({ blocked, config: undefined, failed: undefined });
      return;
    }
    if (state.blocked) update({ blocked: undefined });
    const [registration, config] = await Promise.all([
      registerWebWorker(),
      webPushApi.config(),
    ]);
    manager = registration.pushManager;
    subscription = await manager.getSubscription();
    const enabled =
      !denied &&
      Notification.permission === "granted" &&
      (await matchesWebPush(config, subscription));
    update({ config: { ...config, enabled } });
  }

  async function enable(config: WebPushConfig) {
    // Request permission in the switch's click handler, before any network I/O.
    const permission =
      Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    if (permission !== "granted") {
      denied = permission === "denied";
      update({ blocked: webPushUnavailable() });
      return false;
    }
    const applicationServerKey = decodeVapidKey(config.vapidPublicKey);
    const existing = await manager.getSubscription();
    if (existing && !matchesVapidKey(existing, applicationServerKey))
      await existing.unsubscribe();

    const options = { userVisibleOnly: true, applicationServerKey };
    let current: PushSubscription;
    try {
      current = await manager.subscribe(options);
    } catch (error) {
      if ((error as { name?: string } | null)?.name !== "InvalidStateError")
        throw error;
      // Another tab may have subscribed, or the browser may not expose the key.
      const stale = await manager.getSubscription();
      if (!stale) throw error;
      await stale.unsubscribe();
      current = await manager.subscribe(options);
    }
    const { keys } = current.toJSON();
    if (!keys?.p256dh || !keys.auth)
      throw new Error("Missing subscription keys");
    const next = await webPushApi.subscribe(
      {
        endpoint: current.endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
      },
      { ...config.settings, language: language ?? config.settings.language },
    );
    if (!(await matchesWebPush(next, current)))
      throw new Error("Subscription mismatch");
    subscription = current;
    denied = false;
    update({ config: next });
    return true;
  }

  async function perform(operation: WebPushOperation) {
    if (operation.kind === "check") {
      await check();
      return false;
    }
    const config = state.config;
    if (!config) return false;
    if (operation.kind === "subscribe") return enable(config);
    if (!config.enabled) return false;
    if (operation.kind === "unsubscribe") {
      // A failed server request must leave the working subscription intact.
      const next = await webPushApi.unsubscribe();
      if (next.enabled) throw new Error("Subscription still enabled");
      update({ config: next });
      await subscription?.unsubscribe().catch(() => false);
      subscription = null;
      return true;
    }
    const settings = {
      ...config.settings,
      language: language ?? config.settings.language,
    };
    if ("checked" in operation) settings[operation.kind] = operation.checked;
    else if (settings.language === config.settings.language) return false;
    const next = await webPushApi.settings(settings);
    update({ config: next });
    return true;
  }

  // Each settings request replaces all three choices. Apply a new choice to
  // the last confirmed response, even if another switch is still saving.
  let writing: Promise<boolean> | undefined;
  function run(operation: WebPushOperation): Promise<boolean> {
    const { kind } = operation;
    if (
      (kind !== "language" && state.pending.includes(kind)) ||
      (kind === "check" && state.pending.length)
    )
      return Promise.resolve(false);
    update({ pending: [...state.pending, kind], failed: undefined });
    const task = (
      writing ? writing.then(() => perform(operation)) : perform(operation)
    )
      .catch(() => {
        update({ failed: operation });
        return false;
      })
      .finally(() => {
        if (writing === task) writing = undefined;
        update({ pending: state.pending.slice(1) });
      });
    writing = task;
    return task;
  }

  return {
    getSnapshot: () => state,
    notifyRepeatedOutput: () =>
      Boolean(state.config?.enabled && state.config.settings.repeatedOutput),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    run,
    setLanguage(next: Language) {
      if (next === language) return;
      const first = language === undefined;
      language = next;
      if (
        first &&
        !webPushUnavailable() &&
        Notification.permission === "granted"
      )
        return run({ kind: "check" });
      if (
        !first &&
        (state.config?.enabled ||
          state.pending.includes("subscribe") ||
          state.pending.includes("check"))
      )
        return run({ kind: "language" });
    },
  };
}

export const webPush = createWebPush();
