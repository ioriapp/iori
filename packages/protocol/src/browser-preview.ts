import * as v from "valibot";
import {
  FrameError,
  emptyParams,
  identifier,
  integer,
  method,
  pathSchema,
  schema,
} from "./primitives.ts";

export const BROWSER_PREVIEW_FRAME_JSON = 0x01;
export const BROWSER_PREVIEW_FRAME_JPEG = 0x02;
export const BROWSER_PREVIEW_MAX_FRAME_BYTES = 1_048_576;
export const BROWSER_PREVIEW_JPEG_HEADER_BYTES = 10;

type JpegFrame = {
  frameId: number;
  width: number;
  height: number;
  deviceScaleFactor: number;
  jpegBytes: Uint8Array;
};

const maxFrameId = 0xffff_ffff;
const maxUint16 = 0xffff;

function checkPayloadLength(length: number): void {
  if (
    length <= BROWSER_PREVIEW_JPEG_HEADER_BYTES ||
    length > BROWSER_PREVIEW_MAX_FRAME_BYTES
  )
    throw new FrameError("Invalid browser preview JPEG payload length");
}

function checkDimensions(
  width: number,
  height: number,
  scaleX100: number,
): void {
  for (const value of [width, height, scaleX100]) {
    if (!Number.isInteger(value) || value < 1 || value > maxUint16)
      throw new FrameError("Invalid browser preview JPEG dimensions or scale");
  }
}

// 外側の長さと種別を除いたペイロード。ヘッダーの整数はすべてビッグエンディアン。
export function encodeBrowserPreviewJpegFrame({
  frameId,
  width,
  height,
  deviceScaleFactor,
  jpegBytes,
}: JpegFrame): Uint8Array {
  const length = BROWSER_PREVIEW_JPEG_HEADER_BYTES + jpegBytes.byteLength;
  checkPayloadLength(length);
  if (!Number.isInteger(frameId) || frameId < 0 || frameId > maxFrameId)
    throw new FrameError("Invalid browser preview frame ID");
  const scaleX100 = Math.round(deviceScaleFactor * 100);
  checkDimensions(width, height, scaleX100);
  const payload = new Uint8Array(length);
  const header = new DataView(payload.buffer);
  header.setUint32(0, frameId);
  header.setUint16(4, width);
  header.setUint16(6, height);
  header.setUint16(8, scaleX100);
  payload.set(jpegBytes, BROWSER_PREVIEW_JPEG_HEADER_BYTES);
  return payload;
}

export function decodeBrowserPreviewJpegFrame(payload: Uint8Array): JpegFrame {
  checkPayloadLength(payload.byteLength);
  const header = new DataView(
    payload.buffer,
    payload.byteOffset,
    BROWSER_PREVIEW_JPEG_HEADER_BYTES,
  );
  const width = header.getUint16(4);
  const height = header.getUint16(6);
  const scaleX100 = header.getUint16(8);
  checkDimensions(width, height, scaleX100);
  return {
    frameId: header.getUint32(0),
    width,
    height,
    deviceScaleFactor: scaleX100 / 100,
    jpegBytes: payload.subarray(BROWSER_PREVIEW_JPEG_HEADER_BYTES),
  };
}

type NormalizedUrl =
  | {
      ok: true;
      url: string;
      origin: string;
      hostname: string;
      port: number;
      isLoopback: boolean;
    }
  | {
      ok: false;
      reason:
        | "invalid_url"
        | "forbidden_scheme"
        | "credentials_not_allowed"
        | "invalid_port";
    };

