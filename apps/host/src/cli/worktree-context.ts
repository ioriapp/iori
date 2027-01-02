import { join } from "node:path";
import { writeFileAtomic } from "../fs/atomic-write.ts";
import type { ManagedTeamArgument } from "./team-startup-arguments.ts";
import type { DefinitionFileHooks } from "./definition-file.ts";

export type ContextHook =
  | Pick<NonNullable<DefinitionFileHooks["instruction"]>, "event" | "format">
  | { event: "sessionStart"; format: "cursor-context" };

export const sessionContext = {
  event: "SessionStart",
  format: "additional-context",
} as const;

export type WorktreeContext =
  | { hook: ContextHook | "plugin"; role?: "hook" | ManagedTeamArgument }
  | "instructions-file"
  | "rules";

export function portContext(port: number) {
  const range = [port, port + 9].join("-");
  return `This worktree is allocated ports ${range} via the IORI_PORT environment variable (IORI_PORT=${port}). When starting development servers or test services, prefer ports in this range. When sharing a web page or mockup for the user to inspect, serve it on a port in this range and share the http://localhost:<port>/ URL instead of a file:// path.`;
}

export function worktreeContextText(
  port: number,
  browserPreviewReady?: boolean,
  separator = "\n",
) {
  return (
    portContext(port) +
    (browserPreviewReady
      ? separator +
        "When the user explicitly shares a Web Preview tab with you, use `iori preview --help` to inspect or interact with it."
      : "")
  );
}

export async function writeContextFile(directory: string, text: string) {
  const file = join(directory, "iori-worktree-ports.md");
  await writeFileAtomic(file, text);
  return file;
}
