import type {
  BrowserPreviewAgentActionKind,
  BrowserPreviewAgentPermission,
  TerminalSummary,
  BrowserPreviewDiagnostics,
  BrowserPreviewOpenResponse,
} from "@iori/protocol";
import { samePath } from "../host-path.ts";
import type { BrowserPreviewStrings } from "./types.ts";

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

// フレームの寸法は CSS px。JPEG のピクセル数やデバイス倍率には依存しない。
export function previewLayout(area: Size, frame: Size, zoom: number) {
  const scale =
    Math.min(area.width / frame.width, area.height / frame.height) * zoom;
  const width = frame.width * scale,
    height = frame.height * scale;
  return {
    width,
    height,
    scale,
    left: Math.max(0, (area.width - width) / 2),
    top: Math.max(0, (area.height - height) / 2),
  };
}

export function previewPoint(
  point: Point,
  layout: ReturnType<typeof previewLayout>,
  frame: Size,
  scroll: Point,
) {
  const clamp = (value: number, size: number) =>
    Math.max(0, Math.min(size - 1, value / layout.scale));
  return {
    x: clamp(point.x + scroll.x - layout.left, frame.width),
    y: clamp(point.y + scroll.y - layout.top, frame.height),
  };
}

const zoomSteps = [0.5, 0.75, 1, 1.25, 1.5, 2];
export function stepPreviewZoom(zoom: number, increase: boolean) {
  if (increase)
    return zoomSteps.find((step) => step > zoom) ?? Math.floor(zoom) + 1;
  if (zoom > 2) return Math.ceil(zoom) - 1;
  return zoomSteps.filter((step) => step < zoom).at(-1) ?? zoom / 2;
}

export function compactPreviewAddress(address: string) {
  return address.split(/[?#]/u, 1)[0]!;
}

type PreviewErrorCode =
  | Extract<BrowserPreviewOpenResponse, { ok: false }>["code"]
  | BrowserPreviewDiagnostics["kind"];

export function previewErrorMessage(s: BrowserPreviewStrings, code?: string) {
  const messages: Record<string, string> = {
    session_limit: s.sessionLimit,
    launch_failed: s.launchFailed,
    installing: s.installing,
    uninstalling: s.uninstalling,
    not_installed: s.notInstalled,
    invalid_url: s.invalid,
    session_expired: s.ended,
    unauthorized: s.unauthorized,
    missing_libraries: s.missingLibraries,
    sandbox_unavailable: s.sandboxUnavailable,
    browser_blocked: s.browserBlocked,
    download_failed: s.downloadFailed,
    disk_full: s.diskFull,
    verification_failed: s.verificationFailed,
    unsupported_platform: s.unsupportedPlatform,
  } satisfies Record<PreviewErrorCode, string>;
  return code && Object.hasOwn(messages, code) ? messages[code]! : s.failed;
}

export function previewCapacity(bytes: number) {
  const mb = bytes / 1_000_000;
  return mb >= 1000
    ? Number((mb / 1000).toFixed(1)) + " GB"
    : Number(mb.toFixed(1)) + " MB";
}

// ブラウザにより、最後の input が compositionend の前後どちらにも届く。
export type CompositionState = { composing: boolean; committed?: string };
export function previewTextInput(
  state: CompositionState,
  event: "compositionstart" | "compositionend" | "input",
  text: string,
): { state: CompositionState; insert?: string } {
  if (event === "compositionstart") return { state: { composing: true } };
  if (event === "compositionend")
    return {
      state: { composing: false, committed: text },
      insert: text || undefined,
    };
  if (state.composing) return { state };
  return {
    state: { composing: false },
    insert: text && text !== state.committed ? text : undefined,
  };
}

export const previewPermissions = {
  view: "View only",
  control: "View and control",
} satisfies Record<BrowserPreviewAgentPermission, string>;

export const previewActionLabels = {
  inspect: "Page inspection",
  click: "Click",
  fill: "Input",
  press: "Key input",
  scroll: "Scroll",
  reload: "Reload",
  viewport: "Viewport width",
  errors: "Errors",
  screenshot: "Screenshot",
} satisfies Record<BrowserPreviewAgentActionKind, string>;

export function previewTimeLeft(
  expiresAt: number,
  now: number,
  t: (key: string) => string,
) {
  const minutes = Math.max(0, Math.ceil((expiresAt - now) / 60_000));
  return t("{minutes}m left").replace("{minutes}", String(minutes));
}

export function previewAgents(
  terminals: TerminalSummary[],
  worktreePath: string,
) {
  return terminals.filter(
    (terminal) =>
      terminal.cli &&
      terminal.state === "running" &&
      !terminal.cliResumePending &&
      !terminal.teamPreviousParent &&
      !terminal.setup &&
      !!terminal.worktreePath &&
      samePath(terminal.worktreePath, worktreePath),
  );
}

// 共有中は最初の指を保留し、ピンチ後に残った指やドラッグの続きもページへ送らない。
export type PreviewGesture = "pending" | "pinch" | "pan" | "consumed";
export function sharedTouch(
  current: PreviewGesture | undefined,
  action: "down" | "move" | "up" | "cancel",
  fingers: number,
  zoom = 1,
): { gesture?: PreviewGesture; takeover: boolean } {
  const gesture = fingers > 1 ? "pinch" : (current ?? "pending");
  if (gesture === "pending" && action === "move" && zoom > 1)
    return { gesture: "pan", takeover: false };
  const released = action === "up" || action === "cancel";
  const takeover =
    gesture === "pending" && (action === "up" || action === "move");
  return {
    gesture:
      released && fingers === 1 ? undefined : takeover ? "consumed" : gesture,
    takeover,
  };
}