export function normalizeBrowserPreviewUrl(input: string): NormalizedUrl {
  let address = input.trim();
  if (/^\d+$/u.test(address)) address = "localhost:" + address;
  if (
    /^(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?:[:/?#]|$)/iu.test(address)
  ) {
    address = "http://" + address;
  }
  const scheme = /^([a-z][a-z\d+.-]*):/iu.exec(address)?.[1]?.toLowerCase();
  if (!scheme) return { ok: false, reason: "invalid_url" };
  if (scheme !== "http" && scheme !== "https")
    return { ok: false, reason: "forbidden_scheme" };

  let url: URL;
  try {
    url = new URL(address);
  } catch {
    // URL はポートの範囲外と、その他の構文エラーを同じ例外で返す。
    const authority = address
      .replace(/^https?:[/\\]*/iu, "")
      .split(/[/\\?#]/u, 1)[0]!;
    const host = authority.slice(authority.lastIndexOf("@") + 1);
    const port = /^(?:\[[^\]]+\]|[^:]+):([^:]*)$/u.exec(host)?.[1];
    if (port !== undefined && (!/^\d+$/u.test(port) || Number(port) > 65535))
      return { ok: false, reason: "invalid_port" };
    return { ok: false, reason: "invalid_url" };
  }
  if (url.username || url.password)
    return { ok: false, reason: "credentials_not_allowed" };
  if (url.port === "0") return { ok: false, reason: "invalid_port" };
  if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1";
  const { hostname } = url;
  return {
    ok: true,
    url: url.href,
    origin: url.origin,
    hostname,
    port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80,
    isLoopback:
      hostname === "localhost" ||
      hostname === "[::1]" ||
      /^127(?:\.\d+){3}$/u.test(hostname),
  };
}

function parseOrNull<S extends v.GenericSchema>(
  definition: S,
  value: unknown,
): v.InferOutput<S> | null {
  const result = v.safeParse(definition, value, { abortEarly: true });
  return result.success ? result.output : null;
}

// Host の状態では、読み取れない任意項目だけを無視する。
function optionalField<S extends v.GenericSchema>(definition: S) {
  return v.fallback(v.optional(definition), undefined);
}

const source = v.picklist(["system", "managed"]);
const platform = v.picklist([
  "linux-x64",
  "linux-arm64",
  "win32-x64",
  "darwin-arm64",
  "unsupported",
]);
const installStage = v.picklist([
  "downloading",
  "verifying",
  "extracting",
  "checking",
  "canceling",
]);
const state = v.picklist(["not_installed", "installing", "ready", "error"]);
const detectedBrowser = v.object({
  id: identifier,
  name: identifier,
  path: identifier,
  version: optionalField(v.string()),
  managedByOs: optionalField(v.boolean()),
});
const diagnostics = v.object({
  kind: v.picklist([
    "missing_libraries",
    "sandbox_unavailable",
    "browser_blocked",
    "launch_failed",
    "download_failed",
    "disk_full",
    "verification_failed",
    "unsupported_platform",
  ]),
  message: v.string(),
  missingLibraries: optionalField(v.array(v.string())),
  suggestedCommand: optionalField(v.string()),
  sandboxReason: optionalField(
    v.picklist(["root", "apparmor", "container", "other"]),
  ),
  executablePath: optionalField(v.string()),
  canAllowNoSandbox: optionalField(v.boolean()),
  missingJapaneseFont: optionalField(v.boolean()),
});
const activeSession = v.object({
  sessionId: identifier,
  worktreePath: identifier,
  url: v.string(),
  title: optionalField(v.string()),
  clientLabel: optionalField(v.string()),
});
const agentPermission = v.picklist(["view", "control"]);
const agentActionKind = v.picklist([
  "inspect",
  "click",
  "fill",
  "press",
  "scroll",
  "reload",
  "viewport",
  "errors",
  "screenshot",
]);
const shareStopReason = v.picklist([
  "user_stopped",
  "user_took_over",
  "expired",
  "navigation",
  "agent_exited",
  "agent_stopped",
  "session_closed",
  "page_error",
]);
const shareSummary = v.object({
  shareId: identifier,
  // activeSessions と同じ表示用 ID を使い、再接続用の ID は含めない。
  displaySessionId: identifier,
  worktreePath: identifier,
  origin: identifier,
  terminalId: identifier,
  agentLabel: v.string(),
  permission: agentPermission,
  status: v.picklist(["idle", "acting"]),
  lastAction: optionalField(agentActionKind),
  expiresAt: integer(0),
  includesPriorErrors: v.boolean(),
});
const errorSummary = v.object({
  id: integer(1),
  at: integer(0),
  kind: v.picklist([
    "console_error",
    "exception",
    "request_failed",
    "http_error",
  ]),
  message: v.string(),
  status: optionalField(integer(100, 599)),
  method: optionalField(v.string()),
  url: optionalField(v.string()),
  source: optionalField(v.string()),
});
const bytes = optionalField(integer(0));
const status = v.object({
  state,
  platform,
  source: optionalField(source),
  browserName: optionalField(v.string()),
  browserVersion: optionalField(v.string()),
  browserPath: optionalField(v.string()),
  diskUsageBytes: bytes,
  managedDownloadBytes: bytes,
  managedExtractedBytes: bytes,
  detectedBrowsers: v.array(detectedBrowser),
  allowNoSandbox: v.boolean(),
  installProgress: optionalField(
    v.object({
      stage: installStage,
      downloadedBytes: bytes,
      totalBytes: bytes,
      canCancel: v.boolean(),
    }),
  ),
  diagnostics: optionalField(diagnostics),
  activeSessions: v.array(activeSession),
  // 旧 Host で省略された場合は閲覧のみとして扱う。
  defaultAgentPermission: optionalField(agentPermission),
  activeShares: optionalField(v.array(shareSummary)),
  maxSessions: integer(1),
  profileDataBytes: bytes,
  fontBundleInstalled: optionalField(v.boolean()),
});

export type BrowserPreviewSource = v.InferOutput<typeof source>;
export type BrowserPreviewPlatform = v.InferOutput<typeof platform>;
export type BrowserPreviewInstallStage = v.InferOutput<typeof installStage>;
export type BrowserPreviewState = v.InferOutput<typeof state>;
export type DetectedSystemBrowser = v.InferOutput<typeof detectedBrowser>;
export type BrowserPreviewDiagnostics = v.InferOutput<typeof diagnostics>;
export type BrowserPreviewActiveSessionSummary = v.InferOutput<
  typeof activeSession
>;
export type BrowserPreviewAgentPermission = v.InferOutput<
  typeof agentPermission
>;
export type BrowserPreviewAgentActionKind = v.InferOutput<
  typeof agentActionKind
>;
export type BrowserPreviewShareStopReason = v.InferOutput<
  typeof shareStopReason
>;
export type BrowserPreviewShareSummary = v.InferOutput<typeof shareSummary>;
export type BrowserPreviewErrorSummary = v.InferOutput<typeof errorSummary>;
export type BrowserPreviewStatus = v.InferOutput<typeof status>;

export function parseBrowserPreviewStatus(
  value: unknown,
): BrowserPreviewStatus | null {
  return parseOrNull(status, value);
}

const originPermission = {
  origin: identifier,
  scope: v.picklist(["tab", "worktree"]),
};
const port = integer(1, 65_535);
const statusResult = schema(status);
export const browserPreviewMethods = {
  "browserPreview.status": method(emptyParams, statusResult),
  "browserPreview.install": method(
    v.object({ source, browserPath: v.optional(pathSchema) }),
    statusResult,
  ),
  "browserPreview.cancelInstall": method(emptyParams, statusResult),
  "browserPreview.uninstall": method(
    v.object({ force: v.optional(v.boolean()) }),
    schema(v.object({ status, closedSessions: integer(0) })),
  ),
  "browserPreview.setAllowNoSandbox": method(
    v.object({ allow: v.boolean() }),
    statusResult,
  ),
  "browserPreview.recheck": method(emptyParams, statusResult),
  "browserPreview.clearData": method(
    v.object({ worktreePath: v.optional(pathSchema) }),
    schema(v.object({ status })),
  ),
  "browserPreview.probePorts": method(
    v.object({ worktreePath: pathSchema }),
    schema(
      v.object({
        assignedRange: v.optional(v.object({ start: port, end: port })),
        listeningPorts: v.array(port),
      }),
    ),
  ),
  "browserPreview.allowOrigin": method(
    v.object({ sessionId: identifier, ...originPermission }),
    schema(v.object({ ok: v.literal(true) })),
  ),
  "browserPreview.setDefaultAgentPermission": method(
    v.object({ permission: agentPermission }),
    statusResult,
  ),
  "browserPreview.shareInfo": method(
    v.object({ sessionId: identifier }),
    schema(
      v.object({
        origin: v.string(),
        pageGeneration: integer(0),
        canShare: v.boolean(),
        reason: v.optional(
          v.picklist([
            "not_ready",
            "no_origin",
            "already_shared",
            "error_page",
            "worktree_already_shared",
          ]),
        ),
        priorErrors: v.array(errorSummary),
        activeShare: v.optional(shareSummary),
      }),
    ),
  ),
  "browserPreview.startShare": method(
    v.object({
      sessionId: identifier,
      terminalId: identifier,
      permission: agentPermission,
      includePriorErrors: v.boolean(),
      expectedOrigin: identifier,
      expectedPageGeneration: integer(0),
    }),
    schema(v.object({ share: shareSummary })),
  ),
  "browserPreview.stopShare": method(
    v.object({ shareId: identifier }),
    schema(v.object({ ok: v.literal(true) })),
  ),
};

const viewport = v.object({
  width: integer(1, maxUint16),
  height: integer(1, maxUint16),
  deviceScaleFactor: v.pipe(
    v.number(),
    v.minValue(0.01),
    v.maxValue(maxUint16 / 100),
  ),
  mobile: v.boolean(),
});
const colorScheme = v.picklist(["light", "dark"]);
export type BrowserPreviewViewport = v.InferOutput<typeof viewport>;
export type BrowserPreviewColorScheme = v.InferOutput<typeof colorScheme>;
export type BrowserPreviewOpenStream = {
  kind: "browser-preview";
  sessionId?: string;
  worktreePath: string;
  url?: string;
  viewport: BrowserPreviewViewport;
  colorScheme: BrowserPreviewColorScheme;
};
export type BrowserPreviewOpenResponse =
  | {
      ok: true;
      sessionId: string;
      pageId: string;
      url: string;
      title: string;
      canGoBack: boolean;
      canGoForward: boolean;
      reattached: boolean;
    }
  | {
      ok: false;
      code:
        | "not_installed"
        | "installing"
        | "launch_failed"
        | "session_limit"
        | "invalid_url"
        | "unauthorized"
        | "uninstalling"
        | "session_expired";
      error: string;
    };

const pageId = identifier;
const finite = v.pipe(v.number(), v.finite());
const coordinates = { x: finite, y: finite };
const modifiers = v.optional(integer(0));
const clientMessage = v.variant("type", [
  v.object({ type: v.literal("navigate"), pageId, url: identifier }),
  v.object({ type: v.literal("reload"), pageId }),
  v.object({ type: v.literal("stop"), pageId }),
  v.object({ type: v.literal("goBack"), pageId }),
  v.object({ type: v.literal("goForward"), pageId }),
  v.object({ type: v.literal("resize"), pageId, ...viewport.entries }),
  v.object({ type: v.literal("setColorScheme"), pageId, colorScheme }),
  v.object({ type: v.literal("setActive"), pageId, active: v.boolean() }),
  v.object({
    type: v.literal("mouse"),
    pageId,
    action: v.picklist(["move", "down", "up"]),
    ...coordinates,
    button: v.optional(v.picklist(["left", "middle", "right", "none"])),
    buttons: v.optional(integer(0)),
    clickCount: v.optional(integer(0)),
    modifiers,
  }),
  v.object({
    type: v.literal("wheel"),
    pageId,
    ...coordinates,
    deltaX: finite,
    deltaY: finite,
    modifiers,
  }),
  v.object({
    type: v.literal("touch"),
    pageId,
    action: v.picklist(["start", "move", "end", "cancel"]),
    points: v.array(
      v.object({
        id: integer(0),
        ...coordinates,
        radiusX: v.optional(finite),
        radiusY: v.optional(finite),
        force: v.optional(finite),
      }),
    ),
    modifiers,
  }),
  v.object({
    type: v.literal("key"),
    pageId,
    action: v.picklist(["down", "up", "char"]),
    key: v.string(),
    code: v.string(),
    text: v.optional(v.string()),
    keyCode: v.optional(integer(0)),
    modifiers,
    repeat: v.optional(v.boolean()),
  }),
  v.object({ type: v.literal("insertText"), pageId, text: v.string() }),
  v.object({ type: v.literal("copySelection"), pageId, requestId: identifier }),
  v.object({ type: v.literal("pasteText"), pageId, text: v.string() }),
  v.object({
    type: v.literal("dialogResponse"),
    pageId,
    dialogId: identifier,
    accept: v.boolean(),
    promptText: v.optional(v.string()),
  }),
  v.object({
    type: v.literal("chooseSelect"),
    pageId,
    selectId: identifier,
    selectedIndex: integer(0),
  }),
  v.object({ type: v.literal("dismissSelect"), pageId, selectId: identifier }),
  v.object({ type: v.literal("allowOrigin"), pageId, ...originPermission }),
  v.object({ type: v.literal("takeover"), pageId }),
  v.object({
    type: v.literal("frameAck"),
    pageId,
    frameId: integer(0, maxFrameId),
  }),
  v.object({ type: v.literal("closeSession") }),
]);
export type BrowserPreviewClientMessage = v.InferOutput<typeof clientMessage>;
export function parseBrowserPreviewClientMessage(
  value: unknown,
): BrowserPreviewClientMessage | null {
  return parseOrNull(clientMessage, value);
}

const rect = v.optional(
  v.object({ ...coordinates, width: finite, height: finite }),
);
const serverMessage = v.variant("type", [
  v.object({
    type: v.literal("share"),
    pageId,
    share: v.optional(shareSummary),
    stoppedReason: v.optional(shareStopReason),
  }),
  v.object({
    type: v.literal("agentViewport"),
    pageId,
    mode: v.picklist(["auto", "desktop", "mobile"]),
    width: viewport.entries.width,
    height: viewport.entries.height,
    mobile: viewport.entries.mobile,
  }),
  v.object({
    type: v.literal("state"),
    pageId,
    url: v.string(),
    title: v.string(),
    loading: v.boolean(),
    canGoBack: v.boolean(),
    canGoForward: v.boolean(),
    error: v.optional(
      v.object({
        code: identifier,
        message: v.string(),
        address: v.optional(v.string()),
      }),
    ),
  }),
  v.object({
    type: v.literal("focus"),
    pageId,
    editable: v.boolean(),
    inputType: v.optional(v.string()),
    inputMode: v.optional(v.string()),
    enterKeyHint: v.optional(v.string()),
    rect,
  }),
  v.object({
    type: v.literal("selectPopup"),
    pageId,
    selectId: identifier,
    options: v.array(
      v.object({
        index: integer(0),
        label: v.string(),
        disabled: v.optional(v.boolean()),
      }),
    ),
    selectedIndex: integer(-1),
    rect,
  }),
  v.object({
    type: v.literal("blocked"),
    pageId,
    origin: v.string(),
    kind: v.picklist(["local_port", "private_network", "forbidden"]),
    canAllow: v.boolean(),
  }),
  v.object({
    type: v.literal("dialog"),
    pageId,
    dialogId: identifier,
    dialogType: v.picklist(["alert", "confirm", "prompt", "beforeunload"]),
    message: v.string(),
    defaultPrompt: v.optional(v.string()),
    origin: v.string(),
  }),
  v.object({
    type: v.literal("notice"),
    pageId,
    kind: v.picklist([
      "download_blocked",
      "file_chooser_blocked",
      "popup_blocked",
    ]),
  }),
  v.object({
    type: v.literal("copyResult"),
    pageId,
    requestId: identifier,
    text: v.string(),
  }),
  v.object({ type: v.literal("crashed"), pageId, reason: v.string() }),
  v.object({
    type: v.literal("expired"),
    reason: v.picklist(["idle", "uninstalled", "worktree_removed", "closed"]),
  }),
]);
export type BrowserPreviewServerMessage = v.InferOutput<typeof serverMessage>;
export function parseBrowserPreviewServerMessage(
  value: unknown,
): BrowserPreviewServerMessage | null {
  return parseOrNull(serverMessage, value);
}
