import {
  destroyCurrentWindow,
  invoke,
  invokeWebSetup,
  isProductWeb,
  isWebRuntime,
  listen,
  listenCurrentWindow,
  onBack,
  onCurrentWindowCloseRequested,
  openBrowserPreviewStream,
} from "#native-platform";
export { hasWindowChrome } from "#native-platform";
import type {
  BrowserPreviewClientMessage,
  BrowserPreviewServerMessage,
  HostInfo as ProtocolHostInfo,
} from "@iori/protocol";
import type {
  ExternalEditor,
  ExternalEditorOpenRequest,
} from "./external-editor/types.ts";
export type {
  ExternalEditor,
  ExternalEditorId,
  ExternalEditorOpenRequest,
} from "./external-editor/types.ts";
import type { ClipboardContent } from "./terminal/terminal-clipboard.ts";
import { timeStartupRequest } from "./startup-timing.ts";

export type BrowserPreviewFrameData = {
  frameId: number;
  width: number;
  height: number;
  deviceScaleFactor: number;
  jpegBytes: Uint8Array;
};

export type BrowserPreviewStreamHandle = {
  sessionId: string;
  pageId: string;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  reattached: boolean;
  send: (message: BrowserPreviewClientMessage) => Promise<void>;
  close: () => Promise<void>;
};

export type BrowserPreviewStreamHandlers = {
  onMessage: (message: BrowserPreviewServerMessage) => void;
  onFrame: (frame: BrowserPreviewFrameData) => void;
  onClosed: (reason?: string) => void;
};

export type BrowserPreviewOpenResult =
  | ({ ok: true } & BrowserPreviewStreamHandle)
  | { ok: false; code: string; error: string };

export type HostInfo = ProtocolHostInfo & { sshDestination?: string };
export type ClientOs = "windows" | "macos" | "linux";
export type ForwardedPort = {
  hostKey: string;
  remotePort: number;
  localPort: number;
};

export type InitialState = {
  publicKey: string;
  deviceName: string;
  language: string;
  canScanQr: boolean;
  mobile: boolean;
  canPortForward?: boolean;
  clientOs?: ClientOs;
  canSetupHost: boolean;
  canCloseToExit: boolean;
  /** Desktop Clients can show a View in a window of its own. */
  canPopout?: boolean;
  /** One id for the whole Client process, so its windows share upload sessions. */
  uploadSessionId?: string;
  hosts: HostInfo[];
  activeHostKey: string | null;
};
/** Messages between the main window and a pop-out window, as JSON text. */
export type PopoutMessageEvent =
  "native://popout-to-main" | "native://main-to-popout";
export type PopoutEvent = PopoutMessageEvent | "native://popout-payload";
export type UnifiedPushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};
export type UnifiedPushEvent =
  | { kind: "endpoint"; subscription: UnifiedPushSubscription }
  | { kind: "unregistered" }
  | {
      kind: "failed";
      reason: "action_required" | "network" | "internal" | "vapid_required";
    };
export type UnifiedPushState = {
  distributor?: string;
  subscription?: UnifiedPushSubscription;
};

export type WebSetupHost = { publicKey: string; hostName: string };
export type ListenScope = "loopback" | "any";
export type WebSetupStatus = {
  supported: boolean;
  installed: boolean;
  running: boolean;
  version?: string;
  clientVersion: string;
  updateAvailable: boolean;
  publicUrl?: string;
  listen?: string;
  bootId?: string;
  webPublicKey?: string;
  controlError?: boolean;
  hosts: WebSetupHost[];
  manualInstallDetected: boolean;
  localHost?: WebSetupHost & { connectionScope?: HostInfo["connectionScope"] };
};
export type WebSetupTarget = {
  id: string;
  kind: "local" | "ssh";
  sshDestination?: string;
  remoteUser?: string;
  webPublicKey?: string;
  publicUrl?: string;
  listen?: string;
  lastCheckedAt?: number;
  coLocatedHost?: WebSetupHost;
};
export type WebSetupLingerStatus = "enabled" | "disabled" | "unknown";
export type WebSetupRemoteEnv = {
  session: string;
  destination: string;
  ipv4Addresses?: string[];
  os: "linux" | "other";
  arch: "x64" | "arm64" | "other";
  user: string;
  systemdAvailable: boolean;
  linger: WebSetupLingerStatus;
  lingerCommand?: string;
  installed: boolean;
  running: boolean;
  manualInstallDetected: boolean;
  status?: WebSetupStatus;
  tailscale?: WebSetupTailscaleStatus;
};
export type WebSetupTailscalePersistence =
  "background" | "service" | "foreground";
