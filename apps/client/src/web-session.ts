export function isIosWeb() {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

export function isStandaloneWebApp() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export type WebSession = {
  authenticated: boolean;
  browserId: string | null;
  browserName: string | null;
  version: string;
  protocolVersion: number;
  secure: boolean;
  httpWarning: boolean;
};

export type WebBrowser = {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
};

export type WebInvitation = {
  code: string;
  inviteUrl: string;
  expiresAt: number;
};

export function webInvitationCode(
  value: string,
  origin?: string,
): string | { error: "other_origin" | "invalid" } {
  if (!/[:/#\\]/.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value, origin);
  } catch {
    return { error: "invalid" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return { error: "invalid" };
  if (origin && url.origin !== origin) return { error: "other_origin" };
  const code = new URLSearchParams(url.hash.slice(1)).get("invite")?.trim();
  return code || { error: "invalid" };
}

export function readWebInvitation() {
  return (
    new URLSearchParams(location.hash.slice(1)).get("invite")?.trim() ?? ""
  );
}

export function removeWebInvitation() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (!fragment.has("invite")) return;
  fragment.delete("invite");
  history.replaceState(
    history.state,
    "",
    location.pathname + location.search + (fragment.size ? "#" + fragment : ""),
  );
}

export function watchWebInvitations(
  registered: boolean,
  onInvitation?: (code: string) => void,
) {
  const read = () => {
    const invitation = readWebInvitation();
    if (registered) removeWebInvitation();
    onInvitation?.(invitation);
  };
  read();
  window.addEventListener("hashchange", read);
  return () => window.removeEventListener("hashchange", read);
}

export const mobileWorkspaceSessionKey = "iori.mobileWorkspaceRestore.v1";

export function clearMobileWorkspaceSession() {
  try {
    sessionStorage.removeItem(mobileWorkspaceSessionKey);
  } catch {
    // Storage is optional.
  }
}

// A page owns one registration. Reusing its live controllers and drafts with
// a replacement cookie could write the previous browser's state to a new one.
let browserId: string | null = null;
export const currentWebBrowserId = () => browserId;
let problem: "expired" | "outdated" | undefined;
const listeners = new Set<() => void>();
export const webSessionProblem = () => problem;
export function onWebSessionProblem(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function blockWebSession(reason: "expired" | "outdated") {
  if (problem === reason || problem === "expired") return;
  problem = reason;
  if (reason === "expired") clearMobileWorkspaceSession();
  for (const listener of listeners) listener();
}

export class WebRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, code?: string) {
    super(`HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

async function request(
  path: string,
  init: RequestInit = {},
  purpose: "session" | "verify-registration" = "session",
) {
  const registering =
    path === "/api/invites/accept" || purpose === "verify-registration";
  if (problem && !registering) throw new Error("Session unavailable");
  const response = await fetch(path, {
    ...init,
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    headers: {
      ...(init.method === "POST" && { "X-Iori-Request": "1" }),
      ...init.headers,
    },
  });
  if (!response.ok) {
    if (!registering && response.status === 401) blockWebSession("expired");
    const detail = path.startsWith("/api/updates/")
      ? await response.json().catch(() => undefined)
      : undefined;
    throw new WebRequestError(
      response.status,
      typeof detail?.error === "string" ? detail.error : undefined,
    );
  }
  return response;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  return (await request(path, init)).json();
}

function post<T>(path: string, data?: object, signal?: AbortSignal) {
  return requestJson<T>(path, {
    method: "POST",
    signal,
    ...(data && {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),
  });
}

export async function getWebSession() {
  const session = await requestJson<WebSession>("/api/session");
  if (browserId && (!session.authenticated || session.browserId !== browserId))
    blockWebSession("expired");
  else {
    if (!session.authenticated) clearMobileWorkspaceSession();
    browserId = session.browserId;
  }
  return session;
}

export function acceptWebInvitation(code: string, deviceName: string) {
  return post<WebSession>("/api/invites/accept", {
    code,
    deviceName,
  });
}

// Registration can replace an expired session. Keep the previous page's
// identity until the cookie is verified and the page reloads.
export async function verifyWebRegistration(accepted: WebSession) {
  const response = await request("/api/session", {}, "verify-registration");
  const session: WebSession = await response.json();
  if (session.authenticated !== true || !session.browserId)
    return { kind: "unauthenticated" } as const;
  if (session.browserId !== accepted.browserId)
    return { kind: "changed" } as const;
  if (!problem) browserId = session.browserId;
  return { kind: "ok", session } as const;
}

export type WebPushPreferences = {
  language: "ja" | "en";
  waiting: boolean;
  done: boolean;
  repeatedOutput: boolean;
};

export type WebPushConfig = {
  vapidPublicKey: string;
  enabled: boolean;
  endpointHash: string | null;
  settings: WebPushPreferences;
};

export const webPushApi = {
  config: () => requestJson<WebPushConfig>("/api/push/config"),
  subscribe: (
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    settings: Pick<WebPushPreferences, "language">,
  ) => post<WebPushConfig>("/api/push/subscribe", { subscription, settings }),
  settings: (settings: Partial<WebPushPreferences>) =>
    post<WebPushConfig>("/api/push/settings", settings),
  unsubscribe: () => post<WebPushConfig>("/api/push/unsubscribe", {}),
};

export const listWebBrowsers = () =>
  requestJson<{ browsers: WebBrowser[] }>("/api/browsers");
export const inviteWebBrowser = () => post<WebInvitation>("/api/invites");
export async function revokeWebBrowser(id: string) {
  await request(`/api/browsers/${encodeURIComponent(id)}/revoke`, {
    method: "POST",
  });
}

export function uploadWebChunk(
  id: string,
  offset: number,
  body: Blob,
  signal: AbortSignal,
) {
  return requestJson<{ written: number }>(
    `/api/uploads/${encodeURIComponent(id)}`,
    {
      method: "POST",
      headers: { "X-Iori-Offset": String(offset) },
      body,
      signal,
    },
  );
}

export function prepareWebDownload(
  source: { hostKey: string } & (
    { root: string; path: string } | { archiveId: string }
  ),
  signal: AbortSignal,
) {
  return post<{ id: string; filename: string }>(
    "/api/downloads",
    source,
    signal,
  );
}

type Channel = import("@iori/protocol").UpdateChannel;
export type WebUpdates = {
  version: string;
  installMode: "service" | "docker" | "manual";
  canSelfUpdate: boolean;
  channel: Channel;
  latest: string | null;
  updateAvailable: boolean;
  dockerVersion: string | null;
  notesUrl: string | null;
  phase:
    | "idle"
    | "checking"
    | "downloading"
    | "installing"
    | "restarting"
    | "succeeded"
    | "failed";
  error: string | null;
  lastCheckedAt: number | null;
  operationId: string | null;
  channels: Partial<
    Record<
      Channel,
      {
        version: string;
        notesUrl?: string | null;
        dockerVersion?: string | null;
      }
    >
  >;
  webPublicKey: string | null;
};
export const webUpdates = {
  status: () => requestJson<WebUpdates>("/api/updates/status"),
  check: (includePrerelease: boolean) =>
    post<WebUpdates>(
      "/api/updates/check",
      includePrerelease ? { includePrerelease: true } : {},
    ),
  channel: (channel: Channel) =>
    post<WebUpdates>("/api/updates/channel", { channel }),
  apply: (version: string) =>
    post<WebUpdates>("/api/updates/apply", { version }),
};

type WebEdit = (discard: boolean) => Promise<boolean>;
const edits = new Set<WebEdit>();
function confirmLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
export function protectWebEdit(edit: WebEdit) {
  edits.add(edit);
  window.addEventListener("beforeunload", confirmLeave);
  return () => {
    edits.delete(edit);
    if (!edits.size) window.removeEventListener("beforeunload", confirmLeave);
  };
}
export function hasWebEdits() {
  return edits.size > 0;
}
export async function finishWebEdits(discard: boolean) {
  const pending = [...edits];
  const results = await Promise.all(
    pending.map((edit) => edit(discard).catch(() => false)),
  );
  return (
    results.every(Boolean) && [...edits].every((edit) => pending.includes(edit))
  );
}
export function reloadWebPage(version?: string) {
  if (version) {
    try {
      sessionStorage.setItem("iori.webUpdate", version);
    } catch {
      // Storage is optional.
    }
  }
  window.removeEventListener("beforeunload", confirmLeave);
  location.reload();
}
