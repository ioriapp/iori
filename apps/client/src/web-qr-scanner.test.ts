import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import QRCode from "qrcode";
import { inviteQrSegments, inviteToText, type Invite } from "@iori/protocol";
import {
  canUseWebQrScanner,
  readBrowserInvitationQr,
  scanWebQrInvitation,
  webQrCameraError,
} from "./web-qr-scanner.ts";

const invite: Invite = {
  version: 1,
  hostKey: "ab".repeat(32),
  addresses: ["192.0.2.3:49171", "[2001:db8::1]:49171"],
  secret: Buffer.alloc(32, 1).toString("base64url"),
  expiresAt: 2_000_000_000_000,
  hostName: "開発用 PC",
};
const value = inviteToText(invite);

test("ブラウザ招待のQRコードは同じiori-webのルートにある招待リンクだけを受け付ける", () => {
  const origin = "https://web.example:8443";
  const read = (text: string) => readBrowserInvitationQr(text, origin);
  for (const text of [
    value,
    "plain-code",
    "/#invite=code",
    origin + "/?invite=code",
    origin + "/wrong#invite=code",
    origin + "/#invite=",
    origin + "/#invite=%20",
    "https://example.org/",
  ])
    assert.equal(read(text), "invalid");
  for (const address of [
    "http://web.example:8443",
    "https://web.example",
    "https://web.example:8443@other.example",
  ])
    assert.equal(read(address + "/#invite=code"), "other-origin");
  assert.deepEqual(read(origin + "/#invite=a-B_c&lang=ja"), { code: "a-B_c" });
});

function browser(t: TestContext, BarcodeDetector?: unknown) {
  const page = { isSecureContext: true, BarcodeDetector };
  const tracks = [{ stop: t.mock.fn() }, { stop: t.mock.fn() }];
  const stream = { getTracks: () => tracks };
  const mediaDevices = { getUserMedia: async () => stream };
  const device: { mediaDevices?: Partial<typeof mediaDevices> } = {
    mediaDevices,
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
  Object.defineProperty(globalThis, "navigator", {
    value: device,
    configurable: true,
  });
  Object.assign(globalThis, { window: page });
  t.after(() => {
    Object.defineProperty(globalThis, "navigator", original);
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });
  const video = { srcObject: null, play: async () => {} } as HTMLVideoElement;
  const controller = new AbortController();
  const scan = () => scanWebQrInvitation(video, controller.signal, () => {});
  const assertReleased = () => {
    for (const track of tracks) assert.equal(track.stop.mock.callCount(), 1);
    assert.equal(video.srcObject, null);
  };
  return {
    page,
    device,
    mediaDevices,
    video,
    controller,
    scan,
    assertReleased,
  };
}

test("Web の QR コード読み取りは Secure Context でカメラ API を使えるときだけ有効になる", (t) => {
  const { page, device } = browser(t);
  assert.equal(canUseWebQrScanner(), true);
  page.isSecureContext = false;
  assert.equal(canUseWebQrScanner(), false);
  page.isSecureContext = true;
  device.mediaDevices = {};
  assert.equal(canUseWebQrScanner(), false);
  delete device.mediaDevices;
  assert.equal(canUseWebQrScanner(), false);
});

test("カメラの権限拒否・起動失敗・HTTPS が必要な場合で案内を区別する", (t) => {
  const { page } = browser(t);
  for (const name of ["NotAllowedError", "PermissionDeniedError"])
    assert.equal(
      webQrCameraError(new DOMException("", name)),
      "Allow camera access in your browser settings, or paste the invitation instead.",
    );
  for (const name of ["NotFoundError", "NotReadableError", "AbortError"])
    assert.equal(
      webQrCameraError(new DOMException("", name)),
      "Could not start the camera. Paste the invitation instead.",
    );
  page.isSecureContext = false;
  assert.equal(
    webQrCameraError(new DOMException("", "NotAllowedError")),
    "Camera QR scanning requires HTTPS. Paste the invitation instead.",
  );
});

test("BarcodeDetector で読み取った QR コードのうち Host の招待だけを返し、カメラを解放する", async (t) => {
  class Detector {
    static async getSupportedFormats() {
      return ["qr_code"];
    }
    async detect(source: HTMLVideoElement) {
      assert.equal(source, video);
      return [{ rawValue: "https://example.test/" }, { rawValue: value }];
    }
  }
  const { video, scan, assertReleased } = browser(t, Detector);
  assert.deepEqual(await scan(), { value, invite });
  assertReleased();
});

// Render the same segments as the Host invitation screen, using an in-memory canvas.
async function invitationFrame(video: HTMLVideoElement) {
  let image: ImageData;
  const context = {
    createImageData(width: number, height: number) {
      return { width, height, data: new Uint8ClampedArray(width * height * 4) };
    },
    clearRect() {},
    putImageData(data: ImageData) {
      image = data;
      Object.assign(video, {
        videoWidth: data.width,
        videoHeight: data.height,
      });
    },
  };
  await QRCode.toCanvas(
    { getContext: () => context },
    inviteQrSegments(invite),
  );
  const reader = {
    drawImage(source: HTMLVideoElement) {
      assert.equal(source, video);
    },
    getImageData: () => image,
  };
  Object.assign(globalThis, {
    document: { createElement: () => ({ getContext: () => reader }) },
  });
}

test("BarcodeDetector による検出に失敗したときは jsqr に切り替える", async (t) => {
  class FailingDetector {
    static async getSupportedFormats() {
      return ["qr_code"];
    }
    async detect() {
      throw new Error("Detection failed");
    }
  }
  const { video, scan, assertReleased } = browser(t, FailingDetector);
  await invitationFrame(video);
  assert.deepEqual(await scan(), { value, invite });
  assertReleased();
});

test("BarcodeDetector がないブラウザでも jsqr で Host の招待画像を読み取る", async (t) => {
  const { video, scan, assertReleased } = browser(t);
  await invitationFrame(video);
  assert.deepEqual(await scan(), { value, invite });
  assertReleased();
});

test("カメラの使用許可を待つ間にキャンセルした場合も後から届く全トラックを停止する", async (t) => {
  const { mediaDevices, controller, scan, assertReleased } = browser(t);
  let allow!: () => void;
  const permission = new Promise<void>((resolve) => {
    allow = resolve;
  });
  const open = mediaDevices.getUserMedia;
  mediaDevices.getUserMedia = async () => {
    await permission;
    return open();
  };
  const pending = scan();
  controller.abort();
  allow();
  assert.equal(await pending, undefined);
  assertReleased();
});
