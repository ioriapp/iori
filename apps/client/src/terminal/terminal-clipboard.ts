import {
  isTerminalImageExtension,
  type TerminalImageExtension,
} from "@iori/protocol";

export type ClipboardContent =
  { text: string } | { images: File[] } | { error: string };

const mimeExtensions: Record<string, TerminalImageExtension> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "image/bmp": "bmp",
};

export function terminalImageExtension(file: File) {
  const extension =
    mimeExtensions[file.type.toLowerCase()] ??
    file.name.match(/\.([^.]+)$/u)?.[1]?.toLowerCase();
  return isTerminalImageExtension(extension) ? extension : undefined;
}

export function clipboardEventContent(
  text: string,
  files: File[],
): ClipboardContent {
  if (text) return { text };
  const images = files.filter(terminalImageExtension);
  return images.length ? { images } : { text: "" };
}

type Browser = {
  clipboard?: {
    read?: () => Promise<Pick<ClipboardItem, "types" | "getType">[]>;
    readText?: () => Promise<string>;
  };
  permissions?: {
    query: (
      permission: PermissionDescriptor,
    ) => Promise<Pick<PermissionStatus, "state">>;
  };
};

// Only an explicit button press needs the asynchronous Clipboard API.
export async function readWebClipboard(
  secure: boolean,
  browser: Browser,
): Promise<ClipboardContent> {
  if (!secure) return { error: "Connect over HTTPS to use the clipboard." };
  const unavailable = { error: "Could not read the clipboard." };
  try {
    const clipboard = browser.clipboard;
    if (!clipboard?.read)
      return clipboard?.readText
        ? { text: await clipboard.readText() }
        : unavailable;
    const items = await clipboard.read();
    for (const item of items) {
      if (!item.types.includes("text/plain")) continue;
      const text = await (await item.getType("text/plain")).text();
      if (text) return { text };
    }
    const images: File[] = [];
    for (const item of items) {
      // Several MIME types on a single item describe the same image.
      const type = item.types.find((type) =>
        Object.hasOwn(mimeExtensions, type),
      );
      if (!type) continue;
      const image = await item.getType(type);
      if (image.size)
        images.push(
          new File([image], `clipboard.${mimeExtensions[type]}`, { type }),
        );
    }
    return images.length ? { images } : { text: "" };
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") {
      // A missing user gesture or a background tab can raise the same error.
      try {
        const permission = await browser.permissions?.query({
          name: "clipboard-read" as PermissionName,
        });
        if (permission?.state === "denied")
          return { error: "Allow clipboard access in your browser settings." };
      } catch {
        // Some browsers do not expose clipboard permissions.
      }
    }
    return unavailable;
  }
}
