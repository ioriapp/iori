import { inviteFromText, type Invite } from "@iori/protocol";

export function canUseWebQrScanner() {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

export const webQrHttpsRequired =
  "Camera QR scanning requires HTTPS. Paste the invitation instead.";

export function webQrCameraError(error: unknown) {
  if (!window.isSecureContext) return webQrHttpsRequired;
  const name =
    error && typeof error === "object" && "name" in error
      ? error.name
      : undefined;
  return name === "NotAllowedError" || name === "PermissionDeniedError"
    ? "Allow camera access in your browser settings, or paste the invitation instead."
    : "Could not start the camera. Paste the invitation instead.";
}

type QrDetector = {
  detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};

async function browserDetector() {
  const { BarcodeDetector } = window as Window & {
    BarcodeDetector?: {
      getSupportedFormats(): Promise<string[]>;
      new (options: { formats: string[] }): QrDetector;
    };
  };
  try {
    if (
      BarcodeDetector &&
      (await BarcodeDetector.getSupportedFormats()).includes("qr_code")
    )
      return new BarcodeDetector({ formats: ["qr_code"] });
  } catch {
    // Some browsers expose the API without a working detector.
  }
}

async function canvasDecoder() {
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Canvas unavailable");
  return (video: HTMLVideoElement) => {
    const { videoWidth: width, videoHeight: height } = video;
    if (!width || !height) return [];
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    const code = jsQR(image.data, width, height);
    return code ? [code.data] : [];
  };
}

async function createWebQrDecoder() {
  let detector = await browserDetector();
  let decode: Awaited<ReturnType<typeof canvasDecoder>> | undefined;
  return async (video: HTMLVideoElement) => {
    if (detector) {
      try {
        return (await detector.detect(video)).map((code) => code.rawValue);
      } catch {
        detector = undefined;
      }
    }
    decode ??= await canvasDecoder();
    return decode(video);
  };
}

function nextFrame(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const ready = () => {
      signal.removeEventListener("abort", cancel);
      resolve();
    };
    const videoFrames = typeof video.requestVideoFrameCallback === "function";
    const frame = videoFrames
      ? video.requestVideoFrameCallback(ready)
      : requestAnimationFrame(ready);
    const cancel = () => {
      if (videoFrames) video.cancelVideoFrameCallback(frame);
      else cancelAnimationFrame(frame);
      resolve();
    };
    signal.addEventListener("abort", cancel, { once: true });
  });
}

export function readBrowserInvitationQr(value: string, origin: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "invalid";
  }
  if (url.pathname !== "/" || !/^https?:$/.test(url.protocol)) return "invalid";
  const code = new URLSearchParams(url.hash.slice(1)).get("invite")?.trim();
  if (!code) return "invalid";
  if (url.origin !== origin) return "other-origin";
  return { code };
}

export type WebQrStatus = "scanning" | "invalid" | "other-origin";
export type WebQrResult =
  { value: string; invite: Invite } | { code: string } | { error: string };

export async function scanWebQrInvitation(
  video: HTMLVideoElement,
  signal: AbortSignal,
  onStatus: (status: WebQrStatus) => void,
  mode: "host" | "browser" = "host",
): Promise<WebQrResult | undefined> {
  let stream: MediaStream | undefined;
  const release = () => {
    if (!stream) return;
    for (const track of stream.getTracks()) track.stop();
    if (video.srcObject === stream) video.srcObject = null;
    stream = undefined;
  };
  let playing = false;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    // Permission may arrive after the dialog has already closed.
    if (signal.aborted) return;
    signal.addEventListener("abort", release, { once: true });
    video.srcObject = stream;
    await video.play();
    if (signal.aborted) return;
    playing = true;
    let status: WebQrStatus = "scanning";
    onStatus(status);
    const decode = await createWebQrDecoder();
    while (!signal.aborted) {
      const values = await decode(video);
      if (signal.aborted) return;
      let warning: WebQrStatus = "invalid";
      for (const value of values) {
        if (mode === "browser") {
          const result = readBrowserInvitationQr(value, location.origin);
          if (typeof result !== "string") return result;
          if (result === "other-origin") warning = result;
          continue;
        }
        try {
          return { value, invite: inviteFromText(value) };
        } catch {
          // A frame can contain both an unrelated QR code and a Host invitation.
        }
      }
      if (values.length && warning !== status) {
        status = warning;
        onStatus(status);
      }
      await nextFrame(video, signal);
    }
  } catch (error) {
    if (!signal.aborted)
      return {
        error: playing
          ? "Could not read the QR code. Paste the invitation instead."
          : webQrCameraError(error),
      };
  } finally {
    signal.removeEventListener("abort", release);
    release();
  }
}
