import { createECDH, randomBytes } from "node:crypto";
import type { App } from "./test.ts";
import { expect, type Locator, type Page } from "@playwright/test";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CliNotification } from "../../../packages/protocol/src/index.ts";

export function textContrast(target: Locator) {
  return target.evaluate((match) => {
    // Convert the actual theme colors (including OKLCH) to sRGB for WCAG.
    const context = document.createElement("canvas").getContext("2d")!;
    const luminance = (color: string) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b] = Array.from(
        context.getImageData(0, 0, 1, 1).data,
        (byte) => {
          const c = byte / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        },
      );
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    };
    const background = luminance(getComputedStyle(match).backgroundColor);
    const text = luminance(
      getComputedStyle(match.firstElementChild ?? match).color,
    );
    return (
      (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05)
    );
  });
}

/** Read the reference row once. Match other tabs against it with toHaveCSS. */
export function selectionStyle(active: Locator) {
  return active.evaluate((row) => {
    const style = getComputedStyle(row);
    const marker = getComputedStyle(row, "::before");
    return {
      top: style.borderTopLeftRadius,
      bottom: style.borderBottomLeftRadius,
      width: marker.width,
      left: marker.left,
      color: marker.backgroundColor,
    };
  });
}

/** The product browser acknowledges output only after xterm applies it. */
export function observeWebTerminal(page: Page) {
  let displayed = "";
  page.on("websocket", (socket) => {
    const streams = new Map<string, Map<number, string>>();
    socket.on("framereceived", ({ payload }) => {
      if (
        typeof payload !== "string" ||
        !payload.includes("native://terminal-frame")
      )
        return;
      const { event, payload: frame } = JSON.parse(payload);
      if (event !== "native://terminal-frame") return;
      const message = JSON.parse(frame.json);
      if (message.kind !== "terminal.output") return;
      const stream = streams.get(frame.streamId) ?? new Map<number, string>();
      stream.set(frame.sequence, message.data);
      streams.set(frame.streamId, stream);
    });
    socket.on("framesent", ({ payload }) => {
      if (
        typeof payload !== "string" ||
        !payload.includes("native_terminal_acknowledge")
      )
        return;
      const { command, args } = JSON.parse(payload);
      if (command !== "native_terminal_acknowledge") return;
      const stream = streams.get(args.streamId);
      if (!stream) return;
      for (const [sequence, text] of stream) {
        if (sequence <= args.sequence) {
          displayed += text;
          stream.delete(sequence);
        }
      }
    });
  });
  return (text: string) => expect.poll(() => displayed).toContain(text);
}

/** Observe the development native boundary; no OS notification is displayed. */
export async function notificationRequests(page: Page) {
  const requests: CliNotification[] = [];
  await page.exposeBinding(
    "ioriObserveNotification",
    (_source, notification) => {
      requests.push(notification as CliNotification);
    },
  );
  await page.addInitScript(() => {
    window.addEventListener("iori:notification-request", (event) => {
      void (
        window as unknown as {
          ioriObserveNotification(value: unknown): Promise<void>;
        }
      ).ioriObserveNotification((event as CustomEvent).detail);
    });
  });
  return {
    async expectRequests(expected: Partial<CliNotification>[]) {
      await expect.poll(() => requests).toMatchObject(expected);
      expect(requests).toHaveLength(expected.length);
    },
  };
}

/** Observe the native file manager request, without opening an OS window. */
export async function fileManagerReveals(page: Page) {
  type Reveal = { path: string; openDirectory: boolean };
  const requests: Reveal[] = [];
  await page.exposeBinding(
    "ioriObserveFileManagerReveal",
    (_source, reveal) => {
      requests.push(reveal as Reveal);
    },
  );
  await page.addInitScript(() => {
    window.addEventListener("iori:reveal-in-file-manager", (event) => {
      void (
        window as unknown as {
          ioriObserveFileManagerReveal(value: unknown): Promise<void>;
        }
      ).ioriObserveFileManagerReveal((event as CustomEvent).detail);
    });
  });
  return {
    async expectRequests(expected: Reveal[]) {
      await expect.poll(() => requests).toEqual(expected);
    },
  };
}

