import { MAX_FRAME_BYTES, type TerminalSummary } from "@iori/protocol";
import { randomUuid } from "../random-uuid.ts";
import { terminalImageExtension } from "./terminal-clipboard.ts";
import { terminalRequest } from "./terminal-api.ts";
import { terminalDropText } from "./terminal-drop-path.ts";

export async function sendTerminalImages(
  target: { connectionId: string; summary: TerminalSummary },
  images: File[],
): Promise<string[]> {
  const paths: string[] = [];
  for (const blob of images) {
    const extension = terminalImageExtension(blob);
    if (!extension || !blob.size) throw new Error("Unknown image format");
    const imageId = randomUuid();
    // Leave room for JSON metadata and base64's 4/3 expansion in a 4 MiB frame.
    const chunkBytes = Math.floor(MAX_FRAME_BYTES / 2 / 3) * 3;
    for (let offset = 0; offset < blob.size; offset += chunkBytes) {
      const chunk = blob.slice(offset, offset + chunkBytes);
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve((reader.result as string).split(",")[1]!);
        reader.readAsDataURL(chunk);
      });
      const result = await terminalRequest(
        target.connectionId,
        "terminal.image.write",
        {
          terminalId: target.summary.id,
          imageId,
          extension,
          data,
          first: offset === 0,
          last: offset + chunk.size === blob.size,
        },
      );
      if (result.path) {
        const text = terminalDropText(
          result.path,
          undefined,
          target.summary.shell,
        );
        if (text !== undefined) paths.push(text);
      }
    }
  }
  return paths;
}
