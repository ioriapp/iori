import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clipboardEventContent,
  readWebClipboard,
  type ClipboardContent,
} from "./terminal-clipboard.ts";
import { createTerminalPaste, type PasteState } from "./terminal-paste.ts";

const file = new File(["image"], "one.png", { type: "image/png" });
const clipboardItem = (values: Record<string, Blob>) => ({
  types: Object.keys(values),
  getType: async (type: string) => values[type]!,
});

test("clipboard text wins even when the image is in an earlier item", async () => {
  const items = [
    clipboardItem({ "image/png": file }),
    clipboardItem({ "text/plain": new Blob(["message"]) }),
  ];
  assert.deepEqual(
    await readWebClipboard(true, {
      clipboard: { read: async () => items },
    }),
    { text: "message" },
  );
  assert.deepEqual(clipboardEventContent("message", [file]), {
    text: "message",
  });
});

test("read one supported image per clipboard item and ignore unrelated files", async () => {
  const content = await readWebClipboard(true, {
    clipboard: {
      read: async () => [
        clipboardItem({ "image/jpeg": file, "image/png": file }),
        clipboardItem({ "image/webp": file }),
      ],
    },
  });
  assert.ok("images" in content);
  assert.deepEqual(
    content.images.map((item) => item.type),
    ["image/jpeg", "image/webp"],
  );
  assert.deepEqual(
    clipboardEventContent("", [new File(["txt"], "readme.txt"), file]),
    { images: [file] },
  );
});

test("only a confirmed clipboard denial suggests changing browser settings", async () => {
  let reads = 0;
  const clipboard = {
    read: async () => {
      reads++;
      throw new DOMException("no access", "NotAllowedError");
    },
  };
  assert.deepEqual(await readWebClipboard(false, { clipboard }), {
    error: "Connect over HTTPS to use the clipboard.",
  });
  assert.equal(reads, 0);
  assert.deepEqual(await readWebClipboard(true, { clipboard }), {
    error: "Could not read the clipboard.",
  });
  assert.deepEqual(
    await readWebClipboard(true, {
      clipboard,
      permissions: { query: async () => ({ state: "denied" }) },
    }),
    { error: "Allow clipboard access in your browser settings." },
  );
});

test("one paste owns the clipboard read and all image transfers until completion", async () => {
  let reads = 0;
  let uploads = 0;
  const writes: Promise<string>[] = [];
  const states: PasteState[] = [];
  let finishUpload!: (paths: string[]) => void;
  const transfer = new Promise<string[]>((resolve) => {
    finishUpload = resolve;
  });
  const paste = createTerminalPaste(
    () => ({
      readOnly: false,
      input: {
        id: "first",
        bracketed: false,
        send: (data) => writes.push(data),
        upload: () => {
          uploads++;
          return transfer;
        },
      },
    }),
    async (): Promise<ClipboardContent> => {
      reads++;
      return { images: [file, file] };
    },
    (state) => states.push(state),
  );
  paste.start();
  paste.start();
  await Promise.resolve();
  paste.start({ images: [file] });
  assert.equal(reads, 1);
  assert.equal(uploads, 1);
  finishUpload(["/tmp/1.png ", "/tmp/2.png "]);
  assert.deepEqual(await Promise.all(writes), ["/tmp/1.png /tmp/2.png "]);
  assert.equal(states.at(-1)?.busy, undefined);
  paste.start({ text: "from the event" });
  assert.equal(await writes.at(-1), "from the event");
  assert.equal(reads, 1);
});

test("an image waits for its original batch view, without editing the draft or sending to another view", async () => {
  let visible = true,
    connected = false;
  const drafts: string[] = [];
  const writes: Promise<string>[] = [];
  const paste = createTerminalPaste(
    () =>
      visible
        ? {
            readOnly: false,
            draft: (text) => drafts.push(text),
            input: connected
              ? {
                  id: "restored",
                  bracketed: false,
                  send: (data) => writes.push(data),
                  upload: async () => ["/tmp/original.png "],
                }
              : undefined,
          }
        : undefined,
    async () => ({ text: "" }),
    () => {},
  );
  paste.start({ images: [file] });
  connected = true;
  paste.flush();
  paste.flush();
  assert.deepEqual(await Promise.all(writes), ["/tmp/original.png "]);
  assert.deepEqual(drafts, []);
  connected = false;
  paste.start({ images: [file] });
  visible = false;
  paste.flush();
  visible = connected = true;
  paste.flush();
  assert.equal(writes.length, 1);
});