/** Supply the OS file picker boundary, retaining the Client's real save calls. */
export async function chooseSaveDestination(page: Page, path: string | null) {
  let completed = false;
  let aborted = false;
  const names: string[] = [];
  await page.exposeBinding("ioriChooseSaveFile", (_source, name: string) => {
    names.push(name);
    return path !== null;
  });
  await page.exposeBinding("ioriAbortSaveFile", () => {
    aborted = true;
  });
  await page.exposeBinding("ioriSaveFile", async (_source, bytes: number[]) => {
    if (path === null) throw new Error("No destination selected");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.from(bytes));
    completed = true;
  });
  await page.addInitScript(() => {
    const picker = window as unknown as {
      ioriChooseSaveFile(name: string): Promise<boolean>;
      ioriSaveFile(bytes: number[]): Promise<void>;
      ioriAbortSaveFile(): Promise<void>;
    };
    Object.defineProperty(window, "showSaveFilePicker", {
      value: async ({ suggestedName }: { suggestedName: string }) => {
        if (!(await picker.ioriChooseSaveFile(suggestedName)))
          throw new DOMException("Cancelled", "AbortError");
        return {
          createWritable: async () => {
            const chunks: BlobPart[] = [];
            return {
              write: async (bytes: Uint8Array) => {
                chunks.push(new Uint8Array(bytes));
              },
              close: async () => {
                const bytes = await new Blob(chunks).arrayBuffer();
                await picker.ioriSaveFile(Array.from(new Uint8Array(bytes)));
              },
              abort: () => picker.ioriAbortSaveFile(),
            };
          },
        };
      },
    });
  });
  return {
    async expectNames(expected: string[]) {
      await expect.poll(() => names).toEqual(expected);
    },
    async expectAborted() {
      await expect.poll(() => aborted).toBe(true);
      expect(completed).toBe(false);
    },
    async contents() {
      if (path === null) throw new Error("No destination selected");
      await expect.poll(() => completed).toBe(true);
      return readFile(path);
    },
  };
}

/** Observe requests at the bridge, including cases where no ZIP should start. */
export function observeZipRequests(page: Page) {
  const methods: string[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string" || !payload.includes("files.zip."))
        return;
      const request = JSON.parse(payload) as {
        command: string;
        args: { json: string };
      };
      if (request.command !== "native_request") return;
      const { method } = JSON.parse(request.args.json) as { method: string };
      if (method.startsWith("files.zip.")) methods.push(method);
    });
  });
  return {
    methods,
    async expectRequest(method: string) {
      await expect.poll(() => methods).toContain(method);
    },
  };
}

export async function putClipboardImage(page: Page, png: Buffer) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async (bytes) => {
    await navigator.clipboard.write([
      new ClipboardItem({
        "image/png": new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      }),
    ]);
  }, Array.from(png));
}

export async function centeredDialogFrame(dialog: Locator, top = 0) {
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const viewport = dialog.page().viewportSize()!;
  const frame = (await dialog.boundingBox())!;
  expect(frame.x + frame.width / 2).toBe(viewport.width / 2);
  expect(frame.y + frame.height / 2).toBe((top + viewport.height) / 2);
  return frame;
}

export async function buttonTargetSize(target: Locator) {
  return target.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const after = getComputedStyle(el, "::after");
    return {
      width: Math.max(rect.width, parseFloat(after.minWidth) || 0),
      height: Math.max(rect.height, parseFloat(after.minHeight) || 0),
    };
  });
}

async function touchTarget(target: Locator) {
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

export async function swipeToEarlierOutput(target: Locator) {
  const box = await touchTarget(target);
  const page = target.page();
  const session = await page.context().newCDPSession(page);
  try {
    const x = box.x + box.width / 2;
    const start = box.y + box.height / 4;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y: start }],
    });
    for (let step = 1; step <= 12; step++) {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: start + ((box.height / 2) * step) / 12 }],
      });
    }
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await session.detach();
  }
}

