import {
  BROWSER_PREVIEW_FRAME_JPEG,
  BROWSER_PREVIEW_FRAME_JSON,
  hostPath,
  parseBrowserPreviewClientMessage,
  type BrowserPreviewOpenResponse,
  type BrowserPreviewOpenStream,
} from "@iori/protocol";
import type { HostServices } from "../handlers/context.ts";
import { writeStreamFrame, type Session } from "../host-transport.ts";
import type { NativeBiStream } from "../native.ts";
import type { Channel } from "./session-manager.ts";

function parseOpen(value: unknown): BrowserPreviewOpenStream | undefined {
  const open = value as BrowserPreviewOpenStream;
  if (
    !open ||
    open.kind !== "browser-preview" ||
    (open.sessionId !== undefined &&
      (typeof open.sessionId !== "string" || !open.sessionId)) ||
    (open.url !== undefined && typeof open.url !== "string") ||
    (open.colorScheme !== "light" && open.colorScheme !== "dark")
  )
    return;
  const resize = parseBrowserPreviewClientMessage({
    ...open.viewport,
    type: "resize",
    pageId: "open",
  });
  if (resize?.type !== "resize") return;
  const { width, height, deviceScaleFactor, mobile } = resize;
  try {
    return {
      ...open,
      worktreePath: hostPath(open.worktreePath, "worktreePath"),
      viewport: { width, height, deviceScaleFactor, mobile },
    };
  } catch {
    return;
  }
}

export async function handlePreviewStream(
  host: Pick<HostServices, "browserPreview" | "uninstalling"> & {
    store: Pick<HostServices["store"], "isRegistered">;
  },
  session: Pick<Session, "publicKey" | "closed"> & { connection: object },
  stream: NativeBiStream,
  frame: unknown,
  readFrame: () => Promise<unknown | undefined>,
) {
  const manager = host.browserPreview;
  const ready = Promise.withResolvers<void>();
  let writes = ready.promise;
  let done = false;
  function detach() {
    if (done) return;
    done = true;
    manager.detach(session.connection, channel);
    void stream.stop(0).catch(() => undefined);
  }
  const channel: Channel = {
    connection: session.connection,
    key: session.publicKey,
    send(data) {
      if (done) return;
      const jpeg = data instanceof Uint8Array;
      const payload = jpeg ? data : Buffer.from(JSON.stringify(data));
      const bytes = Buffer.allocUnsafe(payload.length + 5);
      bytes.writeUInt32BE(payload.length + 1);
      bytes[4] = jpeg ? BROWSER_PREVIEW_FRAME_JPEG : BROWSER_PREVIEW_FRAME_JSON;
      bytes.set(payload, 5);
      writes = writes.then(() => stream.write(bytes)).catch(detach);
    },
    end: detach,
  };
  try {
    const open = parseOpen(frame);
    let response: BrowserPreviewOpenResponse;
    if (!host.store.isRegistered(channel.key))
      response = { ok: false, code: "unauthorized", error: "unauthorized" };
    else if (host.uninstalling)
      response = { ok: false, code: "uninstalling", error: "uninstalling" };
    else if (!open)
      response = { ok: false, code: "invalid_url", error: "invalid_url" };
    else response = await manager.open(channel, open);
    await writeStreamFrame(stream, response);
    ready.resolve();
    if (!response.ok || session.closed) return;
    void stream.stopped().then(detach, detach);
    while (!done) {
      const message = parseBrowserPreviewClientMessage(await readFrame());
      if (!message || done) break;
      // A CDP command may wait for the very dialog response coming next.
      const command = manager.message(channel, response.sessionId, message);
      if (message.type === "closeSession") {
        await command;
        break;
      }
      void command.catch(() => undefined);
    }
  } finally {
    detach();
    ready.resolve();
    await writes;
    await stream.finish().catch(() => undefined);
  }
}
