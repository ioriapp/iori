import type { ClipboardContent } from "./terminal-clipboard.ts";
import { pasteData, pasteImagePaths } from "./terminal-paste-data.ts";

type PasteInput = {
  id: string;
  bracketed: boolean;
  send: (data: Promise<string>) => void;
  upload: (files: File[]) => Promise<string[]>;
};

type PasteTarget = {
  readOnly: boolean;
  draft?: (text: string) => void;
  input?: PasteInput;
};

export type PasteState = {
  busy?: "reading" | "waiting" | "sending";
  error?: string;
};

/** One per Host and Terminal. current() disappears when the view is left. */
export function createTerminalPaste(
  current: () => PasteTarget | undefined,
  read: () => Promise<ClipboardContent>,
  update: (state: PasteState) => void,
) {
  let busy = false;
  let waiting: File[] | undefined;
  function finish(error?: string) {
    busy = false;
    update({ error });
    return "";
  }
  async function upload(input: PasteInput, files: File[]) {
    update({ busy: "sending" });
    try {
      const paths = await input.upload(files);
      if (paths.length !== files.length)
        return finish("Could not send the image.");
      finish();
      return pasteImagePaths(paths, input.bracketed);
    } catch {
      return finish("Could not send the image.");
    }
  }

  // A photo picker may return before the foreground connection and the
  // Terminal snapshot. Wait only for images that have never been sent.
  function flush() {
    if (!waiting) return;
    const target = current();
    if (target && !target.readOnly && !target.input) return;
    const files = waiting;
    waiting = undefined;
    if (!target) return finish();
    if (target.readOnly || !target.input)
      return finish("Could not send the image.");
    target.input.send(upload(target.input, files));
  }

  function start(content?: ClipboardContent) {
    const target = current();
    if (!target || busy) return;
    if (!target.draft && !target.input && !(content && "images" in content))
      return;
    busy = true;
    const apply = (value: ClipboardContent) => {
      const active = current();
      if (!active) return finish();
      if ("error" in value) return finish(value.error);
      if ("text" in value) {
        if (!value.text) return finish("No text or images to paste.");
        if (target.draft) {
          active.draft?.(value.text);
          return finish();
        }
        finish();
        return pasteData(value.text, !!target.input?.bracketed);
      }
      if (target.input && !target.draft) {
        if (active.input?.id !== target.input.id)
          return finish("Could not send the image.");
        return upload(target.input, value.images);
      }
      waiting = value.images;
      update({ busy: "waiting" });
      flush();
      return "";
    };

    // Reserve the live stream write before reading. A following key (notably
    // Enter) must not overtake the data or be sent to a replacement stream.
    if (!content) update({ busy: "reading" });
    const result = content
      ? Promise.resolve(apply(content))
      : read().then(apply, () => finish("Could not read the clipboard."));
    if (target.input && !target.draft) target.input.send(result);
  }

  return { start, flush };
}
