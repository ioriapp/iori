import { execFile } from "node:child_process";
import { hostname as systemHostname } from "node:os";
import { promisify } from "node:util";
import { MAX_DISPLAY_NAME_CODE_POINTS } from "@iori/protocol";

function truncateHostName(text: string): string {
  const points = [...text];
  if (points.length <= MAX_DISPLAY_NAME_CODE_POINTS) return text;

  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let prefix = "";
  let remaining = MAX_DISPLAY_NAME_CODE_POINTS;
  for (const { segment } of segmenter.segment(text)) {
    const length = [...segment].length;
    if (length > remaining) break;
    prefix += segment;
    remaining -= length;
  }
  // The first grapheme alone can exceed the protocol limit.
  return (
    prefix || points.slice(0, MAX_DISPLAY_NAME_CODE_POINTS).join("")
  ).trim();
}

export function sanitizeAutoHostName(
  raw: string | undefined,
): string | undefined {
  const text = raw?.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "").trim();
  if (!text) return undefined;
  const candidate = truncateHostName(text);
  return /[^\s\p{Cf}]/u.test(candidate) ? candidate : undefined;
}

async function macComputerName(): Promise<string> {
  const { stdout } = await promisify(execFile)(
    "/usr/sbin/scutil",
    ["--get", "ComputerName"],
    { encoding: "buffer", timeout: 2000 },
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(stdout);
}

export async function resolveDefaultHostName({
  platform = process.platform,
  hostname = systemHostname,
  readMacComputerName = macComputerName,
}: {
  platform?: NodeJS.Platform;
  hostname?: () => string;
  readMacComputerName?: () => Promise<string | undefined>;
} = {}): Promise<string> {
  if (platform === "darwin") {
    try {
      const computerName = sanitizeAutoHostName(await readMacComputerName());
      if (computerName) return computerName;
    } catch {
      // ComputerName may be unavailable. Fall back to the local hostname.
    }
  }

  const fallback =
    platform === "darwin" ? "Mac" : platform === "win32" ? "Windows" : "Linux";
  try {
    const raw = hostname();
    return (
      sanitizeAutoHostName(
        platform === "darwin" ? raw.replace(/\.local$/iu, "") : raw,
      ) ?? fallback
    );
  } catch {
    return fallback;
  }
}