export type WebSetupTailscaleStatus = {
  ipv4Addresses?: string[];
  foregroundOnlyOnTarget?: boolean;
  installed: boolean;
  loggedIn: boolean;
  backendState?: string;
  dnsName?: string;
  magicDnsEnabled?: boolean;
  httpsAvailable?: boolean;
  statusReadError?: boolean;
  serveReadError?: boolean;
  existingRules: {
    host: string;
    httpsPort: number;
    path: string;
    target: string;
    funnel: boolean;
    persistence: WebSetupTailscalePersistence;
  }[];
  otherHttpsServicesOnHost: boolean;
  funnelOnTarget: boolean;
  suggestedLocalPort: number;
  matchedRule?: {
    httpsPort: number;
    publicUrl: string;
    target: string;
    funnel: boolean;
    persistence: WebSetupTailscalePersistence;
  };
  recommendedHttpsPort: number;
  recommendedCommand?: string;
  removeCommand?: string;
};
export type WebSetupStage = "download" | "verify" | "configure" | "start";
export type WebSetupVerification =
  | "ok"
  | "different_service"
  | "funnel_blocked"
  | "tls_error"
  | "unreachable"
  | "redirect";
export type WebSetupInvite = {
  id: string;
  code: string;
  inviteUrl: string;
  expiresAt: number;
};
export type WebSetupBrowser = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
};
export type WebSetupInviteStatus = {
  status: "pending" | "registered" | "expired" | "cancelled";
  browser?: WebSetupBrowser;
};

function webSetupInvoke<T>(command: string, args?: Record<string, unknown>) {
  if (isProductWeb || mobile)
    return Promise.reject<T>(new Error("unsupported"));
  return invokeWebSetup<T>(command, args);
}

