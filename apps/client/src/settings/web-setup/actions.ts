import {
  native,
  type WebSetupRemoteEnv,
  type WebSetupStatus,
  type WebSetupTarget,
  type WebSetupVerification,
} from "../../native.ts";
import { funnelWarning } from "./Fields.tsx";
import { differentWebUi } from "./Locations.tsx";

export type Entry = {
  target: WebSetupTarget;
  status?: WebSetupStatus;
  env?: WebSetupRemoteEnv;
};
export type Remote = { session: string; id: string };

export function remoteFor(entry: Entry): Remote | undefined {
  return entry.env && { session: entry.env.session, id: entry.target.id };
}

export function remoteAction<T>(
  remote: Remote,
  action: Parameters<typeof native.webSetupSshAction>[2],
  params?: Record<string, unknown>,
) {
  return native.webSetupSshAction<T>(remote.session, remote.id, action, params);
}

export function newEntry(
  target: WebSetupTarget,
  env: WebSetupRemoteEnv,
): Entry {
  return { target, status: env.status, env };
}

export function updated(entry: Entry, status: WebSetupStatus): Entry {
  return {
    ...entry,
    status,
    target: {
      ...entry.target,
      publicUrl: status.publicUrl,
      listen: status.listen,
      coLocatedHost: status.localHost,
      lastCheckedAt: Date.now(),
    },
    env: entry.env && {
      ...entry.env,
      status,
      running: status.running,
      installed: status.installed,
    },
  };
}

export const stages = {
  download: "Downloading",
  verify: "Verifying",
  configure: "Configuring",
  start: "Starting",
};
export const verificationMessages: Record<WebSetupVerification, string> = {
  ok: "Connected to this WebUI.",
  different_service:
    "Another service responded or the Host header was not forwarded correctly. Check the forwarding address and reverse proxy settings.",
  funnel_blocked: funnelWarning,
  tls_error:
    "Could not establish a secure connection. Check the HTTPS certificate.",
  unreachable:
    "Could not reach the WebUI. Check the network and forwarding address.",
  redirect:
    "This URL redirects to another page. Use the direct URL of the WebUI.",
};
export function blocksInvitation(result?: WebSetupVerification) {
  return (
    result === "funnel_blocked" ||
    result === "different_service" ||
    result === "redirect"
  );
}
export function uncertain(result?: WebSetupVerification) {
  return result === "unreachable" || result === "tls_error";
}

const failures = {
  change: "Could not change the WebUI URL. Try again.",
  setup: "Could not set up the WebUI. Try again.",
  update: "Could not update the WebUI. Retry.",
  start: "Could not start the WebUI. Retry.",
  stop: "Could not stop the WebUI. Retry.",
  restart: "Could not restart the WebUI. Retry.",
  uninstall: "Could not uninstall the WebUI. Retry.",
  add: "Could not add this Host. Try again.",
  revoke: "Could not revoke this registration. Retry.",
  refresh: "Could not check the WebUI status.",
  remove: "Could not remove the WebUI from the list. Try again.",
  check: "Could not check the WebUI status.",
  issue: "Could not create the invitation. Retry.",
};
export type Action = keyof typeof failures;

export function failureMessage(action: Action, cause: unknown) {
  switch (cause) {
    case "port_in_use":
      return "The port is in use. Close the app using it and try again.";
    case "download":
      return "Could not download the WebUI. Check your connection and retry.";
    case "verify":
      return "Could not verify the WebUI. Retry downloading.";
    case "start":
      return failures.start;
    case "local":
    case "connect_failed":
      return "Could not connect to the Host. Check that the Host is running, then try again.";
    case "invite_rejected":
    case "invalid_invite":
      return "The Host rejected the invitation. Try again.";
    case "different_webui":
      return differentWebUi;
    case "disconnected":
      return "SSH connection closed";
    case "foreground_only":
      return "This forwarding will stop when you close the terminal.";
    case "funnel_blocked":
      return funnelWarning;
    default:
      return failures[action];
  }
}