export async function longPress(target: Locator) {
  const box = await touchTarget(target);
  const page = target.page();
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    // Sortable rows open on release; other rows open their menu while held.
    await expect(
      page.locator('[data-sidebar-sorting="true"], [role="menu"]'),
    ).not.toHaveCount(0);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } finally {
    await session.detach();
  }
}

// Androidだけを通信の中継で再現し、本物のHostからの応答を記録する。
export async function unifiedPushAndroid(page: Page, app: App) {
  const key = createECDH("prime256v1");
  key.generateKeys();
  const subscription = {
    endpoint: "https://push.example.test/iori",
    keys: {
      p256dh: key.getPublicKey().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    },
  };
  const received: { params: unknown; response: unknown }[] = [];
  let foreground: ((value: boolean) => void) | undefined;
  let disconnects = 0;
  let saved: { distributor?: string; subscription?: typeof subscription } = {};
  await page.routeWebSocket(
    new URL(app.url).searchParams.get("iori-bridge")!,
    (route) => {
      foreground = (value) =>
        route.send(
          JSON.stringify({
            event: "native://foreground",
            payload: { foreground: value },
          }),
        );
      const server = route.connectToServer();
      const requests = new Map<number, unknown>();
      route.onMessage((data) => {
        const request = JSON.parse(String(data)) as {
          id: number;
          command: string;
          args: { distributor?: string; json?: string };
        };
        const respond = (result?: unknown) =>
          route.send(JSON.stringify({ id: request.id, result }));
        if (request.command === "native_disconnect") disconnects++;
        if (request.command === "native_unifiedpush_distributors")
          return respond([{ id: "io.heckel.ntfy", name: "ntfy" }]);
        if (request.command === "native_unifiedpush_state")
          return respond(saved);
        if (request.command === "native_unifiedpush_register") {
          saved = { distributor: request.args.distributor, subscription };
          respond();
          route.send(
            JSON.stringify({
              event: "native://unifiedpush",
              payload: { kind: "endpoint", subscription },
            }),
          );
          return;
        }
        if (request.command === "native_unifiedpush_unregister") {
          saved = {};
          return respond();
        }
        if (request.command === "native_request" && request.args.json) {
          const message = JSON.parse(request.args.json) as {
            method: string;
            params: unknown;
          };
          if (message.method === "notifications.push.set")
            requests.set(request.id, message.params);
        }
        server.send(data);
      });
      server.onMessage((data) => {
        const response = JSON.parse(String(data)) as {
          id?: number;
          result?: string;
        };
        if (response.id !== undefined && requests.has(response.id)) {
          received.push({
            params: requests.get(response.id),
            response: JSON.parse(response.result!),
          });
          requests.delete(response.id);
        }
        route.send(data);
      });
    },
  );
  return {
    background() {
      foreground?.(false);
    },
    async expectDisconnected() {
      await expect.poll(() => disconnects).toBeGreaterThan(0);
    },
    async expectRegistrationFailure() {
      await expect
        .poll(() => received)
        .toContainEqual({
          params: {
            subscription,
            language: "en",
            waiting: true,
            done: true,
            repeatedOutput: false,
          },
          response: expect.objectContaining({ ok: false }),
        });
    },
    async expectUnregistered() {
      await expect.poll(() => app.pushSettings()).toEqual([]);
    },
    async expectRegistered() {
      await expect
        .poll(() => received)
        .toContainEqual({
          params: {
            subscription,
            language: "en",
            waiting: true,
            done: true,
            repeatedOutput: false,
          },
          response: expect.objectContaining({ ok: true }),
        });
      await expect
        .poll(() => app.pushSettings())
        .toContainEqual({
          subscription,
          language: "en",
          waiting: true,
          done: true,
          repeatedOutput: false,
        });
    },
  };
}