let mobile = false;
let canPortForward: boolean | undefined;
export const native = {
  openBrowserPreviewStream,
  isWebRuntime,
  isProductWeb,
  canPortForward: portForwardingSupported,
  resetRegistration: () => invoke<void>("native_reset_registration"),
  fileSaveBegin: (name: string) =>
    invoke<string | null>("native_file_save_begin", { name }),
  fileSaveWrite: (id: string, data: string) =>
    invoke<void>("native_file_save_write", { id, data }),
  fileSaveFinish: (id: string) =>
    invoke<void>("native_file_save_finish", { id }),
  fileSaveCancel: (id: string) =>
    invoke<void>("native_file_save_cancel", { id }),
  hostUninstallResult: (hostKey: string, operationId: string, remove = false) =>
    invoke<unknown>("native_host_uninstall_result", {
      hostKey,
      operationId,
      remove,
    }),
  sshUninstallResult: (session: string, receiptPath: string, remove = false) =>
    invoke<unknown>("native_ssh_uninstall_result", {
      session,
      receiptPath,
      remove,
    }),
  externalEditorsList: () =>
    invoke<ExternalEditor[]>("native_external_editors_list"),
  openInExternalEditor: (request: ExternalEditorOpenRequest) =>
    invoke<void>("native_external_editor_open", { request }),
  sshClient: () => invoke<{ available: boolean }>("native_ssh_client"),
  sshCandidates: () => invoke<string[]>("native_ssh_candidates"),
  sshConnect: (
    destination: string,
    session: string,
    purpose: import("./host-setup/ssh-events.ts").SshPurpose,
  ) =>
    invoke<import("./host-setup/ssh-events.ts").SshMachine>(
      "native_ssh_connect",
      { destination, session, purpose },
    ),
  sshInstall: (
    session: string,
    mode: import("./host-setup/ssh-events.ts").SshInstallMode,
  ) =>
    invoke<import("./host-setup/ssh-events.ts").SshInstallResult>(
      "native_ssh_install",
      { session, mode },
    ),
  sshCancel: (session: string) =>
    invoke<void>("native_ssh_cancel", { session }),
  sshAnswer: (prompt: string, answer: string | null) =>
    invoke<void>("native_ssh_answer", { prompt, answer }),
  onSshSetup: (
    fn: (event: import("./host-setup/ssh-events.ts").SshEvent) => void,
  ) =>
    listen<import("./host-setup/ssh-events.ts").SshEvent>(
      "native://ssh-setup",
      ({ payload }) => fn(payload),
    ),
  hostSetupStatus: () =>
    invoke<import("./host-setup/HostSetupDialog.tsx").LocalHost | null>(
      "native_host_setup_status",
    ),
  hostSetupInstall: (allowConnections: boolean) =>
    invoke<boolean>("native_host_setup_install", { allowConnections }),
  hostSetupInvite: () =>
    invoke<{ invite: unknown }>("native_host_setup_invite"),
  hostFirewallStatus: () =>
    invoke<boolean | null>("native_host_firewall_status"),
  hostFirewall: () => invoke<boolean>("native_host_firewall"),
  onHostSetupStage: (fn: (stage: string) => void) =>
    listen<string>("native://host-setup-stage", ({ payload }) => fn(payload)),
  onHostSetupLinger: (fn: () => void) =>
    listen<null>("native://host-setup-linger", () => fn()),
  webSetupTargetsList: (): Promise<WebSetupTarget[]> =>
    isProductWeb || mobile
      ? Promise.resolve([])
      : webSetupInvoke<WebSetupTarget[]>("native_web_setup_targets_list"),
  webSetupTargetRemove: (targetId: string) =>
    webSetupInvoke<void>("native_web_setup_target_remove", { targetId }),
  webSetupTargetUpdateDestination: (targetId: string, session: string) =>
    webSetupInvoke<
      | { updated: true; target: WebSetupTarget }
      | { conflict: "different_webui"; webPublicKey: string }
    >("native_web_setup_target_update_destination", { targetId, session }),
  webSetupVerifyPublicUrl: (publicUrl: string, expectedBootId?: string) =>
    webSetupInvoke<WebSetupVerification>("native_web_setup_verify_public_url", {
      publicUrl,
      expectedBootId,
    }),
  webSetupSshConnect: (destination: string, session: string) =>
    webSetupInvoke<WebSetupRemoteEnv>("native_web_setup_ssh_connect", {
      destination,
      session,
    }),
  webSetupSshDisconnect: (session: string) =>
    webSetupInvoke<void>("native_web_setup_ssh_disconnect", { session }),
  webSetupSshCheckEnv: (session: string) =>
    webSetupInvoke<WebSetupRemoteEnv>("native_web_setup_ssh_check_env", {
      session,
    }),
  webSetupSshTailscaleStatus: (session: string, localPort?: number) =>
    webSetupInvoke<WebSetupTailscaleStatus>(
      "native_web_setup_ssh_tailscale_status",
      { session, localPort },
    ),
  webSetupSshRegister: (session: string) =>
    webSetupInvoke<{ target: WebSetupTarget; status: WebSetupStatus }>(
      "native_web_setup_ssh_register",
      { session },
    ),
  webSetupSshInstall: (
    session: string,
    options: {
      publicUrl: string;
      localPort: number;
      accessMode: "tailscale" | "custom";
      listenScope?: ListenScope;
      targetId?: string;
    },
  ) =>
    webSetupInvoke<{
      target: WebSetupTarget;
      status: WebSetupStatus;
      linger: WebSetupLingerStatus;
      lingerCommand?: string;
    }>("native_web_setup_ssh_install", { session, options }),
  webSetupSshAction: <T = unknown>(
    session: string,
    targetId: string,
    action:
      | "status"
      | "start"
      | "stop"
      | "restart"
      | "update"
      | "change_url"
      | "add_local_host"
      | "browsers_list"
      | "browser_revoke"
      | "invite_create"
      | "invite_status"
      | "invite_cancel"
      | "uninstall",
    params?: Record<string, unknown>,
  ) =>
    webSetupInvoke<T>("native_web_setup_ssh_action", {
      session,
      targetId,
      action,
      params,
    }),
  webSetupStatus: (): Promise<WebSetupStatus> =>
    isProductWeb || mobile
      ? Promise.resolve({
          supported: false,
          installed: false,
          running: false,
          clientVersion: "",
          updateAvailable: false,
          hosts: [],
          manualInstallDetected: false,
        })
      : invoke<WebSetupStatus>("native_web_setup_status"),
  webSetupTailscaleStatus: (localPort?: number, listenScope?: ListenScope) =>
    webSetupInvoke<WebSetupTailscaleStatus>(
      "native_web_setup_tailscale_status",
      { localPort, listenScope },
    ),
  webSetupInstall: (
    publicUrl: string,
    localPort: number,
    listenScope?: ListenScope,
  ) =>
    webSetupInvoke<void>("native_web_setup_install", {
      publicUrl,
      localPort,
      listenScope,
    }),
  webSetupUpdate: () => webSetupInvoke<void>("native_web_setup_update"),
  webSetupStart: () => webSetupInvoke<void>("native_web_setup_start"),
  webSetupStop: () => webSetupInvoke<void>("native_web_setup_stop"),
  webSetupRestart: () => webSetupInvoke<void>("native_web_setup_restart"),
  webSetupChangeUrl: (publicUrl: string, listenScope?: ListenScope) =>
    webSetupInvoke<void>("native_web_setup_change_url", {
      publicUrl,
      listenScope,
    }),
  webSetupUninstall: (deleteData: boolean) =>
    webSetupInvoke<{ removeCommand?: string }>("native_web_setup_uninstall", {
      deleteData,
    }),
  webSetupVerifyUrl: () =>
    webSetupInvoke<WebSetupVerification>("native_web_setup_verify_url"),
  webSetupInviteCreate: (name?: string) =>
    webSetupInvoke<WebSetupInvite>("native_web_setup_invite_create", { name }),
  webSetupInviteStatus: (id: string) =>
    webSetupInvoke<WebSetupInviteStatus>("native_web_setup_invite_status", {
      id,
    }),
  webSetupInviteCancel: (id: string) =>
    webSetupInvoke<{ cancelled: boolean }>("native_web_setup_invite_cancel", {
      id,
    }),
  webSetupBrowsersList: () =>
    webSetupInvoke<WebSetupBrowser[]>("native_web_setup_browsers_list"),
  webSetupBrowsersRevoke: (id: string) =>
    webSetupInvoke<boolean>("native_web_setup_browsers_revoke", { id }),
  webSetupAddLocalHost: (deviceName?: string) =>
    webSetupInvoke<{ alreadyRegistered: boolean; host: WebSetupHost }>(
      "native_web_setup_add_local_host",
      { deviceName },
    ),
  onWebSetupStage: (fn: (stage: WebSetupStage) => void) =>
    isProductWeb || mobile
      ? Promise.resolve(() => {})
      : listen<WebSetupStage>("native://web-setup-stage", ({ payload }) =>
          fn(payload),
        ),
  updateOptions: () =>
    invoke<import("./updates/controller.ts").UpdateOptions | null>(
      "native_update_options",
    ),
  updateCheck: (development = false) =>
    invoke<import("./updates/controller.ts").Available | null>(
      "native_update_check",
      { development },
    ),
  updateDownload: () => invoke<void>("native_update_download"),
  updateInstall: (resume = false) =>
    invoke<string>("native_update_install", { resume }),
  updateResumeInstallation: () =>
    invoke<void>("native_update_resume_installation"),
  onUpdateConfirmation: (fn: (available: boolean) => void) =>
    listen<boolean>("native://update-confirmation", ({ payload }) =>
      fn(payload),
    ),
  onUpdateProgress: (
    fn: (progress: { received: number; total: number }) => void,
  ) =>
    listen<{ received: number; total: number }>(
      "native://update-progress",
      ({ payload }) => fn(payload),
    ),
  popoutOpen: (label: string, title: string, payload: string) =>
    invoke<void>("native_popout_open", { label, title, payload }),
  popoutFocus: (label: string) =>
    invoke<boolean>("native_popout_focus", { label }),
  popoutClose: (label: string) =>
    invoke<void>("native_popout_close", { label }),
  popoutGetPayload: (label: string) =>
    invoke<string | null>("native_popout_get_payload", { label }),
  popoutEmit: (
    targetLabel: string,
    event: PopoutMessageEvent,
    payload: string,
  ) => invoke<void>("native_popout_emit", { targetLabel, event, payload }),
  onPopoutEvent: (event: PopoutEvent, handler: (payload: string) => void) =>
    listenCurrentWindow<string>(event, ({ payload }) => handler(payload)),
  onPopoutClosed: (handler: (label: string) => void) =>
    listenCurrentWindow<string>("native://popout-closed", ({ payload }) =>
      handler(payload),
    ),
  destroyCurrentWindow: () => destroyCurrentWindow(),
  /** The handler answers whether the window may close; it is destroyed when it does. */
  onCurrentWindowCloseRequested: (handler: () => Promise<boolean> | boolean) =>
    onCurrentWindowCloseRequested(handler),
  isWindowMaximized: () => invoke<boolean>("plugin:window|is_maximized"),
  minimizeWindow: () => invoke<void>("plugin:window|minimize"),
  toggleMaximizeWindow: () => invoke<void>("plugin:window|toggle_maximize"),
  closeWindow: () => invoke<void>("plugin:window|close"),
  onWindowChrome: (
    fn: (state: {
      maximized: boolean;
      hover: boolean;
      pressed: boolean;
    }) => void,
  ) =>
    listenCurrentWindow<{
      maximized: boolean;
      hover: boolean;
      pressed: boolean;
    }>("native://window-chrome", ({ payload }) => fn(payload)),
  clientOptions: (closeToExit: boolean, open: string, exit: string) =>
    invoke<void>("native_client_options", { closeToExit, open, exit }),
  notificationPermission: () =>
    invoke<string>("native_notification_permission"),
  requestNotificationPermission: () =>
    invoke<string>("native_notification_request_permission"),
  clearRepeatedOutput: (hostKey: string, id: number) =>
    invoke<void>("native_clear_repeated_output", { hostKey, id }),
  notify: (
    notification: import("@iori/protocol").CliNotification & {
      repeatedOutput?: boolean;
    },
  ) => invoke<void>("native_notify", { notification }),
  unifiedPush: {
    distributors: () =>
      mobile
        ? invoke<{ id: string; name: string }[]>(
            "native_unifiedpush_distributors",
          )
        : Promise.resolve([]),
    register: (distributor: string) =>
      mobile
        ? invoke<void>("native_unifiedpush_register", { distributor })
        : Promise.resolve(),
    unregister: () =>
      mobile
        ? invoke<void>("native_unifiedpush_unregister")
        : Promise.resolve(),
    state: () =>
      mobile
        ? invoke<UnifiedPushState>("native_unifiedpush_state")
        : Promise.resolve<UnifiedPushState>({}),
  },
  onUnifiedPush: async (fn: (event: UnifiedPushEvent) => void) => {
    if (!mobile) return () => {};
    const stop = await listen<UnifiedPushEvent>(
      "native://unifiedpush",
      ({ payload }) => fn(payload),
    );
    try {
      await invoke<UnifiedPushState>("native_unifiedpush_state", {
        events: true,
      });
    } catch (error) {
      stop();
      throw error;
    }
    return () => {
      stop();
      void invoke("native_unifiedpush_state", { events: false });
    };
  },
  backgroundConnection: (enabled: boolean, title: string, body: string) =>
    invoke<void>("native_background_connection", { enabled, title, body }),
  onNotification: async (
    fn: (target: import("@iori/protocol").CliNotificationTarget) => void,
  ) => {
    const receive = async () => {
      const targets = await invoke<
        import("@iori/protocol").CliNotificationTarget[]
      >("native_take_notifications");
      for (const target of targets) fn(target);
    };
    const stop = await listen(
      "native://notification-pending",
      () => void receive().catch(() => undefined),
    );
    try {
      await receive();
      return stop;
    } catch (error) {
      stop();
      throw error;
    }
  },
  terminalOpen: (connectionId: string, streamId: string, json: string) =>
    timeStartupRequest(
      "terminal.open",
      invoke<void>("native_terminal_open", { connectionId, streamId, json }),
    ),
  terminalWrite: (streamId: string, json: string) =>
    invoke<void>("native_terminal_write", { streamId, json }),
  terminalAcknowledge: (streamId: string, sequence?: number) =>
    invoke<void>(
      "native_terminal_acknowledge",
      sequence === undefined ? { streamId } : { streamId, sequence },
    ),
  terminalDetach: (streamId: string) =>
    invoke<void>("native_terminal_detach", { streamId }),
  onTerminalFrame: (
    fn: (value: {
      connectionId: string;
      streamId: string;
      json: string;
      sequence?: number;
    }) => void,
  ) =>
    listen<{
      connectionId: string;
      streamId: string;
      json: string;
      sequence?: number;
    }>("native://terminal-frame", ({ payload }) => fn(payload)),
  onTerminalEnded: (
    fn: (value: {
      connectionId: string;
      streamId: string;
      reason?: string | null;
    }) => void,
  ) =>
    listen<{ connectionId: string; streamId: string; reason?: string | null }>(
      "native://terminal-ended",
      ({ payload }) => fn(payload),
    ),
  clipboardContent: async (): Promise<ClipboardContent> => {
    const bytes = await invoke<ClipboardContent | ArrayBuffer>(
      "native_clipboard_content",
    );
    if (!(bytes instanceof ArrayBuffer)) return bytes;
    // Native Clients return encoded image bytes.
    const header = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
    const matches = (signature: number[], offset = 0) =>
      signature.every((byte, index) => header[offset + index] === byte);
    let extension: "png" | "jpg" | "webp" | "gif";
    let type: string;
    if (matches([137, 80, 78, 71, 13, 10, 26, 10])) {
      extension = "png";
      type = "image/png";
    } else if (matches([255, 216, 255])) {
      extension = "jpg";
      type = "image/jpeg";
    } else if (matches([82, 73, 70, 70]) && matches([87, 69, 66, 80], 8)) {
      extension = "webp";
      type = "image/webp";
    } else if (
      matches([71, 73, 70, 56, 55, 97]) ||
      matches([71, 73, 70, 56, 57, 97])
    ) {
      extension = "gif";
      type = "image/gif";
    } else {
      throw new Error("Unknown image format");
    }
    return { images: [new File([bytes], `clipboard.${extension}`, { type })] };
  },
  clipboardRead: () => invoke<string>("native_clipboard_read"),
  clipboardWrite: (text: string) =>
    invoke<void>("native_clipboard_write", { text }),
  showKeyboard: () => invoke<void>("native_show_keyboard"),
  openWindowsOptionalFeatures: () =>
    invoke<void>("native_open_windows_optional_features"),
  openUrl: (url: string) => invoke<void>("native_open_url", { url }),
  revealInFileManager: (path: string, openDirectory = false) =>
    invoke<void>("native_reveal_in_file_manager", { path, openDirectory }),
  onBack,
  /** A View's own saved state, such as the reading position in a file. */
  loadView: <T>(scope: string) =>
    invoke<T | null>("native_load_view", { scope }),
  saveView: (scope: string, value: unknown) =>
    invoke<void>("native_save_view", { scope, value }),
  loadWorkspaceLayout: <T>(scopeKey: string) =>
    invoke<T | null>("native_load_workspace_layout", { scopeKey }),
  saveWorkspaceLayout: (scopeKey: string, layout: unknown) =>
    invoke<void>("native_save_workspace_layout", { scopeKey, layout }),
  fontFamilies: () => invoke<string[]>("native_font_families"),
  loadClientPreferences: <T>() =>
    invoke<T | null>("native_load_client_preferences"),
  saveClientPreferences: (preferences: unknown) =>
    invoke<void>("native_save_client_preferences", { preferences }),
  initial: async () => {
    const state = await timeStartupRequest(
      "client.initial",
      invoke<InitialState>("native_initial_state"),
    );
    mobile = state.mobile;
    canPortForward = state.canPortForward;
    return state;
  },
  saveHost: (host: HostInfo, select = false) =>
    invoke<void>("native_save_host", { host, select }),
  connect: (host: HostInfo) =>
    timeStartupRequest(
      "host.connect",
      invoke<{ connectionId: string }>("native_connect", {
        publicKey: host.publicKey,
        addresses: host.addresses,
        relay:
          host.connectionScope === "loopback" ? null : (host.relay ?? null),
      }),
    ),
  request: (connectionId: string, json: string, cancelKey?: string) =>
    invoke<string>("native_request", { connectionId, json, cancelKey }),
  cancelStream: (streamId: string) =>
    invoke<void>("native_cancel_stream", { streamId }),
  subscribe: (connectionId: string, json: string, cancelKey?: string) =>
    invoke<{ subscriptionId: string }>("native_subscribe", {
      connectionId,
      json,
      cancelKey,
    }),
  disconnect: (connectionId: string) =>
    invoke<void>("native_disconnect", { connectionId }),
  scan: () => invoke<string>("native_scan_qr"),
  onStream: (
    fn: (value: {
      connectionId: string;
      subscriptionId: string;
      json: string;
    }) => void,
  ) =>
    listen<{ connectionId: string; subscriptionId: string; json: string }>(
      "native://stream",
      ({ payload }) => fn(payload),
    ),
  onConnectionRoute: (
    fn: (value: {
      hostKey: string;
      connectionId: string;
      route: "direct" | "relay" | null;
    }) => void,
  ) =>
    listen<{
      hostKey: string;
      connectionId: string;
      route: "direct" | "relay" | null;
    }>("native://connection-route", (event) => fn(event.payload)),
  onDisconnected: (
    fn: (value: { connectionId: string; reason: string }) => void,
  ) =>
    listen<{ connectionId: string; reason: string }>(
      "native://disconnected",
      ({ payload }) => fn(payload),
    ),
  onWebReconnected: (fn: () => void) =>
    listen<void>("native://web-reconnected", fn),
  webPresence: (presence: {
    visible: boolean;
    hostKey?: string;
    terminalId?: string;
    teamId?: string;
  }) => invoke<void>("native_web_presence", presence),
  onSubscriptionEnded: (
    fn: (value: { connectionId: string; subscriptionId: string }) => void,
  ) =>
    listen<{ connectionId: string; subscriptionId: string }>(
      "native://subscription-ended",
      ({ payload }) => fn(payload),
    ),
  onForeground: (fn: (foreground: boolean) => void) =>
    listenCurrentWindow<{ foreground: boolean }>(
      "native://foreground",
      ({ payload }) => fn(payload.foreground),
    ),
};

export function startPortForward(
  hostKey: string,
  remotePort: number,
): Promise<ForwardedPort> {
  return invoke<ForwardedPort>("native_port_forward_start", {
    hostKey,
    remotePort,
  });
}

export function stopPortForward(
  hostKey: string,
  remotePort: number,
): Promise<void> {
  return invoke<void>("native_port_forward_stop", { hostKey, remotePort });
}

export function listPortForwards(): Promise<ForwardedPort[]> {
  return invoke<ForwardedPort[]>("native_port_forward_list");
}

/** Product Web cannot listen on the browser device's loopback address. */
export function portForwardingSupported(): boolean {
  return !isProductWeb && (canPortForward ?? !mobile);
}
