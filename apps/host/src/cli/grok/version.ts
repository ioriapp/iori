export function isGrokBuildUnifiedVersion(
  rawVersion: string | undefined,
): boolean {
  return (
    rawVersion !== undefined &&
    (/^\s*grok\s+(?:[2-9]|\d{2,})(?:\.|$)/imu.test(rawVersion) ||
      /^\s*grok\b.*\[unified\]/imu.test(rawVersion))
  );
}

export async function matchesGrokCommand(
  command: string,
  readVersion: () => Promise<string | undefined>,
): Promise<boolean> {
  const name = command
    .split(/[\\/]/u)
    .at(-1)
    ?.replace(/\.(exe|cmd|bat)$/iu, "")
    .toLowerCase();
  return (
    (name !== "cursor-agent" && name !== "agent") ||
    isGrokBuildUnifiedVersion(await readVersion())
  );
}
