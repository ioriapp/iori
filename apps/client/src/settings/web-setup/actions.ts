import type {
  WebUiMethod,
  RequestParamsByMethod,
  ResultByMethod,
} from "@iori/protocol";
import type { WebSetupVerification } from "../../native.ts";
import { connection } from "../../connection.ts";
import { funnelWarning } from "./Fields.tsx";

export async function webUi<M extends WebUiMethod>(
  hostKey: string,
  method: M,
  params: RequestParamsByMethod[M],
): Promise<ResultByMethod[M]> {
  if (!connection.getSnapshot().connectedHosts.includes(hostKey))
    throw new Error("disconnected");
  const response = await connection.requestHost(hostKey, method, params);
  if (!response?.ok)
    throw new Error(
      response?.error.code ?? response?.error.message ?? "disconnected",
    );
  return response.result;
}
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
  tailscale:
    "Could not read Tailscale Serve settings. Check that you can run tailscale serve status.",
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
  switch (cause instanceof Error ? cause.message : cause) {
    case "source":
    case "release_source":
    case "release_not_found":
      return "Could not reach the WebUI update source. Check your connection and try again.";
    case "rollback_failed":
      return "Could not restore the previous WebUI. Check the service on the server.";
    case "tailscale_unavailable":
    case "serve":
      return "Check that Tailscale is running and that Serve forwards to the WebUI.";
    case "version_mismatch":
    case "not_newer":
      return "The available version changed. Check the latest version and try again.";
    case "invalid_request":
    case "unsupported":
      return "Update the Host and WebUI to use this operation.";
    case "not_running":
      return "Start the WebUI and try again.";
    case "not_installed":
    case "not_found":
      return "Could not find the requested item. Check the WebUI status.";
    case "invalid_config":
    case "configure":
    case "invalid_path":
    case "port":
    case "url":
      return "Check the WebUI URL, port and installation settings.";
    case "invalid_identity":
    case "host_mismatch":
      return "The Host identity changed. Check the Host registration.";
    case "control":
    case "request_failed":
      return "Could not communicate with the WebUI. Check the service and try again.";
    case "update_in_progress":
      return "A WebUI update is in progress. Try again after it finishes.";
    case "external_management":
      return "Update this WebUI using its original installation method.";
    case "update_storage":
    case "replace":
      return "Check available disk space and write permissions for the WebUI.";
    case "service":
    case "helper":
      return "Check the WebUI service and its permissions on the server.";
    case "already_exists":
      return "The WebUI is already installed. Check its settings.";
    case "stop":
      return failures.stop;
    case "update_failed":
      return failures.update;
    case "port_in_use":
      return "The port is in use. Close the app using it and try again.";
    case "download":
      return "Could not download the WebUI. Check your connection and retry.";
    case "verification":
    case "invalid_version":
    case "invalid_release":
    case "invalid_channels":
    case "manifest_hash":
    case "asset_size":
    case "asset_hash":
    case "signature":
    case "wrong_version":
    case "verify":
      return "Could not verify the WebUI. Retry downloading.";
    case "start":
      return failures.start;
    case "host_unavailable":
    case "disconnected":
    case "local":
    case "connect_failed":
      return "Could not connect to the Host. Check that the Host is running, then try again.";
    case "pair_failed":
    case "invite_rejected":
    case "invalid_invite":
      return "The Host rejected the invitation. Try again.";
    case "foreground_only":
      return "This forwarding will stop when you close the terminal.";
    case "funnel_blocked":
      return funnelWarning;
    default:
      return failures[action];
  }
}
